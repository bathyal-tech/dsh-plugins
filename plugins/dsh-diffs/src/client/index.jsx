import { DICTIONARIES, NS } from "./strings.js"
import { PierreReviewTab, parseReviewAddress } from "./review.jsx"

/** This implementation's identity in the sidebar-right tab system. */
const REVIEW_ID = "dsh-diffs/review"
/** The tab kind owned by the shipped ui-deliverables plugin. */
const REVIEW_KIND = "changes-review"

export const inject = ["slots", "locale", "sidebarRightTabs"]

export function apply(ctx) {
  const t = ctx.locale.bind(NS)
  ctx.effect(() => ctx.locale.register(NS, DICTIONARIES), "dsh-diffs: dictionaries")

  // Register the changes-review tab kind as an `extension`: an extension band
  // takes a builtin band's kind in force until it unregisters, so the shipped
  // ui-deliverables tab type keeps its turn-tail entry points while this
  // implementation claims the addresses and renders the bodies.
  ctx.effect(
    () =>
      ctx.sidebarRightTabs.register({
        id: REVIEW_ID,
        kind: REVIEW_KIND,
        patterns: ["dsh-resource://changes-review/**"],
        priority: "extension",
        canOpen: (address) => parseReviewAddress(address) !== undefined,
        title: (address) => {
          const coordinates = parseReviewAddress(address)
          return coordinates === undefined ? address : t("review.title", { turn: coordinates.turn })
        },
      }),
    "dsh-diffs: changes-review tab type",
  )

  // The pane dispatches each tab's body through the keyed
  // `sidebar.right.pane.tab` seat using the in-force definition's id.
  ctx.slots.inject("sidebar.right.pane.tab", () =>
    ctx.slots.register({ name: "sidebar.right.pane.tab", key: REVIEW_ID, locale: NS }, PierreReviewTab),
  )
}
