import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkPacked, checkPlugin } from "../lib/conformance.mjs";
import { goodPackage, pluginFiles, writeFiles } from "./fixture.mjs";

function plugin(pkg, mutate = (files) => files) {
	const root = mkdtempSync(join(tmpdir(), "dsh-conf-"));
	writeFiles(root, mutate(pluginFiles("p", pkg)));
	return { dir: "p", abs: join(root, "plugins/p"), pkg };
}
const ids = (findings, level = "error") => findings.filter((f) => f.level === level).map((f) => f.id).sort();

assert.deepEqual(checkPlugin(plugin(goodPackage("p"))), [], "fixture conforms");

assert.deepEqual(ids(checkPlugin(plugin(goodPackage("p", { private: true })))), ["private"]);
assert.deepEqual(ids(checkPlugin(plugin(goodPackage("p", { name: "@local/p" })))), ["name"]);
assert.deepEqual(ids(checkPlugin(plugin(goodPackage("p", { name: "@deepseek-ai/p" })))), ["name"]);
assert.deepEqual(ids(checkPlugin(plugin(goodPackage("p", { description: "see https://x.y" })))), ["description"]);

const capped = goodPackage("p", { engines: { node: ">=22", dsh: ">=0.1.1-rc.2 <0.3.0" } });
assert.deepEqual(ids(checkPlugin(plugin(capped))), ["engines-dsh"], "a range that rejects the baseline fails");
assert.deepEqual(ids(checkPlugin(plugin(goodPackage("p", { engines: { node: ">=22" } })))), ["engines-dsh"]);
const heldCapped = { ...capped, dshPlugins: { hold: "needs a 0.4 port" } };
assert.deepEqual(ids(checkPlugin(plugin(heldCapped))), [], "a held plugin may keep an older engines range");
assert.deepEqual(ids(checkPlugin(plugin(heldCapped)), "warn"), ["engines-dsh", "hold"]);
assert.deepEqual(ids(checkPlugin(plugin(goodPackage("p", { name: "@local/p", dshPlugins: { hold: "rename" } })))), [],
	"a held plugin may keep a placeholder name");
const peers = goodPackage("p", { peerDependencies: { "@deepseek-ai/dsh-client-locale": ">=0.1.0", react: "^18" } });
assert.deepEqual(ids(checkPlugin(plugin(peers))), ["dsh-peers"]);

const noRepo = goodPackage("p");
delete noRepo.repository;
delete noRepo.homepage;
assert.deepEqual(ids(checkPlugin(plugin(noRepo))), ["homepage", "repository"]);

const noIcon = goodPackage("p");
delete noIcon.exports["./icon"];
assert.deepEqual(ids(checkPlugin(plugin(noIcon))), ["icon"]);
const noPkgExport = goodPackage("p");
delete noPkgExport.exports["./package.json"];
assert.deepEqual(ids(checkPlugin(plugin(noPkgExport))), ["exports"]);
assert.deepEqual(ids(checkPlugin(plugin(goodPackage("p", { exports: { ...goodPackage("p").exports, "./client": "./lib/client.js" } })))), ["exports"],
	"exports must point at real files");

assert.deepEqual(ids(checkPlugin(plugin(goodPackage("p"), (files) => {
	files["plugins/p/locale/en.json"] = { meta: { title: "x" } };
	return files;
}))), ["locale"]);
assert.deepEqual(ids(checkPlugin(plugin(goodPackage("p"), (files) => {
	delete files["plugins/p/LICENSE"];
	return files;
}))), ["license-file"]);
assert.deepEqual(ids(checkPlugin(plugin(goodPackage("p", { scripts: { test: "x", postinstall: "y" } })))), ["install-scripts"]);
assert.deepEqual(ids(checkPlugin(plugin(goodPackage("p", { devDependencies: { esbuild: "1" } })))), ["lockfile"]);
const noTest = goodPackage("p", { scripts: {} });
assert.deepEqual(ids(checkPlugin(plugin(noTest))), ["test-script"]);

// packed file list
const p = plugin(goodPackage("p"));
const good = ["package.json", "README.md", "LICENSE", "index.js", "cordis.patch.yml", "icon.svg", "locale/en.json"];
assert.deepEqual(checkPacked(p, good), []);
assert.deepEqual(ids(checkPacked(p, good.filter((f) => f !== "icon.svg"))), ["pack-missing"]);
assert.deepEqual(ids(checkPacked(p, good.filter((f) => f !== "locale/en.json"))), ["pack-missing"]);
assert.deepEqual(ids(checkPacked(p, [...good, "lib/AGENTS.md", "src/client/index.jsx"])), ["pack-leak", "pack-leak"]);
console.log("conformance ok");
