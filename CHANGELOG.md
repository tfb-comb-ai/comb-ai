# 更新记录

本文件记录梳子 AI（Comb AI）社区版每个版本的变化。版本号按[语义化版本](https://semver.org/lang/zh-CN/)编排，
`0.x` 阶段接口和配置可能在小版本之间调整，调整会写在这里。每个版本的完整说明在 `docs/releases/`。

## v0.1.0 — 2026-12-27

首次公开。这一版社区版带有：

### 数据准备

- 数据集、上传文件、物化、不可变的数据版本、工作流、脚本。
- 13 种数据库的连接与抽数：PostgreSQL、MySQL、Oracle、SQL Server、人大金仓、TiDB、ClickHouse、Doris、StarRocks、
  DuckDB、Hive、Spark、Impala。其中人大金仓、Oracle 抽数、Hive 抽数未经实测。

### 语义建模

- 语义模型（Cube Core）：维度、度量、关联、视图，指标中心。
- 语义模型实时直查 PostgreSQL、MySQL、Oracle、SQL Server、ClickHouse、Hive、Spark（Hive、Spark 的直查未经实测，要先在驱动管理页下载或上传 Hive JDBC 驱动，包里不带）。
- 预聚合目前在平台上停用：定义保留、不生效，所有查询直接读源表。

### 报表与取数

- 图表、看板、数据应用、透视表与分享。
- SQL 控制台、PostgreSQL 协议端口、个人访问令牌。

### AI

- AI 助手：问数、画图、对语义模型与报表提出修改（由人批准后生效）、记忆。
- MCP 接口：20 多个工具，分取数、SQL、报表与指标、数据工厂（只读）、修改、提议几组，按授权范围开放。
- 大模型服务商可填任意兼容 OpenAI 或 Anthropic 协议的接口地址；本地模型（如 Ollama、vLLM）还没实测。

### 权限与协作

- 空间权限；行权限、视图与字段权限（整个平台最多给 10 个语义模型开，模型总数不限，自带的演示模型不占名额）。
- 定义即代码：内置 Git、草稿 / 应用 / 撤销、提交审批。
- 公司账号登录（OIDC / OAuth2）。

商业版独有的能力、已知缺口和未经实测的部分，见 [社区版与商业版](docs/editions.md)、[已知缺口与未经实测](docs/known-gaps.md) 和 [v0.1.0 发布说明](docs/releases/v0.1.0.md)。
