// Injected into the official ui-workspace bundle immediately before SessionTree.
// Free variables such as react, SessionNodeItem, and WorkspaceBrowser_module_css_default
// intentionally belong to that bundle.
const WTP_NAMESPACE = "worktreePanel"
const wtpH = react.createElement
let wtpTranslate = (key) => key

function wtpInstallStyles() {
  if (typeof document === "undefined") return undefined
  const existing = document.querySelector("style[data-dsh-wtp]")
  if (existing !== null) return () => existing.remove()
  const tag = document.createElement("style")
  tag.dataset.dshWtp = ""
  tag.textContent = [
    ".dsh-wtp-worktree-row{box-sizing:border-box;display:flex;align-items:center;gap:6px;width:100%;height:32px;margin:0;padding:0 8px 0 calc(20px + var(--dsh-workspace-indent,0px));border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:20px;text-align:left;cursor:pointer}",
    ".dsh-wtp-worktree-row:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}",
    ".dsh-wtp-worktree-row:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}",
    ".dsh-wtp-worktree-row-current{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}",
    ".dsh-wtp-branch-icon{display:inline-flex;flex:none;color:var(--dsw-alias-label-secondary)}",
    ".dsh-wtp-worktree-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}",
    ".dsh-wtp-pill{flex:none;max-width:100px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:0 6px;border-radius:6px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font-size:10px;line-height:18px}",
    ".dsh-wtp-current{flex:none;color:var(--dsw-alias-brand-primary);font-size:10px;font-weight:600}",
    ".dsh-wtp-dot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-success-primary)}",
    ".dsh-wtp-dot-dirty{background:var(--dsw-alias-state-warn-primary)}",
    ".dsh-wtp-nested{padding-left:12px}",
    ".dsh-wtp-session-marker{display:inline-flex;align-items:center;color:var(--dsw-alias-brand-primary)}",
    ".dsh-wtp-error{padding:4px 10px;color:var(--dsw-alias-state-error-primary);font-size:11px;line-height:16px}",
  ].join("\n")
  document.head.appendChild(tag)
  return () => tag.remove()
}

/** Branch marker in the official Session row trailing slot. */
function WorktreeRowMarker({ sessionId, useSessions }) {
  const worktree = useSessions((state) => state.byId[sessionId]?.projectionValues?.sessionWorktree ?? null)
  if (worktree === null) return null
  const label = wtpTranslate("worktreeBranch", { branch: worktree.branch })
  return wtpH("span", {
    className: "dsh-wtp-session-marker",
    role: "img",
    "aria-label": label,
    title: label,
    "data-worktree-path": worktree.path,
  }, wtpH(_deepseek_ai_dsh_client_ui_primitives_client.IconBranchOutlineRegular, { size: 12 }))
}

function wtpPath(path) {
  const value = String(path ?? "")
  const windows = /^[A-Za-z]:[/\\]/.test(value) || value.startsWith("\\\\")
  return (windows ? value.replaceAll("\\", "/") : value).replace(/\/+$/, "")
}

function wtpWithin(path, root) {
  const child = wtpPath(path)
  const parent = wtpPath(root)
  return parent !== "" && (child === parent || child.startsWith(parent + "/"))
}

function wtpProjection(list, id) {
  return list.byId[id]?.projectionValues?.sessionWorktree ?? null
}

/** Refresh only when workspace membership or built-in worktree projections change. */
function __wtpUseTopology(workspaces, list) {
  const initial = typeof window !== "undefined" && window.__wtpInitialTree
    ? window.__wtpInitialTree
    : { repos: [] }
  const [tree, setTree] = react.useState({ repos: Array.isArray(initial.repos) ? initial.repos : [] })
  const [error, setError] = react.useState(null)
  const request = react.useRef(0)
  const workspaceSignature = workspaces.map((workspace) => `${workspace.workspaceId}:${workspace.path}`).join("\n")
  const worktreeSignature = list.ids.map((id) => {
    const worktree = wtpProjection(list, id)
    return worktree === null ? "" : `${id}:${worktree.path}:${worktree.branch}`
  }).join("\n")
  const reload = react.useCallback(() => {
    const generation = ++request.current
    fetch("/api/dsh-worktree/tree", { credentials: "same-origin" }).then(async (response) => {
      const payload = await response.json()
      if (!response.ok) throw new Error(payload.error || `HTTP ${response.status}`)
      if (generation !== request.current) return
      setTree({ repos: Array.isArray(payload.repos) ? payload.repos : [] })
      setError(null)
    }).catch((reason) => {
      if (generation !== request.current) return
      setError(String(reason?.message ?? reason))
      console.warn("dsh-worktree-panel: topology unavailable:", reason)
    })
  }, [])
  react.useEffect(() => { reload() }, [reload, workspaceSignature, worktreeSignature])
  react.useEffect(() => {
    if (typeof window === "undefined") return undefined
    const revisit = () => reload()
    window.addEventListener("focus", revisit)
    document.addEventListener("visibilitychange", revisit)
    return () => {
      window.removeEventListener("focus", revisit)
      document.removeEventListener("visibilitychange", revisit)
    }
  }, [reload])
  react.useEffect(() => () => { request.current++ }, [])
  return { tree, error }
}

