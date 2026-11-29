import React, { useEffect, useMemo, useRef, useState } from "react"
import { parsePatchFiles } from "@pierre/diffs"
import { CodeView } from "@pierre/diffs/react"
import { FileTree, useFileTree } from "@pierre/trees/react"
import { S } from "./styles.js"

/** Resource-address prefix of a turn's review tab (owned by ui-deliverables). */
const REVIEW_ADDRESS = "dsh-resource://changes-review/session/"

/** Read the coordinates back out of a review address, mirroring the builtin parser. */
export function parseReviewAddress(address) {
  if (typeof address !== "string" || !address.startsWith(REVIEW_ADDRESS)) return undefined
  const parts = address.slice(REVIEW_ADDRESS.length).split("/")
  if (parts.length !== 3) return undefined
  const [sessionId, seq, turn] = parts
  if (sessionId === "" || !/^\d+$/.test(seq) || !/^[1-9]\d*$/.test(turn)) return undefined
  try {
    return { sessionId: decodeURIComponent(sessionId), seq: Number(seq), turn: Number(turn) }
  } catch {
    return undefined
  }
}

/** Follow the app's light/dark theme through the body attribute the theme plugin maintains. */
function useDarkTheme() {
  const [dark, setDark] = useState(() =>
    typeof document === "undefined" ? true : document.body.hasAttribute("data-ds-dark-theme"),
  )
  useEffect(() => {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") return undefined
    const observer = new MutationObserver(() => {
      setDark(document.body.hasAttribute("data-ds-dark-theme"))
    })
    observer.observe(document.body, { attributes: true, attributeFilter: ["data-ds-dark-theme"] })
    return () => observer.disconnect()
  }, [])
  return dark
}

/** Fetch-once reader for one authenticated Host route, keyed by URL. */
function useHostRecord(url, signal) {
  const [state, setState] = useState(url === null ? null : "loading")
  useEffect(() => {
    if (url === null) {
      setState(null)
      return undefined
    }
    const controller = new AbortController()
    const onAbort = () => controller.abort()
    signal?.addEventListener("abort", onAbort, { once: true })
    setState("loading")
    fetch(url, { signal: controller.signal, credentials: "same-origin" })
      .then(async (response) => {
        if (response.status === 404) return "missing"
        if (!response.ok) return "error"
        try {
          return { record: await response.json() }
        } catch {
          return "error"
        }
      })
      .catch((error) => {
        if (error?.name === "AbortError") return
        return "error"
      })
      .then((next) => {
        if (next !== undefined && !controller.signal.aborted) setState(next)
      })
    return () => {
      controller.abort()
      signal?.removeEventListener("abort", onAbort)
    }
  }, [url, signal])
  return state
}

const summaryUrl = (sessionId, seq) =>
  `api/changes.summary?${new URLSearchParams({ sessionId, seq: String(seq) })}`
const diffUrl = (sessionId, seq, index) =>
  `api/changes.diff?${new URLSearchParams({ sessionId, seq: String(seq), index: String(index) })}`

function isChangedFileList(value) {
  return (
    value != null && typeof value === "object" && Array.isArray(value.files)
    && value.files.every((file) => file != null && typeof file.path === "string" && typeof file.display === "string")
  )
}

/** Re-emit one served comparison as a unified patch @pierre/diffs can parse. */
function toPatch(diff) {
  const before = diff.before === false ? "/dev/null" : `a/${diff.display}`
  const after = diff.after === false ? "/dev/null" : `b/${diff.display}`
  const hunks = (diff.hunks ?? []).map((hunk) => {
    const header = `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`
    return [header, ...hunk.lines].join("\n")
  })
  return [`--- ${before}`, `+++ ${after}`, ...hunks].join("\n")
}

function basename(path) {
  const at = path.lastIndexOf("/")
  return at === -1 ? path : path.slice(at + 1)
}

function FileTab({ file, active, onSelect, added, deleted }) {
  const a = added ?? 0
  const d = deleted ?? 0
  return (
    <div
      role="tab"
      aria-selected={active ? "true" : "false"}
      onClick={onSelect}
      style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
    >
      <button
        type="button"
        title={file.display}
        style={{
          ...S.tab,
          color: active
            ? "var(--dsw-alias-label-primary, inherit)"
            : "var(--dsw-alias-label-tertiary, rgba(128,128,128,0.9))",
          borderBottomColor: active
            ? "var(--dsw-alias-state-business-primary, #4176e6)"
            : "transparent",
        }}
      >
        {basename(file.display)}
      </button>
      <span style={S.statChip}>+{a} −{d}</span>
    </div>
  )
}

