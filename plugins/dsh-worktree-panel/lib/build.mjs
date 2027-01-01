// Generate the display-only panel from the installed official workspace bundle.
// The official SessionTree remains intact except for a read-only worktree
// dimension; all worktree operations belong to DSH's built-in plugin.
import { readFileSync, writeFileSync, globSync, mkdirSync, mkdtempSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, join } from "node:path"
import { homedir, tmpdir } from "node:os"

const here = dirname(fileURLToPath(import.meta.url))
const OUT = join(here, "client.js")
const explicitBundle = process.env.DSH_WORKSPACE_BUNDLE?.trim()

function readAsarFile(asarPath, innerPath) {
  const buffer = readFileSync(asarPath)
  const headerSize = buffer.readUInt32LE(4)
  const jsonLength = buffer.readUInt32LE(12)
  const header = JSON.parse(buffer.slice(16, 16 + jsonLength).toString("utf8"))
  let node = header
  for (const part of innerPath.split("/")) {
    node = node.files?.[part]
    if (!node) throw new Error(`asar: ${innerPath} not found in ${asarPath}`)
  }
  if (node.files) throw new Error(`asar: ${innerPath} is a directory`)
  const offset = 8 + headerSize + Number(node.offset)
  return buffer.slice(offset, offset + node.size)
}

function extractUpstreamFromAppAsar(asarPath) {
  const outDir = mkdtempSync(join(tmpdir(), "dsh-worktree-panel-upstream-"))
  for (const relative of ["lib/client.js", "package.json"]) {
    const content = readAsarFile(asarPath, ["dsh", "node_modules", "@deepseek-ai", "dsh-client-ui-workspace", ...relative.split("/")].join("/"))
    const output = join(outDir, relative)
    mkdirSync(dirname(output), { recursive: true })
    writeFileSync(output, content)
  }
  return join(outDir, "lib", "client.js")
}

const extracted = []
for (const app of ["DeepSeek Harness.app", "DSH Desktop.app"]) {
  try {
    extracted.push(extractUpstreamFromAppAsar(join("/Applications", app, "Contents", "Resources", "app.asar")))
    break
  } catch {
    // Try the next installed layout.
  }
}
const candidates = [
  ...(explicitBundle ? [explicitBundle] : []),
  ...extracted,
  join(homedir(), ".dsh", "profiles", "web", "node_modules", "@deepseek-ai", "dsh-client-ui-workspace", "lib", "client.js"),
  ...globSync(join(homedir(), ".npm", "_npx", "*", "node_modules", "@deepseek-ai", "dsh-client-ui-workspace", "lib", "client.js")),
]
const sourcePath = candidates.find((path) => {
  try {
    readFileSync(path, "utf8")
    return true
  } catch {
    return false
  }
})
if (!sourcePath) throw new Error("cannot locate @deepseek-ai/dsh-client-ui-workspace/lib/client.js")

const upstreamPackage = JSON.parse(readFileSync(join(dirname(dirname(sourcePath)), "package.json"), "utf8"))
const upstreamVersion = String(upstreamPackage.version ?? "")
if (!/^0\.4\./.test(upstreamVersion)) {
  throw new Error(`unsupported @deepseek-ai/dsh-client-ui-workspace version: ${upstreamVersion || "unknown"}; expected 0.4.x`)
}

let source = readFileSync(sourcePath, "utf8")
const replaceUnique = (target, label, needle, replacement) => {
  const first = target.indexOf(needle)
  if (first === -1) throw new Error(`patch anchor not found: ${label}`)
  if (target.indexOf(needle, first + 1) !== -1) throw new Error(`patch anchor not unique: ${label}`)
  return target.slice(0, first) + replacement + target.slice(first + needle.length)
}
source = replaceUnique(source, "module id", "id:`@deepseek-ai/dsh-client-ui-workspace`", "id:`dsh-worktree-panel`")

const treeStart = source.indexOf("function SessionTree(")
const treeEnd = source.indexOf("function FlatList(", treeStart)
if (treeStart === -1 || treeEnd === -1) throw new Error("SessionTree bounds not found")
let tree = source.slice(treeStart, treeEnd)

tree = replaceUnique(tree, "topology hook", "useNativeDragAcceptance(nativeDragActive);", `useNativeDragAcceptance(nativeDragActive);
const wtp=__wtpUseTopology(workspaces,list);
const[wtpExpanded,setWtpExpanded]=(0,react.useState)({});`)

