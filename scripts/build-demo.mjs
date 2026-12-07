import { build } from "esbuild";
import { copyFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";
export async function buildDemo() {
  const out = "dist/assets/demo";
  await mkdir(out, { recursive: true });
  await build({
    entryPoints: ["demo/worker.mjs"],
    outfile: out + "/worker.js",
    bundle: true,
    format: "esm",
    target: "es2022",
    platform: "browser",
    minify: true,
    loader: { ".sql": "text" },
    alias: {
      "node:crypto": resolve("demo/browser-crypto.mjs"),
      "node:dns/promises": resolve("demo/no-dns.mjs"),
    },
    plugins: [
      {
        name: "browser-filesystem",
        setup(build) {
          build.onResolve({ filter: /^(fs|path)$/ }, (args) => ({
            path: args.path,
            namespace: "browser-stub",
          }));
          build.onLoad({ filter: /.*/, namespace: "browser-stub" }, () => ({
            contents: "export default {}",
          }));
        },
      },
    ],
    external: [
      "node:fs",
      "node:fs/promises",
      "node:path",
      "node:url",
      "node:module",
      "node:util",
      "node:child_process",
      "url",
      "module",
    ],
  });
  for (const f of ["pglite.wasm", "initdb.wasm", "pglite.data"])
    await copyFile(
      "node_modules/@electric-sql/pglite/dist/" + f,
      out + "/" + f,
    );
}