function Note({ children }) {
  return <p style={S.note}>{children}</p>
}

/** Collapsible changed-files tree. The model wrapper exposes no selection
 * setter, only `initialSelectedPaths`, so the panel is keyed by an external
 * sync counter: a tab-strip click remounts it on the new file, while a click
 * inside the tree just changes the index (no remount, no focus steal). */
function FileTreePanel({ files, stats, totals, selectedPath, onSelect, label }) {
  const paths = files.map((file) => file.path)
  const statsRef = useRef(stats)
  statsRef.current = stats

  const { model } = useFileTree({
    paths,
    initialExpansion: "open",
    initialSelectedPaths: selectedPath == null ? undefined : [selectedPath],
    onSelectionChange: (selection) => {
      const path = Array.isArray(selection) ? selection[selection.length - 1] : selection
      if (typeof path === "string" && path) onSelect(path)
    },
    renderRowDecoration: ({ row }) => {
      if (row.kind !== "file") return null
      const stat = statsRef.current[row.path]
      if (!stat) return null
      return {
        text: `+${stat.added ?? 0} −${stat.deleted ?? 0}`,
        parts: [
          { text: `+${stat.added ?? 0}`, color: "var(--dsw-alias-state-success-primary)" },
          { text: ` −`, color: undefined },
          { text: `${stat.deleted ?? 0}`, color: "var(--dsw-alias-state-error-primary)" },
        ],
      }
    },
  })

  // A re-read summary replaces the tree's paths; resetPaths keeps whatever
  // selection still exists in the new set. Guarded: the beta model's surface
  // differs from its type declarations, and a throw here would blank the tab.
  useEffect(() => {
    if (typeof model.resetPaths !== "function") return
    model.resetPaths(paths)
  }, [model, paths])

  return (
    <div style={S.treePane} role="group" aria-label={label}>
      <TreeBoundary>
        <FileTree model={model} style={{ flex: 1, minHeight: 0 }} />
      </TreeBoundary>
      {files.length > 0 ? (
        <div style={S.treeStatTotal}>
          <span style={{ color: "var(--dsw-alias-state-success-primary)" }}>
            +{totals.added}
          </span>
          <span style={{ color: "var(--dsw-alias-state-error-primary)" }}>
            −{totals.deleted}
          </span>
          <span>{t("review.total", { added: totals.added, deleted: totals.deleted })}</span>
        </div>
      ) : null}
    </div>
  )
}

/**
 * Contains a tree failure to the sidebar: the diff is the reason the tab
 * exists, so a broken tree must not blank the whole body (the slot's own
 * boundary would drop the entire entry).
 */
class TreeBoundary extends React.Component {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error) {
    console.error("dsh-diffs: file tree failed", error)
  }

  render() {
    return this.state.failed ? null : this.props.children
  }
}

function TreeGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M2.5 3.5h4l1.5 2h5.5v7a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1Z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M2.5 6.5h11" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  )
}

/**
 * The review tab body, registered under `sidebar.right.pane.tab` as the
 * `changes-review` kind's extension: one turn's changed files as a tab strip,
 * each tab and tree row showing added/deleted counts with a turn total chip,
 * the selected file drawn by @pierre/diffs' CodeView with syntax highlights,
 * split hunks, and line numbers, following the app's light/dark theme.
 */
