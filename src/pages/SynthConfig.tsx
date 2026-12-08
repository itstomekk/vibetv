import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Slider } from '@/components/ui/slider';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from 'sonner';
import { ArrowLeft, Tv, Save, Play, Square, Volume2, VolumeX, Music, Trash2, Plus, Copy } from 'lucide-react';
import * as Tone from 'tone';

interface SynthConfig {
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

interface Preset {
  id: string;
  name: string;
  config_json: SynthConfig;
  created_at: string;
}

interface Assignment {
  id: string;
  scope_type: string;
  scope_id: string | null;
  preset_id: string;
  enabled: boolean;
}

interface ScreenItem {
  id: string;
  name: string;
  slug: string;
}

const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const SCALES = ['minor', 'major', 'pentatonic', 'dorian', 'mixolydian', 'blues', 'chromatic'];
const SYNTH_TYPES = ['sine', 'triangle', 'square', 'sawtooth', 'am', 'fm'];
const NOISE_TYPES = ['white', 'pink', 'brown'];
const DELAY_TIMES = ['16n', '8n', '4n', '2n', '1n'];
const FILTER_TYPES = ['lowpass', 'highpass', 'bandpass'];

const SCALE_INTERVALS: Record<string, number[]> = {
  minor: [0, 2, 3, 5, 7, 8, 10],
  major: [0, 2, 4, 5, 7, 9, 11],
  pentatonic: [0, 2, 4, 7, 9],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  blues: [0, 3, 5, 6, 7, 10],
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
};

const DEFAULT_CONFIG: SynthConfig = {
  enabled: false, masterVolume: -12, tempo: 60, rootNote: 'C', scale: 'minor',
  synthType: 'am',
  drone: { enabled: true, volume: -20, octave: 2 },
  pluck: { enabled: true, volume: -15, density: 0.3, octaveRange: [3, 5] },
  texture: { enabled: false, volume: -25, type: 'brown' },
  reverb: { decay: 4, wet: 0.6 },
  delay: { time: '8n', feedback: 0.3, wet: 0.2 },
  filter: { frequency: 2000, type: 'lowpass' },
  humanization: 0.2,
  mempoolEnabled: false,
  mempoolMapping: { feesToTempo: true, blockHeightToRoot: true, mempoolSizeToTexture: true, hashrateToDrone: true },
};

// Audio engine for preview
let previewPlaying = false;
let previewCleanup: (() => void) | null = null;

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

async function startPreview(config: SynthConfig) {
  if (previewPlaying) stopPreview();
  await Tone.start();
  Tone.getTransport().bpm.value = config.tempo;

  const master = new Tone.Volume(config.masterVolume).toDestination();
  const reverb = new Tone.Reverb({ decay: config.reverb.decay, wet: config.reverb.wet }).connect(master);
  const delay = new Tone.FeedbackDelay({
    delayTime: config.delay.time,
    feedback: config.delay.feedback,
    wet: config.delay.wet,
  }).connect(reverb);
  const filter = new Tone.Filter({
    frequency: config.filter.frequency,
    type: config.filter.type as BiquadFilterType,
  }).connect(delay);

  const disposables: Tone.ToneAudioNode[] = [master, reverb, delay, filter];
  const intervals: number[] = [];

  // Drone
  if (config.drone.enabled) {
    const droneNote = `${config.rootNote}${config.drone.octave}`;
    const droneSynth = new Tone.Synth({
      oscillator: { type: config.synthType as any },
      envelope: { attack: 2, decay: 0, sustain: 1, release: 4 },
      volume: config.drone.volume,
    }).connect(filter);
    droneSynth.triggerAttack(droneNote);
    disposables.push(droneSynth);
  }

  // Pluck notes
  if (config.pluck.enabled) {
    const scaleNotes = getScaleNotes(config.rootNote, config.scale, config.pluck.octaveRange);
    const pluckSynth = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: config.synthType as any },
      envelope: { attack: 0.05, decay: 0.8, sustain: 0.1, release: 1.5 },
      volume: config.pluck.volume,
    }).connect(filter);
    disposables.push(pluckSynth);

    const baseInterval = Math.max(200, 2000 / Math.max(0.1, config.pluck.density));
    const pluckLoop = setInterval(() => {
      if (Math.random() > config.pluck.density * 1.5) return;
      const note = scaleNotes[Math.floor(Math.random() * scaleNotes.length)];
      const humanize = config.humanization * 0.1;
      const dur = 0.3 + Math.random() * 0.7;
      try {
        pluckSynth.triggerAttackRelease(note, dur);
      } catch {}
    }, baseInterval + Math.random() * baseInterval * config.humanization);
    intervals.push(pluckLoop as unknown as number);
  }

  // Texture / noise
  if (config.texture.enabled) {
    const noise = new Tone.Noise({
      type: config.texture.type as any,
      volume: config.texture.volume,
    }).connect(filter);
    noise.start();
    disposables.push(noise);
  }

  Tone.getTransport().start();
  previewPlaying = true;

  previewCleanup = () => {
    intervals.forEach(clearInterval);
    Tone.getTransport().stop();
    disposables.forEach(d => { try { d.dispose(); } catch {} });
    previewPlaying = false;
    previewCleanup = null;
  };
}

