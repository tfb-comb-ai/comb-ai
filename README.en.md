<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/logo-lockup-en-dark.svg">
    <img alt="Comb AI" src=".github/assets/logo-lockup-en-light.svg" width="267">
  </picture>
</p>

<p align="center"><b>Enterprise data platform built on language models</b></p>

<p align="center">
  <a href="README.md">简体中文</a> | <b>English</b>
  <br>
  <a href="https://comb-ai.top">Website</a> ·
  <a href="https://github.com/tfb-comb-ai/comb-ai/discussions">Discussions</a> ·
  <a href="https://github.com/tfb-comb-ai/comb-ai/releases">Releases</a> ·
  <a href="docs/known-gaps.en.md">Known gaps</a>
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/github/license/tfb-comb-ai/comb-ai"></a>
  <a href="https://github.com/tfb-comb-ai/comb-ai/releases"><img alt="Latest release" src="https://img.shields.io/github/v/release/tfb-comb-ai/comb-ai"></a>
  <a href="https://github.com/tfb-comb-ai/comb-ai/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/tfb-comb-ai/comb-ai/actions/workflows/ci.yml/badge.svg"></a>
</p>

![Sales Overview dashboard in the demo space (Chinese interface)](.github/assets/hero.png)

Comb AI turns data from many upstream sources into versioned datasets, lets you define dimensions and measures
once on a semantic layer, and serves the same numbers to charts, dashboards, the PostgreSQL port and an AI assistant.
This repository is the Community Edition, released under [AGPL-3.0](LICENSE). Commercial features are not in this repository.

## What you get

- **Versioned data**: pull from databases, APIs and uploaded files into immutable, versioned datasets that never change once published.
- **Define metrics once**: write dimensions, measures and views in a semantic model (Cube), and charts, dashboards, the PostgreSQL port and the AI assistant all use the same definitions. The SQL console and reports bound directly to data tables read the raw tables.
- **AI assistant**: ask about your data in plain language and get charts; when it proposes changes to models or reports, by default nothing is written until you approve.
- **Reports**: charts, dashboards, data apps and pivot tables, with sharing.
- **Open access**: SQL console, a PostgreSQL-protocol port and MCP, so outside tools and AI clients query with the caller's own permissions.
- **Permissions and version control**: row-level security and view and field permissions; definitions live in each space's built-in Git, with a record of every save, review and revert.

## Quickstart

You need Docker with Docker Compose v2:

```bash
git clone https://github.com/tfb-comb-ai/comb-ai.git
cd comb-ai
docker compose -f docker-compose.quickstart.yml -f docker-compose.quickstart.build.yml up -d --build
```

Open <http://localhost:8080>. There is no login, and 10 demo spaces appear about two minutes after start-up.

- Until the v0.1.1 images are published, use the full command above; without the second file Compose tries to pull images that don't exist yet and fails.
- This builds three images from source: the first build needs about 8 GB of free memory and takes 5–10 minutes on a 4-core machine.
- It's for trying Comb AI on your own machine: ports bind to `127.0.0.1`, and keys and passwords are fixed demo values.
- The AI assistant answers only after you allow the provider's host and add a model in Settings.

See the [deployment guide](docs/deployment.en.md) for mirrors, ports and production deployment.

## Screenshots

<p>
  <img alt="Dimensions and measures of the demo sales and refunds model (Chinese interface)" src=".github/assets/model.png" width="49%">
  <img alt="PostgreSQL access example on the model access page (Chinese interface)" src=".github/assets/access.png" width="49%">
</p>

Left: dimensions and measures of the demo sales and refunds model. Right: the PostgreSQL access example on the model
access page, with the token read from an environment variable. Both show the Chinese interface.
The color palette changes with the day of the week by default; these were taken on Monday (Sprout).

## Architecture

![Architecture overview](.github/assets/architecture.en.png)

The scheduler merges upstream data into versioned Parquet and publishes a PostgreSQL query replica; Cube Core does the
semantic computation on top; the API serves reports, the open API and the AI assistant. Row-level security is enforced
in one place (`queryRewrite` in `cube/cube.js`), and every query through a semantic model passes through it.
Entry points that query tables directly, such as the SQL console, bypass the semantic model and row-level security; space permissions control them instead.
See [Development and architecture](docs/development.en.md) for details and the directory layout.

## Community and commercial editions

| | Community | Commercial |
| --- | --- | --- |
| Datasets, semantic models, reports, AI assistant, SQL / PG port / MCP, built-in Git and review | ✓ | ✓ |
| Row-level security, view and field permissions | Up to 10 models | Unlimited |
| Tenants | Single tenant | Multi-tenant |
| Cube | Single instance | Multi-machine cluster |
| Directory sync, external Git, query performance analysis, advanced online office suite, assistant administration | | ✓ |

The Community Edition limit counts only models with row-level security or view and field permissions turned on; the total number of models is unlimited, and the built-in demo models don't count.
See [Community and commercial editions](docs/editions.en.md) for the full comparison, including connections and live
queries for each database.

## More

- Docs: [Deployment](docs/deployment.en.md) · [Development and architecture](docs/development.en.md) · [Known gaps and untested parts](docs/known-gaps.en.md)
- Contributing: [CONTRIBUTING.md](CONTRIBUTING.md)
- Security: report privately as described in [SECURITY.md](SECURITY.md)
- License: [AGPL-3.0](LICENSE); third-party components are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)
