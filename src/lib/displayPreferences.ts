import type { PerformanceMode } from "@/lib/campaignPerformance";
import { type CookiePreference, oneOf } from "@/lib/cookiePreference";

/** How a page shows its stocks: a table, or a card per stock with a candlestick or area chart. */
export const VIEW_MODES = ["list", "candlestick", "area"] as const;
export type ViewMode = (typeof VIEW_MODES)[number];
export const isViewMode = oneOf(VIEW_MODES);

/**
 * One choice for every page that lists stocks (a campaign, an account, the
 * watchlist): picking a view on one opens the others in it too.
 */
export const VIEW_MODE: CookiePreference<ViewMode> = { cookie: "sp_view_mode", isValid: isViewMode };

/** The metric on a campaign's Performance chart, the same for every campaign. */
export const PERFORMANCE_MODE: CookiePreference<PerformanceMode> = {
  cookie: "sp_performance_mode",
  isValid: oneOf<PerformanceMode>(["pnl", "value"]),
};

export const DEFAULT_PERFORMANCE_MODE: PerformanceMode = "pnl";
