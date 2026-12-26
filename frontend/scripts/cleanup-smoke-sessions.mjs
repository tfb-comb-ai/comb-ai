














import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const api = `${process.env.API_BASE || "http://127.0.0.1:8000"}/api/v1`;
const assistant = `${process.env.ASSISTANT_BASE || "http://127.0.0.1:8001"}/api/v1/assistant`;
const really = process.argv.includes("--delete");
const prefixes = (process.env.PREFIXES || "冒烟,写死数值")
  .split(",")
  .map((p) => p.trim())
  .filter(Boolean);
const credentials = JSON.parse(
  readFileSync(
    process.env.SHUZI_CREDENTIALS || join(homedir(), ".local/state/shuzi-demo/credentials.json"),
    "utf8",
  ),
);
const withFiles = process.argv.includes("--files");
const fileTitles = new Set(
  (
    process.env.FILE_TITLES ||
    "销售分析,销售分析（服务端执行）,经营月报,经营回顾,区域销售,无对话销售,归属冒烟,sales.xlsx,report.docx,review.pptx"
  )
    .split(",")
    .map((p) => p.trim()),
);
const wanted = process.env.ACCOUNTS?.split(",").map((a) => a.trim());
const accounts = credentials.accounts.filter((a) =>
  wanted ? wanted.includes(a.code) : a.code.startsWith("demo_"),
);

async function sessionsOf(token) {
  const all = new Map();
  for (const archived of [false, true]) {
    let before = null;
    for (let page = 0; page < 100; page++) {
      const query = new URLSearchParams({ archived: String(archived), limit: "200" });
      if (before) query.set("before", before);
      const res = await fetch(`${assistant}/sessions?${query}`, {
        headers: { authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error(`列对话 HTTP ${res.status}`);
      const rows = await res.json();
      let added = 0;
      for (const row of rows) if (!all.has(row.id) && all.set(row.id, row)) added += 1;
      const last = rows.at(-1)?.last_message_at;
      if (rows.length < 200 || !added || !last) break;
      before = last;
    }
  }
  return [...all.values()];
}

let total = 0;
let deleted = 0;
let fileTotal = 0;
let fileDeleted = 0;
for (const account of accounts) {
  const login = await fetch(`${api}/auth/password`, {
    method: "POST",
    body: new URLSearchParams({ username: account.code, password: account.password }),
  });
  if (!login.ok) {
    console.warn(`${account.code}：登录失败 HTTP ${login.status}，跳过`);
    continue;
  }
  const { access_token: token } = await login.json();
  if (withFiles) {
    const get = async (url) => {
      const res = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
      if (!res.ok) throw new Error(`${url} HTTP ${res.status}`);
      return res.json();
    };
    const seen = new Set();
    for (const space of await get(`${api}/spaces`)) {
      for (const f of await get(`${assistant}/files?space_id=${space.id}`)) {
        if (seen.has(f.id) || !fileTitles.has(f.title)) continue;
        seen.add(f.id);
        fileTotal += 1;
        console.log(`  [文件] ${account.code}  ${f.id}  ${f.title}  ${f.name}  ${f.updated_at}`);
        if (!really) continue;
        const res = await fetch(`${assistant}/files/${f.id}`, {
          method: "DELETE",
          headers: { authorization: `Bearer ${token}` },
        });
        if (res.status === 204 || res.status === 404) fileDeleted += 1;
        else console.warn(`    没删掉：HTTP ${res.status}`);
      }
    }
  }
  const hits = (await sessionsOf(token)).filter((s) =>
    prefixes.some((p) => (s.title ?? "").startsWith(p)),
  );
  if (!hits.length) continue;
  console.log(`${account.code}：${hits.length} 个`);
  for (const s of hits) {
    total += 1;
    console.log(`  ${s.id}  ${s.title}`);
    if (!really) continue;
    const res = await fetch(`${assistant}/sessions/${s.id}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${token}` },
    });
    if (res.status === 204 || res.status === 404) deleted += 1;
    else console.warn(`    没删掉：HTTP ${res.status}`);
  }
}
console.log(
  really
    ? `删了 ${deleted} / ${total} 个对话（前缀：${prefixes.join("、")}）`
    : `共 ${total} 个（前缀：${prefixes.join("、")}）；加 --delete 才删`,
);
if (withFiles)
  console.log(really ? `删了 ${fileDeleted} / ${fileTotal} 份文件` : `文件共 ${fileTotal} 份`);
