// Bundle the Client half into the DSH module-loader format.
// @pierre/diffs and @pierre/trees are bundled in; react stays external and is
// resolved from the page module table by the loader factory's `require`.
import { build } from "esbuild"
import { mkdirSync, writeFileSync } from "node:fs"

const watch = process.argv.includes("--watch")
mkdirSync("lib", { recursive: true })

const options = {
  entryPoints: ["src/client/index.jsx"],
  bundle: true,
  format: "cjs",
  platform: "browser",
  target: ["es2022"],
  jsx: "automatic",
  external: ["react", "react/jsx-runtime"],
  define: { "process.env.NODE_ENV": '"production"' },
  loader: { ".css": "text" },
  write: false,
  logLevel: "info",
  sourcemap: false,
  minify: true,
}

async function emit() {
  const result = await build(options)
  const code = result.outputFiles[0].text
  const wrapped = `window.__ModuleLoader__.load({
  id: "dsh-diffs",
  factory: (require) => {
    var module = { exports: {} };
    (function (module, exports, require) {
${code}
    })(module, module.exports, require);
    return module.exports;
  },
});
`
  writeFileSync("lib/client.js", wrapped)
  console.log("wrote lib/client.js", wrapped.length, "bytes")
}

await emit()
if (watch) {
  const { watch: esbuildWatch } = await import("esbuild")
  esbuildWatch({ ...options, write: true, outfile: "lib/.client.build.js", plugins: [] })
}
