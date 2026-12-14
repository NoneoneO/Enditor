import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    chunkSizeWarningLimit: 1300,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return;
          if (
            id.includes("/react/") ||
            id.includes("/react-dom/") ||
            id.includes("/scheduler/") ||
            id.includes("\\react\\") ||
            id.includes("\\react-dom\\") ||
            id.includes("\\scheduler\\")
          ) {
            return "react-vendor";
          }
          if (id.includes("js-yaml")) {
            return "yaml-parser";
          }
          if (id.includes("@codemirror/legacy-modes")) {
            return "codemirror-legacy";
          }
          if (
            id.includes("@codemirror/state") ||
            id.includes("@codemirror/view") ||
            id.includes("@codemirror/commands") ||
            id.includes("@codemirror/language/") ||
            id.includes("@codemirror/language\\") ||
            id.includes("@codemirror/search") ||
            id.includes("@codemirror/lint") ||
            id.includes("@lezer/common") ||
            id.includes("@lezer/highlight") ||
            id.includes("@lezer/lr")
          ) {
            return "codemirror-core";
          }
          if (id.includes("lucide-react") || id.includes("zustand") || id.includes("@tauri-apps/")) {
            return "ui-vendor";
          }
        },
      },
    },
  },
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
});
