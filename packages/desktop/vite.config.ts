import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { MAP_ID, parseMap, serializeMap } from "./src/components/town/map";

const TOWN_MAPS = resolve(__dirname, "src/components/town/maps");

/**
 * Dev only: lets the map editor (/map-editor.html) save an island.
 * `PUT /__town-map/<id>` with the map's JSON checks it and writes it to
 * maps/<id>.json, one row per line.
 */
function townMapEditor(): Plugin {
  return {
    name: "town-map-editor",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__town-map", (req, res) => {
        // Mounted at /__town-map, so the url is what's after it: /<id>.
        const id = (req.url ?? "").replace(/^\//, "").split("?")[0];
        if (req.method !== "PUT" || !MAP_ID.test(id)) {
          res.statusCode = req.method !== "PUT" ? 405 : 400;
          res.end();
          return;
        }
        let body = "";
        req.on("data", (chunk) => {
          body += chunk;
        });
        req.on("end", () => {
          try {
            const map = parseMap(JSON.parse(body));
            if (map.id !== id) throw new Error(`id "${map.id}" is not "${id}"`);
            writeFileSync(resolve(TOWN_MAPS, `${id}.json`), serializeMap(map));
            res.statusCode = 204;
            res.end();
          } catch (e) {
            res.statusCode = 400;
            res.end(e instanceof Error ? e.message : String(e));
          }
        });
      });
    },
    // The editor holds the map it's painting (and its undo history): don't
    // reload it under the editor when it saves. An open town sandbox needs a
    // refresh to pick the new map up.
    handleHotUpdate({ file }) {
      if (file.startsWith(TOWN_MAPS) && file.endsWith(".json")) return [];
    },
  };
}

const BEAT_FIXTURES = resolve(__dirname, "../shared/fixtures/beats");
/** One of a beat fixture's two files, by its name: lower-case letters and
 * digits, with dashes between. */
const BEAT_FIXTURE_FILE = /^[a-z0-9]+(?:-[a-z0-9]+)*\.(?:f32|json)$/;

/**
 * Dev only: lets the app save what its beat tracker heard as a fixture for
 * the tracker's tests (src/lib/beatRecorder; shared's beat-tracking.test
 * says what's in one). `PUT /__beat-fixture/<name>.f32` with the envelopes,
 * and `<name>.json` with the marks, write them to shared/fixtures/beats
 * (which git ignores).
 */
function beatFixtures(): Plugin {
  return {
    name: "beat-fixtures",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__beat-fixture", (req, res) => {
        // Mounted at /__beat-fixture, so the url is what's after it.
        const file = (req.url ?? "").replace(/^\//, "").split("?")[0];
        if (req.method !== "PUT" || !BEAT_FIXTURE_FILE.test(file)) {
          res.statusCode = req.method !== "PUT" ? 405 : 400;
          res.end();
          return;
        }
        const chunks: Buffer[] = [];
        req.on("data", (chunk: Buffer) => {
          chunks.push(chunk);
        });
        req.on("end", () => {
          try {
            const body = Buffer.concat(chunks);
            // All of it arrived: three bands of float32s, or JSON.
            if (file.endsWith(".json")) JSON.parse(body.toString("utf8"));
            else if (body.length === 0 || body.length % 12 !== 0)
              throw new Error(`${body.length} bytes aren't three bands`);
            mkdirSync(BEAT_FIXTURES, { recursive: true });
            writeFileSync(resolve(BEAT_FIXTURES, file), body);
            res.statusCode = 204;
            res.end();
          } catch (e) {
            res.statusCode = 400;
            res.end(e instanceof Error ? e.message : String(e));
          }
        });
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), townMapEditor(), beatFixtures()],
  root: "src",
  build: {
    outDir: "../dist",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        // The only page the app loads. The dev pages (sandbox, map editor
        // and the rest) are served by `vite dev` and stay out of the build.
        main: resolve(__dirname, "src/index.html"),
      },
    },
  },
  server: {
    port: 1420,
    strictPort: true,
  },
});
