import assert from "node:assert/strict";
import { changedPlugins } from "../check.mjs";
import { planRelease } from "../release.mjs";

const tags = [{ name: "a", version: "0.2.0" }, { name: "b", version: "5.0.0" }];
assert.deepEqual(planRelease({ name: "a", current: "0.2.0", bump: "minor", existingTags: tags }),
	{ version: "0.3.0", tag: "a@0.3.0", bump: true });
assert.deepEqual(planRelease({ name: "a", current: "0.3.0", bump: null, existingTags: tags }),
	{ version: "0.3.0", tag: "a@0.3.0", bump: false }, "tag the version already in package.json");
assert.deepEqual(planRelease({ name: "new", current: "1.0.0", bump: null, existingTags: tags }),
	{ version: "1.0.0", tag: "new@1.0.0", bump: false }, "first release");
assert.throws(() => planRelease({ name: "a", current: "0.2.0", bump: null, existingTags: tags }), /already exists/);
assert.throws(() => planRelease({ name: "a", current: "0.2.0", bump: "0.1.9", existingTags: tags }), /not newer/);

const plugins = [{ dir: "a" }, { dir: "b" }, { dir: "c" }];
assert.deepEqual(changedPlugins(["plugins/b/lib/x.js", "README.md"], plugins), [{ dir: "b" }]);
assert.deepEqual(changedPlugins(["plugins/a/x", "plugins/c/y"], plugins), [{ dir: "a" }, { dir: "c" }]);
assert.deepEqual(changedPlugins(["tools/check.mjs"], plugins), plugins, "tooling changes recheck every plugin");
assert.deepEqual(changedPlugins([".github/workflows/ci.yml"], plugins), plugins);
assert.deepEqual(changedPlugins(["AGENTS.md"], plugins), []);
console.log("plan ok");
