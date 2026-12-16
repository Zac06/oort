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
  optimizeDeps: {
    rolldownOptions: {
      plugins: [
        {
          name: "mathjax-version",
          // Vite pre-bundles MathJax for dev, so the shim must also run inside the optimizer.
          load(id: string) {
            if (id.replace(/\\/g, "/").endsWith("mathjax-full/js/components/version.js")) {
              return {
                code: '"use strict"; Object.defineProperty(exports, "__esModule", { value: true }); exports.VERSION = "3.2.1";',
                map: null,
              };
            }
            return null;
          },
        },
      ],
    },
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
