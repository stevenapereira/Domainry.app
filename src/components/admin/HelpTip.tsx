// Reusable admin help tooltip — fully keyboard + screen-reader accessible.
//
// Uses Radix Tooltip primitives which already provide:
//   • aria-describedby wiring between trigger and content
//   • role="tooltip" on the content
//   • Esc-to-close + close-on-blur (Tab away)
//   • focus-visible open behaviour
//
// On top of that this wrapper adds:
//   • type="button" so it never submits a parent <form>
//   • Enter/Space toggles the tip open (Radix opens on focus but not on
//     explicit activation — matters for touch + screen-reader "click")
//   • aria-expanded reflects open state for AT users
//   • Space/Enter never scrolls the page (preventDefault on keydown)
//   • Explicit close on Esc even when the trigger has focus
//   • A polite aria-live announcement so JAWS/NVDA users hear the
//     description the moment the tip opens (belt-and-braces alongside
//     aria-describedby)
import { useCallback, useId, useRef, useState, type ReactNode } from "react";
import { HelpCircle } from "lucide-react";
import { Label } from "@/components/ui/label";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

type Side = "top" | "right" | "bottom" | "left";

export function HelpTip({
  children,
  side = "top",
  className,
  ariaLabel = "More information",
}: {
  children: ReactNode;
  side?: Side;
  className?: string;
  ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const liveId = useId();
  // Mirror the description into a visually-hidden live region only while
  // the tooltip is open so AT users get an explicit announcement.
  const liveText = open ? children : "";

  const onKeyDown = useCallback((e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "Escape") {
      // Radix closes on Esc via its own listener, but be explicit for
      // portalled trigger cases and also blur so focus doesn't stay stuck.
      setOpen(false);
      e.stopPropagation();
      return;
    }
    if (e.key === "Enter" || e.key === " " || e.key === "Spacebar") {
      e.preventDefault();
      setOpen((v) => !v);
    }
  }, []);

  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip open={open} onOpenChange={setOpen}>
        <TooltipTrigger asChild>
          <button
            ref={btnRef}
            type="button"
            aria-label={ariaLabel}
            aria-expanded={open}
            aria-haspopup="true"
            onKeyDown={onKeyDown}
            onClick={(e) => {
              e.preventDefault();
              setOpen((v) => !v);
            }}
            onBlur={() => setOpen(false)}
            className={cn(
              "inline-flex items-center justify-center rounded-full p-0.5 text-muted-foreground/70 hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
              className,
            )}
          >
            <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </TooltipTrigger>
        <TooltipContent
          side={side}
          role="tooltip"
          className="max-w-xs text-xs leading-relaxed"
          // Prevent the content stealing focus, and make sure a click
          // inside the tip (e.g. selecting text) doesn't dismiss it.
          onPointerDownOutside={(e) => {
            if (btnRef.current && e.target === btnRef.current) e.preventDefault();
          }}
        >
          {children}
        </TooltipContent>
      </Tooltip>
      {/* Screen-reader announcement — polite so it doesn't interrupt. */}
      <span
        id={liveId}
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {liveText}
      </span>
    </TooltipProvider>
  );
}

export function FieldTip({
  label,
  help,
  htmlFor,
  className,
}: {
  label: ReactNode;
  help: ReactNode;
  htmlFor?: string;
  className?: string;
}) {
  const labelText = typeof label === "string" ? label : "this field";
  return (
    <div className={cn("flex items-center gap-1.5", className)}>
      <Label htmlFor={htmlFor}>{label}</Label>
      <HelpTip ariaLabel={`Help for ${labelText}`}>{help}</HelpTip>
    </div>
  );
}

/** Header tooltip for admin page titles — explains what the page is for. */
export function PageHelp({ children }: { children: ReactNode }) {
  return (
    <span className="ml-2 inline-flex align-middle">
      <HelpTip ariaLabel="About this page">{children}</HelpTip>
    </span>
  );
}
