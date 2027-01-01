import assert from "node:assert/strict";
import { compareVersions, formatTag, nextVersion, parseTag } from "../lib/repo.mjs";

assert.equal(formatTag("dsh-diffs", "0.3.0"), "dsh-diffs@0.3.0");
assert.equal(formatTag("@scope/x", "1.2.3"), "@scope/x@1.2.3");
assert.throws(() => formatTag("dsh-diffs", "0.3"), /MAJOR.MINOR.PATCH/);

assert.deepEqual(parseTag("dsh-diffs@0.3.0"), { name: "dsh-diffs", version: "0.3.0" });
assert.deepEqual(parseTag("@scope/x@1.2.3"), { name: "@scope/x", version: "1.2.3" });
assert.equal(parseTag("dsh-worktree-panel-v0.1.6"), null, "legacy -v tags are not release tags");
assert.equal(parseTag("v1.0.0"), null);
assert.equal(parseTag("x@1.0.0-rc.1"), null, "prerelease tags are not releases");

assert.equal(nextVersion("0.1.6", "patch"), "0.1.7");
assert.equal(nextVersion("0.1.6", "minor"), "0.2.0");
assert.equal(nextVersion("0.1.6", "major"), "1.0.0");
assert.equal(nextVersion("0.1.6", "0.9.0"), "0.9.0");
assert.throws(() => nextVersion("0.1.6", "bogus"), /unsupported version/);

assert.ok(compareVersions("0.10.0", "0.9.9") > 0, "numeric, not lexical");
assert.equal(compareVersions("1.2.3", "1.2.3"), 0);
console.log("tags ok");
