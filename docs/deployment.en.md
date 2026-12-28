# Deployment

[简体中文](deployment.md) | **English**

## Quickstart (local trial)

You need Docker with Docker Compose v2. Prebuilt images exist for x86 and arm64 (including Apple-silicon Macs), so nothing is built locally.

```bash
git clone https://github.com/tfb-comb-ai/comb-ai.git
cd comb-ai
docker compose -f docker-compose.quickstart.yml up -d
```

Then open <http://localhost:8080>. The first start downloads the images, depending on your network;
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
For a real deployment, use `docker-compose.prod.yml` (see "Production deployment" below).

Useful settings, passed as environment variables in front of the command:

| Variable | Default | Use |
| --- | --- | --- |
| `COMB_PORT` | `8080` | Port of the web page |
| `COMB_IMAGE_PREFIX` | `ghcr.io/tfb-comb-ai/comb-ai` | Prefix of the three images; point it at a registry mirror to pull from there |
| `COMB_VERSION` | this release's version | Set another version to pull that release's images |
| `CUBE_IMAGE` | the official `cubejs/cube` image without a JDK | Switch to the JDK image to use Hive / Spark direct queries (see below) |

Quickstart runs Cube from the official image without a JDK (it exists for both amd64 and arm64), so **Hive and Spark direct
queries don't work there** (extracting data from them still does); a query tells you how to switch. The official JDK image is
x86 (amd64) only. On an x86 machine, put
`CUBE_IMAGE=cubejs/cube:v1.8.31-jdk@sha256:dc19265d9cc833350ecb0a5d606dab3327c272431be11db5290138f4b3f32380` in front of the
command. Production deployments
(`docker-compose.prod.yml`) always use the JDK image.

Stop it with `docker compose -f docker-compose.quickstart.yml down`, and add `-v` to delete the data as well.

To build from source (after changing code, or when the images can't be pulled), add one more file. The first build needs about
8 GB of free memory (the front-end build is the heavy step) and takes about 5–10 minutes on a 4-core machine:

```bash
docker compose -f docker-compose.quickstart.yml -f docker-compose.quickstart.build.yml up -d --build
```

| Variable | Default | Use |
| --- | --- | --- |
| `PIP_INDEX_URL`, `NPM_REGISTRY` | official registries | Package mirrors, e.g. `https://pypi.tuna.tsinghua.edu.cn/simple` and `https://registry.npmmirror.com` in mainland China |
| `PYTHON_IMAGE`, `NODE_IMAGE`, `NGINX_IMAGE` | Docker Hub images | Base images from a registry mirror |
| `CRAFT_GITHUB_PROXY` | empty | Prefix for downloading the office suite's web bundle from GitHub when GitHub is unreachable |

## Production deployment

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

Create the AI assistant's account and schema as a superuser too, connected to `shuzi_metadata`; the SQL is in "数据库账号" in [`assistant/README.md`](../assistant/README.md).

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

