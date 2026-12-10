import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin, type Rollup } from "vite";

/** Where index.ts takes the Town's chunks and their sizes. */
const FILES = "__SHOWCASE_FILES__";

/**
 * Writes into the entry which chunks the Town is and how big each is
 * ("name:bytes;…"), so the page can show the download's progress: the
 * stream counts the files' own bytes, and a packed download's
 * Content-Length (when it has one) is smaller.
 */
function chunkSizes(): Plugin {
  return {
    name: "showcase-chunk-sizes",
    enforce: "post",
    generateBundle(_, bundle) {
      const entry = bundle["showcase.js"];
      if (entry?.type !== "chunk" || !entry.code.includes(FILES)) {
        this.error(`showcase.js has no ${FILES} to fill in`);
      }
      entry.code = entry.code.replace(
        FILES,
        Object.values(bundle)
          .filter(
            (f): f is Rollup.OutputChunk => f.type === "chunk" && f !== entry,
          )
          .map((f) => `${f.fileName}:${Buffer.byteLength(f.code)}`)
          .join(";"),
      );
    },
  };
}

/**
 * The website's live Town (src/showcase), built into the web package's
 * public folder: /town/showcase.js, a small entry with a fixed name, loads
 * the Town from a hashed chunk (cached for good; see the web's
 * next.config). No physics: see rapier-stub.tsx.
 */
export default defineConfig({
  plugins: [react(), chunkSizes()],
  root: "src",
  base: "/town/",
  publicDir: false,
  resolve: {
    alias: {
      "@react-three/rapier": resolve(__dirname, "src/showcase/rapier-stub.tsx"),
    },
  },
  build: {
    outDir: resolve(__dirname, "../web/public/town"),
    emptyOutDir: true,
    rollupOptions: {
      input: { showcase: resolve(__dirname, "src/showcase/index.ts") },
      preserveEntrySignatures: "exports-only",
      output: {
        entryFileNames: "[name].js",
        chunkFileNames: "[name]-[hash].js",
        assetFileNames: "[name]-[hash][extname]",
      },
    },
  },
});
