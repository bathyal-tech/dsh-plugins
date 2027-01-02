#!/usr/bin/env node
// Switch one plugin of your personal DSH profile between the GitHub
// distribution and a development version, without editing the profile by hand.
//
//   node tools/dev.mjs [status] [--profile desktop] [--json]
//   node tools/dev.mjs use <plugin> [main|<branch>|<tag>|<commit>] [--dry-run]
//   node tools/dev.mjs use <plugin> local [<checkout-or-plugin-path>] [--dry-run]
//   node tools/dev.mjs release <plugin> [--dry-run]
//   node tools/dev.mjs release --all [--dry-run]
//
// The default is the GitHub distribution: the commit index.json pins for the
// plugin's latest release. `use <plugin> <ref>` resolves the ref on origin and
// installs the same git spec pinned to that commit, so re-running it after the
// branch moves picks up the new head. An unpushed local branch that has a
// worktree links that worktree instead. `use <plugin> local [path]` links a
// working tree, including uncommitted changes. `release` (alias `reset`)
// restores the release pin.
//
// Installation goes through the Desktop CLI (`dsh plugin --profile <name> add`),
// which runs the bundled pnpm under the profile's own write lock. Branch labels
// live in <profile>/.dsh-plugins-dev.json; the profile's dependency specs stay
// the source of truth. Restart DSH after switching: a package replaced outside
// Plugin Manager loads on the next start.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { git, gitMaybe } from "./lib/git.mjs";
import {
	DEV_STATE_FILE, classifySpec, gitSpec, parseLocalSpec, parseWorktreeList,
	releaseTarget, resolveLocalPluginPath, specKey,
} from "./lib/dev.mjs";
import { INDEX_PATH, ROOT, findPlugin, listPlugins, readJson } from "./lib/repo.mjs";

const USAGE = `usage:
  node tools/dev.mjs [status] [--profile <name>] [--json]
  node tools/dev.mjs use <plugin> [main|<branch>|<tag>|<commit>] [--dry-run]
  node tools/dev.mjs use <plugin> local [<checkout-or-plugin-path>] [--dry-run]
  node tools/dev.mjs release <plugin> [--dry-run]
  node tools/dev.mjs release --all [--dry-run]

Default: the GitHub distribution at the commit index.json pins for the latest
release. "use" switches one plugin to a ref on origin (pinned to its current
commit) or to a local checkout; "release" (alias "reset") switches back.
Restart DSH after switching.`;

function parseArgs(argv) {
	const opts = {
		command: null, plugin: null, ref: null, localPath: null,
		profile: process.env.DSH_PROFILE || "desktop",
		dryRun: false, json: false, all: false, help: false,
	};
	const positional = [];
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--profile") opts.profile = argv[++i];
		else if (arg === "--dry-run") opts.dryRun = true;
		else if (arg === "--json") opts.json = true;
		else if (arg === "--all") opts.all = true;
		else if (arg === "-h" || arg === "--help") opts.help = true;
		else if (arg.startsWith("-")) throw new Error(`unknown flag ${arg}\n${USAGE}`);
		else positional.push(arg);
	}
	[opts.command, opts.plugin, opts.ref, opts.localPath] = positional;
	return opts;
}

function profileDirFor(profile) {
	if (process.env.DSH_PROFILE === profile && process.env.DSH_PROFILE_DIR) return process.env.DSH_PROFILE_DIR;
	return join(process.env.DSH_HOME || join(homedir(), ".dsh"), "profiles", profile);
}

function loadState(dir) {
	const file = join(dir, DEV_STATE_FILE);
	if (!existsSync(file)) return { version: 1, overrides: {} };
	return { version: 1, overrides: {}, ...readJson(file) };
}

