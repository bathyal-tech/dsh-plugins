#!/usr/bin/env node
// Release-workflow gate: resolve a pushed tag to its plugin and refuse
// anything that is not a well-formed release.
//
//   node tools/verify-tag.mjs <tag>
//
// The tag must be annotated (its message is the release notes), named
// `<package-name>@X.Y.Z`, and point at a commit whose plugins/*/package.json
// with that name declares X.Y.Z. Prints the plugin dir; with GITHUB_OUTPUT
// set, also writes `dir`, `name`, `version`, and `path` outputs.
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { git } from "./lib/git.mjs";
import { releaseHold } from "./lib/conformance.mjs";
import { locatePackageAt } from "./lib/market.mjs";
import { ROOT, parseTag } from "./lib/repo.mjs";

export function verifyTag(cwd, tag) {
	const parsed = parseTag(tag);
	if (!parsed) throw new Error(`${tag} is not a <package-name>@X.Y.Z release tag`);
	const type = git(cwd, ["cat-file", "-t", `refs/tags/${tag}`]);
	if (type !== "tag") throw new Error(`${tag} is a lightweight tag — recreate it with \`git tag -a\` so it carries release notes`);
	const commit = git(cwd, ["rev-parse", `${tag}^{commit}`]);
	const found = locatePackageAt(cwd, commit, parsed.name);
	if (!found) throw new Error(`${tag}: no plugins/*/package.json named ${parsed.name} at ${commit.slice(0, 12)}`);
	if (found.pkg.version !== parsed.version) {
		throw new Error(`${tag}: package.json at ${commit.slice(0, 12)} says ${found.pkg.version} — bump package.json before tagging`);
	}
	const hold = releaseHold(found.pkg);
	if (hold) throw new Error(`${tag}: ${parsed.name} is on release hold: ${hold}`);
	return { ...parsed, path: found.path, dir: found.path.split("/").at(-1), commit };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	try {
		const info = verifyTag(ROOT, process.argv[2] ?? "");
		console.log(`verify-tag: ${process.argv[2]} → ${info.path} @ ${info.commit.slice(0, 12)}`);
		if (process.env.GITHUB_OUTPUT) {
			appendFileSync(process.env.GITHUB_OUTPUT, ["dir", "name", "version", "path"].map((k) => `${k}=${info[k]}\n`).join(""));
		}
	} catch (error) {
		console.error(`::error::${error.message}`);
		process.exitCode = 1;
	}
}
