#!/usr/bin/env node
// Cut a release of one plugin. A release IS an annotated git tag
// `<package-name>@X.Y.Z` on a commit whose package.json declares X.Y.Z:
//
//   node tools/release.mjs <plugin> [patch|minor|major|X.Y.Z] -m "<notes>" [--dry-run] [--skip-check]
//
// Steps: require a clean tree → full `tools/check.mjs` gate on the plugin →
// bump `version` (package.json + package-lock.json) and commit
// "<name>: release X.Y.Z" (omit the bump to tag the version already in
// package.json) → annotated tag with the notes as its message (they become
// the GitHub release notes) → regenerate index.json and commit
// "market index: <name>@X.Y.Z". The index pins the tag's commit, which is why
// it is a second commit. Nothing is pushed: `git push --follow-tags` is the
// publish, and the tag push triggers .github/workflows/release.yml.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkOne } from "./check.mjs";
import { releaseHold } from "./lib/conformance.mjs";
import { git, gitMaybe } from "./lib/git.mjs";
import { listReleaseTags } from "./lib/market.mjs";
import { INDEX_PATH, ROOT, compareVersions, findPlugin, formatTag, nextVersion } from "./lib/repo.mjs";
import { regenerate } from "./market.mjs";

const USAGE = 'usage: node tools/release.mjs <plugin> [patch|minor|major|X.Y.Z] -m "<notes>" [--dry-run] [--skip-check]';

/**
 * Decide what a release does, from pure inputs.
 * @returns { version, tag, bump: boolean }
 */
export function planRelease({ name, current, bump, existingTags }) {
	const version = bump ? nextVersion(current, bump) : current;
	const tag = formatTag(name, version);
	const released = existingTags.filter((t) => t.name === name).map((t) => t.version);
	if (released.includes(version)) throw new Error(`${tag} already exists — bump the version`);
	const newest = released.sort(compareVersions).at(-1);
	if (newest && compareVersions(version, newest) <= 0) {
		throw new Error(`${version} is not newer than the latest release ${formatTag(name, newest)}`);
	}
	if (bump && compareVersions(version, current) < 0) throw new Error(`${version} would move ${name} backwards from ${current}`);
	return { version, tag, bump: version !== current };
}

function parseArgs(argv) {
	const opts = { plugin: null, bump: null, message: null, dryRun: false, skipCheck: false };
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--dry-run") opts.dryRun = true;
		else if (arg === "--skip-check") opts.skipCheck = true;
		else if (arg === "-m" || arg === "--message") opts.message = argv[++i];
		else if (arg.startsWith("-")) throw new Error(`unknown flag ${arg}\n${USAGE}`);
		else if (!opts.plugin) opts.plugin = arg;
		else if (!opts.bump) opts.bump = arg;
		else throw new Error(`unexpected argument ${arg}\n${USAGE}`);
	}
	if (!opts.plugin) throw new Error(USAGE);
	if (!opts.message?.trim()) throw new Error(`release notes are required (-m); they become the GitHub release notes\n${USAGE}`);
	return opts;
}

function setVersion(file, version, lock) {
	if (!existsSync(file)) return false;
	const data = JSON.parse(readFileSync(file, "utf8"));
	data.version = version;
	if (lock && data.packages?.[""]) data.packages[""].version = version;
	writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
	return true;
}

function main() {
	const opts = parseArgs(process.argv.slice(2));
	const plugin = findPlugin(opts.plugin);
	const { name, version: current } = plugin.pkg;
	const hold = releaseHold(plugin.pkg);
	if (hold) throw new Error(`${name} is on release hold: ${hold}`);

	const dirty = git(ROOT, ["status", "--porcelain"]);
	if (dirty) throw new Error(`working tree is not clean — commit or stash first:\n${dirty}`);
	const branch = git(ROOT, ["rev-parse", "--abbrev-ref", "HEAD"]);
	if (branch !== "main") console.warn(`release: warning — releasing from "${branch}", not main`);

	const plan = planRelease({ name, current, bump: opts.bump, existingTags: listReleaseTags(ROOT) });
	console.log(`release: ${name} ${current} → ${plan.version} as ${plan.tag}`);

	if (!opts.skipCheck && checkOne(plugin)) throw new Error("check failed — fix the errors above first");
	if (opts.dryRun) {
		console.log(`release: dry run — would ${plan.bump ? "commit the bump, " : ""}tag ${plan.tag}, and commit ${INDEX_PATH}`);
		return;
	}

	if (plan.bump) {
		const files = [join(plugin.path, "package.json")];
		setVersion(join(plugin.abs, "package.json"), plan.version, false);
		if (setVersion(join(plugin.abs, "package-lock.json"), plan.version, true)) files.push(join(plugin.path, "package-lock.json"));
		git(ROOT, ["add", "--", ...files]);
		git(ROOT, ["commit", "-m", `${name}: release ${plan.version}`, "--", ...files]);
	}
	git(ROOT, ["tag", "-a", plan.tag, "-m", opts.message.trim()]);
	console.log(`release: tagged ${plan.tag} at ${git(ROOT, ["rev-parse", "--short", "HEAD"])}`);

	regenerate();
	if (git(ROOT, ["status", "--porcelain", "--", INDEX_PATH])) {
		git(ROOT, ["add", "--", INDEX_PATH]);
		git(ROOT, ["commit", "-m", `market index: ${plan.tag}`, "--", INDEX_PATH]);
	}
	console.log("release: done — publish with `git push --follow-tags origin main`");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	try {
		main();
	} catch (error) {
		console.error(`release: FAILED — ${error.message}`);
		process.exitCode = 1;
	}
}
