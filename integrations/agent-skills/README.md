# 梳子 AI 的对外 Skill 包（源文件已搬走）

技能源文件现在在 **`backend/agent_skills/`**（唯一一份；放进后端目录是为了进后端镜像，平台按当前地址现打接入包）。
这个目录只留作 `make agent-skills` 的产物目录（`dist/`，不进 git）。

给接入了梳子 AI MCP（`https://<平台地址>/api/v1/mcp`）的 AI 客户端用的五份技能（Agent Skills 的 `SKILL.md` 格式）：

| 技能 | 用途 |
| --- | --- |
| `shuzi-explore-model` | 找语义模型、看度量和维度、数据范围和真实取值 |
| `shuzi-run-query` | 查数、筛选、两期对比与归因（`cube_query` / `cube_compare`） |
| `shuzi-find-report` | 找已有图表 / 看板并按同样的口径取数 |
| `shuzi-edit-model` | 改 / 新建语义模型、数据集：存暂存 → 检查 → 用户确认 → 应用 |
| `shuzi-edit-report` | 改图表、看板：存草稿 → 用户确认 → 应用 |

怎么拿：

- **平台里直接下载（推荐）**：个人设置 →「接入 AI 客户端」，按豆包工作 / Claude 网页与桌面版 / Claude Code 各下载一个接入包
  （技能 + 连接器配置 + 图标，地址已填好）；接口是 `GET /api/v1/integrations/ai-clients/package?client=doubao|claude|claude-code`。
- 离线打包：仓库根目录 `make agent-skills`，每个技能一个 zip（zip 里顶层是技能目录），产物在 `integrations/agent-skills/dist/`。
- 装到 Claude Code / Codex：把 `backend/agent_skills/` 下的技能目录复制到 `~/.claude/skills/`（Codex：`~/.codex/skills/`）。

打包规则（frontmatter 核对、固定时间戳）在 `backend/modules/governance/agent_skills.py`。
用法详见应用内帮助《MCP》（`frontend/public/docs-content/*/access/mcp.md`）。随社区版以 AGPL-3.0 发布（根目录 `LICENSE`）。
