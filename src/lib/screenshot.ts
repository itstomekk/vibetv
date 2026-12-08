/**
 * screenshot.ts — thum.io screenshot URL builder for 16:9 TV output.
 *
 * thum.io renders with a default (narrow) viewport, which produced
 * mobile-ish, wrongly-cropped captures on the TV. We force a 1920x1080
 * desktop viewport and a 1920x1080 output crop so every website slide is
 * exactly 16:9 and fills the screen without letterboxing.
 *
 * Docs order matters: options come before the target URL.
 *   /get/viewportWidth/1920/width/1920/crop/1080/noanimate/<url>
 */

const THUM_PREFIX = 'https://image.thum.io/get/';

export interface ScreenshotOptions {
  /** extra seconds thum.io waits for the page to settle */
  wait?: number;
  /** cache-buster so a refreshed slide re-captures */
  refresh?: number;
}

/** Strip any previously stored thum.io wrapper and return the real target URL. */
export function unwrapScreenshotUrl(url: string): string {
  if (!url.startsWith(THUM_PREFIX)) return url;
  const rest = url.slice(THUM_PREFIX.length);
  // options are `key/value` pairs until the first http(s):// occurrence
  const idx = rest.search(/https?:\/\//);
  return idx >= 0 ? rest.slice(idx) : rest;
}

/** Build a 16:9 (1920x1080) thum.io screenshot URL for a target page. */
export function buildScreenshotUrl(targetUrl: string, opts: ScreenshotOptions = {}): string {
  const target = unwrapScreenshotUrl(targetUrl);
  const parts = ['viewportWidth/1920', 'width/1920', 'crop/1080', 'noanimate'];
  if (opts.wait) parts.push(`wait/${opts.wait}`);
  if (opts.refresh) parts.push(`refresh/${opts.refresh}`);
  return `${THUM_PREFIX}${parts.join('/')}/${target}`;
}

/** Fallback provider (microlink) — also asked for a 1920x1080 viewport. */
export function buildMicrolinkUrl(targetUrl: string): string {
  const target = unwrapScreenshotUrl(targetUrl);
  return `https://api.microlink.io/?url=${encodeURIComponent(target)}&screenshot=true&meta=false&viewport.width=1920&viewport.height=1080&embed=screenshot.url`;
}
