import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ThumbsUp, ThumbsDown, Eye } from "lucide-react";
import { toast } from "sonner";
import {
  getPostMetrics,
  recordPostView,
  setPostReaction,
} from "@/lib/blog-engagement.functions";

const SESSION_KEY = "domainry.blog.session";

function ensureSessionHash(): string {
  if (typeof window === "undefined") return "";
  let v = window.localStorage.getItem(SESSION_KEY);
  if (!v || v.length < 8) {
    v =
      (globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2)) +
      Math.random().toString(36).slice(2);
    window.localStorage.setItem(SESSION_KEY, v);
  }
  return v;
}

export function PostEngagement({ postId, variant = "full" }: { postId: string; variant?: "full" | "stats" }) {
  const [session, setSession] = useState("");
  const qc = useQueryClient();
  const fetchMetrics = useServerFn(getPostMetrics);
  const recordView = useServerFn(recordPostView);
  const setReaction = useServerFn(setPostReaction);
  const [pending, setPending] = useState<"up" | "down" | null>(null);

  useEffect(() => {
    setSession(ensureSessionHash());
  }, []);

  // Fire-and-forget view once per session per post
  useEffect(() => {
    if (!postId || typeof window === "undefined") return;
    const key = `domainry.blog.viewed.${postId}`;
    if (window.sessionStorage.getItem(key)) return;
    window.sessionStorage.setItem(key, "1");
    recordView({ data: { post_id: postId } }).catch(() => {});
  }, [postId, recordView]);

  const key = useMemo(() => ["blog", "metrics", postId, session], [postId, session]);
  const { data } = useQuery({
    queryKey: key,
    queryFn: () =>
      fetchMetrics({ data: { post_id: postId, session_hash: session || undefined } }),
    enabled: !!postId,
    staleTime: 30_000,
  });

  const onReact = async (reaction: "up" | "down") => {
    if (!session) return;
    setPending(reaction);
    try {
      await setReaction({ data: { post_id: postId, session_hash: session, reaction } });
      await qc.invalidateQueries({ queryKey: key });
    } catch (e) {
      toast.error((e as Error).message ?? "Could not record reaction");
    } finally {
      setPending(null);
    }
  };

  const mine = data?.my_reaction ?? null;
  const up = data?.thumbs_up ?? 0;
  const down = data?.thumbs_down ?? 0;
  const views = data?.views ?? 0;

  if (variant === "stats") {
    return (
      <div className="mt-4 flex flex-wrap items-center gap-4 font-mono text-xs uppercase tracking-[0.2em] text-muted-foreground">
        <span
          className="inline-flex items-center gap-1.5"
          title={`Total unique reader views: ${views.toLocaleString()}`}
          aria-label={`${views.toLocaleString()} total reader views`}
        >
          <Eye className="h-3.5 w-3.5" aria-hidden />
          {views.toLocaleString()} view{views === 1 ? "" : "s"}
        </span>
        <span
          className="inline-flex items-center gap-1.5"
          title={`Readers who found this helpful: ${up.toLocaleString()}`}
          aria-label={`${up.toLocaleString()} thumbs up from readers`}
        >
          <ThumbsUp className="h-3.5 w-3.5" aria-hidden />
          {up.toLocaleString()}
        </span>
        <span
          className="inline-flex items-center gap-1.5"
          title={`Readers who found this unhelpful: ${down.toLocaleString()}`}
          aria-label={`${down.toLocaleString()} thumbs down from readers`}
        >
          <ThumbsDown className="h-3.5 w-3.5" aria-hidden />
          {down.toLocaleString()}
        </span>
      </div>
    );
  }


  return (
    <div className="mt-10 flex flex-wrap items-center gap-3 border-t border-hairline pt-6">
      <span className="mr-2 inline-flex items-center gap-1.5 font-mono text-xs uppercase tracking-[0.2em] text-muted-foreground">
        <Eye className="h-3.5 w-3.5" aria-hidden />
        {views.toLocaleString()} view{views === 1 ? "" : "s"}
      </span>
      <button
        type="button"
        onClick={() => onReact("up")}
        disabled={!session || pending !== null}
        aria-pressed={mine === "up"}
        aria-label="Thumbs up"
        className={`inline-flex items-center gap-2 rounded-sm border px-3 py-1.5 font-mono text-xs uppercase tracking-[0.2em] transition ${
          mine === "up"
            ? "border-brass bg-brass/15 text-brass"
            : "border-hairline text-muted-foreground hover:border-brass hover:text-brass"
        } disabled:opacity-60`}
      >
        <ThumbsUp className="h-3.5 w-3.5" aria-hidden />
        {up.toLocaleString()}
      </button>
      <button
        type="button"
        onClick={() => onReact("down")}
        disabled={!session || pending !== null}
        aria-pressed={mine === "down"}
        aria-label="Thumbs down"
        className={`inline-flex items-center gap-2 rounded-sm border px-3 py-1.5 font-mono text-xs uppercase tracking-[0.2em] transition ${
          mine === "down"
            ? "border-destructive bg-destructive/10 text-destructive"
            : "border-hairline text-muted-foreground hover:border-destructive hover:text-destructive"
        } disabled:opacity-60`}
      >
        <ThumbsDown className="h-3.5 w-3.5" aria-hidden />
        {down.toLocaleString()}
      </button>
      <span className="ml-auto font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
        Was this useful?
      </span>
    </div>
  );
}
