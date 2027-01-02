// Personal dev overrides: the DSH profile's own dependency specs decide what
// loads. These helpers read and classify those specs and build the two specs
// the tool switches between — the GitHub release pin from index.json, and a
// branch/tag/commit pin or a local checkout link. Nothing here writes files.
import { marketInstallTarget } from "@deepseek-ai/dsh-plugin-market-index";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { REPO } from "./repo.mjs";

/** Per-profile labels for branch overrides, beside the profile's package.json. */
export const DEV_STATE_FILE = ".dsh-plugins-dev.json";

const FULL_COMMIT = /^[0-9a-f]{40}$/i;

/** The latest release of `name` in the market index, as an installable spec. */
export function releaseTarget(index, name) {
	const entry = index?.plugins?.find((p) => p.name === name);
	const latest = entry?.versions?.[0];
	if (!latest) return null;
	return {
		version: latest.version,
		commit: latest.source.commit,
		spec: marketInstallTarget(name, latest).spec,
	};
}

/** A git install spec for this repository, pinned to a full commit. */
export function gitSpec(commit, pluginPath) {
	return `git+${REPO.git}#${commit}&path:/${pluginPath}`;
}

function sameRepo(location) {
	// pnpm may save the spec as the github: shorthand instead of git+https:.
	const normalize = (value) => value
		.replace(/^git\+/, "")
		.replace(/^github:/i, "https://github.com/")
		.replace(/\.git$/i, "")
		.replace(/\/+$/, "")
		.toLowerCase();
	return normalize(location) === normalize(REPO.git);
}

/**
 * Parse a git dependency spec: `git+https://host/repo.git#<ref>&path:/dir`.
 * `ref` is the branch, tag or commit pnpm was asked for; `commit` is set only
 * for a full 40-character commit. `path` is normalized without slashes.
 */
export function parseGitSpec(spec) {
	if (typeof spec !== "string") return null;
	const hash = spec.indexOf("#");
	if (hash < 0) return null;
	const location = spec.slice(0, hash);
	if (!/^(?:git\+[a-z]+:\/\/|git:\/\/|git@|github:|gitlab:|bitbucket:)/i.test(location)) return null;
	const params = spec.slice(hash + 1).split("&");
	const paths = params.filter((p) => p.startsWith("path:"));
	const refs = params.filter((p) => !p.startsWith("path:"));
	if (refs.length !== 1 || paths.length > 1) return null;
	const ref = refs[0];
	return {
		kind: "git",
		location,
		repo: sameRepo(location),
		ref,
		commit: FULL_COMMIT.test(ref) ? ref.toLowerCase() : null,
		path: (paths[0]?.slice("path:".length) ?? "").replace(/^\/+|\/+$/g, ""),
	};
}

/** Parse a `link:`/`file:` dependency into an absolute path. */
export function parseLocalSpec(spec, profileDir, home = homedir()) {
	if (typeof spec !== "string") return null;
	const match = /^(link|file):(.*)$/s.exec(spec);
	if (!match) return null;
	const raw = match[2].replace(/^~(?=$|[\\/])/, () => home);
	return { kind: "local", protocol: match[1], path: isAbsolute(raw) ? raw : resolve(profileDir, raw) };
}

/**
 * What one profile dependency means for a plugin:
 * - release: a commit the market index pins (latest or an older release)
 * - override: a branch/tag/commit pin this tool recorded in its state file
 * - git: any other git spec
 * - local: a link:/file: checkout, with optional caller-supplied worktree info
 * - absent / other: not installed, or a spec this tool does not manage
 */
export function classifySpec(spec, { profileDir, index, name, state, localInfo } = {}) {
	if (!spec) return { mode: "absent" };
	const git = parseGitSpec(spec);
	if (git) {
		const versions = git.repo ? (index?.plugins?.find((p) => p.name === name)?.versions ?? []) : [];
		const release = git.commit ? versions.find((v) => v.source.commit.toLowerCase() === git.commit) : null;
		if (release) {
			return { mode: "release", version: release.version, commit: git.commit, latest: versions[0]?.version === release.version };
		}
		const saved = state?.overrides?.[name];
		if (git.repo && git.commit && saved?.kind === "git" && saved.commit === git.commit) {
			return { mode: "override", ref: saved.ref, commit: git.commit };
		}
		return { mode: "git", ref: git.ref, commit: git.commit };
	}
	const local = parseLocalSpec(spec, profileDir);
	if (local) return { mode: "local", path: local.path, ...(localInfo ?? {}) };
	return { mode: "other", spec };
}

/** A comparison key that ignores pnpm's path:/path normalization. */
export function specKey(spec, profileDir) {
	const git = parseGitSpec(spec);
	if (git) return `git:${git.repo ? "repo" : git.location}:${git.ref}:${git.path}`;
	const local = parseLocalSpec(spec, profileDir);
	if (local) return `local:${local.path}`;
	return `other:${spec}`;
}

/**
 * Resolve a local override path. Accepts a plugin directory itself, or a
 * checkout/worktree root containing plugins/<dir>. Defaults to this checkout.
 */
export function resolveLocalPluginPath(input, plugin, root, exists = existsSync) {
	const candidate = input ? resolve(process.cwd(), input) : join(root, plugin.path);
	const nested = join(candidate, "plugins", plugin.dir);
	if (exists(join(nested, "package.json"))) return nested;
	if (exists(join(candidate, "package.json"))) return candidate;
	throw new Error(`local path ${candidate} is neither a plugin directory nor a checkout containing plugins/${plugin.dir}`);
}

/** Parse `git worktree list --porcelain` into [{ path, branch, head }]. */
export function parseWorktreeList(output) {
	const worktrees = [];
	let current = null;
	for (const line of String(output).split("\n")) {
		if (line.startsWith("worktree ")) {
			current = { path: line.slice("worktree ".length), branch: null, head: null };
			worktrees.push(current);
		} else if (current && line.startsWith("branch ")) {
			current.branch = line.slice("branch ".length).replace(/^refs\/heads\//, "");
		} else if (current && line.startsWith("HEAD ")) {
			current.head = line.slice("HEAD ".length);
		}
	}
	return worktrees;
}
