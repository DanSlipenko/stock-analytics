/**
 * Display choices (chart range, list or chart view, the Performance metric)
 * remembered in cookies, so every page opens the way the user last left it.
 */

const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60;

/** One remembered choice: the cookie it is kept in and the values it may hold. */
export type CookiePreference<T extends string> = {
  cookie: string;
  isValid: (value: unknown) => value is T;
};

/** A type guard for one of `values`. */
export const oneOf =
  <T extends string>(values: readonly T[]) =>
  (value: unknown): value is T =>
    values.some((candidate) => candidate === value);

/** The saved value in a `document.cookie` string, or null when none (or an unknown one) is saved. */
export function savedPreference<T extends string>(cookies: string, { cookie, isValid }: CookiePreference<T>): T | null {
  const prefix = `${cookie}=`;
  const value = cookies
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix))
    ?.slice(prefix.length);
  return isValid(value) ? value : null;
}

/** A `document.cookie` assignment that keeps `value` for a year, site-wide. */
export function serializePreference<T extends string>(
  { cookie }: CookiePreference<T>,
  value: T,
  { secure }: { secure: boolean },
) {
  return `${cookie}=${value}; Path=/; Max-Age=${ONE_YEAR_SECONDS}; SameSite=Lax${secure ? "; Secure" : ""}`;
}
