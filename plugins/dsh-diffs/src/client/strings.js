// UI strings for the review tab, registered with the locale service under the
// plugin's own namespace. Keys mirror the shipped review panel's tone.
export const NS = "dsh-diffs"

export const DICTIONARIES = {
  en: {
    "review.title": "Review · turn {turn}",
    "review.loading": "Loading changes…",
    "review.missing": "Changes for this turn are unavailable.",
    "review.empty": "No changed files in this turn.",
    "file.loading": "Loading {name}…",
    "file.missing": "The comparison for {name} is unavailable.",
    "file.binary": "{name} is a binary file.",
    "file.oversized": "{name} is too large to compare.",
    "file.nothing": "Nothing to show for {name}.",
    "tree.label": "Changed files",
    "tree.toggle": "Toggle file tree",
    "file.stat": "+{added} −{deleted}",
    "review.total": "+{added} −{deleted} changed",
  },
  "zh-CN": {
    "review.title": "评审 · 第 {turn} 轮",
    "review.loading": "正在加载更改…",
    "review.missing": "本轮的更改不可用。",
    "review.empty": "本轮没有更改的文件。",
    "file.loading": "正在加载 {name}…",
    "file.missing": "{name} 的对比不可用。",
    "file.binary": "{name} 是二进制文件。",
    "file.oversized": "{name} 过大，无法对比。",
    "file.nothing": "{name} 没有可显示的内容。",
    "tree.label": "更改的文件",
    "tree.toggle": "切换文件树",
    "file.stat": "+{added} −{deleted}",
    "review.total": "+{added} −{deleted} 更改",
  },
}
