import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import process from "node:process";

const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(() => ({
  plugins: [
    react(),
    {
      name: "mathjax-version",
      enforce: "pre",
      // MathJax's version module calls eval('require') to read its package.json, which throws in a browser bundle.
      load(id) {
        if (id.replace(/\\/g, "/").endsWith("mathjax-full/js/components/version.js")) {
          return '"use strict"; Object.defineProperty(exports, "__esModule", { value: true }); exports.VERSION = "3.2.1";';
        }
      },
    },
  ],
  build: {
    // Top-level await in the PDF font-metrics and LaTeX modules needs a modern target.
    target: "es2022",
  },
  // Vite options tailored for Tauri development
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
}));
