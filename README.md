<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/logo-lockup-dark.svg">
    <img alt="梳子 AI（Comb AI）" src=".github/assets/logo-lockup-light.svg" width="210">
  </picture>
</p>

<p align="center"><b>以语言模型为核心的企业数据平台</b></p>

<p align="center">
  <b>简体中文</b> | <a href="README.en.md">English</a>
  <br>
  <a href="https://comb-ai.top">官网</a> ·
  <a href="https://github.com/tfb-comb-ai/comb-ai/discussions">讨论区</a> ·
  <a href="https://github.com/tfb-comb-ai/comb-ai/releases">发布</a> ·
  <a href="docs/known-gaps.md">已知缺口</a>
</p>

<p align="center">
  <a href="LICENSE"><img alt="许可证 AGPL-3.0" src="https://img.shields.io/github/license/tfb-comb-ai/comb-ai"></a>
  <a href="https://github.com/tfb-comb-ai/comb-ai/releases"><img alt="最新版本" src="https://img.shields.io/github/v/release/tfb-comb-ai/comb-ai"></a>
  <a href="https://github.com/tfb-comb-ai/comb-ai/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/tfb-comb-ai/comb-ai/actions/workflows/ci.yml/badge.svg"></a>
</p>

![演示空间的销售经营总览看板](.github/assets/hero.png)

梳子 AI（Comb AI）把多个上游数据源整理成版本化的数据集，在语义层上定好维度和度量，
让图表、看板、PostgreSQL 端口和 AI 助手按同一套口径取数。本仓库是社区版，以 [AGPL-3.0](LICENSE) 发布，商业版功能不在本仓库中。

## 能做什么

- **数据有版本**：数据库、接口、上传文件拉进来，合并成不可变的版本化数据集，发布了就不再变。
- **口径只定义一次**：在语义模型（Cube）里写维度、度量和视图，图表、看板、PostgreSQL 端口和 AI 助手按同一套口径取数；SQL 控制台和直接绑数据表的报表读的是原表。
- **AI 助手**：用大白话问数、画图；它提议改模型或报表，默认要你批准才写入。
- **报表**：图表、看板、数据应用、透视表，可以分享。
- **对外接入**：SQL 控制台、PostgreSQL 协议端口、MCP，外部工具和 AI 客户端按调用者自己的权限取数。
- **权限和版本管理**：行权限、视图与字段权限；定义存在每个空间的内置 Git 里，保存、审批、撤销都留痕。

## 快速开始

要有 Docker（带 Docker Compose v2）：

```bash
git clone https://github.com/tfb-comb-ai/comb-ai.git
cd comb-ai
docker compose -f docker-compose.quickstart.yml -f docker-compose.quickstart.build.yml up -d --build
```

打开 <http://localhost:8080>，免登录；启动后约两分钟会建好 10 个演示空间。

- 上面这条从源码构建三个镜像：第一次要约 8 GB 空闲内存，4 核机器上约 5–10 分钟。从 v0.1.1 起也可以直接拉预构建的镜像，见 [v0.1.1 发布说明](docs/releases/v0.1.1.md)。
- 只给本机试用：端口只绑 `127.0.0.1`，密钥和口令都是写死的演示值。
- AI 助手要先在设置里放行服务商地址、加一个大模型才能回答。

镜像源、端口等设置和正式部署见 [部署文档](docs/deployment.md)。

## 界面

<p>
  <img alt="演示模型「商品销售与退款」的维度与度量" src=".github/assets/model.png" width="49%">
  <img alt="模型调用页的 PG 接入示例，令牌从环境变量读取" src=".github/assets/access.png" width="49%">
</p>

左：演示模型「商品销售与退款」的维度和度量。右：模型调用页的 PG 接入示例，令牌从环境变量读取。
界面配色默认按星期轮换，截图是周一的「初芽」。

## 架构

![架构概览](.github/assets/architecture.zh.png)

scheduler 把上游数据合并成版本化的 Parquet，并发布一份 PostgreSQL 查询副本；Cube Core 在上面做语义计算；
API 给报表、开放接口和 AI 助手取数。行权限只在一处执行（`cube/cube.js` 的 `queryRewrite`），所有经语义模型的取数都过它。
SQL 控制台等直接查表的入口不经过语义模型，不受行权限约束，按空间权限控制。
细节和目录说明见 [开发环境与架构](docs/development.md)。

## 社区版与商业版

| | 社区版 | 商业版 |
| --- | --- | --- |
| 数据集、语义模型、报表、AI 助手、SQL / PG 端口 / MCP、内置 Git 与审批 | ✓ | ✓ |
| 行权限、视图与字段权限 | 最多 10 个模型 | 不限 |
| 租户 | 单租户 | 多租户 |
| Cube | 单实例 | 多机集群 |
| 目录同步、外部 Git、查询性能分析、高阶在线 Office、助手管理 | | ✓ |

社区版限的是开了行权限或视图与字段权限的模型数，模型总数不限，自带的演示模型不占名额。
完整对照（含各数据库的连接和实时直查）见 [社区版与商业版](docs/editions.md)。

## 更多

- 文档：[部署](docs/deployment.md) · [开发环境与架构](docs/development.md) · [已知缺口与未经实测](docs/known-gaps.md)
- 参与贡献：[CONTRIBUTING.md](CONTRIBUTING.md)
- 安全问题：按 [SECURITY.md](SECURITY.md) 私下报告
- 许可证：[AGPL-3.0](LICENSE)；第三方组件见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)