function saveState(dir, name, record, dryRun) {
	if (dryRun) return;
	const state = loadState(dir);
	if (record) state.overrides[name] = record;
	else delete state.overrides[name];
	writeFileSync(join(dir, DEV_STATE_FILE), `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
}

function installedVersion(dir, name) {
	const file = join(dir, "node_modules", name, "package.json");
	return existsSync(file) ? readJson(file).version : null;
}

function inspectLocal(path) {
	if (!existsSync(path)) return { exists: false };
	const toplevel = gitMaybe(path, ["rev-parse", "--show-toplevel"])?.trim();
	if (!toplevel) return { exists: true };
	const branch = gitMaybe(toplevel, ["branch", "--show-current"])?.trim() || null;
	const head = gitMaybe(toplevel, ["rev-parse", "--short", "HEAD"])?.trim() || null;
	const dirty = Boolean(gitMaybe(toplevel, ["status", "--porcelain", "--", relative(toplevel, path) || "."]));
	return { exists: true, toplevel, branch, head, dirty, primary: resolve(toplevel) === resolve(ROOT) };
}

function statusRows(dir) {
	const index = readJson(join(ROOT, INDEX_PATH));
	const state = loadState(dir);
	const profile = readJson(join(dir, "package.json"));
	const bundles = profile.dsh?.profile?.bundles ?? [];
	return listPlugins(ROOT).map((plugin) => {
		const name = plugin.pkg.name;
		const spec = profile.dependencies?.[name];
		const local = spec ? parseLocalSpec(spec, dir) : null;
		const release = releaseTarget(index, name);
		return {
			dir: plugin.dir,
			name,
			enabled: bundles.includes(name),
			installed: installedVersion(dir, name),
			hold: plugin.pkg.dshPlugins?.hold ?? null,
			release: release ? { version: release.version, commit: release.commit } : null,
			...classifySpec(spec, {
				profileDir: dir, index, name, state,
				localInfo: local ? inspectLocal(local.path) : undefined,
			}),
		};
	});
}

function sourceLabel(row) {
	switch (row.mode) {
		case "absent": return "not installed";
		case "release": return `release ${row.version} @${row.commit.slice(0, 7)}${row.latest ? "" : " (older)"}`;
		case "override": return `${row.ref} @${row.commit.slice(0, 7)}`;
		case "git": return `git ${row.ref}`;
		case "local": {
			if (row.exists === false) return `local (missing) ${row.path}`;
			const branch = row.branch ?? "detached";
			return `local ${branch}${row.head ? ` @${row.head}` : ""}${row.dirty ? " *" : ""}`;
		}
		default: return row.spec;
	}
}

function printStatus(rows, json) {
	if (json) {
		console.log(JSON.stringify(rows, null, 2));
		return;
	}
	const table = rows.map((row) => ({
		plugin: row.dir,
		source: sourceLabel(row),
		installed: row.installed ?? "—",
		release: row.release?.version ?? "—",
		enabled: row.enabled ? "yes" : "no",
	}));
	const columns = ["plugin", "source", "installed", "release", "enabled"];
	const widths = Object.fromEntries(columns.map((c) => [c, Math.max(c.length, ...table.map((r) => r[c].length))]));
	const line = (r) => columns.map((c) => r[c].padEnd(widths[c])).join("  ");
	console.log(line(Object.fromEntries(columns.map((c) => [c, c]))));
	console.log(columns.map((c) => "-".repeat(widths[c])).join("  "));
	for (const row of table) console.log(line(row));
	for (const row of rows) {
		if (row.mode === "local" && row.exists !== false) console.log(`  ${row.dir}: ${row.path}${row.primary ? " (this checkout)" : ""}`);
		if (row.hold) console.log(`  ${row.dir}: release hold — ${row.hold}`);
	}
}

function desktopCli() {
	const electron = process.env.DSH_NODE_EXECUTABLE
		|| "/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness";
	const installDir = process.env.DSH_INSTALL_DIR
		|| "/Applications/DeepSeek Harness.app/Contents/Resources/app.asar/dsh/node_modules/@deepseek-ai/dsh";
	return { electron, cli: join(dirname(installDir), "dsh-desktop-host/lib/cli.js") };
}

function runDesktopPlugin(profile, args) {
	const { electron, cli } = desktopCli();
	const result = spawnSync(electron, [cli, "plugin", "--profile", profile, ...args], {
		stdio: "inherit",
		env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
	});
	if (result.error) throw new Error(`cannot run the DSH Desktop CLI (${electron}): ${result.error.message}`);
	return result;
}

/** Install `spec` for one plugin through the Desktop CLI and verify the manifest. */
function applySpec({ profile, dir, plugin, spec, dryRun }) {
	const name = plugin.pkg.name;
	const current = readJson(join(dir, "package.json")).dependencies?.[name];
	if (current && specKey(current, dir) === specKey(spec, dir)) {
		console.log(`dev: ${plugin.dir} is already ${spec}`);
		return;
	}
	console.log(`dev: ${plugin.dir} → ${spec}`);
	if (dryRun) {
		console.log(`dev: dry run — would run dsh plugin --profile ${profile} add "${spec}"`);
		return;
	}
	const result = runDesktopPlugin(profile, ["add", spec]);
	if (result.status !== 0) throw new Error(`dsh plugin add failed for ${name} (exit ${result.status})`);
	const after = readJson(join(dir, "package.json")).dependencies?.[name];
	if (!after || specKey(after, dir) !== specKey(spec, dir)) {
		throw new Error(`profile did not record the expected spec for ${name}: ${after ?? "missing"}`);
	}
}

function restartNote() {
	console.log("dev: restart DSH to load the new source");
}

function useLocal({ plugin, path, ...opts }) {
	const resolved = resolveLocalPluginPath(path, plugin, ROOT);
	const pkg = readJson(join(resolved, "package.json"));
	if (pkg.name !== plugin.pkg.name) throw new Error(`${resolved} is ${pkg.name}, not ${plugin.pkg.name}`);
	applySpec({ ...opts, plugin, spec: `link:${resolved}` });
	saveState(opts.dir, plugin.pkg.name, null, opts.dryRun);
	console.log(`dev: ${plugin.dir} linked to ${resolved}`);
	restartNote();
}

function revParse(ref) {
	return gitMaybe(ROOT, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`])?.trim() || null;
}

