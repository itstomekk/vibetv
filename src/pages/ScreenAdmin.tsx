/**
 * ScreenAdmin.tsx — Per-channel "Control Room" admin page.
 *
 * ARCHITECTURE NOTES (for future agents):
 * ──────────────────────────────────────────
 * 1. FILE SIZE: 800+ lines. Should be refactored into sub-components:
 *    - SlideListPanel (playlist CRUD, reorder, thumbnails)
 *    - OverlayConfigPanel (clock, logo, ticker, progress border)
 *    - DisplaySettingsPanel (duration, auto-reload)
 *    - AddSlideDialog (multi-step wizard)
 *
 * 2. DUPLICATED INTERFACES: ScreenData, Slide, PlaylistItem, ChannelData
 *    are redefined in Player.tsx, PreviewPlayer.tsx, and here.
 *    → Extract to src/types/channel.ts and import everywhere.
 *
 * 3. HARDCODED ORIGIN: PUBLISHED_ORIGIN is duplicated here and Index.tsx.
 *    → Move to a shared config (e.g. src/lib/config.ts).
 *
 * 4. TYPE SAFETY: Uses `as unknown as ScreenData` casts; the data client
 *    (src/integrations/supabase/client.ts) is untyped since the D1 move.
 *
 * 5. DRAFT/SAVE PATTERN: The draft state + isDirty comparison via
 *    JSON.stringify works but is fragile for large objects. Consider
 *    a dedicated form library or a deep-equal utility.
 *
 * 6. FONT_OPTIONS: Shared between ticker & clock. If more overlays
 *    need fonts, extract to src/lib/constants.ts.
 */
import { useEffect, useState, useRef } from 'react';
import { useParams, Link } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Slider } from '@/components/ui/slider';
import { SliderWithButtons } from '@/components/ui/slider-with-buttons';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Progress } from '@/components/ui/progress';
import { toast } from 'sonner';
import { Plus, Trash2, Globe, Image, Video, Copy, Play, Monitor, Camera, Tv, ArrowLeft, Upload, Eye, Save, Minus, ChevronUp, ChevronDown, Pencil, Check, X, Link as LinkIcon, Clock, Youtube, Settings, Radio, Gauge, RefreshCw } from 'lucide-react';

import { PUBLISHED_ORIGIN } from '@/lib/config';
import { buildScreenshotUrl } from '@/lib/screenshot';
import TickerOverlay from '@/components/player/TickerOverlay';


interface Slide {
  id: string;
  type: string;
  title: string;
  url: string | null;
  duration: number;
  order_index: number;
  enabled: boolean;
  notes: string | null;
}

interface ScreenData {
  id: string;
  name: string;
  slug: string;
  user_id: string;
  ticker_enabled: boolean;
  ticker_height: number;
  ticker_bg_color: string;
  ticker_bg_opacity: number;
  ticker_text: string;
  ticker_speed: number;
  ticker_font_family: string;
  ticker_mode: string;
  show_progress_border: boolean;
  default_duration: number;
  autoplay_videos: boolean;
  mute_videos: boolean;
  logo_enabled: boolean;
  logo_url: string | null;
  logo_max_width: number;
  logo_x: number;
  logo_y: number;
  clock_enabled: boolean;
  clock_position: string;
  clock_show_blockheight: boolean;
  clock_font_family: string;
  clock_font_size: number;
  clock_color: string;
  clock_blockheight_font_size: number;
  clock_blockheight_color: string;
  progress_border_width: number;
  progress_border_color: string;
}

interface MediaItem {
  id: string;
  title: string;
  type: string;
  url: string | null;
  thumb_url: string | null;
}

const RELOAD_OPTIONS = [
  { label: 'Off', value: '0' },
  { label: '1 hour', value: String(3600000) },
  { label: '3 hours', value: String(10800000) },
  { label: '6 hours', value: String(21600000) },
  { label: '12 hours', value: String(43200000) },
];

const PRESET_OPTIONS = [
  { label: 'Device default', value: '' },
  { label: 'TV Safe', value: 'tv_safe' },
  { label: 'Minimal', value: 'minimal' },
  { label: 'Lite', value: 'lite' },
  { label: 'Balanced', value: 'balanced' },
  { label: 'Full', value: 'full' },
];

const FONT_OPTIONS = [
  'Inter', 'JetBrains Mono', 'Arial', 'Georgia', 'Times New Roman',
  'Verdana', 'Impact', 'Trebuchet MS', 'Courier New',
  'Roboto', 'Roboto Mono', 'Open Sans', 'Lato', 'Montserrat',
  'Oswald', 'Playfair Display', 'Source Code Pro', 'Merriweather', 'Raleway',
];

const CLOCK_POSITIONS = [
  { label: 'Top Left', value: 'top-left' },
  { label: 'Top Right', value: 'top-right' },
  { label: 'Bottom Left', value: 'bottom-left' },
  { label: 'Bottom Right', value: 'bottom-right' },
];

const typeIcons: Record<string, typeof Globe> = {
  website: Globe, image: Image, video: Video, screenshot: Camera, youtube: Youtube,
};

function PanelHeader({ title, icon: Icon, accent = 'blue', children }: { title: string; icon: typeof Monitor; accent?: string; children?: React.ReactNode }) {
  const colorMap: Record<string, string> = {
    blue: 'text-primary bg-primary/10 border-primary/20',
    green: 'text-green-400 bg-green-400/10 border-green-400/20',
    orange: 'text-orange-400 bg-orange-400/10 border-orange-400/20',
    red: 'text-red-400 bg-red-400/10 border-red-400/20',
  };
  const ledMap: Record<string, string> = { blue: 'bg-primary text-primary', green: 'bg-green-400 text-green-400', orange: 'bg-orange-400 text-orange-400', red: 'bg-red-400 text-red-400' };
  return (
    <div className="flex items-center justify-between px-4 py-2.5 border-b border-border">
      <div className="flex items-center gap-2">
        <div className={`status-led ${ledMap[accent]}`} />
        <Icon className={`w-3.5 h-3.5 ${colorMap[accent].split(' ')[0]}`} />
        <span className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground font-medium">{title}</span>
      </div>
      {children}
    </div>
  );
}

