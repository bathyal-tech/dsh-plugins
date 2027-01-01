// Throwaway git repos shaped like this monorepo, for hermetic tool tests.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { REPO } from "../lib/repo.mjs";

export const ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/></svg>';

/** A package.json that passes every static rule for plugins/<dir>. */
export function goodPackage(dir, overrides = {}) {
	return {
		name: dir,
		version: "1.0.0",
		description: "A plugin used in tests.",
		type: "module",
		author: "Test Author",
		license: "MIT",
		homepage: `${REPO.web}/tree/main/plugins/${dir}#readme`,
		repository: { type: "git", url: `git+${REPO.git}`, directory: `plugins/${dir}` },
		exports: {
			".": "./index.js",
			"./package.json": "./package.json",
			"./icon": "./icon.svg",
			"./locale/*.json": "./locale/*.json",
		},
		files: ["index.js", "cordis.patch.yml", "icon.svg", "locale", "README.md", "LICENSE"],
		scripts: { test: "node -e 0" },
		engines: { node: ">=22", dsh: "^0.4.0-rc.2" },
		dsh: { bundle: { patch: "./cordis.patch.yml" } },
		...overrides,
	};
}

export function writeFiles(root, files) {
	for (const [rel, content] of Object.entries(files)) {
		const abs = join(root, rel);
		mkdirSync(dirname(abs), { recursive: true });
		writeFileSync(abs, typeof content === "string" ? content : `${JSON.stringify(content, null, 2)}\n`);
	}
}

/** Files for a conforming plugin at plugins/<dir>. */
export function pluginFiles(dir, pkg = goodPackage(dir), locale = { meta: { title: "Test plugin", description: "Does test things." } }) {
	const base = `plugins/${dir}`;
	return {
		[`${base}/package.json`]: pkg,
		[`${base}/index.js`]: "export function apply() {}\n",
		[`${base}/cordis.patch.yml`]: `- insert:\n    - id: ${dir}\n      name: ${pkg.name}\n`,
		[`${base}/icon.svg`]: ICON,
		[`${base}/locale/en.json`]: locale,
		[`${base}/locale/zh-CN.json`]: { meta: { title: "测试插件" } },
		[`${base}/README.md`]: "# test\n",
		[`${base}/LICENSE`]: "MIT\n",
	};
}

export function tempRepo() {
	const root = mkdtempSync(join(tmpdir(), "dsh-tools-test-"));
	const run = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
	run("init", "-q", "-b", "main");
	run("config", "user.email", "test@example.com");
	run("config", "user.name", "Test");
	run("config", "tag.gpgSign", "false");
	run("config", "commit.gpgSign", "false");
	return {
		root,
		git: run,
		commit(files, message) {
			writeFiles(root, files);
			run("add", "-A");
			run("commit", "-q", "-m", message);
			return run("rev-parse", "HEAD");
		},
		tag(name, message = name) {
			run("tag", "-a", name, "-m", message);
		},
	};
}
