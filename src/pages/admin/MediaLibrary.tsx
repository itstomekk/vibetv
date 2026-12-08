/**
 * MediaLibrary.tsx — Global media management at /admin/media.
 *
 * Supports uploading images/videos to Supabase Storage and adding
 * external URLs. Media items are stored in the `media` table and
 * can be referenced when adding slides to any channel's playlist.
 *
 * NOTE: This page shows ALL media across all users (global library).
 * The per-screen slide dialog in ScreenAdmin.tsx filters by user_id.
 *
 * Storage bucket: "media" — files stored at {user_id}/{timestamp}-{random}.{ext}
 */
import { useEffect, useState, useRef } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Progress } from '@/components/ui/progress';
import { Badge } from '@/components/ui/badge';
import { toast } from 'sonner';
import { Upload, Image as ImageIcon, Video, Trash2, Search, Link, Plus, AlertTriangle, CheckCircle2, Sparkles, XCircle, Info } from 'lucide-react';
import { processImageForTv, processImageBlobForTv, probeVideoForTv, probeVideoUrlForTv, TV_VIDEO_SPEC_DESCRIPTION } from '@/lib/mediaProcessing';

interface MediaItem {
  id: string;
  type: string;
  title: string;
  url: string | null;
  tv_url: string | null;
  storage_path: string | null;
  tv_storage_path: string | null;
  file_size: number | null;
  width: number | null;
  height: number | null;
  tv_safe: string | null;
  tv_warnings: string[] | null;
  created_at: string;
}

