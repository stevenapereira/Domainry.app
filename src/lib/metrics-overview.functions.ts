import { createServerFn } from "@tanstack/react-start";
import { requireAdmin } from "@/lib/require-admin";
import {
  getEventDetailsData,
  getMetricsOverviewCached,
  getMetricsTimeseriesData,
  refreshMetricsOverviewSnapshots,
  type EventDetailsInput,
  type MetricsOverviewResult,
  type MetricsRangeInput,
} from "@/lib/metrics-overview.server";

export type { EventDetailsInput, MetricsOverviewResult, MetricsRangeInput };

export const getMetricsOverview = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((input: MetricsRangeInput | undefined) => input ?? {})
  .handler(async ({ data }): Promise<MetricsOverviewResult> => getMetricsOverviewCached(data));

export const refreshMetricsOverview = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .handler(async () => refreshMetricsOverviewSnapshots());

export const getMetricsTimeseries = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((input: MetricsRangeInput | undefined) => input ?? {})
  .handler(async ({ data }) => getMetricsTimeseriesData(data));

export const getEventDetails = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((input: EventDetailsInput) => {
    if (!input?.event || typeof input.event !== "string") throw new Error("event is required");
    return input;
  })
  .handler(async ({ data }) => getEventDetailsData(data));