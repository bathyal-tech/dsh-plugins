// Read-only Git topology for the sidebar. Worktree creation, entry, exit, and
// archive cleanup belong to DSH's built-in Change requests & worktrees plugin.
import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { realpath } from "node:fs/promises"
import { basename } from "node:path"
import { promisify } from "node:util"

const execFileAsync = promisify(execFile)
const API_PREFIX = "/api/dsh-worktree"
const inject = ["webServer", "workspaceRegistry"]

async function git(args, cwd) {
  try {
    const { stdout } = await execFileAsync("git", args, {
      cwd,
      timeout: 10000,
      maxBuffer: 1024 * 1024,
    })
    return { ok: true, out: String(stdout).trim() }
  } catch (error) {
    const detail = (error?.stderr ? String(error.stderr) : String(error?.message ?? error)).trim()
    return { ok: false, error: detail }
  }
}

async function canonical(path) {
  try {
    return await realpath(path)
  } catch {
    return path
  }
}

/** Parse `git worktree list --porcelain` without interpreting user paths as args. */
function parseWorktrees(output) {
  const result = []
  let current = null
  for (const line of String(output).split("\n")) {
    if (line.startsWith("worktree ")) {
      if (current !== null) result.push(current)
      current = { path: line.slice("worktree ".length), branch: null, detached: false }
    } else if (current !== null && line.startsWith("branch ")) {
      current.branch = line.slice("branch ".length).replace(/^refs\/heads\//, "")
    } else if (current !== null && line === "detached") {
      current.detached = true
    }
  }
  if (current !== null) result.push(current)
  return result
}

async function dirtyCount(path, runGit) {
  const result = await runGit(["status", "--porcelain"], path)
  if (!result.ok) return null
  return result.out === "" ? 0 : result.out.split("\n").filter(Boolean).length
}

/**
 * Build project -> worktree topology from registered workspaces. The first
 * porcelain entry is Git's main checkout; linked entries retain their branch,
 * path, dirty state, and any legacy workspace registration for the client to
 * fold into the project tree.
 */
function workspaceDirectory(registry, workspace) {
  // DSH 0.4 workspaces name a default environment; older registry records
  // exposed the directory directly. Keep both shapes readable.
  if (typeof workspace.path === "string") return workspace.path
  try {
    return registry.environments.mainDirectory(workspace.defaultEnvironmentId)
  } catch {
    return null
  }
}

async function buildTree(ctx, runGit = git) {
  let workspaces = []
  try {
    workspaces = ctx.workspaceRegistry.list()
  } catch {
    return { repos: [] }
  }

  const registered = []
  for (const workspace of workspaces) {
    const path = workspaceDirectory(ctx.workspaceRegistry, workspace)
    if (typeof path === "string") registered.push({ workspace, path })
  }
  const workspaceByPath = new Map()
  for (const { workspace, path } of registered) {
    workspaceByPath.set(await canonical(path), workspace)
  }

  const repos = []
  const byRoot = new Map()
  for (const { workspace, path } of registered) {
    if (!existsSync(path)) continue
    const listed = await runGit(["worktree", "list", "--porcelain"], path)
    if (!listed.ok) continue
    const checkouts = parseWorktrees(listed.out)
    const main = checkouts[0]
    if (main === undefined) continue
    const root = await canonical(main.path)
    let repo = byRoot.get(root)
    if (repo === undefined) {
      repo = {
        name: workspace.title || basename(root),
        path: root,
        branch: main.branch,
        dirty: await dirtyCount(main.path, runGit),
        workspaceId: workspaceByPath.get(root)?.id ?? null,
        worktrees: [],
      }
      byRoot.set(root, repo)
      repos.push(repo)
    }
    if (repo.workspaceId === null) repo.workspaceId = workspaceByPath.get(root)?.id ?? null

    for (const checkout of checkouts.slice(1)) {
      const path = await canonical(checkout.path)
      if (repo.worktrees.some((worktree) => worktree.path === path)) continue
      repo.worktrees.push({
        name: checkout.branch ?? basename(path),
        path,
        branch: checkout.branch,
        detached: checkout.detached,
        dirty: existsSync(path) ? await dirtyCount(path, runGit) : null,
        workspaceId: workspaceByPath.get(path)?.id ?? null,
      })
    }
  }
  return { repos }
}

function sendJson(res, code, payload) {
  res.writeHead(code, { "content-type": "application/json; charset=utf-8" })
  res.end(JSON.stringify(payload))
}

function treeRoute(ctx) {
  return {
    kind: "exact",
    path: `${API_PREFIX}/tree`,
    handler: async (req, res) => {
      if (req.method !== "GET") {
        sendJson(res, 405, { error: "Method not allowed" })
        return
      }
      try {
        sendJson(res, 200, await buildTree(ctx))
      } catch (error) {
        sendJson(res, 500, { error: String(error?.message ?? error) })
      }
    },
  }
}

export function apply(ctx, config) {
  if (config?.enabled === false) return
  ctx.effect(() => ctx.webServer.register(treeRoute(ctx)), "dsh-worktree-panel: read-only topology")
}

const __testing = { buildTree, dirtyCount, parseWorktrees, treeRoute }

export { __testing, API_PREFIX, buildTree, inject, parseWorktrees }
