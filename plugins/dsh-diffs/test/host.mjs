// Host-half test: lib/index.js is a side-effect-free cordis plugin stub.
import assert from "node:assert/strict"

const before = Object.keys(globalThis).sort()
const mod = await import("../lib/index.js")
assert.deepEqual(Object.keys(globalThis).sort(), before, "import leaks no globals")
assert.equal(typeof mod.apply, "function")
assert.ok(Array.isArray(mod.inject))
assert.deepEqual(mod.inject, [], "the host half needs no services")

// apply() touches nothing on the context.
const touched = []
const ctx = new Proxy({}, { get: (_, key) => { touched.push(key); return undefined } })
assert.equal(mod.apply(ctx), undefined)
assert.deepEqual(touched, [], "apply reads no ctx services")

console.log("host: ok")
