import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, posix, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { buildPrecacheList } from "./scripts/trim-core.js";

const root = fileURLToPath(new URL(".", import.meta.url));

function walk(dir) {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

/** Emits dist/sw.js with a precache list derived from the real build output. */
function serviceWorker() {
  let outDir;
  return {
    name: "videocut-service-worker",
    apply: "build",
    configResolved(config) { outDir = config.build.outDir; },
    closeBundle() {
      const files = walk(outDir).map((file) => relative(outDir, file).split(/[\\/]/).join(posix.sep));
      const assets = buildPrecacheList(files);
      if (assets.length < 3) throw new Error("service worker: dist/ produced no files to precache");
      const hash = createHash("sha256");
      for (const file of files.sort()) hash.update(file).update(readFileSync(join(outDir, file)));
      const source = readFileSync(join(root, "sw-template.js"), "utf8")
        .replace("__CACHE_VERSION__", hash.digest("hex").slice(0, 12))
        .replace("__PRECACHE__", JSON.stringify(assets, null, 2));
      writeFileSync(join(outDir, "sw.js"), source);
      console.log(`service worker: precaching ${assets.length} files`);
    },
  };
}

export default defineConfig({
  // Relative base: the same build serves from GitHub Pages (/videocut/) and Workers (/).
  base: "./",
  build: {
    target: "es2022",
    outDir: "dist",
    emptyOutDir: true,
    // The Mediabunny chunk (~480 kB, ~120 kB gzip) is lazy-loaded on first trim and precached.
    chunkSizeWarningLimit: 600,
  },
  plugins: [serviceWorker()],
  test: {
    environment: "node",
    include: ["test/**/*.test.js"],
  },
});
