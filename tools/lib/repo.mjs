// Repository-wide facts and plugin discovery shared by every tool.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const PLUGINS_DIR = "plugins";

/** Public repository identity; every package.json `repository` points here. */
export const REPO = {
	web: "https://github.com/bathyal-tech/dsh-plugins",
	git: "https://github.com/bathyal-tech/dsh-plugins.git",
};

/** The market index lives at the repo root so pasting the repo URL into Discover finds it. */
export const INDEX_PATH = "index.json";
export const INDEX_ADDRESS = `git+${REPO.git}`;

/**
 * Lowest DSH release every plugin must load on. Raise it (and each plugin's
 * engines.dsh) when the plugins start relying on a newer runtime.
 */
export const DSH_BASELINE = "0.4.0-rc.2";

export function readJson(path) {
	return JSON.parse(readFileSync(path, "utf8"));
}

/** Every plugins/<dir> that has a package.json, sorted by directory. */
export function listPlugins(root = ROOT) {
	const base = join(root, PLUGINS_DIR);
	return readdirSync(base, { withFileTypes: true })
		.filter((entry) => entry.isDirectory() && existsSync(join(base, entry.name, "package.json")))
		.map((entry) => pluginAt(root, join(base, entry.name)))
		.sort((a, b) => a.dir.localeCompare(b.dir));
}

function pluginAt(root, abs) {
	const pkg = readJson(join(abs, "package.json"));
	return { dir: relative(join(root, PLUGINS_DIR), abs), path: relative(root, abs), abs, pkg };
}

/** Resolve a plugin from its directory name, repo-relative path, or package name. */
export function findPlugin(ref, root = ROOT) {
	const wanted = String(ref).replace(/\/+$/, "");
	const plugins = listPlugins(root);
	const hit = plugins.find((p) => p.dir === wanted || p.path === wanted || p.pkg.name === wanted
		|| resolve(process.cwd(), wanted) === p.abs);
	if (!hit) {
		throw new Error(`unknown plugin "${ref}"; known: ${plugins.map((p) => p.dir).join(", ")}`);
	}
	return hit;
}

// ---- release tags ------------------------------------------------------------

const VERSION_RE = /^(\d+)\.(\d+)\.(\d+)$/;
// <package-name>@<MAJOR.MINOR.PATCH>; the name may itself be scoped (@scope/x@1.2.3).
const TAG_RE = /^((?:@[^@/\s]+\/)?[^@/\s]+)@(\d+\.\d+\.\d+)$/;

/** The release tag for a package version — the format DSH's market generator recognizes. */
export function formatTag(name, version) {
	parseVersion(version);
	return `${name}@${version}`;
}

/** "dsh-diffs@0.3.0" → { name, version }; anything else → null. */
export function parseTag(tag) {
	const match = TAG_RE.exec(String(tag).trim());
	return match ? { name: match[1], version: match[2] } : null;
}

export function parseVersion(version) {
	const match = VERSION_RE.exec(String(version));
	if (!match) throw new Error(`unsupported version "${version}": releases use MAJOR.MINOR.PATCH`);
	return match.slice(1).map(Number);
}

/** Apply patch|minor|major to a version, or validate and return an explicit version. */
export function nextVersion(current, bump) {
	const [major, minor, patch] = parseVersion(current);
	if (bump === "patch") return `${major}.${minor}.${patch + 1}`;
	if (bump === "minor") return `${major}.${minor + 1}.0`;
	if (bump === "major") return `${major + 1}.0.0`;
	parseVersion(bump);
	return bump;
}

/** Numeric MAJOR.MINOR.PATCH comparison. */
export function compareVersions(a, b) {
	const x = parseVersion(a);
	const y = parseVersion(b);
	for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
	return 0;
}