export default function MediaLibrary() {
  const { user } = useAuth();
  const [media, setMedia] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadCount, setUploadCount] = useState({ done: 0, total: 0 });
  const [backfilling, setBackfilling] = useState(false);
  const [backfillCount, setBackfillCount] = useState({ done: 0, total: 0 });
  const [search, setSearch] = useState('');
  const [urlDialogOpen, setUrlDialogOpen] = useState(false);
  const [urlForm, setUrlForm] = useState({ title: '', url: '', type: 'image' });
  const fileRef = useRef<HTMLInputElement>(null);

  const fetchMedia = async () => {
    if (!user) { setLoading(false); return; }
    const { data } = await supabase.from('media').select('*').order('created_at', { ascending: false });
    setMedia((data as MediaItem[]) || []);
    setLoading(false);
  };

  useEffect(() => { fetchMedia(); }, [user]);

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || !user) return;
    const fileList = Array.from(files).filter(f => f.type.startsWith('image/') || f.type.startsWith('video/'));
    if (fileList.length === 0) { toast.error('No supported files selected'); return; }

    setUploading(true);
    setUploadCount({ done: 0, total: fileList.length });
    setUploadProgress(0);

    for (let i = 0; i < fileList.length; i++) {
      const file = fileList[i];
      const isVideo = file.type.startsWith('video/');
      const ext = file.name.split('.').pop();
      const stamp = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const path = `${user.id}/${stamp}.${ext}`;

      // 1. Upload original
      const { error: uploadError } = await supabase.storage.from('media').upload(path, file);
      if (uploadError) { toast.error(`Failed: ${file.name}`); continue; }
      const { data: { publicUrl } } = supabase.storage.from('media').getPublicUrl(path);

      const insertPayload: any = {
        user_id: user.id,
        type: isVideo ? 'video' : 'image',
        title: file.name,
        url: publicUrl,
        storage_path: path,
        file_size: file.size,
      };

      // 2. Image: generate TV-optimized 1920x1080 JPEG
      if (!isVideo) {
        try {
          const result = await processImageForTv(file);
          const tvPath = `${user.id}/tv/${stamp}.jpg`;
          const { error: tvErr } = await supabase.storage.from('media').upload(tvPath, result.tvBlob, { contentType: 'image/jpeg' });
          if (!tvErr) {
            const { data: { publicUrl: tvPublicUrl } } = supabase.storage.from('media').getPublicUrl(tvPath);
            insertPayload.tv_url = tvPublicUrl;
            insertPayload.tv_storage_path = tvPath;
            insertPayload.width = result.width;
            insertPayload.height = result.height;
            insertPayload.tv_safe = 'safe';
            insertPayload.tv_warnings = result.warnings;
          }
          if (result.warnings.length > 0) {
            toast.warning(`${file.name}: ${result.warnings[0]}`);
          }
        } catch (err) {
          console.error('TV image processing failed', err);
          toast.warning(`${file.name}: TV-optimized version not generated; original will be used.`);
          insertPayload.tv_safe = 'unknown';
        }
      }

      // 3. Video: probe & validate (no transcoding)
      if (isVideo) {
        try {
          const probe = await probeVideoForTv(file);
          insertPayload.width = probe.width;
          insertPayload.height = probe.height;
          insertPayload.bitrate = probe.bitrate;
          insertPayload.framerate = probe.framerate;
          insertPayload.codec = probe.codec;
          insertPayload.tv_safe = probe.tvSafe;
          insertPayload.tv_warnings = probe.warnings;
          if (probe.warnings.length > 0) {
            toast.warning(`${file.name} — playback on LG TVs may stutter: ${probe.warnings[0]}`, { duration: 6000 });
          }
        } catch (err) {
          console.error('Video probe failed', err);
          insertPayload.tv_safe = 'unknown';
        }
      }

      await supabase.from('media').insert(insertPayload);

      setUploadCount({ done: i + 1, total: fileList.length });
      setUploadProgress(Math.round(((i + 1) / fileList.length) * 100));
    }

    setUploading(false);
    setUploadProgress(0);
    toast.success(`${fileList.length} file(s) uploaded`);
    fetchMedia();
    if (fileRef.current) fileRef.current.value = '';
  };

  const handleAddUrl = async () => {
    if (!user || !urlForm.url.trim()) return;
    const url = urlForm.url.trim();
    const type = /\.(mp4|webm|mov|avi)(\?|$)/i.test(url) ? 'video' : 'image';

    const { error } = await supabase.from('media').insert({
      user_id: user.id,
      type: urlForm.type || type,
      title: urlForm.title || url.split('/').pop() || 'Untitled',
      url,
    });
    if (error) { toast.error(error.message); return; }
    toast.success('Media added from URL');
    setUrlDialogOpen(false);
    setUrlForm({ title: '', url: '', type: 'image' });
    fetchMedia();
  };

  const handleDelete = async (item: MediaItem) => {
    if (!confirm(`Delete ${item.title}?`)) return;
    const paths: string[] = [];
    if (item.storage_path) paths.push(item.storage_path);
    if (item.tv_storage_path) paths.push(item.tv_storage_path);
    if (paths.length > 0) {
      await supabase.storage.from('media').remove(paths);
    }
    await supabase.from('media').delete().eq('id', item.id);
    toast.success('Deleted');
    fetchMedia();
  };

  /**
   * Backfill: images missing tv_url get a 1920x1080 JPEG variant; videos
   * missing measurements get probed so oversized files become visible instead
   * of silently taking 40+ seconds to start on the TV.
   * Skips rows we can't fetch (CORS / 404). Best-effort, ignorable per row.
   */
  const handleBackfillTvAssets = async () => {
    if (!user) return;
    const imageCandidates = media.filter(m => m.type === 'image' && m.url && !m.tv_url);
    const videoCandidates = media.filter(m => m.type === 'video' && m.url && !m.width);
    const candidates = [...imageCandidates, ...videoCandidates];
    if (candidates.length === 0) {
      toast.info('Everything is already optimized and measured.');
      return;
    }
    if (!confirm(`Optimize ${imageCandidates.length} image(s) and measure ${videoCandidates.length} video(s)? This runs in your browser and may take a few minutes.`)) return;

    setBackfilling(true);
    setBackfillCount({ done: 0, total: candidates.length });
    let ok = 0, skipped = 0;

    for (let i = 0; i < candidates.length; i++) {
      const item = candidates[i];
      try {
        if (item.type === 'video') {
          const probe = await probeVideoUrlForTv(item.url!, item.file_size ?? null, item.title);
          const { error: vErr } = await supabase.from('media').update({
            width: probe.width || null,
            height: probe.height || null,
            duration: probe.duration ? Math.round(probe.duration) : null,
            bitrate: probe.bitrate || null,
            tv_safe: probe.tvSafe,
            tv_warnings: probe.warnings,
          }).eq('id', item.id);
          if (vErr) throw vErr;
          ok++;
          setBackfillCount({ done: i + 1, total: candidates.length });
          continue;
        }

        const resp = await fetch(item.url!, { mode: 'cors' });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const blob = await resp.blob();
        const result = await processImageBlobForTv(blob, item.title);

        const tvPath = `${user.id}/tv/backfill-${item.id}.jpg`;
        const { error: tvErr } = await supabase.storage
          .from('media')
          .upload(tvPath, result.tvBlob, { contentType: 'image/jpeg', upsert: true });
        if (tvErr) throw tvErr;

        const { data: { publicUrl: tvPublicUrl } } = supabase.storage.from('media').getPublicUrl(tvPath);
        const { error: updErr } = await supabase
          .from('media')
          .update({
            tv_url: tvPublicUrl,
            tv_storage_path: tvPath,
            width: result.width,
            height: result.height,
            tv_safe: 'safe',
            tv_warnings: result.warnings,
          })
          .eq('id', item.id);
        if (updErr) throw updErr;
        ok++;
      } catch (err) {
        console.warn('Backfill skipped', item.title, err);
        skipped++;
      }
      setBackfillCount({ done: i + 1, total: candidates.length });
    }

    setBackfilling(false);
    toast.success(`Backfill done — ${ok} optimized${skipped ? `, ${skipped} skipped` : ''}.`);
    fetchMedia();
  };

  const renderTvBadge = (item: MediaItem) => {
    const status = item.tv_safe || 'unknown';
    if (status === 'safe') {
      return <Badge variant="secondary" className="gap-1"><CheckCircle2 className="w-3 h-3" /> TV-safe</Badge>;
    }
    if (status === 'warning') {
      return <Badge variant="outline" className="gap-1 border-amber-500 text-amber-600"><AlertTriangle className="w-3 h-3" /> Warning</Badge>;
    }
    if (status === 'reject' || status === 'risky') {
      return <Badge variant="destructive" className="gap-1"><XCircle className="w-3 h-3" /> Rejected</Badge>;
    }
    return null;
  };

  const filtered = media.filter((m) => m.title.toLowerCase().includes(search.toLowerCase()));

  const formatSize = (bytes: number | null) => {
    if (!bytes) return '—';
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Media Library</h1>
          <p className="text-muted-foreground text-sm mt-1">{media.length} files</p>
        </div>
        <div className="flex gap-2">
          <Dialog open={urlDialogOpen} onOpenChange={setUrlDialogOpen}>
            <DialogTrigger asChild>
              <Button variant="outline">
                <Link className="w-4 h-4 mr-2" />
                From URL
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-md">
              <DialogHeader>
                <DialogTitle>Add from URL</DialogTitle>
              </DialogHeader>
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label>URL</Label>
                  <Input value={urlForm.url} onChange={(e) => setUrlForm({ ...urlForm, url: e.target.value })} placeholder="https://example.com/image.jpg" />
                </div>
                <div className="space-y-2">
                  <Label>Title (optional)</Label>
                  <Input value={urlForm.title} onChange={(e) => setUrlForm({ ...urlForm, title: e.target.value })} placeholder="My image" />
                </div>
                <Button onClick={handleAddUrl} className="w-full" disabled={!urlForm.url.trim()}>
                  <Plus className="w-4 h-4 mr-2" /> Add Media
                </Button>
              </div>
            </DialogContent>
          </Dialog>
          <input ref={fileRef} type="file" multiple accept="image/*,video/*" onChange={handleUpload} className="hidden" />
          <Button onClick={() => fileRef.current?.click()} disabled={uploading || backfilling}>
            <Upload className="w-4 h-4 mr-2" />
            {uploading ? 'Uploading...' : 'Upload Files'}
          </Button>
          <Button variant="outline" onClick={handleBackfillTvAssets} disabled={uploading || backfilling}>
            <Sparkles className="w-4 h-4 mr-2" />
            {backfilling ? `Backfilling ${backfillCount.done}/${backfillCount.total}` : 'Backfill TV assets'}
          </Button>
        </div>
      </div>

      {/* TV-safe video spec — visible before any upload happens */}
      <Card className="border-primary/30 bg-primary/5">
        <CardContent className="p-4 flex items-start gap-3">
          <Info className="w-4 h-4 mt-0.5 text-primary shrink-0" />
          <div className="space-y-1 text-sm">
            <p className="font-medium">TV-safe video spec (LG 50UR7800PSB)</p>
            <p className="text-muted-foreground font-mono text-xs">{TV_VIDEO_SPEC_DESCRIPTION}</p>
            <p className="text-muted-foreground text-xs">
              Videos outside this spec are <span className="font-semibold text-destructive">rejected at upload</span>.
              Re-encode with HandBrake / ffmpeg before uploading. Images are auto-resized to 1920×1080.
            </p>
          </div>
        </CardContent>
      </Card>

      {(uploading || backfilling) && (
        <Card>
          <CardContent className="p-4 space-y-2">
            <div className="flex justify-between text-sm">
              <span>
                {uploading
                  ? `Uploading ${uploadCount.done}/${uploadCount.total} files...`
                  : `Generating TV versions ${backfillCount.done}/${backfillCount.total}...`}
              </span>
              <span className="font-mono">
                {uploading
                  ? `${uploadProgress}%`
                  : `${Math.round((backfillCount.done / Math.max(backfillCount.total, 1)) * 100)}%`}
              </span>
            </div>
            <Progress
              value={uploading ? uploadProgress : Math.round((backfillCount.done / Math.max(backfillCount.total, 1)) * 100)}
              className="h-2"
            />
          </CardContent>
        </Card>
      )}

      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search media..." className="pl-10" />
      </div>

      {loading ? (
        <div className="text-center py-12 text-muted-foreground">Loading...</div>
      ) : filtered.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <ImageIcon className="w-12 h-12 mx-auto text-muted-foreground/30 mb-4" />
            <p className="text-muted-foreground">{search ? 'No results found' : 'No media yet. Upload files or add from URL.'}</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
          {filtered.map((item) => (
            <Card key={item.id} className="overflow-hidden group">
              <div className="aspect-video bg-muted relative">
                {item.type === 'image' && item.url ? (
                  <img src={item.url} alt={item.title} className="w-full h-full object-cover" />
                ) : (
                  <div className="w-full h-full flex items-center justify-center">
                    <Video className="w-8 h-8 text-muted-foreground/30" />
                  </div>
                )}
                <div className="absolute inset-0 bg-background/80 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                  <Button variant="destructive" size="sm" onClick={() => handleDelete(item)}>
                    <Trash2 className="w-3.5 h-3.5 mr-1" /> Delete
                  </Button>
                </div>
              </div>
              <CardContent className="p-3 space-y-2">
                <p className="text-sm font-medium truncate">{item.title}</p>
                <p className="text-xs text-muted-foreground">{item.type} · {formatSize(item.file_size)}{item.width && item.height ? ` · ${item.width}×${item.height}` : ''}</p>
                {renderTvBadge(item)}
                {item.tv_warnings && item.tv_warnings.length > 0 && (
                  <p className="text-xs text-amber-600/90 leading-snug">{item.tv_warnings[0]}</p>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
