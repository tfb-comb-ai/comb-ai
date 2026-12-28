# Development and architecture

[简体中文](development.md) | **English**

## Development setup

Requirements: Python 3.12, Node 22, PostgreSQL 16 (or Docker, to run a local development database and Cube).

```bash
make install                 # create .venv for the back end and the assistant, install node_modules for the front end
make db-up                   # start a local PostgreSQL container if you don't have one (prints DATABASE_URL)
cp backend/.env.example backend/.env
# Put DATABASE_URL in backend/.env, then generate an encryption key for SECRET_ENCRYPTION_KEY:
backend/.venv/bin/python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
# JWT_SIGNING_KEYS needs no manual entry: make migrate / make dev generate one and write it back when they find the placeholder;
# the back end refuses to start if it is missing, a placeholder or shorter than 32 bytes (to generate your own: openssl rand -hex 32)
make migrate                 # create the tables
make dev                     # back end on :8000, front end on :5173
```

Semantic queries need Cube Core; see [`cube/README.md`](../cube/README.md) for how to configure it. With
`DEV_SKIP_AUTH=true` you can skip login and run the whole flow without an identity provider.

Common commands (`make help` lists all of them):

```bash
make test       # tests for the back end (real PostgreSQL), front end and assistant
make check      # lint + types + module dependency direction + contract sync between back end and front end
make fmt        # format
make sync-types # regenerate front-end types after changing back-end contracts (backend/contracts)
```

## Architecture

```
Upstream sources (databases / APIs / uploaded files)
   → scheduler: pulls and merges them into immutable, versioned Parquet, publishes a PostgreSQL query replica
   → Cube Core: semantic computation (dimensions, measures, views, row-level security)
   → API: data queries, reports, tools for the AI assistant
   → Front end: data factory, semantic models, reports (Lightdash), AI workspace
```

![Architecture overview](../.github/assets/architecture.en.png)

- **Control plane and data plane are separate.** PostgreSQL holds configuration, the version registry, the job
  queue and the audit log. Data is stored as `data/<dataset>/<version>/*.parquet` and never changes after it is
  published. The scheduler is the only writer of the data plane; the API only reads it.
- **Three layers of concepts.** Physical assets (sources / workflows / datasets / versions) → semantic modeling
  (cubes / dimensions / measures / joins / views) → business consumption (perspectives / metrics / reports).
- **Row-level security is enforced in one place:** `queryRewrite` in `cube/cube.js`. Every way of querying through a
  semantic model (reports, the open API, the PostgreSQL-protocol port, the AI assistant) goes through it.
  Entry points that query tables directly, such as the SQL console, bypass the semantic model and row-level security;
  space permissions control them instead.
- **Definitions as code.** Datasets, semantic models, reports and workflows are stored in each space's own built-in
  Git repository, and saving, review and release all follow the same path.

| Directory | Contents |
| --- | --- |
| `backend/` | FastAPI back end (`apps/api`) and the scheduler (`apps/scheduler`); `contracts/` holds plain pydantic contracts, from which the front-end types are generated |
| `frontend/` | Next.js front end (static export); `lightdash/` is the upstream reporting layer, changed only through `adapter/` |
| `assistant/` | The AI assistant service (a separate FastAPI process that works through the platform's MCP and model gateway) |
| `cube/` | Cube Core configuration (`cube.js`) and orchestration |
| `docker/` | Images and configuration for the development database and production orchestration |

