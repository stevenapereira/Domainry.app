ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS hidden_by_moderation boolean NOT NULL DEFAULT false;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS spam_score integer NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_messages_thread ON public.messages (sender_id, recipient_id, listing_id, created_at DESC);
DROP POLICY IF EXISTS "Participants view messages" ON public.messages;
CREATE POLICY "Participants view messages" ON public.messages FOR SELECT
  USING (
    ((auth.uid() = sender_id) OR (auth.uid() = recipient_id))
    AND (hidden_by_moderation = false OR auth.uid() = sender_id OR public.has_role(auth.uid(), 'admin'))
  );