/**
 * Render a project's main checkout and linked worktrees. Built-in projections
 * are authoritative; cwd matching keeps sessions created by older versions of
 * this fork grouped correctly. Unknown new worktrees get a synthetic row at once.
 */
function __wtpRenderRepoRows({ repo, sessions, groups, list, current, expanded, setExpanded, renderSession, rowKeys }) {
  const all = []
  const seen = new Set()
  const worktreeWorkspaceIds = new Set(repo.worktrees.map((worktree) => worktree.workspaceId).filter(Boolean))
  for (const group of groups) {
    if (group.key !== repo.workspaceId && !worktreeWorkspaceIds.has(group.workspaceId)) continue
    for (const node of group.key === repo.workspaceId ? sessions : group.sessions) {
      if (seen.has(node.id)) continue
      seen.add(node.id)
      all.push(node)
    }
  }

  const rows = repo.worktrees.map((worktree) => ({ ...worktree, sessions: [] }))
  const main = { path: repo.path, branch: repo.branch, dirty: repo.dirty, sessions: [] }
  for (const node of all) {
    const projection = wtpProjection(list, node.id)
    let owner = null
    if (projection !== null) {
      owner = rows.find((row) => wtpPath(row.path) === wtpPath(projection.path)) ?? null
      if (owner === null) {
        owner = {
          name: projection.branch,
          path: projection.path,
          branch: projection.branch,
          dirty: null,
          sessions: [],
        }
        rows.push(owner)
      }
    } else {
      const cwd = node.cwd ?? list.byId[node.id]?.cwd
      if (cwd !== undefined) {
        owner = rows.filter((row) => wtpWithin(cwd, row.path)).sort((a, b) => b.path.length - a.path.length)[0] ?? null
      }
    }
    ;(owner ?? main).sessions.push(node)
  }

  const renderRow = (row, isMain) => {
    const key = `worktree:${repo.path}:${row.path}`
    const isExpanded = expanded[key] !== false
    const containsCurrent = row.sessions.some((node) => node.id === current)
    rowKeys.push(key)
    const children = []
    if (isExpanded) {
      for (const node of row.sessions) {
        rowKeys.push(`session:${node.id}`)
        children.push(renderSession(node))
      }
    }
    const status = row.dirty === null || row.dirty === undefined ? null : wtpH("span", {
      key: "status",
      className: "dsh-wtp-dot" + (row.dirty > 0 ? " dsh-wtp-dot-dirty" : ""),
      title: wtpTranslate(row.dirty > 0 ? "dirty" : "clean"),
      "aria-label": wtpTranslate(row.dirty > 0 ? "dirty" : "clean"),
    })
    return wtpH("div", { key }, [
      wtpH("button", {
        key: "row",
        type: "button",
        className: "dsh-wtp-worktree-row" + (containsCurrent ? " dsh-wtp-worktree-row-current" : ""),
        "data-row-key": key,
        "data-worktree-path": row.path,
        "aria-expanded": isExpanded,
        "aria-current": containsCurrent ? "true" : undefined,
        title: row.path,
        onClick: () => setExpanded((value) => ({ ...value, [key]: !isExpanded })),
      }, [
        wtpH("span", { key: "icon", className: "dsh-wtp-branch-icon" },
          wtpH(_deepseek_ai_dsh_client_ui_primitives_client.IconBranchOutlineRegular, { size: 13 })),
        wtpH("span", { key: "name", className: "dsh-wtp-worktree-name" },
          isMain ? wtpTranslate("main") : (row.branch ?? row.name)),
        isMain && row.branch !== null && wtpH("span", { key: "pill", className: "dsh-wtp-pill" }, row.branch),
        containsCurrent && wtpH("span", { key: "current", className: "dsh-wtp-current" }, wtpTranslate("current")),
        status,
      ]),
      isExpanded && wtpH("div", { key: "sessions", className: "dsh-wtp-nested", role: "group" }, children),
    ])
  }

  if (rows.length === 0) {
    for (const node of main.sessions) rowKeys.push(`session:${node.id}`)
    return main.sessions.map(renderSession)
  }
  return [renderRow(main, true), ...rows.map((row) => renderRow(row, false))]
}
