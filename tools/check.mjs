#!/usr/bin/env node
// The single gate every plugin passes before it can be released, run the
// same way locally, in CI, and by the release flow:
//
//   node tools/check.mjs [<plugin>...] [--static] [--changed-since <ref>] [--list]
//
// Per plugin: static conformance rules → every export target is tracked by
// git (DSH installs from the git commit, so gitignored build output would be
// missing) → `npm ci` when there is a lockfile → `npm run build` when there is
// a build script, then `git diff --exit-code` on the plugin (the committed
// build must be reproducible) → `npm test` → `npm pack --dry-run` file-list
// rules. `--static` stops after the conformance rules. With no plugin
// arguments every plugin is checked; `--changed-since` narrows to plugins
// with changes since a ref, and `--list` only prints the selection as JSON
// (CI uses it to build its job matrix).
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkPacked, checkPlugin, exportTargets } from "./lib/conformance.mjs";
import { gitMaybe } from "./lib/git.mjs";
import { PLUGINS_DIR, ROOT, findPlugin, listPlugins } from "./lib/repo.mjs";

/** Plugins touched since `ref`; a change outside plugins/ (tools, workflows) selects all. */
export function changedPlugins(paths, plugins) {
	const hits = new Set();
	for (const path of paths) {
		if (!path.startsWith(`${PLUGINS_DIR}/`)) {
			if (/^(tools\/|\.github\/workflows\/)/.test(path)) return plugins;
			continue;
		}
		const dir = path.split("/")[1];
		const plugin = plugins.find((p) => p.dir === dir);
		if (plugin) hits.add(plugin);
	}
	return plugins.filter((p) => hits.has(p));
}

function parseArgs(argv) {
	const opts = { plugins: [], static: false, since: null, list: false };
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--static") opts.static = true;
		else if (arg === "--list") opts.list = true;
		else if (arg === "--changed-since") opts.since = argv[++i];
		else if (arg.startsWith("--")) throw new Error(`unknown flag ${arg}`);
		else opts.plugins.push(arg);
	}
	return opts;
}

function npm(plugin, args) {
	const result = spawnSync("npm", args, { cwd: plugin.abs, stdio: "inherit", env: process.env });
	if (result.status !== 0) throw new Error(`npm ${args.join(" ")} failed (exit ${result.status})`);
}

function untrackedExports(plugin) {
	const missing = [];
	for (const target of new Set(exportTargets(plugin.pkg).values())) {
		if (target.includes("*")) continue;
		const rel = `${plugin.path}/${target}`;
		if (gitMaybe(ROOT, ["ls-files", "--error-unmatch", rel]) === null) missing.push(target);
	}
	return missing;
}

function report(plugin, findings) {
	for (const x of findings) {
		const line = `${plugin.dir}: [${x.id}] ${x.message}`;
		if (x.level === "error") console.error(`::error::${line}`);
		else console.warn(`::warning::${line}`);
	}
	return findings.filter((x) => x.level === "error").length;
}

/** Full check of one plugin; returns the number of errors (throws on a failed step). */
export function checkOne(plugin, { staticOnly = false } = {}) {
	console.log(`\n=== ${plugin.dir} (${plugin.pkg.name}@${plugin.pkg.version})`);
	let errors = report(plugin, checkPlugin(plugin));
	const untracked = untrackedExports(plugin);
	errors += report(plugin, untracked.map((t) => ({
		level: "error", id: "untracked", message: `${t} is exported but not committed; git installs would not contain it`,
	})));
	if (staticOnly) return errors;
	if (errors) {
		console.error(`${plugin.dir}: ${errors} conformance error(s); skipping build/test/pack`);
		return errors;
	}

	if (existsSync(join(plugin.abs, "package-lock.json"))) npm(plugin, ["ci", "--no-audit", "--no-fund"]);
	if (plugin.pkg.scripts?.build) {
		npm(plugin, ["run", "build"]);
		// Compare against the index, not HEAD: staged-but-uncommitted work is
		// what a pre-commit run checks, and CI's checkout has nothing staged.
		const dirty = [
			execFileSync("git", ["diff", "--name-only", "--", plugin.path], { cwd: ROOT, encoding: "utf8" }),
			execFileSync("git", ["ls-files", "--others", "--exclude-standard", "--", plugin.path], { cwd: ROOT, encoding: "utf8" }),
		].join("").trim();
		if (dirty) {
			console.error(dirty);
			throw new Error(`${plugin.dir}: \`npm run build\` changed tracked files — commit the rebuilt output (or make the build deterministic)`);
		}
	}
	npm(plugin, ["test"]);

	const pack = execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { cwd: plugin.abs, encoding: "utf8" });
	const [info] = JSON.parse(pack);
	errors += report(plugin, checkPacked(plugin, info.files.map((f) => f.path)));
	console.log(`${plugin.dir}: packed ${info.entryCount} files, ${info.size} bytes`);
	return errors;
}

function main() {
	const opts = parseArgs(process.argv.slice(2));
	let plugins = opts.plugins.length ? opts.plugins.map((ref) => findPlugin(ref)) : listPlugins();
	if (opts.since) {
		const diff = execFileSync("git", ["diff", "--name-only", `${opts.since}...HEAD`], { cwd: ROOT, encoding: "utf8" });
		plugins = changedPlugins(diff.split("\n").filter(Boolean), plugins);
	}
	if (opts.list) {
		console.log(JSON.stringify(plugins.map((p) => p.dir)));
		return;
	}
	let failed = 0;
	for (const plugin of plugins) {
		try {
			if (checkOne(plugin, { staticOnly: opts.static })) failed++;
		} catch (error) {
			console.error(`::error::${plugin.dir}: ${error.message}`);
			failed++;
		}
	}
	console.log(`\ncheck: ${plugins.length - failed}/${plugins.length} plugin(s) pass`);
	if (failed) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
