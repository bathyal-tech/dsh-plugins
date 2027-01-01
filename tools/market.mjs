#!/usr/bin/env node
// Regenerate the repo-root market index from the release tags.
//
//   node tools/market.mjs           # write index.json
//   node tools/market.mjs --check   # fail if index.json is stale (CI)
//   node tools/market.mjs --print   # print to stdout, write nothing
//
// The index is a pure function of `<name>@X.Y.Z` tags (see lib/market.mjs),
// validated with DSH's own format-1 validator before it is written. Users add
// it in Plugins → Discover → Add index source as the repository URL
// (https://github.com/bathyal-tech/dsh-plugins); DSH reads index.json from the
// default branch.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildIndex, serializeIndex } from "./lib/market.mjs";
import { INDEX_PATH, ROOT } from "./lib/repo.mjs";

export function regenerate({ check = false, print = false } = {}) {
	const text = serializeIndex(buildIndex(ROOT));
	const path = join(ROOT, INDEX_PATH);
	if (print) {
		process.stdout.write(text);
		return true;
	}
	let current = null;
	try {
		current = readFileSync(path, "utf8");
	} catch {
		// first generation
	}
	if (check) {
		if (current !== text) {
			console.error(`::error::${INDEX_PATH} is stale — run \`node tools/market.mjs\` and commit it`);
			return false;
		}
		console.log(`market: ${INDEX_PATH} matches the release tags`);
		return true;
	}
	if (current === text) console.log(`market: ${INDEX_PATH} already current`);
	else {
		writeFileSync(path, text);
		console.log(`market: wrote ${INDEX_PATH}`);
	}
	return true;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const args = process.argv.slice(2);
	try {
		if (!regenerate({ check: args.includes("--check"), print: args.includes("--print") })) process.exitCode = 1;
	} catch (error) {
		console.error(`market: FAILED — ${error.message}`);
		process.exitCode = 1;
	}
}
