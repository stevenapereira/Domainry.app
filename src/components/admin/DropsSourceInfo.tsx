import { useState } from "react";
import { Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

/**
 * Small "?" button that opens a dialog explaining exactly how the dropped-
 * domain list is assembled — sources, filters, scoring, cadence.
 */
export function DropsSourceInfo() {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" title="How this list is built">
          <Info className="mr-1 h-3 w-3" />
          How this list works
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>How dropped domains get here</DialogTitle>
          <DialogDescription>
            A quick tour of the pipeline that populates this table.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 text-sm">
          <section>
            <h4 className="font-medium">1. Source (Firecrawl scrape)</h4>
            <p className="text-muted-foreground">
              Once a day at <span className="font-mono">06:00 UTC</span> a
              server job hits the public daily-drops pages using Firecrawl and
              pulls the markdown of each list:
            </p>
            <ul className="ml-5 list-disc text-muted-foreground">
              <li>expireddomains.net · deleted .com domains</li>
              <li>member.expireddomains.net · combined expired</li>
            </ul>
          </section>

          <section>
            <h4 className="font-medium">2. Extraction & filtering</h4>
            <p className="text-muted-foreground">
              Every domain-shaped token is matched, then aggressively filtered:
            </p>
            <ul className="ml-5 list-disc text-muted-foreground">
              <li>Only <span className="font-mono">.com .io .ai .co</span></li>
              <li>3–16 characters, no digits, no hyphens</li>
              <li>Total length ≤ 20 (including TLD)</li>
              <li>Blocked if it matches or contains a registrar / mega-brand name</li>
            </ul>
          </section>

          <section>
            <h4 className="font-medium">3. Scoring</h4>
            <p className="text-muted-foreground">
              Each candidate gets a quality score (higher = better) based on
              length, dictionary-word match, and TLD bonus (.com +15, .ai +10,
              .io +8). Dictionary words add +30.
            </p>
          </section>

          <section>
            <h4 className="font-medium">4. Store</h4>
            <p className="text-muted-foreground">
              Up to the top 500 candidates per run are upserted into the
              <span className="font-mono"> dropped_domains </span>
              table. Existing rows keep their imported/approved history.
            </p>
          </section>

          <section>
            <h4 className="font-medium">5. Availability &amp; ages</h4>
            <p className="text-muted-foreground">
              A separate job runs every 30 minutes and RDAP-checks each domain
              to set availability (available / taken) and registration age.
              Humbleworth valuations are fetched on demand from this page.
            </p>
          </section>

          <div className="rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground">
            Tip: use <span className="font-medium">Discover more drops</span>{" "}
            to see everything the scraper found (beyond the 500 auto-cap) and
            hand-pick extras to import.
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
