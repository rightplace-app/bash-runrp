import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { rightplaceAppletPreset } from "@rightplace/applet-build/vite-preset";

const preset = rightplaceAppletPreset({
  entry: "src/index.ts",
});

const HERE = path.dirname(fileURLToPath(import.meta.url));
const sharedDir = `${HERE}/shared`;
// Host adapters shared with the In-house repository (repo-split design 4.3).
const hostCompatDir = `${HERE}/node_modules/@rightplace/applet-host-compat/src`;

export default defineConfig({
  ...preset,
  resolve: {
    ...preset.resolve,
    alias: {
      ...((preset.resolve?.alias as Record<string, string> | undefined) ?? {}),
      // `@shared/code/MonacoEditor` imports `monaco-editor`, which the
      // preset externalizes to `@rp/external/monaco-editor` — the host
      // provides the instance, so the editor costs the bundle nothing.
      "@rightplace/applet-host-compat": hostCompatDir,
      "@shared": sharedDir,
    },
  },
  build: {
    ...preset.build,
    outDir: "dist",
    emptyOutDir: true,
  },
});