function onOrigin(commit) {
	const branches = gitMaybe(ROOT, ["branch", "-r", "--contains", commit, "--format=%(refname:short)"]) ?? "";
	return branches.split("\n").some((b) => b.trim().startsWith("origin/"));
}

function worktreeForBranch(ref) {
	return parseWorktreeList(git(ROOT, ["worktree", "list", "--porcelain"])).find((w) => w.branch === ref)?.path ?? null;
}

/** Resolve a use-ref to a git pin, or to a local worktree for an unpushed branch. */
function resolveRef(ref, plugin) {
	const fetched = spawnSync("git", ["fetch", "--quiet", "origin"], { cwd: ROOT, stdio: "ignore" });
	if (fetched.status !== 0) console.warn("dev: warning — git fetch origin failed; using the last fetched refs");
	const remote = revParse(`refs/remotes/origin/${ref}`);
	if (remote) return { kind: "git", ref, commit: remote };
	const tag = revParse(`refs/tags/${ref}`);
	if (tag) return { kind: "git", ref, commit: tag };
	if (/^[0-9a-f]{4,40}$/i.test(ref)) {
		const commit = revParse(ref);
		if (commit) {
			if (!onOrigin(commit)) throw new Error(`commit ${ref} is not on origin — push it, or use "local <path>"`);
			return { kind: "git", ref: commit.slice(0, 7), commit };
		}
	}
	const local = revParse(`refs/heads/${ref}`);
	if (local) {
		if (onOrigin(local)) return { kind: "git", ref, commit: local };
		const worktree = worktreeForBranch(ref);
		if (worktree) return { kind: "local", ref, path: worktree, commit: local };
		throw new Error(`branch "${ref}" is not on origin — push it, or check it out in a worktree and use "local <path>"`);
	}
	throw new Error(`unknown ref "${ref}" (branch, tag or commit); use "local [path]" for a working tree`);
}

