import { Heart } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useEffect, useState } from "react";
import { listMyDropFavorites, toggleDropFavorite } from "@/lib/dropped-domains.functions";
import { cn } from "@/lib/utils";

/**
 * Diagonal corner-clip favorite for /drops cards.
 * Mirrors the marketplace FavoriteButton "corner" variant but keys on the
 * domain string (drops are not marketplace listings). Anchored to the
 * top-LEFT so it doesn't collide with the premium ribbon on the top-right.
 */
export function DropFavoriteButton({
  domain,
  className,
}: {
  domain: string;
  className?: string;
}) {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const listFn = useServerFn(listMyDropFavorites);
  const toggleFn = useServerFn(toggleDropFavorite);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSignedIn(!!data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSignedIn(!!s));
    return () => sub.subscription.unsubscribe();
  }, []);

  const favs = useQuery({
    queryKey: ["my-drop-favorites"],
    queryFn: () => listFn(),
    enabled: signedIn === true,
    staleTime: 60_000,
  });

  const key = domain.toLowerCase();
  const isFav = !!favs.data?.favorites?.some(
    (f: { domain: string }) => f.domain === key,
  );

  const mut = useMutation({
    mutationFn: () => toggleFn({ data: { domain: key } }),
    onSuccess: (res) => {
      toast.success(res.favorited ? "Saved to favorites" : "Removed from favorites");
      qc.invalidateQueries({ queryKey: ["my-drop-favorites"] });
    },
    onError: (e: Error) => toast.error(e.message ?? "Could not update favorite"),
  });

  return (
    <button
      type="button"
      aria-label={isFav ? "Remove from favorites" : "Save to favorites"}
      aria-pressed={isFav}
      disabled={mut.isPending}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (signedIn !== true) {
          toast.info("Sign in to save favorites");
          const redirect =
            typeof window !== "undefined" ? window.location.pathname + window.location.search : "/drops";
          navigate({ to: "/auth", search: { redirect } });
          return;
        }
        mut.mutate();
      }}

      className={cn(
        "group/fav absolute right-0 top-0 z-[3] h-14 w-14 outline-none disabled:opacity-60",
        "focus-visible:ring-2 focus-visible:ring-brass",
        className,
      )}
      style={{ clipPath: "polygon(100% 0, 100% 100%, 0 0)" }}
    >
      <span
        aria-hidden
        className={cn(
          "absolute inset-0 transition-colors",
          isFav
            ? "bg-brass/20"
            : "bg-background/70 backdrop-blur group-hover/fav:bg-brass/15",
        )}
      />
      <span
        aria-hidden
        className="absolute inset-0"
        style={{
          background:
            "linear-gradient(to bottom left, transparent calc(50% - 0.5px), hsl(var(--border)) calc(50% - 0.5px), hsl(var(--border)) calc(50% + 0.5px), transparent calc(50% + 0.5px))",
        }}
      />
      <Heart
        className={cn(
          "absolute right-1.5 top-1.5 h-3.5 w-3.5 transition-colors",
          isFav ? "fill-current text-brass" : "text-muted-foreground group-hover/fav:text-brass",
        )}
      />

    </button>
  );
}
