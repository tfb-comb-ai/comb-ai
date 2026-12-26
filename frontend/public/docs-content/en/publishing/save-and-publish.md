Click “Save” as you edit, and “Publish” when you're ready. These are the only two actions on an editor page — you don't need to know anything about version control.

## Save: into “my draft”

- “Save” stores your edits in your **draft** for this space. What other people see (what's live) is not affected. You have one draft per space, kept on the server, so it's still there on another device or after clearing your browser.
- The number on the draft icon (pencil) at the top of the page counts resources you haven't published yet (several edits in one dashboard count as one); hover it to see “Draft · N unpublished”.
- “Save” only stores your draft: others can't see it and no data is generated. “Publish” makes it live; dataset tables that generate data are built then, with progress under My tasks at the top right.
- Don't want these edits? Click “Discard draft” (the curved-arrow icon next to “Publish”). Everything unpublished is dropped and what's live is unaffected.
- If the same page was saved in another tab, or you just synced the latest, saving asks whether to “overwrite” with what you have now. Choose “Not now” to keep your edits on the page and let the page's own prompt take over.

## Reports: saving takes effect at once

In a space where **publishing doesn't need anyone's approval** (no approval required, no external Git), charts, dashboards, data apps, visualizations and pivot tables skip the draft and publish steps: “Save” makes the change live straight away, a notice says “Applied · Undo”, and others see it within seconds after refreshing. Spaces that require approval work as before: save into your draft, then publish.

Saving works in one of three ways:

- **The report is in your draft** (you saved it into the draft before, or chose “Publish with the model”): it is saved into your draft as before and goes live with the draft. When you open it, a bar at the top says “This report is in your draft and will be published with it”, with “See differences from live” and “Discard draft changes and go back to the live version” (only this report; the rest of your draft is untouched).
- **It isn't in your draft, but your draft changes a model it uses**: you're asked to choose. “Apply now” checks it against the live model and makes it live at once; “Publish with the model” saves it into your draft so it goes live when you publish the model. Closing the dialog counts as the latter — nothing goes live.
- **Anything else**: it takes effect at once.

Also:

- **A chart used on dashboards** asks first — “This chart is used on N dashboard(s)” — because those dashboards change too. Once confirmed, you aren't asked again unless more dashboards start using it.
- **While a model is going live** (someone just published it and it's still building or switching), reports that use that model have to wait until it's live: you edited against the old model, and its fields may not match the new one. Reports that don't use it save as usual. If you really mean to change both together, choose “Publish with the model”.
- If another publish is going live at the moment you save, the notice says “The report is live; another publish is still going live in this space and everything will be consistent when it finishes”.
- A new visualization or pivot table has no data source yet, so it starts in your draft; once you pick a data source it is “in your draft” and goes live with the draft.
- A data app fetches data by name in its page script, so it can't tell which models it uses and never asks about models.
- Made a mistake? Click “Undo” on the notice, or find the entry under “Activity” in the left sidebar and click “Undo this change”. Reports changed again by someone since then are not restored; you're told how many were skipped.

## Models: apply

In the same kind of space (publishing needs no approval), semantic models also skip the draft — but unlike reports, a model has to be **compiled** before it goes live, so it is "check, confirm, then queue to go live".

- **Saved edits**: when the model isn't in your draft, your edits are saved to the server automatically (a second or so after you stop typing) and the editor shows "Saved 10:32". Closing the page or switching computers loses nothing; only you can see them, and they don't go into your draft. Next time you open the model you're asked "Continue editing / Discard changes". If saving fails (for example you're offline) it says "Not synced" — don't close the page then.
- **Two tabs at once**: the later write never silently overwrites the earlier one. You'll see "This edit was changed in another tab" and can choose "Use the other tab's" or "Keep this one".
- **Every apply is confirmed**: the dialog checks the change first and lists reports it would break — in this space and in other spaces (with the space name); for spaces you can't see it only tells you how many. If reports would break, the model has no row policy yet, or the model has native SQL that needs a platform admin, "Apply" is disabled until that's fixed.
- **Why reports in other spaces block it**: other spaces may use this model too. Deleting a field they use breaks those reports, and you may not have permission to fix them, so it is stopped up front.
- **A field deleted and recreated with the same name**: the name is the same but the meaning may not be. Reports using it are listed, and you must tick "I confirm these reports should use the recreated fields".
- **Things changed while the dialog was open** (someone applied a report or changed the same model): when you click "Apply" it is checked again against the latest state and says it was refreshed — please review again.
- **Progress**: after applying you'll see "Queued" (with "Waiting for …" if a publish is going live in the space), "Compiling", "Going live", then "Applied · Undo". Without a queue it usually takes about 15 seconds; behind a publish that builds datasets it can take minutes. You can leave the page meanwhile; progress also shows in "Activity" in the sidebar.
- **Someone changed the same model before it went live**: this apply doesn't take effect (Activity says why), nothing live changes, and your saved edits are still there.
- **While a model is going live**: publishing a draft in this space waits for it, and reports in any space that use the model wait too.
- If the model is in your draft, it is saved to the draft and published with it as before.
- Made a mistake: in "Activity", click "Undo this change" — the model is restored to how it was before; this is queued and compiled too. It can't be undone once the model has been changed again.

## Datasets: apply

Datasets work like models — saved edits and “Apply”, no “Save” button:

- Edits are saved automatically to your **saved edits**; data preview and value lists use exactly that copy, without a draft.
- Preview build builds the definition from your saved edits somewhere only you can see; production is untouched, and query preview can use the version you just built.
- “Apply” checks whether models and reports using it would break, then queues, builds, re-checks downstream and switches over. Building reads the data sources and can take minutes; you can leave the page. If it fails, production is unchanged and your saved edits remain.
- Preview needs the space's “Preview datasets” permission, preview build “Run datasets”, applying “Publish datasets”, and scheduling refreshes “Schedule datasets”. The preset roles “Data analyst” and “Data warehouse developer” have all of them — no platform admin needed.

## Workflows and table assets: apply

Workflows and table assets work like models too — no “Save” and no draft:

- Edits are saved automatically to your saved edits; a workflow's test run uses exactly that copy.
- “Apply” checks whether the change introduces new problems (an incomplete graph, a script or table that no longer exists, …), then queues, deploys and goes live.
  Workflows need a platform admin to go live; otherwise the dialog offers “Ask a platform admin to approve”.
- A new table asset isn't saved to your edits: fill it in and click “Apply” to create it. For a new table on the upload page, click “Create this table”; once it is live you can upload files to it there.
- Models, datasets and workflows you **create** in the data factory or the workflow library stay in your saved edits, listed as “Created, not applied yet”, until you open the editor and click “Apply”;
  **renaming and deleting** open the same apply dialog.
- Scripts are edited only in “Code repository (advanced)”.

## Applying a model together with reports

When you change a model and deliberately change or create reports that use it (for example add a measure and a chart that uses it), they can be applied together: one apply, **live together, undone together** — no window where the model is live but the reports aren't. Proposals from the AI assistant that change one model and some reports are applied this way.

## Spaces with approvals: submit for approval

In spaces whose repository requires an approval, or whose production needs a deployment approver, “Apply” for models and datasets becomes “**Submit for approval**”:

- The dialog is the same; after submitting, the editor shows “Awaiting approval” and you can “Withdraw request”. Your changes stay in your saved edits.
- Approvers see the request under the bell at the top right; it opens the same dialog (re-checked as the approver). “Approve and apply” queues it; otherwise “Send back” with a reason.
- If it is sent back, the editor shows “Your request was sent back: reason”; keep editing and submit again.
- If someone changes the same thing while it awaits approval, approving sends it back to you automatically with the reason.
- In spaces that apply directly, if only a platform admin is missing (native SQL beyond the safe expressions), the dialog offers “Ask a platform admin to approve”.
- In these spaces, saving a report submits it for approval: saving the same report again withdraws the previous request and replaces it. Opening the report shows what you submitted, with “Awaiting approval” in the header and a way to withdraw; if it is sent back you still see your version, with the reason.
- **New** reports in these spaces still go into the draft first and are published by request when ready.

## Older drafts

Models and datasets saved in a draft earlier and not yet published move into your saved edits when you open their editor; the page says you have unapplied changes, with “Continue editing” or “Discard changes”. Nothing is applied for you; drafts awaiting approval are left alone.

## What changed: the diff in the editor

On the Code page, in a semantic model's "Code" mode, in a dataset's "Code" tab and in a data app's "Edit HTML", a "Compare" bar sits above the editor and **draws the changes inline**, like a code editor: change bars beside the line numbers, replaced old content kept in place as blocks, "N changes" on the bar, and "Previous / Next change" buttons. It works the same whether you made the change or the assistant wrote it into your draft.

- **Compared with what**: "Live version" is what other people see now (on the Code page, the live version as it was when you started editing); "Saved" is what you last saved and appears only when you have unsaved edits, so you can look at just that one step.
- **When it is on by default**: when the content differs from live. When it is the same, or live doesn't have it yet (something new — the bar just says "New (not live yet)"), it stays out of the way. If you pick "Off" it remembers; only on/off is remembered, never any content.
- The diff updates as you type; turned off, the editor behaves exactly as usual. The diff is computed and shown in the browser only and is never written to any file.

## Publish: one dialog

Click “Publish” in the draft bar. The dialog first tells you:

- **What changed**: listed by resource (added / modified / deleted; datasets, charts, dashboards…), up to 8 rows with the rest folded into “N more”;
- **What it affects**: how many downstream charts and dashboards are affected — expand to see counts by type;
- **Warnings** (don't block publishing) and **blockers** (must be fixed first): nothing to publish, something changed online and you need to “Sync latest” first, errors to fix, content that needs a platform admin to go live…
- An optional release note; leave it empty and one is generated from what changed.

After you confirm, the same dialog shows progress: queued, compiling, building data, going live, and finally “Live now. Others can see it.”

> [!NOTE]
> Datasets need to be rebuilt, which can take a few minutes. You can close the dialog and check the status later in “Activity”.

## When it fails

- Stopped before publishing (a blocker): your draft is untouched. Fix what the dialog says and publish again.
- Failed to go live: the dialog shows the reason, **what's live is still the old version**, and your draft is still there — fix it and publish again. Detailed deployment logs are in “Code repository (advanced)”.
- Content that needs a platform admin to go live (for example models with native SQL, and workflows): click “Ask an admin to publish”. Your draft is handed to a platform admin, who approves it and finishes publishing.
