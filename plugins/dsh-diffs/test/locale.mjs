// Locale parity: every locale file carries exactly the English key set.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "locale")
const keys = (value, prefix = "") =>
  Object.entries(value).flatMap(([k, v]) =>
    v !== null && typeof v === "object" ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`])
const load = (file) => JSON.parse(readFileSync(join(dir, file), "utf8"))

const en = load("en.json")
const zh = load("zh-CN.json")
assert.ok(keys(en).length > 0)
assert.deepEqual(keys(zh).sort(), keys(en).sort(), "zh-CN.json key set matches en.json")
for (const key of keys(zh)) {
  const value = key.split(".").reduce((o, k) => o[k], zh)
  assert.ok(typeof value === "string" && value.length > 0, `zh-CN ${key} is a non-empty string`)
}

console.log("locale: ok")
