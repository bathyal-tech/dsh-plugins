// Release pipeline unit tests: the pure helpers in scripts/release.mjs.
// Guards the tag-driven release mechanics (tag parsing, remote normalization,
// market entry shape) so a bad release can't be scripted by accident.
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { buildMarketEntry, normalizeRemote, parseVersion, prependMarketVersion, tagVersion } from "../scripts/release.mjs"

const here = dirname(fileURLToPath(import.meta.url))

// ---- parseVersion / tagVersion ---------------------------------------------

assert.deepEqual(parseVersion("0.3.0"), { major: 0, minor: 3, patch: 0 })
assert.throws(() => parseVersion("0.3"), "two-part versions rejected")
assert.throws(() => parseVersion("0.3.0-rc.1"), "prerelease tags rejected (releases are stable triples)")
assert.throws(() => parseVersion("latest"), "garbage rejected")

assert.equal(tagVersion("dsh-fireworks-nexus-provider-v0.4.0"), "0.4.0", "annotated release tag accepted")
assert.equal(tagVersion("dsh-fireworks-nexus-provider-v0.4.10"), "0.4.10", "multi-digit parts accepted")
assert.equal(tagVersion("v0.4.0"), null, "unscoped tag ignored")
assert.equal(tagVersion("dsh-worktree-panel-v0.4.0"), null, "other package ignored")
assert.equal(tagVersion("0.4.0"), null, "missing v prefix rejected")
assert.equal(tagVersion("dsh-fireworks-nexus-provider-v0.4"), null, "two-part tag rejected")
assert.equal(tagVersion("dsh-fireworks-nexus-provider-v0.4.0-rc.1"), null, "prerelease tag rejected")
assert.equal(tagVersion("dsh-fireworks-nexus-provider-vbeta"), null, "non-numeric tag rejected")

// ---- normalizeRemote -------------------------------------------------------

assert.equal(normalizeRemote("git@github.com:bathyal-tech/dsh-plugins.git"),
	"https://github.com/bathyal-tech/dsh-plugins")
assert.equal(normalizeRemote("ssh://git@github.com/bathyal-tech/dsh-plugins.git"),
	"https://github.com/bathyal-tech/dsh-plugins")
assert.equal(normalizeRemote("https://github.com/bathyal-tech/dsh-plugins.git"),
	"https://github.com/bathyal-tech/dsh-plugins")

// ---- buildMarketEntry: key-for-key shape match with a real entry -----------

const market = JSON.parse(await readFile(join(here, "..", "market", "index.json"), "utf8"))
const released = market.plugins[0].versions[0]
const entry = buildMarketEntry({
	version: "9.9.9", commit: "abc123", timestamp: 1700000000,
	sourceUrl: "https://github.com/bathyal-tech/dsh-plugins", sourcePath: "plugins/dsh-fireworks-nexus-provider", enginesDsh: ">=0.1.1-rc.2 <0.3.0",
})
assert.deepEqual(Object.keys(entry), Object.keys(released), "entry keys match the released shape")
assert.deepEqual(entry.source, { type: "git", url: "https://github.com/bathyal-tech/dsh-plugins", commit: "abc123", path: "plugins/dsh-fireworks-nexus-provider" })
assert.deepEqual(Object.keys(entry.engines), Object.keys(released.engines), "engines keys match the released shape")

// ---- prependMarketVersion --------------------------------------------------

const withEntry = prependMarketVersion(market, "dsh-fireworks-nexus-provider", entry)
assert.equal(withEntry.plugins[0].versions[0].version, "9.9.9", "new entry lands first")
assert.equal(withEntry.plugins[0].versions[1].version, released.version, "prior entries preserved")
assert.equal(market.plugins[0].versions[0].version, released.version, "input market untouched")
assert.throws(() => prependMarketVersion(market, "no-such-plugin", entry), "unknown plugin rejected")

// Real-shape regression on the checked-in file itself: every version entry
// must carry version/publishTimestamp/source.commit/engines.dsh.
for (const version of market.plugins[0].versions) {
	assert.ok(Number.isInteger(version.publishTimestamp), `${version.version}: publishTimestamp is epoch seconds`)
	assert.match(version.source.commit, /^[0-9a-f]{40}$/, `${version.version}: source.commit is a full sha`)
	assert.ok(version.engines?.dsh, `${version.version}: engines.dsh present`)
}

console.log("release: ok")
