# 密钥自动审批 · 第 0 步：执行边界可行性

日期：2026-11-21。所属方案：[密钥自动审批实施方案](2026-11-21-secret-auto-approval.md)。状态：已完成。2026-11-21 用户决定按定位 A 继续（见文末「决定」）。

## 结论

**按现在 mp 的启动方式和各 Agent 宿主的默认配置，普通单用户开发机上没有这条边界。** 能建立的做法都要用户额外配置，并且各有缺口：

| 做法 | 能否挡住同机 Agent | 代价 | 缺口 |
| --- | --- | --- | --- |
| 什么都不做（现状） | 不能 | 无 | Agent 与守护进程同用户，能读写 vault、解开 DPAPI / 钥匙串 |
| 独立服务账号跑守护进程 | 能，前提是 Agent 拿不到管理员权限 | 一次管理员安装；跨账号 IPC 与身份校验要重写 | 开发者本人通常是管理员。Windows 上 UAC 不算安全边界，macOS / Linux 上 `sudo` 有缓存期 |
| Agent 宿主的沙箱 | 部分 | 用户按宿主逐个配置 | 覆盖面因宿主而异，见下文；守护进程要在沙箱外启动 |

按方案的规则「若多数目标环境无法建立边界，暂停后续步骤并重新评估」，重新评估的结果是调整定位，而不是放弃：见文末「决定」。

## 本机核验（Windows 11 专业版，真实执行）

| 事实 | 观察 |
| --- | --- |
| 当前 Agent（Kiro）以谁运行 | `desktop-ovksik6\24408`，中完整性级别；该用户在 `BUILTIN\Administrators` 组（UAC 拆分令牌） |
| vault 目录 `%LOCALAPPDATA%\mobile-preview\vault` 的权限 | 24408 完全控制。Agent 能读写所有 vault 文件，也能调用 DPAPI 解开 `vault.key` |
| Codex 沙箱留下的权限 | Codex 的 elevated 沙箱建了 `CodexSandboxOffline`、`CodexSandboxOnline` 两个用户（组 `CodexSandboxUsers`），并在 `C:\Users\24408\AppData` 上**显式**加了这个组的「修改」权限，向下继承到 vault 目录。沙箱里的命令能读、改、删 vault 文件 |
| 守护进程怎么起 | `mp secret ask` 用 `spawn(..., { detached: true })` 拉起守护进程（`src/secret-cli.js`），子进程继承调用方的用户和沙箱 |
| 人工确认链接在谁手里 | `ask` 把带 `sessionToken` 的表单链接打印给 Agent，state 文件也存着这个 token（`src/secret-cli.js` 的 `secretFormUrl`、`src/secret-daemon.js`）。「批准新用途」和「点一下」页不需要输入值，按代码看 Agent 拿着链接就能自己提交（读代码得出，未实际提交） |

最后一条与平台无关：**现有人工确认通道本身就能被 Agent 代填。** 自动审批的「拿不准才问人」依赖这条通道，第 1 步之前必须先让确认动作只能由用户完成（例如确认需要用户才知道的东西，或链接只发到 Agent 看不到的渠道）。

## 各宿主的沙箱（来自官方文档，未在本机运行）

