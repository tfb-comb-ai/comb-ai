# 梳子 AI（Comb AI）

**简体中文** | [English](README.en.md)

**以语言模型为核心的企业数据平台。**

把多个上游数据源整理成不可变的版本化数据集，在语义层上定义维度、度量和视图，
让图表、看板、数据应用、SQL 和 AI 助手按统一口径取数。官网 [comb-ai.top](https://comb-ai.top)。

> 本仓库是社区版，以 [AGPL-3.0](LICENSE) 发布。商业版功能不在本仓库中（见下文「社区版与商业版」）。

![演示空间的销售经营总览看板](.github/assets/hero.png)

<details>
<summary>查看语义模型与模型调用页面</summary>

演示模型「商品销售与退款」的销售经营视图，包含维度和度量：

![演示模型的维度与度量](.github/assets/model.png)

模型调用页的 PG 示例，令牌从环境变量读取：

![模型调用页的 PG 接入示例](.github/assets/access.png)

</details>

## 一键体验

要有 Docker（带 Docker Compose v2）；第一次构建要约 8 GB 空闲内存（最重的是前端构建）。

```bash
git clone https://github.com/tfb-comb-ai/comb-ai.git
cd comb-ai
docker compose -f docker-compose.quickstart.yml up -d --build
```

然后打开 <http://localhost:8080>。第一次构建在 4 核机器上约 5–10 分钟（看网络），之后启动不到一分钟，跑起来约占 2 GB 内存；
起来后 scheduler 会自动建 10 个演示空间（数据集、语义模型、图表、看板），再等两分钟左右。

一键体验里有：

- 完整的一套：PostgreSQL、API、scheduler、Cube Core、Cube Store、AI 助手、前端。
- 免登录：打开页面就是管理员（`DEV_SKIP_AUTH=true`）。
- 演示数据（`DEMO_MODE=true`）。
- AI 助手要先加一个模型才能回答，别的功能不受影响。平台的出站访问默认关闭，所以先在「设置 → 平台管理 → 出站访问」里放行服务商接口地址的主机名（地址是 IP 的，填在 IP 那一栏），再到「设置 → 平台管理 → AI 服务」里加服务商和模型。
- 界面有简体中文、英文、日文、韩文、德文、法文、西班牙文、巴西葡萄牙文，在侧栏切换。
- 界面默认按星期每天换一套配色（七套，周一初芽……周日暮云）；首页顶上的山水日卡点一下可以试看那天的配色，在外观设置里可以固定选一套。

一键体验只给本机试用：端口都只绑 `127.0.0.1`，`docker-compose.quickstart.yml` 里的密钥和口令都是写死的演示值，
不要在里面填真实的数据库凭据。正式部署见下文「部署」。

常用的设置（写成环境变量放在命令前面）：

| 变量 | 默认 | 用途 |
| --- | --- | --- |
| `COMB_PORT` | `8080` | 网页端口 |
| `PIP_INDEX_URL`、`NPM_REGISTRY` | 官方源 | 换包镜像，国内可用 `https://pypi.tuna.tsinghua.edu.cn/simple`、`https://registry.npmmirror.com` |
| `PYTHON_IMAGE`、`NODE_IMAGE`、`NGINX_IMAGE` | Docker Hub 的镜像 | 从镜像站拉基础镜像 |
| `CRAFT_GITHUB_PROXY` | 空 | 连不上 GitHub 时，下载 Office 套件网页包用的代理前缀 |

停止：`docker compose -f docker-compose.quickstart.yml down`；加 `-v` 连数据一起删。

## 架构概览

```
上游数据源（数据库 / 接口 / 上传文件）
   → scheduler：拉取、合并成不可变的版本化 Parquet，发布 PostgreSQL 查询副本
   → Cube Core：语义计算（维度、度量、视图、行权限）
   → API：取数、报表、AI 助手的工具
   → 前端：数据工厂、语义模型、报表（Lightdash）、AI 工作台
```

![架构概览](.github/assets/architecture.zh.png)

- **控制平面 / 数据平面分离**：PostgreSQL 存配置、版本注册表、任务队列和审计；数据存为
  `data/<数据集>/<版本>/*.parquet`，发布后不可变。scheduler 是数据平面唯一的写者，API 只读。
- **三层概念**：物理资产（数据源 / 工作流 / 数据集 / 版本）→ 语义建模（Cube / 维度 / 度量 / 关联 / 视图）
  → 业务消费（视角 / 指标 / 报表）。
- **行权限只有一个执行点**：`cube/cube.js` 的 `queryRewrite`。经语义模型取数的所有入口
  （报表、开放 API、PostgreSQL 协议端口、AI 助手）都经过它。
- **定义即代码**：数据集、语义模型、报表、工作流的定义存在每个空间自己的内置 Git 仓库里，
  保存、审批、上线都经同一条路径。

| 目录 | 内容 |
| --- | --- |
| `backend/` | FastAPI 后端（`apps/api`）与调度器（`apps/scheduler`）；`contracts/` 是纯 pydantic 契约，前端类型由它生成 |
| `frontend/` | Next.js 前端（静态导出）；`lightdash/` 是引入的上游报表层，改动走 `adapter/` |
| `assistant/` | AI 助手服务（独立的 FastAPI 进程，经平台的 MCP 与大模型网关工作） |
| `cube/` | Cube Core 的配置（`cube.js`）与编排 |
| `docker/` | 开发库、生产编排用到的镜像与配置 |

## 开发环境

环境：Python 3.12、Node 22、PostgreSQL 16（或 Docker，用来起本地开发库和 Cube）。

```bash
make install                 # 后端 / 助手建 .venv，前端装 node_modules
make db-up                   # 没有现成的 PostgreSQL 时起一个本地容器（打印 DATABASE_URL）
cp backend/.env.example backend/.env
# 把 DATABASE_URL 填进 backend/.env，再生成加密密钥填 SECRET_ENCRYPTION_KEY：
backend/.venv/bin/python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
# JWT_SIGNING_KEYS 不用手填：make migrate / make dev 发现是占位值会生成一个写回；
# 缺失、占位或短于 32 字节时后端拒绝启动（自己生成：openssl rand -hex 32）
make migrate                 # 建表
make dev                     # 后端 :8000 + 前端 :5173
```

语义查询需要 Cube Core，配置方法见 [`cube/README.md`](cube/README.md)。`DEV_SKIP_AUTH=true`
时跳过登录，没有身份提供方也能把链路跑通。

常用命令（`make help` 列全部）：

```bash
make test       # 后端（真 PostgreSQL）+ 前端 + 助手的测试
make check      # lint + 类型 + 模块依赖方向 + 前后端契约同步
make fmt        # 格式化
make sync-types # 改了后端契约（backend/contracts）之后重新生成前端类型
```

## 部署

生产部署用 `docker-compose.prod.yml` 与 `production.env.example`，连接已有的 PostgreSQL（库和账号要先建好，部署不建库）：

```sql
-- 用超级用户执行一次，口令换成自己的。角色名、库名可以换，只用小写字母、数字、下划线，
-- 和 production.env 里填的一致；两个库不能是同一个
CREATE ROLE shuzi_meta   LOGIN PASSWORD '...';   -- METADATA_USER：元数据库的所有者，迁移在这里建表
CREATE ROLE shuzi_writer LOGIN PASSWORD '...';   -- CUBE_WRITER_USER：调度器往查询副本库写数据
CREATE ROLE shuzi_reader LOGIN PASSWORD '...';   -- CUBE_READER_USER：Cube 只读；表的 SELECT 由写账号发布时授予
CREATE DATABASE shuzi_metadata  OWNER shuzi_meta;
CREATE DATABASE shuzi_snapshots OWNER shuzi_writer;
REVOKE ALL ON DATABASE shuzi_metadata, shuzi_snapshots FROM PUBLIC;
GRANT CONNECT ON DATABASE shuzi_snapshots TO shuzi_reader;
```

AI 助手的账号和 schema 也用超级用户建，连到 `shuzi_metadata` 执行，SQL 见 [`assistant/README.md`](assistant/README.md)「数据库账号」。

```bash
make production-config-init     # 生成权限 600 的 production.env，按里面的注释填数据库地址和账号
bash scripts/deploy.sh          # 生成运行配置（密钥留空会自动生成）→ 构建镜像 → 迁移 → 启动 → 验收
```

**首个管理员**：生产环境没有自助注册，第一个账号从命令行开（口令从终端读，至少 8 位）：

```bash
docker compose --project-name shuzi --env-file cube/.env -f docker-compose.prod.yml \
  exec api python scripts/create_admin.py admin --email admin@example.com
```

然后打开 `http://<服务器>:5175`（`production.env` 的 `WEB_PORT`），用登录码 `admin`（或填的邮箱）和刚设的口令登录。
`WEB_PORT` 在所有网卡上监听、是明文 HTTP：对外开放前用云安全组限制来源，或在 DOCKER-USER 链里写规则（ufw 挡不住 Docker 发布的端口；规则按容器端口 80 写，或用 conntrack 的 `--ctorigdstport <WEB_PORT>`，按 `WEB_PORT` 直接写匹配不到），或在前面放 HTTPS 反向代理并挡住这个端口。
同一条命令对已有账号会把它提升为管理员并重置口令，忘了口令时也用它。登录后可在「设置」里接 SSO、加别的账号。

生产环境**不能开 `DEV_SKIP_AUTH`**（打开即免登录、人人是管理员）：生成的配置里固定为 `false`，`deploy.sh` 发现没关会停止部署。

## 社区版与商业版

下表写的是当前代码的实际情况。

| 能力 | 社区版 | 商业版 |
| --- | --- | --- |
| 数据集、上传、物化、版本、工作流、脚本 | ✓ | ✓ |
| 语义模型（Cube）、视图、指标中心 | ✓ | ✓ |
| 报表（图表、看板、数据应用、透视表）与分享 | ✓ | ✓ |
| SQL 控制台、PostgreSQL 协议端口、MCP、个人访问令牌 | ✓ | ✓ |
| 空间权限 | ✓ | ✓ |
| 行权限、视图与字段权限 | ✓，整个平台最多 10 个模型（自带的演示模型不占名额） | ✓，不限 |
| 内置 Git、草稿 / 应用 / 撤销、提交审批 | ✓ | ✓ |
| AI 助手（问数、画图、改模型与报表的提议、记忆） | ✓ | ✓ |
| 公司账号登录（OIDC / OAuth2）、手动加成员、手动设直属上级 | ✓ | ✓ |
| 目录同步（从公司目录导入与核对、SSO 组同步、加成员时查目录开通账号、自动同步直属上级） | | ✓ |
| 数据库连接与抽数（PostgreSQL、MySQL、Oracle（抽数未经实测）、SQL Server、人大金仓（未经实测）、TiDB（已实测 v8.5.1）、ClickHouse、Doris、StarRocks（已实测 3.5.4）、DuckDB、Hive（抽数未经实测）、Spark、Impala） | ✓ | ✓ |
| 语义模型实时直查 PostgreSQL、MySQL、Oracle、SQL Server、ClickHouse、Hive（未经实测）、Spark（未经实测）（Hive、Spark 要先在驱动管理页下载或上传 Hive JDBC 驱动，包里不带） | ✓ | ✓ |
| 语义模型实时直查 Impala、Doris | | ✓ |
| 随安装包带 Impala 官方 JDBC 驱动（只有实时直查用得到） | | ✓ |
| 租户 | 单租户 | 多租户 |
| Cube | 单实例（可滚动重启、升级） | 多机集群 |
| 外部 Git（镜像 / 上游）、租户自有对象存储 | | ✓ |
| 查询性能分析与监控 | | ✓ |
| 高阶在线 Office、报表中心按用户组的受众 | | ✓ |
| AI 助手用量统计 | ✓ | ✓ |
| 助手管理（对话审阅、成员记忆、评测、工具统计） | | ✓ |

社区代码（`backend/contracts`、`core`、`db`、`modules`、`apps`，前端除 `ee/` 之外的部分，助手除 `ee/` 之外的部分）
不依赖任何商业代码。本仓库的 CI 在只有空壳 `ee` 的树上跑后端、前端和助手的测试。

- `backend/ee`、`frontend/ee` 在本仓库里是空壳（助手的 `shuzi_assistant/ee` 不在本仓库里），商业版在这里登记自己的功能
  （查询性能分析、高阶在线 Office、Cube 集群管理、外部 Git、自有对象存储、目录同步、门户增强、助手管理审阅等）。
- 社区代码只经 `core.edition` 询问某个功能是否可用；入口没有授权时返回 `LICENSE_REQUIRED`。
- 不能实时直查的数据库照样能连、能抽数。只有商业版才能直查的 Impala、Doris，在社区版里打开直连、绑模型、查询都由服务端拒绝，
  返回 `LICENSE_REQUIRED`；上面两行直查都没列到的数据库，哪个版本都不支持直查。
- 行权限、视图与字段权限在社区版里完整可用，整个平台最多给 10 个语义模型开，自带的演示模型不占名额；商业版不限数量。
- AGPL 允许修改：开放代码里的授权判断可以删掉，这是合法的。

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

### 未经实测

下面这些代码已经支持，但还没在真实环境里跑过：

- 人大金仓：连接与抽数。
- Oracle：抽数。
- Hive：抽数、实时直查。
- Spark：实时直查。
- AI 回答：还没用真实大模型完整实测，发版前只验证了没配大模型时的提示和配置流程。

## 参与贡献

见 [CONTRIBUTING.md](CONTRIBUTING.md)；安全问题请按 [SECURITY.md](SECURITY.md) 私下报告。
第三方组件与许可证见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
