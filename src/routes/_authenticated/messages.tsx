import { useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useSuspenseQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Send, MessageSquare } from "lucide-react";
import { toast } from "sonner";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useSession } from "@/lib/session";
import { listMyThreads, getThread, sendMessage } from "@/lib/marketplace.functions";
import { StevieHeading, stevieCardStyle } from "@/components/site/StevieHeading";
import { stevieInk } from "@/components/site/StevieHeading";

export const Route = createFileRoute("/_authenticated/messages")({
  head: () => ({ meta: [{ title: "Messages · Domainry" }] }),
  errorComponent: ({ error }) => <div className="p-10">{error.message}</div>,
  notFoundComponent: () => <div className="p-10">Not found</div>,
  component: MessagesPage,
});

type MsgRow = {
  id: string;
  listing_id: string;
  sender_id: string;
  recipient_id: string;
  body: string;
  created_at: string;
  listings: { domain: string; slug: string } | null;
};

function MessagesPage() {
  const { user } = useSession();
  const listFn = useServerFn(listMyThreads);
  const threadFn = useServerFn(getThread);
  const sendFn = useServerFn(sendMessage);
  const qc = useQueryClient();

  const { data } = useSuspenseQuery({
    queryKey: ["my-threads"],
    queryFn: () => listFn(),
  });

  const threads = useMemo(() => {
    const map = new Map<string, { key: string; listing_id: string; other_user_id: string; domain: string; slug: string; last: MsgRow }>();
    for (const m of (data.messages ?? []) as MsgRow[]) {
      const other = m.sender_id === user?.id ? m.recipient_id : m.sender_id;
      const key = `${m.listing_id}:${other}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          listing_id: m.listing_id,
          other_user_id: other,
          domain: m.listings?.domain ?? "Unknown",
          slug: m.listings?.slug ?? "",
          last: m,
        });
      }
    }
    return Array.from(map.values());
  }, [data.messages, user?.id]);

  const [active, setActive] = useState<{ listing_id: string; other_user_id: string; domain: string; slug: string } | null>(
    threads[0] ? { listing_id: threads[0].listing_id, other_user_id: threads[0].other_user_id, domain: threads[0].domain, slug: threads[0].slug } : null,
  );
  const [draft, setDraft] = useState("");

  const thread = useSuspenseQuery({
    queryKey: ["thread", active?.listing_id, active?.other_user_id],
    queryFn: async () =>
      active
        ? threadFn({ data: { listing_id: active.listing_id, other_user_id: active.other_user_id } })
        : { messages: [] },
  });

  const send = useMutation({
    mutationFn: async () => {
      if (!active) throw new Error("Pick a thread");
      return sendFn({
        data: { listing_id: active.listing_id, recipient_id: active.other_user_id, body: draft },
      });
    },
    onSuccess: () => {
      setDraft("");
      qc.invalidateQueries({ queryKey: ["thread", active?.listing_id, active?.other_user_id] });
      qc.invalidateQueries({ queryKey: ["my-threads"] });
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <div>
      <SiteHeader />
      <main className="mx-auto max-w-6xl px-4 py-14 md:px-8">
        <StevieHeading as="h1" title="Messages" className="flex items-center gap-2 text-4xl">
          <><MessageSquare className="h-6 w-6 text-brass" /> Messages</>
        </StevieHeading>

        {threads.length === 0 ? (
          <div className="mt-10 rounded-lg border border-hairline bg-surface p-10 text-center">
            <p className="text-muted-foreground">No conversations yet. Start one from any domain page.</p>
            <Button asChild className="mt-4"><Link to="/browse">Browse domains</Link></Button>
          </div>
        ) : (
          <div className="mt-8 grid gap-4 md:grid-cols-[280px_1fr]">
            <aside className="rounded-lg border border-hairline bg-surface p-2">
              {threads.map((t) => (
                <button
                  key={t.key}
                  onClick={() => setActive({ listing_id: t.listing_id, other_user_id: t.other_user_id, domain: t.domain, slug: t.slug })}
                  className={`block w-full rounded-md px-3 py-2 text-left transition-colors ${
                    active && active.listing_id === t.listing_id && active.other_user_id === t.other_user_id
                      ? "bg-surface-elevated"
                      : "hover:bg-surface-elevated"
                  }`}
                >
                  <p className="font-mono text-sm" style={{ color: stevieInk(t.domain) }}>{t.domain}</p>
                  <p className="mt-0.5 truncate text-xs text-muted-foreground">{t.last.body}</p>
                </button>
              ))}
            </aside>

            <section className="flex min-h-[400px] flex-col rounded-lg border border-hairline bg-surface">
              {active ? (
                <>
                  <div className="border-b border-hairline px-5 py-3" style={stevieCardStyle(active.domain)}>
                    <Link
                      to="/domains/$slug"
                      params={{ slug: active.slug }}
                      className="font-mono text-sm hover:opacity-80"
                      style={{ color: stevieInk(active.domain) }}
                    >
                      {active.domain}
                    </Link>
                  </div>
                  <div className="flex-1 space-y-3 overflow-y-auto p-5">
                    {(thread.data.messages ?? []).map((m) => {
                      const mine = m.sender_id === user?.id;
                      return (
                        <div key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                          <div
                            className={`max-w-[75%] rounded-lg px-4 py-2 text-sm ${
                              mine ? "bg-brass text-brass-foreground" : "bg-surface-elevated text-foreground"
                            }`}
                          >
                            {m.body}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (draft.trim()) send.mutate();
                    }}
                    className="flex items-end gap-2 border-t border-hairline p-3"
                  >
                    <Textarea
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      placeholder="Write a message…"
                      className="min-h-[44px] flex-1"
                      maxLength={2000}
                    />
                    <Button type="submit" disabled={send.isPending || !draft.trim()}>
                      <Send className="h-4 w-4" />
                    </Button>
                  </form>
                </>
              ) : (
                <div className="grid flex-1 place-items-center text-sm text-muted-foreground">Select a thread</div>
              )}
            </section>
          </div>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
