# 开发环境与架构

**简体中文** | [English](development.en.md)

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

语义查询需要 Cube Core，配置方法见 [`cube/README.md`](../cube/README.md)。`DEV_SKIP_AUTH=true`
时跳过登录，没有身份提供方也能把链路跑通。

常用命令（`make help` 列全部）：

```bash
make test       # 后端（真 PostgreSQL）+ 前端 + 助手的测试
make check      # lint + 类型 + 模块依赖方向 + 前后端契约同步
make fmt        # 格式化
make sync-types # 改了后端契约（backend/contracts）之后重新生成前端类型
```

## 架构

```
上游数据源（数据库 / 接口 / 上传文件）
   → scheduler：拉取、合并成不可变的版本化 Parquet，发布 PostgreSQL 查询副本
   → Cube Core：语义计算（维度、度量、视图、行权限）
   → API：取数、报表、AI 助手的工具
   → 前端：数据工厂、语义模型、报表（Lightdash）、AI 工作台
```

![架构概览](../.github/assets/architecture.zh.png)

- **控制平面 / 数据平面分离**：PostgreSQL 存配置、版本注册表、任务队列和审计；数据存为
  `data/<数据集>/<版本>/*.parquet`，发布后不可变。scheduler 是数据平面唯一的写者，API 只读。
- **三层概念**：物理资产（数据源 / 工作流 / 数据集 / 版本）→ 语义建模（Cube / 维度 / 度量 / 关联 / 视图）
  → 业务消费（视角 / 指标 / 报表）。
- **行权限只有一个执行点**：`cube/cube.js` 的 `queryRewrite`。经语义模型取数的所有入口
  （报表、开放 API、PostgreSQL 协议端口、AI 助手）都经过它。
  SQL 控制台等直接查表的入口不经过语义模型，不受行权限约束，按空间权限控制。
- **定义即代码**：数据集、语义模型、报表、工作流的定义存在每个空间自己的内置 Git 仓库里，
  保存、审批、上线都经同一条路径。

| 目录 | 内容 |
| --- | --- |
| `backend/` | FastAPI 后端（`apps/api`）与调度器（`apps/scheduler`）；`contracts/` 是纯 pydantic 契约，前端类型由它生成 |
| `frontend/` | Next.js 前端（静态导出）；`lightdash/` 是引入的上游报表层，改动走 `adapter/` |
| `assistant/` | AI 助手服务（独立的 FastAPI 进程，经平台的 MCP 与大模型网关工作） |
| `cube/` | Cube Core 的配置（`cube.js`）与编排 |
| `docker/` | 开发库、生产编排用到的镜像与配置 |

