// Client half: module shape and the pure helpers it uses for labels.
// Run: node test/client-smoke.mjs
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"

const source = await readFile(new URL("../lib/client.js", import.meta.url), "utf8")

// The bundle wrapper the host's module loader expects.
assert.match(source, /window\.__ModuleLoader__\.load\(/)
assert.match(source, /id: "dsh-warp-dev-subscription"/)

// Evaluate the factory with a tiny require shim and a fake window.
let captured
globalThis.window = {
  __ModuleLoader__: {
    load: ({ id, factory }) => {
      captured = { id, module: factory((name) => {
        if (name === "react") return {}
        if (name === "react/jsx-runtime") return { jsx: () => null, jsxs: () => null, Fragment: "fragment" }
        throw new Error(`unexpected require ${name}`)
      }) }
    },
  },
}
await import(new URL("../lib/client.js", import.meta.url).href + `?v=${Date.now()}`)
assert.equal(captured.id, "dsh-warp-dev-subscription")
const client = captured.module
assert.equal(typeof client.apply, "function")
assert.deepEqual(client.inject, ["slots", "locale"])
assert.equal(typeof client.__testing.countdown, "function")

const { countdown, percent, toneFor, money, amount } = client.__testing
const now = Date.parse("2026-11-14T06:00:00Z")
assert.equal(countdown("2026-11-14T06:30:00Z", now), "30m")
assert.equal(countdown("2026-11-14T09:15:00Z", now), "3h 15m")
assert.equal(countdown("2026-11-30T06:00:00Z", now), "16d 0h")
assert.equal(countdown("2026-11-14T05:00:00Z", now), "0m")
assert.equal(countdown(null, now), "")
assert.equal(countdown("nonsense", now), "")

assert.equal(percent(0.426), 43)
assert.equal(percent(null), null)
assert.equal(toneFor(0.1), "good")
assert.equal(toneFor(0.85), "warn")
assert.equal(toneFor(0.99), "bad")
assert.equal(toneFor(null), "quiet")
assert.equal(money(95.13), "$0.95")
assert.equal(money(2000), "$20.00")
assert.equal(amount({ unit: "cents", used: 95.13, limit: 2000 }), "$0.95 of $20.00")
assert.equal(amount({ unit: "requests", used: 52, limit: 1111 }), "52 of 1,111")

// apply() registers both slots through the cordis-shaped ctx.
const registered = []
const ctx = {
  slots: {
    inject: (_name, fn) => fn(),
    register: (definition, component) => { registered.push({ definition, component }); return () => {} },
  },
}
client.apply(ctx)
assert.deepEqual(registered.map((entry) => entry.definition.name).sort(), ["conversation.composer.dock", "settings.section"])
assert.equal(registered[0].definition.label(), "Warp Subscription")
assert.equal(typeof registered[0].component, "function")
assert.equal(typeof registered[1].component, "function")

console.log("client-smoke ok")
