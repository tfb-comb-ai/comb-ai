Some spaces require approval before publishing; when two people edit the same thing you need to sync; and a wrong publish can be undone. This page covers those.

## Requesting and approving a publish

- With edit permission only, or when the space requires someone else's approval, the button reads “Request publishing”. After you submit, the draft bar reads “Publish requested, awaiting approval”. You can keep editing afterwards, but existing approvals become invalid; if you no longer want to publish, click “Withdraw request” to go back to editing.
- People who can approve see requests marked “Awaiting my approval” under the bell at the top right (the bell shows a count; requests from every space are listed here, grouped by space, so there is no need to switch spaces first). Opening one shows the same list the requester saw before publishing (what changed, what it affects, blockers), and then “Approve and publish” or “Send back” (a reason is required, and the requester sees it under the bell and in the draft bar).
- The bell also lists your requests that were sent back and your publishes that failed to go live. Items disappear once they are dealt with.
- The other tab, “Notification”, records what has happened: a request approved or sent back, changes that went live or failed to, failed builds, finished or failed imports, and imported data being applied. Unread ones show a small red dot (they are not part of the count). Opening one marks it as read and takes you there, or use “Mark all as read”. Only you can see your notifications. Up to the latest 100 are shown, they are kept for 180 days, and you stop seeing a space’s notifications once you leave it.
- The approver approves **the version that was submitted**: if the requester saved something new after requesting, they need to request again before it can be approved.
- When someone else approves and publishes for you, you get a notice: “xx approved and published your request”.

## Syncing other people's updates

- If someone publishes while you're editing, a “Sync latest” button appears in the draft bar (hover it to see “N item(s) were updated by someone else: …”). Click it.
- What can be handled automatically (for example, you edited different tiles of the same dashboard) is brought in directly, with “Synced”.
- If you both changed the same spot, “You and someone else both changed these” appears: for each, choose “Mine” or “Latest”, then click “Apply” once all are chosen. If one side deleted something the other edited, choose “Keep my changes” or “Take the latest”.
- For text such as SQL or HTML, when both sides changed the same part, you can only pick one whole version.
- If publishing says the content was changed by someone else, click “Sync latest” right in the publish dialog.

## Activity and undo

- “Activity” in the left sidebar (formerly “Publish history”) lists every change in this space over time — reports saved live and every publish: who, when, which resources changed, and whether it took effect or is live (Applied / Live / Going live / Waiting for go-live approval / Failed to go live).
- To see a single report only, click its “⋯” in the report library and choose “Activity”.
- A report change was wrong? Click “Undo this change” on that entry. The reports it changed go back to how they were, effective at once; reports changed again since then are not restored.
- Published something wrong? Click “Undo this publish” on that entry. What that publish changed is put back the way it was before, into your draft, and the publish dialog opens. As with any publish you see the list and the checks first, and nothing goes live until you confirm.
- Only content that **hasn't been changed again since** is restored; anything changed again by someone else is skipped and you're told. If you already have an unpublished draft or are waiting for approval, publish or discard it first.

## When someone else is editing too

- When you open the editor for a dataset, table asset, model or workflow and someone else has the same resource open, a small “xx is also editing” tag appears in the draft bar (hover it for details). You each edit your own draft, and changes are merged when published. This is only a hint — it never blocks saving.
- If you have the same page open in another tab yourself, an “Also open in another tab” tag appears in the draft bar; hover it for the reminder that “saving in both will overwrite each other”.

> [!NOTE]
> The report editor doesn't show the “is also editing” tag yet.

## Issue list

- When a report or model refers to something that no longer exists (a model, view, field or table was deleted or renamed), **Issues** appears in the left sidebar with a count. It does not appear when there are none.
- It checks the **live, published version** (the top of the list says which version and when it was checked); unpublished changes are not included.
- Open it to see the issue list, grouped by report and model, with the location and reason of each issue, for example “Metric · Metric “revenue_total” is not in the model”. You can show only reports, or only models and datasets.
- In the report library, a report with issues has a red dot next to its name; hover it to see the first issue and which live version was checked. For a report you just saved live, the dot updates once that version is live.
- Click **Open** to go to the editor, replace the field with its current name or remove it, then save (and publish, in spaces that need it); the issue disappears.
- It checks: the dimensions, metrics, filters, sorts and custom-metric base fields used by charts; dashboard tiles and dashboard filters; the data source of visualizations and pivot tables; and the dataset table bound to each table of a model. Whether SQL runs is not checked here — see the pre-publish check.

## Advanced: Code repository

“Code repository (advanced)” in the left sidebar is for developers and administrators: several parallel drafts, external Git, environments, detailed deployment logs. Day-to-day saving, publishing and approving never need it.
