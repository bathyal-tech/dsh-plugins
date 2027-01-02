import assert from "node:assert/strict"
import { mkdtemp, mkdir, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { __testing, apply } from "../lib/index.js"

const { buildTree, parseWorktrees, treeRoute } = __testing
const root = await mkdtemp(join(tmpdir(), "dsh-wtp-tree-"))
const main = join(root, "repo")
const linked = join(main, ".agents", "worktrees", "dsh-feature")
const plain = join(root, "notes")
await mkdir(linked, { recursive: true })
await mkdir(plain, { recursive: true })
const linkedReal = await realpath(linked)

try {
  const parsed = parseWorktrees([
    `worktree ${main}`,
    "HEAD 1111111111111111111111111111111111111111",
    "branch refs/heads/main",
    "",
    `worktree ${linked}`,
    "HEAD 2222222222222222222222222222222222222222",
    "branch refs/heads/dsh-feature",
    "",
  ].join("\n"))
  assert.equal(parsed.length, 2)
  assert.equal(parsed[0].branch, "main")
  assert.equal(parsed[1].path, linked)
  assert.equal(parseWorktrees("worktree /tmp/detached\ndetached\n")[0].detached, true)

  const calls = []
  const porcelain = [
    `worktree ${main}`,
    "HEAD 1111111111111111111111111111111111111111",
    "branch refs/heads/main",
    "",
    `worktree ${linked}`,
    "HEAD 2222222222222222222222222222222222222222",
    "branch refs/heads/dsh-feature",
    "",
  ].join("\n")
  const runGit = async (args, cwd) => {
    calls.push({ args, cwd })
    if (cwd === plain) return { ok: false, error: "not git" }
    if (args[0] === "worktree") return { ok: true, out: porcelain }
    if (args[0] === "status") return { ok: true, out: cwd === linkedReal ? " M file.js\n?? new.txt" : "" }
    throw new Error(`unexpected git command: ${args.join(" ")}`)
  }
  const ctx = {
    workspaceRegistry: {
      list: () => [
        { id: "ws-main", defaultEnvironmentId: "env-main", title: "Repo" },
        { id: "ws-linked", path: linked, title: "Legacy linked workspace" },
        { id: "ws-plain", defaultEnvironmentId: "env-plain", title: "Notes" },
      ],
      environments: {
        mainDirectory(id) {
          if (id === "env-main") return main
          if (id === "env-plain") return plain
          throw new Error(`unknown environment: ${id}`)
        },
      },
    },
  }
  const tree = await buildTree(ctx, runGit)
  assert.equal(tree.repos.length, 1)
  assert.equal(tree.repos[0].workspaceId, "ws-main")
  assert.equal(tree.repos[0].branch, "main")
  assert.equal(tree.repos[0].dirty, 0)
  assert.equal(tree.repos[0].worktrees.length, 1)
  assert.deepEqual(tree.repos[0].worktrees[0], {
    name: "dsh-feature",
    path: linkedReal,
    branch: "dsh-feature",
    detached: false,
    dirty: 2,
    workspaceId: "ws-linked",
  })
  assert.ok(calls.every((call) => call.args[0] === "worktree" || call.args[0] === "status"))

  const routes = []
  const routeCtx = {
    ...ctx,
    effect: (callback) => callback(),
    webServer: { register: (route) => { routes.push(route); return () => {} } },
  }
  apply(routeCtx)
  assert.deepEqual(routes.map((route) => route.path), ["/api/dsh-worktree/tree"])

  const response = {
    status: null,
    payload: null,
    writeHead(code) { this.status = code },
    end(payload) { this.payload = JSON.parse(payload) },
  }
  await treeRoute(ctx).handler({ method: "POST" }, response)
  assert.equal(response.status, 405)
  assert.equal(response.payload.error, "Method not allowed")
} finally {
  await rm(root, { recursive: true, force: true })
}

console.log("host topology test OK: read-only Git worktrees, legacy workspace folding, and no mutation routes")
