import { useEffect, useId, useRef, useState } from "react";
import { Rss, Copy, Check, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { trackEvent } from "@/lib/analytics";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { formatFeedDate, formatFeedTimestamp } from "@/lib/format-date";

const FEED_URL = "https://domainry.app/rss.xml";
const FEEDLY_URL = `https://feedly.com/i/subscription/feed/${encodeURIComponent(FEED_URL)}`;

export function RssSubscribeButton({
  lastUpdatedAt,
  source = "unknown",
}: { lastUpdatedAt?: string | null; source?: string } = {}) {
  const [copied, setCopied] = useState(false);
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const feedlyLinkRef = useRef<HTMLAnchorElement>(null);
  const headingId = useId();
  const descId = useId();
  const inputId = useId();
  const statusId = useId();

  useEffect(() => {
    if (open) {
      trackEvent("blog_rss_subscribe_opened", {
        source,
        properties: { has_posts: Boolean(lastUpdatedAt) },
      });
    }
  }, [open, source, lastUpdatedAt]);

  const handleCopy = async () => {
    trackEvent("blog_rss_copy_clicked", { source });
    try {
      await navigator.clipboard.writeText(FEED_URL);
      setCopied(true);
      toast.success("RSS feed URL copied", { description: FEED_URL });
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Could not copy — select and copy manually");
      inputRef.current?.focus();
    }
  };


  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          aria-label="Subscribe to the Domainry Journal RSS feed"
          aria-haspopup="dialog"
          aria-expanded={open}
          className="gap-2 border-hairline font-mono text-[10px] uppercase tracking-[0.25em] hover:border-brass hover:text-brass"
        >
          <Rss className="h-3.5 w-3.5" aria-hidden="true" />
          Subscribe
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        role="dialog"
        aria-labelledby={headingId}
        aria-describedby={descId}
        onOpenAutoFocus={(event) => {
          // Land focus on the primary one-click action rather than the copy field.
          event.preventDefault();
          feedlyLinkRef.current?.focus();
        }}
        className="w-80 border-hairline bg-surface/95 backdrop-blur"
      >
        <div className="space-y-3">
          <div>
            <h2
              id={headingId}
              className="font-mono text-[10px] uppercase tracking-[0.3em] text-brass"
            >
              RSS Feed
            </h2>
            <p id={descId} className="mt-1 text-sm text-muted-foreground">
              Subscribe in one click with Feedly, or paste the URL into Inoreader,
              NetNewsWire, or any RSS reader.
            </p>
            {(() => {
              const dateLabel = lastUpdatedAt ? formatFeedDate(lastUpdatedAt) : null;
              const exact = lastUpdatedAt ? formatFeedTimestamp(lastUpdatedAt) : null;
              if (!lastUpdatedAt || !dateLabel) {
                return (
                  <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground">
                    First dispatch coming soon — subscribe now and it'll arrive the moment it publishes.
                  </p>
                );
              }
              return (
                <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground">
                  Last updated{" "}
                  <TooltipProvider delayDuration={150}>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <time
                          dateTime={lastUpdatedAt}
                          title={exact ?? undefined}
                          tabIndex={0}
                          aria-label={exact ? `Last updated ${exact}` : `Last updated ${dateLabel}`}
                          className="cursor-help text-brass underline decoration-dotted underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brass"
                        >
                          {dateLabel}
                        </time>
                      </TooltipTrigger>
                      {exact && (
                        <TooltipContent side="bottom" className="font-mono text-[11px]">
                          {exact}
                        </TooltipContent>
                      )}
                    </Tooltip>
                  </TooltipProvider>
                </p>
              );
            })()}
          </div>

          <a
            ref={feedlyLinkRef}
            href={FEEDLY_URL}
            target="_blank"
            rel="noreferrer"
            onClick={() => trackEvent("blog_rss_subscribe_clicked", { source, properties: { provider: "feedly" } })}
            aria-label="Subscribe for updates via Feedly (opens in a new tab)"
            className="flex items-center justify-center gap-2 rounded-md bg-brass px-3 py-2.5 font-mono text-[10px] uppercase tracking-[0.25em] text-background transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brass"
          >
            <Rss className="h-3.5 w-3.5" aria-hidden="true" />
            Subscribe for updates
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
          <p className="-mt-1 text-center font-mono text-[9px] uppercase tracking-[0.3em] text-muted-foreground">
            One-click via Feedly
          </p>

          <div>
            <label
              htmlFor={inputId}
              className="mb-1 block font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground"
            >
              Feed URL
            </label>
            <div className="flex items-stretch gap-2">
              <input
                ref={inputRef}
                id={inputId}
                type="url"
                readOnly
                value={FEED_URL}
                aria-label="RSS feed URL"
                onFocus={(e) => e.currentTarget.select()}
                className="flex-1 rounded-md border border-hairline bg-background/60 px-3 py-2 font-mono text-xs text-foreground focus:border-brass focus:outline-none focus-visible:ring-2 focus-visible:ring-brass"
              />
              <Button
                type="button"
                size="sm"
                onClick={handleCopy}
                aria-label={copied ? "Feed URL copied to clipboard" : "Copy feed URL to clipboard"}
                aria-describedby={statusId}
                className={
                  copied
                    ? "shrink-0 gap-1.5 bg-brass text-background hover:bg-brass"
                    : "shrink-0 gap-1.5"
                }
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{copied ? "Copied" : "Copy"}</span>
              </Button>
            </div>
            <span id={statusId} role="status" aria-live="polite" className="sr-only">
              {copied ? "RSS feed URL copied to clipboard" : ""}
            </span>
          </div>

          <a
            href={FEED_URL}
            target="_blank"
            rel="noreferrer"
            onClick={() => trackEvent("blog_rss_raw_feed_clicked", { source })}
            aria-label="Open the raw RSS feed in a new tab"
            className="block font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground hover:text-brass focus-visible:text-brass focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brass"
          >
            Open raw feed →
          </a>
        </div>
      </PopoverContent>
    </Popover>
  );
}
