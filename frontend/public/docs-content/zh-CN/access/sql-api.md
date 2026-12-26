PG 端口就是 Cube Core 的 **SQL API**：它说 PostgreSQL 协议，psql、DBeaver、DataGrip、Python、各类 BI 工具都能直接连。查询仍由语义层计算，行权限照样生效，只能查视图。

## 连接参数

| 参数   | 填什么                                                             |
| ------ | ------------------------------------------------------------------ |
| 主机   | 管理员开放的地址（通常与平台同一台机器）                           |
| 端口   | 默认 `15432`                                                       |
| 用户名 | **语义模型 ID**，如 `demo_sales_operations`                        |
| 密码   | **个人访问令牌**（`pat_` 开头，见[调用方式总览](access/overview)） |
| 库名   | 任意，不参与鉴权                                                   |
| SSL    | 以「模型调用」页显示的为准：对外的加密地址选“必须”，内网直连选关闭 |

一条连接对应一个模型：要查另一个模型，用另一个用户名再连一次。

```bash
PGPASSWORD="$SHUZI_TOKEN" psql \
  "host=<主机> port=15432 user=demo_sales_operations dbname=shuzi sslmode=disable"
```

```python
import os

import psycopg

with psycopg.connect(
    host="<主机>",
    port=15432,
    user="demo_sales_operations",  # 语义模型 ID
    password=os.environ["SHUZI_TOKEN"],
    dbname="shuzi",
    sslmode="disable",
) as conn:
    rows = conn.execute(
        "SELECT channel, MEASURE(net_revenue) FROM sales_overview GROUP BY 1 ORDER BY 2 DESC"
    ).fetchall()
```

上面是内网直连的写法；「模型调用」页给的是加密地址时，把 `sslmode` 换成 `require`（页面上的示例已经写好）。

DBeaver、DataGrip 与 BI 工具：新建 **PostgreSQL** 连接，按上表填写。加密地址的 SSL 模式选 `require`，内网直连则关闭 SSL。

## 怎么写 SQL

每个视图是一张表，维度和度量是列。**度量要用 `MEASURE()` 包起来**，并按维度分组：

```sql
-- 有哪些视图（只列出视图，看不到 cube 和物理表）
SELECT table_name FROM information_schema.tables WHERE table_schema = 'public';

-- 按渠道的净销售收入
SELECT channel, MEASURE(net_revenue) AS revenue
FROM sales_overview
GROUP BY 1
ORDER BY 2 DESC;

-- 按月汇总：时间维度用 DATE_TRUNC 指定粒度，WHERE 写筛选
SELECT DATE_TRUNC('month', event_date) AS month, MEASURE(order_count)
FROM sales_overview
WHERE channel = '门店'
GROUP BY 1
ORDER BY 1;
```

子查询、CTE、窗口函数也能用（例如 `RANK() OVER (ORDER BY MEASURE(net_revenue) DESC)`），行权限对这些写法同样生效。写法与 Cube 官方 SQL API 文档一致。

## 需要知道的限制

- **Cube 自己不支持 SSL。** 直连它的端口时令牌明文传输，只在内网、VPN 或 SSH 隧道里使用；对外开放必须在前面加一层 TLS 代理（见下文），不要把端口直接暴露到公网。
- **金额以浮点返回**，这是 Cube SQL API 本身的行为。需要精确到分（对账、财务报表）请用 [JSON API](access/json-api)。
- **只能查视图。** 直接写 cube 名会报 `Table or CTE … not found`。
- **一条连接固定一个数据快照。** 同一条连接里的查询不会新旧混读；数据刷新后重新连接才能读到新数据。连接超过一天未重连、旧快照已被回收时，查询会报错要求重连，而不会返回空结果。
- **令牌撤销或账号停用后**，已建立的连接在下一条查询时被拒绝。
- **查询频率有上限**：每个账号每分钟默认最多 600 条（管理员用 `PG_PORT_QUERIES_PER_MINUTE` 调整），超了这条查询报“PG 端口查询太频繁”，连接不断，稍后再查即可。
- **登录失败只提示 `password authentication failed`**，不区分是令牌不对、模型不存在还是没有权限（Cube 不转发原因）。先用同一把令牌调一次 JSON API 的 `GET /semantic-models/published`，确认模型 ID 和权限。
- 只读：不支持写入。

## 管理员：开放端口

部署配置里 Cube 服务已设置 `CUBEJS_PG_SQL_PORT=15432`，端口映射在 `CUBE_BIND_HOST`（默认只绑本机）上，宿主机端口可用 `CUBE_SQL_PORT` 改。要让内网的客户端连接，把 `CUBE_BIND_HOST` 设为内网地址后重新部署 Cube。登录与每次查询的复查都回调平台后端（`/api/v1/internal/cube/sql-auth`、`/sql-session`），用的是与模型回调相同的服务密钥。

### 对公网开放

Cube SQL API 没有 SSL，要对外就在前面放一个支持 PostgreSQL SSL 协商的 TLS 代理（例如 Traefik 的 TCP 路由），由它卸掉加密再转给内网的 Cube：

1. 代理监听公网端口，证书的域名与对外地址一致；TLS 选项的 ALPN 要包含 `postgresql`，否则 PostgreSQL 17 及以上的客户端连不上。
2. 拒绝不加密的连接，并限制单个 IP 的并发连接数和新建连接速度。
3. `production.env` 里设 `CUBE_SQL_PUBLIC_ENDPOINT=<域名>:<端口>` 后重新部署，「模型调用」页和示例代码就改用这个地址，并写 `sslmode=require`。

对外发的令牌请设有效期，给每个使用方单独建账号，只授权用得到的模型。
