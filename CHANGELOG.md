# 更新记录

本文件记录梳子 AI（Comb AI）社区版每个版本的变化。版本号按[语义化版本](https://semver.org/lang/zh-CN/)编排，
`0.x` 阶段接口和配置可能在小版本之间调整，调整会写在这里。每个版本的完整说明在 `docs/releases/`。

## v0.1.1 — 2026-12-29

### 安装

- 一键体验改成直接拉预构建的镜像（`ghcr.io/tfb-comb-ai/comb-ai-backend` / `-assistant` / `-web`），不再在本机构建；
  想从源码构建加 `-f docker-compose.quickstart.build.yml`。
- 每个版本同时发布 amd64 和 arm64，原生支持 Apple 芯片的 Mac 和 arm64 Linux。
- 一键体验默认的 Cube 换成不带 JDK 的官方镜像，统一以非 root 用户运行；x86 上要用 Hive / Spark 实时直查时设 `CUBE_IMAGE` 换回带 JDK 的镜像。

### 修复

- ClickHouse 实时直查：时间改按查询时区算——直接选出的 DateTime 列以前显示 UTC 钟点、时间筛选值按 UTC 读，现在都按查询时区（以前按 UTC 填的筛选要重新选，手工补过偏差的报表要改回来）；不带粒度的 Date 在非 UTC 时区早一天；老版本 ClickHouse 上在界面和 `/query` 里按边界日期筛选报错。
- 标签页：切换时丢掉已打开的页面；按空间分别保存。
- 报错看不出原因、正常写法被误拦的一批问题（ClickHouse 超内存、缺时间粒度、浏览库表报 500、`IS DISTINCT FROM` 被误拦、
  摸底直连表要求唯一键、预览地址里的 `undefined` 等）。
- 代码仓库读接口、可绑定的表两个接口提速。
- 命名环境继承生产时，部署页标出哪些模型按生产的数据权限执行（只多提示，执行不变）。

没有数据库迁移。升级方法和已知缺口见 [v0.1.1 发布说明](docs/releases/v0.1.1.md)。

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
