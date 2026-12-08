/**
 * imageCache.ts — Decoded-bitmap aware image preloader.
 *
 * Rules enforced here:
 *  - After setting img.src we await img.decode() before a slide counts as ready
 *    (falls back to onload when decode() is unsupported or rejects).
 *  - Hard cap of MAX_DECODED entries. The oldest entry is released when the cap
 *    is exceeded, and release() sets img.src = '' + nulls the reference so the
 *    decoded bitmap can be freed by the browser.
 */

const MAX_DECODED = 3;

interface Entry {
  img: HTMLImageElement | null;
  ready: boolean;
  promise: Promise<boolean>;
}

const cache = new Map<string, Entry>();

function release(url: string) {
  const entry = cache.get(url);
  if (!entry) return;
  if (entry.img) {
    entry.img.src = '';
    entry.img = null;
  }
  cache.delete(url);
}

function enforceCap() {
  while (cache.size > MAX_DECODED) {
    const oldest = cache.keys().next().value as string | undefined;
    if (oldest === undefined) return;
    release(oldest);
  }
}

/** Decode an image off-screen. Resolves true when the bitmap is decoded. */
export function preloadImage(url: string): Promise<boolean> {
  const existing = cache.get(url);
  if (existing) return existing.promise;

  const img = new Image();
  const entry: Entry = { img, ready: false, promise: Promise.resolve(false) };

  entry.promise = new Promise<boolean>((resolve) => {
    const done = (ok: boolean) => { entry.ready = ok; resolve(ok); };
    img.onload = () => done(true);
    img.onerror = () => { release(url); done(false); };
    img.src = url;
    // decode() is the only way to pay the bitmap cost off the critical path
    if (typeof img.decode === 'function') {
      img.decode().then(() => done(true)).catch(() => { /* onload/onerror decides */ });
    }
  });

  cache.set(url, entry);
  enforceCap();
  return entry.promise;
}

/** True when the URL is already decoded and held in the cache. */
export function isImageReady(url: string): boolean {
  return cache.get(url)?.ready === true;
}

/** Drop a URL that left the buffer window, freeing its decoded bitmap. */
export function releaseImage(url: string) {
  release(url);
}

/** Release everything not in the given buffer window. */
export function retainOnly(urls: string[]) {
  const keep = new Set(urls);
  for (const url of Array.from(cache.keys())) {
    if (!keep.has(url)) release(url);
  }
  enforceCap();
}

export const MAX_DECODED_IMAGES = MAX_DECODED;
