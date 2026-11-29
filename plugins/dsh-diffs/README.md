# dsh-diffs

Renders the DeepSeek Harness **changes-review** side panel with
[@pierre/diffs](https://pierre.computing), giving the turn-end "edited files"
flow a DiffHub-style review experience.

- Takes over the shipped `changes-review` right-panel tab kind as an
  `extension` band registration: the built-in turn-tail entry points keep
  working, but the panel that opens is ours.
- **File tabs** across the top — one tab per changed file in the turn; click
  to switch, the clicked file opens preselected.
- The selected file renders in @pierre/diffs' **CodeView**: syntax
  highlighting, side-by-side hunks, line numbers, hunk separators.
- **Light/dark** follows the app theme (the `data-ds-dark-theme` body
  attribute), and the code font matches the app's code font size.
- Reads its data from the Host's own authenticated routes
  (`/api/changes.summary`, `/api/changes.diff`) — no extra Host half, no
  commenting, no options, no diff stats (deliberately out of scope).

## Install

```bash
npm install            # once
npm run build          # writes lib/client.js
```

Then install the directory as a bundle in your profile (or add it to
`cordis.patch.yml`). The patch inserts one `dsh-diffs` row; the Client half
injects `dsh-client-ui-slots` and `dsh-client-ui-sidebar-right`, registers the
`changes-review` tab type (kind takeover), and its keyed
`sidebar.right.pane.tab` body.
