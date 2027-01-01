// The plugin publishing standard as executable rules. Every rule here is
// static (reads files, runs nothing) so `check.mjs --static` stays fast and
// the rules are unit-testable against fixture directories.
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, posix } from "node:path";
import semver from "semver";
import { DSH_BASELINE, PLUGINS_DIR, REPO, parseVersion } from "./repo.mjs";

export const ICON_MAX_BYTES = 256 * 1024;
/** The market index inlines icons as data: URLs, which DSH caps at 32 KiB. */
export const INLINE_ICON_MAX_BYTES = 32 * 1024;
const ICON_TYPES = new Set([".svg", ".png", ".jpg", ".jpeg", ".webp"]);

/** Packed files that indicate a leaky `files` list. */
const FORBIDDEN_PACKED = [
	{ re: /(^|\/)AGENTS\.md$/, why: "agent instructions are repo-internal" },
	{ re: /^test\//, why: "tests are not runtime files" },
	{ re: /^scripts\//, why: "dev scripts are not runtime files" },
	{ re: /^src\//, why: "ship the built bundle, not its sources" },
	{ re: /^\.dsh\//, why: "repo-internal skills" },
	{ re: /(^|\/)node_modules\//, why: "never pack dependencies" },
	{ re: /\.(log|tgz)$/, why: "build debris" },
];

/**
 * `"dshPlugins": { "hold": "<reason>" }` in package.json keeps a plugin in CI
 * (build, test, pack) while refusing to release it — for plugins that do not
 * yet run on the DSH baseline. Returns the reason, or null.
 */
export function releaseHold(pkg) {
	const hold = pkg?.dshPlugins?.hold;
	return typeof hold === "string" && hold.trim() ? hold.trim() : null;
}

function rule(findings, level, id, message) {
	findings.push({ level, id, message });
}

/** Export targets as package-relative paths ("./lib/index.js" → "lib/index.js"). */
export function exportTargets(pkg) {
	const out = new Map();
	const visit = (key, value) => {
		if (typeof value === "string") out.set(key, value.replace(/^\.\//, ""));
		else if (value && typeof value === "object") for (const v of Object.values(value)) visit(key, v);
	};
	if (pkg.exports && typeof pkg.exports === "object") {
		for (const [key, value] of Object.entries(pkg.exports)) visit(key, value);
	}
	return out;
}

/** Locale files under locale/, read lazily by the rules. */
function readLocale(dir, file) {
	try {
		return JSON.parse(readFileSync(join(dir, "locale", file), "utf8"));
	} catch {
		return null;
	}
}

/**
 * Static conformance of one plugin directory against the standard.
 * @param plugin { dir, abs, pkg } from repo.listPlugins
 * @returns findings [{ level: "error"|"warn", id, message }]
 */
export function checkPlugin(plugin, { baseline = DSH_BASELINE } = {}) {
	const { abs, pkg, dir } = plugin;
	const f = [];
	const has = (p) => existsSync(join(abs, p));
	const held = releaseHold(pkg);
	if (held) rule(f, "warn", "hold", `release hold: ${held}`);

	// identity
	if (!pkg.name || !/^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/.test(pkg.name)) {
		rule(f, "error", "name", `package name "${pkg.name}" is not a valid npm name`);
	} else if (pkg.name.startsWith("@local/")) {
		rule(f, held ? "warn" : "error", "name", `"${pkg.name}" uses the @local/ placeholder scope`);
	} else if (/^@deepseek/.test(pkg.name)) {
		rule(f, "error", "name", `"${pkg.name}" imitates an official DeepSeek scope`);
	}
	if (pkg.private === true) {
		rule(f, "error", "private", `"private": true — market generators skip private bundles`);
	}
	try {
		parseVersion(pkg.version);
	} catch (e) {
		rule(f, "error", "version", e.message);
	}
	if (typeof pkg.description !== "string" || !pkg.description.trim()) {
		rule(f, "error", "description", "missing package description");
	} else if (/https?:\/\/|<[a-z]|!\[/i.test(pkg.description)) {
		rule(f, "error", "description", "description must be plain text (no links, markup, or images)");
	}
	if (pkg.type !== "module") rule(f, "error", "type", `"type" must be "module"`);

	// provenance
	if (!pkg.license) rule(f, "error", "license", "missing license");
	if (!has("LICENSE")) rule(f, "error", "license-file", "missing LICENSE file");
	if (!has("README.md")) rule(f, "error", "readme", "missing README.md");
	const repo = pkg.repository;
	const wantDir = posix.join(PLUGINS_DIR, dir);
	if (!repo || typeof repo !== "object" || repo.type !== "git" || repo.url !== `git+${REPO.git}` || repo.directory !== wantDir) {
		rule(f, "error", "repository", `repository must be { "type": "git", "url": "git+${REPO.git}", "directory": "${wantDir}" }`);
	}
	const wantHome = `${REPO.web}/tree/main/${wantDir}#readme`;
	if (pkg.homepage !== wantHome) rule(f, "error", "homepage", `homepage must be "${wantHome}"`);
	if (!pkg.author) rule(f, "error", "author", "missing author");

	// runtime compatibility
	const dshRange = pkg.engines?.dsh;
	if (typeof dshRange !== "string" || !semver.validRange(dshRange)) {
		rule(f, "error", "engines-dsh", `engines.dsh must be a valid SemVer range (suggest "^${baseline}")`);
	} else if (!semver.satisfies(baseline, dshRange, { includePrerelease: true })) {
		// A held plugin may truthfully declare an older range while it is ported.
		rule(f, held ? "warn" : "error", "engines-dsh", `engines.dsh "${dshRange}" rejects the DSH baseline ${baseline}`);
	}
	if (!pkg.engines?.node) rule(f, "error", "engines-node", "missing engines.node");
	for (const peer of Object.keys(pkg.peerDependencies ?? {})) {
		if (/^@deepseek-ai\/dsh(-|$)/.test(peer)) {
			rule(f, "error", "dsh-peers", `peerDependencies.${peer}: engines.dsh is the compatibility contract; DSH peers make pnpm fetch host packages`);
		}
	}
	if (Object.keys(pkg.dependencies ?? {}).length && !pkg.bundleDependencies && !pkg.bundledDependencies) {
		rule(f, "warn", "dependencies", "runtime dependencies are downloaded at install; prefer bundling them into lib/");
	}
	if (Object.keys(pkg.devDependencies ?? {}).length && !has("package-lock.json")) {
		rule(f, "error", "lockfile", "devDependencies without package-lock.json; CI cannot `npm ci`");
	}

	// scripts
	if (!pkg.scripts?.test) rule(f, "error", "test-script", `missing "test" script`);
	for (const hook of ["prepare", "preinstall", "install", "postinstall"]) {
		if (pkg.scripts?.[hook]) rule(f, "error", "install-scripts", `"${hook}" runs on the user's machine at install; ship built files instead`);
	}

	// bundle manifest
	const patch = pkg.dsh?.bundle?.patch?.replace(/^\.\//, "");
	if (!patch) rule(f, "error", "bundle", "missing dsh.bundle.patch");
	else if (!has(patch)) rule(f, "error", "bundle", `dsh.bundle.patch points at missing ${patch}`);

	const exports = exportTargets(pkg);
	if (!pkg.exports) rule(f, "error", "exports", "missing exports map");
	if (exports.get("./package.json") !== "package.json") rule(f, "error", "exports", `export "./package.json" so DSH can read display fallbacks`);
	for (const [key, target] of exports) {
		if (!target.includes("*") && !has(target)) rule(f, "error", "exports", `export "${key}" points at missing ${target}`);
	}

	// display metadata
	const iconPath = exports.get("./icon");
	if (!iconPath) rule(f, "error", "icon", `missing "./icon" export`);
	else if (has(iconPath)) {
		const size = statSync(join(abs, iconPath)).size;
		if (!ICON_TYPES.has(extname(iconPath).toLowerCase())) rule(f, "error", "icon", `icon ${iconPath} must be SVG, PNG, JPEG, or WebP`);
		if (size > ICON_MAX_BYTES) rule(f, "error", "icon", `icon is ${size} bytes; DSH caps icons at ${ICON_MAX_BYTES}`);
		else if (size > INLINE_ICON_MAX_BYTES) rule(f, "warn", "icon", `icon is ${size} bytes; the market index omits icons over ${INLINE_ICON_MAX_BYTES}`);
	}
	if (exports.get("./locale/*.json") !== "locale/*.json") rule(f, "error", "locale", `missing "./locale/*.json" export`);
	const en = readLocale(abs, "en.json");
	if (!en) rule(f, "error", "locale", "missing or invalid locale/en.json");
	else {
		const title = en.meta?.title;
		const desc = en.meta?.description;
		if (typeof title !== "string" || !title.trim()) rule(f, "error", "locale", "locale/en.json needs meta.title");
		if (typeof desc !== "string" || !desc.trim()) rule(f, "error", "locale", "locale/en.json needs meta.description");
		for (const [k, v] of [["title", title], ["description", desc]]) {
			if (typeof v === "string" && /https?:\/\/|<[a-z]|!\[/i.test(v)) rule(f, "error", "locale", `meta.${k} must be plain text`);
		}
		const detail = en.meta?.detail;
		if (detail !== undefined && (typeof detail !== "string" || !has(detail))) {
			rule(f, "error", "locale", `meta.detail points at missing ${detail}`);
		}
	}
	return f;
}

/**
 * Rules over the `npm pack --dry-run` file list: everything DSH loads is
 * shipped, nothing repo-internal leaks.
 */
export function checkPacked(plugin, packedPaths) {
	const { pkg } = plugin;
	const f = [];
	const packed = new Set(packedPaths);
	const need = new Set(["package.json", "README.md", "LICENSE"]);
	const patch = pkg.dsh?.bundle?.patch?.replace(/^\.\//, "");
	if (patch) need.add(patch);
	for (const target of exportTargets(pkg).values()) {
		if (!target.includes("*")) need.add(target);
	}
	for (const file of need) {
		if (!packed.has(file)) rule(f, "error", "pack-missing", `${file} is not in the packed files — add it to "files"`);
	}
	if (![...packed].some((p) => p.startsWith("locale/") && p.endsWith(".json"))) {
		rule(f, "error", "pack-missing", "no locale/*.json in the packed files");
	}
	for (const p of packed) {
		const hit = FORBIDDEN_PACKED.find((x) => x.re.test(p));
		if (hit) rule(f, "error", "pack-leak", `${p} is packed (${hit.why}) — tighten "files"`);
	}
	return f;
}
