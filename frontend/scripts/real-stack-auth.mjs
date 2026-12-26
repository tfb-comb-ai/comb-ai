







import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";


export async function loginRealStack(api) {
  if (process.env.SHUZI_TOKEN) return session(api, { access_token: process.env.SHUZI_TOKEN });
  const user = process.env.SHUZI_USER || "demo_valuation_owner";
  const file =
    process.env.SHUZI_CREDENTIALS || join(homedir(), ".local/state/shuzi-demo/credentials.json");
  const account = JSON.parse(readFileSync(file, "utf8")).accounts.find((a) => a.code === user);
  assert.ok(account, `凭据文件里没有账号 ${user}（或设 SHUZI_TOKEN）`);
  return loginPassword(api, account.code, account.password);
}


export async function loginPassword(api, username, password) {
  const login = await fetch(`${api}/api/v1/auth/password`, {
    method: "POST",
    body: new URLSearchParams({ username, password }),
  });
  assert.ok(login.ok, `登录失败：HTTP ${login.status}`);
  return session(api, await login.json());
}

function session(api, tokens) {
  const call = async (method, path, body) => {
    const res = await fetch(`${api}/api/v1${path}`, {
      method,
      headers: {
        authorization: `Bearer ${tokens.access_token}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    assert.ok(res.ok, `${method} ${path} → HTTP ${res.status}\n${text.slice(0, 400)}`);
    return text ? JSON.parse(text) : null;
  };
  return { tokens, call };
}


export async function signInContext(context, tokens) {
  await context.addInitScript((t) => {
    try {
      localStorage.setItem("shuzi.access_token", t.access_token);
      if (t.refresh_token) localStorage.setItem("shuzi.refresh_token", t.refresh_token);
    } catch {

    }
  }, tokens);
}
