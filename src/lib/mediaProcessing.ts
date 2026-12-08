/**
 * mediaProcessing.ts — Client-side media validation and TV optimization.
 *
 * Image pipeline (upload time):
 *  - Original is uploaded as-is.
 *  - A 1920x1080-max JPEG variant is generated via canvas and stored
 *    alongside under {user_id}/tv/{filename}.jpg → media.tv_url.
 *  - Aspect ratio preserved (contain).
 *
 * Video validation (no transcoding — browsers can't reliably do this):
 *  - Probes resolution, framerate (when available), duration.
 *  - bitrate ≈ size / duration (rough but useful).
 *  - Returns { tv_safe, warnings } for admin display.
 *
 * Targets LG 50UR7800PSB / α5 Gen6 limits:
 *  - Image: 1920x1080 max, ~80 quality
 *  - Video safe: ≤1920x1080, ≤30fps, ≤10 Mbps, H.264 / H.265 / VP9
 */

/**
 * TV-safe video specification for LG 50UR7800PSB (webOS 25, α5 Gen6).
 *
 * Derived from: single hardware H.264/H.265 decoder, ~300 MB browser heap,
 * ARM Cortex-A55 cluster, no high-bitrate VP9 acceleration in the browser
 * sandbox, and observed playback stability on this exact unit.
 *
 * Anything outside `MAX_*` is REJECTED at upload. The player stays simple;
 * smoothness comes from disciplined assets.
 */
export const TV_VIDEO_SPEC = {
  containers: ['mp4'] as const,                       // .mp4 only (H.264/AAC)
  containersAcceptable: ['mp4', 'mov'] as const,      // .mov tolerated (same codec family)
  codecs: ['h264', 'avc1'] as const,                  // recommended
  maxWidth: 1920,
  maxHeight: 1080,
  maxFps: 30,
  maxBitrate: 12_000_000,    // 12 Mbps — comfortable for α5 Gen6 H.264 decode
  maxFileSize: 200 * 1024 * 1024, // 200 MB — heap + network safety
  minDuration: 1,            // seconds, sanity
} as const;

const TV_MAX_W = 1920;
const TV_MAX_H = 1080;
const TV_JPEG_Q = 0.8;

export interface ImageProcessResult {
  tvBlob: Blob;
  width: number;
  height: number;
  tvWidth: number;
  tvHeight: number;
  warnings: string[];
}

/** Resize an image File to <=1920x1080 JPEG, preserving aspect ratio */
export async function processImageForTv(file: File): Promise<ImageProcessResult> {
  return processImageSourceForTv(file, file.size, file.name);
}

/** Same as processImageForTv but accepts a Blob (used by the backfill job) */
export async function processImageBlobForTv(
  blob: Blob,
  filenameForWarning = 'image',
): Promise<ImageProcessResult> {
  return processImageSourceForTv(blob, blob.size, filenameForWarning);
}

async function processImageSourceForTv(
  source: Blob,
  sourceSize: number,
  filenameForWarning: string,
): Promise<ImageProcessResult> {
  const img = await loadImageFromBlob(source);
  const { width: srcW, height: srcH } = img;

  const ratio = Math.min(TV_MAX_W / srcW, TV_MAX_H / srcH, 1);
  const tvW = Math.round(srcW * ratio);
  const tvH = Math.round(srcH * ratio);

  const canvas = document.createElement('canvas');
  canvas.width = tvW;
  canvas.height = tvH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  ctx.drawImage(img, 0, 0, tvW, tvH);

  const tvBlob: Blob = await new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('toBlob failed'))),
      'image/jpeg',
      TV_JPEG_Q,
    );
  });

  const warnings: string[] = [];
  if (srcW > 4000 || srcH > 4000) {
    warnings.push(`Original image is very large (${srcW}×${srcH}). A 1920×1080 TV version was created.`);
  }
  if (sourceSize > 8 * 1024 * 1024) {
    warnings.push(`Original file ${filenameForWarning} is ${(sourceSize / 1024 / 1024).toFixed(1)} MB — may be slow to upload.`);
  }

  // Cleanup
  URL.revokeObjectURL((img as any)._objUrl);

  return { tvBlob, width: srcW, height: srcH, tvWidth: tvW, tvHeight: tvH, warnings };
}

