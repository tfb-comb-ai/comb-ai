The same report shows different data to different people: one person sees only the project companies they are responsible for, another sees the whole East region, and head office sees everything. That is row access.

Whether someone can open a report is decided by space membership; which rows they see once it is open is decided by row access. The two are configured separately.

## The Data permissions page: three tabs

Everything about data scope lives under Space settings → Data permissions, split into three tabs so it is clear whether you are managing rows or columns:

- **Row access**: the list of rules, controlling _which rows_ people see. Creating or editing a rule, and the match report, open in dialogs. Each rule shows its permission table (by display name), its data version (time, source, row count) and the people who see everything; click "Used by models" to see which models and which dimension they filter, and click a model name to open that model's edit page.
- **View & field permissions**: the list of access groups, controlling _which views and fields_ people can use. Creating or editing is a dialog too.
- **Check a person's access**: read-only. Pick a member to see their row access and view and field permissions together; use "Adjust individually" when you need to.

The tab is kept in the page address. Clicking anyone's name on a space page opens a person card; people with "Manage row access" also see that person's access groups, "see everything" rules and permission keys on it, and "View all of their permissions" opens their "Check a person's access" tab directly.

## Three concepts

- **Permission table**: an ordinary table with at least two columns — a person and a value. Usually it is the Excel file a domain's analyst maintains, uploaded as a table in the space.
- **Row access rule**: says which column of the permission table is the person, how to match it to accounts (employee ID, email, name, or a permission key your organization defines — see below), and which column holds the value. Create it under Space settings → Data permissions → Row access; you need the "Manage row access" member permission.
- **A model's row access**: before publishing, a model must choose one of two options — filter a dimension of the model by a rule (for example "project company"), or be explicitly marked as not restricted by row access. This is chosen in the deployment environment and needs the "Set model data permissions" member permission (repository admins can too).

Several models in the same business domain can share one rule; for a very different domain, create a new permission table and rule.

## How this differs from Power BI

In Power BI, a common approach is to relate the permission table into the model, let it filter the dimension table, which filters the fact table, and add a role that filters by the current user.

The effect here is the same — the permission table filters the dimension, the dimension filters the facts — but **do not relate the permission table into the model**:

- The semantic model has no "current user" function. Once related, nothing filters by the current user, so everyone sees all data, with no error.
- Once the permission table is a table of the model, it is pinned together with the data in frozen reports and historical versions, so revoked access could still be seen through a frozen report.

That is why the platform rejects a model that binds a rule's permission table. Just choose "Filter by rule" in the model settings and tell the platform which dimension it filters; the platform does the rest on every query.

> [!NOTE]
> When publishing, the platform checks that every view in the model can be related to the filtered dimension. A view that cannot be related blocks publishing — add the relationship, or mark the model as not restricted. This way no fact table can silently escape row access.

## Writing the permission table

| Person   | Value             |
| -------- | ----------------- |
| zhangsan | Project company A |
| zhangsan | Project company B |
| lisi     | *                 |

- One row per value a person may see.
- A value of `*` means all. Administrators are no exception: to see everything, give yourself a `*` row, or add them to the rule's "People who see everything" (below) — either way it is written down and visible.
- The person column is matched the way the rule says: **employee ID** compares with the account's login code, **email** with the account email, **name** with the display name, and a **permission key** with the identifier your organization defined (see the next section). Case and surrounding spaces do not matter.
- When matching by name, a row whose name matches several accounts grants **no one** — better to grant too little than to grant the wrong person. Permission keys work the same way: a value that matches nothing, conflicts, or is duplicated counts as no value.
- When the filtered dimension is numeric, values are compared as numbers: `002` equals `2`. Text dimensions must match exactly.

After saving a rule, open the Match report. It has three groups: **Matched (space members)**; **Matched, but not a member of this space** — the person has an account and the rule matches them, but they cannot get into the space and so see nothing; this is the group to act on; and **Not matched**, broken down into no account, duplicate names, person or value is empty, conflicting key values, and values shared by several accounts (duplicates). All three groups are expanded by default, and the three counts at the top are clickable and jump to that group; you can also search by name, email or value.

## Permission keys: which account identifier the person column matches

Every organization identifies people differently: some use the email prefix as the employee number, others use the HR system's employee ID. The platform does not guess and does not rewrite values — you define **permission keys** yourself.

