# 已知缺口与未经实测

**简体中文** | [English](known-gaps.en.md)

## 已知缺口

- SQL Server 数据集：原 SQL 末尾带 `OPTION` 提示时，预览筛选会报错。
- SQL Server 的只读检查只在 SQL Server 2022 上测过。会写数据的函数和链接服务器拦不住，请给平台用只读账号。
- ClickHouse：用 `readonly = 1` 的账号直查时，合计会丢精度；22.9 以前的版本不能直查。
- PostgreSQL、MySQL、Oracle、Hive、Spark 的直查不能中途取消，要跑到超时才停。
- 实时直查每个模型同时只能有约 4 条连到数仓的查询（`backend/modules/data_platform/cube_driver.py` 的 `POOL_SIZE`，写在代码里；`CUBEJS_DB_MAX_POOL` 管不到直查）。几条慢查询占满之后，这个模型的其他直查按数据库类型表现不同：
  - PostgreSQL、MySQL、Oracle：取连接等 20 秒后失败，Cube 日志里是 `ResourceRequest timed out`，调用方看到查询引擎返回 HTTP 400（PostgreSQL 实测过，MySQL、Oracle 没测过）。
  - Hive、Spark（JDBC）：取连接要等 120 秒，MCP（50 秒）和 `/query`（60 秒）会先超时，调用方看到的是查询超时（没测过）。
  - ClickHouse：驱动不用这个连接池（HTTP 客户端最多 4 条连接），多出来的查询在驱动里排队，没有上面那句日志（没测过）。
  - SQL Server：也是 20 秒，但用 mssql 自己的连接池，日志文字没核对过（没测过）。
- MySQL、SQL Server 默认不分大小写，行权限的值也跟着不分大小写。
- 公司账号登录（OIDC / OAuth2）、飞书登录没有在真实的 Entra、飞书租户上走过。
- 复制对话框里「开了数据权限的模型超出上限」的提示只有中文，其他语言界面也显示中文。
- 一键体验的 Cube 不带 JDK，Hive / Spark 实时直查用不了；带 JDK 的官方 Cube 镜像只有 x86，在 Apple 芯片的 Mac 和 arm64 Linux 上没法用这两种直查。见 [部署](deployment.md)。
- Apple 芯片的 Mac 和 arm64 Linux：一键体验用到的第三方镜像都有 arm64 版本，但我们自己的三个镜像在 arm64 上的构建和运行还没实测过，也还没有发布 arm64 镜像。

### 未经实测

下面这些代码已经支持，但还没在真实环境里跑过：

- 人大金仓：连接与抽数。
- Oracle：抽数。
- Hive：抽数、实时直查。
- Spark：实时直查。
- AI 回答：还没用真实大模型完整实测，发版前只验证了没配大模型时的提示和配置流程。

