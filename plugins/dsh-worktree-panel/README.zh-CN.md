# dsh-worktree-panel

<p align="center">
  <a href="https://www.npmjs.com/package/dsh-worktree-panel"><img alt="npm 版本" src="https://img.shields.io/npm/v/dsh-worktree-panel?label=npm&color=blue"></a>
  <a href="https://www.npmjs.com/package/dsh-worktree-panel"><img alt="月下载量" src="https://img.shields.io/npm/dm/dsh-worktree-panel?label=%E6%9C%88%E4%B8%8B%E8%BD%BD&color=brightgreen"></a>
  <img alt="平台" src="https://img.shields.io/badge/platform-DeepSeek%20Harness%20Web-8A2BE2">
</p>

<p align="center">
  <a href="./README.md">English</a> | <strong>简体中文</strong>
</p>

为 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) Web 界面增加只读的 Git worktree 视图：在官方工作区/会话侧边栏上展示 **项目 → 主工作树 / 分支 worktree → 会话**，同时保留官方列表的原有交互。

worktree 的创建、进入、退出、恢复与归档清理均由 DSH 内置的 **Change requests & worktrees** 插件负责，请先启用该插件；本插件只负责展示。

---

## 使用

### 安装

```sh
dsh plugin --profile web add dsh-worktree-panel
```

安装完成后重启 `dsh web`，工作区侧边栏中将出现 worktree 层级。

安装指定版本：

```sh
dsh plugin --profile web add dsh-worktree-panel@0.2.0
```

### 升级

```sh
dsh plugin --profile web add dsh-worktree-panel@<版本>
# 然后重启 dsh web。
```

### 本地开发

```sh
dsh plugin --profile web add link:/path/to/dsh-plugins/plugins/dsh-worktree-panel
```

---

## 功能

- **worktree 树** — 每个 Git 项目展示主工作树（含分支）与 `git worktree list` 中的各 worktree，并以圆点标示干净/有改动；会话嵌套在其所在的 worktree 下。
- **当前会话指示** — 当前打开会话所在的 worktree 高亮并标注「当前」。
- **会话行标记** — 位于内置 worktree 中的会话在行尾显示分支图标。
- **以内置状态为准** — 会话归属读取内置 `sessionWorktree` 投影，新建的 worktree 立即出现；旧会话按工作目录匹配。
- **无管理入口** — 宿主只提供只读的 `GET /api/dsh-worktree/tree`，没有创建、删除、切换分支或设置页面。

---

## 兼容性

- 需要 **DeepSeek Harness 0.4.x**（已在 0.4.0-rc.2 测试）及内置 Change requests & worktrees 插件。
- `engines.dsh`：`>=0.4.0-rc.2 <0.5.0`。
- 0.1.x 版本会自行管理 worktree（`~/.dsh/worktree-panel.json`、`<项目>/.dsh/workspaces/`）。这些 worktree 仍会显示；旧版本为它们注册的工作区会折叠到所属项目中，不再重复出现。可通过 Git 或内置插件清理。

### 生成客户端 bundle

`lib/client.js` 由 `lib/build.mjs` 从官方 `@deepseek-ai/dsh-client-ui-workspace` 浏览器 bundle 生成。构建过程会验证官方包版本（0.4.x），并在生成文件头部记录来源版本。`npm run build` 是从固定 npm 上游版本生成的可复现构建（见 [Pinned upstream](./README.md#pinned-upstream)）；`npm run build:local` 直接运行 `lib/build.mjs`，优先读取已安装桌面应用中的 `app.asar`，其次回退到 web profile 与 npx 缓存。提交时请使用固定上游版本构建，因为同一版本号的 rc 重打包可能改变 CSS module 哈希。

构建还会根据客户端实际引用的模块，同步 `package.json` 中的 `dsh.client.external`，确保 DSH 在启动插件前加载依赖代码。`inject` 是服务注入声明，不能替代这份模块加载声明。

需要时可以显式指定官方 bundle：

```sh
DSH_WORKSPACE_BUNDLE=/到/client.js/的绝对路径 npm run build:local
```

---

## 许可证

MIT。`lib/client.js` 衍生自 `@deepseek-ai/dsh-client-ui-workspace`，详见 `NOTICE` 和 `LICENSE`。
