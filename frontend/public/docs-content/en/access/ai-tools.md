Add Comb AI to the AI tools you already use (Doubao Work, ChatGPT, Claude, Claude Code, Cursor) and ask about data or find reports right in the chat. **No keys to manage**: the first time, sign in to Comb AI from the AI tool and click Agree. The AI gets exactly your permissions, row access still applies, and you can revoke it at any time.

Open **Connect to AI platforms** in the sidebar: one tab per tool with step-by-step instructions and screenshots. The address to copy and the plugin package to download are on that page, already filled in for this platform.

> [!NOTE]
> Sign-in authorization needs a platform administrator to turn on Settings → AI providers → External AI clients first. Until then the Connect to AI platforms page shows a notice, and administrators get a "Turn it on" button.

## Doubao Work

There are two ways, and they don't conflict: use either, or both. Install the **plugin** (connector and skills together, so Doubao Work knows better which questions Comb AI is for), or add an **MCP connector** by hand (tools only, no skills). Connect to AI platforms → Doubao Work has a page with screenshots for each.

### Option 1: install the plugin

1. On Connect to AI platforms → Doubao Work, download the **Comb AI plugin package**. The server address is already set to this platform, and the connector and skills install together.
2. In Doubao Work, open Settings → Plugins · Skills · Connectors, click Add in the top right and upload the plugin package. Wait for the security check to finish and the "Plugin uploaded" message.
3. Under Plugins, find Comb AI and click … → Connect on the right (or open Comb AI and click Connect in the bottom right), then click Authorize.
4. Your browser opens the Comb AI authorization page: sign in, review the permissions, and click Agree. You are then sent to a local Doubao Work page (small English text saying you can close it) — that means authorization succeeded. Close that page and go back to Doubao Work.
5. Create a new task and just ask; to pick Comb AI explicitly, type `/` or `@` in the chat box and select it.

### Option 2: add an MCP connector

1. In Doubao Work, open Settings → Plugins · Skills · Connectors and switch to Connectors.
2. Click Add in the top right → New custom connector.
3. Enter `shuzi` as the server name, paste the server URL from the page, choose HTTP as the transport, leave authentication empty, and click Save.
4. Under Connectors, find shuzi and click Connect → Authorize; sign in on the Comb AI authorization page and click Agree. A local page in English means it worked; close it.
5. Custom connectors only work on your own computer. To let the AI read and write Office files, add one more connector with the Office address shown on the page.

## ChatGPT

1. In the ChatGPT desktop app, open Settings → Plugins and click Add in the top right.
2. Choose "Connect to a custom MCP": name `shuzi`, type Streamable HTTP, URL copied from the page.
3. Leave "Bearer token environment variable" empty. Connecting opens the Comb AI sign-in page; sign in and approve.
4. Save, and you can use Comb AI in your chats. ChatGPT has no skills to upload.

## Claude (web / desktop)

Claude connects from its own cloud: the platform must be reachable from the internet over HTTPS (port 443). A platform that is only on the company intranet can't be reached, and a token can't be used instead.

1. In Claude, open Customize → Connectors and click Add → Add custom connector in the top right.
2. Enter `shuzi` as the name, paste the address from the page as the MCP server URL, and click Continue.
3. Sign in to Comb AI and approve when prompted, and you're connected.
4. To let Claude know which questions Comb AI is for: download the skills package from the page, unzip it, and upload each zip under `skills/` in Customize → Skills.

## Claude Code / Cursor

1. On Connect to AI platforms → Claude Code / Cursor, download the package and unzip it.
2. Open Claude Code in the parent folder of the unzipped folder and run the page's "add marketplace" command, then the "install plugin" command. The first time, a browser opens for you to sign in to Comb AI and approve.
3. To connect MCP only, without skills, run the single `claude mcp add …` command on the page.
4. Cursor and other clients: put the config from the page into their MCP config (for Cursor, `~/.cursor/mcp.json`) without a request header. The first call opens a browser to sign in and authorize.

## What you see the first time you authorize

It works like "sign in with your company account" on another site; you never hand your password or a token to the AI tool:

1. Your browser opens the Comb AI authorization page; sign in first if needed (company SSO, Feishu or whatever the platform uses).
2. The page shows which app is asking, where it returns after authorization (desktop tools such as Doubao Work and Claude Code return to `127.0.0.1`, i.e. your own computer), and which permission groups it wants. Uncheck any you don't want to give; at least one must stay.
3. Click Agree. When returning to a local tool, Comb AI first shows "Authorized", then hands over to the tool's own page — once you see it, close that page.

An authorization lasts one hour and renews automatically; after 30 days without use you authorize again.

## Viewing and revoking

At the bottom of Connect to AI platforms is **Authorized apps**: each row is one AI tool on one device, with the device and IP used to approve. Click Revoke on anything you don't recognize or no longer use; its next call fails and it has to be authorized again.

## What skills are

A connector only gives the AI a set of tools. **Skills** (the `SKILL.md` files in the plugin package) teach it which questions are for Comb AI and the steps to follow: find the model and look at its fields, check real values before filtering, then query; use the comparison breakdown to explain changes; check edits to models and reports and apply them only after you confirm. Skills are only instructions; your permissions stay the same.

| Skill                 | Use                                                                     |
| --------------------- | ----------------------------------------------------------------------- |
| `shuzi-start`         | Getting started: what you can do with Comb AI given your permissions    |
| `shuzi-explore-model` | Find semantic models, see measures, dimensions, data range, real values |
| `shuzi-run-query`     | Query, filter, pull detail rows                                         |
| `shuzi-analyze`       | Period comparisons, explaining changes, mix and factor breakdowns       |
| `shuzi-find-report`   | Find existing charts / dashboards and query with the same definitions   |
| `shuzi-edit-model`    | Change or create semantic models and datasets: check → confirm → apply  |
| `shuzi-edit-report`   | Change charts and dashboards: save draft → confirm → apply              |

When the skills change, the plugin package version changes too; download and install it again. For Codex and other clients, copy the skill folders from the package into the client's skills folder (Codex: `~/.codex/skills/`). Platform administrators can also run `make agent-skills` at the root of the platform code to package them.

## If it won't connect

- **The page says an administrator must turn on "Allow external AI clients"**: ask a platform administrator to turn it on.
- **The authorization page won't open** (for example the platform is only on the company intranet and the AI tool's cloud can't reach it): on the page, expand "Sign-in page won't open? Use an access token instead" and follow it to create a [personal access token](access/overview#personal-access-tokens) with the purpose "AI clients only (MCP)". Such a token only works with MCP and is limited to the permission groups you check; set an expiry and don't share it with scripts. Claude can't use this.
- For more troubleshooting (gateway, client registration, permission groups), see the [MCP reference](access/mcp#troubleshooting).
