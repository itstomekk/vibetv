import * as Tone from 'tone';

export interface SynthConfig {
  enabled: boolean;
  masterVolume: number;
  tempo: number;
  rootNote: string;
  scale: string;
  synthType: string;
  drone: { enabled: boolean; volume: number; octave: number };
  pluck: { enabled: boolean; volume: number; density: number; octaveRange: [number, number] };
  texture: { enabled: boolean; volume: number; type: string };
  reverb: { decay: number; wet: number };
  delay: { time: string; feedback: number; wet: number };
  filter: { frequency: number; type: string };
  humanization: number;
  mempoolEnabled?: boolean;
  mempoolMapping?: {
    feesToTempo: boolean;
    blockHeightToRoot: boolean;
    mempoolSizeToTexture: boolean;
    hashrateToDrone: boolean;
  };
}

const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const SCALE_INTERVALS: Record<string, number[]> = {
  minor: [0, 2, 3, 5, 7, 8, 10],
  major: [0, 2, 4, 5, 7, 9, 11],
  pentatonic: [0, 2, 4, 7, 9],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  blues: [0, 3, 5, 6, 7, 10],
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
};

function getScaleNotes(root: string, scale: string, octaveRange: [number, number]): string[] {
  const intervals = SCALE_INTERVALS[scale] || SCALE_INTERVALS.minor;
  const rootIdx = NOTES.indexOf(root);
  const notes: string[] = [];
  for (let oct = octaveRange[0]; oct <= octaveRange[1]; oct++) {
    for (const interval of intervals) {
      const noteIdx = (rootIdx + interval) % 12;
      notes.push(`${NOTES[noteIdx]}${oct}`);
    }
  }
  return notes;
}

// Fetch mempool.space data and apply to config
async function applyMempoolData(config: SynthConfig): Promise<SynthConfig> {
  if (!config.mempoolEnabled) return config;
  const mapping = config.mempoolMapping || { feesToTempo: true, blockHeightToRoot: true, mempoolSizeToTexture: true, hashrateToDrone: true };
  const result = JSON.parse(JSON.stringify(config)) as SynthConfig;

  try {
    const [feesRes, tipRes, mempoolRes] = await Promise.all([
      fetch('https://mempool.space/api/v1/fees/recommended').then(r => r.json()).catch(() => null),
      fetch('https://mempool.space/api/blocks/tip/height').then(r => r.text()).catch(() => null),
      fetch('https://mempool.space/api/mempool').then(r => r.json()).catch(() => null),
    ]);

    // Map fees to tempo (higher fees = faster tempo)
    if (mapping.feesToTempo && feesRes) {
      const fastestFee = feesRes.fastestFee || 10;
      // Map 1-500 sat/vB → 30-120 BPM
      result.tempo = Math.min(120, Math.max(30, Math.round(30 + (fastestFee / 500) * 90)));
    }

    // Map block height to root note (cycles through notes)
    if (mapping.blockHeightToRoot && tipRes) {
      const height = parseInt(tipRes);
      if (!isNaN(height)) {
        result.rootNote = NOTES[height % 12];
      }
    }

    // Map mempool size to texture volume (bigger mempool = louder texture)
    if (mapping.mempoolSizeToTexture && mempoolRes) {
      const txCount = mempoolRes.count || 0;
      // Map 0-100k tx → -40 to -10 dB
      result.texture.enabled = txCount > 1000;
      result.texture.volume = Math.min(-10, Math.max(-40, -40 + (Math.min(txCount, 100000) / 100000) * 30));
    }

    // Map fees to pluck density (higher fees = more activity)
    if (mapping.hashrateToDrone && feesRes) {
      const hourFee = feesRes.hourFee || 5;
      // Map 1-200 sat/vB → 0.1-0.8 density
      result.pluck.density = Math.min(0.8, Math.max(0.1, hourFee / 250));
    }

    console.log('[SynthEngine] Mempool data applied:', {
      tempo: result.tempo,
      rootNote: result.rootNote,
      textureVol: result.texture.volume,
      pluckDensity: result.pluck.density,
    });
  } catch (err) {
    console.warn('[SynthEngine] Failed to fetch mempool data:', err);
  }

  return result;
}