export function PierreReviewTab({ useTabInfo, sessionId, t }) {
  const { tab } = useTabInfo()
  const dark = useDarkTheme()
  const coordinates = useMemo(() => parseReviewAddress(tab.contentId), [tab.contentId])
  if (coordinates === undefined) {
    throw new Error(`dsh-diffs: not a review address "${tab.contentId}"`)
  }

  const summary = useHostRecord(summaryUrl(sessionId, coordinates.seq), tab.signal)
  const files = summary != null && typeof summary === "object" && isChangedFileList(summary.record)
    ? summary.record.files
    : []

  const [index, setIndex] = useState(() => {
    const named = tab.navigation?.params?.index
    return typeof named === "number" && Number.isSafeInteger(named) && named >= 0 ? named : 0
  })
  const [showTree, setShowTree] = useState(true)
  // Bumped only by tab-strip clicks and turn-tail navigation, so the tree is
  // remounted onto the newly selected file without steering tree-side clicks.
  const [treeSync, setTreeSync] = useState(0)
  const appliedRevision = useRef(tab.navigation?.revision)
  useEffect(() => {
    const named = tab.navigation?.params?.index
    if (tab.navigation?.revision === appliedRevision.current) return
    appliedRevision.current = tab.navigation?.revision
    if (typeof named === "number" && Number.isSafeInteger(named) && named >= 0) {
      setIndex(named)
      setTreeSync((value) => value + 1)
    }
  }, [tab.navigation?.revision, tab.navigation?.params?.index])

  const safeIndex = files[index] === undefined ? 0 : index
  const file = files[safeIndex]
  const diff = useHostRecord(
    file === undefined ? null : diffUrl(sessionId, coordinates.seq, safeIndex),
    tab.signal,
  )

  // Turn totals: prefer the summary's own totals, falling back to summing the
  // per-file counts so stats still show even if the summary omits them.
  const totals = useMemo(() => {
    const record = summary != null && typeof summary === "object" ? summary.record : null
    const added = record?.added ?? files.reduce((s, f) => s + (f.added ?? 0), 0)
    const deleted = record?.deleted ?? files.reduce((s, f) => s + (f.deleted ?? 0), 0)
    return { added, deleted }
  }, [summary, files])

  // The tree model captures its selection listener once at mount; read the
  // latest file list through a ref so late-arriving summaries resolve paths.
  const filesRef = useRef(files)
  filesRef.current = files
  const selectPath = (path) => {
    const at = filesRef.current.findIndex((entry) => entry.path === path)
    if (at >= 0) setIndex(at)
  }
  const selectFromTabs = (at) => {
    setIndex(at)
    setTreeSync((value) => value + 1)
  }

  const items = useMemo(() => {
    if (diff == null || typeof diff !== "object" || diff.record?.kind !== "text") return []
    try {
      return parsePatchFiles(toPatch(diff.record)).flatMap((patch) => patch.files ?? [])
    } catch {
      return []
    }
  }, [diff])

  const codeItems = useMemo(
    () => items.map((fileDiff) => ({ type: "diff", fileDiff })),
    [items],
  )

  return (
    <div style={S.root}>
      <div style={S.headerRow}>
        <button
          type="button"
          onClick={() => setShowTree((value) => !value)}
          aria-pressed={showTree ? "true" : "false"}
          aria-label={t("tree.toggle")}
          title={t("tree.toggle")}
          style={{
            ...S.treeToggle,
            background: showTree ? "var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.10))" : "transparent",
          }}
        >
          <TreeGlyph />
        </button>
        <div style={S.tabStrip} role="tablist" aria-label={t("tree.label")}>
          {files.map((entry, at) => (
            <FileTab
              key={`${entry.path}:${at}`}
              file={entry}
              active={at === safeIndex}
              onSelect={() => selectFromTabs(at)}
              added={entry.added}
              deleted={entry.deleted}
            />
          ))}
        </div>
      </div>
      <div style={S.body}>
        {showTree && files.length > 0 ? (
          <FileTreePanel
            key={treeSync}
            files={files}
            stats={files.reduce((map, entry) => { map[entry.path] = entry; return map }, {})}
            totals={totals}
            selectedPath={file?.path}
            onSelect={selectPath}
            label={t("tree.label")}
          />
        ) : null}
        <div style={S.diffPane}>
        {summary === "loading" ? <Note>{t("review.loading")}</Note> : null}
        {summary === "missing" || summary === "error" ? <Note>{t("review.missing")}</Note> : null}
        {summary != null && typeof summary === "object" && files.length === 0 ? (
          <Note>{t("review.empty")}</Note>
        ) : null}
        {file === undefined ? null : diff === "loading" ? (
          <Note>{t("file.loading", { name: file.display })}</Note>
        ) : diff === "missing" || diff === "error" ? (
          <Note>{t("file.missing", { name: file.display })}</Note>
        ) : diff != null && typeof diff === "object" && diff.record?.kind === "binary" ? (
          <Note>{t("file.binary", { name: file.display })}</Note>
        ) : diff != null && typeof diff === "object" && diff.record?.kind === "oversized" ? (
          <Note>{t("file.oversized", { name: file.display })}</Note>
        ) : codeItems.length > 0 ? (
          <CodeView
            items={codeItems}
            disableWorkerPool
            options={{
              theme: dark ? "pierre-dark" : "pierre-light",
              diffStyle: "split",
              hunkSeparators: "line-info",
              overflow: "scroll",
            }}
            style={{ height: "100%" }}
          />
        ) : (
          <Note>{t("file.nothing", { name: file.display })}</Note>
        )}
        </div>
      </div>
    </div>
  )
}
