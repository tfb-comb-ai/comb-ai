# Comb AI

[简体中文](README.md) | **English**

**Enterprise data platform built on language models.**

Comb AI turns data from many upstream sources into immutable, versioned datasets, lets you define dimensions,
measures and views on a semantic layer (Cube Core), and then serves one consistent set of numbers to charts,
dashboards, data apps, a SQL port, MCP clients and a built-in AI assistant. Chinese name: 梳子 AI. Website: [comb-ai.top](https://comb-ai.top).

> This repository is the Community Edition, released under [AGPL-3.0](LICENSE). Commercial features are not in
> this repository (see "Community and commercial editions" below).

![Sales Overview dashboard in the demo space (Chinese interface)](.github/assets/hero.png)

<details>
<summary>View the semantic model and access examples (Chinese interface)</summary>

Dimensions and measures in the Sales Overview view of the demo sales and refunds model:

![Dimensions and measures in the demo model (Chinese interface)](.github/assets/model.png)

The model access page shows a PostgreSQL example with the token read from an environment variable:

![PostgreSQL access example (Chinese interface)](.github/assets/access.png)

</details>

## Try it in one command

You need Docker with Docker Compose v2, and about 8 GB of free memory for the first build (the front-end build is the heavy step).

```bash
git clone https://github.com/tfb-comb-ai/comb-ai.git
cd comb-ai
docker compose -f docker-compose.quickstart.yml up -d --build
```

Then open <http://localhost:8080>. The first build takes about 5–10 minutes on a 4-core machine, depending on your network;
after that, start-up takes under a minute, and the running stack uses about 2 GB of memory. The scheduler then creates 10 demo
spaces (datasets, semantic models, charts and dashboards), which takes another two minutes or so.

What Quickstart gives you:

- The whole stack: PostgreSQL, API, scheduler, Cube Core, Cube Store, the AI assistant and the web front end.
- No login: you are the admin as soon as the page opens (`DEV_SKIP_AUTH=true`).
- Demo data (`DEMO_MODE=true`).
- To use the AI assistant, add a model first; everything else works without one. Outbound access is closed by default, so first allow the host name of the provider's API URL under Settings → Platform administration → Outbound access (for an IP address, use the IP field), then add the provider and model under Settings → Platform administration → AI services.
- The interface comes in English, Simplified Chinese, Japanese, Korean, German, French, Spanish and Brazilian Portuguese; switch it from the sidebar.
- By default the interface changes its color palette every day of the week (seven palettes, Sprout on Monday through Dusk Cloud on Sunday). Click a landscape card at the top of the home page to preview that day's palette, or pick one to keep in the appearance settings.

Quickstart is for trying Comb AI on your own machine. Every port binds to `127.0.0.1`, and the keys and
passwords in `docker-compose.quickstart.yml` are fixed demo values, so don't enter real database credentials there.
For a real deployment, use `docker-compose.prod.yml` (see "Deployment" below).

Useful settings, passed as environment variables in front of the command:

| Variable | Default | Use |
| --- | --- | --- |
| `COMB_PORT` | `8080` | Port of the web page |
| `PIP_INDEX_URL`, `NPM_REGISTRY` | official registries | Package mirrors, e.g. `https://pypi.tuna.tsinghua.edu.cn/simple` and `https://registry.npmmirror.com` in mainland China |
| `PYTHON_IMAGE`, `NODE_IMAGE`, `NGINX_IMAGE` | Docker Hub images | Base images from a registry mirror |
| `CRAFT_GITHUB_PROXY` | empty | Prefix for downloading the office suite's web bundle from GitHub when GitHub is unreachable |

Stop it with `docker compose -f docker-compose.quickstart.yml down`, and add `-v` to delete the data as well.

## Architecture

```
Upstream sources (databases / APIs / uploaded files)
   → scheduler: pulls and merges them into immutable, versioned Parquet, publishes a PostgreSQL query replica
   → Cube Core: semantic computation (dimensions, measures, views, row-level security)
   → API: data queries, reports, tools for the AI assistant
   → Front end: data factory, semantic models, reports (Lightdash), AI workspace
```

![Architecture overview](.github/assets/architecture.en.png)

- **Control plane and data plane are separate.** PostgreSQL holds configuration, the version registry, the job
  queue and the audit log. Data is stored as `data/<dataset>/<version>/*.parquet` and never changes after it is
  published. The scheduler is the only writer of the data plane; the API only reads it.
- **Three layers of concepts.** Physical assets (sources / workflows / datasets / versions) → semantic modeling
  (cubes / dimensions / measures / joins / views) → business consumption (perspectives / metrics / reports).
- **Row-level security is enforced in one place:** `queryRewrite` in `cube/cube.js`. Every way of querying through a
  semantic model (reports, the open API, the PostgreSQL-protocol port, the AI assistant) goes through it.
- **Definitions as code.** Datasets, semantic models, reports and workflows are stored in each space's own built-in
  Git repository, and saving, review and release all follow the same path.

| Directory | Contents |
| --- | --- |
| `backend/` | FastAPI back end (`apps/api`) and the scheduler (`apps/scheduler`); `contracts/` holds plain pydantic contracts, from which the front-end types are generated |
| `frontend/` | Next.js front end (static export); `lightdash/` is the upstream reporting layer, changed only through `adapter/` |
| `assistant/` | The AI assistant service (a separate FastAPI process that works through the platform's MCP and model gateway) |
| `cube/` | Cube Core configuration (`cube.js`) and orchestration |
| `docker/` | Images and configuration for the development database and production orchestration |

## Development setup

Requirements: Python 3.12, Node 22, PostgreSQL 16 (or Docker, to run a local development database and Cube).

```bash
make install                 # create .venv for the back end and the assistant, install node_modules for the front end
make db-up                   # start a local PostgreSQL container if you don't have one (prints DATABASE_URL)
cp backend/.env.example backend/.env
# Put DATABASE_URL in backend/.env, then generate an encryption key for SECRET_ENCRYPTION_KEY:
backend/.venv/bin/python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
make migrate                 # create the tables
make dev                     # back end on :8000, front end on :5173
```

Semantic queries need Cube Core; see [`cube/README.md`](cube/README.md) for how to configure it. With
`DEV_SKIP_AUTH=true` you can skip login and run the whole flow without an identity provider.

Common commands (`make help` lists all of them):

```bash
make test       # tests for the back end (real PostgreSQL), front end and assistant
make check      # lint + types + module dependency direction + contract sync between back end and front end
make fmt        # format
make sync-types # regenerate front-end types after changing back-end contracts (backend/contracts)
```

## Deployment

Use `docker-compose.prod.yml` with `production.env.example`. It connects to an existing PostgreSQL (create the databases and accounts first; deployment does not create them):

```sql
-- Run once as a superuser; use your own passwords. Role and database names can change: use only lowercase letters,
-- digits and underscores, match production.env, and keep the two databases separate
CREATE ROLE shuzi_meta   LOGIN PASSWORD '...';   -- METADATA_USER: owns the metadata database; migrations create tables here
CREATE ROLE shuzi_writer LOGIN PASSWORD '...';   -- CUBE_WRITER_USER: the scheduler writes the query replica
CREATE ROLE shuzi_reader LOGIN PASSWORD '...';   -- CUBE_READER_USER: read-only for Cube; the writer grants SELECT when it publishes
CREATE DATABASE shuzi_metadata  OWNER shuzi_meta;
CREATE DATABASE shuzi_snapshots OWNER shuzi_writer;
REVOKE ALL ON DATABASE shuzi_metadata, shuzi_snapshots FROM PUBLIC;
GRANT CONNECT ON DATABASE shuzi_snapshots TO shuzi_reader;
```

Create the AI assistant's account and schema as a superuser too, connected to `shuzi_metadata`; the SQL is in "数据库账号" in [`assistant/README.md`](assistant/README.md).

```bash
make production-config-init     # creates production.env (mode 600); fill in database hosts and accounts as its comments describe
bash scripts/deploy.sh          # renders runtime config (empty keys are generated) → builds images → migrates → starts → checks
```

**First administrator**: production has no self sign-up, so create the first account from the command line (the password is read from the terminal, at least 8 characters):

```bash
docker compose --project-name shuzi --env-file cube/.env -f docker-compose.prod.yml \
  exec api python scripts/create_admin.py admin --email admin@example.com
```

Then open `http://<server>:5175` (`WEB_PORT` in `production.env`) and sign in with the login code `admin` (or the email) and that password.
`WEB_PORT` listens on all interfaces over plain HTTP: before exposing it, restrict sources with a cloud security group, or with rules in the DOCKER-USER chain (ufw does not block ports published by Docker; match the container port 80, or use conntrack's `--ctorigdstport <WEB_PORT>`, because a rule on `WEB_PORT` itself never matches), or put an HTTPS reverse proxy in front and block this port.
Run the same command on an existing account to promote it to administrator and reset its password, e.g. when the password is lost. After signing in, connect SSO and add other accounts under Settings.

**Never enable `DEV_SKIP_AUTH` in production** (it skips sign-in and makes everyone an administrator): the rendered config pins it to `false`, and `deploy.sh` stops if it is on.

## Community and commercial editions

The table below describes what the current code actually does.

| Capability | Community | Commercial |
| --- | --- | --- |
| Datasets, uploads, materialization, versions, workflows, scripts | ✓ | ✓ |
| Semantic models (Cube), views, metric catalog | ✓ | ✓ |
| Reports (charts, dashboards, data apps, pivot tables) and sharing | ✓ | ✓ |
| SQL console, PostgreSQL-protocol port, MCP, personal access tokens | ✓ | ✓ |
| Space permissions | ✓ | ✓ |
| Row-level security, view and field permissions | ✓, up to 10 models on the whole platform (the built-in demo models don't count) | ✓, unlimited |
| Built-in Git, draft / apply / revert, review before release | ✓ | ✓ |
| AI assistant (questions about data, charts, proposed changes to models and reports, memory) | ✓ | ✓ |
| Company sign-in (OIDC / OAuth2), adding members manually, setting managers manually | ✓ | ✓ |
| Directory sync (import from and reconcile with a company directory, SSO group sync, provisioning accounts from the directory when adding members, syncing managers automatically) | | ✓ |
| Database connections and extraction (PostgreSQL, MySQL, Oracle (extraction not tested), SQL Server, KingbaseES (not tested), TiDB (tested on v8.5.1), ClickHouse, Doris, StarRocks (tested on 3.5.4), DuckDB, Hive (extraction not tested), Spark, Impala) | ✓ | ✓ |
| Live queries from semantic models to PostgreSQL, MySQL, Oracle, SQL Server, ClickHouse, Hive (not tested), Spark (not tested) (Hive and Spark need the Hive JDBC driver, downloaded or uploaded on the driver page; it isn't bundled) | ✓ | ✓ |
| Live queries from semantic models to Impala, Doris | | ✓ |
| The official Impala JDBC driver bundled with the installer (only needed for live queries) | | ✓ |
| Tenants | Single tenant | Multi-tenant |
| Cube | Single instance (rolling restart and upgrade) | Multi-machine cluster |
| External Git (mirror / upstream), tenant-owned object storage | | ✓ |
| Query performance analysis and monitoring | | ✓ |
| Advanced online office suite, report center audiences by user group | | ✓ |
| AI assistant usage statistics | ✓ | ✓ |
| Assistant administration (conversation review, member memory, evaluations, tool statistics) | | ✓ |

The community code (`backend/contracts`, `core`, `db`, `modules`, `apps`, the front end except `ee/`, and the
assistant except `ee/`) does not depend on any commercial code. This repository's CI runs the back-end, front-end
and assistant tests on a tree where `ee` is only an empty shell.

- `backend/ee` and `frontend/ee` are empty shells in this repository (the assistant's `shuzi_assistant/ee` is not in
  it). The commercial edition registers its features there (query performance analysis, the advanced online office
  suite, Cube cluster management, external Git, tenant-owned object storage, directory sync, portal enhancements,
  assistant administration and review, and so on).
- Community code only asks `core.edition` whether a feature is available; an entry point without a license returns
  `LICENSE_REQUIRED`.
- Databases that can't be queried live can still be connected and extracted. For Impala and Doris, which only the
  commercial edition can query live, the server rejects turning on live connections, binding models and querying in
  the Community Edition with `LICENSE_REQUIRED`. Databases not listed in either live-query row can't be queried live
  in any edition.
- Row-level security and view and field permissions are fully available in the Community Edition, on up to 10
  semantic models across the platform (the built-in demo models don't count); the commercial edition has no limit.
- AGPL allows modification: removing the license checks from the open code is legal.

## Known gaps

- SQL Server datasets: preview filters fail when the source SQL ends with an `OPTION` hint.
- SQL Server read-only checks have only been tested on SQL Server 2022. Functions that write data and linked servers cannot be blocked, so give the platform a read-only account.
- ClickHouse: live queries with a `readonly = 1` account lose precision on totals; versions before 22.9 cannot be queried live.
- Live queries to PostgreSQL, MySQL, Oracle, Hive and Spark cannot be canceled mid-flight and run until they time out.
- Each model can run only about 4 live queries against the warehouse at a time (`POOL_SIZE` in `backend/modules/data_platform/cube_driver.py`, fixed in code; `CUBEJS_DB_MAX_POOL` does not apply to live queries). Once slow queries fill those slots, other live queries on that model behave differently by database:
  - PostgreSQL, MySQL, Oracle: waiting for a connection fails after 20 seconds, Cube logs `ResourceRequest timed out`, and callers see the query engine return HTTP 400 (tested on PostgreSQL; MySQL and Oracle not tested).
  - Hive, Spark (JDBC): the connection wait is 120 seconds, so MCP (50 seconds) and `/query` (60 seconds) time out first and callers see a query timeout (not tested).
  - ClickHouse: the driver does not use this pool (its HTTP client allows at most 4 connections); extra queries queue inside the driver and that log line does not appear (not tested).
  - SQL Server: also 20 seconds, but through mssql's own pool; the log wording has not been checked (not tested).
- MySQL and SQL Server are case-insensitive by default, so row-level security values are matched case-insensitively as well.
- Company sign-in (OIDC / OAuth2) and Feishu sign-in have not been tested against real Entra or Feishu tenants.
- The "models with data permissions over limit" notice in the copy dialog is currently in Chinese only and displays in Chinese even in other UI languages.

### Not yet tested

The following are implemented in code, but have not been run against real environments yet:

- KingbaseES: connections and extraction.
- Oracle: extraction.
- Hive: extraction and live queries.
- Spark: live queries.
- AI answers: not yet fully tested with a real LLM; release checks only covered the no-model message and the setup steps.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md); please report security issues privately as described in [SECURITY.md](SECURITY.md).
Third-party components and their licenses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
