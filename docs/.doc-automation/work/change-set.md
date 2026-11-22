# Change Set — 2026-09-21

> 由 `scripts/maintain.mjs` 生成。**只报告，不重生成** —— 每一项都需要人决定
> 是修、还是接受现状。本文件是唯一被写入的产物，文档与证据均未改动。

## 结论

| 类别 | 待处理 |
|------|--------|
| 文档漂移 | 6 |
| 证据需重采 | 0 |
| 功能地图覆盖缺口 | 1 |
| 证据引用问题 | 0 |
| **合计** | **7** |

## 1. 文档漂移

- `publish/en/reference/commands.md`：锚点 `src/usage.js` 内容已变（记录 sha256:4a1b564592bd5b27，实际 sha256:3acfb42455ba0d77）
  - **建议**：复核该页依赖此文件的结论；确认仍成立后把 fingerprint 改为 sha256:3acfb42455ba0d77
- `publish/en/workflows/preview-and-capture.md`：锚点 `src/usage.js` 内容已变（记录 sha256:4a1b564592bd5b27，实际 sha256:3acfb42455ba0d77）
  - **建议**：复核该页依赖此文件的结论；确认仍成立后把 fingerprint 改为 sha256:3acfb42455ba0d77
- `publish/en/workflows/secrets-and-decisions.md`：锚点 `src/usage.js` 内容已变（记录 sha256:4a1b564592bd5b27，实际 sha256:3acfb42455ba0d77）
  - **建议**：复核该页依赖此文件的结论；确认仍成立后把 fingerprint 改为 sha256:3acfb42455ba0d77
- `publish/reference/commands.md`：锚点 `src/usage.js` 内容已变（记录 sha256:4a1b564592bd5b27，实际 sha256:3acfb42455ba0d77）
  - **建议**：复核该页依赖此文件的结论；确认仍成立后把 fingerprint 改为 sha256:3acfb42455ba0d77
- `publish/workflows/preview-and-capture.md`：锚点 `src/usage.js` 内容已变（记录 sha256:4a1b564592bd5b27，实际 sha256:3acfb42455ba0d77）
  - **建议**：复核该页依赖此文件的结论；确认仍成立后把 fingerprint 改为 sha256:3acfb42455ba0d77
- `publish/workflows/secrets-and-decisions.md`：锚点 `src/usage.js` 内容已变（记录 sha256:4a1b564592bd5b27，实际 sha256:3acfb42455ba0d77）
  - **建议**：复核该页依赖此文件的结论；确认仍成立后把 fingerprint 改为 sha256:3acfb42455ba0d77

## 2. 证据需重采

无。

## 3. 功能地图覆盖缺口

- 功能地图列了「插件与 hooks」，但 publish/ 中既无页面声明该 module，正文也未提及模块名或其描述中的标志性词（/plugin marketplace add、.claude-plugin/marketplace.json、plugins/mobile-preview/hooks/、marketplace.json）
  - **建议**：要么补文档，要么在功能地图中标注为超出范围

## 4. 证据引用问题

无。

## 还需人工跑的检查

本脚本只做静态判断。以下两项需要真实环境，maintain 不会替你跑：

- **证据活体体检**：`recapture.mjs <路径> --audit` —— 导航路径与选择器是否还有效
- **渲染层校验**：`render-check.mjs` —— 页面在展示层里是否还正确

确认要动手后，才切换到重建式流程（P0→P4）；maintain 本身不触发任何生成。
