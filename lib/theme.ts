export type Theme = 'dark' | 'light'

/** Mirrors the theme so the pre-paint script can read it without a round trip. */
export const THEME_COOKIE = 'bba-theme'

export function isTheme(v: unknown): v is Theme {
  return v === 'dark' || v === 'light'
}

export function normalizeTheme(v: unknown): Theme {
  return isTheme(v) ? v : 'dark'
}

/**
 * Runs in <head> before the first paint.
 *
 * The account is the source of truth, but reading it needs a database round
 * trip, and a page that paints dark and then turns light is worse than either
 * theme on its own. The cookie is a mirror written whenever the real value is
 * known, so a returning user gets the right colours on the very first frame.
 * If the two ever disagree the provider corrects the cookie on mount.
 *
 * Kept deliberately tiny and failure-proof: it runs render-blocking on every
 * page, so anything that throws here would leave the whole app unstyled.
 */
export const THEME_BOOTSTRAP_SCRIPT = `
try {
  var m = document.cookie.match(/(?:^|; )${THEME_COOKIE}=(dark|light)/);
  if (m) document.documentElement.setAttribute('data-theme', m[1]);
} catch (e) {}
`.trim()