**Claude Code。** 沙箱只管 Bash 命令；Read / Edit / Write 等文件工具走权限规则，`denyRead` 拦不住 Read 工具；hook、本地 MCP 服务器在沙箱外运行。原生 Windows 上不启用沙箱，只能在 WSL2 里用。命令在沙箱里失败后默认可以不带沙箱重试，要靠托管设置或 `--settings` 里的 `allowUnsandboxedCommands: false` 关掉。来源：[Claude Code 沙箱文档](https://code.claude.com/docs/en/sandboxing)。
对 mp 的含义：要拼出边界，需要同时开沙箱、关重试、用 `denyRead` 和 Read/Edit 的 deny 规则挡 vault 目录，并让守护进程在沙箱外启动（hook 在沙箱外，`SessionStart` hook 是一个候选位置）。原生 Windows 用户做不到。

**Codex（Windows）。** 三种实现：MXC（不需要额外账号，Windows 11 24H2/25H2 的较新版本才有）、elevated（独立低权限用户，需要管理员安装）、unelevated（用当前用户的受限令牌，不支持拒绝读取路径）。来源：[Codex Windows 沙箱文档](https://learn.chatgpt.com/docs/windows/windows-sandbox)。
对 mp 的含义：本机的 elevated 模式下，沙箱用户能读写 vault 文件，但 `vault.key` 由 24408 的 DPAPI 包装，按 DPAPI 的设计沙箱用户解不开（**未实测**）。反过来，守护进程如果由沙箱里的 `mp` 拉起，也会以沙箱用户运行，同样解不开 `vault.key`，Offline 用户还没有网络开不了隧道。现在的流程在 Codex 沙箱里本来就走不通保存档位。

**macOS / Linux（独立服务账号）。** launchd 守护进程或 systemd 系统服务以专用用户运行，规则和凭据放在该用户 0600 的目录里，Agent 以普通用户无法读取。代价是安装需要 `sudo`；Linux 无头环境没有 libsecret，凭据要改用服务账号自己的文件加密方案。**两个平台都没有实测。**

**管理员权限这一条横跨所有平台。** 微软的[安全服务准则](https://www.microsoft.com/en-us/msrc/windows-security-servicing-criteria)不把 UAC 和「管理员到内核」当作安全边界，所以日常账号是管理员时，同用户的 Agent 有途径拿到管理员权限，进而读服务账号的文件。macOS / Linux 上 `sudo` 的时间戳缓存或 `NOPASSWD` 配置也会让 Agent 无需密码提权。独立服务账号只有在「日常用户不是管理员」或「提权必须由人输密码 / 走 Windows 新的 Administrator protection」时才成立。

## 安装成本小结

| 平台 | 可行做法 | 安装成本 | 不可行的环境 |
| --- | --- | --- | --- |
| Windows | Windows 服务 + 专用本地账号；或要求 Agent 跑在 Codex MXC/elevated 沙箱里、守护进程在沙箱外 | 管理员安装一次；改 IPC 与命名管道 ACL | 日常账号是管理员且未开 Administrator protection；Claude Code 原生 Windows；Kiro 等无沙箱宿主 |
| macOS | launchd 守护进程 + 专用用户；或 Claude Code 沙箱严格配置 | `sudo` 安装一次 | 用户有免密 `sudo`；宿主无沙箱 |
| Linux | systemd 系统服务 + 专用用户；或 Claude Code 沙箱（bubblewrap）严格配置 | `sudo` 安装一次；装 bubblewrap、socat | 同上；容器 / 远程开发机里 Agent 是 root |

## 未验证

- 没有在 macOS、Linux 上运行任何东西；上表这两列来自文档。
- 没有在本机创建专用账号或服务，也没有以 Codex 沙箱用户的身份实际尝试读取 vault、解 DPAPI。这两项需要管理员权限，改动系统账号，等用户同意再做。
- Kiro 是否有可配置的命令沙箱，没有查证。

## 业界做法（供定位参考）

同用户下纯软件挡不住存心的程序，各家都没有正面解决，而是绕开：

- **批准来自人的物理动作**：1Password CLI 用指纹 / Touch ID 批准，一次管一个终端约 10 分钟（[Shell Plugins](https://blog.1password.com/shell-plugins)）；硬件密钥每次要人触碰。前提是人在电脑前，mp 的用户在手机上，用不了本机生物识别。
- **长期密钥不在 Agent 身边**：密钥留在 1Password App、Vault 服务器或云端，Agent 只拿短期窄权限凭据。
- **让泄露代价变小**：窄权限、短有效期、审计、可撤销。
- 方向最接近的开源项目 [secret-gate](https://github.com/johnuopini/secret-gate) 用 Telegram 在手机上批准 Agent 取密钥。

mp 对应「人的物理动作」的路径是手机 passkey，需要固定域名，列为方案的后续项。

## 决定（2026-11-21，用户）

- **按定位 A 继续**：自动审批与现有 vault 同一条边界，防手滑、误用和越界，减少打扰并留审计；不宣称能挡住存心绕过的 Agent。不建独立服务账号，不做本机专用账号实验。
- **后续升级**：固定域名后，人工确认改为手机 passkey。
- **确认链接能被 Agent 代填**：暂不修，防君子不防小人；需要时的确认码方案记在方案「后续」。
