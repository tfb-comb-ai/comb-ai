# AI 工具说明用词表

写给大模型看的文字（平台 MCP 工具、助手本地工具、Office MCP 工具的说明与参数说明，MCP 握手 `instructions`）
**一律英文**；系统提示词、技能正文可以中文。两边说同一样东西时照这张表用词，一个东西只有一个叫法。

说明的结构统一为：做什么 → 什么时候用（什么时候别用、改用哪个）→ 返回什么 → 常见错误。
只对平台里的助手成立的话（提议、页面上下文、`make_chart`、`query_id`、对话绑定的空间）写进助手提示词，不写进外部客户端也看得到的说明。
工具结果里的固定提示文字、MCP 工具的报错同样英文（2026-12-09 起）；数据本身（指标名、口径、显示名、用户写的内容）原样。
「不要用」列里的词不许出现在平台 MCP 的工具说明、参数说明和握手 `instructions` 里（`backend/tests/test_mcp_tool_schemas.py` 读这一列核对，词写在反引号里）。

| 中文 | 英文 | 不要用 | 说明 |
|---|---|---|---|
| 语义模型 | semantic model（简称 model） | `semantic layer model`、`cube model` | 「模型」只指语义模型；AI 的叫 LLM，不叫 model |
| 模型编号 | model id（`model_id`） |  |  |
| 视图 | view |  | 取数只经视图 |
| 成员 | member |  | 写成 `view.member` |
| 度量 | measure | `metric field` | 语义模型里的聚合字段 |
| 维度 / 时间维度 | dimension / time dimension |  |  |
| 粒度 | granularity |  | day / week / month / quarter / year |
| 筛选 | filter |  |  |
| 指标 | metric | `KPI` | **只指指标目录里登记的条目**；没登记的叫 measure |
| 指标目录 | metric catalog |  |  |
| 标准口径 | standard definition | `official definition`、`standard caliber` | 已认证指标的口径 |
| 口径（统计口径） | definition | `caliber` | 业务定义是 description，使用注意是 usage notes |
| 已认证 / 待复核 / 草稿 / 已废弃（指标状态） | certified / review / draft / deprecated |  | 枚举值原样 |
| 编码 | code |  | 用户起的名字，在空间内唯一 |
| 编号 | id |  | 内部标识；网址、引用用它 |
| 空间 | space | `workspace` | 个人空间 personal space |
| 数据表（表资产） | table | `table asset` | 上传或落地的物理表 |
| 数据集 | dataset |  |  |
| 工作流 | workflow |  |  |
| 报表 | report |  | 图表 chart、看板 dashboard、数据应用 data app |
| 线上版本 | live version | `online version`、`production version` | 生产环境已部署的那一版 |
| 编辑暂存 | stash | `edit stash`、`staging area` | 编辑页里还没应用的修改，每人每资源一份 |
| 草稿 | draft |  | 我的草稿（一份变更） |
| 应用 | apply | `put live` | 把一处修改上线（编辑页的「应用」） |
| 发布 | publish |  | 草稿整体上线 |
| 提交审批 | submit for approval | `submit for review` | 开了审批的空间里「应用」变成它 |
| 提议 | propose |  | 只有平台里的助手：卡片上由用户批准 |
| 行权限 | row permissions | `row policy`、`row-level security`、`RLS` | 管看得到哪些行 |
| 访问组 | access group | `permission group` | 管看得到哪些视图、字段 |
| 数据截至 | data as of（`data_as_of`） |  |  |
| 只读 | read-only |  |  |
| 数据行 | data rows |  |  |
