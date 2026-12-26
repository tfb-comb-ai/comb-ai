# 使用已有 PostgreSQL

本目录的 Compose 部署 Cube API、独立 refresh worker 和 Cube Store，不创建 PostgreSQL。填写的 PostgreSQL 地址必须能从 Cube 容器访问，不能使用表示容器自身的 `127.0.0.1`。

## 环境变量部署

按 `.env.example` 补充 `cube/.env`，保留已有服务密钥；使用：

```bash
docker compose --env-file cube/.env -f cube/compose.yml config --quiet
docker compose --env-file cube/.env -f cube/compose.yml up -d
```

## 配置文件

用 `docker-compose.prod.yml` 生产部署时，`backend/.env`、`cube/.env`、`cube/api.env`、`cube/scheduler.env` 都由
`production.env` 生成（`make production-config` 或 `scripts/deploy.sh`），不用手写。不走这条路（开发栈、单独部署 Cube）时手工准备：

- `api.env`：API 连 Cube 的配置（`CUBE_URL`、`CUBEJS_API_SECRET`，可选 `SHUZI_API_HOST`），不需要数据库密码。第一次装时从
  `api.env.example` 复制后填写；`scripts/devstack.sh` 启动 API 时加载它。之后要保留，已有文件不要用示例覆盖（里面的密钥要和 Cube 一致）。
- `scheduler.env`：参考 `scheduler.env.example`，填写同一个 PG 库的写入连接串，以及 Cube 的只读角色名。
- `cube.js`：不用修改，使用 PostgreSQL 只读驱动、模型/刷新上下文回调和可信快照过滤。
- `.env` / `.env.example`：环境变量版 `compose.yml` 的配置与模板。不要覆盖已有密钥。
- `init-snapshots.sh`：仅仓库根 `docker-compose.yml` 的全栈自建 PG 方案引用；已有 PG 不用它，不要对新库直接执行。

模型由 `cube.js` 动态向后端获取，不依赖磁盘 model 目录。

新库权限需按实际角色准备：scheduler 的 writer 需要连接、创建 schema 及写入其对象，并能向 reader 授权；Cube reader 需要连接及已发布 schema 的 USAGE / 表 SELECT，默认只读。scheduler 发布时会授予读者快照读取权限。不要让 Cube 使用管理员账号。

`compose.yml` 单独部署 Cube 时，Cube 要能经 `shuzi-cube_default` 网络访问后端（别名 `shuzi-api`，模型 API 地址为 `http://shuzi-api:8000/api/v1`）。这张网络声明为外部网络（由 compose 自己建的默认网络会在重建 Cube 时被拆掉，接在上面的后端随之断开），在 Docker 宿主机上建一次并接上后端所在的容器：

```bash
docker network create shuzi-cube_default
docker network connect --alias shuzi-api shuzi-cube_default <后端容器名>
```

改连接串之后要由 scheduler 重新发布快照并重新验证模型，改连接串本身不等于迁移完成。
# 分区查询副本

控制库升级到 `0065_cube_snapshot_tables` 后，scheduler 只使用分区查询存储。
保持单实例写入。

V2 在每个资产的稳定分析 schema 中使用类型版本化父表和内容寻址 LIST 分区。
相同 Parquet 文件复用分区；有变化的表仍整表 COPY，不是 CDC。
旧业务配置和旧布局不迁移。

金额仍走 PostgreSQL NUMERIC → Cube JSON `/load`。PG 端口（Cube SQL API，`CUBEJS_PG_SQL_PORT=15432`）已开放：用户名 = 语义模型 ID，密码 = 个人访问令牌，登录与每次查询都回调后端（`/internal/cube/sql-auth`、`/sql-session`）；SQL 通道把 cube 编译成不公开、只留视图。端口映射在 `CUBE_BIND_HOST` 上，**不支持 SSL**，只在内网开放。`/query/sql` 仅编译预览。Cube Store 负责缓存、队列和外部 rollup；进 rollup 的度量在发布时转浮点（Cube Store 的 decimal 是 int64×10^5，大额会回绕成负数），min/max 写成表达式则在发布边界拒绝。
Parquet 仍参与准备、校验和归档，不可直接删除。
详细方案见 V2 架构与文件清单。

