














import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  chmod,
  chown,
  cp,
  mkdir,
  open,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { hostname } from "node:os";
import { promisify } from "node:util";

const AGENT_VERSION = "2026-10-13";
const ALL_SERVICES = ["cube", "cube-refresh-worker", "cubestore"];


const KEY = /^(?:(?:CUBEJS|CUBESQL|CUBESTORE)_[A-Z0-9_]+|SHUZI_PG_OPTIONS)$/;
const SECRET_KEY = /^(?:CUBEJS_[A-Z0-9_]+|SHUZI_MODEL_API_URL)$/;
const HASH = /^[a-f0-9]{1,64}$/;
const NODE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const VERSION = /^\d+\.\d+\.\d+$/;

const IMAGE = /^[a-z0-9][a-z0-9._/-]*(?::[A-Za-z0-9._-]+)?@sha256:[a-f0-9]{64}$/;

const IMAGE_VARS = {
  cube: ["CUBE_IMAGE", "CUBE_VERSION"],
  "cube-refresh-worker": ["CUBE_REFRESH_IMAGE", "CUBE_REFRESH_VERSION"],
  cubestore: ["CUBESTORE_IMAGE", "CUBESTORE_VERSION"],
};

const url = process.env.SHUZI_PLATFORM_URL || process.env.SHUZI_MODEL_API_URL;
const token = process.env.SHUZI_JOIN_TOKEN || "";
const secret = process.env.CUBEJS_API_SECRET;
const dir = process.env.SHUZI_RUNTIME_DIR || "/runtime";
const interval = Number(process.env.SHUZI_AGENT_INTERVAL_MS) || 5000;
const readyUrl = process.env.SHUZI_CUBE_READY_URL || "http://cube:4000/readyz";
const docker = process.env.SHUZI_AGENT_DOCKER === "1" && token !== "";
const composeFile = process.env.SHUZI_NODE_COMPOSE || "/node/compose.yml";

const STALE_MS = 15000;



function parseServices(raw) {
  if (!raw) return ALL_SERVICES.map((service) => ({ service, url: "" }));
  return raw.split(",").map((item) => {
    const [service, ...rest] = item.trim().split("=");
    if (!ALL_SERVICES.includes(service)) throw new Error(`SHUZI_NODE_SERVICES 里有未知服务 ${service}`);
    return { service, url: rest.join("=") };
  });
}
const instances = parseServices(process.env.SHUZI_NODE_SERVICES);
const services = instances.map((item) => item.service);


const quote = (value) => `'${value.replaceAll("'", "'\\''")}'`;

function exportLines(env, allowed, what) {
  return Object.entries(env || {}).map(([key, value]) => {
    if (!allowed.test(key)) throw new Error(`${what} 有不合法的键 ${key}`);
    if (typeof value !== "string" || /[\0\n\r]/.test(value)) {
      throw new Error(`${what} 的 ${key} 值不合法`);
    }
    return `export ${key}=${quote(value)}`;
  });
}

function render(service, item) {
  if (!item || typeof item !== "object") throw new Error(`缺少 ${service} 的配置`);
  const { env, env_hash: hash, generation } = item;
  if (!HASH.test(hash || "")) throw new Error(`${service} 的摘要不合法`);
  if (!Number.isInteger(generation) || generation < 0) {
    throw new Error(`${service} 的重启号不合法`);
  }
  const lines = [`# shuzi-env ${hash}`, ...exportLines(env, KEY, service)];
  return [
    [`${dir}/${service}.env`, `${lines.join("\n")}\n`],
    [`${dir}/${service}.generation`, `${generation}\n`],
  ];
}


const secretsUid = Number(process.env.SHUZI_SECRETS_UID) || null;

