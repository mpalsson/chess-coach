import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Base is "./" so the built app works whether hosted at a domain root or in a
// subfolder (e.g. GitHub Pages project sites).
export default defineConfig({
  plugins: [react()],
  base: "./",
});
