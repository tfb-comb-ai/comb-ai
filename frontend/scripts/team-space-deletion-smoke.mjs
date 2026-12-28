


import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const only = process.env.SMOKE_CASE;
const locales = ["zh-CN", "en", "ja", "ko", "de", "fr", "es", "pt-BR"];
const common = Object.fromEntries(
  await Promise.all(
    locales.map(async (locale) => [
      locale,
      JSON.parse(
        await readFile(new URL(`../i18n/locales/${locale}/common.json`, import.meta.url), "utf8"),
      ),
    ]),
  ),
);
const owner = "deletion-owner",
  ownId = "own-personal",
  archivedId = "empty-archived-team";
const kinds = [
  "table",
  "collection",
  "model",
  "workflow",
  "connection",
  "credential",
  "variable_group",
  "folder",
  "report",
  "domain",
  "row_policy",
  "upload",
  "recycle",
  "references",
  "jobs",
];
const initialSpaces = () =>
  [
    { id: ownId, name: "Personal space", kind: "personal", owner_id: owner, archived: false },
    { id: archivedId, name: "Archived test team", kind: "team", owner_id: owner, archived: true },
    { id: "active-team", name: "Active team", kind: "team", owner_id: owner, archived: false },
    {
      id: "invited-team",
      name: "Invited archived team",
      kind: "team",
      owner_id: "another-owner",
      archived: true,
    },
    {
      id: "invited-personal",
      name: "Invited personal space",
      kind: "personal",
      owner_id: "another-owner",
      archived: true,
    },
    {
      id: "no-capability-team",
      name: "Archived team without capability",
      kind: "team",
      owner_id: owner,
      archived: true,
      permissions: [],
    },
  ].map((space) => ({
    tenant_id: "default",
    owner_name: space.owner_id === owner ? "Owner" : "Another owner",
    permissions: [
      "space.manage",
      "members.manage",
      "folders.manage",
      "reports.view",
      "reports.edit",
    ],
    revision: 1,
    member_count: 1,
    resource_count: 0,
    ...space,
  }));
const settings = (id, section = "general") =>
  `/settings?scope=spaces&section=${section}${id ? `&targetSpace=${id}` : ""}`;
const browser = await chromium.launch(
  process.env.CHROME ? { executablePath: process.env.CHROME, args: ["--no-sandbox"] } : {},
);
const results = [];