function stopPreview() {
  if (previewCleanup) previewCleanup();
  previewPlaying = false;
}

export default function SynthConfigPage() {
  const [presets, setPresets] = useState<Preset[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [screens, setScreens] = useState<ScreenItem[]>([]);
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(null);
  const [editConfig, setEditConfig] = useState<SynthConfig>(DEFAULT_CONFIG);
  const [editName, setEditName] = useState('');
  const [isPlaying, setIsPlaying] = useState(false);
  const [saving, setSaving] = useState(false);
  const [muteAll, setMuteAll] = useState(false);
  const [tab, setTab] = useState('presets');

  const loadData = async () => {
    const [presetsRes, assignRes, screensRes] = await Promise.all([
      supabase.from('synth_presets').select('*').order('created_at'),
      supabase.from('synth_assignments').select('*'),
      supabase.from('channels').select('id, name, slug').order('name'),
    ]);
    setPresets((presetsRes.data || []) as unknown as Preset[]);
    setAssignments((assignRes.data || []) as unknown as Assignment[]);
    setScreens((screensRes.data || []) as unknown as ScreenItem[]);

    if (!selectedPresetId && presetsRes.data?.length) {
      const first = presetsRes.data[0] as unknown as Preset;
      setSelectedPresetId(first.id);
      setEditConfig(first.config_json);
      setEditName(first.name);
    }
  };

  useEffect(() => { loadData(); return () => stopPreview(); }, []);

  const selectPreset = (preset: Preset) => {
    stopPreview(); setIsPlaying(false);
    setSelectedPresetId(preset.id);
    setEditConfig(preset.config_json);
    setEditName(preset.name);
  };

  const updateConfig = (path: string, value: any) => {
    setEditConfig(prev => {
      const next = JSON.parse(JSON.stringify(prev));
      const parts = path.split('.');
      let obj: any = next;
      for (let i = 0; i < parts.length - 1; i++) obj = obj[parts[i]];
      obj[parts[parts.length - 1]] = value;
      return next;
    });
  };

  const savePreset = async () => {
    if (!selectedPresetId) return;
    setSaving(true);
    await supabase.from('synth_presets').update({ name: editName, config_json: editConfig as any, updated_at: new Date().toISOString() }).eq('id', selectedPresetId);
    setSaving(false);
    toast.success('Preset saved');
    loadData();
  };

  const createPreset = async () => {
    const { data } = await supabase.from('synth_presets').insert({ name: 'New Preset', config_json: DEFAULT_CONFIG as any }).select().single();
    if (data) {
      const p = data as unknown as Preset;
      setSelectedPresetId(p.id);
      setEditConfig(p.config_json);
      setEditName(p.name);
      toast.success('Preset created');
      loadData();
    }
  };

  const duplicatePreset = async () => {
    const { data } = await supabase.from('synth_presets').insert({ name: `${editName} (copy)`, config_json: editConfig as any }).select().single();
    if (data) {
      toast.success('Duplicated');
      loadData();
    }
  };

  const deletePreset = async () => {
    if (!selectedPresetId || !confirm('Delete this preset?')) return;
    await supabase.from('synth_presets').delete().eq('id', selectedPresetId);
    setSelectedPresetId(null);
    toast.success('Deleted');
    loadData();
  };

  const togglePreview = async () => {
    if (isPlaying) {
      stopPreview();
      setIsPlaying(false);
    } else {
      await startPreview(editConfig);
      setIsPlaying(true);
    }
  };

  // Assignments
  const getAssignmentForScreen = (screenId: string) =>
    assignments.find(a => a.scope_type === 'tv' && a.scope_id === screenId);

  const getGlobalAssignment = () =>
    assignments.find(a => a.scope_type === 'global');

  const assignPresetToScreen = async (screenId: string, presetId: string) => {
    const existing = getAssignmentForScreen(screenId);
    if (existing) {
      await supabase.from('synth_assignments').update({ preset_id: presetId, enabled: true }).eq('id', existing.id);
    } else {
      await supabase.from('synth_assignments').insert({ scope_type: 'tv', scope_id: screenId, preset_id: presetId, enabled: true });
    }
    toast.success('Assigned');
    loadData();
  };

  const removeScreenAssignment = async (screenId: string) => {
    const existing = getAssignmentForScreen(screenId);
    if (existing) {
      await supabase.from('synth_assignments').delete().eq('id', existing.id);
      toast.success('Removed override');
      loadData();
    }
  };

  const setGlobalPreset = async (presetId: string) => {
    const existing = getGlobalAssignment();
    if (existing) {
      await supabase.from('synth_assignments').update({ preset_id: presetId, enabled: !muteAll }).eq('id', existing.id);
    } else {
      await supabase.from('synth_assignments').insert({ scope_type: 'global', scope_id: null, preset_id: presetId, enabled: !muteAll });
    }
    toast.success('Global default set');
    loadData();
  };

  const toggleMuteAll = async () => {
    const next = !muteAll;
    setMuteAll(next);
    // Disable all assignments
    for (const a of assignments) {
      await supabase.from('synth_assignments').update({ enabled: !next }).eq('id', a.id);
    }
    if (next) { stopPreview(); setIsPlaying(false); }
    toast.success(next ? 'All audio muted' : 'Audio unmuted');
    loadData();
  };

  const getPresetName = (id: string) => presets.find(p => p.id === id)?.name || 'Unknown';

  const getScreenInheritance = (screenId: string) => {
    const tvAssign = getAssignmentForScreen(screenId);
    if (tvAssign) return { label: 'Custom config for this TV', presetName: getPresetName(tvAssign.preset_id), type: 'tv' as const };
    const global = getGlobalAssignment();
    if (global) return { label: 'Using global default', presetName: getPresetName(global.preset_id), type: 'global' as const };
    return { label: 'No audio configured', presetName: '', type: 'none' as const };
  };

  const selectedPreset = presets.find(p => p.id === selectedPresetId);

  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-6xl mx-auto p-6 space-y-6">
        {/* Header */}
        <div className="flex items-center gap-4">
          <Link to="/">
            <Button variant="ghost" size="sm"><ArrowLeft className="w-4 h-4 mr-1" /> Home</Button>
          </Link>
          <div className="flex items-center gap-2.5 flex-1">
            <div className="w-8 h-8 rounded-md bg-primary/10 border border-primary/30 flex items-center justify-center">
              <Music className="w-4 h-4 text-primary" />
            </div>
            <span className="text-lg font-bold tracking-tight">
              <span className="text-primary">Synth</span><span className="text-foreground"> Config</span>
            </span>
          </div>
          <Button variant={muteAll ? 'destructive' : 'outline'} size="sm" onClick={toggleMuteAll}>
            {muteAll ? <VolumeX className="w-4 h-4 mr-1" /> : <Volume2 className="w-4 h-4 mr-1" />}
            {muteAll ? 'Unmute All' : 'Mute All'}
          </Button>
        </div>

        <Tabs value={tab} onValueChange={setTab}>
          <TabsList>
            <TabsTrigger value="presets">Presets</TabsTrigger>
            <TabsTrigger value="assignments">TV Assignments</TabsTrigger>
          </TabsList>

          {/* Presets Tab */}
          <TabsContent value="presets">
            <div className="grid grid-cols-1 lg:grid-cols-[280px_1fr] gap-6">
              {/* Preset list */}
              <div className="space-y-3">
                <Button size="sm" onClick={createPreset} className="w-full gap-1">
                  <Plus className="w-4 h-4" /> New Preset
                </Button>
                <div className="space-y-1">
                  {presets.map(p => (
                    <button key={p.id} onClick={() => selectPreset(p)}
                      className={`w-full text-left px-3 py-2 rounded-md text-sm transition-colors ${
                        p.id === selectedPresetId ? 'bg-primary/10 text-primary border border-primary/30' : 'hover:bg-muted border border-transparent'
                      }`}>
                      <p className="font-medium truncate">{p.name}</p>
                      <p className="text-[10px] text-muted-foreground mt-0.5">
                        {(p.config_json as SynthConfig).enabled ? '🟢 Enabled' : '⚫ Disabled'}
                      </p>
                    </button>
                  ))}
                </div>
              </div>

              {/* Preset editor */}
              {selectedPreset ? (
                <div className="space-y-4">
                  {/* Name + actions */}
                  <div className="flex items-center gap-3">
                    <Input value={editName} onChange={(e) => setEditName(e.target.value)}
                      className="text-lg font-bold border-none bg-transparent px-0 h-auto focus-visible:ring-0" placeholder="Preset name" />
                    <Button size="sm" onClick={togglePreview} variant={isPlaying ? 'destructive' : 'outline'}>
                      {isPlaying ? <Square className="w-4 h-4 mr-1" /> : <Play className="w-4 h-4 mr-1" />}
                      {isPlaying ? 'Stop' : 'Preview'}
                    </Button>
                    <Button size="sm" onClick={duplicatePreset} variant="outline"><Copy className="w-4 h-4" /></Button>
                    <Button size="sm" onClick={deletePreset} variant="ghost" className="text-destructive"><Trash2 className="w-4 h-4" /></Button>
                    <Button size="sm" onClick={savePreset} disabled={saving} className="gap-1">
                      <Save className="w-4 h-4" /> {saving ? 'Saving...' : 'Save'}
                    </Button>
                  </div>

                  {/* Enable toggle */}
                  <Card><CardContent className="p-4 flex items-center justify-between">
                    <div>
                      <p className="font-medium text-sm">Music Enabled</p>
                      <p className="text-xs text-muted-foreground">When assigned to a TV, music will play</p>
                    </div>
                    <Switch checked={editConfig.enabled} onCheckedChange={(v) => updateConfig('enabled', v)} />
                  </CardContent></Card>

                  {/* Mempool.space Data Mapping */}
                  <Card><CardContent className="p-4 space-y-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="font-medium text-sm">Mempool.space Sonification</p>
                        <p className="text-xs text-muted-foreground">Use live Bitcoin mempool data to modulate synth parameters</p>
                      </div>
                      <Switch checked={editConfig.mempoolEnabled || false} onCheckedChange={(v) => updateConfig('mempoolEnabled', v)} />
                    </div>
                    {editConfig.mempoolEnabled && (
                      <div className="space-y-3 border-t border-border pt-3">
                        <div className="flex items-center justify-between">
                          <div>
                            <p className="text-sm">Fees → Tempo</p>
                            <p className="text-[10px] text-muted-foreground">Higher fees = faster tempo</p>
                          </div>
                          <Switch checked={editConfig.mempoolMapping?.feesToTempo ?? true} onCheckedChange={(v) => updateConfig('mempoolMapping', { ...(editConfig.mempoolMapping || {}), feesToTempo: v })} />
                        </div>
                        <div className="flex items-center justify-between">
                          <div>
                            <p className="text-sm">Block Height → Root Note</p>
                            <p className="text-[10px] text-muted-foreground">Root note cycles with each new block</p>
                          </div>
                          <Switch checked={editConfig.mempoolMapping?.blockHeightToRoot ?? true} onCheckedChange={(v) => updateConfig('mempoolMapping', { ...(editConfig.mempoolMapping || {}), blockHeightToRoot: v })} />
                        </div>
                        <div className="flex items-center justify-between">
                          <div>
                            <p className="text-sm">Mempool Size → Texture</p>
                            <p className="text-[10px] text-muted-foreground">More unconfirmed txs = louder ambient noise</p>
                          </div>
                          <Switch checked={editConfig.mempoolMapping?.mempoolSizeToTexture ?? true} onCheckedChange={(v) => updateConfig('mempoolMapping', { ...(editConfig.mempoolMapping || {}), mempoolSizeToTexture: v })} />
                        </div>
                        <div className="flex items-center justify-between">
                          <div>
                            <p className="text-sm">Hour Fee → Pluck Density</p>
                            <p className="text-[10px] text-muted-foreground">Fee pressure drives note frequency</p>
                          </div>
                          <Switch checked={editConfig.mempoolMapping?.hashrateToDrone ?? true} onCheckedChange={(v) => updateConfig('mempoolMapping', { ...(editConfig.mempoolMapping || {}), hashrateToDrone: v })} />
                        </div>
                        <p className="text-[10px] text-muted-foreground italic">Data refreshes every 60s during playback. Manual settings become initial values that mempool data modulates.</p>
                      </div>
                    )}
                  </CardContent></Card>
                  <Card><CardHeader className="pb-2"><CardTitle className="text-sm">Master</CardTitle></CardHeader>
                    <CardContent className="p-4 pt-0 space-y-4">
                      <div className="space-y-2">
                        <Label>Volume ({editConfig.masterVolume} dB)</Label>
                        <Slider value={[editConfig.masterVolume]} onValueChange={([v]) => updateConfig('masterVolume', v)} min={-40} max={0} step={1} />
                      </div>
                      <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <Label>Tempo ({editConfig.tempo} BPM)</Label>
                          <Slider value={[editConfig.tempo]} onValueChange={([v]) => updateConfig('tempo', v)} min={20} max={160} step={1} />
                        </div>
                        <div className="space-y-2">
                          <Label>Humanization ({Math.round(editConfig.humanization * 100)}%)</Label>
                          <Slider value={[editConfig.humanization]} onValueChange={([v]) => updateConfig('humanization', v)} min={0} max={1} step={0.05} />
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <Label>Root Note</Label>
                          <Select value={editConfig.rootNote} onValueChange={(v) => updateConfig('rootNote', v)}>
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>{NOTES.map(n => <SelectItem key={n} value={n}>{n}</SelectItem>)}</SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-2">
                          <Label>Scale</Label>
                          <Select value={editConfig.scale} onValueChange={(v) => updateConfig('scale', v)}>
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>{SCALES.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
                          </Select>
                        </div>
                      </div>
                      <div className="space-y-2">
                        <Label>Synth Type</Label>
                        <Select value={editConfig.synthType} onValueChange={(v) => updateConfig('synthType', v)}>
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>{SYNTH_TYPES.map(t => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                        </Select>
                      </div>
                    </CardContent>
                  </Card>

                  {/* Drone */}
                  <Card><CardContent className="p-4 space-y-4">
                    <div className="flex items-center justify-between">
                      <p className="font-medium text-sm">Drone</p>
                      <Switch checked={editConfig.drone.enabled} onCheckedChange={(v) => updateConfig('drone.enabled', v)} />
                    </div>
                    {editConfig.drone.enabled && (
                      <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <Label>Volume ({editConfig.drone.volume} dB)</Label>
                          <Slider value={[editConfig.drone.volume]} onValueChange={([v]) => updateConfig('drone.volume', v)} min={-40} max={0} step={1} />
                        </div>
                        <div className="space-y-2">
                          <Label>Octave ({editConfig.drone.octave})</Label>
                          <Slider value={[editConfig.drone.octave]} onValueChange={([v]) => updateConfig('drone.octave', v)} min={1} max={5} step={1} />
                        </div>
                      </div>
                    )}
                  </CardContent></Card>

                  {/* Pluck */}
                  <Card><CardContent className="p-4 space-y-4">
                    <div className="flex items-center justify-between">
                      <p className="font-medium text-sm">Pluck / Melody</p>
                      <Switch checked={editConfig.pluck.enabled} onCheckedChange={(v) => updateConfig('pluck.enabled', v)} />
                    </div>
                    {editConfig.pluck.enabled && (
                      <>
                        <div className="grid grid-cols-2 gap-4">
                          <div className="space-y-2">
                            <Label>Volume ({editConfig.pluck.volume} dB)</Label>
                            <Slider value={[editConfig.pluck.volume]} onValueChange={([v]) => updateConfig('pluck.volume', v)} min={-40} max={0} step={1} />
                          </div>
                          <div className="space-y-2">
                            <Label>Density ({Math.round(editConfig.pluck.density * 100)}%)</Label>
                            <Slider value={[editConfig.pluck.density]} onValueChange={([v]) => updateConfig('pluck.density', v)} min={0.05} max={1} step={0.05} />
                          </div>
                        </div>
                        <div className="grid grid-cols-2 gap-4">
                          <div className="space-y-2">
                            <Label>Min Octave ({editConfig.pluck.octaveRange[0]})</Label>
                            <Slider value={[editConfig.pluck.octaveRange[0]]} onValueChange={([v]) => updateConfig('pluck.octaveRange', [v, Math.max(v, editConfig.pluck.octaveRange[1])])} min={1} max={7} step={1} />
                          </div>
                          <div className="space-y-2">
                            <Label>Max Octave ({editConfig.pluck.octaveRange[1]})</Label>
                            <Slider value={[editConfig.pluck.octaveRange[1]]} onValueChange={([v]) => updateConfig('pluck.octaveRange', [Math.min(v, editConfig.pluck.octaveRange[0]), v])} min={1} max={7} step={1} />
                          </div>
                        </div>
                      </>
                    )}
                  </CardContent></Card>

                  {/* Texture/Noise */}
                  <Card><CardContent className="p-4 space-y-4">
                    <div className="flex items-center justify-between">
                      <p className="font-medium text-sm">Texture / Noise</p>
                      <Switch checked={editConfig.texture.enabled} onCheckedChange={(v) => updateConfig('texture.enabled', v)} />
                    </div>
                    {editConfig.texture.enabled && (
                      <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <Label>Volume ({editConfig.texture.volume} dB)</Label>
                          <Slider value={[editConfig.texture.volume]} onValueChange={([v]) => updateConfig('texture.volume', v)} min={-40} max={0} step={1} />
                        </div>
                        <div className="space-y-2">
                          <Label>Type</Label>
                          <Select value={editConfig.texture.type} onValueChange={(v) => updateConfig('texture.type', v)}>
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>{NOISE_TYPES.map(t => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                          </Select>
                        </div>
                      </div>
                    )}
                  </CardContent></Card>

                  {/* Effects */}
                  <Card><CardHeader className="pb-2"><CardTitle className="text-sm">Effects</CardTitle></CardHeader>
                    <CardContent className="p-4 pt-0 space-y-4">
                      <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <Label>Reverb Decay ({editConfig.reverb.decay}s)</Label>
                          <Slider value={[editConfig.reverb.decay]} onValueChange={([v]) => updateConfig('reverb.decay', v)} min={0.5} max={20} step={0.5} />
                        </div>
                        <div className="space-y-2">
                          <Label>Reverb Wet ({Math.round(editConfig.reverb.wet * 100)}%)</Label>
                          <Slider value={[editConfig.reverb.wet]} onValueChange={([v]) => updateConfig('reverb.wet', v)} min={0} max={1} step={0.05} />
                        </div>
                      </div>
                      <div className="grid grid-cols-3 gap-4">
                        <div className="space-y-2">
                          <Label>Delay Time</Label>
                          <Select value={editConfig.delay.time} onValueChange={(v) => updateConfig('delay.time', v)}>
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>{DELAY_TIMES.map(t => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-2">
                          <Label>Feedback ({Math.round(editConfig.delay.feedback * 100)}%)</Label>
                          <Slider value={[editConfig.delay.feedback]} onValueChange={([v]) => updateConfig('delay.feedback', v)} min={0} max={0.9} step={0.05} />
                        </div>
                        <div className="space-y-2">
                          <Label>Delay Wet ({Math.round(editConfig.delay.wet * 100)}%)</Label>
                          <Slider value={[editConfig.delay.wet]} onValueChange={([v]) => updateConfig('delay.wet', v)} min={0} max={1} step={0.05} />
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <Label>Filter Frequency ({editConfig.filter.frequency} Hz)</Label>
                          <Slider value={[editConfig.filter.frequency]} onValueChange={([v]) => updateConfig('filter.frequency', v)} min={100} max={10000} step={100} />
                        </div>
                        <div className="space-y-2">
                          <Label>Filter Type</Label>
                          <Select value={editConfig.filter.type} onValueChange={(v) => updateConfig('filter.type', v)}>
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>{FILTER_TYPES.map(t => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                          </Select>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                </div>
              ) : (
                <Card><CardContent className="py-12 text-center text-muted-foreground">
                  <Music className="w-12 h-12 mx-auto opacity-30 mb-4" />
                  <p>Select a preset to edit, or create a new one.</p>
                </CardContent></Card>
              )}
            </div>
          </TabsContent>

          {/* Assignments Tab */}
          <TabsContent value="assignments">
            <div className="space-y-4">
              {/* Global default */}
              <Card className="border-primary/20 bg-primary/5">
                <CardContent className="p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="font-medium text-sm">Global Default</p>
                      <p className="text-xs text-muted-foreground">
                        {getGlobalAssignment() ? `Using: ${getPresetName(getGlobalAssignment()!.preset_id)}` : 'No global default set'}
                      </p>
                    </div>
                    <Select value={getGlobalAssignment()?.preset_id || ''} onValueChange={(v) => setGlobalPreset(v)}>
                      <SelectTrigger className="w-[200px]"><SelectValue placeholder="Select preset..." /></SelectTrigger>
                      <SelectContent>
                        {presets.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                </CardContent>
              </Card>

              {/* Per-screen assignments */}
              <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">Per-TV Overrides</h3>
              {screens.length === 0 ? (
                <p className="text-sm text-muted-foreground">No screens found.</p>
              ) : (
                <div className="space-y-2">
                  {screens.map(screen => {
                    const inheritance = getScreenInheritance(screen.id);
                    return (
                      <Card key={screen.id}>
                        <CardContent className="p-4 flex items-center gap-4">
                          <Tv className="w-5 h-5 text-muted-foreground flex-shrink-0" />
                          <div className="flex-1 min-w-0">
                            <p className="font-medium text-sm">{screen.name}</p>
                            <p className="text-xs text-muted-foreground">
                              {inheritance.type === 'tv' && <span className="text-amber-500">⚡ {inheritance.label}: {inheritance.presetName}</span>}
                              {inheritance.type === 'global' && <span className="text-blue-500">🌐 {inheritance.label}: {inheritance.presetName}</span>}
                              {inheritance.type === 'none' && <span className="text-muted-foreground">— {inheritance.label}</span>}
                            </p>
                          </div>
                          <Select
                            value={getAssignmentForScreen(screen.id)?.preset_id || ''}
                            onValueChange={(v) => assignPresetToScreen(screen.id, v)}
                          >
                            <SelectTrigger className="w-[180px]"><SelectValue placeholder="Use global" /></SelectTrigger>
                            <SelectContent>
                              {presets.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                            </SelectContent>
                          </Select>
                          {getAssignmentForScreen(screen.id) && (
                            <Button variant="ghost" size="sm" onClick={() => removeScreenAssignment(screen.id)} className="text-muted-foreground">
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          )}
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>
              )}
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