## 集群：多台机器与版本（2026-10-10）

管理都在**平台设置 → 系统运行 → 语义服务器**的"集群与机器"里。

- **默认集群**：现有 compose 那一套就是主节点（机器 id `local`），本机 `cube-agent` 用独立 `CUBE_AGENT_SECRET`
  注册。Compose 先运行 `cube-runtime-init`，把共享运行卷设为 `root:1001`、`2770`，随后才启动
  Cube、刷新进程、Cube Store 和代理；已有卷也会初始化。远程密钥文件仍是 `1001:1001`、`0600`。
  启动脚本无法写运行记录时立即失败，部署必须验收本轮三个服务的实际心跳、版本和重启号，
  容器在运行或 `/readyz` 成功不能代替这些检查。后端按库里**在线、未摘除**的 Cube API 分流（仍按模型哈希固定到一台，连不上
  换下一台）；一台都没有时退回 `CUBE_URLS`，升级过程中查询不断。
- **添加远程机器**：要三样东西，缺了页面不发令牌并说明缺什么——
  - `CUBE_AGENT_SECRET`（本机代理的身份）、`CUBE_NODE_DB_URL`（远程机器连快照库的只读连接）、
    `CUBE_IMAGE_MIRROR`（镜像站）：**部署时自动补**（`scripts/deploy.sh` 调 `scripts/cube_cluster_env.py`，
    缺失或空的代理密钥会补齐，已有非空值不轮换；密钥不一致或补齐失败会阻止部署）。快照库地址是本机回环或 compose 服务名时推不出来，要在 `cube/api.env`
    手填远程机器可达的地址；快照库的 `pg_hba.conf` / 防火墙也要放行远程机器连只读账号。
  - 平台地址（远程机器回调平台用）：在"添加机器"对话框里设，默认是你打开平台的地址
    （nginx 把 `/api` 转给后端）；也可用环境变量 `SHUZI_PUBLIC_API_URL`，页面设置优先。

  然后选角色得到一条加入命令，在新机器上执行即可：它只带平台地址、令牌、镜像站和本机内网地址，
  下载节点 compose 后起配置代理和 Cube；代理用令牌换回内部密钥、快照库连接、主节点 Cube Store
  地址，写进只有 Cube 能读的 `secrets.env`。令牌可作废，作废后那台机器的心跳与拉配置一律拒绝、
  5 秒内退出分流。
- **内网要求**：扩展节点要连主节点的 Cube Store（3030）和快照库，平台要连各节点的 Cube API。
  **Cube Store 没有认证**，默认只发布到本机回环的随机端口；要加扩展节点时在生产统一配置
  `production.env`（没用它时直接写 `cube/.env`）设 `CUBESTORE_BIND_HOST=<主节点内网地址>`、
  `CUBESTORE_PORT=3030`、`CUBESTORE_NODE_ADDRESS=<主节点内网地址>:3030`，下次部署生效，并用主机
  防火墙只放行集群内网。
  PG 端口（15432）同样不支持 SSL，只在内网开放；"模型访问"页会列出所有在线机器。
