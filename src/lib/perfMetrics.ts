/**
 * perfMetrics.ts — Lightweight runtime instrumentation for the TV player.
 *
 * Tracks (rolling window of last 20 events per metric):
 *  - slideSwitch: ms between advance() call and active slide settled
 *  - imageDecode: ms between <img> src set and onLoad
 *  - videoStart:  ms between <video> mount and 'playing' event
 *  - lateTransition: count of slides whose timer fired >300ms late
 *  - jsHeap: latest JS heap MB (Chromium only, sampled every 10s)
 *
 * Comparison labels:
 *  - safe:on / safe:off (LG TV Safe Mode)
 *  - tx:fade / tx:cut    (transition path used)
 *  - asset:tv / asset:original (image had tv_url or not — proxy for backfill effect)
 */

const MAX = 20;

interface Ring {
  values: number[];
  push(v: number): void;
  avg(): number;
  last(): number;
}

function ring(): Ring {
  const values: number[] = [];
  return {
    values,
    push(v: number) { values.push(v); if (values.length > MAX) values.shift(); },
    avg() { return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0; },
    last() { return values.length ? values[values.length - 1] : 0; },
  };
}

const slideSwitch = ring();
const imageDecode = ring();
const videoStart = ring();
let lateTransitions = 0;
let jsHeapMb = 0;
let jsHeapTotalMb = 0;
let jsHeapLimitMb = 0;

// Labeled buckets for A/B comparison
const buckets = {
  // slide switch by safe mode
  switchSafeOn: ring(),
  switchSafeOff: ring(),
  // slide switch by transition style
  switchFade: ring(),
  switchCut: ring(),
  // image decode by asset source
  decodeTv: ring(),
  decodeOriginal: ring(),
};

/** Device RAM in GB, when the browser exposes it (Chromium/webOS do). */
const deviceMemoryGb: number =
  typeof navigator !== 'undefined' ? ((navigator as any).deviceMemory ?? 0) : 0;

function sampleMemory() {
  const m = (performance as any).memory;
  if (!m) return;
  if (m.usedJSHeapSize) jsHeapMb = Math.round(m.usedJSHeapSize / 1048576);
  if (m.totalJSHeapSize) jsHeapTotalMb = Math.round(m.totalJSHeapSize / 1048576);
  if (m.jsHeapSizeLimit) jsHeapLimitMb = Math.round(m.jsHeapSizeLimit / 1048576);
}

// Sample heap every 2s (cheap synchronous read)
if (typeof window !== 'undefined' && (performance as any).memory) {
  sampleMemory();
  setInterval(sampleMemory, 2000);
}


export interface SlideSwitchTags {
  safeMode: boolean;
  transition: 'fade' | 'cut';
}

export const perfMetrics = {
  recordSlideSwitch(ms: number, tags?: SlideSwitchTags) {
    slideSwitch.push(ms);
    if (tags) {
      (tags.safeMode ? buckets.switchSafeOn : buckets.switchSafeOff).push(ms);
      (tags.transition === 'cut' ? buckets.switchCut : buckets.switchFade).push(ms);
    }
  },
  recordImageDecode(ms: number, usedTvAsset?: boolean) {
    imageDecode.push(ms);
    if (usedTvAsset === true) buckets.decodeTv.push(ms);
    else if (usedTvAsset === false) buckets.decodeOriginal.push(ms);
  },
  recordVideoStart(ms: number) { videoStart.push(ms); },
  recordLateTransition() { lateTransitions++; },
  /** Wipe every rolling window — used between self-test phases. */
  reset() {
    slideSwitch.values.length = 0;
    imageDecode.values.length = 0;
    videoStart.values.length = 0;
    lateTransitions = 0;
    Object.values(buckets).forEach(b => { b.values.length = 0; });
  },
  /** Phase summary for the TV self-test: percentiles + worst case. */
  getPhaseSummary() {
    const pct = (r: Ring, p: number) => {
      if (!r.values.length) return 0;
      const sorted = [...r.values].sort((a, b) => a - b);
      return Math.round(sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]);
    };
    return {
      switchN: slideSwitch.values.length,
      switchAvg: Math.round(slideSwitch.avg()),
      switchP95: pct(slideSwitch, 95),
      switchWorst: slideSwitch.values.length ? Math.round(Math.max(...slideSwitch.values)) : 0,
      decodeN: imageDecode.values.length,
      decodeAvg: Math.round(imageDecode.avg()),
      decodeP95: pct(imageDecode, 95),
      videoStartAvg: Math.round(videoStart.avg()),
      videoStartWorst: videoStart.values.length ? Math.round(Math.max(...videoStart.values)) : 0,
      lateTransitions,
      jsHeapMb,
      jsHeapLimitMb,
      jsHeapPct: jsHeapLimitMb ? Math.round((jsHeapMb / jsHeapLimitMb) * 100) : 0,
    };
  },
  getSnapshot() {

    return {
      slideSwitchAvg: Math.round(slideSwitch.avg()),
      slideSwitchLast: Math.round(slideSwitch.last()),
      imageDecodeAvg: Math.round(imageDecode.avg()),
      imageDecodeLast: Math.round(imageDecode.last()),
      videoStartAvg: Math.round(videoStart.avg()),
      videoStartLast: Math.round(videoStart.last()),
      lateTransitions,
      jsHeapMb,
      jsHeapTotalMb,
      jsHeapLimitMb,
      jsHeapFreeMb: Math.max(0, jsHeapLimitMb - jsHeapMb),
      jsHeapPct: jsHeapLimitMb ? Math.round((jsHeapMb / jsHeapLimitMb) * 100) : 0,
      deviceMemoryGb,

      cmp: {
        switchSafeOnAvg: Math.round(buckets.switchSafeOn.avg()),
        switchSafeOnN: buckets.switchSafeOn.values.length,
        switchSafeOffAvg: Math.round(buckets.switchSafeOff.avg()),
        switchSafeOffN: buckets.switchSafeOff.values.length,
        switchFadeAvg: Math.round(buckets.switchFade.avg()),
        switchFadeN: buckets.switchFade.values.length,
        switchCutAvg: Math.round(buckets.switchCut.avg()),
        switchCutN: buckets.switchCut.values.length,
        decodeTvAvg: Math.round(buckets.decodeTv.avg()),
        decodeTvN: buckets.decodeTv.values.length,
        decodeOriginalAvg: Math.round(buckets.decodeOriginal.avg()),
        decodeOriginalN: buckets.decodeOriginal.values.length,
      },
    };
  },
};