let cleanup: (() => void) | null = null;
let mempoolInterval: ReturnType<typeof setInterval> | null = null;

export async function startSynthEngine(config: SynthConfig) {
  stopSynthEngine();
  if (!config.enabled) return;

  // Apply mempool data before starting
  const resolvedConfig = await applyMempoolData(config);

  await Tone.start();
  Tone.getTransport().bpm.value = resolvedConfig.tempo;

  const master = new Tone.Volume(resolvedConfig.masterVolume).toDestination();
  const reverb = new Tone.Reverb({ decay: resolvedConfig.reverb.decay, wet: resolvedConfig.reverb.wet }).connect(master);
  const delay = new Tone.FeedbackDelay({
    delayTime: resolvedConfig.delay.time,
    feedback: resolvedConfig.delay.feedback,
    wet: resolvedConfig.delay.wet,
  }).connect(reverb);
  const filter = new Tone.Filter({
    frequency: resolvedConfig.filter.frequency,
    type: resolvedConfig.filter.type as BiquadFilterType,
  }).connect(delay);

  const disposables: Tone.ToneAudioNode[] = [master, reverb, delay, filter];
  const intervals: number[] = [];

  if (resolvedConfig.drone.enabled) {
    const droneNote = `${resolvedConfig.rootNote}${resolvedConfig.drone.octave}`;
    const droneSynth = new Tone.Synth({
      oscillator: { type: resolvedConfig.synthType as any },
      envelope: { attack: 2, decay: 0, sustain: 1, release: 4 },
      volume: resolvedConfig.drone.volume,
    }).connect(filter);
    droneSynth.triggerAttack(droneNote);
    disposables.push(droneSynth);
  }

  if (resolvedConfig.pluck.enabled) {
    const scaleNotes = getScaleNotes(resolvedConfig.rootNote, resolvedConfig.scale, resolvedConfig.pluck.octaveRange);
    const pluckSynth = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: resolvedConfig.synthType as any },
      envelope: { attack: 0.05, decay: 0.8, sustain: 0.1, release: 1.5 },
      volume: resolvedConfig.pluck.volume,
    }).connect(filter);
    disposables.push(pluckSynth);

    const baseInterval = Math.max(200, 2000 / Math.max(0.1, resolvedConfig.pluck.density));
    const pluckLoop = setInterval(() => {
      if (Math.random() > resolvedConfig.pluck.density * 1.5) return;
      const note = scaleNotes[Math.floor(Math.random() * scaleNotes.length)];
      const dur = 0.3 + Math.random() * 0.7;
      try { pluckSynth.triggerAttackRelease(note, dur); } catch {}
    }, baseInterval + Math.random() * baseInterval * resolvedConfig.humanization);
    intervals.push(pluckLoop as unknown as number);
  }

  if (resolvedConfig.texture.enabled) {
    const noise = new Tone.Noise({ type: resolvedConfig.texture.type as any, volume: resolvedConfig.texture.volume }).connect(filter);
    noise.start();
    disposables.push(noise);
  }

  Tone.getTransport().start();

  // Periodically refresh mempool data (every 60s) and adjust tempo
  if (config.mempoolEnabled) {
    mempoolInterval = setInterval(async () => {
      try {
        const feesRes = await fetch('https://mempool.space/api/v1/fees/recommended').then(r => r.json());
        if (feesRes) {
          const newTempo = Math.min(120, Math.max(30, Math.round(30 + (feesRes.fastestFee / 500) * 90)));
          Tone.getTransport().bpm.rampTo(newTempo, 5);
        }
      } catch {}
    }, 60000);
  }

  cleanup = () => {
    intervals.forEach(clearInterval);
    if (mempoolInterval) { clearInterval(mempoolInterval); mempoolInterval = null; }
    Tone.getTransport().stop();
    disposables.forEach(d => { try { d.dispose(); } catch {} });
    cleanup = null;
  };
}

export function stopSynthEngine() {
  if (cleanup) cleanup();
}
