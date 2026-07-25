import { Heart } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useEffect, useState } from "react";
import { listMyFavorites, toggleFavorite } from "@/lib/marketplace.functions";
import { cn } from "@/lib/utils";

export function FavoriteButton({
  listingId,
  className,
  variant = "pill",
}: {
  listingId: string;
  className?: string;
  variant?: "pill" | "corner";
}) {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const listFn = useServerFn(listMyFavorites);
  const toggleFn = useServerFn(toggleFavorite);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSignedIn(!!data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSignedIn(!!s));
    return () => sub.subscription.unsubscribe();
  }, []);

  const favs = useQuery({
    queryKey: ["my-favorites"],
    queryFn: () => listFn(),
    enabled: signedIn === true,
    staleTime: 60_000,
  });

  const isFav = !!favs.data?.favorites?.some(
    (f: { listing_id: string }) => f.listing_id === listingId,
  );

  const mut = useMutation({
    mutationFn: () => toggleFn({ data: { listing_id: listingId } }),
    onSuccess: (res) => {
      toast.success(res.favorited ? "Saved to favorites" : "Removed from favorites");
      qc.invalidateQueries({ queryKey: ["my-favorites"] });
    },
    onError: (e: Error) => toast.error(e.message ?? "Could not update favorite"),
  });

  const handleClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (signedIn === false) {
      toast.info("Sign in to save favorites");
      navigate({ to: "/auth" });
      return;
    }
    mut.mutate();
  };

  const commonAria = {
    "aria-label": isFav ? "Remove from favorites" : "Save to favorites",
    "aria-pressed": isFav,
    disabled: mut.isPending,
  } as const;

  if (variant === "corner") {
    // Diagonal corner clip anchored to the top-LEFT of the card (matches
    // the /drops DropFavoriteButton so hearts sit in the same corner on
    // every card sitewide). The triangle is clipped from a square; a thin
    // diagonal hairline runs along the hypotenuse, and a small heart sits
    // inside the triangle toward the top-left.
    return (
      <button
        type="button"
        {...commonAria}
        onClick={handleClick}
        className={cn(
          "group/fav absolute right-0 top-0 z-[3] h-14 w-14 outline-none disabled:opacity-60",
          "focus-visible:ring-2 focus-visible:ring-brass",
          className,
        )}
        style={{ clipPath: "polygon(100% 0, 100% 100%, 0 0)" }}
      >
        {/* Triangle fill */}
        <span
          aria-hidden
          className={cn(
            "absolute inset-0 transition-colors",
            isFav
              ? "bg-brass/20"
              : "bg-background/70 backdrop-blur group-hover/fav:bg-brass/15",
          )}
        />
        {/* Diagonal hairline along the hypotenuse */}
        <span
          aria-hidden
          className="absolute inset-0"
          style={{
            background:
              "linear-gradient(to bottom left, transparent calc(50% - 0.5px), hsl(var(--border)) calc(50% - 0.5px), hsl(var(--border)) calc(50% + 0.5px), transparent calc(50% + 0.5px))",
          }}
        />
        {/* Heart sits inside the triangle, toward the top-right */}
        <Heart
          className={cn(
            "absolute right-1.5 top-1.5 h-3.5 w-3.5 transition-colors",
            isFav ? "fill-current text-brass" : "text-muted-foreground group-hover/fav:text-brass",
          )}
        />

      </button>
    );
  }


  return (
    <button
      type="button"
      {...commonAria}
      onClick={handleClick}
      className={cn(
        "inline-flex h-8 w-8 items-center justify-center rounded-full border border-hairline bg-background/70 backdrop-blur transition-colors hover:border-brass hover:text-brass focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass disabled:opacity-60",
        isFav ? "text-brass" : "text-muted-foreground",
        className,
      )}
    >
      <Heart className={cn("h-4 w-4", isFav && "fill-current")} />
    </button>
  );
}