async function fixture(
  locale,
  { mobile = false, current = ownId, blocked = false, outcomes = [204] } = {},
) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 },
    locale,
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  await installVisualFixtures(context);
  await context.addInitScript(
    ({ locale, current }) => {
      localStorage.setItem("shuzi.locale.guest", locale);
      if (!localStorage.getItem("shuzi.space")) localStorage.setItem("shuzi.space", current);
      localStorage.setItem("shuzi.design-theme", "minimal");
      localStorage.setItem("shuzi.color-mode", "light");
    },
    { locale, current },
  );
  const state = {
    spaces: initialSpaces(),
    blocked,
    outcomes: [...outcomes],
    calls: [],
    errors: [],
    unexpectedWrites: [],
  };
  await context.route("**/api/v1/**", async (route) => {
    const req = route.request(),
      path = new URL(req.url()).pathname.replace("/api/v1", ""),
      method = req.method();
    const body = req.postData() ? req.postDataJSON() : undefined;
    state.calls.push({ path, method, body });
    const reply = (json) => route.fulfill({ json });
    if (method === "DELETE" && path === `/spaces/${archivedId}`) {
      const space = state.spaces.find((space) => space.id === archivedId);
      if (
        !space ||
        body.expected_revision !== space.revision ||
        body.confirmation_name !== space.name ||
        state.blocked
      ) {
        state.unexpectedWrites.push({ path, method, body });
        return route.fulfill({
          status: 400,
          json: { error: { code: "INVALID_REQUEST", message: "Unexpected fixture deletion" } },
        });
      }
      const status = state.outcomes.shift();
      assert.ok(status, "Unexpected repeat deletion");
      if (status === 409) space.revision += 1;
      if (status !== 204)
        return route.fulfill({
          status,
          json: {
            error: {
              code: status === 409 ? "CONFLICT" : "INTERNAL",
              message: `Fixture deletion ${status}`,
            },
          },
        });
      state.spaces = state.spaces.filter((item) => item.id !== archivedId);
      return route.fulfill({ status: 204 });
    }

    if (method === "POST" && path === "/sql/validate") return reply({ ok: true, error: null });

    if (method === "POST" && path === "/users/lookup") return reply([]);
    if (!["GET", "HEAD"].includes(method)) {
      state.unexpectedWrites.push({ path, method, body });
      return route.fulfill({
        status: 400,
        json: { error: { code: "INVALID_REQUEST", message: "Fixture forbids this write" } },
      });
    }
    if (path === "/auth/me")
      return reply({
        actor_type: "user",
        actor_id: owner,
        tenant_id: "default",
        role: "admin",
        display_name: "Owner",
      });
    if (path === "/users/me/preferences") return reply({ locale });
    if (path === "/spaces") return reply(state.spaces);
    if (path === "/spaces/capabilities") return reply({ can_create_team: true });
    if (path === `/spaces/${archivedId}/deletion-preview`) {
      const space = state.spaces.find((item) => item.id === archivedId);
      return reply({
        space_id: space.id,
        name: space.name,
        revision: space.revision,
        archived: true,
        can_delete: !state.blocked,
        blockers: state.blocked ? kinds.map((kind, index) => ({ kind, count: index + 1 })) : [],
      });
    }
    const scoped = path.match(/^\/spaces\/([^/]+)(.*)$/);
    if (scoped) {
      const [, sid, suffix] = scoped,
        space = state.spaces.find((item) => item.id === sid);
      if (suffix === "") return reply(space);
      if (suffix === "/resources") return reply({ items: [], counts: {} });
      if (suffix === "/files") return reply({ items: [], total: 0 });
      if (
        [
          "/members",
          "/domains",
          "/connections",
          "/files/folders",
          "/files/shared",
          "/people",
        ].includes(suffix)
      )
        return reply([]);
    }

    return route.fallback();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on("pageerror", (error) => state.errors.push(error.message));
  return { context, page, state, t: common[locale] };
}

const deletes = (state) => state.calls.filter((call) => call.method === "DELETE");
async function goto(page, path) {
  await page.goto(`${base}${path}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
}
async function openDelete(page) {
  await page.locator(`button[data-space-delete="${archivedId}"]:visible`).click();
  const dialog = page.getByTestId("space-delete-dialog");
  await dialog.waitFor();
  return dialog;
}
async function overviewFilter(page, t, value) {
  await page.getByRole("combobox", { name: t["settings.spaceFilter"], exact: true }).click();
  await page.getByRole("option", { name: t[`settings.filter.${value}`], exact: true }).click();
}
async function assertOverview(page, state, untouched) {
  await page.waitForURL(
    (url) =>
      url.pathname.replace(/\/$/, "") === "/settings" &&
      url.searchParams.get("section") === "overview" &&
      !url.searchParams.has("targetSpace"),
  );
  await page.getByTestId("space-delete-dialog").waitFor({ state: "hidden" });
  assert.equal(await page.locator(`[data-space-delete="${archivedId}"]`).count(), 0);
  assert.deepEqual(state.spaces, untouched, "Deletion must leave every other space unchanged");
}
async function clean(state) {
  assert.deepEqual(state.errors, [], "Uncaught page errors");
  assert.deepEqual(state.unexpectedWrites, [], "Unexpected writes were blocked by fixtures");
}
async function mobileCase(locale) {
  const { context, page, state, t } = await fixture(locale, {
    mobile: true,
    blocked: true,
    outcomes: [409, 204],
  });
  try {
    const untouched = structuredClone(state.spaces.filter((item) => item.id !== archivedId));
    await goto(page, settings(archivedId));
    const dialog = await openDelete(page),
      submit = dialog.locator("[data-space-delete-submit]");
    await dialog.locator('[data-space-delete-blocker="jobs"]').waitFor({ state: "attached" });
    for (const kind of kinds) {
      const row = dialog.locator(`[data-space-delete-blocker="${kind}"]`);
      assert.equal(await row.count(), 1);
      assert.ok(
        (await row.innerText()).includes(t[`settings.deleteSpaceBlocker.${kind}`]),
        `${locale}: translated blocker ${kind}`,
      );
    }
    assert.equal(await submit.isEnabled(), false);
    assert.equal(deletes(state).length, 0);
    const before = await submit.boundingBox();
    const layout = await dialog.evaluate((el) => {
      const body = el.querySelector("[data-space-delete-body]");
      const rect = el.getBoundingClientRect();
      const overflowing = [...el.querySelectorAll("*")]
        .filter(
          (node) =>
            !node.classList.contains("sr-only") &&
            node.clientWidth > 0 &&
            node.scrollWidth > node.clientWidth + 2 &&
            !["auto", "scroll"].includes(getComputedStyle(node).overflowX),
        )
        .map((node) => node.tagName);
      body.scrollTop = body.scrollHeight;
      return {
        scrolls: body.scrollHeight > body.clientHeight,
        top: rect.top,
        bottom: rect.bottom,
        overflowing,
        pageWidth: document.documentElement.scrollWidth,
        width: innerWidth,
      };
    });
    assert.ok(layout.scrolls, `${locale}: long blocker list should scroll inside body`);
    assert.ok(
      layout.top >= -1 && layout.bottom <= 845,
      `${locale}: dialog must fit mobile viewport`,
    );
    assert.ok(layout.pageWidth <= layout.width + 1, `${locale}: no horizontal page overflow`);
    assert.deepEqual(
      layout.overflowing,
      [],
      `${locale}: dialog content cannot overflow horizontally`,
    );
    const after = await submit.boundingBox();
    assert.ok(
      before && after && Math.abs(before.y - after.y) <= 1,
      "Footer remains fixed while body scrolls",
    );
    state.blocked = false;
    await dialog.locator("[data-space-delete-reload]").click();
    const input = dialog.locator("#delete-space-name");
    await input.waitFor();
    await input.fill("Archived test team ");
    assert.equal(await submit.isEnabled(), false, "Name confirmation must be exact");
    await input.fill("Archived test team");
    await submit.click();
    await dialog.getByText("Fixture deletion 409", { exact: true }).waitFor();
    assert.equal(deletes(state).length, 1);
    assert.equal(
      await input.inputValue(),
      "Archived test team",
      "Revision conflict preserves confirmation",
    );
    assert.equal(await submit.isEnabled(), false);
    await dialog.locator("[data-space-delete-reload]").click();
    await submit.waitFor({ state: "visible" });
    await page.waitForFunction(
      () => !document.querySelector("[data-space-delete-submit]").disabled,
    );
    assert.equal(await input.inputValue(), "Archived test team");
    await submit.click();
    await assertOverview(page, state, untouched);
    assert.deepEqual(
      deletes(state).map((call) => call.body.expected_revision),
      [1, 2],
    );
    assert.equal(await page.evaluate(() => localStorage.getItem("shuzi.space")), ownId);
    await clean(state);
    results.push({
      scenario: "mobile",
      locale,
      blockers: kinds.length,
      revisionConflict: true,
      deleted: true,
    });
    console.log(`✓ ${locale}: mobile blockers, conflict, exact confirmation and deletion`);
  } finally {
    await context.close();
  }
}
async function desktopCase() {
  const { context, page, state, t } = await fixture("en");
  try {
    await goto(page, settings(null, "overview"));
    await overviewFilter(page, t, "all");
    await page.locator(`[data-space-delete="${archivedId}"]`).waitFor();
    for (const id of [
      ownId,
      "active-team",
      "invited-team",
      "invited-personal",
      "no-capability-team",
    ])
      assert.equal(
        await page.locator(`[data-space-delete="${id}"]`).count(),
        0,
        `${id}: spoofed capability cannot supply eligibility`,
      );
    await overviewFilter(page, t, "archived");
    const dialog = await openDelete(page);
    await dialog.locator("#delete-space-name").waitFor();
    await dialog.getByRole("button", { name: t.cancel, exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    for (const id of [
      ownId,
      "active-team",
      "invited-team",
      "invited-personal",
      "no-capability-team",
    ]) {
      await goto(page, settings(id));
      await page
        .locator('[data-slot="settings-content"] [data-slot="card-title"]')
        .getByText(t["settings.section.general"], { exact: true })
        .waitFor();
      assert.equal(await page.locator(`[data-space-delete="${id}"]`).count(), 0);
    }
    assert.equal(deletes(state).length, 0);
    await clean(state);
    results.push({ scenario: "desktop", archivedOverviewEntry: true, rejectedTargets: 5 });
    console.log("✓ Desktop archived overview and owner/type/capability gates");
  } finally {
    await context.close();
  }
}
async function enterSettings(page, id) {
  await page.locator('a[href="/settings"]:visible').first().click();
  await page.getByTestId("settings-return").waitFor();
  await page.getByTestId("settings-scope").filter({ visible: true }).first().click();
  await page.locator('[data-settings-scope="spaces"]').click();
  await page.getByTestId("settings-space").filter({ visible: true }).first().click();
  await page.locator(`[data-settings-target="${id}"]`).click();
  await page.locator('[data-settings-section="general"]:visible').click();
  await page.locator(`[data-space-delete="${id}"]`).waitFor();
}
async function tabsSnapshot(page) {
  return page.evaluate(() => {

    const space = sessionStorage.getItem("shuzi.space");
    const read = (name) => {
      const key = Object.keys(sessionStorage).find(
        (k) => k.startsWith(`${name}:`) && k.endsWith(`/${encodeURIComponent(space)}`),
      );
      return key ? sessionStorage.getItem(key) : null;
    };
    return {
      tabs: JSON.parse(read("shuzi.page-tabs") ?? "[]"),
      workspace: read("shuzi.workspace-path"),
      space,
    };
  });
}
async function returnSql(page, text) {
  await page.getByTestId("settings-return").click();
  await page.waitForURL((url) => url.pathname.replace(/\/$/, "") === "/sql");
  await page.locator(".cm-content:visible").waitFor();
  assert.equal(
    await page.locator(".cm-content:visible").textContent(),
    text,
    "SQL draft matches expected workspace state",
  );
}
async function workspaceCase(deletingCurrent) {
  const { context, page, state, t } = await fixture("en", {
    current: deletingCurrent ? archivedId : ownId,
    outcomes: deletingCurrent ? [500, 204] : [204],
  });
  const draft = `SELECT 987654321 AS ${deletingCurrent ? "current" : "other"}_space_draft`;
  try {
    const untouched = structuredClone(state.spaces.filter((item) => item.id !== archivedId));
    await goto(page, "/sql");
    await page.locator(".cm-content:visible").fill(draft);
    assert.equal(await page.locator(".cm-content:visible").innerText(), draft);
    const before = await tabsSnapshot(page);
    await enterSettings(page, archivedId);
    let dialog = await openDelete(page);
    await dialog.locator("#delete-space-name").fill("Archived test team");
    if (deletingCurrent) {
      await dialog.locator("[data-space-delete-submit]").click();
      const confirm = page.getByRole("alertdialog");
      await confirm.waitFor();
      assert.equal(deletes(state).length, 0, "Unsaved confirmation must precede DELETE");
      await confirm.getByRole("button", { name: t.unsavedStay, exact: true }).click();
      await confirm.waitFor({ state: "hidden" });
      assert.equal(deletes(state).length, 0, "Cancel must not send DELETE");
      assert.deepEqual(await tabsSnapshot(page), before);
      await page.waitForFunction(
        () => !document.querySelector("[data-space-delete-submit]").disabled,
      );
      await dialog.locator("[data-space-delete-submit]").click();
      await confirm.waitFor();
      await confirm.getByRole("button", { name: t.unsavedLeave, exact: true }).click();
      await dialog.getByText("Fixture deletion 500", { exact: true }).waitFor();
      assert.equal(deletes(state).length, 1);
      assert.deepEqual(
        await tabsSnapshot(page),
        before,
        "Failed DELETE retains current space and tabs",
      );
      await dialog.locator("[data-space-delete-reload]").click();
      await page.waitForFunction(
        () => !document.querySelector("[data-space-delete-submit]").disabled,
      );
      await dialog.getByRole("button", { name: t.cancel, exact: true }).click();
      await returnSql(page, draft);
      assert.deepEqual(
        await tabsSnapshot(page),
        before,
        "Failed DELETE preserves the actual SQL draft",
      );
      await enterSettings(page, archivedId);
      dialog = await openDelete(page);
      await dialog.locator("#delete-space-name").fill("Archived test team");
      await dialog.locator("[data-space-delete-submit]").click();
      await confirm.waitFor();
      assert.equal(deletes(state).length, 1);
      await confirm.getByRole("button", { name: t.unsavedLeave, exact: true }).click();
    } else {
      await dialog.locator("[data-space-delete-submit]").click();
      assert.equal(
        await page.getByRole("alertdialog").count(),
        0,
        "Other-space deletion must preserve current drafts",
      );
    }
    await assertOverview(page, state, untouched);
    assert.equal(await page.evaluate(() => localStorage.getItem("shuzi.space")), ownId);
    const after = await tabsSnapshot(page);
    assert.ok(
      after.tabs.every((tab) => !tab.path.startsWith("/settings")),
      "Settings never become workspace tabs",
    );
    assert.deepEqual(
      after.tabs.map((tab) => tab.path),
      before.tabs.map((tab) => tab.path),
      "Neutral SQL and home tabs survive deletion",
    );
    await returnSql(page, deletingCurrent ? "" : draft);
    assert.equal(deletes(state).length, deletingCurrent ? 2 : 1);
    await clean(state);
    results.push({
      scenario: "workspace",
      deletingCurrent,
      unsavedCancel: deletingCurrent,
      failedRequestPreservesDraft: deletingCurrent,
      finalDraft: deletingCurrent ? "empty" : "preserved",
    });
    console.log(
      `✓ ${deletingCurrent ? "Current" : "Other"} space deletion preserves or resets real SQL draft correctly`,
    );
  } finally {
    await context.close();
  }
}

try {
  if (!only || only === "mobile") for (const locale of locales) await mobileCase(locale);
  if (!only || only === "desktop") await desktopCase();
  if (!only || only === "workspace") {
    await workspaceCase(false);
    await workspaceCase(true);
  }
  console.log(JSON.stringify({ base, scenarios: results, realBackendWrites: 0 }, null, 2));
} finally {
  await browser.close();
}
