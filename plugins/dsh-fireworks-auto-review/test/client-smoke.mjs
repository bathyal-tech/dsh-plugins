// Client-half smoke test: client.js evaluates under a stubbed ModuleLoader,
// requires only page-provided modules, registers its settings section, and
// carries no credential material.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import vm from "node:vm"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const source = readFileSync(join(root, "client.js"), "utf8")
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))

assert.match(source, /window\.__ModuleLoader__\.load\(\{\s*id: "@local\/fireworks-auto-review"/)
assert.doesNotMatch(source, /Bearer|keychain|find-generic-password/)
// Key env-var names may be referenced by name only through the host route;
// make sure no current env values (if any are set) ever leaked in.
for (const env of ["JEVMODEL_API_KEY", "AI_GATEWAY_API_KEY", "TYPESAFE_API_KEY", "OPENROUTER_API_KEY", "FIREWORKS_API_KEY"]) {
  assert.ok(!source.includes(env), `client.js does not mention ${env}`)
  const value = process.env[env]
  if (value) assert.ok(!source.includes(value), `${env} value absent from client.js`)
}
assert.doesNotMatch(source, /\b(sk|fw)_[A-Za-z0-9]{16,}/, "no key-shaped literals")

const allowed = new Set([...pkg.dsh.client.external, ...pkg.dsh.client.inject])
const required = new Set()
const loads = []
const sandbox = { window: { __ModuleLoader__: { load: (entry) => loads.push(entry) } }, console }
vm.runInNewContext(source, sandbox, { filename: "client.js" })
assert.equal(loads.length, 1)
assert.equal(loads[0].id, "@local/fireworks-auto-review")
const fakeReact = new Proxy({}, { get: () => () => undefined })
const exports = loads[0].factory((id) => {
  assert.ok(allowed.has(id), `unexpected top-level require ${id}`)
  required.add(id)
  return fakeReact
})
assert.deepEqual([...required].sort(), ["react", "react/jsx-runtime"])
assert.equal(typeof exports.apply, "function")
assert.deepEqual([...exports.inject], ["slots"])

const regs = []
exports.apply({
  slots: {
    inject: (name, fn) => { assert.equal(name, "settings.section"); fn() },
    register: (meta, component) => { regs.push([meta, component]); return () => {} },
  },
})
assert.equal(regs.length, 1)
assert.equal(regs[0][0].id, "fireworks-auto-review")
assert.equal(regs[0][0].name, "settings.section")
assert.equal(typeof regs[0][0].label, "function")
assert.equal(typeof regs[0][1], "function", "settings card component registered")

console.log("client-smoke: ok")
