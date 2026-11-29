// dsh-diffs — host half.
// The plugin is client-only since the changes-review pivot: the review tab
// reads its data from the Host's own authenticated routes
// (`/api/changes.summary` and `/api/changes.diff`, served by the shipped
// workspace-changes plugin), so this half has nothing to contribute.
export const inject = []

export function apply() {}
