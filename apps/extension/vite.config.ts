import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import Icons from "unplugin-icons/vite";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";
import { prepareLegalAssetsVitePlugin } from "../../scripts/prepare-legal-assets.mjs";

export default defineConfig({
  base: "./",
  plugins: [
    // Stages the canonical extension legal package into extension/licenses
    // (configResolved, before publicDir is copied into the extension build).
    prepareLegalAssetsVitePlugin({ scope: "extension" }),
    react(),
    tailwindcss(),
    Icons({
      compiler: "jsx",
      jsx: "react",
      autoInstall: true,
    }),
  ],
  resolve: {
    alias: {
      "@pinar/ui": path.resolve(__dirname, "../../packages/ui/src"),
      "@pinar/shared": path.resolve(__dirname, "../../packages/shared/src"),
    },
  },
  build: {
    outDir: path.resolve(__dirname, "../../extension/dist"),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        options: path.resolve(__dirname, "options.html"),
      },
    },
  },
});
