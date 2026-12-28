# 梳子 AI 助手服务

平台里的 AI 助手（「AI 问数」、工作台对话）是一个独立进程：FastAPI + Pydantic AI，监听 8001。
它不 import `backend`，也没有平台库的访问权，和平台只通过 HTTP 对话：

- **取数**：经平台 `POST /api/v1/mcp`，用当前用户自己的令牌，行权限等授权由平台和 Cube 执行；
- **身份**：每次请求回平台 `GET /api/v1/auth/me` 确认（几秒缓存），停用、降权、撤令牌当场生效；
- **大模型**：经平台的 LLM 网关 `POST /api/v1/ai/llm/v1/chat/completions`，服务商密钥和出站策略只在平台；
- **存储**：自己的 PostgreSQL schema `assistant`（会话、消息、查询记录），迁移的版本表也在里面，和平台的迁移互不干扰。

图表和表格的数据永远来自语义模型查询：大模型只选图型、字段和样式，查询结果按查看者自己的令牌重新取数。

## 配置大模型

在「设置 → 平台管理 → AI 服务」里加服务商和模型。平台的出站访问默认关闭，
要先在「设置 → 平台管理 → 出站访问」里放行服务商接口地址的主机名（地址是 IP 的，填在 IP 那一栏）。
内置了 New API、DeepSeek、Kimi / Moonshot、火山方舟、智谱、百炼、MiniMax、硅基流动、OpenRouter 等预设，
也可以接任何 OpenAI Chat Completions 或 Claude Messages 兼容的接口。

## 开发

在仓库根目录：

```bash
make install-assistant      # 建 assistant/.venv 并装依赖（Python ≥ 3.11）
make migrate                # 平台迁移 + 助手自己的迁移
make test-assistant         # 助手的测试 + 平台这边怎么接它的 tests/assistant
make dev                    # 后端、前端之外一并起助手 :8001
```

没有真实的大模型服务商时，可以用假的跑通整条链路：

```bash
cd assistant && .venv/bin/python scripts/fake_llm.py     # 监听 127.0.0.1:18080
```

然后在出站访问里放行 `127.0.0.1`，在「AI 服务」里填 `http://127.0.0.1:18080/v1`、任意密钥。

## 生产部署

助手随仓库根目录的 `scripts/deploy.sh` 一起构建和启动（见 [部署文档](../docs/deployment.md)「正式部署」），`docker-compose.prod.yml` 默认带着它。

### 数据库账号

部署前在平台元数据库里给它一个只授权 `assistant` schema 的角色，用超级用户连到元数据库执行：

```sql
CREATE ROLE assistant_app LOGIN PASSWORD '…';
CREATE SCHEMA IF NOT EXISTS assistant AUTHORIZATION assistant_app;
GRANT CONNECT ON DATABASE <元数据库> TO assistant_app;
-- 可选：装上并授权后，会话搜索自动建 GIN 三元组索引；不装也不影响使用。
CREATE EXTENSION IF NOT EXISTS pg_trgm;
GRANT USAGE ON SCHEMA public TO assistant_app;  -- 扩展装在 public 时才需要
```

再把账号填进 `production.env` 的 `ASSISTANT_USER`、`ASSISTANT_PASSWORD`（建议用上面这个独立账号；只有一个账号时可以和元数据库填同一个）。
缺了库地址，部署前的配置检查会停下，不会迁移或重启任何服务。

## 许可证

AGPL-3.0，见仓库根目录的 `LICENSE`。
