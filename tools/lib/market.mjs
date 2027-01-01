// Market index generation. The index is a pure function of the release tags:
// every `<name>@X.Y.Z` tag becomes one git-pinned version, and each plugin's
// display metadata comes from its newest tagged commit. Nothing is
// hand-edited, so CI can regenerate and diff it.
import { parseMarketIndex } from "@deepseek-ai/dsh-plugin-market-index";
import { extname, posix } from "node:path";
import { INLINE_ICON_MAX_BYTES, exportTargets, releaseHold } from "./conformance.mjs";
import { INDEX_ADDRESS, PLUGINS_DIR, REPO, compareVersions, parseTag } from "./repo.mjs";
import { git, gitBuffer, gitMaybe } from "./git.mjs";

export const INDEX_HEADER = {
	format: 1,
	title: { en: "Bathyal DSH plugins", zh: "Bathyal DSH 插件" },
	description: {
		en: "DeepSeek Harness plugins from bathyal-tech/dsh-plugins, installed from git tags pinned to their release commits.",
		zh: "来自 bathyal-tech/dsh-plugins 的 DeepSeek Harness 插件，从固定到发布提交的 git 标签安装。",
	},
};

const MIME = { ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };

/** Release tags in the repo: [{ tag, name, version, commit, timestamp, annotated }]. */
export function listReleaseTags(cwd) {
	const out = git(cwd, ["for-each-ref", "refs/tags", "--format=%(refname:short)%09%(objecttype)%09%(*objectname)%09%(objectname)%09%(creatordate:unix)"]);
	const tags = [];
	for (const line of out.split("\n").filter(Boolean)) {
		const [tag, type, peeled, object, created] = line.split("\t");
		const parsed = parseTag(tag);
		if (!parsed) continue;
		tags.push({ tag, ...parsed, commit: type === "tag" ? peeled : object, timestamp: Number(created), annotated: type === "tag" });
	}
	return tags;
}

/** Find the plugin directory that holds package `name` at `commit`. */
export function locatePackageAt(cwd, commit, name) {
	const listing = gitMaybe(cwd, ["ls-tree", "--name-only", `${commit}:${PLUGINS_DIR}`]);
	for (const dir of (listing ?? "").split("\n").filter(Boolean)) {
		const raw = gitMaybe(cwd, ["show", `${commit}:${PLUGINS_DIR}/${dir}/package.json`]);
		if (!raw) continue;
		try {
			const pkg = JSON.parse(raw);
			if (pkg.name === name) return { path: `${PLUGINS_DIR}/${dir}`, pkg };
		} catch {
			// a malformed manifest elsewhere never blocks this plugin
		}
	}
	return null;
}

function readAt(cwd, commit, path) {
	const raw = gitMaybe(cwd, ["show", `${commit}:${path}`]);
	if (raw === null) return null;
	try {
		return JSON.parse(raw);
	} catch {
		return null;
	}
}

/** LocalizedText from locale/en.json (+ zh*.json) meta field, falling back to `fallback`. */
function localized(locales, field, fallback) {
	const en = locales.en?.meta?.[field] ?? fallback;
	if (!en) return undefined;
	const text = { en };
	for (const [lang, data] of Object.entries(locales)) {
		const value = data?.meta?.[field];
		if (lang !== "en" && typeof value === "string" && value.trim()) text[lang] = value;
	}
	return Object.keys(text).length === 1 ? en : text;
}

function inlineIcon(cwd, commit, path, pkg) {
	const target = exportTargets(pkg).get("./icon");
	const mime = target && MIME[extname(target).toLowerCase()];
	if (!mime) return undefined;
	const bytes = gitBuffer(cwd, ["show", `${commit}:${posix.join(path, target)}`]);
	if (!bytes || bytes.length > INLINE_ICON_MAX_BYTES) return undefined;
	return `data:${mime};base64,${bytes.toString("base64")}`;
}

/** Display metadata for one plugin from its newest tagged commit. */
export function pluginEntry(cwd, newest) {
	const { commit, name } = newest;
	const found = locatePackageAt(cwd, commit, name);
	if (!found) throw new Error(`${newest.tag}: no ${PLUGINS_DIR}/*/package.json named ${name} at ${commit.slice(0, 12)}`);
	const { path, pkg } = found;
	const locales = {};
	const listing = gitMaybe(cwd, ["ls-tree", "--name-only", `${commit}:${path}/locale`]) ?? "";
	for (const file of listing.split("\n").filter((f) => f.endsWith(".json"))) {
		// "zh-CN.json" → "zh": index LocalizedText keys are lowercase language ids.
		const lang = file.replace(/\.json$/, "").split("-")[0].toLowerCase();
		const data = readAt(cwd, commit, `${path}/locale/${file}`);
		if (data && !locales[lang]) locales[lang] = data;
	}
	const entry = {
		name,
		title: localized(locales, "title", null),
		description: localized(locales, "description", pkg.description),
		icon: inlineIcon(cwd, commit, path, pkg),
		author: typeof pkg.author === "string" ? pkg.author : pkg.author?.name,
		homepage: pkg.homepage,
		repository: { url: REPO.web, directory: path },
		metadata: Array.isArray(pkg.keywords) && pkg.keywords.length ? { keywords: pkg.keywords } : undefined,
	};
	for (const key of Object.keys(entry)) if (entry[key] === undefined) delete entry[key];
	return entry;
}

/** One git-pinned version entry; validates the tag against its own commit. */
export function versionEntry(cwd, release) {
	const found = locatePackageAt(cwd, release.commit, release.name);
	if (!found) throw new Error(`${release.tag}: no package named ${release.name} at ${release.commit.slice(0, 12)}`);
	if (releaseHold(found.pkg)) throw new Error(`${release.tag}: ${release.name} was on release hold at that commit — delete the tag`);
	if (found.pkg.version !== release.version) {
		throw new Error(`${release.tag} points at ${release.commit.slice(0, 12)} whose package.json says ${found.pkg.version} — delete and recreate the tag`);
	}
	const entry = {
		version: release.version,
		publishTimestamp: release.timestamp,
		source: { type: "git", url: REPO.web, commit: release.commit, path: found.path },
	};
	if (found.pkg.engines?.dsh) entry.engines = { dsh: found.pkg.engines.dsh };
	return entry;
}

/** Build the whole index from the repo's tags. Plugins sort by name, versions newest first. */
export function buildIndex(cwd, tags = listReleaseTags(cwd)) {
	const byName = new Map();
	for (const t of tags) {
		if (!byName.has(t.name)) byName.set(t.name, []);
		byName.get(t.name).push(t);
	}
	const plugins = [];
	for (const name of [...byName.keys()].sort()) {
		const releases = byName.get(name).sort((a, b) => compareVersions(b.version, a.version));
		plugins.push({ ...pluginEntry(cwd, releases[0]), versions: releases.map((r) => versionEntry(cwd, r)) });
	}
	const index = { ...INDEX_HEADER, plugins };
	validateIndex(index);
	return index;
}

/** Run DSH's own format-1 validator; throws MarketIndexError with the JSON path. */
export function validateIndex(index) {
	return parseMarketIndex(JSON.parse(JSON.stringify(index)), INDEX_ADDRESS);
}

export function serializeIndex(index) {
	return `${JSON.stringify(index, null, 2)}\n`;
}