function loadImageFromBlob(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    (img as any)._objUrl = url;
    img.onload = () => resolve(img);
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Image load failed')); };
    img.src = url;
  });
}

export interface VideoProbeResult {
  width: number;
  height: number;
  duration: number;
  bitrate: number;             // bits/sec, estimated from file size / duration
  framerate: number | null;    // best-effort, often null on short clips
  codec: string | null;        // container ext as proxy (browser can't read true codec)
  tvSafe: 'safe' | 'warning' | 'reject';
  warnings: string[];          // human-friendly notes (informational)
  rejectReasons: string[];     // hard-fail reasons; non-empty ⇒ tvSafe === 'reject'
}

/** A short, human-friendly description of the TV-safe spec for UI display */
export const TV_VIDEO_SPEC_DESCRIPTION =
  `MP4 (H.264 / AAC) · max 1920×1080 · max ${TV_VIDEO_SPEC.maxFps} fps · ` +
  `max ${TV_VIDEO_SPEC.maxBitrate / 1_000_000} Mbps · max ${TV_VIDEO_SPEC.maxFileSize / 1024 / 1024} MB`;

/** Probe a video File against the LG 50UR7800PSB TV-safe spec */
export async function probeVideoForTv(file: File): Promise<VideoProbeResult> {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.preload = 'metadata';
  video.muted = true;
  video.src = url;

  await new Promise<void>((resolve) => {
    const onMeta = () => resolve();
    const onErr = () => resolve();
    video.addEventListener('loadedmetadata', onMeta, { once: true });
    video.addEventListener('error', onErr, { once: true });
    setTimeout(() => resolve(), 8000); // fail-soft
  });

  const width = video.videoWidth || 0;
  const height = video.videoHeight || 0;
  const duration = video.duration || 0;
  const bitrate = duration > 0 ? Math.round((file.size * 8) / duration) : 0;

  let framerate: number | null = null;
  if ('requestVideoFrameCallback' in video && duration > 0) {
    framerate = await estimateFps(video);
  }

  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const codec = ext || null;

  URL.revokeObjectURL(url);
  video.src = '';
  video.load();

  const warnings: string[] = [];
  const rejectReasons: string[] = [];

  // --- HARD REJECTS ---
  if (width === 0 || height === 0) {
    rejectReasons.push('Could not read video metadata. The file may be corrupt or use an unsupported codec.');
  }
  if (width > TV_VIDEO_SPEC.maxWidth || height > TV_VIDEO_SPEC.maxHeight) {
    rejectReasons.push(
      `Resolution ${width}×${height} exceeds ${TV_VIDEO_SPEC.maxWidth}×${TV_VIDEO_SPEC.maxHeight}. Re-export at 1080p.`,
    );
  }
  if (framerate && framerate > TV_VIDEO_SPEC.maxFps + 1) {
    rejectReasons.push(
      `${Math.round(framerate)} fps exceeds ${TV_VIDEO_SPEC.maxFps} fps. Re-export at 30 fps or lower.`,
    );
  }
  if (bitrate > TV_VIDEO_SPEC.maxBitrate) {
    rejectReasons.push(
      `Bitrate ${(bitrate / 1_000_000).toFixed(1)} Mbps exceeds ${TV_VIDEO_SPEC.maxBitrate / 1_000_000} Mbps. Re-encode lower.`,
    );
  }
  if (!(TV_VIDEO_SPEC.containersAcceptable as readonly string[]).includes(ext)) {
    rejectReasons.push(
      `Container .${ext || '?'} is not supported. Use MP4 (H.264 / AAC).`,
    );
  }
  if (file.size > TV_VIDEO_SPEC.maxFileSize) {
    rejectReasons.push(
      `File size ${(file.size / 1024 / 1024).toFixed(0)} MB exceeds ${TV_VIDEO_SPEC.maxFileSize / 1024 / 1024} MB.`,
    );
  }
  if (duration > 0 && duration < TV_VIDEO_SPEC.minDuration) {
    rejectReasons.push(`Duration ${duration.toFixed(1)}s is too short.`);
  }

  // --- SOFT WARNINGS (only when not rejected) ---
  if (rejectReasons.length === 0) {
    if (ext === 'mov') {
      warnings.push('.mov accepted but .mp4 (H.264) is preferred for fastest decode on LG TVs.');
    }
    if (framerate === null) {
      warnings.push('Framerate could not be measured — verify the source is 30 fps or lower.');
    }
    if (bitrate > TV_VIDEO_SPEC.maxBitrate * 0.75) {
      warnings.push(`Bitrate ${(bitrate / 1_000_000).toFixed(1)} Mbps is close to the limit; consider re-encoding lower.`);
    }
  }

  const tvSafe: VideoProbeResult['tvSafe'] =
    rejectReasons.length > 0 ? 'reject' : warnings.length > 0 ? 'warning' : 'safe';

  return { width, height, duration, bitrate, framerate, codec, tvSafe, warnings, rejectReasons };
}