- **镜像**：远程机器只多一个自有镜像 `shuzi-cube-agent`（配置代理，带 `cube.js`、启动脚本，启动时铺进
  共享卷）；Cube 与 Cube Store 用版本清单里按摘要固定的官方镜像。代理镜像由 `scripts/push_images.sh`
  和平台**同一个提交**一起推进内网 Harbor（`<IMAGE_REGISTRY>/shuzi-cube-agent:<提交前 12 位>`），
  `scripts/deploy.sh` 把这个地址交给平台（`CUBE_AGENT_IMAGE`），“添加机器”给出的加入命令就带上
  `SHUZI_AGENT_IMAGE=<它>`。平台没拿到这个地址（没配 `IMAGE_REGISTRY`、在部署机上构建）时不发加入令牌；
  要手动指定就在 `cube/.env` 里写 `CUBE_AGENT_IMAGE=…` 再发布一次。远程机器要能 `docker login` 那个
  Harbor（http 的 Harbor 还要在它的 Docker 里配 insecure-registries），或离线 `docker save` /
  `docker load` 后照加入命令里的镜像名执行（离线时换 Cube 版本也要先 `docker load` 对应的官方镜像）。
  以前代理镜像推 GHCR 的 `latest`，2026-11-04 起镜像只经内网 Harbor。**远程机器的 `cube.js` 来自代理镜像**：
  启动脚本记下 Cube 启动时读到的 `cube.js` 摘要，和本机主节点不一致的机器**自动退出分流**（页面
  标"cube.js 不一致"）——改了 `cube.js` 发布后，远程机器重新执行加入命令换新代理镜像并重启 Cube。
- **滚动重启**：逐台摘除 → 等 30 秒在途查询收尾 → 重启 → 等就绪 → 恢复。某台 2 分钟没恢复就停在
  这台（保持摘除），其余不动。主节点的 Cube Store 与刷新进程不参与，单独重启。
