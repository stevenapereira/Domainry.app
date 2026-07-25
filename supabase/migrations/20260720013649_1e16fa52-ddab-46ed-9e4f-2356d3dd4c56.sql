-- Blog post metrics + reactions
CREATE TABLE IF NOT EXISTS public.blog_post_metrics (
  post_id uuid PRIMARY KEY REFERENCES public.blog_posts(id) ON DELETE CASCADE,
  views bigint NOT NULL DEFAULT 0,
  thumbs_up bigint NOT NULL DEFAULT 0,
  thumbs_down bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.blog_post_metrics TO anon, authenticated;
GRANT ALL ON public.blog_post_metrics TO service_role;
ALTER TABLE public.blog_post_metrics ENABLE ROW LEVEL SECURITY;
CREATE POLICY "metrics readable by all" ON public.blog_post_metrics FOR SELECT TO anon, authenticated USING (true);

CREATE TABLE IF NOT EXISTS public.blog_post_reactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES public.blog_posts(id) ON DELETE CASCADE,
  session_hash text NOT NULL,
  reaction text NOT NULL CHECK (reaction IN ('up','down')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (post_id, session_hash)
);
GRANT SELECT ON public.blog_post_reactions TO anon, authenticated;
GRANT ALL ON public.blog_post_reactions TO service_role;
ALTER TABLE public.blog_post_reactions ENABLE ROW LEVEL SECURITY;
-- No client-side write policies; writes happen via SECURITY DEFINER RPCs below.

-- Record a view (increments counter). Rate-limit per session via unique-ish check hint.
CREATE OR REPLACE FUNCTION public.record_blog_post_view(p_post_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.blog_posts WHERE id = p_post_id) THEN
    RETURN;
  END IF;
  INSERT INTO public.blog_post_metrics(post_id, views)
  VALUES (p_post_id, 1)
  ON CONFLICT (post_id) DO UPDATE
    SET views = public.blog_post_metrics.views + 1,
        updated_at = now();
END;
$$;
GRANT EXECUTE ON FUNCTION public.record_blog_post_view(uuid) TO anon, authenticated;

-- Toggle/set a reaction for a session. Returns the resulting reaction ('up','down', or NULL if cleared).
CREATE OR REPLACE FUNCTION public.set_blog_post_reaction(p_post_id uuid, p_session_hash text, p_reaction text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing text;
  v_delta_up int := 0;
  v_delta_down int := 0;
  v_result text;
BEGIN
  IF p_session_hash IS NULL OR length(p_session_hash) < 8 THEN
    RAISE EXCEPTION 'invalid session';
  END IF;
  IF p_reaction NOT IN ('up','down') THEN
    RAISE EXCEPTION 'invalid reaction';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.blog_posts WHERE id = p_post_id) THEN
    RAISE EXCEPTION 'post not found';
  END IF;

  SELECT reaction INTO v_existing FROM public.blog_post_reactions
   WHERE post_id = p_post_id AND session_hash = p_session_hash;

  IF v_existing IS NULL THEN
    INSERT INTO public.blog_post_reactions(post_id, session_hash, reaction)
      VALUES (p_post_id, p_session_hash, p_reaction);
    IF p_reaction = 'up' THEN v_delta_up := 1; ELSE v_delta_down := 1; END IF;
    v_result := p_reaction;
  ELSIF v_existing = p_reaction THEN
    -- toggle off
    DELETE FROM public.blog_post_reactions
      WHERE post_id = p_post_id AND session_hash = p_session_hash;
    IF p_reaction = 'up' THEN v_delta_up := -1; ELSE v_delta_down := -1; END IF;
    v_result := NULL;
  ELSE
    -- switch
    UPDATE public.blog_post_reactions
       SET reaction = p_reaction, created_at = now()
     WHERE post_id = p_post_id AND session_hash = p_session_hash;
    IF p_reaction = 'up' THEN v_delta_up := 1; v_delta_down := -1;
    ELSE v_delta_up := -1; v_delta_down := 1; END IF;
    v_result := p_reaction;
  END IF;

  INSERT INTO public.blog_post_metrics(post_id, thumbs_up, thumbs_down)
  VALUES (p_post_id, GREATEST(v_delta_up,0), GREATEST(v_delta_down,0))
  ON CONFLICT (post_id) DO UPDATE
    SET thumbs_up = GREATEST(public.blog_post_metrics.thumbs_up + v_delta_up, 0),
        thumbs_down = GREATEST(public.blog_post_metrics.thumbs_down + v_delta_down, 0),
        updated_at = now();

  RETURN v_result;
END;
$$;
GRANT EXECUTE ON FUNCTION public.set_blog_post_reaction(uuid, text, text) TO anon, authenticated;