function estimateFps(video: HTMLVideoElement): Promise<number | null> {
  return new Promise((resolve) => {
    let count = 0;
    let firstTs = 0;
    const cb = (now: number) => {
      if (!firstTs) firstTs = now;
      count++;
      if (count >= 30) {
        const elapsed = (now - firstTs) / 1000;
        resolve(elapsed > 0 ? count / elapsed : null);
        return;
      }
      (video as any).requestVideoFrameCallback(cb);
    };
    try {
      video.play().catch(() => {});
      (video as any).requestVideoFrameCallback(cb);
      setTimeout(() => resolve(null), 3000);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Probe an already-uploaded video by URL (backfill path).
 *
 * The browser can only read what the metadata box exposes, so bitrate is
 * derived from the stored file size. Used to fill width/height/duration/
 * bitrate/tv_safe on rows uploaded before validation existed.
 */
export async function probeVideoUrlForTv(
  url: string,
  fileSize: number | null,
  title = 'video',
): Promise<Pick<VideoProbeResult, 'width' | 'height' | 'duration' | 'bitrate' | 'tvSafe' | 'warnings'>> {
  const video = document.createElement('video');
  video.preload = 'metadata';
  video.muted = true;
  video.crossOrigin = 'anonymous';
  video.src = url;

  await new Promise<void>((resolve) => {
    video.addEventListener('loadedmetadata', () => resolve(), { once: true });
    video.addEventListener('error', () => resolve(), { once: true });
    setTimeout(() => resolve(), 12000);
  });

  const width = video.videoWidth || 0;
  const height = video.videoHeight || 0;
  const duration = Number.isFinite(video.duration) ? video.duration : 0;
  const bitrate = fileSize && duration > 0 ? Math.round((fileSize * 8) / duration) : 0;

  video.src = '';
  video.load();

  const warnings: string[] = [];
  if (width === 0) warnings.push(`Could not read metadata for ${title} on this browser.`);
  if (width > TV_VIDEO_SPEC.maxWidth || height > TV_VIDEO_SPEC.maxHeight) {
    warnings.push(`${width}×${height} is above 1920×1080 — re-export at 1080p for fast start on the TV.`);
  }
  if (bitrate > TV_VIDEO_SPEC.maxBitrate) {
    warnings.push(`~${(bitrate / 1_000_000).toFixed(1)} Mbps is above the ${TV_VIDEO_SPEC.maxBitrate / 1_000_000} Mbps TV budget.`);
  }
  if (fileSize && fileSize > 20 * 1024 * 1024) {
    warnings.push(`${(fileSize / 1024 / 1024).toFixed(0)} MB file — the TV must download it before the first frame appears.`);
  }

  const hardFail = width === 0
    || width > TV_VIDEO_SPEC.maxWidth
    || height > TV_VIDEO_SPEC.maxHeight
    || bitrate > TV_VIDEO_SPEC.maxBitrate;

  return {
    width,
    height,
    duration,
    bitrate,
    tvSafe: hardFail ? 'reject' : warnings.length > 0 ? 'warning' : 'safe',
    warnings,
  };
}
