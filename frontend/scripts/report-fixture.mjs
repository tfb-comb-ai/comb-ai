





import { reportIdOf } from "./code-fixtures.mjs";

export async function reportFixture(page, tool, _modelIndex = 0, datasetId = "demo_trade") {
  const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
  const api = page.context().request;
  const call = async (method, path, data) => {
    const response = await api.fetch(base + "/api/v1" + path, { method, data });
    if (!response.ok())
      throw Error(`${method} ${path} → ${response.status()} ${await response.text()}`);
    return response.status() === 204 ? null : response.json();
  };
  const space = (await call("GET", "/spaces")).find((s) => s.kind === "personal");
  if (!space) throw Error("Requires a personal space");
  const code = `/spaces/${space.id}/code`;
  const name = "浏览器验收-" + tool + "-" + Date.now();
  const path = `/resources/${tool}/${encodeURIComponent(name)}`;
  await ship(call, code, `验收：新建${name}`, (change) =>
    call("PUT", `${code}/changes/${change}${path}`, {
      definition: {
        kind: tool,
        binding: { kind: "dataset", dataset_id: datasetId, version: null },
        config: tool === "graphic" ? [] : {},
      },
      base: {},
      name,
    }),
  );
  const id = reportIdOf(space.id, tool, name);


  const changes = new Set();
  return {
    url: base + (tool === "graphic" ? "/graphic-walker" : "/perspective") + "?file=" + id,

    rename: (next) =>
      ship(call, code, `验收：改名${name}`, async (change) => {
        const current = await call("GET", `${code}/changes/${change}${path}`);
        await call("PUT", `${code}/changes/${change}${path}`, {
          definition: current.definition,
          base: current.files,
          name: next,
        });
      }),

    saved: async () => {
      const change = await page.evaluate(
        (suffix) =>
          Object.entries(localStorage).find(
            ([key]) => key.startsWith("code.current-change.") && key.endsWith(suffix),
          )?.[1],
        "." + space.id,
      );
      if (!change) throw Error("页面还没有当前变更");
      changes.add(change);
      return { change, document: await call("GET", `${code}/changes/${change}${path}`) };
    },

    write: (change, definition, base) =>
      call("PUT", `${code}/changes/${change}${path}`, { definition, base, name }),
    cleanup: async () => {
      for (const change of changes) await call("POST", `${code}/changes/${change}/close`);
      await ship(call, code, `验收：清理${name}`, async (change) => {
        const current = await call("GET", `${code}/changes/${change}${path}`);
        await call("DELETE", `${code}/changes/${change}${path}`, { base: current.files });
      });
    },
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));


async function ship(call, code, title, write) {
  const change = (await call("POST", `${code}/changes`, { title })).id;
  await write(change);
  await call("POST", `${code}/changes/${change}/commit`, {});
  const { protection } = await call("GET", code);
  await call("PUT", `${code}/settings`, {
    required_approvals: 0,
    require_code_owner_review: false,
    allow_self_approval: true,
  });
  let head;
  try {
    await call("POST", `${code}/changes/${change}/submit`);
    head = (await call("POST", `${code}/changes/${change}/merge`)).merge_commit;
  } finally {
    await call("PUT", `${code}/settings`, protection);
  }

  const deployments = () => call("GET", `${code}/environments/production/deployments`);
  if (!(await deployments()).some((d) => d.commit === head))
    await call("POST", `${code}/environments/production/deployments`, { kind: "deploy" });
  for (let deadline = Date.now() + 120_000; Date.now() < deadline; await sleep(1000)) {
    const mine = (await deployments()).find((d) => d.commit === head);
    if (!mine || ["queued", "running"].includes(mine.status)) continue;
    if (mine.status !== "succeeded") throw Error(`部署失败：${mine.error}`);
    return;
  }
  throw Error("部署超时");
}
