// Shared test runtime resolution. Everything comes from this plugin's own
// devDependencies so the suite is hermetic and runs on CI without a DSH
// install: react/react-dom, and the DSH client module loader
// (@deepseek-ai/dsh-client-modules, pinned to the DSH release the plugin
// targets). DSH_CLIENT_MODULES_BUNDLE overrides the loader path to check the
// bundle against a different host version (e.g. one extracted from an app).
import { createRequire } from "node:module"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const repoRequire = createRequire(join(import.meta.dirname, "..", "package.json"))

/** react / react-dom resolved from this repo's devDependencies. */
export const React = repoRequire("react")
export const jsxRuntime = repoRequire("react/jsx-runtime")
export const ReactDOMServer = repoRequire("react-dom/server")

/** Path of the DSH client module loader browser bundle (dsh-client-modules/lib/client.js). */
export function loaderSourcePath() {
	const explicit = process.env.DSH_CLIENT_MODULES_BUNDLE?.trim()
	if (explicit) return explicit
	return repoRequire.resolve("@deepseek-ai/dsh-client-modules/client")
}

/** The DSH client module loader source. */
export function loadLoaderSource() {
	return readFileSync(loaderSourcePath(), "utf8")
}
