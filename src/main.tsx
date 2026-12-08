import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { sweepCaches } from "./lib/cacheSweep";
import "./index.css";

sweepCaches();

createRoot(document.getElementById("root")!).render(<App />);
