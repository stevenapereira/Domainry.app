import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

type Theme = "light" | "dark";
const STORAGE_KEY = "domainry-theme";

function getInitial(): Theme {
  if (typeof document === "undefined") return "dark";
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

function apply(theme: Theme) {
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  root.style.colorScheme = theme;
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    /* ignore */
  }
}

export function ThemeToggle({ className }: { className?: string }) {
  const [theme, setTheme] = useState<Theme>("dark");
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setTheme(getInitial());
    setMounted(true);

    // Cross-tab sync: another tab flipped the theme
    const onStorage = (e: StorageEvent) => {
      if (e.key !== STORAGE_KEY || !e.newValue) return;
      const next: Theme = e.newValue === "light" ? "light" : "dark";
      document.documentElement.classList.toggle("dark", next === "dark");
      document.documentElement.style.colorScheme = next;
      setTheme(next);
    };
    window.addEventListener("storage", onStorage);

    // Respect OS changes only if user hasn't set an explicit override
    const mql = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent) => {
      try {
        if (localStorage.getItem(STORAGE_KEY)) return;
      } catch {
        /* ignore */
      }
      const next: Theme = e.matches ? "dark" : "light";
      document.documentElement.classList.toggle("dark", next === "dark");
      document.documentElement.style.colorScheme = next;
      setTheme(next);
    };
    mql.addEventListener("change", onChange);
    return () => {
      window.removeEventListener("storage", onStorage);
      mql.removeEventListener("change", onChange);
    };
  }, []);

  const isDark = mounted && theme === "dark";
  const nextLabel = isDark ? "light" : "dark";

  function toggle() {
    const next: Theme = isDark ? "light" : "dark";
    setTheme(next);
    apply(next);
  }

  return (
    <TooltipProvider delayDuration={200}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            role="switch"
            aria-checked={isDark}
            aria-label={`Switch to ${nextLabel} mode`}
            onClick={toggle}
            className={cn(
              "relative inline-flex h-8 w-16 shrink-0 items-center rounded-full border border-hairline p-1 transition-colors duration-300",
              isDark ? "bg-black" : "bg-[#f5ecd7]",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-2 focus-visible:ring-offset-background",
              className,
            )}
          >
            <span
              className={cn(
                "pointer-events-none flex h-6 w-6 items-center justify-center rounded-full shadow-sm transition-all duration-500 [transition-timing-function:cubic-bezier(0.34,1.56,0.64,1)] motion-safe:active:scale-90 motion-reduce:duration-150 motion-reduce:[transition-timing-function:linear] motion-reduce:transition-[transform,background-color]",
                isDark
                  ? "translate-x-8 bg-black ring-1 ring-[#cd7f32]/40 shadow-[0_0_10px_2px_rgba(205,127,50,0.55)]"
                  : "translate-x-0 bg-[#f5ecd7] shadow-[0_0_10px_2px_rgba(255,165,0,0.5)]",

              )}
            >
              {isDark ? (
                <Moon className="h-3.5 w-3.5 text-[#e69a4c]" aria-hidden="true" strokeWidth={2.5} />
              ) : (
                <Sun className="h-3.5 w-3.5 text-orange-700" aria-hidden="true" strokeWidth={2.5} />


              )}
            </span>
          </button>
        </TooltipTrigger>

        <TooltipContent side="bottom" className="max-w-[220px] text-xs leading-snug">
          <p className="font-medium">
            {isDark ? "Dark mode is on" : "Light mode is on"}
          </p>
          <p className="text-muted-foreground">
            Dark mode dims the vault with deep brass-on-charcoal tones — easier
            on the eyes at night and battery-friendly on OLED screens. Click to
            switch to {nextLabel} mode.
          </p>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
