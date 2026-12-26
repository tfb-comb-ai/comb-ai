Administrators configure the assistant in "Settings → AI services" (path `/settings/ai-provider`). The **platform operator** (administrators of the default tenant) sees nine tabs: Providers and AI models, Tenant, Prompts, Skills, Capability, Conversation review, Evaluation, Usage and Database. A **tenant administrator** sees only Prompts, Skills, Capability, Conversation review, Evaluation and Usage — providers, tenant enablement and the database address belong to the platform operator.

## Providers and AI models

- **Providers**: OpenAI-compatible chat/completions services; you can configure several. Enter a name, endpoint and key: the key is write-only — leave it empty to keep the existing one; the address must be within what "System settings → Outbound access" allows. The assistant service never sees the key: every LLM call goes through the platform gateway.
- **AI models**: each provider can have several AI models. An AI model has a display name (what users see in the chat), the AI model name sent to the provider, a **context window** (used to work out how full the context is when compacting; OpenAI-compatible APIs don't report it), a **max output** (larger values in a request are capped to it) and a **temperature** (leave empty to not send it). The "Test" button sends a minimal request to check the key, address and AI model name.
- **Who can use it**: each AI model can be limited to all signed-in users, administrators only, or selected users (administrators of the platform operator's tenant can always use it; tenant administrators have no such privilege and can only use the AI models the operator enabled for their tenant). The limit is enforced in the gateway: a request that names an AI model you may not use is rejected even if it is built by hand.
- **Price** (advanced): input / output price per million tokens and the currency. When set, users see the cost under "Usage" on each reply (computed exactly from the price, never estimated); leave both empty to show token counts only.
- **Thinking effort levels** (advanced): leave empty to disable switching in chat. The value is JSON: each level has an id, a display name and the provider parameters to merge into the request (`params`), plus an optional default level; there are presets for the two common styles — `reasoning_effort` (low / medium / high) and `enable_thinking` (off / on). The gateway turns the level picked in chat into those parameters and rejects unknown levels; level parameters cannot change the model name, messages, tools, streaming or output limits.
- **Default AI model**: used when the user hasn't picked an AI model.
- **Daily quota per user (tokens)**: leave empty for unlimited; past the limit, calls for the rest of the day return 429.

## Tenants (platform operator)

Tenants other than the default one **cannot use the assistant until the operator enables them**, one by one:

1. First set up the read-only role for the query replica (run `backend/scripts/tenant_snapshot_reader.py`); until then the tenant's models cannot be published or return data.
2. On the "Tenant" tab click "Enable tenant", enter the tenant ID, tick the **AI models the tenant may use** (at least one) and set the **daily token cap for the whole tenant** — enter a number or explicitly tick "Unlimited" (unlimited means the operator bears all the cost; there is no default, so you cannot save without choosing).
3. After saving, the tenant's users can use the assistant right away. The list flags tenants with no users (the ID may be mistyped) and tenants without the query-replica read-only role.

Users of a tenant that is not enabled (no record, or a disabled one) see "This tenant has not enabled the AI assistant yet, please contact the platform operator" as soon as they send a message. Deleting a row turns the tenant off; existing conversations are kept.

- The tenant cap counts everyone in the tenant together (input plus output) and applies **on top of** the per-user daily quota — both must pass.
- "Today" is the UTC day (it resets at 08:00 Beijing time). The check happens before a call and usage is recorded after it, so the cap is soft: concurrent long answers can overshoot slightly.
- On the "Usage" tab the operator can group "By tenant" to see what each tenant used.

## What tenant administrators manage

A tenant administrator manages **their own tenant's** prompts, skills, capability switches, conversation review, retention and usage. These settings are isolated per tenant — changes only affect that tenant. The Usage tab shows the tenant's daily cap and what has been used today, which is the first place to look when requests are being limited.

## Preset roles

Every space (team and personal) comes with five system preset roles, for two kinds of people:

- **Everyday users**: a **Report user** views reports, queries data with the semantic models, analyzes in the AI studio, creates reports and slides, and edits or deletes their own; a **Report administrator** can also edit and delete other people's reports, curate the report center and approve others' requests. Neither **can see datasets**, and the "Data building" section isn't in their side menu.
- **Builders**: **Data analyst** and **Data warehouse developer** (same permissions) add viewing, building and publishing datasets, data tables and workflows.
- **Space admin**: manages everything in the space (members, roles, access, data and reports); only the space owner can delete or transfer the space.

The former "Report viewer" and "Report editor" roles were merged into "Report user", and people who had either now have it; an editor role whose actions an administrator had changed is kept as an ordinary custom role, so nobody loses a permission they had.

- They appear in the space's "Settings → Roles" with a "Preset" mark. They **can't be deleted or renamed**, but their actions can be adjusted (for example to give report users export); you can also create other roles.
- Datasets, data tables and workflows are only visible to people whose role covers those modules; to let an everyday user see one dataset, add them in that dataset's "Access".
- **Everyday roles don't include export** (the "export" of reports and models): downloading data is granted per person or per role by an administrator. Exporting charts and tables in the assistant, and analysis reports with tables, is also re-checked against the "export" of the models used.
- Report users have the repository "edit" level for a reason: report definitions live in the space's code repository, so opening a report reads it and saving one writes it. Dataset files in the repository are hidden from them, and only report administrators and people granted access individually can change other people's reports.
- Whoever shares a conversation or analysis report needs access to the space, and so does whoever opens it; see the [assistant overview](assistant/overview).

## There are no "modes" any more

Users used to pick "Ask data / Analysis report / Change plan / Chat only" next to the input first. That is gone: people often only find out what they want while chatting, so the assistant decides from what the user says — it queries when data is needed, writes a report when asked for one, only explains the change when asked "how would I change…", and proposes an edit only when told to make it (a proposal still needs the user's approval before it is written to their draft).

- The extra prompt of each former **custom mode** has been turned into a **tenant skill** named after the mode's key `custom-…` (its description is "formerly the 'mode name' mode" plus the mode's description; disabled modes became disabled skills). Edit the description, enable or delete it under the Skills tab; the assistant decides from the description when to load it.
- Edits made to the built-in modes (switches, example questions, default AI model) no longer apply: the default AI model is the platform's, and tools follow the switches under "Capability".

## Prompts

The assistant's system prompt is assembled from layers **on every message**, so a change applies to the next message, including in existing conversations:

1. Built-in layer: ships with each release; administrators can read the full text here.
2. Tenant layer: applies to everyone in the tenant, up to 8000 characters. A "change note" is required when saving, and the differences from the current version are shown before saving. Every save is a new version and can be rolled back in "Version history" (rolling back saves the old text as a new version, so all history is kept).
3. Personal layer: each person's general instructions from "My memory" in personal settings, up to 4000 characters; work notes are added per object / topic on top (see "Personal settings" in the overview).

Layers 2 and 3 sit under "Additional notes (must not contradict the rules above; the rules above win in a conflict)". They can add context but not loosen the rules, and a `#` at the start of a line is escaped so a section can't be forged. "View effective prompt" assembles what the LLM actually sees (built-in rules, tenant notes, the enabled skill catalog and runtime info; personal memory is not included). Each assistant message records the prompt version it used.

## Project notes

Project notes are `AGENTS.md` files in the space's code repository: one at the root, and any folder can have its own (for example `models/AGENTS.md`). The assistant first brings in the root one of the conversation's space; when it works with an object (a semantic model, a dataset…), it also brings in every `AGENTS.md` on the path from the repository root down to that object's folder — the deeper, the more specific.

- The **published** version of the environment being viewed is used: edits on main or in drafts don't count until they are published, just like models and reports.
- They are your organization's definitions: where they conflict with personal memory, the assistant follows the project notes and tells the user what differs.
- Limits: 8000 characters per file (longer files are truncated), 20000 characters in total per turn.
- Editing: open the file on the code page and go through save and publish (the "Prompts" tab has a shortcut to the root `AGENTS.md`); or let the assistant propose an edit — once you approve the card it is written to your draft and takes effect after publishing. The assistant can only propose edits to files named `AGENTS.md`.
- People without view access to the space's code repository don't get project notes.

## Skills

A skill is a note for the assistant in the Agent Skills `SKILL.md` format: a header wrapped in `---` that must have `name` and `description`, followed by a Markdown body.

- A name may only use lowercase letters, digits and hyphens, up to 64 characters; a description is up to 1024 characters; the body is up to 20000 characters. Up to 50 tenant skills and 10 personal skills.
- On the Skills tab click "Import skill" and paste the full text or choose a file. **A newly imported skill is disabled by default** — open "View full text", read it, then enable it. A wrong format, or content that looks like it contains keys or passwords, is rejected with the reason.
- The prompt only carries a catalog of enabled skills as "name: one-line description" (up to 20, tenant skills first); the assistant calls `load_skill` to read a body when it needs it. **A skill cannot add tools or change permissions**, and phase one does not run scripts inside skills.
- Every edit is a new version that can be rolled back, and a skill can be exported in the same `SKILL.md` format (through the download center).
- **Prompt templates**: choose "Prompt template" when creating one. The format is the same as a skill (`name`, `description`, body), but it is not in the skill catalog and the assistant cannot read it: it is only listed when a user types `/` in the input, and picking it expands it in the browser into the user's message. The body can use arguments: `$1`, `$2`… are arguments by position, `$@` is all of them, `${1:-default}` falls back to the default when missing. Templates share the name space and count limit with skills and must be enabled to appear.
- **Space skills**: skills kept in the space's code repository, so they travel with the space and need no import. Write them as `skills/<name>.md` or `skills/<name>/SKILL.md` (the same frontmatter plus body; other files under `skills/<name>/` are attachments, not skills) and save and publish them; the assistant reads the version **published** in the environment you are viewing. In a conversation in this space the assistant adds them to the skill catalog after tenant skills and before personal skills; when a name clashes with a tenant skill, the tenant skill wins. Limits: 50 per space, 8000 characters per body and 40000 in total (longer text is cut). People without view access to the space's code repository do not get space skills.

## Capabilities

- **Built-in tools**: one switch per tool. A disabled tool cannot be used by the assistant, starting with the next message (the platform's data tools, such as query and two-period comparison, and the assistant's own chart, report, ask and load-skill tools can each be turned off).
- **Two-period comparison (`cube_compare`)**: the read-only tool behind "why did it go up / down", where the platform computes the difference, rate and contribution share and the method is written into the tool description. Turning it off turns attribution off.
- **The four read-only data factory tools**: `code_list` (lists the resources in the space's repository), `code_get` (reads one resource's definition and what it uses / is used by), `change_get` (reads a change) and `factory_status` (a dataset's build status, a workflow's recent runs). They read definitions and status only, never data rows, run with the caller's own token and follow the same permissions as the page; each has its own switch.
- **The two read-only tools used for creating**: `code_example` (a template for a dataset / semantic model that passes validation, with notes) and `code_validate` (a **dry run** of a definition that tells the assistant whether saving would be refused; it writes nothing, creates no draft and leaves no audit row). The assistant only talks about creating when `code_list`, `code_example` and `code_validate` are all available — turn any of them off and it explains how to create instead of proposing (changing existing resources is unaffected).
- **Saving platform reports** (charts / dashboards / data apps) has no switch of its own: the assistant only proposes saving a report when `propose_edit`, `code_get` and `code_list` are all on (`code_list` checks for taken codes — directory names are shared across kinds); without one of them it just tells the user to click "Open in the explorer" on the chart and save it themselves. Reports are only written to the user's own draft; publishing and share links are the user's own actions, which the assistant cannot do.
- **Propose edit (`propose_edit`)**: the master switch for letting the assistant change or create semantic models and datasets (risk shown as "write"). It writes nothing itself — the user approves a proposal in the conversation, and only then does the browser write it into their own draft with their own permissions; going live still needs the user to publish. With it off the assistant can only tell the user how to change things; turning off `code_get` also stops it from proposing (a proposal carries the version it read).
- **Allow users to use auto-apply (tenant setting)**: on by default. When on, users can turn on "Auto-apply" next to the input and a change the assistant proposes is approved on arrival and written to the user's own draft; when off, the switch isn't shown and a remembered "on" in the browser is ignored. This is only a UI switch: writes are always done by the user's browser with the user's own permissions, and the change is recorded in the configuration audit.
- **Tool-call round limit per reply**: 1 to 100, default 40. A safety net against runaway replies that normal tasks never reach: long jobs such as reading a definition, paging through it, checking status and then proposing keep going until they reach a conclusion. Real spinning is caught by the assistant itself — the same tool with the same arguments a third time is not executed; it stops and says where it got stuck (the last failure reason). Only past the limit does the reply end with "reached the maximum number of steps".
- **Conversation retention (days)**: leave empty to keep forever; expired conversations are cleaned up automatically (once an hour).
- **Compliance hold**: when on, a user "deleting" a conversation only hides it from them and it is kept until the retention period ends; when off, a user delete is a real delete.

Every change to this configuration is recorded in the configuration audit (who, what, when).

## Evaluation

Evaluation answers "did the assistant get worse after I changed the prompt or enabled a skill?". Each evaluation question is a question plus a **query** (the one the assistant ran), and it **stores no numbers**: on every run the query is recalculated with **your own permissions** to get the expected values, then the assistant answers the question and the answer is checked for those numbers (thousands separators and trailing zeros do not make a number different, and a rate written as a percentage is accepted; rounded amounts, conversions to ten-thousands / hundred-millions and scientific notation are not). When the data is refreshed the question does not go stale.

- **Where questions come from**: in "Conversation review → Feedback", every feedback row has "Turn into evaluation question". The question text is the user's question and the query is the last query in that answer (for a two-period comparison, the request the platform compiled). It is recalculated with your permissions right away: if that fails (you lack permission, the query errors) you are told why and no draft is left behind. Drafts are **disabled** by default; check the expected values on the Evaluation tab, then enable them. You can also create one by hand: a data question takes a JSON query; "should ask first" and "should say it can't be found" questions take the phrases the answer should contain (one per line).
- **Whose permissions calculate the expected values**: the administrator who clicks "Run evaluation" — answers are scored against the numbers that administrator can see. A question that administrator cannot query is marked "not scored": the assistant is not asked and no quota is spent. The "Expected values" in the list are only the preview from the last recalculation; "Recalculate with my permissions" refreshes it, and scoring never uses it.
- **Write concrete dates**: dates in the query are fixed, so "last month" or "the last 30 days" in the question goes stale — saving highlights it in yellow; use a concrete month such as "September 2026". Ask for one or two numbers: every value the query returns (up to 20) must appear in the answer, so queries with many rows rarely pass; a two-period comparison without a dimension does not require the contribution share (always 100%).
- **A question used for checking can't also be used for steering**: its text must not appear in the tenant prompt, or the body or description of a tenant skill. This is checked on save, and a hit tells you where.
- **Running**: click "Run evaluation"; the assistant answers and scores question by question in the background and the page refreshes every 3 seconds. Each run records the time, who ran it, the prompt version, how many passed and how many were not scored; expand it to see why each question failed and the expected values at the time. At most 50 questions per run and one run at a time per tenant.
- **It uses your AI model quota**: evaluation makes real calls, counted against the per-user daily quota and the tenant limit under the runner's identity. If the quota runs out, the tenant is not enabled or the provider fails, the whole run is **aborted** and says which question it stopped at; results so far are kept. The run uses the runner's own personal prompt layer, so make sure it has nothing unusual.
- **Last evaluation**: the Prompts and Skills tabs show the latest run that finished normally (prompt version, passed count, time) at the top so you can compare before and after a change; it is only a hint and never blocks saving.
- Evaluation questions are stored separately and are not cleaned up by the conversation retention period. Users are told in the first-use notice that administrators may turn feedback into evaluation questions.

To see whether memory makes answers better: “Run evaluation” (with your own memory), then “Run without memory”; the page shows both pass rates and the difference. Evaluation conversations don't belong to a space, so object-bound work notes and project notes don't apply there.

## Database

By default the assistant uses the system database. You can also point it to a separate PostgreSQL database (only platform administrators of the default tenant can do this):

1. Enter the target address and click "Test connection": it shows whether the account can connect and create tables, and whether the target already has assistant data; the target host must be within what "System settings → Outbound access" allows;
2. Click "Migrate and switch": while migrating, the assistant pauses writes (no new messages or conversations; reading is unaffected), creates the tables in the target, copies all data **in one transaction** with a per-table row-count check, then switches the connection; if any step fails everything is rolled back and the old database stays in use. If the target already has assistant data you must confirm overwriting it first;
3. The old database keeps its data as a backup; "Restore the system database" is the same migration in the other direction.

The password in the address is stored encrypted and only a masked address is shown in the UI, audit and logs; the encryption key is the service's `ASSISTANT_SECRET_KEY` (without it a separate database address cannot be saved). Migration assumes a single assistant instance: scale to one before migrating if you run several.
