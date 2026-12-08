/**
 * App.tsx — Root component and route definitions.
 *
 * ROUTE STRUCTURE:
 * ─────────────────
 * /                        → Index (homepage, shows all screens as live previews)
 * /s/:slug                 → Player (full-screen TV player, public)
 * /s/:slug/admin           → ScreenAdmin (per-screen control room, auth required)
 * /s/:slug/preview         → PreviewPlayer (player with transport controls)
 * /play/:channelSlug       → Player (legacy URL, same component)
 * /admin                   → Dashboard (super-admin overview)
 * /admin/channels           → Channels list (create/delete screens)
 * /admin/channels/:channelId → ChannelEditor (redirects to /s/:slug/admin)
 * /admin/media              → MediaLibrary (upload/manage media files)
 * /admin/settings           → Settings (auto-reload, account info)
 * /synthconfig              → SynthConfig (ambient audio presets & assignments)
 *
 * AUTH: Session cookie from /api/auth/* (email link or admin password). WaitForAuth
 * waits for the auth check and shows LoginPanel when nobody is signed in.
 */
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { AuthProvider, useAuth } from "@/contexts/AuthContext";
import Index from "./pages/Index";
import NotFound from "./pages/NotFound";
import AdminLayout from "./components/AdminLayout";
import Dashboard from "./pages/admin/Dashboard";
import ChannelsPage from "./pages/admin/Channels";
import ChannelEditor from "./pages/admin/ChannelEditor";
import MediaLibrary from "./pages/admin/MediaLibrary";
import SettingsPage from "./pages/admin/Settings";
import ApiDocs from "./pages/admin/ApiDocs";
import Player from "./pages/Player";
import PreviewPlayer from "./pages/PreviewPlayer";
import ScreenAdmin from "./pages/ScreenAdmin";
import Downloads from "./pages/Downloads";
import TvTest from "./pages/TvTest";
import TestResults from "./pages/admin/TestResults";
import SynthConfig from "./pages/SynthConfig";
import LoginPanel from "./components/LoginPanel";
import { Tv } from "lucide-react";

const queryClient = new QueryClient();

/** Blocks rendering until auth state is resolved (loading spinner), then requires a login. */
function WaitForAuth({ children }: { children: React.ReactNode }) {
  const { loading, user } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="w-8 h-8 rounded-lg bg-primary/10 border border-primary/30 flex items-center justify-center border-glow animate-pulse">
          <Tv className="w-4 h-4 text-primary" />
        </div>
      </div>
    );
  }
  if (!user) return <LoginPanel />;
  return <>{children}</>;
}

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <BrowserRouter>
        <AuthProvider>
          <Routes>
            {/* Public homepage */}
            <Route path="/" element={<Index />} />

            {/* Per-screen routes */}
            <Route path="/s/:slug" element={<Player />} />
            <Route path="/s/:slug/admin" element={<WaitForAuth><ScreenAdmin /></WaitForAuth>} />
            <Route path="/s/:slug/preview" element={<PreviewPlayer />} />
            <Route path="/s/:slug/downloads" element={<Downloads />} />
            <Route path="/s/:slug/test" element={<TvTest />} />

            {/* Legacy player route */}
            <Route path="/play/:channelSlug" element={<Player />} />

            {/* Super admin */}
            <Route path="/admin" element={<WaitForAuth><AdminLayout><Dashboard /></AdminLayout></WaitForAuth>} />
            <Route path="/admin/channels" element={<WaitForAuth><AdminLayout><ChannelsPage /></AdminLayout></WaitForAuth>} />
            <Route path="/admin/channels/:channelId" element={<WaitForAuth><AdminLayout><ChannelEditor /></AdminLayout></WaitForAuth>} />
            <Route path="/admin/media" element={<WaitForAuth><AdminLayout><MediaLibrary /></AdminLayout></WaitForAuth>} />
            <Route path="/admin/test-results" element={<WaitForAuth><AdminLayout><TestResults /></AdminLayout></WaitForAuth>} />
            <Route path="/admin/settings" element={<WaitForAuth><AdminLayout><SettingsPage /></AdminLayout></WaitForAuth>} />
            <Route path="/admin/api-docs" element={<WaitForAuth><AdminLayout><ApiDocs /></AdminLayout></WaitForAuth>} />

            <Route path="/synthconfig" element={<WaitForAuth><SynthConfig /></WaitForAuth>} />

            <Route path="*" element={<NotFound />} />
          </Routes>
        </AuthProvider>
      </BrowserRouter>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
