import { execFileSync } from "node:child_process";

const opts = (cwd) => ({ cwd, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });

export function git(cwd, args) {
	return execFileSync("git", args, { ...opts(cwd), encoding: "utf8" }).trim();
}

/** git output, or null when the command fails (missing path/ref). */
export function gitMaybe(cwd, args) {
	try {
		return execFileSync("git", args, { ...opts(cwd), encoding: "utf8" });
	} catch {
		return null;
	}
}

export function gitBuffer(cwd, args) {
	try {
		return execFileSync("git", args, opts(cwd));
	} catch {
		return null;
	}
}
