import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getAffiliateIds } from "@/lib/dropped-domains.functions";

export function AffiliateIdsNavBadge() {
  const fetchIds = useServerFn(getAffiliateIds);
  const { data } = useQuery({
    queryKey: ["admin-affiliate-ids"],
    queryFn: () => fetchIds(),
    staleTime: 60 * 1000,
  });

  const entries = data?.entries ?? [];
  const missing = entries.filter((e) => !e.effective).length;
  const failing = entries.filter((e) => e.effective && !e.sampleDetected).length;
  const total = missing + failing;
  if (total === 0) return null;

  const title =
    [
      missing > 0 ? `${missing} not configured` : null,
      failing > 0 ? `${failing} referral marker missing in built URL` : null,
    ]
      .filter(Boolean)
      .join(" · ");

  return (
    <span
      className="ml-1.5 inline-flex min-w-[1.25rem] items-center justify-center rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-amber-700 dark:text-amber-300 ring-1 ring-amber-500/40"
      title={title}
      aria-label={`Affiliate IDs need attention: ${title}`}
    >
      {total}
    </span>
  );
}