- **Defining**: a platform administrator creates them under Settings → Sign-in providers → Permission keys, for example "Email prefix" or "Employee ID". One of them can be the **default**, which new rules select by default.
- **Source**: each sign-in method is configured separately — which field the identity provider returns at sign-in the key comes from, and whether to take the whole value or only what comes before the `@`. The value is taken **as is** from the identity provider; the platform adds no suffixes and rewrites nothing, and only ignores case and surrounding spaces when comparing.
- **Several sign-in methods**: if one person signs in through different entrances and gets the same value, they match the same access; different values are a conflict, and that person has no access under this key.
- **Manual values**: for accounts that never signed in, or whose sign-in method cannot supply the key, a platform administrator can enter the value under Settings → Users.
- **Conflicts and duplicates**: an account with two different values under one key, or two enabled accounts sharing a value, **all get nothing** — better to grant too little than to grant the wrong person. Disabled accounts are not compared.
- **Existing rules are not switched automatically**: they keep matching the way they did. To move one to a permission key, change its "Match by"; before you save, it shows how many people **would lose or gain access**, so you can check first.

## People who see everything

Head office, admins and others who should see all data don't need to be in the permission table: name the accounts or space user groups in the rule's "People who see everything". Anyone matched sees everything and the table isn't consulted. Admins also need to be listed here (or have `*` in the table) to see everything.

"People who see everything" and an access group's members use the same add box, with three ways of adding that mean different things:

| Way        | Saved as                                                                                     | Changes later?                                                       |
| ---------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Person     | The named accounts                                                                           | No                                                                   |
| SSO group  | The people in the group who are already in this space at that moment, as individual accounts | No (one-off); to follow the SSO group, add a user group linked to it |
| User group | A reference to the user group                                                                | Yes, follows the user group's members                                |

Besides searching and picking, the "Person" tab has "Paste a list": one login code, email or permission key value per line (commas and spaces work too). The platform reports how many it found, which ones it could not find (listed as entered, not added), which match several people (use a more specific value; not added), and which are not space members (adding them has no effect; you can still add them to the list, but that does not make them space members). Duplicates are added once.

## Tables not filtered by row access

Shared dimension tables without measures, such as a calendar or a lookup table, can be set to "not filtered by row access" in the model's row access settings: queried alone (say, listing all months) they are not filtered, as in Power BI; queried together with fact tables, row access applies as usual.

## View and field permissions (access groups): who can use which views and fields

Row access controls _which rows_; access groups control _which views and fields_. Create them under Space settings → Data permissions → View & field permissions:

- **An access group = a set of views + a set of people** (accounts or space user groups; ways of adding are described under "People who see everything" above): members can use the group's views; a view not in any group can be used by no one. In the dialog, first fill in the name, then add members, then tick views and fields.
- **Fields**: views and fields form a tree with display names, searchable by name or code. Checking a whole view grants all fields (including fields the model adds later); checking only some grants just those (new fields are not added); unchecked means the view is not in the group. Every field has just three states: **Can view** (checked), **Hide values** (checked, with the switch on) and **Unavailable** (unchecked). A "Hide values" column stays in reports but its values (and totals) are empty and it cannot be used to filter or sort, so reports using it still open; reports / queries using an "Unavailable" field fail with "no permission" — that is the whole difference, so use "Hide values" when a shared report has a sensitive column and you do not want it to error when this person opens it. A model that has not turned on view and field permissions shows a note in the tree that it has not turned on “View and field permissions”; the settings here have no effect until it does. Older "All except these fields" settings keep working until you change the checks, at which point you are asked to switch to only the checked fields. Someone in several groups gets the union: if any group grants full access, they see real values.
- **Fields you can't see can't be used to filter or sort** either, so values can't be probed through conditions.
- **Taking effect**: the model must turn on "View and field permissions (by access group)" in its model data permissions. Adding or removing people takes effect immediately; changing a group's views redeploys the models that use it automatically.
- **Create groups first, then turn it on**: once on, a view no access group includes can be used by nobody (the model page shows a red warning and the deploy log notes it, but going live is not blocked). "Not restricted by row-level permissions" covers rows only and does not turn off view and field permissions.
- **When nothing comes back**: queries say whether a view is not granted to you or the row-level rules have no rows for you; `GET /api/v1/semantic-models/{id}/my-access` (MCP tool `cube_my_access`) shows your own row, view and field permissions on a model.
- **Every entry point**: reports, data exploration, JSON API, MCP and the PG port alike.
- Managing access groups needs "Manage row access"; turning it on for a model needs "Set model data permissions".

## Checking a person's access and adjusting individually

To find out what a particular person can actually see, pick them under Data permissions → Check a person's access:

- The upper half is **row access**: what every rule in the space gives them — the values they can see, "sees everything", or no match (with the reason, as in the match report).
- The lower half is **view and field permissions**: a read-only tree where every view shows where it comes from — which access groups, a personal setting (not following access groups), or no grant (unavailable); fields show as "Can view / Hide values / Unavailable". With several groups the result is the union: if any group grants full access, it is "Can view".
- This page is for looking only, so nothing can be changed by accident.

