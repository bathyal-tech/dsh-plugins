// Cold-load the generated 0.4 bundle with the real DSH module loader, then
// verify that apply adds only the display tree and worktree row marker.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, join } from "node:path"
import { React, jsxRuntime, loadLoaderSource } from "./runtime.mjs"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const packageJson = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
const code = readFileSync(join(root, "lib", "client.js"), "utf8")
for (const removed of ["/worktrees", "/migrate", "createWorktree", "removeWorktree", "initialize-git", "settings.section"]) {
  assert.ok(!code.includes(removed), `removed management surface survived: ${removed}`)
}
assert.ok(code.includes("projectionValues?.sessionWorktree"))
assert.ok(code.includes('id:"dsh-worktree-panel.row"'))

let loaderRegistration
new Function("window", loadLoaderSource())({
  __ModuleLoader__: { load: (registration) => { loaderRegistration = registration } },
})
const loaderExports = loaderRegistration.factory((name) => {
  throw new Error("unexpected loader bootstrap require: " + name)
})
const { ClientModuleSystem, parseBootManifest } = loaderExports

let factory
new Function("window", code)({
  __ModuleLoader__: {
    load: ({ id, factory: value }) => {
      assert.equal(id, "dsh-worktree-panel")
      factory = value
    },
  },
})
assert.ok(factory, "bundle did not register a factory")

const primitivesStub = new Proxy({}, {
  get: (target, prop) => prop === Symbol.toStringTag
    ? "Module"
    : (...args) => (typeof args[0] === "string" ? args[0] : "stub"),
})
const storeId = "@deepseek-ai/dsh-client-store"
const primitivesId = "@deepseek-ai/dsh-client-ui-primitives/client"
const primitivesPackageId = "@deepseek-ai/dsh-client-ui-primitives"
const cordisId = "@deepseek-ai/cordis"
const factories = new Map([
  [packageJson.name, factory],
  [storeId, () => ({
    createSnapshotStore: (initial) => {
      let value = initial
      return {
        getSnapshot: () => value,
        set: (next) => { value = next },
        subscribe: () => () => {},
      }
    },
    defineStore: (spec) => {
      const state = spec.init()
      const instance = {
        getSnapshot: () => state,
        subscribe: () => () => {},
        actions: Object.fromEntries(Object.entries(spec.actions ?? {}).map(([name]) => [name, () => {}])),
      }
      return { ...spec, create: () => instance }
    },
  })],
  [primitivesPackageId, () => primitivesStub],
  [cordisId, () => ({ Service: class ServiceStub {} })],
])

async function coldImport(external) {
  const loaded = []
  const entryIds = [...factories.keys()]
  const manifest = parseBootManifest({
    rev: "test",
    release: { version: "test" },
    entries: entryIds.map((id) => ({
      id, url: id, rev: "test",
      ...(id === packageJson.name ? { ...packageJson.dsh.client, external } : {}),
    })),
    batches: [{ phase: "application", url: "test-batch", rev: "test", entries: entryIds }],
  })
  const loader = new ClientModuleSystem({
    manifest,
    staticModules: [
      { id: "react", factory: () => React },
      { id: "react/jsx-runtime", factory: () => jsxRuntime },
    ],
    bootstrapModule: { id: loaderRegistration.id, exports: loaderExports },
    registrationTarget: { mode: "queue", pendingQueue: [] },
    loadBundle: async (id) => {
      assert.ok(factories.has(id), "unexpected bundle: " + id)
      loaded.push(id)
      loader.register({ id, factory: factories.get(id) })
    },
  })
  return { mod: await loader.import(packageJson.name), loaded }
}

const { mod, loaded } = await coldImport(packageJson.dsh.client.external)
assert.equal(loaded.at(-1), packageJson.name)
assert.deepEqual(new Set(loaded), new Set([storeId, primitivesPackageId, cordisId, packageJson.name]))
assert.equal(typeof mod.apply, "function")
assert.ok(mod.inject.includes("slots"))

const registrations = []
const observable = (value) => ({ getSnapshot: () => value, subscribe: () => () => {} })
const sessions = {
  list: observable({ phase: "ready", ids: [], byId: {}, projectionsBySession: {} }),
  searchStream: async function* () {},
  binding: () => undefined,
  fork: async () => "child",
}
const workspaces = {
  list: observable({ phase: "ready", state: "idle", items: [], archivedSessionIds: [], pinnedSessionIds: [] }),
  rename: async () => {}, delete: async () => {}, insertBefore: async () => {},
  archiveSession: async () => {}, insertSessionBefore: async () => {}, create: async () => ({}),
}
const ctx = {
  get: (name) => ctx[name],
  sessions,
  workspaces,
  contextMenus: { register: () => () => {}, registerTarget: () => () => {} },
  remote: { $host: { home: "/Users/you" }, directoryPicker: { pick: async () => undefined } },
  remoteAccess: { source: () => observable(true) },
  layout: { beginNavigation: () => new AbortController().signal, selectPanel: () => {}, panelInfo: observable({ activePanelId: null }) },
  shortcuts: { register: () => () => {} },
  uiSession: { sessionStatus: { mark: async () => {} } },
  on: () => () => {},
  waterfall: async () => undefined,
  locale: { register: () => () => {}, bind: () => (key) => key },
  slots: {
    entries: () => [], subscribe: () => () => {}, provideRoot: () => {}, registerFactory: () => () => {},
    inject: (name, callback) => { registrations.push({ name, registered: callback() }); return () => {} },
    register: (options, Component) => ({ options, Component }),
  },
  // Effects install live navigation and listeners; registration is what this smoke checks.
  effect: () => () => {},
}
mod.apply(ctx, { recentViewLimit: observable(10) })
const slotNames = registrations.map((registration) => registration.name)
assert.ok(slotNames.includes("sidebar.workspaces"))
assert.ok(slotNames.includes("conversation.hero.workspace"))
assert.ok(slotNames.includes("sidebar.session.row.trailing"))
assert.ok(!slotNames.includes("settings.section"))
const marker = registrations.find((registration) => registration.name === "sidebar.session.row.trailing")
assert.equal(marker.registered.options.id, "dsh-worktree-panel.row")

console.log("client smoke test OK: 0.4 loader, read-only sidebar, and built-in worktree row marker")
