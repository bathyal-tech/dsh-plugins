import assert from "node:assert/strict";
import { buildIndex, listReleaseTags, validateIndex } from "../lib/market.mjs";
import { REPO } from "../lib/repo.mjs";
import { goodPackage, pluginFiles, tempRepo } from "./fixture.mjs";

const repo = tempRepo();
const c1 = repo.commit({ ...pluginFiles("alpha"), ...pluginFiles("beta") }, "init");
repo.tag("alpha@1.0.0", "First alpha");
repo.git("tag", "alpha-v9.9.9"); // legacy lightweight tag: ignored
const c2 = repo.commit(pluginFiles("alpha", goodPackage("alpha", { version: "1.1.0", keywords: ["x"] }),
	{ meta: { title: "Alpha v2", description: "Second." } }), "alpha 1.1.0");
repo.tag("alpha@1.1.0");
repo.tag("beta@1.0.0"); // beta's tag on c2: beta still 1.0.0 there

const tags = listReleaseTags(repo.root);
assert.deepEqual(tags.map((t) => t.tag).sort(), ["alpha@1.0.0", "alpha@1.1.0", "beta@1.0.0"]);
assert.ok(tags.every((t) => t.annotated));
assert.equal(tags.find((t) => t.tag === "alpha@1.0.0").commit, c1, "annotated tags peel to their commit");

const index = buildIndex(repo.root);
assert.equal(index.format, 1);
assert.deepEqual(index.plugins.map((p) => p.name), ["alpha", "beta"]);
const alpha = index.plugins[0];
assert.deepEqual(alpha.title, { en: "Alpha v2", zh: "测试插件" }, "metadata from newest tag, zh-CN folds to zh");
assert.equal(alpha.description, "Second.");
assert.match(alpha.icon, /^data:image\/svg\+xml;base64,/);
assert.deepEqual(alpha.repository, { url: REPO.web, directory: "plugins/alpha" });
assert.deepEqual(alpha.metadata, { keywords: ["x"] });
assert.deepEqual(alpha.versions.map((v) => [v.version, v.source.commit]), [["1.1.0", c2], ["1.0.0", c1]]);
assert.deepEqual(alpha.versions[0].source, { type: "git", url: REPO.web, commit: c2, path: "plugins/alpha" });
assert.deepEqual(alpha.versions[0].engines, { dsh: "^0.4.0-rc.2" });
assert.ok(Number.isInteger(alpha.versions[0].publishTimestamp));
validateIndex(index);

// a tag whose commit disagrees with the version is rejected
repo.tag("beta@2.0.0");
assert.throws(() => buildIndex(repo.root), /beta@2.0.0 points at .* package.json says 1.0.0/);
repo.git("tag", "-d", "beta@2.0.0");

// a tag for a package that does not exist is rejected
repo.tag("ghost@1.0.0");
assert.throws(() => buildIndex(repo.root), /no plugins\/\*\/package.json named ghost/);
repo.git("tag", "-d", "ghost@1.0.0");

// a tag on a held commit is rejected
repo.commit(pluginFiles("beta", goodPackage("beta", { version: "1.5.0", dshPlugins: { hold: "port" } })), "hold beta");
repo.tag("beta@1.5.0");
assert.throws(() => buildIndex(repo.root), /release hold/);
repo.git("tag", "-d", "beta@1.5.0");

// the DSH validator is enforced
assert.throws(() => validateIndex({ format: 1, title: "x", plugins: [{ name: "x", versions: [] }] }));

// no tags → an empty but valid index
assert.deepEqual(buildIndex(tempRepo().root, []).plugins, []);
console.log("market ok");
