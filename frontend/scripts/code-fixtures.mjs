import { createHash } from "node:crypto";


const jsonb = (value) =>
  Array.isArray(value)
    ? value.map(jsonb)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.entries(value)
            .sort(
              ([a], [b]) =>
                Buffer.byteLength(a) - Buffer.byteLength(b) ||
                Buffer.compare(Buffer.from(a), Buffer.from(b)),
            )
            .map(([k, v]) => [k, jsonb(v)]),
        )
      : value;

const SERVER_DEFAULTS = {
  workflow: { description: "", schedule: null, error_handlers: [], lane: "", timeout_seconds: 0 },
  model: { folder_id: null, localizations: {} },
};
const withDefaults = (kind, definition) =>
  definition && typeof definition === "object"
    ? { ...SERVER_DEFAULTS[kind], ...definition }
    : definition;




















const SHA = (kind, code, version) => `${"0".repeat(20)}${kind}${code}`.slice(-24) + `v${version}`;

export function createCodeFixture({
  level = "admin",
  datasets = {},
  models = {},
  charts = {},
  dashboards = {},
  dataapps = {},
  workflows = {},

  files = {},
  spaceId = "visual-space",
} = {}) {

  const resources = new Map();
  const add = (kind, map, nameOf = (definition) => definition.name) => {
    for (const [code, definition] of Object.entries(map))
      resources.set(`${kind}/${code}`, {
        definition,
        name: nameOf(definition) ?? code,
        version: 1,
      });
  };
  add("dataset", datasets);
  add("model", models);
  add("chart", charts);
  add("dashboard", dashboards);
  add("dataapp", dataapps);
  add("workflow", workflows);


  const textFiles = new Map(
    Object.entries(files).map(([path, content]) => [path, { content, version: 1 }]),
  );
  const blobOf = (path) => {
    const entry = textFiles.get(path);
    return entry
      ? `${String(entry.version % 10).repeat(32)}${path.length.toString(16).padStart(8, "0")}`
      : null;
  };
  const fileWrites = [];


  const live = new Map();

  const bumped = new Set();

  const versions = new Map();

  const committed = new Map();
  const access = { level };
  let environment = {
    id: "env-visual",
    name: "production",
    auto_deploy: true,
    connections: {},
    uploads: {},
    row_policies: {},
    deployed_commit: null,
    deployment: null,
    active: null,
    refresh_cron: null,
    revision: 1,
  };
  const changes = [];
  const writes = [];

  const previewBuilds = [];

  let protection = {
    required_approvals: 1,
    require_code_owner_review: false,
    allow_self_approval: false,
  };

  let nextPublish = null;

  let preflightOverride = null;

  let returned = null;

  let results = [];

  let requestItems = [];

  let extraTodos = [];

  let notices = [];

  let historyItems = [];

  let problemItems = [];

  let applyReady = false;
  let applyBlockedReason = null;

  let reviewRequired = false;
  const reviewRequests = [];
  const applies = [];

  const applyErrors = [];



  let modelApplyReady = false;
  const stashes = new Map();
  let checkSerial = 1;
  let checkResult = null;
  const checks = [];

  const usedBy = new Map();

  let nextRestore = null;

  let staleItems = [];

  let syncResults = [];

  let presenceOthers = [];

  let cleanupClosed = 0;

  let nextApprove = null;
  const polls = new Map();

  let nextFailure = null;
  const failing = new Map();
  const now = () => new Date().toISOString();
  const doc = (kind, code) => {
    const found = resources.get(`${kind}/${code}`);
    if (!found) return undefined;
    return {
      kind,
      code,
      directory: code,
      name: found.name,
      files: { [`${kind}.yaml`]: SHA(kind, code, found.version) },
      definition: found.definition,

      issues: found.issues ?? [],
    };
  };
  const summary = (change) => ({
    id: change.id,
    title: change.title,
    status: change.status ?? "open",
    created_by: "visual",
    created_at: change.at,
    updated_at: change.at,
    head: "a".repeat(40),
    pending_files: change.pending,
    conflicts: [],
    updating: false,
  });
  const detail = (change) => ({
    ...summary(change),
    description: "",
    contributors: ["visual"],
    reviews: [],
    changes: [],
    mergeability: {
      can_merge: false,
      approvals: 0,
      required_approvals: 1,
      reasons: [],
      owners_missing: [],
      conflicts_with_main: [],
    },
    merge_commit: null,
  });
  const ok = (body, status = 200) => ({ status, body });
  const fail = (status, code, message, params) => ({
    status,
    body: { error: { code, message, request_id: "visual", ...(params ? { params } : {}) } },
  });

  const touch = (change, kind, code, status) => {
    change.items ??= new Map();
    change.items.set(`${kind}:${code}`, {
      kind,
      code,
      name: resources.get(`${kind}/${code}`)?.name ?? code,
      status,
    });
  };
  const applyRecord = (entry, state = "applied") => ({
    id: entry.id,
    created_by: "visual",
    created_by_name: "设计验收",
    created_at: entry.at,
    finished_at: entry.at,
    note: entry.note,
    base_commit: "b".repeat(40),
    candidate_commit: entry.commit ?? "d".repeat(40),
    environment_commit: "e".repeat(40),
    state,
    error: "",
    resources: entry.items.map(({ kind, code, op }) => ({ kind, code, op })),
  });


  const modelRecord = (entry) => {
    const stages = [
      {
        state: "queued",
        progress: {
          stage: "waiting",
          ahead: [
            { type: "deployment", id: "dep-x", title: "发布 月度看板", created_by_name: "李四" },
          ],
          ahead_total: 1,
        },
      },
      { state: "building", progress: { stage: "compiling", ahead: [], ahead_total: 0 } },
      { state: "building", progress: { stage: "switching", ahead: [], ahead_total: 0 } },
      { state: "applied", progress: null },
    ];
    return {
      ...applyRecord(entry, stages[entry.step].state),
      deployment_id: `dep-${entry.id}`,
      progress: stages[entry.step].progress,
      environment_commit: entry.step === 3 ? "e".repeat(40) : null,
    };
  };


  const inboxItems = () => [
    ...requestItems
      .filter((r) => changes.find((c) => c.id === r.id)?.status === "review")
      .map((r) => ({ ...todo("publish", r), title: r.title, at: r.updated_at })),
    ...reviewRequests
      .filter((r) => r.state === "pending_review" && r.created_by !== "visual-review")
      .map((r) => ({
        ...todo("apply", r),
        title: r.title,
        resources: r.resources.map(({ kind, code }) => ({ kind, code })),
        at: r.created_at,
      })),
    ...extraTodos,
  ];
  const todo = (source, r) => ({
    kind: "approve",
    source,
    id: r.id,
    space_id: r.space_id ?? spaceId,
    space_name: r.space_name ?? "",
    actor: r.created_by,
    actor_name: r.created_by_name,
  });

  function handle(method, path, body, query = new URLSearchParams()) {
    if (path === "/inbox" && method === "GET") return ok({ items: inboxItems(), notices });
    if (path === "/inbox/read" && method === "POST") {
      writes.push({ method, path, kind: "inbox-read", body });
      notices = notices.map((n) => (body.ids.includes(n.id) ? { ...n, read: true } : n));
      return ok(null);
    }
    const match = path.match(/^\/spaces\/([^/]+)\/code(\/.*)?$/);
    if (!match) return undefined;
    const rest = match[2] ?? "";
    if (method === "GET" && rest === "")
      return ok({
        id: "repo-visual",
        space_id: spaceId,
        default_branch: "main",
        head: "b".repeat(40),
        level: access.level,
        protection,
        protected: protection.required_approvals > 0 || protection.require_code_owner_review,
        apply_ready: applyReady,
        apply_blocked_reason: applyReady ? null : applyBlockedReason,
        model_apply_ready: modelApplyReady,
        review_required: reviewRequired,
      });

    const mine = () =>
      [...changes]
        .reverse()
        .find((c) => !c.other && ["open", "review"].includes(c.status ?? "open"));
    const draftView = (c) => ({
      id: c.id,
      status: c.status ?? "open",
      head: "a".repeat(40),
      updated_at: c.at,
      changed: c.pending,
      returned: (c.status ?? "open") === "open" ? returned : null,
      items: [...(c.items?.values() ?? [])],
    });
    if (rest === "/draft") {
      if (method === "GET") return ok(mine() ? draftView(mine()) : null);
      if (method === "POST") {
        if (access.level === "view" || access.level === "none")
          return fail(
            403,
            "FORBIDDEN",
            "缺少空间权限「代码仓库 · 查看（code.view）」：请空间所有者在「空间设置」的成员或角色里给你加上这一项（或包含它的角色）。你现在没有任何代码仓库权限",
          );
        let change = mine();
        if (!change) {
          change = { id: `change-${changes.length + 1}`, title: "草稿", at: now(), pending: 0 };
          changes.push(change);
          writes.push({ method, path, kind: "draft" });
        }
        return ok(draftView(change));
      }
      if (method === "DELETE") {
        const change = mine();
        if (change) {
          change.status = "closed";
          writes.push({ method, path, kind: "discard" });
        }
        return { status: 204, body: undefined };
      }
    }

    const approvalOf = () => {
      const unprotected = !(
        protection.required_approvals > 0 || protection.require_code_owner_review
      );
      if (unprotected) return "none";
      const canSelf =
        ["review", "admin"].includes(access.level) &&
        protection.allow_self_approval &&
        protection.required_approvals <= 1;
      return canSelf ? "self" : "needed";
    };
    if (method === "GET" && rest === "/tree")
      return ok({
        commit: "b".repeat(40),
        files: [...textFiles.keys()].map((path) => ({ path, blob: blobOf(path) })),
      });
    if (method === "GET" && rest === "/file") {
      const path = query.get("path") ?? "";
      const entry = textFiles.get(path);
      if (!entry) return fail(404, "NOT_FOUND", "文件不存在");
      return ok({ path, blob: blobOf(path), content: entry.content, uncommitted: false });
    }
    const fileWrite = rest.match(/^\/changes\/([^/]+)\/files$/);
    if (fileWrite && method === "PUT") {
      const current = blobOf(body.path);
      if ((body.expected_blob ?? null) !== current)
        return fail(409, "EDIT_CONFLICT", "文件已被其他人修改，请重新读取后再保存");
      const version = (textFiles.get(body.path)?.version ?? 0) + 1;
      textFiles.set(body.path, { content: body.content, version });
      fileWrites.push({ change: fileWrite[1], path: body.path, content: body.content });
      return ok({
        path: body.path,
        blob: blobOf(body.path),
        content: body.content,
        uncommitted: true,
      });
    }
    if (fileWrite && method === "DELETE") {
      const path = query.get("path") ?? "";
      if ((query.get("expected_blob") ?? null) !== blobOf(path))
        return fail(409, "EDIT_CONFLICT", "文件已被其他人修改，请重新读取后再保存");
      textFiles.delete(path);
      fileWrites.push({ change: fileWrite[1], path, deleted: true });
      return { status: 204, body: undefined };
    }
    const preflight = rest.match(/^\/changes\/([^/]+)\/preflight$/);
    if (preflight && method === "GET") {
      const change = changes.find((c) => c.id === preflight[1]);
      if (!change) return fail(404, "NOT_FOUND", "变更不存在");
      const changed = change.pending > 0;
      return ok({
        changes: changed
          ? [{ kind: "dataset", code: "sales_prep", name: "销售数据准备", status: "modified" }]
          : [],
        affected: [],
        blockers: changed ? [] : [{ kind: "empty", message: "没有可发布的改动", paths: [] }],
        warnings: [],
        approval: approvalOf(),
        ...preflightOverride,
      });
    }
    const withdraw = rest.match(/^\/changes\/([^/]+)\/withdraw$/);
    if (withdraw && method === "POST") {
      const change = changes.find((c) => c.id === withdraw[1]);
      if (!change) return fail(404, "NOT_FOUND", "变更不存在");
      if (change.status !== "review") return fail(409, "CONFLICT", "这份草稿没有在等批准");
      change.status = "open";
      writes.push({ method, path, kind: "withdraw" });
      return ok(draftView(change));
    }


    if (/^\/stash\/[^/]+\/[^/]+\/from-draft$/.test(rest) && method === "POST") {
      writes.push({ method, path, kind: "stash-from-draft" });
      return ok(null);
    }

    if (rest === "/stash" && method === "GET") return ok([...stashes.values()]);
    const stashMatch = rest.match(/^\/stash\/([^/]+)\/([^/]+)$/);
    if (stashMatch) {
      const key = `${stashMatch[1]}/${decodeURIComponent(stashMatch[2])}`;
      const current = stashes.get(key) ?? null;
      if (method === "GET") return ok(current);
      if (method === "DELETE") {
        stashes.delete(key);
        writes.push({ method, path, kind: "stash-delete" });
        return { status: 204, body: undefined };
      }
      if (method === "PUT") {
        writes.push({ method, path, kind: "stash", body });
        if ((body.expected_revision ?? null) !== (current?.revision ?? null))
          return fail(409, "STASH_CONFLICT", "这份修改在另一个标签页里变了", { stash: current });
        const saved = {
          kind: stashMatch[1],
          code: decodeURIComponent(stashMatch[2]),
          definition: jsonb(body.definition),
          base: jsonb(body.base ?? {}),
          revision: (current?.revision ?? 0) + 1,
          updated_at: now(),
        };
        stashes.set(key, saved);
        return ok(saved);
      }
    }

    const checkOf = () => ({
      check_id: `chk-${checkSerial}`,
      base_commit: "b".repeat(40),
      blockers: [],
      broken: [],
      hidden_broken: 0,
      recreated: [],
      hidden_recreated: 0,
      using: 0,
      ...checkResult,
    });

    const staleBase = () =>
      (body?.items ?? []).some(
        (i) =>
          bumped.has(`${i.kind}/${i.code}`) &&
          JSON.stringify(i.base ?? {}) !== JSON.stringify(doc(i.kind, i.code)?.files ?? {}),
      );
    if (rest === "/apply/check" && method === "POST") {
      checks.push(body);
      writes.push({ method, path, kind: "apply-check", body });
      if (staleBase()) return fail(409, "EDIT_CONFLICT", "资源已被其他人修改，请重新读取后再试");
      return ok(checkOf());
    }
    if (
      rest === "/apply" &&
      method === "POST" &&

      ["model", "dataset", "workflow", "table", "script"].includes(body.items?.[0]?.kind)
    ) {
      writes.push({ method, path, kind: "apply", body });
      if (staleBase()) return fail(409, "EDIT_CONFLICT", "资源已被其他人修改，请重新读取后再试");
      const error = applyErrors.shift();
      if (error)
        return fail(error.status ?? 409, error.code, error.message ?? error.code, error.params);
      const check = checkOf();
      if (body.check_id !== check.check_id)
        return fail(409, "CHECK_STALE", "确认之后内容或影响范围变了", { check });
      const blocking = check.blockers.filter(
        (b) => !(b.kind === "recreated" && body.confirm_recreated),
      );
      if (blocking.length) return fail(409, "APPLY_BLOCKED", blocking[0].message, { check });
      const entry = {
        id: `apply-${applies.length + 1}`,
        at: now(),
        note: body.note ?? "",
        items: body.items,
        before: body.items.map((i) => [i.kind, i.code, resources.get(`${i.kind}/${i.code}`)]),
        reverted: false,
        model: true,
        step: 0,
        discardDraft: !!body.discard_draft,
        commit: String(applies.length + 1).padStart(40, "c"),
      };
      applies.push(entry);
      return ok(modelRecord(entry));
    }

    if (rest === "/apply/request" && method === "POST") {
      writes.push({ method, path, kind: "apply-request", body });
      const record = {
        id: `req-${reviewRequests.length + 1}`,
        created_by: "visual-review",
        created_by_name: "设计验收",
        created_at: now(),
        finished_at: null,
        note: body.note ?? "",
        base_commit: "b".repeat(40),
        state: "pending_review",
        error: "",
        resources: body.items.map(({ kind, code, op, definition }) => ({
          kind,
          code,
          op,
          name: definition?.name ?? "",
        })),
        title: body.note || body.items.map((i) => i.definition?.name || i.code).join("、"),
        request: body,
      };
      reviewRequests.push(record);
      return ok(record);
    }
    if (rest === "/apply/requests" && method === "GET")
      return ok(reviewRequests.filter((r) => ["pending_review", "returned"].includes(r.state)));
    const decide = rest.match(/^\/applies\/([^/]+)\/(approve|return|withdraw)$/);
    if (decide && method === "POST") {
      writes.push({ method, path, kind: `apply-${decide[2]}`, body });
      const record = reviewRequests.find((r) => r.id === decide[1]);
      if (!record || record.state !== "pending_review") return fail(409, "CONFLICT", "已处理过");
      if (decide[2] !== "approve") {
        record.state = decide[2] === "return" ? "returned" : "withdrawn";
        record.error = body?.comment ?? "";
        record.finished_at = now();
        return ok(record);
      }
      const entry = {
        id: `apply-${applies.length + 1}`,
        at: now(),
        note: record.note,
        items: record.request.items,
        before: [],
        reverted: false,
        model: ["model", "dataset"].includes(record.request.items[0]?.kind),
        step: 0,
      };
      applies.push(entry);
      record.state = "approved";
      record.result_id = entry.id;
      return ok({
        ...(entry.model ? modelRecord(entry) : applyRecord(entry)),
        created_by: record.created_by,
      });
    }
    const oneApply = rest.match(/^\/applies\/([^/]+)$/);
    if (oneApply && method === "GET") {
      const entry = applies.find((a) => a.id === oneApply[1]);
      if (!entry) return fail(404, "NOT_FOUND", "应用记录不存在");
      if (entry.model && entry.step < 3) {
        entry.step += 1;
        if (entry.step === 3) {
          for (const i of entry.items)
            resources.set(`${i.kind}/${i.code}`, {
              definition: withDefaults(i.kind, i.definition),
              name: i.definition?.name ?? i.code,
              version: (resources.get(`${i.kind}/${i.code}`)?.version ?? 0) + 1,
            });
          for (const i of entry.items)
            if (entry.commit)
              committed.set(`${i.kind}/${i.code}@${entry.commit}`, doc(i.kind, i.code));

          for (const i of entry.items) {
            const key = `${i.kind}/${i.code}`;
            if (!(stashes.get(key)?.updated_at > entry.at)) stashes.delete(key);
          }

          if (entry.discardDraft)
            for (const i of entry.items) mine()?.items?.delete(`${i.kind}:${i.code}`);
        }
      }
      return ok(entry.model ? modelRecord(entry) : applyRecord(entry));
    }

    if (rest === "/apply" && method === "POST") {
      writes.push({ method, path, kind: "apply", body });
      const error = applyErrors.shift();
      if (error)
        return fail(error.status ?? 409, error.code, error.message ?? error.code, error.params);
      if (!applyReady) return fail(409, "APPLY_NOT_AVAILABLE", "这个空间发布要别人批准");
      const conflicts = body.items.filter((i) => mine()?.items?.has(`${i.kind}:${i.code}`));
      if (conflicts.length && !body.discard_draft)
        return fail(409, "DRAFT_HAS_CHANGES", "草稿里有这些报表的修改", {
          resources: conflicts.map(({ kind, code }) => ({ kind, code })),
        });
      for (const i of conflicts) mine().items.delete(`${i.kind}:${i.code}`);
      const entry = {
        id: `apply-${applies.length + 1}`,
        at: now(),
        note: body.note ?? "",
        items: body.items,
        before: body.items.map((i) => [i.kind, i.code, resources.get(`${i.kind}/${i.code}`)]),
        reverted: false,
      };
      for (const i of body.items) {
        const key = `${i.kind}/${i.code}`;
        if (i.op === "delete") resources.delete(key);
        else if (i.op === "save")
          resources.set(key, {
            definition: withDefaults(i.kind, i.definition),
            name: i.name ?? resources.get(key)?.name ?? i.code,
            version: (resources.get(key)?.version ?? 0) + 1,
          });
      }
      applies.push(entry);
      return ok(applyRecord(entry));
    }
    const revert = rest.match(/^\/applies\/([^/]+)\/revert$/);
    if (revert && method === "POST") {
      const entry = applies.find((a) => a.id === revert[1]);
      if (!entry) return fail(404, "NOT_FOUND", "应用记录不存在");
      writes.push({ method, path, kind: "revert", id: entry.id });
      for (const [kind, code, previous] of entry.before)
        if (previous)
          resources.set(`${kind}/${code}`, { ...previous, version: previous.version + 2 });
        else resources.delete(`${kind}/${code}`);
      entry.reverted = true;
      const record = { ...entry, id: `apply-${applies.length + 1}`, note: `撤销 ${entry.id}` };
      applies.push({ ...record, before: [], reverted: false });
      return ok({ record: applyRecord(record), skipped: [] });
    }
    if (rest === "/draft/discard" && method === "POST") {
      const change = mine();
      writes.push({ method, path, kind: "draft-discard", body });
      for (const r of body?.resources ?? []) change?.items?.delete(`${r.kind}:${r.code}`);
      return ok(change ? draftView(change) : null);
    }
    const references = rest.match(/^\/resources\/chart\/([^/]+)\/references$/);
    if (references && method === "GET") {
      const code = decodeURIComponent(references[1]);
      return ok({
        kind: "chart",
        code,
        uses: [],
        used_by: (usedBy.get(code) ?? []).map((c) => ({ kind: "dashboard", code: c, name: c })),
      });
    }
    if (rest === "/publish-results" && method === "GET") return ok(results);
    if (rest === "/publish-requests" && method === "GET")
      return ok(
        requestItems.filter(
          (r) =>
            (r.space_id ?? spaceId) === decodeURIComponent(match[1]) &&
            (!query.get("change") || r.id === query.get("change")) &&
            changes.find((c) => c.id === r.id)?.status === "review",
        ),
      );
    if (rest === "/problems" && method === "GET")
      return ok({
        problems: problemItems,
        checked_at: new Date().toISOString(),
        checked_commit: "c0ffee1234567890c0ffee1234567890c0ffee12",
        environment: "production",
      });
    if (rest === "/publish-history" && method === "GET") {
      const before = query.get("before");
      const limit = Number(query.get("limit") ?? 20);
      return ok(
        historyItems
          .filter((r) => !before || Date.parse(r.merged_at) < Date.parse(before))
          .slice(0, limit),
      );
    }

    if (rest === "/activity" && method === "GET") {
      const before = query.get("before");
      const limit = Number(query.get("limit") ?? 20);
      const [kind, code] = [query.get("kind"), query.get("code")];
      const touches = (changes) => !kind || changes.some((c) => c.kind === kind && c.code === code);
      const status = { save: "modified", move: "modified", delete: "deleted" };
      const fromApplies = applies.map((entry) => {
        const changes = entry.items.map((i) => ({
          kind: i.kind,
          code: i.code,
          name: i.name ?? resources.get(`${i.kind}/${i.code}`)?.name ?? i.code,
          status: status[i.op],
        }));
        return {
          type: "apply",
          id: entry.id,
          title: entry.note || changes.map((c) => c.name).join("；"),
          created_by: "visual",
          created_by_name: "设计验收",
          at: entry.at,
          changes,
          changed_total: changes.length,
          apply: applyRecord(entry),
          publish: null,
        };
      });
      const fromPublishes = historyItems.map((record) => ({
        type: "publish",
        id: record.id,
        title: record.title,
        created_by: record.created_by,
        created_by_name: record.created_by_name,
        at: record.merged_at,
        changes: record.changes,
        changed_total: record.changed_total,
        apply: null,
        publish: record,
      }));
      return ok(
        [...fromApplies, ...fromPublishes]
          .filter((item) => touches(item.changes))
          .filter((item) => !before || Date.parse(item.at) < Date.parse(before))
          .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
          .slice(0, limit),
      );
    }
    const restore = rest.match(/^\/publish-history\/([^/]+)\/restore$/);
    if (restore && method === "POST") {
      const record = historyItems.find((r) => r.id === restore[1]);
      if (!record) return fail(404, "NOT_FOUND", "变更不存在");
      const next = nextRestore;
      nextRestore = null;
      if (next?.status) return fail(next.status, "CONFLICT", next.message ?? "不能撤销");
      if (mine() && (mine().pending > 0 || mine().status === "review"))
        return fail(409, "CONFLICT", "你已经有一份未发布的草稿：先发布或放弃它，再撤销别的发布");
      const draft = { id: `change-${changes.length + 1}`, title: "草稿", at: now(), pending: 1 };
      changes.push(draft);
      writes.push({ method, path, kind: "restore", body: { from: record.id } });
      return ok({
        draft: draftView(draft),
        restored: [
          { kind: "dataset", code: "sales_prep", name: "销售数据准备", status: "modified" },
        ],
        skipped: next?.skipped ?? [],
      });
    }
    if (rest === "/changes/cleanup" && method === "POST") {
      if (!["review", "admin"].includes(access.level))
        return fail(
          403,
          "FORBIDDEN",
          "缺少空间权限「代码仓库 · 查看（code.view）」：请空间所有者在「空间设置」的成员或角色里给你加上这一项（或包含它的角色）。你现在没有任何代码仓库权限",
        );
      writes.push({ method, path, kind: "cleanup", body });
      return ok({ closed: cleanupClosed });
    }
    if (rest === "/presence") {
      if (method === "PUT") {
        writes.push({ method, path, kind: "presence", body });
        return ok({ others: presenceOthers });
      }
      if (method === "GET") return ok({ others: presenceOthers });
      if (method === "DELETE") {
        writes.push({ method, path, kind: "presence-leave" });
        return { status: 204, body: undefined };
      }
    }
    const staleness = rest.match(/^\/changes\/([^/]+)\/staleness$/);
    if (staleness && method === "GET") return ok({ stale: staleItems, main: "b".repeat(40) });
    const syncRoute = rest.match(/^\/changes\/([^/]+)\/sync$/);
    if (syncRoute && method === "POST") {
      const change = changes.find((c) => c.id === syncRoute[1]);
      if (!change) return fail(404, "NOT_FOUND", "变更不存在");
      writes.push({ method, path, kind: "sync", body });
      const next = syncResults.shift() ?? {};
      const result = {
        state: "merged",
        conflicts: [],
        main: "b".repeat(40),
        brought_in: staleItems.map(({ kind, code, name, status }) => ({
          kind,
          code,
          name,
          status,
        })),
        draft: draftView(change),
        ...next,
      };
      if (result.state === "merged") staleItems = [];
      return ok(result);
    }
    const approve = rest.match(/^\/changes\/([^/]+)\/approve$/);
    if (approve && method === "POST") {
      const change = changes.find((c) => c.id === approve[1]);
      if (!change) return fail(404, "NOT_FOUND", "变更不存在");
      if (change.status !== "review") return fail(409, "CONFLICT", "这个申请已经处理过了");
      writes.push({ method, path, kind: "approve", body });
      const result = nextApprove ?? { state: "published" };
      nextApprove = null;
      if (result.state === "published") {
        change.status = "merged";
        change.merge_commit = "c".repeat(40);
        return ok({
          blockers: [],
          merge_commit: change.merge_commit,
          deployment_id: "deploy-1",
          ...result,
        });
      }
      return ok({ blockers: [], merge_commit: null, deployment_id: null, ...result });
    }
    const sendBack = rest.match(/^\/changes\/([^/]+)\/return$/);
    if (sendBack && method === "POST") {
      const change = changes.find((c) => c.id === sendBack[1]);
      if (!change) return fail(404, "NOT_FOUND", "变更不存在");
      if (!body?.comment) return fail(422, "VALIDATION", "退回要写原因");
      change.status = "open";
      writes.push({ method, path, kind: "return", body });
      return ok(draftView(change));
    }
    const publish = rest.match(/^\/changes\/([^/]+)\/publish$/);
    if (publish && method === "POST") {
      const change = changes.find((c) => c.id === publish[1]);
      if (!change) return fail(404, "NOT_FOUND", "变更不存在");
      writes.push({ method, path, kind: "publish", body });
      const approval = approvalOf();
      const result =
        nextPublish ??
        (body?.ask_admin
          ? { state: "awaiting_approval", needs_admin: true }
          : approval === "needed"
            ? { state: "awaiting_approval" }
            : { state: "published" });
      nextPublish = null;
      if (result.state === "published") {
        if (nextFailure) failing.set(change.id, nextFailure);
        nextFailure = null;
        change.status = "merged";
        change.merge_commit = "c".repeat(40);
        return ok({
          blockers: [],
          merge_commit: change.merge_commit,
          deployment_id: "deploy-1",
          ...result,
        });
      }
      if (result.state === "awaiting_approval") change.status = "review";
      return ok({ blockers: [], merge_commit: null, deployment_id: null, ...result });
    }
    const publication = rest.match(/^\/changes\/([^/]+)\/publication$/);
    if (publication && method === "GET") {
      const change = changes.find((c) => c.id === publication[1]);
      if (!change || change.status !== "merged")
        return ok({ merged: false, merge_commit: null, live: false, deployment: null });

      const count = (polls.get(change.id) ?? 0) + 1;
      polls.set(change.id, count);
      const base = {
        id: "deploy-1",
        commit: change.merge_commit,
        kind: "deploy",
        created_by: "visual",
        created_at: change.at,
        started_at: change.at,
        finished_at: null,
        error: "",
      };
      if (failing.has(change.id))
        return ok({
          merged: true,
          merge_commit: change.merge_commit,
          live: false,
          deployment:
            count < 4
              ? { ...base, status: "running", phase: "build" }
              : { ...base, status: "failed", phase: "build", error: failing.get(change.id) },
        });
      return ok(
        count < 2
          ? {
              merged: true,
              merge_commit: change.merge_commit,
              live: false,
              deployment: { ...base, status: "running", phase: "wait_builds" },
            }
          : {
              merged: true,
              merge_commit: change.merge_commit,
              live: true,
              deployment: { ...base, status: "succeeded", phase: "done", finished_at: now() },
            },
      );
    }
    if (rest === "/changes") {
      if (method === "GET") return ok(changes.map(summary));
      if (method === "POST") {
        const change = {
          id: `change-${changes.length + 1}`,
          title: body?.title ?? "",
          at: now(),
          pending: 0,
        };
        changes.push(change);
        writes.push({ method, path, body });
        return ok(detail(change), 201);
      }
    }
    const one = rest.match(/^\/changes\/([^/]+)$/);
    if (method === "GET" && one) {
      const change = changes.find((item) => item.id === one[1]);
      return change ? ok(detail(change)) : fail(404, "NOT_FOUND", "变更不存在");
    }
    const resource = rest.match(/^(?:\/changes\/([^/]+))?\/resources(?:\/([^/]+)\/([^/]+))?$/);
    if (resource) {
      const [, changeId, rawKind, rawCode] = resource;
      const kind = rawKind && decodeURIComponent(rawKind);
      const code = rawCode && decodeURIComponent(rawCode);
      const change = changeId ? changes.find((item) => item.id === changeId) : undefined;
      if (changeId && !change) return fail(404, "NOT_FOUND", "变更不存在");
      if (!kind) {
        if (method !== "GET") return undefined;
        return ok(
          [...resources].map(([key, value]) => {
            const [k, c] = key.split("/");
            return { kind: k, code: c, directory: c, name: value.name, errors: 0, warnings: 0 };
          }),
        );
      }
      const key = `${kind}/${code}`;
      if (method === "GET") {
        const found = doc(kind, code);

        if (!changeId && query.get("at")) {
          const at = query.get("parent") !== "true" && committed.get(`${key}@${query.get("at")}`);
          if (at) return ok(at);
          const version = versions.get(
            `${key}@${query.get("at")}@${query.get("parent") === "true" ? "parent" : "self"}`,
          );
          return version
            ? ok({
                kind,
                code,
                directory: code,
                name: version.name ?? code,
                files: {},
                issues: [],
                definition: version,
              })
            : fail(404, "NOT_FOUND", "资源不存在");
        }
        if (!changeId && live.has(key)) {
          const definition = live.get(key);
          return definition === null || !found
            ? fail(404, "NOT_FOUND", "资源不存在")
            : ok({ ...found, definition });
        }
        return found ? ok(found) : fail(404, "NOT_FOUND", "资源不存在");
      }
      if (!change) return fail(404, "NOT_FOUND", "写资源要在变更里");
      if (method === "PUT") {
        const existing = resources.get(key);
        const currentBase = existing ? doc(kind, code).files : {};
        if (JSON.stringify(body?.base ?? {}) !== JSON.stringify(currentBase))
          return fail(409, "EDIT_CONFLICT", "资源已被其他人修改，请重新读取后再保存");
        const name = body?.name ?? body?.definition?.name ?? code;
        resources.set(key, {
          definition: body.definition,
          name,
          version: (existing?.version ?? 0) + 1,
        });
        change.pending += 1;
        touch(change, kind, code, existing ? "modified" : "added");
        writes.push({ method, path, kind, code, body });
        return ok(doc(kind, code));
      }
      if (method === "DELETE") {
        resources.delete(key);
        change.pending += 1;
        touch(change, kind, code, "deleted");
        writes.push({ method, path, kind, code, body });
        return { status: 204, body: undefined };
      }
    }
    if (rest === "/environments" && method === "GET") return ok([environment]);

    if (rest === "/environments/production/uploads" && method === "PUT") {
      writes.push({ method, path, kind: "environment-upload", body });
      environment = {
        ...environment,
        uploads: { ...environment.uploads, [body.key]: body.upload_id },
        revision: environment.revision + 1,
      };
      return ok(environment);
    }
    if (rest === "/environments/production" && method === "PUT") {
      if (body?.expected_revision !== environment.revision)
        return fail(409, "CONFLICT", "环境设置已被其他人修改，请刷新后重试");
      const { expected_revision: _, ...settings } = body;
      environment = { ...environment, ...settings, revision: environment.revision + 1 };
      writes.push({ method, path, kind: "environment", body });
      return ok(environment);
    }

    const buildStart = rest.match(/^\/changes\/([^/]+)\/preview\/datasets\/([^/]+)\/build$/);
    if (buildStart && method === "POST") {
      const dataset = decodeURIComponent(buildStart[2]);
      previewBuilds.unshift({
        dataset,
        job_id: `build-${previewBuilds.length + 1}`,
        status: "queued",
        usable: false,
        error: "",
        created_at: now(),
        finished_at: null,
      });
      writes.push({ method, path, kind: "preview-build", dataset });
      return ok({ deployment_id: `deployment-${previewBuilds.length}` }, 202);
    }
    if (rest.match(/^\/changes\/([^/]+)\/preview\/builds$/) && method === "GET")
      return ok(previewBuilds);
    const preview = rest.match(/^\/changes\/([^/]+)\/preview\/datasets\/([^/]+)\/tables\/([^/]+)$/);
    if (preview && method === "POST") {
      const [code, table] = [decodeURIComponent(preview[2]), decodeURIComponent(preview[3])];
      writes.push({ method, path, kind: "preview", code, table });
      return ok({ job_id: `preview-${code}-${table}` }, 202);
    }
    return undefined;
  }


  const setLevel = (next) => {
    access.level = next;
  };

  const openChange = (title = "验收") =>
    handle("POST", `/spaces/${spaceId}/code/changes`, { title }).body.id;
  return {
    handle,
    resources,
    textFiles,
    fileWrites,

    touchFile(path) {
      const entry = textFiles.get(path);
      if (entry) entry.version += 1;
    },
    applies,

    setApplyReady(ready, reason = null) {
      applyReady = ready;
      applyBlockedReason = reason;
    },

    setModelApplyReady(ready) {
      modelApplyReady = ready;
    },

    setReviewRequired(on) {
      reviewRequired = on;
    },
    reviewRequests,
    stashes,

    bumpStash(kind, code, definition) {
      const current = stashes.get(`${kind}/${code}`);
      stashes.set(`${kind}/${code}`, {
        ...(current ?? { kind, code, base: {} }),
        definition: jsonb(definition),
        revision: (current?.revision ?? 0) + 1,
        updated_at: now(),
      });
    },
    checks,

    setCheck(result) {
      checkResult = result;
      checkSerial += 1;
    },

    failNextApply(error) {
      applyErrors.push(error);
    },

    setUsedBy(chart, dashboards) {
      usedBy.set(chart, dashboards);
    },
    previewBuilds,
    setPreviewBuild: (patch) => Object.assign(previewBuilds[0] ?? {}, patch),

    bumpResource(kind, code, definition) {
      const key = `${kind}/${code}`;
      const existing = resources.get(key);
      resources.set(key, {
        ...existing,
        definition,
        name: definition?.name ?? existing?.name ?? code,
        version: (existing?.version ?? 0) + 1,
      });
      bumped.add(key);
    },

    setVersion(kind, code, sha, parent, definition) {
      versions.set(`${kind}/${code}@${sha}@${parent ? "parent" : "self"}`, definition);
    },
    setLive(kind, code, definition) {
      live.set(`${kind}/${code}`, definition);
    },
    changes,
    writes,
    setLevel,
    openChange,

    setProtection(next) {
      protection = { ...protection, ...next };
    },

    setNextPublish(result) {
      nextPublish = result;
    },

    setReturned(next) {
      returned = next && { by: "reviewer", at: now(), ...next };
    },
    setTodos(items) {
      extraTodos = items;
    },
    setNotices(items) {
      notices = items.map((item, index) => ({
        id: `n${index}`,
        kind: "live",
        source: "deployment",
        ref_id: `d${index}`,
        space_id: spaceId,
        space_name: "",
        title: "",
        resources: [],
        actor: "",
        actor_name: "",
        detail: "",
        read: false,
        at: now(),
        ...item,
      }));
    },

    setRequests(items) {
      requestItems = items.map((item) => ({
        created_by: `u-${item.id}`,
        updated_at: now(),
        changed: 1,
        stale_work: 0,
        my_review: "none",
        ...item,
      }));
      for (const item of requestItems)
        if (!changes.some((c) => c.id === item.id))
          changes.push({
            id: item.id,
            title: item.title,
            at: now(),
            pending: item.changed,
            status: "review",
            other: true,
          });
    },

    setProblems(items) {
      problemItems = items.map((item, index) => ({
        severity: "error",
        file: "",
        pointer: "",
        problem_id: `p${index}`,
        ...item,
      }));
    },

    setHistory(items) {
      historyItems = items.map((item, index) => ({
        created_by: "u1",
        created_by_name: "张三",
        merged_by: "u1",
        merged_by_name: "张三",
        merge_commit: String(index + 1).padStart(40, "a"),
        changes: [],
        changed_total: 1,
        live: true,
        deployment: null,
        ...item,
      }));
    },

    setNextRestore(next) {
      nextRestore = next;
    },

    setStale(items) {
      staleItems = items.map((item, index) => ({
        kind: "dashboard",
        code: `res-${index + 1}`,
        status: "modified",
        changed_by: "u2",
        changed_by_name: "李四",
        changed_at: now(),
        also_edited: false,
        ...item,
      }));
    },

    setCleanupClosed(count) {
      cleanupClosed = count;
    },

    setPresence(items) {
      presenceOthers = items.map((item) => ({ last_seen_at: now(), ...item }));
    },

    setSyncResults(items) {
      syncResults = [...items];
    },

    setNextApprove(result) {
      nextApprove = result;
    },

    setResults(next) {
      results = next;
    },

    setPreflight(next) {
      preflightOverride = next;
    },

    failNextPublication(error) {
      nextFailure = error;
    },
    get environment() {
      return environment;
    },
  };
}


export const fulfillCode = (route, handled) =>
  route.fulfill({
    status: handled.status,
    contentType: "application/json",
    body: handled.body === undefined ? "" : JSON.stringify(handled.body),
  });





export async function selectChange(context, { tenant, actorType, actorId, spaceId, changeId }) {
  await context.addInitScript(
    ([key, value]) => {
      try {
        localStorage.setItem(key, value);
      } catch {

      }
    },
    [`code.current-change.${tenant}:${actorType}:${actorId}.${spaceId}`, changeId],
  );
}


export function reportIdOf(spaceId, kind, code) {
  const namespace = Buffer.from("6f1c2a529a3b5b7e8d0f0c6a6f1a2b3c", "hex");
  const digest = createHash("sha1")
    .update(Buffer.concat([namespace, Buffer.from(`${spaceId}:${kind}:${code}`, "utf8")]))
    .digest()
    .subarray(0, 16);
  digest[6] = (digest[6] & 0x0f) | 0x50;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = digest.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