To make an exception for this person, click "Adjust individually" at the top right. A panel slides in from the right, starting from what the access groups currently give them:

- Each view is in one of three states: **Follow access groups** (default), **Custom field access** (the tree becomes editable) or **Unavailable** (block this view). A view row shows how many fields more or fewer than the access groups it has; setting that view's dropdown back to "Follow access groups (default)" returns it to the default.
- Read the note at the top of the panel: **a view set individually follows only the personal setting and is no longer merged with access groups**; fields the access groups add to this view later will not reach this person automatically.
- **One save per person**: however many views you changed, the models that use them are republished only once, not once per view. If someone has just changed this person's settings, saving is refused; close the panel, reopen it and try again.
- Both viewing and adjusting need "Manage row access".

## Who can do what

Row access has two member permissions that can be put into any role (the preset "Data analyst" and "Data warehouse developer" roles have both; ordinary members have neither):

- **Manage row access**: create, edit, and delete the space's rules, update a permission table's data (uploaded on the data asset page), manage access groups, and view and individually adjust each person's data permissions.
- **Set model data permissions**: in the deployment environment, choose which rule and dimension each model uses, or mark it as not restricted; choosing "Skip row permissions for models for now" when importing into the data factory needs it too.

Space owners have both. Platform-level rules (not in any space) can only be managed by platform administrators. Defining permission keys, configuring their sources, and entering manual values are platform administrator tasks.

## Up to 10 models in the Community Edition

In the Community Edition, row access or view and field permissions can be turned on for at most 10 semantic models across the whole platform. The Enterprise Edition has no limit:

- Production environments of all spaces are counted together. A model with both turned on counts once. Models marked as not restricted do not count, and neither do the built-in demo models. Test environments and previews are not counted again.
- When the limit is reached, no further model can be added. The message lists the models in use; models you have no access to are only given as a number. Copying a model that has permissions turned on also needs a slot; if the copy does not go live, the slot is released automatically.
- Models that already have permissions are unaffected: they keep working and can still be changed or turned off. If you move from the Enterprise Edition with more than 10, all of them stay in effect.
- Setting one of the models to "not restricted" and turning off its view and field permissions, or deleting the model, frees a slot.

## After changing access

Click "Update data" on the rule. It opens the data asset page of the permission table (or the dataset, when the permission table is produced by a dataset): upload the edited Excel file or sync from the warehouse there, and define the table structure there too. Back on the Data permissions page, the rule card's "Data version" changing means the update succeeded, and the match report is computed on the new version. It takes effect as soon as loading finishes — including frozen reports and historical versions: the data may be historical, but access is always evaluated against the current version of the permission table.

People missing from the permission table, disabled accounts, and an unreadable permission table (for example, renamed columns after a re-upload) all count as "no access": they get an empty result, never all data because of a misconfiguration.

## Viewing as someone else in the test query

To see what Zhang San actually sees, you don't need to switch accounts: in the model editor's "Test query", click "View as…" on the toolbar and pick a space member. From then on, the test query's results and its "Full SQL" use **that person's row-access values**, and the page keeps showing "Viewing as Zhang San (only row-access values are swapped)" until you click "Exit".

- **Only the row-access values are swapped, not the authorization**: whether you can query this model or read its data sources is still decided by your own account. Picking someone who has no access to the model does not show you anything extra.
- **Who can use it**: members of the space who have "Set model data permissions" or "Manage row access" (repository administrators and space owners too). Everyone else has no entry for it.
- If the person you picked is missing from the permission table, has a duplicate name or a conflicting key, or is disabled, you get an empty result, just as when they sign in themselves — it never falls back to your own access.
- It only applies on that one test-query page and is not saved: refreshing or leaving the page exits it. Formal reports, data exploration, the open API, and the PG port have no such ability. Each such query is recorded in the audit log.

## What row access covers

- Reports, data exploration, filter value suggestions, and exports: data is always fetched with the viewer's own access, not the author's.
- The open API (JSON API, MCP) and the PG port: covered as well — the filter is applied inside the semantic engine, so access that bypasses the BI cannot avoid it.
- Raw data that bypasses the semantic layer (table detail, SQL console, dataset preview and builds, raw data export): **not governed by row permissions** — space permissions decide who can see it. Row permissions only apply where data is fetched through a semantic model.

> [!WARNING]
> The "Use connection" permission in a space means seeing the connection's raw tables. Do not grant "Use connection" to ordinary members for connections that hold restricted data.
