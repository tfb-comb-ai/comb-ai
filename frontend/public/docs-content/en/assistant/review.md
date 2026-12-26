Administrators can review conversations between users and the assistant for compliance and quality. The capability has clear limits: it is read-only, it leaves a record, and it never shows the raw data other people's queries returned.

## Who can see what

- Only platform administrators, and only within their own tenant. Ordinary users can only see their own conversations.
- In "Settings → AI providers → Conversation review" you can find conversations by user, keyword and date, open them read-only, and export them as Markdown (through the download center). Conversations that a user "deleted" but that are still kept because of the compliance hold are in the list too, marked "Deleted by user (compliance hold)".
- You can see message text, the queries the assistant made (the request and how many rows came back), artifacts (reports, pages) and charts. **You cannot see the raw data rows a query returned**: charts and tables are re-queried with **the administrator's own permissions**, and data the administrator may not see shows "no permission".
- If a conversation has several versions (edited or regenerated), switch between them with "‹ 2/3 ›".

## Feedback

- Users can give each assistant answer a thumbs up or down; a thumbs down can carry a reason (wrong number, wrong definition, misunderstood, too slow, other) and a sentence of comment; clicking again withdraws it. Each user has one feedback per answer and can change it.
- Switch to the "Feedback" view in "Conversation review" to filter by rating, reason, AI model and prompt version. The list shows only the first 80 characters of the question and comment; clicking a row opens that conversation — **opening writes a review record**, looking at the list does not. Feedback carries the prompt version and AI model the answer used, so you can compare before and after a prompt change.
- Every feedback row has "Turn into evaluation question": the question text is the user's question, stored separately and not cleaned up by the conversation retention period; how to check and run them is described under "Settings → AI services → Evaluation".

## Records

- Every time an administrator **opens** or **exports** a conversation, a review record is written (who, whose conversation, when, opened or exported). Listing and searching are not recorded. The records are on the same tab, under "Review log".
- The assistant does not tell users that administrators can review conversations; this page and "Admin configuration" are only visible to administrators in the help center. If your users need to be informed, do it through your own policies.
- Review has no way to change anything: administrators cannot edit or delete users' conversations.

## Retention and compliance hold

- **Retention** (Capability tab): once a number of days is set, conversations with no new message for that long are cleaned up automatically in the background; leave it empty to keep forever. A conversation that is generating is never cleaned up, and each cleanup is recorded in the configuration audit.
- **Compliance hold**: when off, a user "deleting" a conversation is a real delete. When on, "delete" only hides it from that user — they can't see it or send into it any more, but administrators can still review it until the retention period ends.
- Turning the hold off does not clean up conversations that are already hidden; they are handled by the retention period, and kept forever if retention is "forever".

## Usage

The "Usage" tab sums token usage and request counts by user, day or LLM, lets you pick a date range and download a CSV (through the download center). The data comes from the platform gateway's accounting; "Estimated" counts calls where the provider returned no usage and it was estimated from character counts. The daily quota per user is shown at the top.

> [!WARNING]
> Conversations may contain numbers the user was allowed to see at the time. Set the review scope, retention and compliance hold to match your privacy and compliance requirements.