async function writeAtomic(path, content, mode) {
  await writeFile(`${path}.tmp`, content, mode ? { mode } : undefined);
  if (mode) await chmod(`${path}.tmp`, mode);
  if (mode && secretsUid !== null) await chown(`${path}.tmp`, secretsUid, secretsUid);
  await rename(`${path}.tmp`, path);
}

async function readText(path) {
  try {
    return await readFile(path, "utf8");
  } catch {
    return null;
  }
}

async function deploymentMode() {
  if (docker) return "agent";
  try {
    const path = `${dir}/deployer.running`;
    const age = Date.now() - (await stat(path)).mtimeMs;
    const heartbeat = JSON.parse(await readFile(path, "utf8"));
    if (age >= 0 && age <= 15000 && Number.isFinite(Date.parse(heartbeat.started_at))) {
      return "host";
    }
  } catch {

  }
  return "pipeline";
}


const agentSecret = process.env.SHUZI_AGENT_SECRET || "";

async function call(path, init = {}, timeout = 10000) {
  const auth = token
    ? { "X-Shuzi-Join-Token": token }
    : agentSecret
      ? { "X-Shuzi-Agent-Secret": agentSecret }
      : { "X-Cube-Model-Secret": secret };
  const response = await fetch(`${url}${path}`, {
    ...init,
    headers: { ...auth, ...(init.headers || {}) },
    redirect: "error",
    signal: AbortSignal.timeout(timeout),
  });
  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).slice(0, 300);
    throw new Error(`${path} 返回 ${response.status} ${detail}`);
  }
  return response;
}

