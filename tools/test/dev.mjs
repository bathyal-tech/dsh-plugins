import assert from "node:assert/strict";
import {
	classifySpec, gitSpec, parseGitSpec, parseLocalSpec, parseWorktreeList,
	releaseTarget, resolveLocalPluginPath, specKey,
} from "../lib/dev.mjs";

const C1 = "a".repeat(40);
const C2 = "b".repeat(40);
const C3 = "c".repeat(40);
const index = {
	plugins: [{
		name: "dsh-diffs",
		versions: [
			{ version: "0.2.0", source: { type: "git", url: "https://github.com/bathyal-tech/dsh-plugins", commit: C2, path: "plugins/dsh-diffs" } },
			{ version: "0.1.0", source: { type: "git", url: "https://github.com/bathyal-tech/dsh-plugins", commit: C1, path: "plugins/dsh-diffs" } },
		],
	}],
};

const target = releaseTarget(index, "dsh-diffs");
assert.equal(target.version, "0.2.0");
assert.equal(target.commit, C2);
assert.equal(target.spec, `git+https://github.com/bathyal-tech/dsh-plugins.git#${C2}&path:/plugins/dsh-diffs`);
assert.equal(releaseTarget(index, "not-released"), null);
assert.equal(gitSpec(C3, "plugins/dsh-diffs"), `git+https://github.com/bathyal-tech/dsh-plugins.git#${C3}&path:/plugins/dsh-diffs`);

assert.deepEqual(parseGitSpec(target.spec), {
	kind: "git",
	location: "git+https://github.com/bathyal-tech/dsh-plugins.git",
	repo: true,
	ref: C2,
	commit: C2,
	path: "plugins/dsh-diffs",
});
assert.equal(parseGitSpec(`git+https://github.com/bathyal-tech/dsh-plugins.git#main&path:plugins/dsh-diffs`).commit, null);
assert.equal(parseGitSpec(`git+https://github.com/other/repo.git#${C2}&path:/plugins/dsh-diffs`).repo, false);
assert.equal(parseGitSpec(`github:bathyal-tech/dsh-plugins#${C2}&path:/plugins/dsh-diffs`).repo, true, "pnpm's github: shorthand is the same repo");
assert.equal(
	specKey(`github:bathyal-tech/dsh-plugins#${C2}&path:/plugins/dsh-diffs`, "/profile"),
	specKey(target.spec, "/profile"),
	"github: shorthand and git+https: compare equal",
);
assert.equal(parseGitSpec("link:/work/plugins/dsh-diffs"), null);
assert.equal(parseLocalSpec("link:~/dev/x", "/profile", "/home/me").path, "/home/me/dev/x");
assert.equal(parseLocalSpec("link:../x", "/profile").path, "/x");
assert.equal(parseLocalSpec("dsh-diffs@1.0.0", "/profile"), null);

const opts = { profileDir: "/profile", index, name: "dsh-diffs" };
assert.equal(classifySpec(null, opts).mode, "absent");
assert.deepEqual(classifySpec(target.spec, opts), { mode: "release", version: "0.2.0", commit: C2, latest: true });
assert.equal(classifySpec(gitSpec(C1, "plugins/dsh-diffs"), opts).latest, false);
assert.deepEqual(
	classifySpec(gitSpec(C3, "plugins/dsh-diffs"), { ...opts, state: { overrides: { "dsh-diffs": { kind: "git", ref: "main", commit: C3 } } } }),
	{ mode: "override", ref: "main", commit: C3 },
);
assert.equal(classifySpec(gitSpec(C3, "plugins/dsh-diffs"), opts).mode, "git");
assert.equal(classifySpec("git+https://github.com/bathyal-tech/dsh-plugins.git#main&path:plugins/dsh-diffs", opts).mode, "git");
assert.deepEqual(
	classifySpec("link:/work/plugins/dsh-diffs", { ...opts, localInfo: { branch: "main", dirty: true } }),
	{ mode: "local", path: "/work/plugins/dsh-diffs", branch: "main", dirty: true },
);
assert.equal(classifySpec("dsh-diffs@1.0.0", opts).mode, "other");

assert.equal(
	specKey(target.spec, "/profile"),
	specKey(`git+https://github.com/bathyal-tech/dsh-plugins.git#${C2}&path:plugins/dsh-diffs`, "/profile"),
	"pnpm drops the leading slash of path:",
);
assert.equal(specKey("link:../x", "/profile"), "local:/x");
assert.notEqual(specKey(target.spec, "/profile"), specKey(gitSpec(C1, "plugins/dsh-diffs"), "/profile"));

const plugin = { dir: "dsh-diffs", path: "plugins/dsh-diffs" };
const files = new Set(["/checkout/plugins/dsh-diffs/package.json", "/elsewhere/package.json"]);
const exists = (p) => files.has(p);
assert.equal(resolveLocalPluginPath("/checkout", plugin, "/root", exists), "/checkout/plugins/dsh-diffs");
assert.equal(resolveLocalPluginPath("/elsewhere", plugin, "/root", exists), "/elsewhere");
assert.equal(
	resolveLocalPluginPath(undefined, plugin, "/root", (p) => p === "/root/plugins/dsh-diffs/package.json"),
	"/root/plugins/dsh-diffs",
);
assert.throws(() => resolveLocalPluginPath("/missing", plugin, "/root", exists), /neither a plugin directory/);

assert.deepEqual(
	parseWorktreeList("worktree /a\nHEAD abc\nbranch refs/heads/main\n\nworktree /b\nHEAD def\nbranch refs/heads/feat/x\n"),
	[{ path: "/a", branch: "main", head: "abc" }, { path: "/b", branch: "feat/x", head: "def" }],
);
console.log("dev ok");