export default function ScreenAdmin() {
  const { slug } = useParams();
  const { user } = useAuth();
  const [screen, setScreen] = useState<ScreenData | null>(null);
  const [draft, setDraft] = useState<ScreenData | null>(null);
  const [slides, setSlides] = useState<Slide[]>([]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [autoReloadInterval, setAutoReloadInterval] = useState(0);
  const [playerPreset, setPlayerPreset] = useState('');
  const [playerConfigId, setPlayerConfigId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [saving, setSaving] = useState(false);
  const [editingTitleId, setEditingTitleId] = useState<string | null>(null);
  const [editingTitleValue, setEditingTitleValue] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const logoRef = useRef<HTMLInputElement>(null);

  const [slideSourceTab, setSlideSourceTab] = useState<'upload' | 'url' | 'library'>('upload');
  const [slideUrl, setSlideUrl] = useState('');
  /** How a URL slide should be rendered on the TV */
  const [slideUrlMethod, setSlideUrlMethod] = useState<'auto' | 'website' | 'screenshot' | 'image' | 'video' | 'youtube'>('auto');

  const [slideTitle, setSlideTitle] = useState('');
  const [slideDuration, setSlideDuration] = useState(10);
  const [slideIframeZoom, setSlideIframeZoom] = useState(100);
  const [mediaItems, setMediaItems] = useState<MediaItem[]>([]);
  const [slideUploading, setSlideUploading] = useState(false);
  const [slideUploadProgress, setSlideUploadProgress] = useState({ done: 0, total: 0 });
  const slideFileRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);

  const isDirty = screen && draft ? JSON.stringify(screen) !== JSON.stringify(draft) : false;

  const load = async () => {
    if (!slug) return;
    const { data: ch } = await supabase.from('channels').select('*').eq('slug', slug).single();
    if (!ch) { setLoading(false); return; }
    const screenData = ch as unknown as ScreenData;
    setScreen(screenData);
    setDraft({ ...screenData });
    const [itemsRes, pcRes] = await Promise.all([
      supabase.from('playlist_items').select('id, type, title, url, duration, order_index, enabled, content, media_id, notes').eq('channel_id', ch.id).order('order_index'),
      supabase.from('player_configs').select('id, config_json').eq('channel_id', ch.id).maybeSingle(),
    ]);
    setSlides((itemsRes.data as Slide[]) || []);
    if (pcRes.data) {
      setPlayerConfigId(pcRes.data.id);
      const cfg = pcRes.data.config_json as any;
      setAutoReloadInterval(cfg?.autoReloadInterval || 0);
      setPlayerPreset(cfg?.playerPreset || '');
    }
    setLoading(false);
  };

  const loadMedia = async () => {
    if (!screen) return;
    const { data } = await supabase.from('media').select('id, title, type, url, thumb_url').eq('user_id', screen.user_id).order('created_at', { ascending: false });
    setMediaItems((data as MediaItem[]) || []);
  };

  useEffect(() => { load(); }, [slug]);
  useEffect(() => { if (dialogOpen && screen) loadMedia(); }, [dialogOpen, screen]);

  const tvUrl = screen ? `${PUBLISHED_ORIGIN}/s/${screen.slug}` : '';
  const previewUrl = screen ? `${PUBLISHED_ORIGIN}/s/${screen.slug}/preview` : '';

  const saveChanges = async () => {
    if (!screen || !draft) return;
    setSaving(true);
    const { id, user_id, ...patch } = draft;
    await supabase.from('channels').update(patch as any).eq('id', screen.id);
    setScreen({ ...draft });
    setSaving(false);
    toast.success('Saved!');
  };

  const updateDraft = (patch: Partial<ScreenData>) => setDraft(prev => prev ? { ...prev, ...patch } : prev);

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || !user || !screen) return;
    const fileList = Array.from(files).filter(f => f.type.startsWith('image/') || f.type.startsWith('video/'));
    if (fileList.length === 0) { toast.error('No supported files'); return; }
    setUploading(true); setUploadProgress(0);
    for (let i = 0; i < fileList.length; i++) {
      const file = fileList[i];
      const isVideo = file.type.startsWith('video/');
      const ext = file.name.split('.').pop();
      const path = `${user.id}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
      const { error } = await supabase.storage.from('media').upload(path, file);
      if (error) { toast.error(`Failed: ${file.name}`); continue; }
      const { data: { publicUrl } } = supabase.storage.from('media').getPublicUrl(path);
      await supabase.from('media').insert({ user_id: user.id, type: isVideo ? 'video' : 'image', title: file.name, url: publicUrl, storage_path: path, file_size: file.size });
      setUploadProgress(Math.round(((i + 1) / fileList.length) * 100));
    }
    setUploading(false); toast.success('Uploaded!');
    if (fileRef.current) fileRef.current.value = '';
    loadMedia();
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !user || !screen) return;
    if (!file.type.startsWith('image/')) { toast.error('Please upload an image'); return; }
    const ext = file.name.split('.').pop();
    const path = `${user.id}/logo-${Date.now()}.${ext}`;
    const { error } = await supabase.storage.from('media').upload(path, file);
    if (error) { toast.error('Upload failed'); return; }
    const { data: { publicUrl } } = supabase.storage.from('media').getPublicUrl(path);
    updateDraft({ logo_url: publicUrl, logo_enabled: true });
    toast.success('Logo uploaded');
    if (logoRef.current) logoRef.current.value = '';
  };

  /** Detect video duration from a URL using a hidden <video> element */
  const detectVideoDuration = (url: string): Promise<number> => {
    return new Promise((resolve) => {
      const video = document.createElement('video');
      video.preload = 'metadata';
      video.onloadedmetadata = () => {
        const dur = Math.round(video.duration);
        resolve(dur > 0 ? dur : 10);
      };
      video.onerror = () => resolve(10); // fallback
      video.src = url;
    });
  };

  /** Upload multiple files, create slides for each automatically */
  const handleSlideFilesUpload = async (files: FileList | File[]) => {
    if (!user || !screen) return;
    const fileList = Array.from(files).filter(f => f.type.startsWith('image/') || f.type.startsWith('video/'));
    if (fileList.length === 0) { toast.error('No supported image/video files'); return; }

    setSlideUploading(true);
    setSlideUploadProgress({ done: 0, total: fileList.length });
    let addedCount = 0;

    for (let i = 0; i < fileList.length; i++) {
      const file = fileList[i];
      const isVideo = file.type.startsWith('video/');
      const ext = file.name.split('.').pop();
      const path = `${user.id}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;

      const { error } = await supabase.storage.from('media').upload(path, file);
      if (error) { toast.error(`Failed: ${file.name}`); continue; }

      const { data: { publicUrl } } = supabase.storage.from('media').getPublicUrl(path);
      // Save to media library
      await supabase.from('media').insert({ user_id: user.id, type: isVideo ? 'video' : 'image', title: file.name, url: publicUrl, storage_path: path, file_size: file.size });

      // Auto-detect video duration
      let duration = draft?.default_duration || 10;
      if (isVideo) {
        duration = await detectVideoDuration(publicUrl);
      }

      // Create slide directly
      await supabase.from('playlist_items').insert({
        channel_id: screen.id, user_id: user.id, type: isVideo ? 'video' : 'image',
        title: file.name, url: publicUrl, duration, order_index: slides.length + addedCount,
      });
      addedCount++;
      setSlideUploadProgress({ done: i + 1, total: fileList.length });
    }

    setSlideUploading(false);
    setSlideUploadProgress({ done: 0, total: 0 });
    toast.success(`${addedCount} slide(s) added`);
    setDialogOpen(false);
    load();
    loadMedia();
  };

  const handleSlideFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) handleSlideFilesUpload(e.target.files);
    if (slideFileRef.current) slideFileRef.current.value = '';
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.files.length) handleSlideFilesUpload(e.dataTransfer.files);
  };

  const resetSlideDialog = () => { setSlideSourceTab('upload'); setSlideUrl(''); setSlideTitle(''); setSlideUrlMethod('auto'); setSlideDuration(draft?.default_duration || 10); setSlideIframeZoom(100); };

  /** Detect type from URL */
  const detectSlideType = (url: string): string => {
    if (/youtube\.com|youtu\.be/i.test(url)) return 'youtube';
    if (/\.(mp4|webm|mov|avi)(\?|$)/i.test(url)) return 'video';
    if (/\.(jpg|jpeg|png|gif|webp|svg|bmp)(\?|$)/i.test(url)) return 'image';
    return 'website';
  };

  const addSlide = async () => {
    if (!screen || !user || !slideUrl.trim()) return;
    const type = slideUrlMethod === 'auto' ? detectSlideType(slideUrl) : slideUrlMethod;
    // "screenshot" slides store a forced 16:9 capture URL; everything else stores the raw URL.
    const finalUrl = type === 'screenshot' ? buildScreenshotUrl(slideUrl) : slideUrl;
    await supabase.from('playlist_items').insert({
      channel_id: screen.id, user_id: user.id, type, title: slideTitle || `${type} slide`,
      url: finalUrl, duration: slideDuration, order_index: slides.length,
      notes: type === 'website' ? JSON.stringify({ iframeZoom: slideIframeZoom }) : null,
    });
    toast.success('Slide added'); setDialogOpen(false); resetSlideDialog(); load();
  };


  const selectFromLibrary = async (item: MediaItem) => {
    if (!screen || !user) return;
    let duration = draft?.default_duration || 10;
    if (item.type === 'video' && item.url) {
      duration = await detectVideoDuration(item.url);
    }
    await supabase.from('playlist_items').insert({
      channel_id: screen.id, user_id: user.id, type: item.type,
      title: item.title, url: item.url, duration, order_index: slides.length,
    });
    toast.success('Slide added from library'); load();
  };
  const deleteSlide = async (id: string) => { await supabase.from('playlist_items').delete().eq('id', id); setSlides(slides.filter(s => s.id !== id)); toast.success('Removed'); };
  const toggleSlide = async (id: string, enabled: boolean) => { await supabase.from('playlist_items').update({ enabled }).eq('id', id); setSlides(slides.map(s => s.id === id ? { ...s, enabled } : s)); };

  const moveSlide = async (index: number, dir: -1 | 1) => {
    const ni = index + dir;
    if (ni < 0 || ni >= slides.length) return;
    const updated = [...slides];
    [updated[index], updated[ni]] = [updated[ni], updated[index]];
    updated.forEach((s, i) => s.order_index = i);
    setSlides(updated);
    await Promise.all(updated.map(s => supabase.from('playlist_items').update({ order_index: s.order_index }).eq('id', s.id)));
  };

  const updateSlideDuration = async (id: string, duration: number) => {
    const d = Math.max(1, Math.min(999, duration));
    await supabase.from('playlist_items').update({ duration: d }).eq('id', id);
    setSlides(slides.map(s => s.id === id ? { ...s, duration: d } : s));
  };

  const getIframeZoom = (slide: Slide): number => {
    try {
      const parsed = JSON.parse(slide.notes || '{}') as { iframeZoom?: number };
      return Number.isFinite(parsed.iframeZoom) ? Math.max(25, Math.min(200, Number(parsed.iframeZoom))) : 100;
    } catch { return 100; }
  };

  const updateIframeZoom = async (slide: Slide, zoom: number) => {
    const iframeZoom = Math.max(25, Math.min(200, zoom));
    const notes = JSON.stringify({ iframeZoom });
    await supabase.from('playlist_items').update({ notes }).eq('id', slide.id);
    setSlides(current => current.map(item => item.id === slide.id ? { ...item, notes } : item));
  };

  const saveSlideTitle = async (id: string) => {
    if (!editingTitleValue.trim()) { setEditingTitleId(null); return; }
    await supabase.from('playlist_items').update({ title: editingTitleValue.trim() }).eq('id', id);
    setSlides(slides.map(s => s.id === id ? { ...s, title: editingTitleValue.trim() } : s));
    setEditingTitleId(null); toast.success('Title updated');
  };

  const deleteScreen = async () => {
    if (!screen || !confirm('Delete this screen and all its slides?')) return;
    await supabase.from('playlist_items').delete().eq('channel_id', screen.id);
    await supabase.from('access_tokens').delete().eq('channel_id', screen.id);
    await supabase.from('player_configs').delete().eq('channel_id', screen.id);
    await supabase.from('channels').delete().eq('id', screen.id);
    toast.success('Screen deleted'); window.location.href = '/';
  };

  /** Persists the player config for this screen (auto-reload + player preset). */
  const savePlayerConfig = async (patch: { autoReloadInterval?: number; playerPreset?: string }) => {
    if (!screen) return;
    const cfg = {
      autoReloadInterval: patch.autoReloadInterval ?? autoReloadInterval,
      playerPreset: patch.playerPreset ?? playerPreset,
      kioskMode: true,
      showCursor: false,
    };
    if (playerConfigId) {
      await supabase.from('player_configs').update({ config_json: cfg as any }).eq('id', playerConfigId);
    } else {
      const { data } = await supabase.from('player_configs').insert({ channel_id: screen.id, config_json: cfg as any }).select('id').single();
      if (data) setPlayerConfigId(data.id);
    }
  };

  const updateReload = async (value: string) => {
    const newInterval = parseInt(value);
    await savePlayerConfig({ autoReloadInterval: newInterval });
    setAutoReloadInterval(newInterval); toast.success('Auto-reload updated');
  };

  const updatePlayerPreset = async (value: string) => {
    await savePlayerConfig({ playerPreset: value });
    setPlayerPreset(value);
    toast.success(value ? `Player mode set to ${value}` : 'Player mode reset to device default');
  };

  const getSlideThumb = (slide: Slide) => {
    if (!slide.url) return null;
    if (slide.type === 'image' || slide.type === 'screenshot') return slide.url;
    if (slide.type === 'video') return slide.url;
    if (slide.type === 'website') return `https://image.thum.io/get/width/320/crop/180/${slide.url}`;
    if (slide.type === 'youtube') {
      const match = slide.url?.match(/(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|watch\?v=|shorts\/))([^?&/#]+)/);
      return match ? `https://img.youtube.com/vi/${match[1]}/mqdefault.jpg` : null;
    }
    return null;
  };

  if (loading) return (
    <div className="min-h-screen flex items-center justify-center bg-background">
      <div className="w-3 h-3 bg-primary rounded-full live-pulse" />
    </div>
  );

  if (!screen || !draft) return (
    <div className="min-h-screen flex items-center justify-center bg-background">
      <div className="text-center">
        <Monitor className="w-12 h-12 mx-auto text-muted-foreground/30 mb-4" />
        <p className="text-muted-foreground">Screen not found</p>
        <Link to="/" className="mt-4 inline-block"><Button variant="outline" size="sm">Back to Home</Button></Link>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-background relative overflow-hidden">
      {/* Grid background */}
      <div className="absolute inset-0 opacity-[0.015]" style={{
        backgroundImage: 'linear-gradient(hsl(200 85% 55%) 1px, transparent 1px), linear-gradient(90deg, hsl(200 85% 55%) 1px, transparent 1px)',
        backgroundSize: '40px 40px',
      }} />

      <div className="relative z-10 p-4 md:p-6 space-y-4 max-w-[1400px] mx-auto">
        {/* Top bar */}
        <div className="flex items-center gap-4">
          <Link to="/"><Button variant="ghost" size="sm" className="gap-1.5 text-muted-foreground hover:text-foreground"><ArrowLeft className="w-3.5 h-3.5" /> Back</Button></Link>
          <div className="flex items-center gap-2 flex-1">
            <div className="w-7 h-7 rounded bg-primary/10 border border-primary/20 flex items-center justify-center">
              <Tv className="w-3.5 h-3.5 text-primary" />
            </div>
            <span className="text-sm font-bold"><span className="text-primary">Vibe</span><span className="text-foreground">TV</span></span>
            <span className="text-[10px] font-mono text-muted-foreground uppercase tracking-widest ml-2">Control Room</span>
          </div>
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5">
              <div className="status-led bg-green-400 text-green-400" />
              <span className="text-[10px] font-mono text-muted-foreground uppercase">Live</span>
            </div>
            {isDirty && (
              <Button onClick={saveChanges} disabled={saving} size="sm" className="gap-1.5 bg-primary hover:bg-primary/90">
                <Save className="w-3.5 h-3.5" /> {saving ? 'Saving...' : 'Save'}
              </Button>
            )}
          </div>
        </div>

        {/* Screen name */}
        <div className="monitor-frame px-4 py-3">
          <Input
            value={draft.name}
            onChange={(e) => updateDraft({ name: e.target.value })}
            className="text-xl font-bold border-none bg-transparent px-0 h-auto focus-visible:ring-0 focus-visible:ring-offset-0"
            placeholder="Screen name"
          />
          <div className="flex items-center gap-4 mt-1">
            <p className="text-xs text-muted-foreground font-mono">/s/{screen.slug}</p>
            <button onClick={() => { navigator.clipboard.writeText(tvUrl); toast.success('Copied!'); }} className="flex items-center gap-1 text-[10px] font-mono text-primary hover:text-primary/80 transition-colors">
              <Copy className="w-3 h-3" /> Copy TV URL
            </button>
          </div>
        </div>

        {/* Main grid: Preview + Slides side by side on desktop */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Left: Main preview monitor */}
          <div className="lg:col-span-2 monitor-frame">
            <PanelHeader title="Program Output" icon={Monitor} accent="green">
              <div className="flex items-center gap-1">
                <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => {
                  const iframe = document.getElementById('admin-preview-iframe') as HTMLIFrameElement;
                  iframe?.contentWindow?.postMessage({ type: 'prev' }, '*');
                }}><ChevronUp className="w-3 h-3 -rotate-90" /></Button>
                <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => {
                  const iframe = document.getElementById('admin-preview-iframe') as HTMLIFrameElement;
                  iframe?.contentWindow?.postMessage({ type: 'togglePause' }, '*');
                }}><Play className="w-3 h-3" /></Button>
                <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => {
                  const iframe = document.getElementById('admin-preview-iframe') as HTMLIFrameElement;
                  iframe?.contentWindow?.postMessage({ type: 'next' }, '*');
                }}><ChevronUp className="w-3 h-3 rotate-90" /></Button>
                <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => {
                  const iframe = document.getElementById('admin-preview-iframe') as HTMLIFrameElement;
                  if (iframe) iframe.src = iframe.src;
                }}><RefreshCw className="w-3 h-3" /></Button>
              </div>
            </PanelHeader>
            <div className="p-2">
              <div className="monitor-screen relative overflow-hidden" style={{ aspectRatio: '16/9' }}>
                <iframe
                  id="admin-preview-iframe"
                  src={`/s/${screen.slug}`}
                  className="absolute inset-0 w-full h-full border-0"
                  title="Program output"
                  allow="autoplay"
                />
                <div className="scanlines absolute inset-0 pointer-events-none" />
              </div>
            </div>
          </div>

          {/* Right: Quick actions + links */}
          <div className="space-y-4">
            {/* Links panel */}
            <div className="monitor-frame">
              <PanelHeader title="Quick Links" icon={Radio} accent="blue" />
              <div className="p-3 space-y-2">
                <a href={tvUrl} target="_blank" rel="noopener noreferrer" className="block">
                  <Button variant="outline" size="sm" className="w-full justify-start gap-2 text-xs hover:border-green-400/30 hover:text-green-400"><Play className="w-3 h-3" /> Open TV Player</Button>
                </a>
                <a href={previewUrl} target="_blank" rel="noopener noreferrer" className="block">
                  <Button variant="outline" size="sm" className="w-full justify-start gap-2 text-xs hover:border-primary/30"><Eye className="w-3 h-3" /> Preview with Controls</Button>
                </a>
              </div>
            </div>

            {/* Clock preview */}
            <div className="monitor-frame">
              <PanelHeader title="Clock Overlay" icon={Clock} accent="orange">
                <Switch checked={draft.clock_enabled} onCheckedChange={(v) => updateDraft({ clock_enabled: v })} />
              </PanelHeader>
              {draft.clock_enabled && (
                <div className="p-3 space-y-3">
                  {/* Clock preview */}
                  <div className="monitor-screen relative h-20 flex items-center justify-center">
                    <div className="bg-black/70 backdrop-blur-sm rounded px-3 py-1.5 text-right">
                      <div className="font-semibold tracking-wider" style={{ fontFamily: draft.clock_font_family || 'JetBrains Mono', fontSize: `${draft.clock_font_size || 14}px`, color: draft.clock_color || '#fcd34d' }}>
                        {new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                      </div>
                      {draft.clock_show_blockheight && (
                        <div className="tracking-wide flex items-center justify-end gap-1" style={{ fontFamily: draft.clock_font_family || 'JetBrains Mono', fontSize: `${draft.clock_blockheight_font_size || 10}px`, color: draft.clock_blockheight_color || '#f59e0b' }}>
                          <svg viewBox="0 0 64 64" style={{ width: `${(draft.clock_blockheight_font_size || 10) + 2}px`, height: `${(draft.clock_blockheight_font_size || 10) + 2}px` }} fill="none">
                            <rect x="2" y="2" width="60" height="60" rx="8" fill="#F7931A" />
                            <path d="M41.5 27.2c.6-4-2.4-6.2-6.6-7.6l1.3-5.4-3.3-.8-1.3 5.2c-.9-.2-1.7-.4-2.6-.6l1.3-5.3-3.3-.8-1.3 5.4c-.7-.2-1.4-.3-2.1-.5l-4.5-1.1-.9 3.5s2.4.6 2.4.6c1.3.3 1.6 1.2 1.5 1.9l-1.5 6.2c.1 0 .2 0 .3.1h-.3l-2.2 8.7c-.2.4-.6 1.1-1.5.8 0 0-2.4-.6-2.4-.6l-1.6 3.8 4.3 1.1c.8.2 1.6.4 2.3.6l-1.4 5.5 3.3.8 1.3-5.4c.9.2 1.8.5 2.6.7l-1.3 5.3 3.3.8 1.4-5.5c5.5 1 9.6.6 11.4-4.4 1.4-4-.1-6.3-3-7.8 2.1-.5 3.7-1.9 4.2-4.8zm-7.5 10.5c-1 4-7.8 1.8-10 1.3l1.8-7.1c2.2.5 9.3 1.6 8.2 5.8zm1-10.6c-.9 3.7-6.6 1.8-8.4 1.3l1.6-6.5c1.8.5 7.8 1.3 6.8 5.2z" fill="white"/>
                          </svg>
                          895,123
                        </div>
                      )}
                    </div>
                    <div className="scanlines absolute inset-0 pointer-events-none rounded" />
                  </div>
                  <div className="space-y-2">
                    <Label className="text-[10px] uppercase tracking-wider text-muted-foreground">Position</Label>
                    <Select value={draft.clock_position} onValueChange={(v) => updateDraft({ clock_position: v })}>
                      <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {CLOCK_POSITIONS.map(p => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label className="text-[10px] uppercase tracking-wider text-muted-foreground">Font</Label>
                    <Select value={draft.clock_font_family || 'JetBrains Mono'} onValueChange={(v) => updateDraft({ clock_font_family: v })}>
                      <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>{FONT_OPTIONS.map(f => <SelectItem key={f} value={f}><span style={{ fontFamily: f }}>{f}</span></SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <Label className="text-[10px] text-muted-foreground">Time Size ({draft.clock_font_size || 14}px)</Label>
                      <SliderWithButtons value={draft.clock_font_size || 14} onValueChange={(v) => updateDraft({ clock_font_size: v })} min={8} max={48} step={1} />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[10px] text-muted-foreground">Block Size ({draft.clock_blockheight_font_size || 10}px)</Label>
                      <SliderWithButtons value={draft.clock_blockheight_font_size || 10} onValueChange={(v) => updateDraft({ clock_blockheight_font_size: v })} min={6} max={36} step={1} />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <Label className="text-[10px] text-muted-foreground">Time Color</Label>
                      <div className="flex gap-1">
                        <input type="color" value={draft.clock_color || '#fcd34d'} onChange={(e) => updateDraft({ clock_color: e.target.value })} className="w-7 h-7 rounded border border-border cursor-pointer" />
                        <Input value={draft.clock_color || '#fcd34d'} onChange={(e) => updateDraft({ clock_color: e.target.value })} className="font-mono text-[10px] flex-1 h-7" />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[10px] text-muted-foreground">Block Color</Label>
                      <div className="flex gap-1">
                        <input type="color" value={draft.clock_blockheight_color || '#f59e0b'} onChange={(e) => updateDraft({ clock_blockheight_color: e.target.value })} className="w-7 h-7 rounded border border-border cursor-pointer" />
                        <Input value={draft.clock_blockheight_color || '#f59e0b'} onChange={(e) => updateDraft({ clock_blockheight_color: e.target.value })} className="font-mono text-[10px] flex-1 h-7" />
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center justify-between">
                    <Label className="text-xs">₿ Block Height</Label>
                    <Switch checked={draft.clock_show_blockheight} onCheckedChange={(v) => updateDraft({ clock_show_blockheight: v })} />
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Slides panel - full width */}
        <div className="monitor-frame">
          <PanelHeader title={`Playlist — ${slides.length} slides`} icon={Gauge} accent="blue">
            <div className="flex gap-2">
              <input ref={fileRef} type="file" multiple accept="image/*,video/*" onChange={handleUpload} className="hidden" />
              <Dialog open={dialogOpen} onOpenChange={(open) => { setDialogOpen(open); if (!open) resetSlideDialog(); }}>
                <DialogTrigger asChild>
                  <Button size="sm" className="h-6 text-[10px] gap-1"><Plus className="w-3 h-3" /> Add Slide</Button>
                </DialogTrigger>
                <DialogContent className="max-w-lg">
                  <DialogHeader><DialogTitle>Add Slide</DialogTitle></DialogHeader>
                  <Tabs value={slideSourceTab} onValueChange={(v) => setSlideSourceTab(v as any)}>
                    <TabsList className="w-full">
                      <TabsTrigger value="upload" className="flex-1"><Upload className="w-3.5 h-3.5 mr-1" /> Upload</TabsTrigger>
                      <TabsTrigger value="url" className="flex-1"><LinkIcon className="w-3.5 h-3.5 mr-1" /> URL</TabsTrigger>
                      <TabsTrigger value="library" className="flex-1"><Image className="w-3.5 h-3.5 mr-1" /> Library</TabsTrigger>
                    </TabsList>

                    {/* Upload tab — multi-file drag & drop */}
                    <TabsContent value="upload">
                      <div className="space-y-3 pt-2">
                        <input ref={slideFileRef} type="file" multiple accept="image/*,video/*" onChange={handleSlideFileInput} className="hidden" />
                        <div
                          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                          onDragLeave={() => setDragOver(false)}
                          onDrop={handleDrop}
                          onClick={() => slideFileRef.current?.click()}
                          className={`w-full h-32 rounded-lg border-2 border-dashed flex flex-col items-center justify-center gap-2 cursor-pointer transition-colors ${dragOver ? 'border-primary bg-primary/10' : 'border-border hover:border-primary/50'}`}
                        >
                          <Upload className="w-8 h-8 text-muted-foreground" />
                          <p className="text-sm text-muted-foreground">Drop files here or click to browse</p>
                          <p className="text-[10px] text-muted-foreground">Images & videos · Multiple files supported</p>
                        </div>
                        {slideUploading && (
                          <div className="space-y-1">
                            <div className="flex justify-between text-xs text-muted-foreground">
                              <span>Uploading {slideUploadProgress.done}/{slideUploadProgress.total}...</span>
                              <span>{Math.round((slideUploadProgress.done / slideUploadProgress.total) * 100)}%</span>
                            </div>
                            <Progress value={(slideUploadProgress.done / slideUploadProgress.total) * 100} className="h-1.5" />
                          </div>
                        )}
                        <p className="text-xs text-muted-foreground">Videos will auto-detect duration. Each file becomes a slide.</p>
                      </div>
                    </TabsContent>

                    {/* URL tab — paste any URL */}
                    <TabsContent value="url">
                      <div className="space-y-3 pt-2">
                        <div className="space-y-1">
                          <Label>URL</Label>
                          <Input value={slideUrl} onChange={(e) => setSlideUrl(e.target.value)} placeholder="https://..." />
                          {slideUrl && (
                            <p className="text-[10px] text-muted-foreground">
                              Detected: <span className="font-mono text-primary">{detectSlideType(slideUrl)}</span>
                            </p>
                          )}
                        </div>
                        <div className="space-y-1">
                          <Label>Load method</Label>
                          <Select value={slideUrlMethod} onValueChange={(v) => setSlideUrlMethod(v as typeof slideUrlMethod)}>
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="auto">Auto-detect</SelectItem>
                              <SelectItem value="website">Live page (iframe)</SelectItem>
                              <SelectItem value="screenshot">Screenshot (1920x1080 capture)</SelectItem>
                              <SelectItem value="image">Image</SelectItem>
                              <SelectItem value="video">Video file</SelectItem>
                              <SelectItem value="youtube">YouTube</SelectItem>
                            </SelectContent>
                          </Select>
                          <p className="text-[10px] text-muted-foreground">
                            Screenshot is the most reliable on LG webOS TVs; live pages can be blocked by the site or run slowly.
                          </p>
                        </div>
                        <div className="space-y-1"><Label>Title (optional)</Label><Input value={slideTitle} onChange={(e) => setSlideTitle(e.target.value)} placeholder="Slide title" /></div>

                        <div className="space-y-1"><Label>Duration ({slideDuration}s)</Label><SliderWithButtons value={slideDuration} onValueChange={(v) => setSlideDuration(v)} min={1} max={300} step={1} /></div>
                        {(slideUrlMethod === 'website' || (slideUrlMethod === 'auto' && detectSlideType(slideUrl) === 'website')) && (
                          <div className="space-y-1">
                            <Label>Iframe zoom ({slideIframeZoom}%)</Label>
                            <SliderWithButtons value={slideIframeZoom} onValueChange={setSlideIframeZoom} min={50} max={200} step={10} />
                          </div>
                        )}
                        <Button onClick={addSlide} className="w-full" disabled={!slideUrl.trim()}>Add Slide</Button>
                      </div>
                    </TabsContent>

                    {/* Library tab — all media for this TV */}
                    <TabsContent value="library">
                      <div className="pt-2">
                        {mediaItems.length === 0 ? (
                          <p className="text-center text-muted-foreground py-8 text-sm">No media uploaded yet.</p>
                        ) : (
                          <div className="grid grid-cols-3 gap-2 max-h-72 overflow-y-auto">
                            {mediaItems.map(item => (
                              <button key={item.id} onClick={() => selectFromLibrary(item)}
                                className="group relative aspect-video rounded-md overflow-hidden border border-border hover:border-primary bg-muted transition-colors">
                                {item.type === 'image' && item.url ? (
                                  <img src={item.thumb_url || item.url} alt={item.title} className="w-full h-full object-cover" />
                                ) : (
                                  <div className="w-full h-full flex items-center justify-center">
                                    <Video className="w-6 h-6 text-muted-foreground/30" />
                                  </div>
                                )}
                                <div className="absolute inset-x-0 bottom-0 bg-background/80 px-1 py-0.5">
                                  <p className="text-[10px] truncate">{item.title}</p>
                                  <p className="text-[8px] text-muted-foreground uppercase">{item.type}</p>
                                </div>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </TabsContent>
                  </Tabs>
                </DialogContent>
              </Dialog>
            </div>
          </PanelHeader>

          {uploading && (
            <div className="px-4 py-2 border-b border-border">
              <div className="flex justify-between text-[10px] font-mono"><span>Uploading...</span><span>{uploadProgress}%</span></div>
              <Progress value={uploadProgress} className="h-1 mt-1" />
            </div>
          )}

          <div className="p-2">
            {slides.length === 0 ? (
              <div className="monitor-screen py-12 text-center">
                <Image className="w-10 h-10 mx-auto opacity-20 mb-3" />
                <p className="text-muted-foreground text-xs font-mono">No slides in playlist</p>
              </div>
            ) : (
              <div className="space-y-1">
                {slides.map((slide, index) => {
                  const Icon = typeIcons[slide.type] || Globe;
                  const thumb = getSlideThumb(slide);
                  const isEditingTitle = editingTitleId === slide.id;
                  return (
                    <div key={slide.id} className={`flex items-center gap-2.5 px-2.5 py-1.5 rounded border border-border/50 hover:border-border transition-colors ${!slide.enabled ? 'opacity-40' : ''}`}>
                      <div className="flex flex-col gap-0.5">
                        <button onClick={() => moveSlide(index, -1)} disabled={index === 0} className="text-muted-foreground hover:text-foreground disabled:opacity-20 p-0.5"><ChevronUp className="w-3 h-3" /></button>
                        <button onClick={() => moveSlide(index, 1)} disabled={index === slides.length - 1} className="text-muted-foreground hover:text-foreground disabled:opacity-20 p-0.5"><ChevronDown className="w-3 h-3" /></button>
                      </div>
                      <div className="w-14 h-9 rounded bg-muted flex items-center justify-center flex-shrink-0 overflow-hidden border border-border/50 relative">
                        {thumb ? (slide.type === 'video' ? <video src={thumb} className="w-full h-full object-cover" muted preload="metadata" /> : <img src={thumb} alt="" className="w-full h-full object-cover" loading="lazy" />) : <Icon className="w-3.5 h-3.5 text-muted-foreground" />}
                        <div className="absolute bottom-0 right-0 bg-background/80 rounded-tl px-0.5 py-px"><Icon className="w-2 h-2 text-muted-foreground" /></div>
                      </div>
                      <div className="flex-1 min-w-0">
                        {isEditingTitle ? (
                          <div className="flex items-center gap-1">
                            <Input value={editingTitleValue} onChange={(e) => setEditingTitleValue(e.target.value)} className="h-6 text-xs" autoFocus onKeyDown={(e) => { if (e.key === 'Enter') saveSlideTitle(slide.id); if (e.key === 'Escape') setEditingTitleId(null); }} />
                            <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => saveSlideTitle(slide.id)}><Check className="w-2.5 h-2.5" /></Button>
                            <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => setEditingTitleId(null)}><X className="w-2.5 h-2.5" /></Button>
                          </div>
                        ) : (
                          <div className="group/title flex items-center gap-1 cursor-pointer" onClick={() => { setEditingTitleId(slide.id); setEditingTitleValue(slide.title); }}>
                            <p className="font-medium text-xs truncate">{slide.title}</p>
                            <Pencil className="w-2.5 h-2.5 text-muted-foreground opacity-0 group-hover/title:opacity-100 transition-opacity flex-shrink-0" />
                          </div>
                        )}
                        <p className="text-[10px] text-muted-foreground truncate font-mono">{slide.url || slide.type}</p>
                      </div>
                      <div className="flex items-center gap-0.5">
                        <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => updateSlideDuration(slide.id, slide.duration - 1)}><Minus className="w-2.5 h-2.5" /></Button>
                        <Input value={slide.duration} onChange={(e) => { const v = parseInt(e.target.value); if (!isNaN(v)) updateSlideDuration(slide.id, v); }} className="w-12 h-6 text-center text-[10px] font-mono px-1" />
                        <span className="text-[10px] text-muted-foreground">s</span>
                        <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => updateSlideDuration(slide.id, slide.duration + 1)}><Plus className="w-2.5 h-2.5" /></Button>
                      </div>
                      {slide.type === 'website' && (
                        <div className="flex items-center gap-0.5" title="Iframe zoom">
                          <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => updateIframeZoom(slide, getIframeZoom(slide) - 10)}><Minus className="w-2.5 h-2.5" /></Button>
                          <span className="w-10 text-center text-[10px] font-mono">{getIframeZoom(slide)}%</span>
                          <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => updateIframeZoom(slide, getIframeZoom(slide) + 10)}><Plus className="w-2.5 h-2.5" /></Button>
                        </div>
                      )}
                      <Switch checked={slide.enabled} onCheckedChange={(v) => toggleSlide(slide.id, v)} />
                      <Button variant="ghost" size="icon" className="h-6 w-6 text-destructive hover:text-destructive" onClick={() => deleteSlide(slide.id)}><Trash2 className="w-3 h-3" /></Button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Bottom panels: Display Settings, Logo, Ticker */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {/* Display Settings */}
          <div className="monitor-frame">
            <PanelHeader title="Display Config" icon={Settings} accent="blue" />
            <div className="p-3 space-y-3">
              <div className="flex items-center justify-between">
                <Label className="text-xs">Progress Border</Label>
                <Switch checked={draft.show_progress_border} onCheckedChange={(v) => updateDraft({ show_progress_border: v })} />
              </div>
              {draft.show_progress_border && (
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label className="text-[10px] text-muted-foreground">Width ({draft.progress_border_width || 3}px)</Label>
                    <SliderWithButtons value={draft.progress_border_width || 3} onValueChange={(v) => updateDraft({ progress_border_width: v })} min={1} max={10} step={1} />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[10px] text-muted-foreground">Color</Label>
                    <div className="flex gap-1">
                      <input type="color" value={draft.progress_border_color || '#D4A843'} onChange={(e) => updateDraft({ progress_border_color: e.target.value })} className="w-7 h-7 rounded border border-border cursor-pointer" />
                      <Input value={draft.progress_border_color || '#D4A843'} onChange={(e) => updateDraft({ progress_border_color: e.target.value })} className="font-mono text-[10px] flex-1 h-7" />
                    </div>
                  </div>
                </div>
              )}
              <div className="flex items-center justify-between">
                <Label className="text-xs">Default Duration</Label>
                <div className="flex items-center gap-0.5">
                  <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => updateDraft({ default_duration: Math.max(1, draft.default_duration - 1) })}><Minus className="w-2.5 h-2.5" /></Button>
                  <Input value={draft.default_duration} onChange={(e) => { const v = parseInt(e.target.value); if (!isNaN(v)) updateDraft({ default_duration: Math.max(1, Math.min(999, v)) }); }} className="w-12 h-6 text-center text-[10px] font-mono" />
                  <span className="text-[10px] text-muted-foreground">s</span>
                  <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => updateDraft({ default_duration: draft.default_duration + 1 })}><Plus className="w-2.5 h-2.5" /></Button>
                </div>
              </div>
              <div className="flex items-center justify-between">
                <Label className="text-xs">Player Mode</Label>
                <Select value={playerPreset || 'default'} onValueChange={(v) => updatePlayerPreset(v === 'default' ? '' : v)}>
                  <SelectTrigger className="w-[110px] h-7 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>{PRESET_OPTIONS.map(o => <SelectItem key={o.value || 'default'} value={o.value || 'default'}>{o.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="flex items-center justify-between">
                <Label className="text-xs">Auto Reload</Label>
                <Select value={String(autoReloadInterval)} onValueChange={updateReload}>
                  <SelectTrigger className="w-[110px] h-7 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>{RELOAD_OPTIONS.map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
          </div>

          {/* Logo */}
          <div className="monitor-frame">
            <PanelHeader title="Logo Overlay" icon={Image} accent="green">
              <Switch checked={draft.logo_enabled} onCheckedChange={(v) => updateDraft({ logo_enabled: v })} />
            </PanelHeader>
            {draft.logo_enabled && (
              <div className="p-3 space-y-3">
                <div className="flex items-center gap-3">
                  {draft.logo_url ? (
                    <div className="w-16 h-16 rounded border border-border bg-muted flex items-center justify-center overflow-hidden">
                      <img src={draft.logo_url} alt="Logo" className="max-w-full max-h-full object-contain" />
                    </div>
                  ) : (
                    <div className="w-16 h-16 rounded border border-dashed border-border bg-muted flex items-center justify-center">
                      <Image className="w-6 h-6 text-muted-foreground/30" />
                    </div>
                  )}
                  <div>
                    <input ref={logoRef} type="file" accept="image/png,image/svg+xml,image/webp" onChange={handleLogoUpload} className="hidden" />
                    <Button variant="outline" size="sm" onClick={() => logoRef.current?.click()} className="text-xs h-7"><Upload className="w-3 h-3 mr-1" /> Upload</Button>
                    <p className="text-[10px] text-muted-foreground mt-1">PNG, SVG, WebP</p>
                  </div>
                </div>
                <div className="space-y-1"><Label className="text-[10px] uppercase tracking-wider text-muted-foreground">Height ({draft.logo_max_width}px)</Label><SliderWithButtons value={draft.logo_max_width} onValueChange={(v) => updateDraft({ logo_max_width: v })} min={30} max={500} step={10} /></div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1"><Label className="text-[10px] text-muted-foreground">X ({draft.logo_x}%)</Label><SliderWithButtons value={draft.logo_x} onValueChange={(v) => updateDraft({ logo_x: v })} min={-10} max={110} step={1} /></div>
                  <div className="space-y-1"><Label className="text-[10px] text-muted-foreground">Y ({draft.logo_y}%)</Label><SliderWithButtons value={draft.logo_y} onValueChange={(v) => updateDraft({ logo_y: v })} min={-10} max={110} step={1} /></div>
                </div>
              </div>
            )}
          </div>

          {/* Ticker */}
          <div className="monitor-frame">
            <PanelHeader title="Ticker" icon={Radio} accent="orange">
              <Switch checked={draft.ticker_enabled} onCheckedChange={(v) => updateDraft({ ticker_enabled: v })} />
            </PanelHeader>
            {draft.ticker_enabled && (
              <div className="p-3 space-y-3">
                <Textarea value={draft.ticker_text} onChange={(e) => updateDraft({ ticker_text: e.target.value })} placeholder="Ticker text..." className="min-h-[50px] resize-y text-xs" />
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label className="text-[10px] text-muted-foreground">Font</Label>
                    <Select value={draft.ticker_font_family} onValueChange={(v) => updateDraft({ ticker_font_family: v })}>
                      <SelectTrigger className="h-7 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>{FONT_OPTIONS.map(f => <SelectItem key={f} value={f}><span style={{ fontFamily: f }}>{f}</span></SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[10px] text-muted-foreground">Mode</Label>
                    <Select value={draft.ticker_mode || 'over'} onValueChange={(v) => updateDraft({ ticker_mode: v })}>
                      <SelectTrigger className="h-7 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="over">Over slide</SelectItem>
                        <SelectItem value="bottom">Below slide</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1"><Label className="text-[10px] text-muted-foreground">Height ({draft.ticker_height}px)</Label><SliderWithButtons value={draft.ticker_height} onValueChange={(v) => updateDraft({ ticker_height: v })} min={24} max={96} step={4} /></div>
                  <div className="space-y-1"><Label className="text-[10px] text-muted-foreground">Speed ({draft.ticker_speed}s)</Label><SliderWithButtons value={draft.ticker_speed} onValueChange={(v) => updateDraft({ ticker_speed: v })} min={5} max={120} step={1} /></div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1"><Label className="text-[10px] text-muted-foreground">BG Color</Label><div className="flex gap-1"><input type="color" value={draft.ticker_bg_color} onChange={(e) => updateDraft({ ticker_bg_color: e.target.value })} className="w-7 h-7 rounded border border-border cursor-pointer" /><Input value={draft.ticker_bg_color} onChange={(e) => updateDraft({ ticker_bg_color: e.target.value })} className="font-mono text-[10px] flex-1 h-7" /></div></div>
                  <div className="space-y-1"><Label className="text-[10px] text-muted-foreground">Opacity ({Math.round(draft.ticker_bg_opacity * 100)}%)</Label><SliderWithButtons value={draft.ticker_bg_opacity} onValueChange={(v) => updateDraft({ ticker_bg_opacity: v })} min={0} max={1} step={0.05} /></div>
                </div>
                {/* Ticker preview */}
                <div className="rounded overflow-hidden relative" style={{ height: `${Math.min(draft.ticker_height, 48)}px` }}>
                  <TickerOverlay config={{ enabled: true, text: draft.ticker_text || 'Ticker preview...', height: Math.min(draft.ticker_height, 48), bg_color: draft.ticker_bg_color, bg_opacity: draft.ticker_bg_opacity, speed: draft.ticker_speed, font_family: draft.ticker_font_family }} />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Danger zone */}
        <div className="monitor-frame border-destructive/20">
          <div className="px-4 py-3 flex items-center justify-between">
            <div>
              <p className="font-medium text-xs text-destructive">Delete Screen</p>
              <p className="text-[10px] text-muted-foreground">Permanently remove this screen</p>
            </div>
            <Button variant="destructive" size="sm" onClick={deleteScreen} className="h-7 text-xs"><Trash2 className="w-3 h-3 mr-1" /> Delete</Button>
          </div>
        </div>

        {/* Sticky save bar */}
        {isDirty && (
          <div className="fixed bottom-0 left-0 right-0 bg-card/95 backdrop-blur border-t border-border p-3 flex items-center justify-center gap-3" style={{ zIndex: 50 }}>
            <div className="status-led bg-orange-400 text-orange-400 animate-pulse" />
            <span className="text-xs text-muted-foreground font-mono">Unsaved changes</span>
            <Button onClick={saveChanges} disabled={saving} size="sm" className="gap-1.5 h-7 text-xs">
              <Save className="w-3 h-3" /> {saving ? 'Saving...' : 'Save'}
            </Button>
          </div>
        )}

        <div className="h-16" />
      </div>
    </div>
  );
}
