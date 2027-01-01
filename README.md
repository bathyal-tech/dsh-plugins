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

Every released plugin appears with its versions; each installs from the git commit its release tag pins. While the repository is private, DSH needs git credentials that can read it.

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

## Releasing

See [Release in AGENTS.md](AGENTS.md#release): `node tools/release.mjs <plugin> <patch|minor|major> -m "notes"`, then `git push --follow-tags origin main`.
