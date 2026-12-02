import { TIME_RANGES, type TimeRange } from "@/components/charts/timeRanges";
import { type CookiePreference, savedPreference, serializePreference } from "@/lib/cookiePreference";

/**
 * The chart time range the user last picked, remembered in a cookie so every
 * page with charts (campaigns, assets, watchlist) opens on it.
 */
export const CHART_RANGE_COOKIE = "sp_chart_range";
export const DEFAULT_CHART_RANGE: TimeRange = "3M";

export const isTimeRange = (value: unknown): value is TimeRange => TIME_RANGES.some((range) => range.key === value);

export const CHART_RANGE: CookiePreference<TimeRange> = { cookie: CHART_RANGE_COOKIE, isValid: isTimeRange };

/** The saved range in a `document.cookie` string, or null when none (or an unknown one) is saved. */
export const savedChartRange = (cookies: string) => savedPreference(cookies, CHART_RANGE);

/** The range to show: the saved one, else the default. */
export const parseChartRange = (cookies: string): TimeRange => savedChartRange(cookies) ?? DEFAULT_CHART_RANGE;

/** A `document.cookie` assignment that keeps `range` for a year. */
export const serializeChartRange = (range: TimeRange, options: { secure: boolean }) =>
  serializePreference(CHART_RANGE, range, options);