tree = replaceUnique(tree, "repository maps", "const rootGroups=childrenByParent.get(void 0)??[];", `const rootGroups=childrenByParent.get(void 0)??[];
const wtpRepoByWorkspace=new Map;
const wtpHidden=new Set;
for(const repo of wtp.tree.repos){
  if(repo.workspaceId!=null)wtpRepoByWorkspace.set(repo.workspaceId,repo);
  for(const worktree of repo.worktrees)if(worktree.workspaceId!=null)wtpHidden.add(worktree.workspaceId);
}
const wtpRootGroups=rootGroups.filter(group=>group.workspaceId===void 0||!wtpHidden.has(group.workspaceId));`)
tree = replaceUnique(tree, "root drop marker", "const workspaceDropAtListStart=rootGroups[0]", "const workspaceDropAtListStart=wtpRootGroups[0]")
tree = replaceUnique(tree, "root drop target", "workspaceDrag?.over?.id===rootGroups[0].workspaceId", "workspaceDrag?.over?.id===wtpRootGroups[0].workspaceId")
tree = replaceUnique(tree, "root rows", "const groupRows=rootGroups.map(group=>renderGroup(group,0));", "const groupRows=wtpRootGroups.map(group=>renderGroup(group,0));")
tree = replaceUnique(tree, "group repository", "const children=childrenByParent.get(group.key)??[];", `const children=childrenByParent.get(group.key)??[];
const wtpChildren=children.filter(child=>child.workspaceId===void 0||!wtpHidden.has(child.workspaceId));
const wtpRepo=workspaceId===void 0?void 0:wtpRepoByWorkspace.get(workspaceId);`)
tree = replaceUnique(tree, "child rows", "const childRows=group.expanded?children.map(child=>renderGroup(child,depth+1)):[];", "const childRows=group.expanded?wtpChildren.map(child=>renderGroup(child,depth+1)):[];")
tree = replaceUnique(tree, "session row keys", "for(const node of sessions)rowKeys.push(`session:${node.id}`);", "for(const node of(wtpRepo===void 0?sessions:[]))rowKeys.push(`session:${node.id}`);")

// Reuse the official SessionNodeItem and drag wiring for nested rows. Extract
// the exact upstream arrow once, then call it from both ordinary and worktree
// groups instead of maintaining a second session-row implementation.
const sessionMapStart = tree.indexOf("sessions.map(node=>{const sameGroupDrag=")
const sessionMapEndMarker = "node.id)})"
const sessionMapEnd = tree.indexOf(sessionMapEndMarker, sessionMapStart)
if (sessionMapStart === -1 || sessionMapEnd === -1) throw new Error("patch anchor not found: official session row")
const sessionMapFinish = sessionMapEnd + sessionMapEndMarker.length
const sessionMap = tree.slice(sessionMapStart, sessionMapFinish)
const sessionArrow = sessionMap.slice("sessions.map(".length, -1)
tree = tree.slice(0, sessionMapStart) + "(wtpRepo===void 0?sessions:[]).map(wtpRenderSession)" + tree.slice(sessionMapFinish)
tree = replaceUnique(tree, "session renderer declaration", "return(0,react_jsx_runtime.jsxs)(`div`,{style:",
  "const wtpRenderSession=" + sessionArrow + ";\nreturn(0,react_jsx_runtime.jsxs)(`div`,{style:")

tree = replaceUnique(tree, "worktree rows", "(wtpRepo===void 0?sessions:[]).map(wtpRenderSession),collapsed.hiddenCount>0", `(wtpRepo===void 0?sessions:[]).map(wtpRenderSession),
wtpRepo!==void 0&&group.expanded&&__wtpRenderRepoRows({repo:wtpRepo,sessions:visible.rows,groups,list,current,expanded:wtpExpanded,setExpanded:setWtpExpanded,renderSession:wtpRenderSession,rowKeys}),
collapsed.hiddenCount>0`)
tree = replaceUnique(tree, "topology error", "children:[workspaceDropAtListStart&&", `children:[wtp.error!==null&&wtpH("div",{className:"dsh-wtp-error",role:"status"},wtpTranslate("unavailable")),workspaceDropAtListStart&&`)

const en = JSON.parse(readFileSync(join(here, "..", "locale", "en.json"), "utf8"))
const zh = JSON.parse(readFileSync(join(here, "..", "locale", "zh.json"), "utf8"))
const augmentation = `const wtpLocaleDicts=${JSON.stringify({ en, zh })};\n${readFileSync(join(here, "augmentation.js"), "utf8")}\n`
source = source.slice(0, treeStart) + augmentation + tree + source.slice(treeEnd)

const applyAnchor = "function apply(ctx,config){const sessions="
source = replaceUnique(source, "apply registration", applyAnchor, `function apply(ctx,config){
wtpTranslate=ctx.locale.bind(WTP_NAMESPACE);
ctx.effect(()=>ctx.locale.register(WTP_NAMESPACE,wtpLocaleDicts),"dsh-worktree-panel: dictionaries");
ctx.effect(wtpInstallStyles,"dsh-worktree-panel: styles");
ctx.slots.inject("sidebar.session.row.trailing",()=>ctx.slots.register({name:"sidebar.session.row.trailing",id:"dsh-worktree-panel.row",order:12,locale:WTP_NAMESPACE},WorktreeRowMarker));
const sessions=`)

source = `// Generated from @deepseek-ai/dsh-client-ui-workspace@${upstreamVersion}; display-only worktree augmentation.\n`
  + source.replace(/\/\/# sourceMappingURL=client\.js\.map\s*$/, "")

// Static require() calls need module-table entries; service injection alone
// does not preload them.
const packagePath = join(here, "..", "package.json")
const packageSource = readFileSync(packagePath, "utf8")
const packageJson = JSON.parse(packageSource)
packageJson.dsh.client.external = [...new Set(
  [...source.matchAll(/\brequire\(\s*(["'])([^"']+)\1\s*\)/g)].map((match) => match[2]),
)].sort()
const updatedPackage = JSON.stringify(packageJson, null, 2) + "\n"
writeFileSync(OUT, source)
if (updatedPackage !== packageSource) writeFileSync(packagePath, updatedPackage)
console.log(`built ${OUT} from @deepseek-ai/dsh-client-ui-workspace@${upstreamVersion}`)
