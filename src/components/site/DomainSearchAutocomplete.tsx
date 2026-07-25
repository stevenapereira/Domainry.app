import { useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Input } from "@/components/ui/input";
import { suggestListings } from "@/lib/marketplace.functions";



type Suggestion = {
  id: string;
  domain: string;
  tld: string;
  slug: string;
  listing_type: string;
  buy_price: number | null;
  monthly_price: number | null;
  currency: string | null;
  status: string;
};

interface Props {
  defaultValue?: string;
  type?: "buy" | "rent" | "auction";
  availability?: "available" | "all";
  onSubmit: (q: string | undefined) => void;
  className?: string;
}

export function DomainSearchAutocomplete({ defaultValue, type, availability, onSubmit, className }: Props) {


  const [value, setValue] = useState(defaultValue ?? "");
  const [items, setItems] = useState<Suggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const navigate = useNavigate();
  const wrapRef = useRef<HTMLDivElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const q = value.trim();
    if (q.length < 2) {
      setItems([]);
      return;
    }
    debounceRef.current = setTimeout(async () => {
      try {
        const res = await suggestListings({
          data: { q, type, availability: availability ?? "available", limit: 8 },
        });
        setItems(res.suggestions as Suggestion[]);
        setOpen(true);
        setActive(-1);
      } catch {
        setItems([]);
      }
    }, 180);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [value, type, availability]);

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, []);

  function choose(s: Suggestion) {
    setOpen(false);
    setValue(s.domain);
    navigate({ to: "/domains/$slug", params: { slug: s.slug } });
  }

  return (
    <div ref={wrapRef} className={`relative ${className ?? ""}`}>
      <Input
        value={value}

        placeholder="Search domain…"
        aria-label="Search domains"
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        onChange={(e) => setValue(e.target.value)}
        onFocus={() => items.length > 0 && setOpen(true)}

        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((i) => Math.min(i + 1, items.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => Math.max(i - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (open && active >= 0 && items[active]) choose(items[active]);
            else {
              setOpen(false);
              onSubmit(value.trim() || undefined);
            }
          } else if (e.key === "Escape") {
            setOpen(false);
          }
        }}
      />
      {open && items.length > 0 && (
        <div
          role="listbox"
          className="absolute left-0 right-0 top-full z-50 mt-1 max-h-80 overflow-auto rounded-md border border-hairline bg-popover shadow-lg"
        >
          {items.map((s, i) => {
            const price =
              s.listing_type === "rent" && s.monthly_price
                ? `${s.currency ?? "USD"} ${s.monthly_price}/mo`
                : s.buy_price
                  ? `${s.currency ?? "USD"} ${s.buy_price}`
                  : "—";
            return (
              <button
                key={s.id}
                role="option"
                aria-selected={active === i}
                type="button"
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(s)}
                className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-accent ${
                  active === i ? "bg-accent" : ""
                }`}
              >
                <span className="font-mono">{s.domain}</span>
                <span className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="rounded border border-hairline px-1.5 py-0.5 uppercase tracking-wide">
                    {s.listing_type}
                  </span>
                  {s.status !== "active" && (
                    <span className="rounded bg-muted px-1.5 py-0.5 uppercase tracking-wide">{s.status}</span>
                  )}
                  <span>{price}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
