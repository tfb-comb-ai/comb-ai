# 部署

**简体中文** | [English](deployment.en.md)

## 一键体验（本机试用）

要有 Docker（带 Docker Compose v2）。x86 和 arm64（含 Apple 芯片的 Mac）都有预构建的镜像，直接拉，不用在本机构建。

```bash
git clone https://github.com/tfb-comb-ai/comb-ai.git
cd comb-ai
docker compose -f docker-compose.quickstart.yml up -d
```

然后打开 <http://localhost:8080>。第一次要下载镜像（看网络），之后启动不到一分钟，跑起来约占 2 GB 内存；
起来后 scheduler 会自动建 10 个演示空间（数据集、语义模型、图表、看板），再等两分钟左右。

一键体验里有：

- 完整的一套：PostgreSQL、API、scheduler、Cube Core、Cube Store、AI 助手、前端。
- 免登录：打开页面就是管理员（`DEV_SKIP_AUTH=true`）。
- 演示数据（`DEMO_MODE=true`）。
- AI 助手要先加一个模型才能回答，别的功能不受影响。平台的出站访问默认关闭，所以先在「设置 → 平台管理 → 出站访问」里放行服务商接口地址的主机名（地址是 IP 的，填在 IP 那一栏），再到「设置 → 平台管理 → AI 服务」里加服务商和模型。
- 界面有简体中文、英文、日文、韩文、德文、法文、西班牙文、巴西葡萄牙文，在侧栏切换。
- 界面默认按星期每天换一套配色（七套，周一初芽……周日暮云）；首页顶上的山水日卡点一下可以试看那天的配色，在外观设置里可以固定选一套。

一键体验只给本机试用：端口都只绑 `127.0.0.1`，`docker-compose.quickstart.yml` 里的密钥和口令都是写死的演示值，
不要在里面填真实的数据库凭据。正式部署见下文「正式部署」。

常用的设置（写成环境变量放在命令前面）：

| 变量 | 默认 | 用途 |
| --- | --- | --- |
| `COMB_PORT` | `8080` | 网页端口 |
| `COMB_IMAGE_PREFIX` | `ghcr.io/tfb-comb-ai/comb-ai` | 三个镜像的前缀，从镜像站拉时换成镜像站的地址 |
| `COMB_VERSION` | 这一版的版本号 | 换成别的版本号就拉那一版的镜像 |
| `CUBE_IMAGE` | 官方 `cubejs/cube` 不带 JDK 的镜像 | 要用 Hive / Spark 实时直查时换成带 JDK 的镜像（见下） |

一键体验的 Cube 用官方不带 JDK 的镜像（amd64、arm64 都有），所以 **Hive / Spark 实时直查用不了**（抽数不受影响），
查询时会提示怎么换。带 JDK 的官方镜像只有 x86（amd64），在 x86 机器上要用就在命令前加上
`CUBE_IMAGE=cubejs/cube:v1.8.31-jdk@sha256:dc19265d9cc833350ecb0a5d606dab3327c272431be11db5290138f4b3f32380`。
正式部署（`docker-compose.prod.yml`）一直用带 JDK 的镜像。

停止：`docker compose -f docker-compose.quickstart.yml down`；加 `-v` 连数据一起删。

从源码构建（改了代码、或者拉不到镜像时）：多加一个文件，第一次要约 8 GB 空闲内存（最重的是前端构建），4 核机器上约 5–10 分钟：

```bash
docker compose -f docker-compose.quickstart.yml -f docker-compose.quickstart.build.yml up -d --build
```

| 变量 | 默认 | 用途 |
| --- | --- | --- |
| `PIP_INDEX_URL`、`NPM_REGISTRY` | 官方源 | 换包镜像，国内可用 `https://pypi.tuna.tsinghua.edu.cn/simple`、`https://registry.npmmirror.com` |
| `PYTHON_IMAGE`、`NODE_IMAGE`、`NGINX_IMAGE` | Docker Hub 的镜像 | 从镜像站拉基础镜像 |
| `CRAFT_GITHUB_PROXY` | 空 | 连不上 GitHub 时，下载 Office 套件网页包用的代理前缀 |

## 正式部署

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

AI 助手的账号和 schema 也用超级用户建，连到 `shuzi_metadata` 执行，SQL 见 [`assistant/README.md`](../assistant/README.md)「数据库账号」。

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

