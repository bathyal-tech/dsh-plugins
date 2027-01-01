// Client-half smoke test: the esbuild bundle (run `npm run build` first) keeps
// the ModuleLoader entry shape, only requires page-provided modules, and its
// apply() registers the changes-review tab against stub services.
import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import vm from "node:vm"

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, "..")
const bundlePath = join(root, "lib", "client.js")
assert.ok(existsSync(bundlePath), "lib/client.js missing — run `npm run build` before `npm test`")
const source = readFileSync(bundlePath, "utf8")
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))

assert.match(source.slice(0, 200), /^window\.__ModuleLoader__\.load\(\{\s*id: "dsh-diffs"/, "ModuleLoader entry shape")
// This plugin handles no secrets; keep it that way. The bundled shiki Emacs
// Lisp grammar lists `auth-source-macos-keychain-*` identifiers; those are
// syntax-highlighting keywords, not credential access, so only they are
// exempt from the repo-standard pattern.
const scrubbed = source.replace(/auth-source-[\w-]*keychain[\w-]*/g, "")
const leak = scrubbed.match(/Bearer|keychain|find-generic-password/)
assert.equal(leak, null, `secret-shaped text in bundle: ${leak && scrubbed.slice(leak.index - 60, leak.index + 60)}`)

// Evaluate with a stubbed loader. react comes from the devDependency so the
// bundle's module-scope React calls (createContext etc.) behave as on the page.
const allowed = new Set([...pkg.dsh.client.external, ...pkg.dsh.client.inject])
const nodeRequire = createRequire(join(root, "package.json"))
const required = new Set()
const loads = []
const window = { __ModuleLoader__: { load: (entry) => loads.push(entry) } }
// Minimal browser globals: @pierre/diffs sniffs navigator.userAgent at module scope.
const sandbox = { window, navigator: { userAgent: "node-test" }, console, setTimeout, clearTimeout, queueMicrotask, URL, TextEncoder, TextDecoder }
sandbox.globalThis = sandbox
sandbox.self = sandbox
vm.runInNewContext(source, sandbox, { filename: "lib/client.js" })
assert.equal(loads.length, 1, "exactly one ModuleLoader entry")
assert.equal(loads[0].id, "dsh-diffs")
assert.equal(typeof loads[0].factory, "function")

const exports = loads[0].factory((id) => {
  required.add(id)
  assert.ok(allowed.has(id), `unexpected top-level require ${id}`)
  return nodeRequire(id)
})
for (const id of required) assert.ok(allowed.has(id))
assert.ok(required.has("react"), "react resolved through the loader")
assert.equal(typeof exports.apply, "function")
assert.deepEqual([...exports.inject].sort(), ["locale", "sidebarRightTabs", "slots"])

// Drive apply() through stub services.
const effects = []
const tabs = []
const slotRegs = []
const dictionaries = []
const ctx = {
  effect(fn, label) { effects.push(label); const dispose = fn(); assert.equal(typeof dispose, "function", `${label} returns a disposer`) },
  locale: {
    bind: (ns) => (key, vars) => `${ns}:${key}:${JSON.stringify(vars ?? {})}`,
    register: (ns, dict) => { dictionaries.push([ns, dict]); return () => {} },
  },
  sidebarRightTabs: { register: (def) => { tabs.push(def); return () => {} } },
  slots: {
    inject: (name, fn) => { assert.equal(name, "sidebar.right.pane.tab"); fn() },
    register: (meta, component) => { slotRegs.push([meta, component]); return () => {} },
  },
}
exports.apply(ctx)
assert.equal(dictionaries.length, 1)
assert.equal(dictionaries[0][0], "dsh-diffs")
assert.ok(dictionaries[0][1].en && dictionaries[0][1]["zh-CN"], "en and zh-CN dictionaries registered")
assert.deepEqual(Object.keys(dictionaries[0][1].en).sort(), Object.keys(dictionaries[0][1]["zh-CN"]).sort(), "client dictionary key parity")

assert.equal(tabs.length, 1)
const [tab] = tabs
assert.equal(tab.id, "dsh-diffs/review")
assert.equal(tab.kind, "changes-review")
assert.equal(tab.priority, "extension")
assert.equal(typeof tab.canOpen, "function")
assert.equal(tab.canOpen("not-an-address"), false)
assert.equal(tab.title("not-an-address"), "not-an-address")

assert.equal(slotRegs.length, 1)
assert.equal(slotRegs[0][0].name, "sidebar.right.pane.tab")
assert.equal(slotRegs[0][0].key, "dsh-diffs/review")
assert.equal(typeof slotRegs[0][1], "function", "tab body component registered")

console.log("client-smoke: ok")
