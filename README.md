# dsh-cloud-115

DeepSeek Harness 的 115 云仓库安全管理插件（MVP）。它不是 115 API 的另一套实现，而是在官方 `115driver` MCP 前增加一层本地安全代理。

## 当前能力

- 只读转发：搜索、目录浏览、文件信息、容量信息、下载信息等。
- 写操作：`mkdir`、移动、重命名、复制、上传、移入回收站等必须经过 `Plan → 本机批准 → Execute`。
- 计划包含 SHA-256 摘要、15 分钟有效期；移动/重命名/复制/删除还必须绑定 `stat` 快照，执行前重新校验，防止确认后目标已变化。
- 批准令牌 5 分钟有效且只能使用一次。
- JSONL 审计日志使用 SHA-256 哈希链检测历史篡改。
- `cleanRecycleBin` 永久禁用；批量操作默认上限 100；部分失败后停止，不自动回滚。
- 不读取、不复制、不记录 Cookie；115driver 直接读取自己的 0600 配置文件。

## 安全边界

115 没有跨文件事务。本项目只能记录每步结果并在失败时停止，不能承诺原子执行或完整回滚。下载和本地上传被限制在一个显式的 `local-root`。用户仍应先用测试目录和少量文件验证。

## 环境要求

- macOS / Linux
- Node.js 22+
- DeepSeek Harness `0.1.0-rc.6`
- Go 1.23.4+（当前 115driver 的 `go.mod` 要求 Go 1.23）
- 115driver CLI 与 MCP：

```bash
go install github.com/SheltonZhu/115driver/cmd/115driver@v1.3.5
go install github.com/SheltonZhu/115driver/mcp@v1.3.5
```

`go install .../mcp` 的二进制名是 `mcp`。GitHub Release 的预编译包只含 `115driver` CLI，不含 MCP。

## 本地开发与验证

```bash
npm install
npm run check
npm test
npm run build
npm link
```

首次登录（凭证只保存在 `~/.115driver/config.toml`）：

```bash
115driver login
```

建议先创建受控下载目录，并显式设置路径：

```bash
mkdir -p "$HOME/Downloads/dsh-cloud-115"
export DSH_CLOUD_115_DRIVER_COMMAND="$(go env GOPATH)/bin/mcp"
export DSH_CLOUD_115_LOCAL_ROOT="$HOME/Downloads/dsh-cloud-115"
```

可选配置：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `DSH_CLOUD_115_DATA_DIR` | `~/.dsh-cloud-115` | 计划与审计日志 |
| `DSH_CLOUD_115_DRIVER_COMMAND` | `mcp` | 115driver MCP 绝对路径更可靠 |
| `DSH_CLOUD_115_LOCAL_ROOT` | `~/Downloads/dsh-cloud-115` | 下载及本地上传边界 |
| `DRIVER115_CONFIG` | `~/.115driver/config.toml` | 115driver 配置文件 |
| `DRIVER115_PROFILE` | `main` | 115driver Profile |
| `DSH_CLOUD_115_MAX_OPERATIONS` | `100` | 单计划操作上限 |

不要设置 `DRIVER115_COOKIE`，也不要把 Cookie 放到命令行或 Harness 配置中。

## 安装到 DeepSeek Harness

先完成 `npm run build && npm link`，再在已安装 `@deepseek-ai/dsh@0.1.0-rc.6` 的项目中执行：

```bash
DSH_HOME="/你的/DSH_HOME" dsh plugin --profile web add -w "file:/Users/linck/Documents/ChatGPT/115"
DSH_HOME="/你的/DSH_HOME" dsh --profile web --dump-config
```

`-w` 是当前内置 pnpm 在 Profile workspace 根目录安装本地 Bundle 所需的参数。在输出中确认存在 `id: 115-cloud-warehouse`，再启动 Web UI。面向 Web UI 必须使用 `web` Profile，不是技术初稿里的 `default`。

插件通过 `/usr/bin/env dsh-cloud-115 serve` 启动代理，所以 Harness 进程的 `PATH` 必须能找到 `npm link` 生成的命令。生产发布时应将本包发布/安装为固定版本，不要跟随 `latest`。

## 使用流程

只读请求可直接执行，例如“搜索文件名包含 Coherent 的文件”。写请求只会先返回计划：

```text
dsh-cloud-115 approve <plan-id> <plan-digest>
```

用户核对操作后在本机终端运行该命令，把输出的一次性 `approvalToken` 交给当前会话，Agent 才能调用执行工具。批准命令本身不会访问 115。

验证审计链：

```bash
dsh-cloud-115 audit-verify
```

## MVP 未包含

- PDF/Office 内容提取、FTS5、向量检索、RAG
- Web 文件管理面板
- 自动分类和无人值守整理
- 自动补偿/回滚
- 清空回收站

## 官方契约依据

- [DeepSeek Harness CLI/Profile/Bundle](https://github.com/deepseek-ai/deepseek-harness/blob/47f943859bef60e4160492346772ded9b24f765a/apps/cli/README.md)
- [DeepSeek Harness MCP Client](https://github.com/deepseek-ai/deepseek-harness/blob/47f943859bef60e4160492346772ded9b24f765a/packages/mcp/mcp-client/README.md)
- [115driver MCP 入口与参数](https://github.com/SheltonZhu/115driver/blob/ee51a66722db8301dad9a52651f12da602def5aa/mcp/main.go)
- [115driver MCP 工具注册](https://github.com/SheltonZhu/115driver/blob/ee51a66722db8301dad9a52651f12da602def5aa/mcp/server/server.go)
