
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const locales = ["zh-CN", "en", "ja", "ko", "de", "fr", "es", "pt-BR"];
const dictionaries = Object.fromEntries(
  await Promise.all(
    locales.map(async (locale) => [
      locale,
      {
        common: JSON.parse(
          await readFile(new URL(`../i18n/locales/${locale}/common.json`, import.meta.url), "utf8"),
        ),
        host: JSON.parse(
          await readFile(new URL(`../i18n/locales/${locale}/host.json`, import.meta.url), "utf8"),
        ),
      },
    ]),
  ),
);
const owner = "owner",
  ownId = "personal-owner",
  reportId = "published-report";
const permissions = ["space.manage", "reports.view", "reports.share"];

const spaces = [
  { id: "personal-alice", owner_id: "alice", owner_name: "Alice" },
  { id: "personal-bob", owner_id: "bob", owner_name: "Bob" },
  { id: ownId, owner_id: owner, owner_name: "Owner" },
].map((item) => ({
  ...item,
  name: "Personal space",
  kind: "personal",
  tenant_id: "default",
  archived: false,
  permissions,
  revision: 1,
  member_count: 2,
  resource_count: item.id === ownId ? 1 : 0,
}));
const browser = await chromium.launch();
const results = [];

try {
  for (const locale of locales) {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      locale,
      isMobile: true,
      hasTouch: true,
      reducedMotion: "reduce",
    });
    await installVisualFixtures(context);
    await context.addInitScript((locale) => {
      localStorage.setItem("shuzi.locale.guest", locale);
      localStorage.setItem("shuzi.space", "unavailable-personal-space");
      localStorage.setItem("shuzi.design-theme", "minimal");
      localStorage.setItem("shuzi.color-mode", "light");
    }, locale);
    const calls = [],
      errors = [],
      grants = [];
    let revision = 1;
    const file = () => ({
      id: reportId,
      name: "Published personal report",
      kind: "graphic",
      space_id: ownId,
      parent_id: null,
      path: "/" + reportId,
      revision,
      latest_version: 1,
      published_version: 1,
      created_by: owner,
      updated_by: owner,
      created_at: "2026-10-06T00:00:00Z",
      updated_at: "2026-10-06T00:00:00Z",
      deleted_at: null,
      expires_at: null,
      trash_root_id: null,
      document: { version: 1, kind: "graphic", payload: {} },
    });
    await context.route("**/api/v1/**", async (route) => {
      const request = route.request(),
        path = new URL(request.url()).pathname.replace("/api/v1", ""),
        method = request.method(),
        body = request.postData() ? request.postDataJSON() : undefined;
      calls.push({ path, method, body });
      const reply = (json) => route.fulfill({ json });
      if (path === "/auth/me")
        return reply({
          actor_type: "user",
          actor_id: owner,
          tenant_id: "default",
          role: "viewer",
          display_name: "Owner",
        });
      if (path === "/users/me/preferences") return reply({ locale });
      if (path === "/spaces") return reply(spaces);
      if (path === "/spaces/capabilities") return reply({ can_create_team: false });
      if (path === `/spaces/${ownId}/files/${reportId}/shares`) {
        if (method === "POST") {
          assert.equal(body.expected_revision, revision);
          assert.equal(body.allow_copy, false);
          if (grants.length === 0) {
            assert.equal(body.recipient_user_id, "alice");
            assert.equal(Object.hasOwn(body, "target_space_id"), false);
            grants.push({
              target_space_id: "personal-alice",
              target_space_name: "Personal space",
              target_owner_id: "alice",
              recipient_user_id: "alice",
              allow_copy: false,
            });
          } else {
            assert.equal(body.target_space_id, "personal-bob");
            assert.equal(Object.hasOwn(body, "recipient_user_id"), false);
            grants.push({
              target_space_id: "personal-bob",
              target_space_name: "Personal space",
              target_owner_id: "bob",
              recipient_user_id: null,
              allow_copy: false,
            });
          }
          revision += 1;
        } else assert.equal(method, "GET");
        return reply(grants);
      }
      if (path === `/spaces/${ownId}/files/${reportId}`) {
        assert.equal(method, "GET");
        return reply(file());
      }
      const scoped = path.match(/^\/spaces\/([^/]+)(.*)$/);
      if (scoped) {
        const [, sid, suffix] = scoped;
        const space = spaces.find((item) => item.id === sid);
        assert.ok(space, `Unrecognized space ${sid}`);
        assert.equal(method, "GET", `Unexpected spatial write ${path}`);
        if (suffix === "") return reply(space);
        if (suffix === "/resources")
          return reply({
            items:
              sid === ownId
                ? [
                    {
                      id: reportId,
                      kind: "report",
                      name: "Published personal report",
                      space_id: sid,
                      shared: false,
                      permissions: ["view", "share"],
                    },
                  ]
                : [],
          });
        if (suffix === "/files")
          return reply({ items: sid === ownId ? [file()] : [], total: sid === ownId ? 1 : 0 });
        if (suffix === "/files/folders" || suffix === "/files/shared") return reply([]);
        if (suffix === "/people")
          return reply([
            { user_id: "alice", display_name: "Alice", email: "alice@corp.example" },
            { user_id: "bob", display_name: "Bob", email: "bob@corp.example" },
          ]);
      }

      return route.fallback();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    page.on("pageerror", (error) => errors.push(error.message));
    const { common, host } = dictionaries[locale];
    const invitedLabel = (name) =>
      common["settings.spaceWithOwner"]
        .replace("{{name}}", "Personal space")
        .replace("{{owner}}", name);

    await page.goto(`${base}/reports`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.locator(`[data-resource-menu-id="${reportId}"]:visible`).last().waitFor();
    await page.locator('[data-sidebar="trigger"]').first().click();
    const switcher = page.getByRole("button", {
      name: `Personal space ${common["settings.ownPersonalSpace"]}`,
      exact: true,
    });
    await switcher.waitFor();
    await switcher.click();
    const personalItems = page.getByRole("menuitem").filter({ hasText: "Personal space" });
    assert.equal(await personalItems.count(), 3);
    for (const name of ["Alice", "Bob"]) {
      const row = personalItems.filter({ hasText: invitedLabel(name) });
      assert.equal(await row.count(), 1);
      assert.ok((await row.innerText()).includes(common["settings.invitedPersonalSpace"]));
    }
    assert.equal(
      await personalItems.filter({ hasText: common["settings.ownPersonalSpace"] }).count(),
      1,
    );
    await page.keyboard.press("Escape");
    await page.getByRole("menu").waitFor({ state: "hidden" });
    await page.keyboard.press("Escape");
    await page.locator('[data-sidebar="sidebar"][data-mobile="true"]').waitFor({ state: "hidden" });

    await page.locator(`[data-resource-menu-id="${reportId}"]:visible`).last().click();
    await page
      .getByRole("menuitem", { name: common["resourcePeople.crossSpaceSharing"], exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByText(common["sharing.audienceHelp"], { exact: true }).waitFor();

    await dialog.locator("#share-user").click();
    await page.locator("[data-user-picker-input]").fill("ali");
    await page.locator('[data-user-option="alice"]').click();
    await dialog.getByRole("button", { name: host.m_d3c6d3598aa9, exact: true }).click();
    await dialog.getByText(common["sharing.recipientOnly"], { exact: false }).waitFor();
    await dialog.locator("#share-target").click();
    await page.getByRole("option", { name: invitedLabel("Bob"), exact: true }).click();
    assert.equal(await dialog.locator("#share-user").count(), 0);
    await dialog.getByRole("button", { name: host.m_d3c6d3598aa9, exact: true }).click();
    await dialog.getByText(common["sharing.spaceMembers"], { exact: false }).waitFor();
    const bounds = await dialog.boundingBox();
    assert.ok(
      bounds && bounds.y >= 0 && bounds.y + bounds.height <= 845,
      "手机分享弹窗应完整可操作",
    );
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      true,
      "手机分享弹窗不能造成整页横向溢出",
    );
    await page.keyboard.press("Escape");

    await page.goto(`${base}/settings?scope=spaces&section=overview`, {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });
    await page.locator('[data-testid="settings-space"]:visible').first().click();
    for (const [sid, name] of [
      ["personal-alice", "Alice"],
      ["personal-bob", "Bob"],
    ])
      assert.equal(
        await page.locator(`[data-settings-target="${sid}"]`).innerText(),
        invitedLabel(name),
      );
    await page.locator('[data-settings-target="personal-alice"]').click();
    await page.waitForURL("**/settings?scope=spaces&section=overview&targetSpace=personal-alice");
    assert.equal(
      await page.locator('[data-testid="settings-space"]:visible').first().innerText(),
      invitedLabel("Alice"),
    );
    assert.equal(
      await page.evaluate(() => localStorage.getItem("shuzi.space")),
      "unavailable-personal-space",
    );
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      true,
    );
    assert.deepEqual(errors, []);
    const writes = calls.filter((call) => !["GET", "HEAD"].includes(call.method));
    assert.equal(writes.length, 2);
    assert.ok(writes.every((call) => call.path === `/spaces/${ownId}/files/${reportId}/shares`));
    results.push({
      locale,
      ownDefault: true,
      invitedOwners: ["Alice", "Bob"],
      shareWrites: writes.length,
    });
    await context.close();
  }
  console.log(JSON.stringify({ base, scenarios: results, pageErrors: [] }, null, 2));
} finally {
  await browser.close();
}