const post = (path, body) =>
  call(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const backend = { get: (path, timeout) => call(path, {}, timeout), post };

async function nodeId() {
  if (!token) return "local";
  const path = `${dir}/node-id`;
  const saved = (await readText(path))?.trim();
  if (saved && NODE_ID.test(saved)) return saved;
  const id = `n-${randomBytes(6).toString("hex")}`;
  await writeAtomic(path, `${id}\n`);
  return id;
}

let joined = false;

async function join(id) {
  const out = await (
    await backend.post("/internal/cube/nodes/join", {
      node_id: id,
      hostname: hostname(),
      address: process.env.SHUZI_NODE_ADDRESS || "",
      agent_version: AGENT_VERSION,
      instances,
    })
  ).json();
  if (token) {

    const lines = exportLines(out.secrets, SECRET_KEY, "secrets");
    await writeAtomic(`${dir}/secrets.env`, `${lines.join("\n")}\n`, 0o600);
  }
  joined = true;
}









const JAR_NAME = /^[a-z0-9-]+__[a-f0-9]{64}\.jar$/;
const DRIVER = /^[a-z0-9-]{1,32}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const jarDir = `${dir}/jars`;
const JAR_LIST = "jars.list";
const JAR_TIMEOUT_MS = Number(process.env.SHUZI_JAR_TIMEOUT_MS) || 600000;
let jarSync = null;
let jarRuns = 0;
let jarError = "";
let jarErrorTarget = null;
let jarCommittedTarget = null;
let jarSyncTarget = null;

const JDBC_SYNC_IN_PROGRESS = "JDBC_SYNC_IN_PROGRESS";

function jarTarget(list) {
  return [...new Set(list.map((item) => `${item?.driver}__${item?.sha256}.jar`))].sort().join("\n");
}

async function fetchJar(item, target) {
  const response = await backend.get(`/internal/cube/jdbc-drivers/${item.sha256}`, JAR_TIMEOUT_MS);
  const hash = createHash("sha256");
  const handle = await open(`${target}.tmp`, "w", 0o644);
  try {
    for await (const chunk of response.body) {
      hash.update(chunk);
      await handle.write(chunk);
    }
  } finally {
    await handle.close();
  }
  if (hash.digest("hex") !== item.sha256) {
    await rm(`${target}.tmp`, { force: true });
    throw new Error("下载内容的校验和不符");
  }
  await chmod(`${target}.tmp`, 0o644);
  if (secretsUid !== null) await chown(`${target}.tmp`, secretsUid, secretsUid);
  await rename(`${target}.tmp`, target);
}

async function syncJars(list, inUse) {
  await mkdir(jarDir, { recursive: true });
  await chmod(jarDir, 0o755);
  const wanted = new Map();
  for (const item of list) {
    if (!DRIVER.test(item?.driver || "") || !SHA256.test(item?.sha256 || "")) {
      throw new Error("驱动清单不合法");
    }
    wanted.set(`${item.driver}__${item.sha256}.jar`, item);
  }
  const errors = [];
  const present = new Set(await readdir(jarDir));
  for (const [name, item] of wanted) {
    if (present.has(name)) continue;
    try {
      await fetchJar(item, `${jarDir}/${name}`);
    } catch (error) {
      errors.push(`${item.driver}: ${String(error.message).slice(0, 300)}`);
    }
  }
  await writeAtomic(`${jarDir}/${JAR_LIST}`, [...wanted.keys()].map((name) => `${name}\n`).join(""), 0o644);
  for (const file of await readdir(jarDir)) {
    if (file !== JAR_LIST && !wanted.has(file) && !inUse.has(file)) {
      await rm(`${jarDir}/${file}`, { force: true });
    }
  }
  return errors.join("；");
}

async function presentJars() {
  try {
    return (await readdir(jarDir)).filter((file) => JAR_NAME.test(file)).sort();
  } catch {
    return [];
  }
}



async function probe() {
  try {
    const response = await fetch(readyUrl, { redirect: "error", signal: AbortSignal.timeout(3000) });
    return response.ok;
  } catch {
    return false;
  }
}

async function readiness(startedAt) {
  const path = `${dir}/cube.ready`;
  let state = { ready: false, ok: 0, fail: 0, started_at: null };
  try {
    state = { ...state, ...JSON.parse((await readText(path)) || "{}") };
  } catch {

  }
  if (startedAt && state.started_at !== startedAt) {

    state = { ready: false, ok: 0, fail: 0, started_at: startedAt };
  }
  if (await probe()) {
    state.ok += 1;
    state.fail = 0;
    if (state.ok >= 2) state.ready = true;
  } else {
    state.fail += 1;
    state.ok = 0;
    if (state.fail >= 3) state.ready = false;
  }
  await writeAtomic(path, JSON.stringify(state));
  return state.ready;
}



const run = promisify(execFile);



const switching = new Map();
const switchErrors = {};

async function readImages(path) {
  const current = {};
  for (const line of ((await readText(path)) || "").split("\n")) {
    const match = /^([A-Z_]+)=(.*)$/.exec(line);
    if (match) current[match[1]] = match[2];
  }
  return current;
}

const writeImages = (path, values) =>
  writeAtomic(path, `${Object.entries(values).map(([key, value]) => `${key}=${value}`).join("\n")}\n`);



async function switchImages(config, report, errors) {
  const path = `${dir}/images.env`;
  for (const service of services) {
    if (switching.has(service)) continue;
    const item = config.services?.[service];
    if (!item?.image) continue;
    const current = await readImages(path);
    const [imageVar, versionVar] = IMAGE_VARS[service];
    const running = report[service]?.version;
    if (current[imageVar] === item.image && (!running || running === item.version)) continue;
    if (!IMAGE.test(item.image) || !VERSION.test(item.version || "")) {
      errors[service] = `拒绝切换：镜像 ${String(item.image).slice(0, 200)} 没有按摘要固定`;
      continue;
    }
    const previous = { [imageVar]: current[imageVar], [versionVar]: current[versionVar] };
    await writeImages(path, { ...current, [imageVar]: item.image, [versionVar]: item.version });

    const args = ["compose", "-f", composeFile, "--env-file", path, "up", "-d", "--no-deps", service];
    const task = run("docker", args, { timeout: 600000 })
      .then(() => {
        delete switchErrors[service];
      })
      .catch(async (error) => {
        switchErrors[service] = `切换到 ${item.version} 失败：${String(error.message).slice(0, 500)}`;

        const latest = await readImages(path);
        for (const [key, value] of Object.entries(previous)) {
          if (value === undefined) delete latest[key];
          else latest[key] = value;
        }
        await writeImages(path, latest);
      })
      .finally(() => switching.delete(service));
    switching.set(service, task);
  }
  Object.assign(errors, switchErrors);
}

async function round() {
  await mkdir(dir, { recursive: true });
  const id = await nodeId();
  if (!joined) await join(id);
  const query = token ? `?node=${encodeURIComponent(id)}` : "";
  const config = await (await backend.get("/internal/cube/runtime-config" + query)).json();

  const files = services.flatMap((service) => render(service, config.services?.[service]));
  for (const [path, content] of files) await writeAtomic(path, content);

  const report = {};
  for (const service of services) {
    try {
      const path = `${dir}/${service}.running`;
      if (Date.now() - (await stat(path)).mtimeMs > STALE_MS) continue;
      const running = JSON.parse(await readFile(path, "utf8"));
      if (!VERSION.test(running.version || "")) delete running.version;
      report[service] = running;
    } catch {

    }
  }

  let jdbc = {};
  if (Array.isArray(config.jdbc)) {
    const target = jarTarget(config.jdbc);
    const inUse = new Set(
      Object.values(report).flatMap((item) => String(item.jars || "").split(",")).filter(Boolean),
    );
    if (!jarSync) {
      jarRuns += 1;
      jarSyncTarget = target;
      jarSync = syncJars(config.jdbc, inUse)
        .then((error) => {
          jarError = error;
          jarErrorTarget = target;

          jarCommittedTarget = error ? null : target;
        })
        .catch((error) => {
          jarError = String(error.message).slice(0, 500);
          jarErrorTarget = target;
          jarCommittedTarget = null;
        })
        .finally(() => {
          jarSync = null;
          jarSyncTarget = null;
        });
    }
    const jars = await presentJars();

    const error = jarErrorTarget === target ? jarError : "";
    jdbc = {
      jars,
      jars_error:
        error ||
        (jarCommittedTarget !== target || (jarSync && jarSyncTarget !== target)
          ? JDBC_SYNC_IN_PROGRESS
          : ""),
    };
  }
  const errors = {};
  if (docker) await switchImages(config, report, errors);

  if (report.cube) report.cube.ready = await readiness(report.cube.started_at || null);
  for (const [service, error] of Object.entries(errors)) {

    const base = report[service] || (service === "cube" ? { ready: false } : {});
    report[service] = { ...base, error };
  }

  const cube_js = /^[a-f0-9]{64}$/.test(report.cube?.cube_js || "") ? report.cube.cube_js : undefined;
  await backend.post("/internal/cube/runtime-status", {
    node_id: id,
    agent_version: AGENT_VERSION,
    ...(config.deployment_reporting === true ? { deployment_mode: await deploymentMode() } : {}),
    cube_js,
    ...jdbc,
    services: report,
  });
}




async function seed() {
  const from = process.env.SHUZI_SEED_FROM;
  const to = process.env.SHUZI_SEED_TO;
  if (!from || !to) return;
  await cp(from, to, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  await chown(dir, 0, secretsUid ?? 1001);
  await chmod(dir, 0o2770);
}

await seed();

if (process.argv.includes("--once")) {
  try {
    await round();

    const synced = jarRuns > 0;
    await Promise.allSettled([...switching.values(), jarSync]);
    if (synced) await round();
  } catch (error) {
    console.error(`cube-agent: ${error.message}`);
    process.exit(1);
  }
} else {
  for (;;) {
    try {
      await round();
    } catch (error) {
      console.error(`cube-agent: ${error.message}`);
    }
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
}
