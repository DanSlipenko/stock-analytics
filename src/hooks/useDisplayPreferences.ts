"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { CHART_RANGE, DEFAULT_CHART_RANGE } from "@/lib/chartRange";
import { type CookiePreference, savedPreference, serializePreference } from "@/lib/cookiePreference";
import { DEFAULT_PERFORMANCE_MODE, PERFORMANCE_MODE, VIEW_MODE, type ViewMode } from "@/lib/displayPreferences";

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function write<T extends string>(preference: CookiePreference<T>, value: T) {
  document.cookie = serializePreference(preference, value, { secure: window.location.protocol === "https:" });
}

/**
 * A display choice remembered across visits in a cookie, and shared live by
 * every component on the page that uses the same preference.
 *
 * Read through useSyncExternalStore: the server and hydration render
 * `fallback`, then React switches to the saved value before the page's data
 * (and so its charts) has loaded, so nothing is fetched for the default first.
 */
function useCookiePreference<T extends string>(preference: CookiePreference<T>, fallback: T) {
  const getSnapshot = useCallback(() => savedPreference(document.cookie, preference) ?? fallback, [preference, fallback]);
  const value = useSyncExternalStore(subscribe, getSnapshot, () => fallback);

  // Safari (and the installed app on iPhone) caps cookies written from script
  // at 7 days, so renew a saved choice on every visit to keep it alive.
  useEffect(() => {
    const saved = savedPreference(document.cookie, preference);
    if (saved) write(preference, saved);
  }, [preference]);

  const setValue = useCallback(
    (next: T) => {
      write(preference, next);
      listeners.forEach((listener) => listener());
    },
    [preference],
  );

  return [value, setValue] as const;
}

/** The time range for every chart, the same on every page. */
export const useChartRange = () => useCookiePreference(CHART_RANGE, DEFAULT_CHART_RANGE);

/**
 * List, candlestick or area: one choice for every page that lists stocks.
 * `pageDefault` applies until the user has picked a view anywhere.
 */
export const useViewMode = (pageDefault: ViewMode) => useCookiePreference(VIEW_MODE, pageDefault);

/** P&L or Value on the campaign Performance chart. */
export const usePerformanceMode = () => useCookiePreference(PERFORMANCE_MODE, DEFAULT_PERFORMANCE_MODE);
