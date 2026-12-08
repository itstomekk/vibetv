/**
 * Channels.tsx — Screen list page at /admin/channels.
 *
 * Allows creating new screens (channels) and navigating to their
 * Control Room (/s/:slug/admin). Each screen gets a unique slug
 * derived from its name.
 *
 * On creation, a player_configs row is also inserted (for auto-reload
 * and kiosk settings).
 *
 * NOTE: Screen deletion here only deletes the channel row. Cascade
 * rules on the DB handle playlist_items and player_configs cleanup.
 * The ScreenAdmin.tsx delete also manually cleans access_tokens and
 * player_configs — those are legacy and could be removed if cascade
 * rules are confirmed.
 */
import { useEffect, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';
import { Plus, Monitor, Trash2, Copy, Play } from 'lucide-react';

import { PUBLISHED_ORIGIN } from '@/lib/config';

interface Screen {
  id: string;
  name: string;
  slug: string;
  created_at: string;
}

export default function ScreensPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [screens, setScreens] = useState<Screen[]>([]);
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);

  const fetchScreens = async () => {
    if (!user) { setLoading(false); return; }
    const { data: channels } = await supabase
      .from('channels')
      .select('id, name, slug, created_at')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false });
    setScreens((channels as Screen[]) || []);
    setLoading(false);
  };

  useEffect(() => { fetchScreens(); }, [user]);

  const generateSlug = (name: string) =>
    name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

  const handleCreate = async () => {
    if (!user || !newName.trim()) return;
    setCreating(true);
    const slug = generateSlug(newName);

    const { data: ch, error } = await supabase
      .from('channels')
      .insert({ name: newName.trim(), slug, user_id: user.id })
      .select('id')
      .single();

    if (error) {
      toast.error(error.message);
      setCreating(false);
      return;
    }

    await supabase.from('player_configs').insert({ channel_id: ch.id });

    toast.success('Screen created!');
    setNewName('');
    setCreating(false);
    navigate(`/admin/channels/${ch.id}`);
  };

  const handleDelete = async (e: React.MouseEvent, id: string) => {
    e.preventDefault();
    e.stopPropagation();
    if (!confirm('Delete this screen and all its slides?')) return;
    await supabase.from('channels').delete().eq('id', id);
    toast.success('Screen deleted');
    fetchScreens();
  };

  const tvUrl = (s: Screen) => `${PUBLISHED_ORIGIN}/s/${s.slug}`;

  const copyUrl = (e: React.MouseEvent, s: Screen) => {
    e.preventDefault();
    e.stopPropagation();
    navigator.clipboard.writeText(tvUrl(s));
    toast.success('URL copied!');
  };

  return (
    <div className="space-y-6 animate-fade-in">
      <div>
        <h1 className="text-2xl font-bold">Screens</h1>
        <p className="text-muted-foreground text-sm mt-1">
          Each screen is a playlist of slides shown on a display
        </p>
      </div>

      <Card>
        <CardContent className="p-4">
          <div className="flex gap-3">
            <Input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="New screen name..."
              className="flex-1"
              onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
            />
            <Button onClick={handleCreate} disabled={creating || !newName.trim()}>
              <Plus className="w-4 h-4 mr-2" />
              Create Screen
            </Button>
          </div>
        </CardContent>
      </Card>

      {loading ? (
        <div className="text-center py-12 text-muted-foreground">Loading...</div>
      ) : screens.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <Monitor className="w-12 h-12 mx-auto text-muted-foreground/30 mb-4" />
            <p className="text-muted-foreground">No screens yet. Create your first one above!</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-3">
          {screens.map((s) => (
            <Link key={s.id} to={`/s/${s.slug}/admin`}>
              <Card className="hover:border-primary/30 transition-colors cursor-pointer">
                <CardContent className="p-4 flex items-center gap-4">
                  <div className="w-10 h-10 rounded-lg bg-primary/10 border border-primary/20 flex items-center justify-center flex-shrink-0">
                    <Monitor className="w-5 h-5 text-primary" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <h3 className="font-semibold">{s.name}</h3>
                    <p className="text-xs text-muted-foreground font-mono truncate">{tvUrl(s)}</p>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <Button variant="outline" size="sm" onClick={(e) => copyUrl(e, s)}>
                      <Copy className="w-3.5 h-3.5" />
                    </Button>
                    <a href={tvUrl(s)} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>
                      <Button variant="outline" size="sm">
                        <Play className="w-3.5 h-3.5" />
                      </Button>
                    </a>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={(e) => handleDelete(e, s.id)}
                      className="text-destructive hover:text-destructive"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
