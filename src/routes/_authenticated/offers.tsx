import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { listMyOffers, respondToOffer } from "@/lib/marketplace.functions";
import { formatPrice } from "@/lib/format";
import { StevieHeading } from "@/components/site/StevieHeading";

export const Route = createFileRoute("/_authenticated/offers")({
  errorComponent: ({ error }) => <div className="p-10">{error.message}</div>,
  notFoundComponent: () => <div className="p-10">Not found</div>,
  component: Offers,
});

function Offers() {
  const listFn = useServerFn(listMyOffers);
  const respondFn = useServerFn(respondToOffer);
  const queryClient = useQueryClient();
  const { data } = useSuspenseQuery({ queryKey: ["my-offers"], queryFn: () => listFn() });

  const respond = useMutation({
    mutationFn: async (v: { id: string; action: "accept" | "decline" }) => respondFn({ data: v }),
    onSuccess: (_r, v) => {
      toast.success(`Offer ${v.action}ed`);
      queryClient.invalidateQueries({ queryKey: ["my-offers"] });
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <div>
      <SiteHeader />
      <div className="mx-auto max-w-5xl px-4 py-14 md:px-8">
        <p className="font-mono text-xs uppercase tracking-[0.3em] text-brass">Negotiate</p>
        <StevieHeading as="h1" title="Offers" className="mt-3 text-5xl" />

        <Tabs defaultValue="received" className="mt-10">
          <TabsList>
            <TabsTrigger value="received">Received ({data.received.length})</TabsTrigger>
            <TabsTrigger value="made">Made ({data.made.length})</TabsTrigger>
          </TabsList>
          <TabsContent value="received" className="mt-4">
            {data.received.length === 0 ? (
              <Empty label="No offers received yet." />
            ) : (
              <ul className="divide-y divide-hairline overflow-hidden rounded-lg border border-hairline bg-surface">
                {data.received.map((o) => (
                  <li key={o.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                    <div>
                      {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                      <p className="font-mono">{(o as any).listings?.domain}</p>
                      {o.message && <p className="mt-1 max-w-md text-xs text-muted-foreground">{o.message}</p>}
                    </div>
                    <p className="font-serif text-xl">{formatPrice(Number(o.amount))}</p>
                    <Badge>{o.status}</Badge>
                    {o.status === "pending" && (
                      <div className="flex gap-2">
                        <Button size="sm" onClick={() => respond.mutate({ id: o.id, action: "accept" })}>Accept</Button>
                        <Button size="sm" variant="outline" onClick={() => respond.mutate({ id: o.id, action: "decline" })}>Decline</Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </TabsContent>
          <TabsContent value="made" className="mt-4">
            {data.made.length === 0 ? (
              <Empty label="You haven't made any offers." />
            ) : (
              <ul className="divide-y divide-hairline overflow-hidden rounded-lg border border-hairline bg-surface">
                {data.made.map((o) => (
                  <li key={o.id} className="flex items-center justify-between px-5 py-4">
                    {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                    <p className="font-mono">{(o as any).listings?.domain}</p>
                    <p className="font-serif text-xl">{formatPrice(Number(o.amount))}</p>
                    <Badge>{o.status}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </TabsContent>
        </Tabs>
      </div>
      <SiteFooter />
    </div>
  );
}

function Empty({ label }: { label: string }) {
  return <div className="rounded-lg border border-dashed border-hairline p-10 text-center text-sm text-muted-foreground">{label}</div>;
}
