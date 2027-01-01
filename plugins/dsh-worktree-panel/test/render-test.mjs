// Render the injected worktree rows with real React: sessions are partitioned by
// the built-in sessionWorktree projection (or cwd for legacy sessions), the
// current worktree is marked, and a projection-only worktree appears at once.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, join } from "node:path"
import { React, ReactDOMServer } from "./runtime.mjs"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const source = readFileSync(join(root, "lib", "augmentation.js"), "utf8")
const primitives = { IconBranchOutlineRegular: () => React.createElement("svg", { "data-icon": "branch" }) }
const scope = new Function(
  "react",
  "_deepseek_ai_dsh_client_ui_primitives_client",
  `${source}\nreturn { __wtpRenderRepoRows, WorktreeRowMarker, setT: (t) => { wtpTranslate = t } }`,
)(React, primitives)
scope.setT((key, vars) => vars?.branch ? `${key}:${vars.branch}` : key)

const repo = {
  path: "/repo",
  branch: "main",
  dirty: 0,
  workspaceId: "ws-main",
  worktrees: [{ name: "feature", path: "/repo/.agents/worktrees/feature", branch: "feature", dirty: 2, workspaceId: null }],
}
const list = {
  ids: ["s-main", "s-feature", "s-new", "s-legacy"],
  byId: {
    "s-main": { cwd: "/repo" },
    "s-feature": { projectionValues: { sessionWorktree: { path: "/repo/.agents/worktrees/feature", branch: "feature" } } },
    "s-new": { projectionValues: { sessionWorktree: { path: "/repo/.agents/worktrees/dsh-new", branch: "dsh-new" } } },
    "s-legacy": { cwd: "/repo/.agents/worktrees/feature/src" },
  },
}
const sessions = list.ids.map((id) => ({ id }))
const rowKeys = []
const rows = scope.__wtpRenderRepoRows({
  repo,
  sessions,
  groups: [{ key: "ws-main", workspaceId: "ws-main", sessions }],
  list,
  current: "s-new",
  expanded: {},
  setExpanded: () => {},
  renderSession: (node) => React.createElement("div", { key: node.id, "data-session": node.id }),
  rowKeys,
})
const html = ReactDOMServer.renderToStaticMarkup(React.createElement("div", null, ...rows))

const section = (path) => {
  const start = html.indexOf(`data-worktree-path="${path}"`)
  assert.notEqual(start, -1, `missing worktree row ${path}`)
  const next = html.indexOf("data-worktree-path=", start + 1)
  return html.slice(start, next === -1 ? undefined : next)
}
assert.match(section("/repo"), /data-session="s-main"/)
assert.match(section("/repo/.agents/worktrees/feature"), /data-session="s-feature"/)
assert.match(section("/repo/.agents/worktrees/feature"), /data-session="s-legacy"/)
assert.match(section("/repo/.agents/worktrees/dsh-new"), /data-session="s-new"/)
assert.match(section("/repo/.agents/worktrees/dsh-new"), /aria-current="true"/)
assert.match(section("/repo/.agents/worktrees/dsh-new"), />current</)
assert.doesNotMatch(section("/repo"), /aria-current/)
assert.match(section("/repo/.agents/worktrees/feature"), /dsh-wtp-dot-dirty/)
assert.equal((html.match(/data-session=/g) ?? []).length, 4, "each session renders exactly once")
assert.ok(!/remove|delete|create/i.test(html), "no management controls")

// A repo without linked worktrees keeps sessions flat under the project.
const soloKeys = []
const solo = scope.__wtpRenderRepoRows({
  repo: { ...repo, worktrees: [] },
  sessions: [{ id: "s-main" }],
  groups: [{ key: "ws-main", workspaceId: "ws-main", sessions: [{ id: "s-main" }] }],
  list: { ids: ["s-main"], byId: { "s-main": { cwd: "/repo" } } },
  current: undefined,
  expanded: {},
  setExpanded: () => {},
  renderSession: (node) => React.createElement("div", { key: node.id, "data-session": node.id }),
  rowKeys: soloKeys,
})
const soloHtml = ReactDOMServer.renderToStaticMarkup(React.createElement("div", null, ...solo))
assert.ok(!soloHtml.includes("dsh-wtp-worktree-row"))
assert.deepEqual(soloKeys, ["session:s-main"])

// Row marker reads only the built-in projection.
const marker = (byId) => ReactDOMServer.renderToStaticMarkup(React.createElement(scope.WorktreeRowMarker, {
  sessionId: "s",
  useSessions: (select) => select({ byId }),
}))
assert.match(marker({ s: { projectionValues: { sessionWorktree: { path: "/w", branch: "dsh-x" } } } }), /worktreeBranch:dsh-x/)
assert.equal(marker({ s: {} }), "")

console.log("render test OK: projection-based worktree nesting, current indicator, and row marker")