function usePlugin(opts) {
	const plugin = findPlugin(opts.plugin);
	const dir = profileDirFor(opts.profile);
	const common = { profile: opts.profile, dir, dryRun: opts.dryRun };
	if (opts.ref === "local") return useLocal({ ...common, plugin, path: opts.localPath });
	if (opts.ref === "release") return releaseOne({ ...common, plugin });
	const ref = opts.ref || "main";
	const resolved = resolveRef(ref, plugin);
	if (resolved.kind === "local") {
		console.log(`dev: branch "${ref}" is not on origin; linking its worktree ${resolved.path}`);
		return useLocal({ ...common, plugin, path: resolved.path });
	}
	applySpec({ ...common, plugin, spec: gitSpec(resolved.commit, plugin.path) });
	saveState(dir, plugin.pkg.name, {
		kind: "git", ref: resolved.ref, commit: resolved.commit, at: new Date().toISOString(),
	}, opts.dryRun);
	console.log(`dev: ${plugin.dir} → ${resolved.ref} @${resolved.commit.slice(0, 7)} (pinned)`);
	restartNote();
}

function releaseOne({ plugin, ...opts }) {
	const index = readJson(join(ROOT, INDEX_PATH));
	const target = releaseTarget(index, plugin.pkg.name);
	if (!target) {
		const hold = plugin.pkg.dshPlugins?.hold;
		throw new Error(`${plugin.pkg.name} has no release in ${INDEX_PATH}${hold ? ` (release hold: ${hold})` : ""}`);
	}
	applySpec({ ...opts, plugin, spec: target.spec });
	saveState(opts.dir, plugin.pkg.name, null, opts.dryRun);
	console.log(`dev: ${plugin.dir} → release ${target.version} @${target.commit.slice(0, 7)}`);
	restartNote();
}

function releaseAll(opts) {
	const dir = profileDirFor(opts.profile);
	const index = readJson(join(ROOT, INDEX_PATH));
	const failures = [];
	for (const plugin of listPlugins(ROOT)) {
		if (!releaseTarget(index, plugin.pkg.name)) {
			console.log(`dev: ${plugin.dir}: skipped (no release in ${INDEX_PATH})`);
			continue;
		}
		try {
			releaseOne({ profile: opts.profile, dir, dryRun: opts.dryRun, plugin });
		} catch (error) {
			failures.push(plugin.dir);
			console.error(`dev: ${plugin.dir}: ${error.message}`);
		}
	}
	if (failures.length) throw new Error(`failed: ${failures.join(", ")}`);
}

function main() {
	const opts = parseArgs(process.argv.slice(2));
	if (opts.help) {
		console.log(USAGE);
		return;
	}
	const command = opts.command ?? "status";
	if (command === "status") {
		printStatus(statusRows(profileDirFor(opts.profile)), opts.json);
		return;
	}
	if (command === "use") {
		if (!opts.plugin) throw new Error(USAGE);
		usePlugin(opts);
		return;
	}
	if (command === "release" || command === "reset") {
		if (opts.all) releaseAll(opts);
		else if (opts.plugin) releaseOne({ profile: opts.profile, dir: profileDirFor(opts.profile), dryRun: opts.dryRun, plugin: findPlugin(opts.plugin) });
		else throw new Error(USAGE);
		return;
	}
	throw new Error(`unknown command "${command}"\n${USAGE}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	try {
		main();
	} catch (error) {
		console.error(`dev: error: ${error.message}`);
		process.exitCode = 1;
	}
}