- **升级 / 回滚**：可选版本 = `backend/modules/cube_gateway/versions.yml` 里验证过的 + Cube 官方
  正式发布（[cube-js/cube releases](https://github.com/cube-js/cube/releases)，调度器每 6 小时同步，
  页面上也能刷新；选中版本显示官方更新内容）。要在 系统设置 → 出站访问 放行 `api.github.com`
  （同步发布）和镜像仓库（配了 `CUBE_IMAGE_MIRROR` 就是镜像站，否则 `registry-1.docker.io`、
  `auth.docker.io`，升级时解析镜像摘要）。官方版本没在本平台验证过，标"未验证"：镜像在发起升级时
  按摘要固定，行为开关与参数目录沿用最近的清单版本；与版本绑定的行为差异（如视图普通时间维度多转
  一次时区）按"处理这条查询的实例的版本"生效。
  生产机无法访问 Docker Hub 时，在 `production.env` 的 `CUBE_IMAGE`、`CUBESTORE_IMAGE` 填写可达的
  镜像站地址并保留当前 Compose 固定的摘要，经统一配置脚本应用后运行 `cube_cluster_env.py`，
  重建 API 加载镜像站配置，再发起升级。已有 `CUBE_IMAGE_MIRROR` 不自动覆盖，更换镜像站时须核对它。
  拉到新镜像前保持原服务运行；升级目标由平台记录提供，部署按目标摘要选镜像，不使用浮动 `latest`。
  页面上选目标版本即发起：先在一台 API 上试点，编译所有已发布模型并与旧版本逐行比对示例查询
  （有时间维度的再按 Asia/Shanghai 时区比一条，时区处理变了能看出来），
  通过后逐台换。页面选择目标版本后点击“部署发布”，直接升级当前平台连接的环境。
  远程机器由代理换镜像；本机由独立宿主服务先部署 API，试点通过后部署刷新进程与 Cube Store。
  三个服务回报新版本、API 就绪后任务才完成。API 和配置代理均不取得 Docker 权限。
  拉取后会重新检查任务，取消或目标变化则停止启动；失败时请求回退旧版本并保持摘除，
  须检查真实运行版本和就绪状态后再恢复分流（页面上是“恢复分流”按钮，摘除着的实例在页头有提示条）；
  只有一台 Cube API 时，退回旧版本、就绪后自动恢复分流，升级前还会先在旧版本上跑一遍示例查询供比对。
  试点每条示例查询最多等 300 秒（新实例冷启动，数仓直连模型第一条查询本来就慢），报错写明原因与耗时。升级 Cube 不改变模型身份，
  已发布模型不用重新发布。页面上"重启"某个服务会让所有机器上的它同时重启；只重启 API 用
  "滚动重启"。
  默认版本 1.8.31（2026-11-21 整版本验证）。普通日期维度的补偿按实际实例版本处理：1.7.8 撤回两次时区转换，1.7.32 起撤回一次（1.8.31 实测仍是一次），
  查询返回和试点比较共用规则；UTC 与带粒度的时间维度不参与。切换点依据
  [Cube 官方修复 #11712](https://github.com/cube-js/cube/pull/11712)，1.7.32 清单项仅声明兼容边界，
  标为未验证；1.7.50 清单项标为试用，部署后仍需按生产查询核验。
- **日志**：`cube.js` 的 logger 钩子把引擎事件按白名单脱敏后批量回传 `SHUZI_MODEL_API_URL/internal/cube/logs`
  （只带成员名、运算符、耗时，不带筛选值与安全上下文）；系统设置 → 系统状态里看，保留天数可配。
  Cube 容器的标准输出不变。

### 登记版本和实际不一致

早先的全新安装把默认集群的目标版本登记成 `1.7.8`（迁移 `0109` 写死的），本机实例又因为
`docker-compose.yml` 的 `cube-agent` 缺 `SHUZI_NODE_SERVICES` 登记不上地址，平台于是按 1.7.8
处理查询（不带粒度的时间字段偏 8 小时、“按访问组控制视图”被拦），之后再跑 `scripts/deploy.sh`
还会把 Cube 降到 1.7.8（现在部署脚本遇到降级会停下）。新装的不再有这个问题，已经装错的环境不会自动改，
先确认机器上实际跑的版本（`docker compose exec cube cat /cube/node_modules/@cubejs-backend/server/package.json | grep '"version"'`，
或 `cube/.env` 的 `CUBE_VERSION`），再在平台库里改成它（下面以 1.8.31 为例）：

```sql
UPDATE cube_cluster SET target_version = '1.8.31', revision = revision + 1 WHERE id = 'default';
-- 只改本机节点的实例；远程机器若确实停在 1.7.8 别一起改
UPDATE cube_instance SET target_version = '1.8.31'
 WHERE target_version = '1.7.8'
   AND node_id IN (SELECT id FROM cube_node WHERE cluster_id = 'default' AND role = 'primary');
```

然后更新代码（带上 `SHUZI_NODE_SERVICES`）重新部署，在“集群与机器”里看到本机实例带地址和版本就对了。

## 行权限（必须和后端一起升级）

`cube.js` 的 `queryRewrite` 是行权限的**唯一执行点**：
每个查询都回调后端 `GET {SHUZI_MODEL_API_URL}/internal/cube/row-filter` 要决定，拿不到决定就拒绝查询。
所以**升级顺序是先后端、后 Cube**：

- 只升级了后端、Cube 还跑着旧的 `cube.js`：旧配置不回调，**所有查询都不受行权限限制**——不会报错，
  只是静默放行。升级后端之后必须紧接着用新的 `cube.js` 重启所有 Cube 实例（API 与 refresh worker）。
- 先升级了 Cube、后端还是旧的：后端没有这个接口，回调 404，**所有查询都被拒绝**（安全的一边，但会停服）。

验证：用一个权限表里只有部分值的账号打开受限模型的报表，看到的应当只是那部分；
或者跑 `CUBE_ROW_POLICY_LIVE=1 CUBE_SERVER_DIR=… pytest backend/tests/test_row_policy_live.py`。

## 数仓直连（Hive / Spark / Impala / Doris）

- 镜像必须是 `-jdk` 版（JDBC 驱动要 JVM）。驱动在「设置 → 驱动」里一键下载或上传：平台存放，各机器的配置代理拉到共享卷的
  `/runtime/jars/`，滚动重启后生效。Hive、Spark、Impala 默认共用 Hive JDBC；装了 Cloudera Impala JDBC 后
  Impala 改用它。
- 连接在平台「数据源连接」里建，打开「允许语义模型直连」。Cube 通过 `/internal/cube/datasource/<名字>` 拿配置，
  下发前过全局出站策略：数仓主机要先加进「系统设置 → 出站访问」。
- 连接串里的口令走 `{{secret.名字}}`，凭据是**原样替换**进连接串的：口令里有 `; ? @ /` 时，凭据里要存百分号编码后的值
  （例如 `p;w` 存成 `p%3Bw`）；没编码的会被拒绝（报「…必须做 URL 百分号编码」）。
- **改了连接口令要重启 Cube**：已建好的连接池会一直用旧凭据。
- 并发：每个语义模型各有一个连接池（上限 4），数仓的并发连接约等于「直连模型数 × 4」。
- 被带行权限的已发布直连模型使用的数仓表，空间里不能预览原始行。
- 直连模型这一期不支持报表自定义字段（报表叠加成员按 PostgreSQL 语法生成）。
- 不支持 Kerberos、TLS、SSH 跳板。
- `default` 数据源必须保持 postgres：Cube（1.7.8 起，1.8.31 照旧）只在驱动类型和 default 不同时才换方言。

### 安装本机“部署发布”执行器

`scripts/deploy.sh` 会自动安装并更新项目专属的 systemd 服务（需要 root 或免密 sudo）。开发或独立 Cube 部署在 Docker
宿主机执行以下命令（路径、项目名和 API 地址须填写当前环境的实际值）：

```bash
sudo python3 scripts/install_cube_local_deployer.py \
  --project shuzi-cube --compose-file /opt/shuzi-cube/docker-compose.yml \
  --env-file /opt/shuzi-cube/.env --api-url http://<当前平台API>:8000/api/v1
systemctl status shuzi-cube-deployer-shuzi-cube.service
```

环境文件须为 `0600`，其中 `CUBE_AGENT_SECRET` 与当前后端完全一致。执行器从固定项目的
现有容器核对运行卷；私有执行文件、覆盖配置、锁和回报状态保存到 Compose 旁的
`.shuzi-cube-deployer-<项目名>`（`0700`），共享运行卷仅放不含秘密的能力心跳。
成功阶段的镜像摘要与版本会写回原环境文件，因此主机重启或下次部署不会静默恢复旧镜像。
本机节点须显示配置代理在线且部署能力在线，页面才能发起任务。加载失败会显示接口错误与
重试操作，不把未知状态显示成离线。API 地址变化时，使用新地址重新安装服务。

macOS 在当前登录用户下安装 LaunchAgent，不使用 `sudo`。先启动 Docker Desktop，确认当前
Docker context 使用本机 Unix socket，并将同一个专用 `CUBE_AGENT_SECRET` 配到宿主私有环境文件、
后端和配置代理。以下是本仓库本地全栈的例子；`--project`、API 地址和 Compose 文件须与现有容器
一致；有运行中的 Compose 覆盖文件时，用 `--compose-override` 按原顺序逐个传入：

```bash
backend/.venv/bin/python scripts/install_cube_local_deployer.py \
  --project shuzi-dev --compose-file "$PWD/docker-compose.yml" \
  --env-file "$PWD/.env" --api-url http://127.0.0.1:8024/api/v1
launchctl print "gui/$(id -u)/com.shuzi.cube-deployer.shuzi-dev"
launchctl bootout "gui/$(id -u)/com.shuzi.cube-deployer.shuzi-dev"
```

最后一条命令停止当前用户会话的执行器；重新执行安装命令可恢复。LaunchAgent 位于
`~/Library/LaunchAgents/com.shuzi.cube-deployer.<项目名>.plist`，固定当前 Python 解释器和本机
Docker context，日志在 Compose 旁私有部署目录的 `stdout.log`、`stderr.log`。执行器只在
Docker Desktop 开启时工作；Docker Desktop 或 API 暂时退出后会自动重连，无需重新安装。
Docker Desktop 的运行卷在 Linux VM 内，安装器会核对卷名称、路径及项目标签后使用卷模式；
卷模式使用 Docker Compose 的 `pull --policy missing`，已有固定摘要镜像直接使用本地缓存，
缺失镜像才访问仓库；缓存命中后仍复查当前部署任务。
服务脚本、秘密、锁和部署状态仍保存在宿主私有目录。Linux 可访问的运行目录继续使用原本的
本地目录模式。已有部署或回退任务进行中时，安装器会拒绝更新服务，等待任务结束再执行。
