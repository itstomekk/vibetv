/**
 * ChannelEditor.tsx — Redirect shim for /admin/channels/:channelId.
 *
 * This component exists solely to redirect from the super-admin
 * channel list to the per-screen Control Room (/s/:slug/admin).
 * It looks up the channel's slug by ID and performs a replace navigation.
 *
 * If the channel doesn't exist, it redirects back to the channels list.
 */
import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';

export default function ChannelEditor() {
  const { channelId } = useParams();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const redirect = async () => {
      if (!channelId) { navigate('/admin/channels'); return; }
      const { data } = await supabase.from('channels').select('slug').eq('id', channelId).single();
      if (data?.slug) {
        navigate(`/s/${data.slug}/admin`, { replace: true });
      } else {
        navigate('/admin/channels', { replace: true });
      }
      setLoading(false);
    };
    redirect();
  }, [channelId, navigate]);

  if (loading) return (
    <div className="text-center py-12 text-muted-foreground">
      <div className="w-3 h-3 bg-primary rounded-full mx-auto animate-pulse" />
    </div>
  );

  return null;
}
