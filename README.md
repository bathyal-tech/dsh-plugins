# DeepSeek Harness plugins

Each directory under `plugins/` is an independent dsh package.

| Plugin | Purpose |
| --- | --- |
| [Diffs](plugins/dsh-diffs) | Side-by-side diffs in the changes-review panel |
| [Fireworks Auto Review](plugins/dsh-fireworks-auto-review) | Per-tool authorization review for the Auto permission preset |
| [Nexus Usage](plugins/dsh-fireworks-nexus-provider) | Fireworks Nexus plan and usage dashboard |
| [Warp Subscription](plugins/dsh-warp-dev-subscription) | Warp subscription usage and an optional Oz provider |
| [Worktree Panel](plugins/dsh-worktree-panel) | Read-only worktree tree and current-worktree indicator in the sidebar |

## Install

In DeepSeek Harness, turn on **Plugins → Experimental plugins → Custom plugin indexes**, then open **Discover → Add index source** and enter:

```
https://github.com/bathyal-tech/dsh-plugins
```

Every released plugin appears with its versions; each installs from the git commit its release tag pins. The repository is public, so no credentials are needed.

## Install from this checkout

From the repository root, link the plugin directory to your dsh profile. For example, to install the Nexus panel:

```sh
dsh plugin --profile desktop add "link:$PWD/plugins/dsh-fireworks-nexus-provider"
```

For Diffs, build the client before adding the plugin:

```sh
(cd plugins/dsh-diffs && npm ci && npm run build)
dsh plugin --profile desktop add "link:$PWD/plugins/dsh-diffs"
```

The link uses the local checkout. Keep it at the same path while the profile uses it. Each plugin's README covers its settings and development commands.

## Local dev overrides

For your own profile, keep every plugin on the GitHub distribution by default and flip individual plugins to a development version with `tools/dev.mjs`:

```sh
node tools/dev.mjs status                      # what each plugin is running
node tools/dev.mjs use dsh-diffs               # origin/main, pinned to its current commit
node tools/dev.mjs use dsh-diffs feat/foo      # any branch, tag or commit on origin
node tools/dev.mjs use dsh-diffs local         # this checkout's working tree, uncommitted changes included
node tools/dev.mjs use dsh-diffs local /path/to/worktree
node tools/dev.mjs release dsh-diffs           # back to the latest release pin
node tools/dev.mjs release --all               # every released plugin back to the distribution
```

The tool installs through the Desktop CLI (`dsh plugin --profile desktop add`), so pnpm and the profile lock stay authoritative. An unpushed branch that has a local worktree links that worktree instead. Restart DSH after switching. See [Local dev overrides in AGENTS.md](AGENTS.md#local-dev-overrides) for details.

## Releasing

See [Release in AGENTS.md](AGENTS.md#release): `node tools/release.mjs <plugin> <patch|minor|major> -m "notes"`, then `git push --follow-tags origin main`.
