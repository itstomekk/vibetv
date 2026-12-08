/**
 * player.tsx — Standalone playback-only entry point (player.html).
 *
 * Hard rule: this bundle must NOT import shadcn/ui, Radix, react-query, or any
 * admin/editor component. Only the player, its overlays and the Supabase client.
 * Slug resolution: /s/:slug, /play/:slug, or ?slug=<slug> (works when the host
 * serves player.html directly without rewrites).
 */
import { createRoot } from "react-dom/client";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import Player from "./pages/Player";
import TvTest from "./pages/TvTest";
import { sweepCaches } from "./lib/cacheSweep";
import "./index.css";

sweepCaches();

createRoot(document.getElementById("root")!).render(
  <BrowserRouter>
    <Routes>
      <Route path="/s/:slug" element={<Player />} />
      <Route path="/s/:slug/test" element={<TvTest />} />
      <Route path="/play/:channelSlug" element={<Player />} />
      <Route path="*" element={<Player />} />
    </Routes>
  </BrowserRouter>,
);
