/* 由后端契约自动生成，请勿手改。重新生成：make sync-types */

export type Model = string;
export type Name = string;
export type ViewAccessEnabled = boolean;
export type Fields = string[];
export type Description = string;
export type Kind = "dimension" | "measure";
export type Name1 = string;
export type Title = string;
export type Members = AccessCatalogField[];
export type Title1 = string;
export type View = string;
export type Views = AccessCatalogView[];
export type OutsideSpace = number;
export type UserIds = string[];
export type WithoutAccount = number;
export type FieldMode = "all" | "include" | "exclude";
export type Fields1 = string[];
export type Masked = string[];
export type Model1 = string;
export type View1 = string;
export type Key = string;
export type Views1 = number;
export type Visitors = number;
export type ByChannel = AccessCount[];
export type BySource = AccessCount[];
export type ByVisitor = AccessCount[];
export type Day = string;
export type Views2 = number;
export type Visitors1 = number;
export type Daily = AccessDay[];
export type Days = number;
export type LastView = string | null;
export type Channel = "app" | "embed";
export type Device = string;
export type Ip = string;
export type OccurredAt = string;
export type ParentOrigin = string;
export type Referrer = string;
export type ShareId = string | null;
export type ShareMode = ("sharer" | "viewer") | null;
export type Visitor = string;
export type Recent = AccessLogEntry[];
export type Views3 = number;
export type Visitors2 = number;
export type AssistantMcpUrl = string;
export type BaseUrl = string;
export type BaseUrlConfigured = boolean;
export type Kind1 = "doubao" | "claude" | "claude-code" | "chatgpt";
export type PackageFilename = string | null;
export type Format = "text" | "shell" | "json";
export type Key1 =
  | "mcp_url"
  | "http_header"
  | "stdio_command"
  | "stdio_args"
  | "stdio_env"
  | "server_name"
  | "marketplace_add"
  | "plugin_install"
  | "mcp_add"
  | "mcp_json";
export type Value = string;
export type Snippets = AiClientSnippet[];
export type Clients = AiClientEntry[];
export type LogoUrl = string;
export type McpUrl = string;
export type OauthEnabled = boolean;
export type Description1 = string;
export type Name2 = string;
export type Updated = string | null;
export type Version = string;
export type Skills = AiClientSkill[];
export type Version1 = string;
export type Action = string;
export type ActorEmail = string;
export type ActorId = string;
export type ActorName = string;
export type Direction = string;
export type Id = number;
export type Model2 = string;
export type OccurredAt1 = string;
export type RequestId = string;
export type Risk = string;
export type RuleId = string;
export type RuleName = string;
export type Items = AiContentGuardEvent[];
export type Total = number;
export type Action1 = string;
export type Message = string;
export type Ok = boolean;
export type RuleName1 = string;
export type Sample = "normal" | "jailbreak";
export type Enabled = boolean;
export type Inbound = boolean;
export type InstanceId = string;
export type OnError = "allow" | "block";
export type Outbound = boolean;
export type Region =
  | "ap-beijing"
  | "ap-chengdu"
  | "ap-chongqing"
  | "ap-guangzhou"
  | "ap-hongkong"
  | "ap-jakarta"
  | "ap-nanjing"
  | "ap-shanghai"
  | "ap-singapore"
  | "eu-frankfurt";
export type SecretId = string;
export type SecretKeySet = boolean;
export type ServiceId = string;
export type StreamStep = number;
export type TimeoutSeconds = number;
export type DailyTokenQuota = number | null;
export type DefaultModelId = number | null;
export type McpDisabledTools = string[];
export type McpPeopleInfo = boolean;
export type UpdatedAt = string | null;
export type UpdatedBy = string;
export type Enabled1 = boolean;
export type Inbound1 = boolean;
export type InstanceId1 = string;
export type OnError1 = "allow" | "block";
export type Outbound1 = boolean;
export type Region1 =
  | "ap-beijing"
  | "ap-chengdu"
  | "ap-chongqing"
  | "ap-guangzhou"
  | "ap-hongkong"
  | "ap-jakarta"
  | "ap-nanjing"
  | "ap-shanghai"
  | "ap-singapore"
  | "eu-frankfurt";
export type SecretId1 = string;
export type SecretKey = string | null;
export type ServiceId1 = string;
export type StreamStep1 = number;
export type TimeoutSeconds1 = number;
export type DailyTokenQuota1 = number | null;
export type DefaultModelId1 = number | null;
export type McpDisabledTools1 = string[] | null;
export type McpPeopleInfo1 = boolean | null;
export type ContextWindow = number;
export type Id1 = string;
export type InputModalities = ("text" | "image")[];
export type IsDefault = boolean;
export type Label = string;
export type MaxOutputTokens = number;
export type Currency = string;
export type Input = number | string;
export type Output = number | string;
export type Provider = string;
export type Id2 = string;
export type Label1 = string;
export type Thinking = AiThinkingOption[];
export type ThinkingDefault = string | null;
export type ContextWindow1 = number | null;
export type InputModalities1 = string[];
export type Label2 = string;
export type MaxOutputTokens1 = number | null;
export type Model3 = string;
export type OutputModalities = string[];
export type Provider1 = string;
export type Reasoning = boolean | null;
export type Source = string;
export type Temperature = boolean | null;
export type ToolCall = boolean | null;
export type MaxTokensField = ("max_tokens" | "max_completion_tokens") | null;
export type ParallelToolCalls = boolean;
export type Strict = boolean;
export type ToolChoiceRequired = boolean;
export type ContextWindow2 = number;
export type Enabled2 = boolean;
export type Id3 = number;
export type InputModalities2 = ("text" | "image")[];
export type Label3 = string;
export type LimitsMode = "auto" | "manual";
export type LimitsSource = string;
export type MaxOutputTokens2 = number;
export type Model4 = string;
export type ProviderId = number;
export type SortOrder = number;
export type Temperature1 = number | null;
export type Default = string | null;
export type Id4 = string;
export type Label4 = string;
export type Levels = AiThinkingLevel[];
export type UpdatedAt1 = string | null;
export type Roles = ("admin" | "viewer")[];
export type UserIds1 = string[];
export type ContextWindow3 = number;
export type Enabled3 = boolean;
export type InputModalities3 = ("text" | "image")[];
export type Label5 = string;
export type LimitsMode1 = "auto" | "manual";
export type MaxOutputTokens3 = number;
export type Model5 = string;
export type SortOrder1 = number;
export type Temperature2 = number | null;
export type Message1 = string;
export type Name3 = "basic" | "tools" | "stream";
export type Ok1 = boolean;
export type Checks = AiModelCheck[];
export type LatencyMs = number;
export type Message2 = string;
export type Ok2 = boolean;
export type Host = string;
export type Port = number;
export type TotalAvailable = string | null;
export type TotalGranted = string | null;
export type TotalUsed = string | null;
export type Unit = string;
export type Unlimited = boolean;
export type Balances = AiProviderUsage[];
export type CatalogUpdatedAt = string;
export type Models = AiModelMetadata[];
export type ModelsSource = "provider" | "catalog";
export type Label6 = string;
export type Remaining = string | null;
export type ResetAt = string | null;
export type Total1 = string | null;
export type Unit1 = string;
export type Used = string | null;
export type Quotas = AiProviderQuota[];
export type Warnings = string[];
export type ApiFormat = "openai_chat" | "anthropic";
export type BaseUrl1 = string;
export type Enabled4 = boolean;
export type HasKey = boolean;
export type Id5 = number;
export type Kind2 = "openai" | "newapi";
export type Models1 = AiModelOut[];
export type Name4 = string;
export type PresetId = string | null;
export type SortOrder2 = number;
export type UpdatedAt2 = string | null;
export type UpdatedBy1 = string;
export type AnthropicBaseUrl = string;
export type ApiFormat1 = "openai_chat" | "anthropic";
export type BaseUrl2 = string;
export type Description2 = string;
export type DocsUrl = string;
export type Id6 = string;
export type Kind3 = "openai" | "newapi";
export type Name5 = string;
export type ApiFormat2 = "openai_chat" | "anthropic";
export type ApiKey = string | null;
export type BaseUrl3 = string;
export type Enabled5 = boolean;
export type Kind4 = "openai" | "newapi";
export type Name6 = string;
export type PresetId1 = string | null;
export type SortOrder3 = number;
export type DailyTokenQuota2 = number | null;
export type Enabled6 = boolean;
export type HasUsers = boolean;
export type ModelIds = number[];
export type QueryReplicaReady = boolean;
export type TenantId = string;
export type UpdatedAt3 = string | null;
export type UpdatedBy2 = string;
export type UsedToday = number;
export type DailyTokenQuota3 = number | null;
export type Enabled7 = boolean;
export type ModelIds1 = number[];
export type DailyTokenQuota4 = number | null;
export type From = string;
export type GroupBy = "user" | "day" | "model" | "tenant";
export type CacheReadTokens = number;
export type CacheWriteTokens = number;
export type EstimatedRequests = number;
export type InputTokens = number;
export type Key2 = string;
export type Label7 = string;
export type OutputTokens = number;
export type Requests = number;
export type Rows = AiUsageRow[];
export type TenantDailyTokenQuota = number | null;
export type TenantUsedToday = number;
export type To = string;
export type CreatedAt = string;
export type CreatedBy = string;
export type Enabled8 = boolean;
export type Id7 = string;
export type Kind5 = "feishu" | "wecom" | "dingtalk" | "email";
export type LastSentAt = string | null;
export type LastStatus = ("pending" | "ok" | "failed") | null;
export type Name7 = string;
export type OnlyPlatform = boolean;
export type RecipientCount = number;
export type Recipients = string[];
export type Scope = "space" | "global";
export type SecretConfigured = boolean;
export type SpaceId = string | null;
export type UpdatedAt4 = string;
export type UpdatedBy3 = string;
export type UrlConfigured = boolean;
export type UrlHint = string | null;
export type CanEdit = boolean;
export type EmailAvailable = boolean;
export type EmailUnavailableReason = string | null;
export type Items1 = AlertChannel[];
export type Enabled9 = boolean;
export type Kind6 = "feishu" | "wecom" | "dingtalk" | "email";
export type Name8 = string;
export type OnlyPlatform1 = boolean;
export type Recipients1 = string[];
export type Secret = string | null;
export type Url = string | null;
export type Attempt = number;
export type ChannelId = string;
export type ChannelName = string;
export type CreatedAt1 = string;
export type Error = string | null;
export type Event =
  "failure" | "recovery" | "skipping" | "stale" | "heartbeat" | "heartbeat_ok" | "delivery_failing" | "test";
export type Id8 = string;
export type RunId = string | null;
export type ScheduleId = string | null;
export type SentAt = string | null;
export type Status = "pending" | "ok" | "failed";
export type Title2 = string;
export type Error1 = string | null;
export type Ok3 = boolean;
export type Enabled10 = boolean;
export type SiteId = string;
export type Enabled11 = boolean;
export type SiteId1 = string;
export type Enabled12 = boolean;
export type Head = string;
export type Enabled13 = boolean;
export type ExcludePaths = string[];
export type Enabled14 = boolean;
export type MeasurementId = string;
export type Domain = string;
export type Enabled15 = boolean;
export type ScriptUrl = string;
export type Enabled16 = boolean;
export type ScriptUrl1 = string;
export type WebsiteId = string;
export type UpdatedAt5 = string | null;
export type UpdatedBy4 = string;
export type ExcludePaths1 = string[];
export type Enabled17 = boolean;
export type ExcludePaths2 = string[];
export type Description3 = string;
export type Id9 = string;
export type Name9 = string;
export type ParentId = string | null;
export type Detail = string;
export type Kind7 = "collection" | "upload" | "push";
export type Name10 = string;
export type ResourceId = string | null;
export type Sources = AssetSourceRecord[];
export type Detail1 = string;
export type Kind8 = "collection" | "workflow";
export type Name11 = string;
export type ResourceId1 = string;
export type Updates = AssetUpdateEntry[];
export type CreatedAt2 = string;
export type IsCurrent = boolean;
export type QueryCopyAt = string | null;
export type RowCount = number | null;
export type VersionId = string;
export type Versions = AssetStoredVersion[];
export type CurrentStartedAt = string | null;
export type CurrentTable = string;
export type Done = number;
export type Rows1 = number;
export type Total2 = number;
export type Description4 = string;
export type Enabled18 = boolean;
export type Icon = string;
export type Id10 = string;
export type Kind9 = "openapi" | "mcp" | "difypkg";
export type Label8 = string;
export type LatestVersion = number;
export type MemoryMb = number;
export type BaseUrl4 = string;
export type PackageDigest = string;
export type PackageName = string;
export type SchemaText = string;
export type ServerUrl = string;
export type TimeoutSeconds2 = number;
export type ToolCount = number;
export type Description5 = string;
export type Label9 = string;
export type Name12 = string;
export type Description6 = string;
export type Label10 = string;
export type Name13 = string;
export type Label11 = string;
export type Value1 = string;
export type Options = ToolOption[];
export type Required = boolean;
export type Type = "string" | "number" | "integer" | "boolean" | "select" | "secret" | "json";
export type Params1 = ToolParam[];
export type SafeToRepeat = boolean;
export type Tools = ToolSpec[];
export type UpdatedAt6 = string | null;
export type UpdatedBy5 = string;
export type Description7 = string;
export type Enabled19 = boolean;
export type Icon1 = string;
export type Kind10 = "openapi" | "mcp" | "difypkg";
export type Label12 = string;
export type MemoryMb1 = number;
export type TimeoutSeconds3 = number;
export type Description8 = string;
export type Enabled20 = boolean;
export type Icon2 = string;
export type Id11 = string;
export type Kind11 = "openapi" | "mcp" | "difypkg";
export type Label13 = string;
export type LatestVersion1 = number;
export type ToolCount1 = number;
export type UpdatedAt7 = string | null;
export type UpdatedBy6 = string;
export type FlowVersion = number;
export type NodeId = string;
export type NodeLabel = string;
export type PinnedVersion = number;
export type Stale = boolean;
export type ToolName = string;
export type WorkflowId = string;
export type WorkflowName = string;
export type CreatedAt3 = string | null;
export type CreatedBy1 = string;
export type Note = string;
export type ProviderId1 = string;
export type Tools1 = ToolSpec[];
export type Version2 = number;
export type ClientId = string;
export type CreatedAt4 = string;
export type Enabled21 = boolean;
export type Id12 = string;
export type LastUsedAt = string | null;
export type Name14 = string;
export type Scopes = string;
export type ApprovedBy = string | null;
export type BaseCommit = string;
export type CandidateCommit = string | null;
export type CreatedAt5 = string;
export type CreatedBy2 = string;
export type CreatedByName = string;
export type DeploymentId = string | null;
export type EnvironmentCommit = string | null;
export type Error2 = string;
export type FinishedAt = string | null;
export type Id13 = string;
export type Code = string;
export type Message3 = string;
export type Path = string[];
export type ResourceCode = string;
export type ResourceKind = string;
export type ResourceName = string;
export type Severity = "error" | "warning" | "info";
export type Views4 = string[];
export type Issues = CodeFailureIssue[];
export type Note1 = string;
export type CreatedByName1 = string;
export type Id14 = string;
export type Title3 = string;
export type Type1 = "deployment" | "apply";
export type Ahead = CodeApplyAhead[];
export type AheadTotal = number;
export type Stage = "waiting" | "compiling" | "switching";
export type Request = {
  [k: string]: unknown;
} | null;
export type Code1 = string;
export type CopyOf = string | null;
export type Follow = boolean;
export type Kind12 = string;
export type Name15 = string;
export type Op = "save" | "delete" | "move";
export type Resources = CodeApplyResource[];
export type ResultId = string | null;
export type State =
  | "checked"
  | "queued"
  | "building"
  | "applied"
  | "failed"
  | "stale"
  | "pending_review"
  | "approved"
  | "returned"
  | "withdrawn";
export type Title4 = string;
export type At = string;
export type ChangedTotal = number;
export type Code2 = string;
export type Kind13 = string;
export type Name16 = string;
export type Status1 = "added" | "modified" | "deleted";
export type Changes = CodeChangedResource[];
export type CreatedBy3 = string;
export type CreatedByName2 = string;
export type Id15 = string;
export type ChangedTotal1 = number;
export type Changes1 = CodeChangedResource[];
export type CreatedBy4 = string;
export type CreatedByName3 = string;
export type ApprovedBy1 = string | null;
export type Commit = string;
export type CreatedAt6 = string;
export type CreatedBy5 = string;
export type Error3 = string;
export type ErrorHidden = boolean;
export type FinishedAt1 = string | null;
export type Id16 = string;
export type Issues1 = CodeFailureIssue[];
export type Kind14 = "deploy" | "refresh";
export type Phase = string;
export type StartedAt = string | null;
export type Status2 = "pending" | "queued" | "running" | "succeeded" | "failed" | "cancelled";
export type Id17 = string;
export type Live = boolean;
export type MergeCommit = string;
export type MergedAt = string;
export type MergedBy = string;
export type MergedByName = string;
export type Title5 = string;
export type Title6 = string;
export type Type2 = "apply" | "publish";
export type Issues2 = CodeFailureIssue[];
export type Kind15 = "row_policy" | "needs_admin" | "breaks_reports" | "recreated" | "invalid" | "rename_unfollowed";
export type Message4 = string;
export type Paths = string[];
export type Fields2 = string[];
export type Id18 = string;
export type Kind16 = "group" | "override";
export type Name17 = string;
export type Reason = "model_deleted" | "view_deleted" | "fields_deleted" | "renamed";
export type ToView = string | null;
export type View2 = string;
export type AccessRefs = CodeAccessRef[];
export type BaseCommit1 = string;
export type Blockers = CodeApplyBlocker[];
export type Fields3 = string[];
export type Id19 = string;
export type Kind17 = string;
export type Name18 = string;
export type Problems = string[];
export type SameSpace = boolean;
export type SpaceId1 = string;
export type SpaceName = string;
export type Broken = CodeImpactReport[];
export type CheckId = string;
export type Id20 = string;
export type Kind18 = "group" | "override";
export type Name19 = string;
export type View3 = string;
export type Access = CodeDependentAccess[];
export type Code3 = string;
export type Id21 = string;
export type Name20 = string;
export type Status3 = string;
export type Metrics = CodeDependentMetric[];
export type ReportSpaces = number;
export type Reports = number;
export type RowPolicyEnvironments = string[];
export type Actors = number;
export type Days1 = number;
export type LastAt = string | null;
export type Total3 = number;
export type Auto = boolean;
export type Changes2 = string[];
export type Code4 = string;
export type Included = boolean;
export type Kind19 = string;
export type Name21 = string;
export type Removed = string[];
export type Follow1 = CodeFollow[];
export type HiddenBroken = number;
export type HiddenRecreated = number;
export type Recreated = CodeImpactReport[];
export type Explore = string;
export type New = string;
export type Old = string;
export type Type3 = "field" | "view";
export type Renames = CodeRename[];
export type Blocked = string[];
export type Code5 = string;
export type Included1 = boolean;
export type Name22 = string;
export type RetireDatasets = CodeRetireDataset[];
export type Using = number;
export type Warnings1 = string[];
export type Code6 = string;
export type Definition = {
  [k: string]: unknown;
} | null;
export type Directory = string | null;
export type Kind20 =
  | ("chart" | "dashboard" | "dataapp" | "graphic" | "perspective")
  | ("model" | "dataset" | "workflow" | "table" | "script" | "doc" | "metrics");
export type Name23 = string | null;
export type Op1 = "save" | "delete" | "move";
export type Parent = string | null;
export type Recreated1 = string[];
export type Followers = CodeApplyItem[];
export type Items2 = CodeApplyItem[];
export type WithDatasets = string[];
export type WithReports = CodeApplyItem[];
export type CheckId1 = string | null;
export type ConfirmRecreated = boolean;
export type DiscardDraft = boolean;
export type Followers1 = CodeApplyItem[];
export type IdempotencyKey = string;
export type Items3 = CodeApplyItem[];
export type Note2 = string;
export type WithDatasets1 = string[];
export type WithReports1 = CodeApplyItem[];
export type Description9 = string;
export type Title7 = string;
export type Path1 = string;
export type Status4 = "added" | "modified" | "deleted";
export type Uncommitted = boolean;
export type Changes3 = CodeFileChange[];
export type Conflicts = string[];
export type Contributors = string[];
export type CreatedAt7 = string;
export type CreatedBy6 = string;
export type Description10 = string;
export type ExternalUrl = string | null;
export type Head1 = string;
export type Id22 = string;
export type MergeCommit1 = string | null;
export type Approvals = number;
export type CanMerge = boolean;
export type ConflictsWithMain = string[];
export type OwnersMissing = string[];
export type Reasons = string[];
export type RequiredApprovals = number;
export type Origin = "manual" | "draft";
export type PendingFiles = number;
export type Comment = string;
export type Commit1 = string;
export type CreatedAt8 = string;
export type Current = boolean;
export type ReviewerId = string;
export type State1 = "approved" | "changes_requested";
export type Reviews = CodeReview[];
export type Status5 = "open" | "review" | "merged" | "closed";
export type Title8 = string;
export type UpdatedAt8 = string;
export type Updating = boolean;
export type Conflicts1 = string[];
export type CreatedAt9 = string;
export type CreatedBy7 = string;
export type ExternalUrl1 = string | null;
export type Head2 = string;
export type Id23 = string;
export type Origin1 = "manual" | "draft";
export type PendingFiles1 = number;
export type Status6 = "open" | "review" | "merged" | "closed";
export type Title9 = string;
export type UpdatedAt9 = string;
export type Updating1 = boolean;
export type Description11 = string | null;
export type Title10 = string | null;
export type Message5 = string;
export type Path2 = string;
export type Severity1 = "error" | "warning";
export type Issues3 = CodeIssue[];
export type Days2 = number;
export type Closed = number;
export type Author = string;
export type Changes4 = CodeFileChange[];
export type Message6 = string;
export type Parents = string[];
export type Sha = string;
export type Time = string;
export type Author1 = string;
export type Message7 = string;
export type Parents1 = string[];
export type Sha1 = string;
export type Time1 = string;
export type Message8 = string;
export type Code7 = string;
export type Key3 = string;
export type Kind21 = string;
export type Label14 = string;
export type Latest = string | null;
export type Mine = string | null;
export type Name24 = string;
export type Path3 = string;
export type Type4 = "value" | "file_deleted" | "text";
export type BaseCommit2 = string;
export type Blockers1 = CodeApplyBlocker[];
export type CheckId2 = string;
export type CopiedTables = string[];
export type Code8 = string;
export type Directory1 = string;
export type Kind22 = string;
export type To1 = string;
export type Copies = CodeCopyItem[];
export type SharedDatasets = string[];
export type CheckId3 = string | null;
export type Code9 = string;
export type IdempotencyKey1 = string | null;
export type Kind23 = "model" | "dataset";
export type Note3 = string;
export type To2 = string | null;
export type WithDatasets2 = boolean;
export type WithReports2 = boolean;
export type ApplyId = string;
export type Code10 = string;
export type CreatedAt10 = string;
export type CreatedBy8 = string;
export type Kind24 = string;
export type SourceCode = string;
export type SourceCommit = string;
export type ApprovedBy2 = string | null;
export type Commit2 = string;
export type CreatedAt11 = string;
export type CreatedBy9 = string;
export type Error4 = string;
export type ErrorHidden1 = boolean;
export type FinishedAt2 = string | null;
export type Id24 = string;
export type Issues4 = CodeFailureIssue[];
export type Kind25 = "deploy" | "refresh";
export type At1 = string;
export type Message9 = string;
export type Log = CodeDeploymentLog[];
export type Phase1 = string;
export type StartedAt1 = string | null;
export type Status7 = "pending" | "queued" | "running" | "succeeded" | "failed" | "cancelled";
export type Wall = number | null;
export type Work = number;
export type Commit3 = string | null;
export type Kind26 = "deploy" | "refresh";
export type Modified = string | null;
export type Original = string | null;
export type Path4 = string;
export type Status8 = ("added" | "modified" | "deleted") | null;
export type Changed = number;
export type Head3 = string;
export type Id25 = string;
export type Items4 = CodeChangedResource[];
export type At2 = string;
export type By = string;
export type ByName = string;
export type Comment1 = string;
export type Status9 = "open" | "review";
export type UpdatedAt10 = string;
export type Resources1 = CodeApplyResource[];
export type Approvers = string[];
export type AutoDeploy = boolean;
export type DeployedCommit = string | null;
export type Id26 = string;
export type Inherit = boolean;
export type Name25 = string;
export type RefreshCron = string | null;
export type Revision = number;
export type Member = string | null;
export type PolicyId = string | null;
export type PublicCubes = string[];
export type Member1 = string;
export type PolicyId1 = string;
export type Rules = RowPolicyRule[];
export type Unrestricted = boolean;
export type ViewAccess = boolean;
export type RowPolicyIneffective = string[] | null;
export type RowPolicyProduction = string[] | null;
export type SeparateAuthor = boolean;
export type Approvers1 = string[] | null;
export type AutoDeploy1 = boolean;
export type ExpectedRevision = number;
export type RefreshCron1 = string | null;
export type SeparateAuthor1 = boolean | null;
export type Blob = string;
export type Content = string;
export type Path5 = string;
export type Uncommitted1 = boolean;
export type Content1 = string;
export type ExpectedBlob = string | null;
export type Path6 = string;
export type Code11 = string;
export type Kind27 =
  "dataset" | "model" | "chart" | "dashboard" | "dataapp" | "graphic" | "perspective" | "table" | "workflow" | "script";
export type Name26 = string;
export type Affected = CodeResourceRef[];
export type Changed1 = CodeResourceRef[];
export type Version3 = number;
export type Source1 = ("kms" | "fernet") | null;
export type CreatedAt12 = string;
export type Version4 = number;
export type Versions1 = CodeKeyVersion[];
export type Affected1 = CodeResourceRef[];
export type Approval = "none" | "self" | "needed";
export type Kind28 = "empty" | "conflict" | "error" | "needs_admin" | "row_policy";
export type Message10 = string;
export type Paths1 = string[];
export type Blockers2 = CodePublishBlocker[];
export type Changes5 = CodeChangedResource[];
export type Warnings2 = CodeIssue[];
export type LastSeenAt = string;
export type UserId = string;
export type UserName = string;
export type Others = CodePresenceUser[];
export type Code12 = string;
export type Kind29 = string;
export type CreatedAt13 = string;
export type Dataset = string;
export type Error5 = string;
export type FinishedAt3 = string | null;
export type JobId = string;
export type Status10 = "queued" | "running" | "success" | "failed" | "cancelled";
export type Usable = boolean;
export type ArtifactId = string;
export type Description12 = string;
export type AggType = string | null;
export type Decimals = number | null;
export type Description13 = string;
export type DrillMembers = string[] | null;
export type FilterValues = FilterValue[] | null;
export type Label15 = string | null;
export type Value2 = string;
export type Format1 = string | null;
export type Label16 = string;
export type Description14 = string | null;
export type Label17 = string | null;
export type Name27 = string | null;
export type Title11 = string | null;
export type Code13 = string;
export type Featured = boolean;
export type Id27 = string;
export type Name28 = string;
export type Status11 = "draft" | "certified" | "review" | "deprecated";
export type Name29 = string;
export type Sql = string;
export type Synonyms = string[] | null;
export type Type5 = string;
export type Unit2 = string | null;
export type Dimensions = PublishedSemanticMember[];
export type Measures = PublishedSemanticMember[];
export type Name30 = string;
export type Synonyms1 = string[] | null;
export type Title12 = string;
export type Members1 = PublishedSemanticView[];
export type Model6 = string;
export type SnapshotSetId = string;
export type Timezone = string;
export type Views5 = string[];
export type ArtifactId1 = string;
/**
 * Next page: the previous result's next_cursor
 */
export type Cursor = string | null;
/**
 * Table columns to add, keyed <table>.<column>
 */
export type JoinColumns = string[];
/**
 * Re-aggregate by <table>.<column> or result dimensions; only sum/count/min/max measures
 */
export type JoinGroupBy = string[];
export type JoinHow = "left" | "inner";
export type Column = string;
export type Member2 = string;
/**
 * member: result dimension key (view.date.month if granular); column: table column
 */
export type JoinOn = QueryJoinKey[];
/**
 * Table id
 */
export type Table = string;
export type Column1 = string;
export type JoinOperator = "equals" | "notEquals" | "contains" | "gt" | "gte" | "lt" | "lte" | "set" | "notSet";
export type JoinValues = string[];
/**
 * Table columns only
 */
export type JoinWhereList = QueryJoinWhere[];
export type ModelId = string;
/**
 * Dimension (short name)
 */
export type Base1 = string;
export type Label18 = string;
export type Values = string[];
export type Groups = OverlayGroup[];
/**
 * fixed_width needs width; custom_range ranges; custom_group groups
 */
export type Kind30 = "fixed_width" | "custom_range" | "custom_group";
export type Label19 = string;
export type Name31 = string;
export type OtherLabel = string;
export type Lower = string | null;
export type Upper = string | null;
export type Ranges = OverlayRange[];
export type Width = string | null;
export type Bins = OverlayBin[];
export type Descending = boolean;
export type OverlayGranularity = ("day" | "week" | "month" | "quarter" | "year") | null;
/**
 * percent_of_previous / percent_change_from_previous need time_dimension + granularity
 */
export type Kind31 =
  "percent_of_total" | "rank" | "running_total" | "percent_of_previous" | "percent_change_from_previous";
export type Label20 = string;
/**
 * Measure (short name)
 */
export type Measure = string;
export type Name32 = string;
/**
 * Per these dimensions
 */
export type Partition = string[];
export type TimeDimension = string | null;
export type Calculations = OverlayCalculation[];
export type OverlayAggregation = "sum" | "count" | "count_distinct" | "avg" | "min" | "max" | "median" | "percentile";
/**
 * Dimension (short name)
 */
export type Base2 = string | null;
export type Member3 = string;
export type Operator = "equals" | "notEquals" | "gt" | "gte" | "lt" | "lte" | "set" | "notSet" | "contains";
export type Values1 = string[];
export type OverlayFilters = OverlayFilter[];
export type Label21 = string;
export type Name33 = string;
/**
 * Required for aggregation=percentile
 */
export type Percentile = number | null;
/**
 * Existing measure (short name) to re-aggregate with filters; instead of base
 */
export type Source2 = string | null;
export type Measures1 = OverlayMeasure[];
export type PostLabel = string;
export type PostColumnName = string;
export type PostExpression = string;
export type PostWholeColumn = boolean;
export type PostCalculations = PostCalculation[];
export type PostOrder = unknown[][];
/**
 * DuckDB boolean expression
 */
export type PostWhere = string | null;
export type Compareshape = ("columns" | "cube") | null;
export type Dimensions1 = string[];
/**
 * Group instead of member / operator; nestable
 */
export type And = CubeFilter[] | null;
export type Member4 = string | null;
export type Operator1 =
  | (
      | "equals"
      | "notEquals"
      | "contains"
      | "notContains"
      | "startsWith"
      | "notStartsWith"
      | "endsWith"
      | "notEndsWith"
      | "in"
      | "notIn"
      | "gt"
      | "gte"
      | "lt"
      | "lte"
      | "set"
      | "notSet"
      | "inDateRange"
      | "notInDateRange"
      | "onTheDate"
      | "beforeDate"
      | "beforeOrOnDate"
      | "afterDate"
      | "afterOrOnDate"
      | "measureFilter"
    )
  | null;
export type Or = CubeFilter[] | null;
/**
 * Omit for set / notSet / measureFilter; numbers may be strings
 */
export type Values2 = string[] | null;
export type Filters = CubeFilter[];
export type Limit = number;
export type Measures2 = string[];
export type Offset = number | null;
/**
 * [[member, asc|desc]] or {member: "desc"}
 */
export type Order = unknown[][];
export type Responseformat = ("default" | "compact" | "columnar") | null;
export type Segments = string[];
export type Comparedaterange = string[][] | null;
/**
 * [start, end] inclusive, or one date
 */
export type Daterange = string | string[] | null;
export type Dimension = string;
export type Granularity = string | null;
export type Timedimensions = CubeTimeDimension[];
export type Timezone1 = string | null;
export type Total4 = boolean | null;
export type Ungrouped = boolean | null;
export type ReleaseId = string | null;
export type SnapshotSetId1 = string | null;
export type View4 = string;
export type ViewAs = string | null;
export type Code14 = string;
export type ErrorType =
  | "model"
  | "dimension"
  | "metric"
  | "custom_metric"
  | "filter"
  | "sorting"
  | "chart"
  | "binding"
  | "definition"
  | "duplicate_field";
export type Explore1 = string | null;
export type Field = string | null;
export type File = string;
export type Kind32 =
  "dataset" | "model" | "chart" | "dashboard" | "dataapp" | "graphic" | "perspective" | "table" | "workflow" | "script";
export type Location = string;
export type Message11 = string;
export type Name34 = string;
export type Pointer = string;
export type ProblemId = string;
export type Severity2 = "error" | "warning";
export type Suggestion = string | null;
export type SuggestionLabel = string;
export type Table1 = string | null;
export type Id28 = string;
export type Kind33 = "group" | "override" | "row_policy";
export type MissingFields = string[];
export type Model7 = string;
export type ModelName = string;
export type Name35 = string;
export type Status12 = "model_retired" | "model_missing" | "view_missing" | "fields_missing";
export type View5 = string;
export type ViewTitle = string;
export type Access1 = CodeAccessProblem[];
export type CheckedAt = string;
export type CheckedCommit = string | null;
export type Environment = string;
export type Problems1 = CodeProblem[];
export type AllowSelfApproval = boolean;
export type AlwaysConfirmReports = boolean;
export type RequireCodeOwnerReview = boolean;
export type RequiredApprovals1 = number;
export type Live1 = boolean;
export type MergeCommit2 = string | null;
export type Merged = boolean;
export type Comment2 = string;
export type Id29 = string;
export type MergedAt1 = string;
export type MergedBy1 = string;
export type MergedByName1 = string;
export type Title13 = string;
export type AskAdmin = boolean;
export type Note4 = string;
export type Changed2 = number;
export type CreatedBy10 = string;
export type CreatedByName4 = string;
export type Id30 = string;
export type MyReview = "none" | "approved" | "changes_requested";
export type StaleWork = number;
export type Title14 = string;
export type UpdatedAt11 = string;
export type Blockers3 = CodePublishBlocker[];
export type DeploymentId1 = string | null;
export type MergeCommit3 = string | null;
export type NeedsAdmin = boolean;
export type State2 = "published" | "awaiting_approval" | "blocked";
export type Bytes = number;
export type Files = number;
export type MaxBytes = number;
export type MaxFiles = number;
export type MaxOpenChanges = number;
export type OpenChanges = number;
export type Downstream = CodeResourceRef[];
export type UsedBy = CodeResourceRef[];
export type Uses = CodeResourceRef[];
export type ApiUrl = string;
export type BrokenIssues = CodeIssue[];
export type BrokenSha = string | null;
export type Credential = string;
export type Enabled22 = boolean;
export type Error6 = string;
export type FetchedSha = string | null;
export type HookToken = string;
export type Mode = "mirror" | "upstream";
export type NextAttemptAt = string | null;
export type Pending = boolean;
export type Provider2 = "gitlab" | "github" | "gitee";
export type SyncedAt = string | null;
export type Url1 = string;
export type Username = string;
export type ApiUrl1 = string;
export type Credential1 = string;
export type Enabled23 = boolean;
export type Mode1 = "mirror" | "upstream";
export type Provider3 = "gitlab" | "github" | "gitee";
export type Url2 = string;
export type Username1 = string;
export type ApplyBlockedReason = string | null;
export type ApplyReady = boolean;
export type DefaultBranch = string;
export type Head4 = string;
export type Id31 = string;
export type Level = "none" | "view" | "edit" | "review" | "admin";
export type ModelApplyReady = boolean;
export type Protected = boolean;
export type ReviewRequired = boolean;
export type SpaceId2 = string;
export type Code15 = string;
export type Directory2 = string;
export type Errors = number;
export type Kind34 =
  "dataset" | "model" | "chart" | "dashboard" | "dataapp" | "graphic" | "perspective" | "table" | "workflow" | "script";
export type Name36 = string;
export type Warnings3 = number;
export type Code16 = string;
export type Definition1 = {
  [k: string]: unknown;
} | null;
export type Directory3 = string;
export type Issues5 = CodeIssue[];
export type Kind35 =
  "dataset" | "model" | "chart" | "dashboard" | "dataapp" | "graphic" | "perspective" | "table" | "workflow" | "script";
export type Name37 = string;
export type Parent1 = string;
export type To3 = string;
export type Directory4 = string | null;
export type Name38 = string | null;
export type Restored = CodeChangedResource[];
export type Skipped = CodeChangedResource[];
export type Comment3 = string;
export type DiscardDraft1 = boolean;
export type Skipped1 = CodeApplyResource[];
export type Comment4 = string;
export type State3 = "approved" | "changes_requested";
export type Model8 = string;
export type Member5 = string | null;
export type Message12 = string | null;
export type PolicyName = string | null;
export type Status13 = "ok" | "unreachable" | "unrestricted" | "unset" | "error" | "nothing_to_check";
export type UnreachableTables = string[];
export type View6 = string;
export type Views6 = CodeRowCoverageView[];
export type Code17 = string;
export type Name39 = string;
export type UserId1 = string;
export type Deploy = boolean;
export type ExpectedRevision1 = number;
export type Approvers2 = string[];
export type AutoDeploy2 = boolean;
export type DeploySkipped = ("never_deployed" | "protected") | null;
export type DeployedCommit1 = string | null;
export type DeploymentId2 = string | null;
export type Id32 = string;
export type Inherit1 = boolean;
export type Name40 = string;
export type RefreshCron2 = string | null;
export type Revision1 = number;
export type RowPolicyIneffective1 = string[] | null;
export type RowPolicyProduction1 = string[] | null;
export type SeparateAuthor2 = boolean;
export type Line = number;
export type Path7 = string;
export type Text = string;
export type Matches = CodeSearchMatch[];
export type Truncated = boolean;
export type AlsoEdited = boolean;
export type ChangedAt = string;
export type ChangedBy = string;
export type ChangedByName = string;
export type Code18 = string;
export type Kind36 = string;
export type Name41 = string;
export type Status14 = "added" | "modified" | "deleted";
export type Main = string;
export type Stale1 = CodeStaleResource[];
export type Code19 = string;
export type Kind37 =
  "dataset" | "model" | "chart" | "dashboard" | "dataapp" | "graphic" | "perspective" | "table" | "workflow" | "script";
export type Revision2 = number;
export type UpdatedAt12 = string;
export type ExpectedRevision2 = number | null;
export type Main1 = string | null;
export type BroughtIn = CodeChangedResource[];
export type Conflicts2 = CodeConflictItem[];
export type Main2 = string;
export type State4 = "up_to_date" | "merged" | "conflicts";
export type Commit4 = string;
export type Blob1 = string | null;
export type Path8 = string;
export type Status15 = ("added" | "modified" | "deleted") | null;
export type Uncommitted2 = boolean;
export type Files2 = CodeTreeEntry[];
export type ActorId1 = string;
export type CancelRequested = boolean;
export type CollectionId = string;
export type CreatedAt14 = string;
export type DefinitionRevision = number | null;
export type Error7 = string | null;
export type Error8 = string;
export type FinishedAt4 = string | null;
export type FromVersion = number | null;
export type ModelId1 = string;
export type Reason1 = string;
export type Status16 = "advanced" | "unchanged" | "blocked";
export type ToVersion = number | null;
export type Models2 = ModelFollow[];
export type SnapshotNumber = number | null;
export type Stage1 = "replicas" | "models" | "done" | "failed";
export type StartedAt2 = string;
export type Waiting = string;
export type JobId1 = string;
export type Kind38 = "publish" | "refresh";
export type SnapshotNumber1 = number | null;
export type StartedAt3 = string | null;
export type Status17 = "queued" | "running" | "success" | "failed" | "cancelled";
export type Trigger = "publish" | "manual" | "schedule";
export type Column2 = string;
export type Distinct = number | null;
export type Truncated1 = boolean;
export type Values3 = string[];
export type CollectionId1 = string;
export type Error9 = string | null;
export type JobId2 = string;
export type Kind39 = "preview" | "publish" | "materialize" | "refresh";
export type Result = CollectionPreviewResult | CollectionPublishResult | CollectionMaterializeResult | null;
export type AvailableRows = number;
export type Capped = boolean;
export type Column3 = string;
export type Description15 = string;
export type Label22 = string;
export type Nullable = boolean;
export type Precision = number | null;
export type Scale = number | null;
export type Type6 = "string" | "integer" | "decimal" | "boolean" | "date" | "timestamp";
export type Columns = DatasetColumn[];
export type Complete = boolean;
export type HasMore = boolean;
export type MatchedRows = number | null;
export type Page = number;
export type PageSize = number;
export type Rows2 = {
  [k: string]: unknown;
}[];
export type TotalRows = number | null;
export type PublishedRevision = number;
export type Availability = "available" | "unavailable";
export type Columns1 = DatasetColumn[];
export type Description16 = string;
export type Grain = string[];
export type Id33 = string;
export type Name42 = string;
export type Columns3 = string[];
export type Id34 = string;
export type Kind40 = "select_columns";
export type Column4 = string;
export type Id35 = string;
export type Kind41 = "rename_column";
export type Label23 = string;
export type To4 = string;
export type Column5 = string;
export type Id36 = string;
export type Kind42 = "cast_column";
export type Precision1 = number | null;
export type Scale1 = number | null;
export type Type7 = "string" | "integer" | "decimal" | "boolean" | "date" | "timestamp";
export type Column6 = string;
export type EmptyToNull = boolean;
export type Id37 = string;
export type Kind43 = "clean_column";
export type Replacements = unknown[][];
export type Trim = boolean;
export type Column7 = string;
export type Expression = string;
export type Id38 = string;
export type Kind44 = "computed_column";
export type Precision2 = number | null;
export type Scale2 = number | null;
export type Type8 = "string" | "integer" | "decimal" | "boolean" | "date" | "timestamp";
export type Column8 = string;
export type Fields4 = string[];
export type Id39 = string;
export type Kind45 = "composite_key";
export type NullEncoding = string;
export type Separator = string;
export type PrepSteps = (SelectColumns | RenameColumn | CastColumn | CleanColumn | ComputedColumn | CompositeKey)[];
export type Readiness = "ready" | "never_refreshed" | "stale";
export type Source3 = TableAssetSource | UploadSource | DateTableSource | SqlSource | PythonSource;
export type Kind46 = "table_asset";
export type TableAssetId = string;
export type Kind47 = "upload";
export type Sheet = string;
export type UploadId = string;
export type End = string;
export type Grain1 = "day" | "month" | "quarter" | "year";
export type Kind48 = "date_table";
export type Start = string;
export type Alias = string;
export type ConnectionId = string;
export type MaxRows = number;
export type Sql1 = string;
export type Externals = ExternalSource[];
export type Alias1 = string;
export type TableAssetId1 = string;
export type TableId = string;
export type Inputs = SqlInput[];
export type Kind49 = "sql";
export type ConnectionId1 = string;
export type SchemaName = string;
export type Sql2 = string;
export type Code20 = string;
export type Inputs1 = SqlInput[];
export type Kind50 = "python";
export type MemoryMb2 = number;
export type TimeoutSeconds4 = number;
export type StorageMode = "query_ref" | "materialized";
export type Name43 = string;
export type Sql3 = string;
export type Tests = TableTest[];
export type UnavailableReason = string;
export type Tables = DatasetTableEntry[];
export type DefinitionRevision1 = number | null;
export type Readiness1 = "ready" | "never_refreshed" | "stale";
export type TableAssetId2 = string;
export type TableId1 = string;
export type VersionId1 = string | null;
export type Status18 = "queued" | "running" | "success" | "failed" | "cancelled";
export type TableId2 = string;
export type CreatedAt15 = string;
export type Description17 = string;
export type FolderId = string | null;
export type Id40 = string;
export type Name44 = string;
export type SpaceId3 = string | null;
export type Tables1 = DatasetTableEntry[];
export type Tags = string[];
export type Revision3 = number;
export type RetryOf = string | null;
export type Tables2 = string[] | null;
export type ActorId2 = string;
export type Error10 = string;
export type FinishedAt5 = string;
export type JobId3 = string;
export type Kind51 = string;
export type RowCount1 = number | null;
export type Sql4 = string;
export type StartedAt4 = string;
export type Status19 = string;
export type TableId3 = string;
export type Cron = string | null;
export type NextFireAt = string | null;
export type ScheduleId1 = string | null;
export type SetBy = string;
export type Tables3 = string[];
export type Timezone2 = string | null;
export type UpdatedAt13 = string | null;
export type Cron1 = string | null;
export type Tables4 = string[];
export type Timezone3 = string | null;
export type CollectionId2 = string;
export type CreatedAt16 = string;
export type CreatedBy11 = string;
export type Current1 = boolean;
export type DefinitionRevision2 = number;
export type Error11 = string | null;
export type FinishedAt6 = string | null;
export type Id41 = string;
export type JobId4 = string | null;
export type Number = number;
export type RetryOf1 = string | null;
export type Status20 = "building" | "ready" | "failed" | "cancelled" | "staged" | "preview";
export type AssetId = string;
export type FromNumber = number | null;
export type Note5 = string;
export type Origin2 = "built" | "reused" | "cascade" | "imported";
export type Rows3 = number;
export type VersionId2 = string;
export type Trigger1 = "publish" | "manual" | "schedule";
export type CollectionId3 = string;
export type Available = boolean;
export type CollectionId4 = string;
export type CollectionName = string;
export type Columns4 = DatasetColumn[];
export type Columns5 = DatasetColumn[];
export type Description18 = string;
export type Enabled24 = boolean;
export type FolderId1 = string | null;
export type Id42 = string;
export type Knowledge = string;
export type Name45 = string;
export type Origin3 = "shared" | "dataset_internal";
export type OwnerDatasetId = string | null;
export type OwnerId = string | null;
export type PrimaryKey = string[];
export type KeepAllDays = number;
export type KeepDailyDays = number;
export type KeepMonthlyMonths = number;
export type SpaceId4 = string | null;
export type Table2 = string;
export type Tags1 = string[];
export type Uploads3 = boolean;
export type DefinitionRevision3 = number;
export type Direct = boolean;
export type Grain2 = string[];
export type Name46 = string;
export type Reason2 = string;
export type StorageMode1 = "query_ref" | "materialized";
export type TableAssetId3 = string | null;
export type TableId4 = string;
export type Unstored = boolean;
export type Version5 = string | null;
export type Column9 = string;
export type HitRate = number;
export type Sampled = number;
export type UserMatch = string;
export type Columns6 = string[];
export type User = ColumnMatch[];
export type Params2 = unknown[];
export type Sql5 = string;
export type Sql6 = string;
export type Error12 = string;
export type Sql7 = string;
export type Databases = string[];
export type ElapsedMs = number;
export type Message13 = string;
export type Ok4 = boolean;
export type ServerVersion = string;
export type Key4 = "driver" | "connect" | "databases" | "tables" | "direct_driver";
export type Link = string;
export type Mandatory = boolean;
export type Message14 = string;
export type Status21 = "ok" | "failed" | "warning" | "skipped";
export type Steps = CheckStep[];
export type Available1 = boolean;
export type Category = string;
export type CategoryLabel = string;
export type ConnectionModes = string[];
export type DatabaseLabel = string;
export type DatabaseParam = string;
export type DefaultParams = string;
export type DefaultPort = number | null;
export type DirectQueryFeature = string;
export type Driver = string;
export type DsnExample = string;
export type HasSchema = boolean;
export type Kind52 =
  | "postgresql"
  | "mysql"
  | "oracle"
  | "sqlserver"
  | "kingbase"
  | "tidb"
  | "clickhouse"
  | "doris"
  | "starrocks"
  | "duckdb"
  | "hive"
  | "spark"
  | "impala";
export type Label24 = string;
export type SchemaHint = string;
export type SupportsDirectQuery = boolean;
export type SupportsSsh = boolean;
export type SupportsTls = boolean;
export type UnavailableReason1 = string;
export type AllTables = boolean | null;
export type Name47 = string;
export type SchemaName1 = string;
export type Excluded = ConnectionTableRef[];
export type Preview = boolean;
export type Name48 = string;
export type Preview1 = boolean;
export type SchemaName2 = string;
export type Tables6 = ConnectionTableScope[];
export type Code21 = string;
export type DefaultSchema = string;
export type Description19 = string;
export type DirectQuery = boolean;
export type Dsn = string;
export type Enabled25 = boolean;
export type Id43 = string;
export type Kind53 =
  | "postgresql"
  | "mysql"
  | "oracle"
  | "sqlserver"
  | "kingbase"
  | "tidb"
  | "clickhouse"
  | "doris"
  | "starrocks"
  | "duckdb"
  | "hive"
  | "spark"
  | "impala";
export type Name49 = string;
export type QueryTimeout = number;
export type ReadOnly = boolean;
export type SpaceId5 = string | null;
export type Auth = "password" | "key";
export type Enabled26 = boolean;
export type Host1 = string;
export type KeyPassphrase = string;
export type Port1 = number;
export type Secret1 = string;
export type Username2 = string;
export type Ca = string;
export type Cert = string;
export type KeySecret = string;
export type LastCheckError = string | null;
export type LastCheckOk = boolean | null;
export type LastCheckedAt = string | null;
export type AllowedHosts = string[];
export type Code22 = string;
export type Description20 = string;
export type Kind54 = string;
export type Name50 = string;
export type Reason3 = string;
export type Secret2 = string;
export type SpaceId6 = string | null;
export type Reason4 = string;
export type Code23 = string;
export type Id44 = string;
export type Secret3 = string;
export type Version6 = number;
export type ActorId3 = string;
export type AllowedHosts1 = string[];
export type Code24 = string;
export type Description21 = string;
export type Id45 = string;
export type Kind55 = string;
export type Name51 = string;
export type SpaceId7 = string | null;
export type Spaces = string[];
export type UpdatedAt14 = string;
export type AllowedHosts2 = string[];
export type Description22 = string;
export type Kind56 = string;
export type Name52 = string | null;
export type Reason5 = string;
export type Secret4 = string;
export type ActorId4 = string;
export type CreatedAt17 = string;
export type Fingerprint = string;
export type Reason6 = string;
export type SupersededAt = string | null;
export type ValueAvailable = boolean;
export type Version7 = number;
export type Drained = boolean;
export type Error13 = string;
export type Fallback = boolean;
export type Generation = number;
export type Id46 = string;
export type RunningGeneration = number | null;
export type Service = string;
export type StartedAt5 = string | null;
export type State5 = "joining" | "online" | "drained" | "offline";
export type TargetVersion = string;
export type Url3 = string;
export type Version8 = string | null;
export type VersionMismatch = boolean;
export type Address = string;
export type AgentVersion = string;
export type CubeJsMismatch = boolean;
export type DeploymentMode = "pipeline" | "agent" | "host";
export type DeploymentOnline = boolean;
export type Hostname = string;
export type Id47 = string;
export type Drained1 = boolean;
export type Error14 = string;
export type Fallback1 = boolean;
export type Generation1 = number;
export type Id48 = string;
export type RunningGeneration1 = number | null;
export type Service1 = string;
export type StartedAt6 = string | null;
export type State6 = "joining" | "online" | "drained" | "offline";
export type TargetVersion1 = string;
export type Url4 = string;
export type Version9 = string | null;
export type VersionMismatch1 = boolean;
export type Instances = InstanceOut1[];
export type LastSeenAt1 = string | null;
export type Local = boolean;
export type Online = boolean;
export type Role = "primary" | "extension";
export type Id49 = string;
export type Automatic = boolean;
export type CreatedAt18 = string;
export type CreatedBy12 = string;
export type Error15 = string;
export type Id50 = string;
export type Instances1 = string[];
export type Kind57 = "restart" | "upgrade";
export type At3 = string;
export type Level1 = "info" | "warn" | "error";
export type Message15 = string;
export type Log1 = JobLogEntry[];
export type Position = number;
export type Status22 = "running" | "done" | "failed";
export type Step = string;
export type StepStartedAt = string | null;
export type TargetVersion2 = string | null;
export type UpdatedAt15 = string;
export type Name53 = string;
export type Address1 = string;
export type AgentVersion1 = string;
export type CubeJsMismatch1 = boolean;
export type DeploymentMode1 = "pipeline" | "agent" | "host";
export type DeploymentOnline1 = boolean;
export type Hostname1 = string;
export type Id51 = string;
export type Instances2 = InstanceOut1[];
export type LastSeenAt2 = string | null;
export type Local1 = boolean;
export type Online1 = boolean;
export type Role1 = "primary" | "extension";
export type Nodes = NodeOut1[];
export type PublicApiUrl = string;
export type TargetVersion3 = string;
export type VersionMismatch2 = boolean;
export type CompileOnly = boolean;
export type Instance = string | null;
/**
 * Next page: the previous result's next_cursor
 */
export type Cursor1 = string | null;
export type ModelId2 = string;
export type ReleaseId1 = string | null;
export type SnapshotSetId2 = string | null;
export type View7 = string;
export type DurationMs = number;
export type Instance1 = string | null;
export type Params3 = unknown[];
export type Data = {
  [k: string]: unknown;
}[];
export type Grouped = boolean;
export type Matched = number;
/**
 * 语义模型结果的行数（关联前）
 */
export type Rows4 = number;
export type Table3 = string;
/**
 * 表里参与关联的行数（筛选之后）
 */
export type TableRows = number;
export type Unmatched = number;
/**
 * 没关联上的行的关联键，最多 5 个
 */
export type UnmatchedExamples = {
  [k: string]: unknown;
}[];
/**
 * 表里没被任何结果行用上的键的个数
 */
export type UnusedKeys = number;
export type Version10 = string;
export type NextCursor = string | null;
export type ReleaseId2 = string;
export type SnapshotSetId3 = string;
export type Total5 = number | null;
export type Sql8 = string;
export type Generation2 = number;
export type Calls24H = number;
export type Errors24H = number;
export type Instance2 = string;
export type LatencyMs1 = number | null;
export type P95Ms = number | null;
export type Ready = boolean;
export type At4 = string;
export type Level2 = "info" | "warn" | "error";
export type Message16 = string;
export type CreatedAt19 = string;
export type CreatedBy13 = string;
export type Id52 = string;
export type LastUsedAt1 = string | null;
export type Prefix = string;
export type RevokedAt = string | null;
export type Role2 = "primary" | "extension";
export type Role3 = "primary" | "extension";
export type Command = string;
export type CreatedAt20 = string;
export type CreatedBy14 = string;
export type Id53 = string;
export type LastUsedAt2 = string | null;
export type Prefix1 = string;
export type RevokedAt1 = string | null;
export type Role4 = "primary" | "extension";
export type Token = string;
export type Notes = string;
export type Url5 = string;
export type Version11 = string;
export type Automatic1 = boolean;
export type CreatedAt21 = string;
export type CreatedBy15 = string;
export type Error16 = string;
export type Id54 = string;
export type Instances3 = string[];
export type Kind58 = "restart" | "upgrade";
export type Log2 = JobLogEntry[];
export type Position1 = number;
export type Status23 = "running" | "done" | "failed";
export type Step1 = string;
export type StepStartedAt1 = string | null;
export type TargetVersion4 = string | null;
export type UpdatedAt16 = string;
export type Deploy1 = boolean;
export type Version12 = string;
export type Calls = number;
export type Day1 = string;
export type Errors1 = number;
export type Daily1 = CubeUsageDay[];
export type Calls1 = number;
export type Errors2 = number;
export type ModelId3 = string | null;
export type P50Ms = number | null;
export type P95Ms1 = number | null;
export type Models3 = CubeUsageModel[];
export type Current2 = boolean;
export type Added = string[];
export type Checked = boolean;
export type CheckedAt1 = string | null;
export type Current3 = string;
export type Previous = string;
export type Error17 = string;
export type Missing = string[];
export type OutboundBlocked = boolean;
export type PublishedAt = string | null;
export type RemovedParams = string[];
export type Status24 = "stable" | "trial" | "unverified";
export type Url6 = string;
export type Version13 = string;
export type Error18 = string;
export type FetchedAt = string | null;
export type OutboundBlocked1 = boolean;
export type Current4 = boolean;
export type PublishedAt1 = string | null;
export type RemovedParams1 = string[];
export type Status25 = "stable" | "trial" | "unverified";
export type Url7 = string;
export type Version14 = string;
export type Versions2 = VersionOut1[];
export type Description23 = string;
export type ExpectedRevision3 = number;
export type Id55 = string;
export type Kind59 = "user" | "group";
export type Members2 = PolicyMember[];
export type Name54 = string;
export type SpaceId8 = string;
export type Views7 = AccessGroupView[];
export type DeploymentId3 = string | null;
export type Description24 = string;
export type Id56 = string;
export type Members3 = PolicyMember[];
export type Name55 = string;
export type MissingFields1 = string[];
export type Model9 = string;
export type ModelName1 = string;
export type Status26 = "ok" | "model_retired" | "model_missing" | "view_missing" | "fields_missing";
export type View8 = string;
export type ViewTitle1 = string;
export type Problems2 = AccessGrantProblem[];
export type Revision4 = number;
export type SpaceId9 = string;
export type UpdatedBy7 = string;
export type Views8 = AccessGroupView[];
export type Description25 = string;
export type ExpectedRevision4 = number;
export type Members4 = PolicyMember[];
export type Name56 = string;
export type Views9 = AccessGroupView[];
export type Denied = boolean;
export type ExpectedRevision5 = number;
export type FieldMode1 = "all" | "include" | "exclude";
export type Fields5 = string[];
export type Masked1 = string[];
export type Model10 = string;
export type SpaceId10 = string;
export type UserId2 = string;
export type View9 = string;
export type DeploymentId4 = string | null;
export type Denied1 = boolean;
export type DeploymentId5 = string | null;
export type FieldMode2 = "all" | "include" | "exclude";
export type Fields6 = string[];
export type Id57 = string;
export type Masked2 = string[];
export type MissingFields2 = string[];
export type Model11 = string;
export type ModelName2 = string;
export type Revision5 = number;
export type SpaceId11 = string;
export type Status27 = "ok" | "model_retired" | "model_missing" | "view_missing" | "fields_missing";
export type UpdatedBy8 = string;
export type UserId3 = string;
export type View10 = string;
export type ViewTitle2 = string;
export type Denied2 = boolean;
export type ExpectedRevision6 = number;
export type FieldMode3 = "all" | "include" | "exclude";
export type Fields7 = string[];
export type Masked3 = string[];
export type AsOf = string | null;
export type Live2 = boolean;
export type NextRefreshAt = string | null;
export type RunId1 = string | null;
export type SourceId = string | null;
export type SourceKind = ("dataset" | "table") | null;
export type CreatedAt22 = string;
export type CreatedBy16 = string;
export type DataUpdatedAt = string | null;
export type Revision6 = number;
export type TenantId1 = string;
export type UpdatedAt17 = string;
export type UpdatedBy9 = string;
export type Items5 = DatasetAsset[];
export type Limit1 = number;
export type Offset1 = number;
export type Total6 = number;
export type DraftRevision = number;
export type PublishedRevision1 = number | null;
export type CollectionId5 = string;
export type CollectionName1 = string;
export type ReferenceKind = "table_asset" | "sql_input";
export type Revision7 = number;
export type Stage2 = "draft" | "published" | "historical";
export type TableId5 = string;
export type TableName = string;
export type CurrentVersion = string | null;
export type Id58 = string;
export type Name57 = string;
export type SpaceId12 = string | null;
export type Name58 = string;
export type Type9 = "string" | "integer" | "decimal" | "boolean" | "date" | "timestamp";
export type Distinct1 = number;
export type Maximum = string | null;
export type Mean = string | null;
export type Median = string | null;
export type Minimum = string | null;
export type Name59 = string;
export type Nulls = number;
export type Stddev = string | null;
export type Count = number;
export type Share = string;
export type Value3 = string;
export type Top = DebugTopValue[];
export type Total7 = string | null;
export type Type10 = "string" | "integer" | "decimal" | "boolean" | "date" | "timestamp";
export type Columns7 = DebugColumn[];
export type Expired = boolean;
export type Label25 = string;
export type NodeId1 = string;
export type Offset2 = number;
export type Oversized = boolean;
export type Rows5 = {
  [k: string]: unknown;
}[];
export type Count1 = number | null;
export type Depth = number;
export type Kind60 = "object" | "array" | "string" | "number" | "boolean" | "null";
export type Name60 = string;
export type Path9 = string;
export type Sample1 = string;
export type Truncated2 = boolean;
export type Shape = ShapeEntry[];
export type Total8 = number;
export type Value4 =
  | string
  | number
  | boolean
  | {
      [k: string]: unknown;
    }
  | unknown[]
  | null;
export type Draft = boolean;
export type NodeId2 = string;
export type Columns8 = DebugColumnStats[];
export type Expired1 = boolean;
export type NodeId3 = string;
export type Oversized1 = boolean;
export type Rows6 = number;
export type Confirmation = "确认删除" | null;
export type Recycle = boolean;
export type Description26 = string;
export type Id59 = string;
export type Name61 = string;
export type GroupId = string;
export type MemberIds = string[];
export type Role5 = "admin" | "viewer";
export type Created = string[];
export type Skipped2 = string[];
export type Department = string;
export type Email = string;
export type Enabled27 = boolean;
export type ExistingCode = string;
export type Id60 = string;
export type JobTitle = string;
export type Name62 = string;
export type Id61 = string;
export type Name63 = string;
export type Checked1 = number;
export type Disabled = string[];
export type Skipped3 = string[];
export type Cancellable = boolean;
export type CreatedAt23 = string;
export type Error19 = string | null;
export type ExpiresAt = string | null;
export type FinishedAt7 = string | null;
export type Format2 = string;
export type Id62 = string;
export type Kind61 = "query" | "workflow" | "debug_output" | "client_file" | "table_data" | "factory_package";
export type RowCount2 = number | null;
export type SizeBytes = number | null;
export type Status28 = "pending" | "running" | "done" | "failed" | "cancelled" | "expired";
export type Title15 = string;
export type ActiveCount = number;
export type Items6 = DownloadItem[];
export type Total9 = number;
export type Instance3 = string;
export type Loaded = string;
export type Message17 = string;
export type Node = string;
export type Service2 = string;
export type State7 = "active" | "pending_restart" | "syncing" | "sync_failed" | "offline" | "unknown" | "missing";
export type JarDir = string;
export type Active = boolean;
export type CreatedAt24 = string;
export type CreatedBy17 = string;
export type Driver1 = string;
export type DriverClass = string;
export type Error20 = string;
export type Filename = string;
export type Id63 = string;
export type Path10 = string;
export type Sha256 = string | null;
export type Size = number;
export type Source4 = "download" | "upload";
export type Status29 = "downloading" | "ready" | "failed";
export type Version15 = string;
export type AvailableVersions = JdbcDriverOut[];
export type Builtin = boolean;
export type DriverClass1 = string;
export type Filename1 = string;
export type Sha2561 = string;
export type Size1 = number;
export type Version16 = string;
export type DefaultError = string;
export type DownloadUrl = string;
export type DownloadVersion = string;
export type Downloadable = boolean;
export type DriverClass2 = string;
export type HelpUrl = string;
export type Id64 = string;
export type Instances4 = DriverInstanceStatus[];
export type Kinds = string[];
export type Label26 = string;
export type NeedsRestart = boolean;
export type Jdbc = JdbcCatalogOut[];
export type Error21 = string;
export type LibDir = string;
export type Mode2 = "thin" | "thick";
export type Version17 = string;
export type Dialect = string;
export type Error22 = string;
export type Installed = boolean;
export type Kind62 = string;
export type Label27 = string;
export type Module = string;
export type Package = string;
export type Path11 = string;
export type Version18 = string;
export type Platform = PlatformDriverOut[];
export type HasOverride = boolean;
export type Model12 = string;
export type SpaceId13 = string;
export type SyntheticGroup = string | null;
export type UserId4 = string;
export type ViewAccessEnabled1 = boolean;
export type Accessible = boolean;
export type GroupAccessible = boolean | null;
export type GroupMaskedFields = string[] | null;
export type GroupReadableFields = string[] | null;
export type Groups1 = string[];
export type HiddenFields = string[];
export type MaskedFields = string[];
export type OverrideId = string | null;
export type ReadableFields = string[];
export type Source5 = "override" | "groups" | "none";
export type Title16 = string;
export type View11 = string;
export type Views10 = EffectiveViewAccess[];
export type CanExport = boolean;
export type FileId = string;
export type Html = string;
export type Kind63 = string;
export type Mode3 = "sharer" | "viewer";
export type Name64 = string;
export type SharedBy = string;
export type SpaceId14 = string;
export type Active1 = boolean;
export type AllowedOrigins = string[];
export type CreatedAt25 = string;
export type CreatedBy18 = string;
export type CreatedByName5 = string;
export type ExpiresAt1 = string | null;
export type FileId1 = string;
export type HideSharer = boolean;
export type Id65 = string;
export type Mode4 = "sharer" | "viewer";
export type Note6 = string;
export type Path12 = string;
export type RevokedAt2 = string | null;
export type TokenHint = string;
export type AllowedOrigins1 = string[];
export type ExpiresDays = number | null;
export type HideSharer1 = boolean | null;
export type Mode5 = "sharer" | "viewer";
export type Note7 = string;
export type Active2 = boolean;
export type AllowedOrigins2 = string[];
export type CreatedAt26 = string;
export type CreatedBy19 = string;
export type CreatedByName6 = string;
export type ExpiresAt2 = string | null;
export type FileId2 = string;
export type HideSharer2 = boolean;
export type Id66 = string;
export type Mode6 = "sharer" | "viewer";
export type Note8 = string;
export type Path13 = string;
export type RevokedAt3 = string | null;
export type Token1 = string | null;
export type TokenHint1 = string;
export type DurationMs1 = number | null;
export type Id67 = number;
export type Instance4 = string;
export type Level3 = string;
export type Message18 = string;
export type ModelKey = string | null;
export type OccurredAt2 = string;
export type RequestId1 = string | null;
export type Items7 = EngineLogItem[];
export type NextBeforeId = number | null;
/**
 * 错误码。新增时只增不改——外部系统会依赖这些字符串做分支。
 */
export type ErrorCode =
  | "INVALID_REQUEST"
  | "INVALID_QUERY"
  | "INVALID_CURSOR"
  | "INVALID_CONFIG"
  | "UNAUTHENTICATED"
  | "TOKEN_EXPIRED"
  | "FORBIDDEN"
  | "LICENSE_REQUIRED"
  | "PASSWORD_MANAGED_BY_SSO"
  | "METRIC_NOT_FOUND"
  | "METRIC_CODE_MANAGED"
  | "DIMENSION_NOT_FOUND"
  | "DATASET_NOT_FOUND"
  | "VERSION_NOT_FOUND"
  | "EXPORT_JOB_NOT_FOUND"
  | "SOURCE_NOT_FOUND"
  | "SCRIPT_NOT_FOUND"
  | "DOWNLOAD_EXPIRED"
  | "CONFLICT"
  | "EDIT_CONFLICT"
  | "SYNC_IN_PROGRESS"
  | "APPLY_NOT_AVAILABLE"
  | "DRAFT_HAS_CHANGES"
  | "MODEL_DEPLOYING"
  | "APPLY_BUSY"
  | "APPLY_IN_FLIGHT"
  | "CHECK_STALE"
  | "STASH_CONFLICT"
  | "APPLY_BLOCKED"
  | "CANCELLED"
  | "RESOURCE_BUSY"
  | "LOG_SEARCH_BUSY"
  | "SCHEMA_MISMATCH"
  | "RATE_LIMITED"
  | "INTERNAL"
  | "UPSTREAM_ERROR"
  | "UPSTREAM_REJECTED"
  | "CONTEXT_TOO_LONG"
  | "CONTENT_BLOCKED"
  | "STORAGE_QUOTA_EXCEEDED"
  | "OUTBOUND_HOST_DENIED";
export type Message19 = string;
export type MessageKey = string | null;
export type Params5 = {
  [k: string]: unknown;
} | null;
export type RequestId2 = string | null;
export type Count2 = number;
export type Event1 = string;
export type Host2 = string;
export type Id68 = string;
export type LastSeenAt3 = string;
export type Level4 = string;
export type Logger = string;
export type Message20 = string;
export type Method = string;
export type OccurredAt3 = string;
export type Path14 = string;
export type RequestId3 = string;
export type Source6 = string;
export type Traceback = string;
export type DownloadUrl1 = string | null;
export type Error23 = string | null;
export type JobId5 = string;
export type RowCount3 = number | null;
export type Status30 = "pending" | "running" | "done" | "failed";
export type Format3 = "parquet" | "csv";
export type HeaderMode = "raw" | "localized";
export type IdempotencyKey2 = string | null;
export type Locale = ("zh-CN" | "en" | "ja" | "ko" | "fr" | "de" | "es" | "pt-BR") | null;
export type Id69 = string;
export type Kind64 = "table" | "collection" | "model" | "report";
export type DeploymentId6 = string | null;
export type Items8 = FactoryExportItem[];
export type DeploymentId7 = string | null;
export type IncludeData = boolean;
export type Items9 = FactoryExportItem[];
export type SkipTables = string[];
export type Title17 = string;
export type Code25 = string;
export type Directory5 = string;
export type Id70 = string;
export type Kind65 = "table" | "collection" | "model" | "report";
export type Name65 = string;
export type ReportKind = string;
export type Code26 = string;
export type Kind66 = "dataset" | "table";
export type Name66 = string;
export type Rows7 = number;
export type TableId6 = string;
export type TableName1 = string;
export type IgnoreRowPolicy = boolean;
export type Mode7 = "publish" | "draft";
export type Action2 = "new" | "replace" | "same";
export type Choice = ("replace" | "new") | null;
export type Code27 = string;
export type Kind67 = "dataset" | "model" | "table" | "chart" | "dashboard" | "dataapp" | "graphic" | "perspective";
export type Code28 = string;
export type Name67 = string;
export type Name68 = string;
export type SourceCode1 = string;
export type Data1 = "imported" | "source" | "kept";
export type Name69 = string;
export type Rows8 = number | null;
export type TableId7 = string;
export type Tables7 = FactoryImportTable[];
export type KeepDirectories = boolean;
export type Select = string[] | null;
export type Approval1 = "none" | "self" | "needed";
export type Blockers4 = CodePublishBlocker[];
export type ChangeId = string;
export type DataOnly = boolean;
export type Items10 = FactoryImportItem[];
export type Warnings4 = string[];
export type Blockers5 = CodePublishBlocker[];
export type ChangeId1 = string;
export type DeploymentId8 = string | null;
export type State8 = "published" | "awaiting_approval" | "draft" | "building" | "blocked";
export type Warnings5 = string[];
export type Applicable = boolean;
export type Code29 = string;
export type CreatedAt27 = string;
export type ImportId = string | null;
export type Kind68 = "dataset" | "table";
export type Name70 = string;
export type Note9 = string;
export type Rows9 = number;
export type Status31 = "staged" | "running" | "waiting" | "used";
export type TableId8 = string;
export type TableName2 = string;
export type Version19 = string | null;
export type CreatedAt28 = string | null;
export type CreatedBy20 = string | null;
export type CreatedByName7 = string | null;
export type DataUpdatedAt1 = string | null;
export type Id71 = string;
export type Kind69 = "table" | "collection" | "model";
export type Detail4 = string;
export type Id72 = string;
export type Kind70 = "collection" | "model" | "report" | "workflow";
export type Name71 = string;
export type Stage3 = "draft" | "published";
export type References = FactoryReference[];
export type UpdatedAt18 = string | null;
export type UpdatedBy10 = string | null;
export type UpdatedByName = string | null;
export type Code30 = string;
export type Kind71 = "dataset" | "table";
export type ProviderId2 = string;
export type Query = string;
export type Blocking = string;
export type Kind72 = string;
export type Label28 = string;
export type NodeId4 = string;
export type Problems3 = string[];
export type Issues6 = NodeIssue[];
export type Ok5 = boolean;
export type Error24 = string | null;
export type ResumeAt = string | null;
export type RowsWritten = number;
export type Status32 = "success" | "failed" | "cancelled" | "waiting";
export type DurationMs2 = number;
export type Error25 = string | null;
export type Kind73 =
  | "start"
  | "http"
  | "poll"
  | "iterate"
  | "transform"
  | "rename"
  | "template"
  | "condition"
  | "loop"
  | "aggregate"
  | "database"
  | "object"
  | "file"
  | "notify"
  | "write"
  | "script"
  | "tool"
  | "land"
  | "end";
export type Label29 = string;
export type NodeId5 = string;
export type Note10 = string;
export type RowCount4 = number | null;
export type Sample2 = {
  [k: string]: unknown;
}[];
export type Status33 = "success" | "failed" | "skipped" | "cancelled" | "waiting";
export type Steps1 = StepResult[];
export type VersionId3 = string | null;
export type Handle = ("true" | "false") | null;
export type Source7 = string;
export type Target = string;
export type Edges = FlowEdge[];
export type Id73 = string;
export type Kind74 =
  | "start"
  | "http"
  | "poll"
  | "iterate"
  | "transform"
  | "rename"
  | "template"
  | "condition"
  | "loop"
  | "aggregate"
  | "database"
  | "object"
  | "file"
  | "notify"
  | "write"
  | "script"
  | "tool"
  | "land"
  | "end";
export type Label30 = string;
export type X = number;
export type Y = number;
export type RequestTimeoutSeconds = number;
export type Attempts = number;
export type IntervalSeconds = number;
export type Version20 = string;
export type Nodes1 = FlowNode[];
export type Variables1 = string[];
export type Description27 = string;
export type DirectoryGroupId = string | null;
export type ExpectedRevision7 = number;
export type MemberIds1 = string[];
export type Name72 = string;
export type RoleIds = string[];
export type Id74 = string;
export type IsDefault1 = boolean;
export type Name73 = string;
export type Pending1 = number;
export type Rules1 = number;
export type TenantId2 = string;
export type IsDefault2 = boolean;
export type Name74 = string;
export type Actor = string;
export type ActorName1 = string;
export type At5 = string;
export type Count3 = number;
export type Detail5 = string;
export type Id75 = string;
export type Kind75 = "approve" | "returned" | "failed" | "import_data" | "sso_pending" | "row_policy_stale";
export type Code31 = string;
export type Kind76 = string;
export type Resources2 = InboxResource[];
export type Source8 = ("publish" | "apply") | null;
export type SpaceId15 = string | null;
export type SpaceName1 = string;
export type Stale2 = ("failed" | "stale" | "paused") | null;
export type Title18 = string;
export type Items11 = InboxTodo[];
export type Actor1 = string;
export type ActorName2 = string;
export type At6 = string;
export type Detail6 = string;
export type Id76 = string;
export type Kind77 =
  "approved" | "returned" | "live" | "live_failed" | "build_failed" | "imported" | "import_failed" | "data_applied";
export type Read = boolean;
export type RefId = string;
export type Resources3 = InboxResource[];
export type Source9 = "change" | "apply" | "deployment" | "data";
export type SpaceId16 = string | null;
export type SpaceName2 = string;
export type Title19 = string;
export type Notices = InboxNotice[];
export type ActorId5 = string;
export type CancelRequested1 = boolean;
export type Cancellable1 = boolean;
export type CollectionId6 = string | null;
export type DetailHref = string;
export type Error26 = string | null;
export type FinishedAt8 = string | null;
export type HeartbeatAt = string | null;
export type Id77 = string;
export type Kind78 = "workflow" | "export" | "landing" | "dataset";
export type Lane = string;
export type Note11 = string;
export type ProgressDone = number | null;
export type ProgressTotal = number | null;
export type QueuedAt = string;
export type RawStatus = string;
export type RowsWritten1 = number | null;
export type StartedAt7 = string | null;
export type Status34 = "queued" | "running" | "success" | "failed" | "cancelled" | "skipped";
export type Title20 = string;
export type TriggerType = string | null;
export type UncancellableReason = string;
export type Version21 = number | null;
export type VersionId4 = string | null;
export type WorkerId = string | null;
export type WorkflowId1 = string | null;
export type ActiveCount1 = number;
export type DoneCount = number;
export type Items12 = Job[];
export type Claim = string;
export type Take = "whole" | "before_at";
export type Bound = boolean;
export type DatasetId = string;
export type InputColumns = string[];
export type Issues7 = string[];
export type SampleAt = string | null;
export type SampleRows = number;
export type SourceColumns = DatasetColumn[];
export type Warnings6 = string[];
export type AddColumns = DatasetColumn[];
export type DatasetId1 = string;
export type ExpectedColumns = DatasetColumn[];
export type ExpectedPrimaryKey = string[];
export type IgnoredColumns = string[];
export type Mode8 = "full" | "incremental";
export type InputNodes = string[];
export type NodeId6 = string;
export type ContentEn = string;
export type ContentZh = string;
export type Version22 = string;
export type ContentEn1 = string;
export type ContentZh1 = string;
export type Kind79 = string;
export type Version23 = string;
export type Docs = LegalDocOut[];
export type ExpectedRevision8 = number;
export type Binding = (SemanticViewBinding | DatasetBinding) | null;
export type Kind80 = "cube";
export type ArtifactId2 = string;
export type Description28 = string;
export type HiddenViews = number;
export type Id78 = string;
export type Members5 = PublishedSemanticView[];
export type Name75 = string;
export type ReleaseId3 = string;
export type SemanticRevision = string;
export type SpaceId17 = string | null;
export type SpaceName3 = string | null;
export type Timezone4 = string;
export type Views11 = string[];
export type ViewName = string;
export type DatasetId2 = string;
export type Kind81 = "dataset";
export type Version24 = string | null;
export type Config1 =
  | {
      [k: string]: unknown;
    }
  | {
      [k: string]: unknown;
    }[]
  | null;
export type Kind82 = "graphic" | "perspective" | "chart" | "dashboard" | "dataapp";
export type KeepBoth = boolean;
export type Kind83 = "folder" | "graphic" | "perspective" | "chart" | "dashboard" | "dataapp";
export type Name76 = string;
export type ParentId1 = string | null;
export type ChartType = string | null;
export type CreatedAt29 = string;
export type CreatedBy21 = string;
export type CreatedByName8 = string | null;
export type DeletedAt = string | null;
export type DimensionCount = number | null;
export type ExpiresAt3 = string | null;
export type Id79 = string;
export type Kind84 = "folder" | "graphic" | "perspective" | "chart" | "dashboard" | "dataapp";
export type LatestVersion2 = number;
export type MetricCount = number | null;
export type Name77 = string;
export type ParentId2 = string | null;
export type Path15 = string;
export type PublishedVersion = number | null;
export type Id80 = string;
export type Kind85 = "chart" | "dashboard";
export type Name78 = string;
export type References1 = LibraryReference[];
export type Revision8 = number;
export type ShareCount = number | null;
export type SourceFileId = string | null;
export type SpaceId18 = string;
export type TileCount = number | null;
export type TrashRootId = string | null;
export type UpdatedAt19 = string;
export type UpdatedBy11 = string;
export type UpdatedByName1 = string | null;
export type ExpectedRevision9 = number;
export type KeepBoth1 = boolean;
export type Name79 = string;
export type ParentId3 = string | null;
export type ExcludeId = string | null;
export type Name80 = string;
export type ParentId4 = string | null;
export type Conflict = boolean;
export type SuggestedName = string;
export type Items13 = LibraryItem[];
export type Limit2 = number;
export type Offset3 = number;
export type Total10 = number;
export type Token2 = string;
export type Edition = "community" | "enterprise";
export type ExpiresAt4 = string | null;
export type Features = string[];
export type Licensee = string | null;
export type MaxTenants = number | null;
export type MaxUsers = number | null;
export type Reason7 = string | null;
export type Source10 = ("env" | "db") | null;
export type State9 = "community" | "missing" | "invalid" | "valid" | "expiring" | "grace" | "frozen";
export type DurationMs3 = number | null;
export type Event2 = string | null;
export type File1 = string;
export type Id81 = string;
export type Kind86 = "json" | "access" | "text";
export type Level5 = string | null;
export type Logger1 = string | null;
export type Method1 = string | null;
export type Path16 = string | null;
export type RequestId4 = string | null;
export type Status35 = number | null;
export type Text1 = string;
export type Truncated3 = boolean;
export type Ts = string | null;
export type User1 = string | null;
export type UserId5 = string | null;
export type Lines = LogLine[];
export type NextCursor1 = string | null;
export type ScannedBytes = number;
export type ScannedUntil = string | null;
export type Truncated4 = boolean;
export type CleanupHour = number;
export type CubeLogDays = number;
export type LastCleanupAt = string | null;
export type McpLogDays = number;
export type PerfRecordDays = number;
export type QueryLogDays = number;
export type TaskRunDays = number;
export type UpdatedAt20 = string | null;
export type UpdatedBy12 = string;
export type CleanupHour1 = number;
export type CubeLogDays1 = number;
export type McpLogDays1 = number;
export type PerfRecordDays1 = number;
export type QueryLogDays1 = number;
export type TaskRunDays1 = number;
export type Files3 = number;
export type Id82 = string;
export type Name81 = string;
export type OldestAt = string;
export type Service3 = string;
export type SizeBytes1 = number;
export type UpdatedAt21 = string;
export type Available2 = boolean;
export type Reason8 = ("not_configured" | "missing") | null;
export type Streams = LogStream[];
export type AfterPeople = number;
export type BeforePeople = number;
export type Gained = number;
export type GainedNames = string[];
export type Lost = number;
export type LostNames = string[];
export type Problem = string | null;
export type AfterProblem = string | null;
export type BeforeProblem = string | null;
export type Changed3 = number;
export type Checked2 = number;
export type Hidden = number;
export type Models4 = string[];
export type More = number;
export type Gained1 = string[];
export type GainedMore = number;
export type Id83 = string;
export type Lost1 = string[];
export type LostMore = number;
export type Name82 = string;
export type People = PersonScopeChange[];
export type Truncated5 = boolean;
export type UserMatch1 = string;
export type ActorId6 = string;
export type ActorName3 = string;
export type ActorType = string;
export type ArgumentsTruncated = boolean;
export type ClientId1 = string | null;
export type DurationMs4 = number;
export type Error27 = string | null;
export type ErrorCode1 = string | null;
export type Id84 = number;
export type ModelId4 = string | null;
export type ModelName3 = string;
export type OccurredAt4 = string;
export type RequestId5 = string;
export type ResultTruncated = boolean;
export type Rows10 = number | null;
export type SpaceId19 = string | null;
export type Status36 = string;
export type Tool = string;
export type Truncated6 = boolean | null;
export type Via = string;
export type View12 = string | null;
export type ActorId7 = string;
export type ActorName4 = string;
export type ActorType1 = string;
export type ClientId2 = string | null;
export type DurationMs5 = number;
export type Error28 = string | null;
export type ErrorCode2 = string | null;
export type Id85 = number;
export type ModelId5 = string | null;
export type ModelName4 = string;
export type OccurredAt5 = string;
export type RequestId6 = string;
export type Rows11 = number | null;
export type SpaceId20 = string | null;
export type Status37 = string;
export type Tool1 = string;
export type Truncated7 = boolean | null;
export type Via1 = string;
export type View13 = string | null;
export type Items14 = McpCallEntry[];
export type NextCursor2 = number | null;
export type Scope1 = "tenant" | "spaces" | "self";
export type Calls2 = number;
export type Errors3 = number;
export type Key5 = string;
export type Label31 = string;
export type LastAt1 = string;
export type P50Ms1 = number;
export type P90Ms = number;
export type GroupBy1 = "user" | "model" | "tool" | "day";
export type Rows12 = McpCallStat[];
export type Scope2 = "tenant" | "spaces" | "self";
export type Since = string;
export type Until = string;
export type Description29 = string;
export type Enabled28 = boolean;
export type Group = string;
export type Name83 = string;
export type ReadOnly1 = boolean;
export type DefaultLoginProvider = string | null;
export type Enabled29 = boolean;
export type Issuer = string | null;
export type Resources4 = string[];
export type UpdatedAt22 = string | null;
export type UpdatedBy13 = string;
export type DefaultLoginProvider1 = string | null;
export type Enabled30 = boolean | null;
export type Description30 = string;
export type Enabled31 = boolean;
export type Name84 = string;
export type Actions = string[];
export type DisplayName = string;
export type GroupIds = string[];
export type CanManage = boolean;
export type Actions1 = (
  | "view"
  | "use"
  | "preview"
  | "edit"
  | "delete"
  | "publish"
  | "share"
  | "copy"
  | "export"
  | "manage"
  | "run"
  | "schedule"
  | "reveal"
  | "audit"
)[];
export type ApplyTo = "self" | "self_and_descendants" | "descendants";
export type Effect = "allow" | "deny";
export type SubjectId = string;
export type SubjectType = "user" | "group";
export type DirectGrants = ResourceGrant[];
export type Action3 =
  | "view"
  | "use"
  | "preview"
  | "edit"
  | "delete"
  | "publish"
  | "share"
  | "copy"
  | "export"
  | "manage"
  | "run"
  | "schedule"
  | "reveal"
  | "audit";
export type Allowed = boolean;
export type OperationAllowed = boolean;
export type PlatformAllowed = boolean;
export type Reason9 = string | null;
export type ReasonKey =
  | (
      | "platform_required"
      | "operation_missing"
      | "resource_missing"
      | "shared_restriction"
      | "explicit_deny"
      | "element_disabled"
    )
  | null;
export type ResourceAllowed = boolean;
export type Actions2 = string[];
export type Effect1 = "allow" | "deny";
export type Id86 = string;
export type Kind87 = "owner" | "legacy" | "role" | "group_role" | "direct" | "group" | "inherited" | "shared";
export type Name85 = string;
export type Via2 = string | null;
export type Sources1 = PermissionSource[];
export type Explanation = PermissionExplanation[];
export type Id87 = string;
export type Inherit2 = boolean;
export type Kind88 =
  "table" | "collection" | "model" | "workflow" | "folder" | "report" | "connection" | "credential" | "variable_group";
export type Name86 = string;
export type ParentId5 = string | null;
export type ParentKind = "folder" | null;
export type Permissions = (
  | "view"
  | "use"
  | "preview"
  | "edit"
  | "delete"
  | "publish"
  | "share"
  | "copy"
  | "export"
  | "manage"
  | "run"
  | "schedule"
  | "reveal"
  | "audit"
)[];
export type PlatformRequiredActions = (
  | "view"
  | "use"
  | "preview"
  | "edit"
  | "delete"
  | "publish"
  | "share"
  | "copy"
  | "export"
  | "manage"
  | "run"
  | "schedule"
  | "reveal"
  | "audit"
)[];
export type Revision9 = number;
export type Shared = boolean;
export type SourceSpaceId = string | null;
export type SpaceId21 = string;
export type Resources5 = MemberResourceAccess[];
export type RoleIds1 = string[];
export type UserId6 = string;
export type ApplyTo1 = "self" | "self_and_descendants" | "descendants";
export type ExpectedRevision10 = number;
export type Kind89 =
  "table" | "collection" | "model" | "workflow" | "folder" | "report" | "connection" | "credential" | "variable_group";
export type ResourceId2 = string;
export type Items15 = MemberResourceAccessPatch[];
export type Member6 = string;
export type Overlap = number;
export type Sampled1 = number;
export type Text2 = string;
export type BlockedReason = string;
export type Exists = boolean;
export type Mode9 = "apply" | "review" | "blocked";
export type ModelId6 = string;
export type ModelName5 = string;
export type Path17 = string;
export type Message21 = string;
export type MetricId = string | null;
export type Severity3 = "error" | "warning";
export type Problems4 = MetricCodeProblem[];
export type SpaceId22 = string;
export type Text3 = string;
export type IdempotencyKey3 = string;
export type Note12 = string;
export type Text4 = string;
export type Certified = {
  [k: string]: unknown;
} | null;
export type CertifiedAt = string | null;
export type Current5 = {
  [k: string]: unknown;
} | null;
export type Certifiers = string[];
export type Count4 = number;
export type Id88 = string | null;
export type Mine1 = boolean;
export type Name87 = string;
export type ParentId6 = string | null;
export type Position2 = number;
export type SpaceId23 = string | null;
export type Certifiers1 = string[];
export type Id89 = string | null;
export type Name88 = string;
export type ParentId7 = string | null;
export type Position3 = number;
export type Domains = MetricDomainNode[];
export type Featured1 = boolean;
export type Note13 = string;
export type Note14 = string;
export type OwnerId1 = string;
export type Additivity = ("additive" | "semi" | "non") | null;
export type Alias2 = string[] | null;
export type BaseMetricId = string | null;
export type CompareType = ("normal" | "yoy" | "mom") | null;
export type Definition5 = string | null;
export type Description31 = string | null;
export type DomainId = string | null;
export type Name89 = string | null;
export type NameEn = string | null;
export type OwnerId2 = string | null;
export type Reason10 = string;
export type Sensitivity = ("public" | "internal" | "confidential") | null;
export type Tags2 = string[] | null;
export type TechOwnerId = string | null;
export type Unit3 = string | null;
export type UsageNotes = string | null;
export type ValueType = ("number" | "percent") | null;
export type Additivity1 = ("additive" | "semi" | "non") | null;
export type Alias3 = string[];
export type BaseMetricId1 = string | null;
export type CompareType1 = "normal" | "yoy" | "mom";
export type Definition6 = string;
export type Description32 = string;
export type DomainId1 = string | null;
export type Id90 = string | null;
export type MemberLineage = string;
export type ModelId7 = string;
export type Name90 = string;
export type NameEn1 = string;
export type OwnerId3 = string;
export type Sensitivity1 = "public" | "internal" | "confidential";
export type Tags3 = string[];
export type TechOwnerId1 = string | null;
export type Unit4 = string;
export type UsageNotes1 = string;
export type ValueType1 = ("number" | "percent") | null;
export type Items16 = MetricCreate[];
export type Reason11 = string;
export type Action4 = string;
export type ActorId8 = string;
export type Id91 = string;
export type OccurredAt6 = string;
export type Reason12 = string;
export type Note15 = string;
export type ReplacedBy = string | null;
export type To5 = "draft" | "certified" | "review" | "deprecated";
export type Alias4 = string[];
export type BaseMetricId2 = string | null;
export type Children = number;
export type Code32 = string;
export type CodeManaged = boolean;
export type CompareType2 = "normal" | "yoy" | "mom";
export type DomainId2 = string | null;
export type EffectiveOwnerIds = string[];
export type Featured2 = boolean;
export type Field1 = string | null;
export type Id92 = string;
export type Kind90 = ("atomic" | "derived" | "composite" | "custom") | null;
export type Lost2 = boolean;
export type LostReason = ("model" | "member") | null;
export type ModelId8 = string;
export type ModelName6 = string;
export type Name91 = string;
export type NameEn2 = string;
export type OwnerId4 = string;
export type OwnerLeft = boolean;
export type OwnerName = string;
export type ReplacedBy1 = string | null;
export type Sensitivity2 = "public" | "internal" | "confidential";
export type SpaceId24 = string | null;
export type Status38 = "draft" | "certified" | "review" | "deprecated";
export type Unit5 = string;
export type UpdatedAt23 = string;
export type ValueType2 = "number" | "percent";
export type View14 = string | null;
export type Hidden1 = number;
export type Charts = number;
export type Id93 = string;
export type Kind91 = string;
export type Name92 = string;
export type SpaceId25 = string;
export type Reports1 = MetricUsageReport[];
export type ActingDepth = number | null;
export type ActingLevel = ("manager" | "space" | "admin") | null;
export type Additivity2 = ("additive" | "semi" | "non") | null;
export type AdditivityInferred = ("additive" | "semi" | "non") | null;
export type Alias5 = string[];
export type BaseMetricId3 = string | null;
export type BaseMetricName = string;
export type MetricBindingAggregation = string;
export type MetricBindingCube = string;
export type Field2 = string | null;
export type Filters1 = string[];
export type Format4 = string | null;
export type Member7 = string;
export type ModelName7 = string;
export type Qualifiers = string[];
export type ReleaseId4 = string | null;
export type SourceLabel = string;
export type SpaceId26 = string | null;
export type Sql9 = string;
export type View15 = string | null;
export type CanCertify = boolean;
export type CanEdit1 = boolean;
export type CanHandover = boolean;
export type CertifiedAt1 = string | null;
export type CertifiedBy = string | null;
export type CertifiedByName = string;
export type Kind92 = "atomic" | "derived" | "composite" | "custom";
export type Member8 = string;
export type MemberLineage1 = string;
export type MetricCode = string | null;
export type MetricId1 = string | null;
export type Name93 = string | null;
export type Status39 = ("draft" | "certified" | "review" | "deprecated") | null;
export type Title21 = string;
export type Children1 = MetricRef[];
export type Code33 = string;
export type CodeManaged1 = boolean;
export type CompareType3 = "normal" | "yoy" | "mom";
export type CreatedBy22 = string | null;
export type Definition7 = string;
export type Description33 = string;
export type Available3 = boolean;
export type Field3 = string;
export type Group1 = string;
export type Title22 = string;
export type Dimensions2 = MetricDimension[];
export type DomainId3 = string | null;
export type EffectiveOwnerIds1 = string[];
export type Featured3 = boolean;
export type FingerprintChanged = boolean;
export type Formula = string;
export type Id94 = string;
export type Kind93 = ("atomic" | "derived" | "composite" | "custom") | null;
export type Lost3 = boolean;
export type LostReason1 = ("model" | "member") | null;
export type MemberLineage2 = string;
export type ModelId9 = string;
export type Name94 = string;
export type NameEn3 = string;
export type OwnerId5 = string;
export type OwnerLeft1 = boolean;
export type OwnerName1 = string;
export type Parents2 = MetricRef[];
export type ReplacedBy2 = string | null;
export type Sensitivity3 = "public" | "internal" | "confidential";
export type SpaceId27 = string | null;
export type Status40 = "draft" | "certified" | "review" | "deprecated";
export type Tags4 = string[];
export type TechOwnerId2 = string | null;
export type TechOwnerName = string;
export type Unit6 = string;
export type UpdatedAt24 = string;
export type UsageNotes2 = string;
export type ValueType3 = ("number" | "percent") | null;
export type ValueTypeInferred = ("number" | "percent") | null;
export type CreatedAt30 = string | null;
export type CreatedBy23 = string | null;
export type Id95 = string;
export type LastUsedAt3 = string | null;
export type Name95 = string;
export type Rows13 = number | null;
export type SpaceId28 = string | null;
export type SpaceKind = ("personal" | "team") | null;
export type SpaceName4 = string | null;
export type UploadedAt = string | null;
export type Id96 = string;
export type Name96 = string;
export type Codes = string[];
export type Kind94 =
  | "table"
  | "dataset"
  | "model"
  | "workflow"
  | "connection"
  | "credential"
  | "chart"
  | "dashboard"
  | "dataapp"
  | "graphic"
  | "perspective";
export type Names = string[];
export type SpaceId29 = string | null;
export type Kind95 =
  | "start"
  | "http"
  | "poll"
  | "iterate"
  | "transform"
  | "rename"
  | "template"
  | "condition"
  | "loop"
  | "aggregate"
  | "database"
  | "object"
  | "file"
  | "notify"
  | "write"
  | "script"
  | "tool"
  | "land"
  | "end";
export type Latest1 = boolean;
export type LiteralFields = string[];
export type LocalVars = string[];
export type Repeatable = "always" | "never" | "read_only_method";
export type Version25 = string;
export type Blocked1 = boolean;
export type ClientId3 = string;
export type ActiveGrants = number;
export type AuthMethod = "none" | "client_secret_basic" | "client_secret_post";
export type Blocked2 = boolean;
export type ClientId4 = string;
export type ClientName = string;
export type CreatedAt31 = string;
export type CreatedIp = string;
export type LastUsedAt4 = string | null;
export type MaxScopes = string[] | null;
export type RedirectHosts = string[];
export type Source12 = "dcr" | "cimd";
export type TrustedByPolicy = boolean;
export type Email1 = string;
export type LastUsedAt5 = string | null;
export type Name97 = string;
export type Scopes1 = string[];
export type UserId7 = string;
export type Users = OAuthClientUser[];
export type Verified = boolean;
export type ClientId5 = string;
export type Approve = boolean;
export type Request1 = string;
export type Scopes2 = string[] | null;
export type CanApprove = boolean;
export type Checked3 = string[];
export type ClientId6 = string;
export type ClientName1 = string;
export type ClientUri = string | null;
export type Error29 = string | null;
export type ErrorDescription = string | null;
export type Groups2 = string[];
export type Allowed1 = string[];
export type Dropped = string[];
export type Rule = "member_consent_off" | "member_scopes";
export type Limits = OAuthConsentLimit[];
export type Loopback = boolean;
export type RedirectHost = string;
export type Request2 = string;
export type Resource = string;
export type Scopes3 = string[];
export type Skip = ("remembered" | "trusted_host") | null;
export type Source13 = "dcr" | "cimd";
export type Redirect = string;
export type Approve1 = boolean;
export type Scopes4 = string[] | null;
export type UserCode = string;
export type CanApprove1 = boolean;
export type Checked4 = string[];
export type ClientName2 = string;
export type Groups3 = string[];
export type Limits1 = OAuthConsentLimit[];
export type UserCode1 = string;
export type AuthorizedIp = string | null;
export type ClientCreatedIp = string | null;
export type ClientId7 = string;
export type ClientName3 = string;
export type CreatedAt32 = string;
export type Device1 = string | null;
export type LastUsedAt6 = string | null;
export type RedirectHosts1 = string[];
export type Resources6 = string[];
export type Scopes5 = string[];
export type MemberConsent = boolean;
export type MemberScopes = string[] | null;
export type OauthEnabled1 = boolean;
export type TenantEnabled = boolean;
export type TrustedHosts = string[];
export type UpdatedAt25 = string | null;
export type UpdatedBy14 = string;
export type MemberConsent1 = boolean | null;
export type MemberScopes1 = string[] | null;
export type TrustedHosts1 = string[] | null;
export type DocsUrl1 = string;
export type Hosts = string[];
export type Icon3 = string;
export type Inapp = string;
export type IssuerHint = string;
export type IssuerTemplate = string;
export type Kind96 = string;
export type Label32 = string;
export type MatchLinked = boolean;
export type Note16 = string;
export type Permissions1 = string[];
export type Protocol = string;
export type Scopes6 = string;
export type TenantClaim = string;
export type TrustedEmailClaim = string;
export type AuthorizationEndpoint = string;
export type CredentialsMessage = string;
export type CredentialsOk = boolean | null;
export type ElapsedMs1 = number;
export type Issuer1 = string;
export type JwksUri = string;
export type Message22 = string;
export type Ok6 = boolean;
export type ScopesSupported = string[];
export type TokenEndpoint = string;
export type AutoProvision = boolean;
export type ClientId8 = string;
export type DisplayName1 = string;
export type Enabled32 = boolean;
export type Id97 = string;
export type Issuer2 = string;
export type Kind97 = string;
export type MatchLinked1 = boolean;
export type MatchLinkedEligible = boolean;
export type OpenSignup = boolean;
export type Protocol1 = string;
export type Scopes7 = string;
export type TenantId3 = string;
export type AutoProvision1 = boolean;
export type ClientId9 = string;
export type ClientSecret = string | null;
export type DisplayName2 = string;
export type Enabled33 = boolean;
export type Id98 = string;
export type Issuer3 = string;
export type MatchLinked2 = boolean;
export type OpenSignup1 = boolean;
export type Protocol2 = "oidc" | "oauth2";
export type Scopes8 = string;
export type TenantId4 = string;
export type IpRules = string[];
export type SiteRules = string[];
export type UpdatedAt26 = string | null;
export type UpdatedBy15 = string;
export type IpRules1 = string[];
export type SiteRules1 = string[];
export type IpRules2 = string[];
export type SiteRules2 = string[];
export type Action5 = "inherit" | "set" | "deny";
export type ExpectedRevision11 = number;
export type FieldMode4 = "all" | "include" | "exclude";
export type Fields8 = string[];
export type Masked4 = string[];
export type Model13 = string;
export type View16 = string;
export type Items17 = OverrideBatchItem[];
export type SpaceId30 = string;
export type UserId8 = string;
export type DeploymentId9 = string | null;
export type Overrides = DataAccessOverrideOut[];
export type Password = string;
export type Text5 = string;
export type Ambiguous1 = string[];
export type Code34 = string;
export type DisplayName3 = string;
export type Email2 = string;
export type Enabled34 = boolean;
export type Sources2 = string[];
export type UserId9 = string;
export type Found = PersonHit[];
export type Outside = string[];
export type Unknown = string[];
export type CreatedAt33 = string;
export type Error30 = string | null;
export type FinishedAt9 = string | null;
export type Id99 = string;
export type QueuePosition = number | null;
export type Action6 = "try_time_range" | "try_limit" | "try_granularity" | "ask_assistant" | "contact_admin" | "none";
export type Estimated = boolean;
export type Layer = "prepare" | "network" | "platform" | "cube" | "database" | "postprocess" | "render";
export type Node1 = number | null;
export type Rule1 = string;
export type Severity4 = "high" | "medium" | "info";
export type Findings = PerfFinding[];
export type Plan =
  | {
      [k: string]: unknown;
    }[]
  | null;
export type PlanMode = "analyze" | "estimate" | "none";
export type Sql10 = string;
export type Layer1 = "prepare" | "network" | "platform" | "cube" | "database" | "postprocess" | "render";
export type Ms = number | null;
export type Stages = PerfStage[];
export type Status41 = "queued" | "running" | "done" | "failed";
export type Bytes1 = number | null;
export type NetworkMs = number | null;
export type PrepareMs = number | null;
export type RenderMs = number | null;
export type RequestIds = string[];
export type Rows14 = number | null;
export type ReportId = string | null;
export type Source14 = "chart" | "dashboard" | "trial" | "record";
export type TileId = string | null;
export type Bytes2 = number | null;
export type NetworkMs1 = number | null;
export type PrepareMs1 = number | null;
export type RenderMs1 = number | null;
export type RequestIds1 = string[];
export type Rows15 = number | null;
export type RequestId7 = string;
export type Enabled35 = boolean;
export type UpdatedAt27 = string | null;
export type UpdatedBy16 = string;
export type Enabled36 = boolean;
export type ArtifactId3 = string;
export type ChangeId2 = string;
export type ReportId1 = string | null;
export type Source15 = "chart" | "dashboard" | "trial" | "record";
export type SpaceId31 = string;
export type TileId1 = string | null;
export type ActorId9 = string;
export type Findings1 = PerfFinding[];
export type Id100 = number;
export type ModelId10 = string;
export type OccurredAt7 = string;
export type ReportId2 = string | null;
export type RequestId8 = string;
export type RowCount5 = number;
export type Source16 = "chart" | "dashboard" | "trial" | "explore" | "dataapp" | "assistant" | "export" | "api";
export type Stages1 = PerfStage[];
export type Status42 = string;
export type TileId2 = string | null;
export type TotalMs = number;
export type ActorId10 = string;
export type Id101 = number;
export type ModelId11 = string;
export type OccurredAt8 = string;
export type ReportId3 = string | null;
export type RequestId9 = string;
export type RowCount6 = number;
export type Source17 = "chart" | "dashboard" | "trial" | "explore" | "dataapp" | "assistant" | "export" | "api";
export type Status43 = string;
export type TileId3 = string | null;
export type TotalMs1 = number;
export type Items18 = PerfRecordItem[];
export type NextBeforeId1 = number | null;
export type Count5 = number;
export type ModelId12 = string;
export type SlowCount = number;
export type SlowestMs = number;
export type Enabled37 = boolean;
export type EnabledAt = string | null;
export type EnabledBy = string | null;
export type EnabledByName = string | null;
export type Expired2 = boolean;
export type ExpiresAt5 = string | null;
export type ModelId13 = string;
export type Name98 = string;
export type Models5 = PerfWatchOut[];
export type PlatformEnabled = boolean;
export type Enabled38 = boolean;
export type Hours = 1 | 24 | 168;
export type Action7 = string | null;
export type Description34 = string;
export type Id102 = string;
export type Label33 = string;
export type Module1 = string;
export type PlatformRequired = boolean;
export type ResourceKind1 =
  | (
      | "table"
      | "collection"
      | "model"
      | "workflow"
      | "folder"
      | "report"
      | "connection"
      | "credential"
      | "variable_group"
    )
  | null;
export type Capabilities = PermissionCapability[];
export type Key6 = string;
export type Name99 = string;
export type Value5 = string | null;
export type Name100 = string;
export type PolicyId2 = string;
export type Reason13 = string | null;
export type Status44 = "values" | "all" | "unmatched" | "not_member";
export type Values4 = string[];
export type Author2 = string;
export type Description35 = string;
export type Digest = string;
export type Icon4 = string;
export type Label34 = string;
export type Name101 = string;
export type ToolProviders = string[];
export type Unsupported = string[];
export type Version26 = string;
export type AudienceSize = number;
export type Ok7 = boolean;
export type Name102 = string;
export type UserId10 = string;
export type Blocked3 = PortalPerson[];
export type CanGrant = boolean;
export type FileId3 = string;
export type ModelBlocked = PortalPerson[];
export type Models6 = string[];
export type Name103 = string;
export type Reports2 = PortalBlockedReport[];
export type Audience = AudienceEntry[] | null;
export type Id103 = string;
export type Type11 = "everyone" | "role" | "group" | "user";
export type NodeId7 = string | null;
export type ParentId8 = string | null;
export type Code35 = string;
export type FileId4 = string;
export type Kind98 = string;
export type Origin4 = "assistant" | null;
export type Type12 = "report";
export type Id104 = string;
export type Name104 = string;
export type Groups4 = PortalOption[];
export type GroupsEnabled = boolean;
export type People1 = PortalOption[];
export type Roles1 = PortalOption[];
export type CanMaintain = boolean;
export type Audience1 = AudienceEntry[] | null;
export type CreatedAt34 = string;
export type Favorite = boolean;
export type Id105 = string;
export type Kind99 = "section" | "item";
export type Note17 = string;
export type OwnTitle = string;
export type ParentId9 = string | null;
export type Pinned = boolean;
export type Position4 = number;
export type FileId5 = string;
export type Kind100 = string;
export type Live3 = boolean;
export type Name105 = string;
export type OwnerId6 = string;
export type OwnerName2 = string;
export type Shared1 = boolean;
export type UpdatedAt28 = string | null;
export type Revision10 = number;
export type SpaceId32 = string;
export type Title23 = string;
export type Unreachable = number;
export type Nodes2 = PortalNode[];
export type SpaceId33 = string;
export type SpaceName5 = string;
export type Spaces1 = PortalTree[];
export type FolderIds = string[];
export type ParentId10 = string | null;
export type Path18 = string[];
export type SpaceName6 = string;
export type Favorites = PortalHit[];
export type Mine2 = PortalHit[];
export type New1 = PortalHit[];
export type Pinned1 = PortalHit[];
export type Recent1 = PortalHit[];
export type ReportCount = number;
export type SpaceCount = number;
export type CanMaintain1 = boolean;
export type Siblings = PortalNode[];
export type Favorite1 = boolean | null;
export type Pinned2 = boolean | null;
export type ExpectedRevision12 = number;
export type ParentId11 = string | null;
export type Position5 = number;
export type AcceptUnreachable = boolean;
export type Audience2 = AudienceEntry[] | null;
export type CheckOnly = boolean;
export type GrantView = boolean;
export type Kind101 = "section" | "item";
export type Note18 = string;
export type ParentId12 = string | null;
export type Position6 = number | null;
export type Title24 = string;
export type AcceptUnreachable1 = boolean;
export type Audience3 = AudienceEntry[] | null;
export type ExpectedRevision13 = number;
export type GrantView1 = boolean;
export type Inherit3 = boolean;
export type Note19 = string | null;
export type Title25 = string | null;
export type Items19 = PortalHit[];
export type Sections = PortalHit[];
export type Column10 = string;
export type Operator2 =
  "eq" | "ne" | "in" | "not_in" | "gt" | "gte" | "lt" | "lte" | "between" | "like" | "is_null" | "not_null";
export type Values5 = string[];
export type Filters2 = ColumnCondition[];
export type Column11 = string;
export type Filters3 = ColumnCondition[];
export type Limit3 = number;
export type Search = string;
export type ClientId10 = string;
export type DisplayName4 = string;
export type Icon5 = string;
export type Id106 = string;
export type Inapp1 = string;
export type BytesReclaimable = number;
export type Deleted = string[];
export type DryRun = boolean;
export type BytesReclaimable1 = number;
export type BytesTotal = number;
export type Reason14 = string;
export type VersionId5 = string;
export type Versions4 = PurgedVersion[];
export type ActorId11 = string | null;
export type Dimensions3 = string[];
export type DurationMs6 = number;
export type Error31 = string | null;
export type Id107 = number;
export type Instance5 = string | null;
export type Kind102 = string;
export type Metrics1 = string[];
export type ModelId14 = string | null;
export type OccurredAt9 = string;
export type RowCount7 = number;
export type Status45 = string;
export type Items20 = QueryLogItem[];
export type NextBeforeId2 = number | null;
export type Label35 = string;
export type Name106 = string;
export type Role6 = "metric" | "dimension";
export type Type13 = string;
export type Columns9 = Column12[];
export type EngineVersion = string | null;
export type ExecutionTimeMs = number;
export type NextCursor3 = string | null;
export type Rows16 = unknown[][];
export type SemanticRevision1 = string | null;
export type Version27 = string;
export type DeletedAt1 = string;
export type Error32 = string;
export type ExpiresAt6 = string;
export type Id108 = string;
export type Kind103 = string;
export type Name107 = string;
export type ResourceId3 = string;
export type SpaceId34 = string | null;
export type Created1 = boolean;
export type Added1 = string[];
export type Changed4 = string[];
export type Removed1 = string[];
export type ProviderId3 = string;
export type Tools2 = ToolSpec[];
export type Version28 = number;
export type SourceFileId1 = string;
export type SourceSpaceId1 = string;
export type KeepBoth2 = boolean;
export type Name108 = string;
export type ParentId13 = string | null;
export type SourceFileId2 = string;
export type SourceSpaceId2 = string;
export type ChartType1 = string | null;
export type CreatedAt35 = string;
export type CreatedBy24 = string;
export type CreatedByName9 = string | null;
export type DeletedAt2 = string | null;
export type DimensionCount1 = number | null;
export type ExpiresAt7 = string | null;
export type Id109 = string;
export type Kind104 = "folder" | "graphic" | "perspective" | "chart" | "dashboard" | "dataapp";
export type LatestVersion3 = number;
export type MetricCount1 = number | null;
export type Name109 = string;
export type ParentId14 = string | null;
export type Path19 = string;
export type PublishedVersion1 = number | null;
export type References2 = LibraryReference[];
export type Revision11 = number;
export type ShareCount1 = number | null;
export type SourceFileId3 = string | null;
export type SpaceId35 = string;
export type TileCount1 = number | null;
export type TrashRootId1 = string | null;
export type UpdatedAt29 = string;
export type UpdatedBy17 = string;
export type UpdatedByName2 = string | null;
export type AllowCopy = boolean;
export type RecipientUserId = string | null;
export type TargetOwnerId = string;
export type TargetSpaceId = string;
export type TargetSpaceName = string;
export type AllowCopy1 = boolean;
export type ExpectedRevision14 = number;
export type RecipientUserId1 = string | null;
export type TargetSpaceId1 = string | null;
export type ActorId12 = string;
export type ReportVersionActorName = string | null;
export type CreatedAt36 = string;
export type Note20 = string;
export type Reason15 = "save" | "publish" | "restore";
export type Version29 = number;
export type ActorId13 = string;
export type ReportVersionActorName1 = string | null;
export type CreatedAt37 = string;
export type Note21 = string;
export type Reason16 = "save" | "publish" | "restore";
export type Version30 = number;
export type Channel1 = "app" | "embed";
export type ParentOrigin1 = string;
export type Referrer1 = string;
export type ShareId1 = string | null;
export type AllowedActions = (
  | "view"
  | "use"
  | "preview"
  | "edit"
  | "delete"
  | "publish"
  | "share"
  | "copy"
  | "export"
  | "manage"
  | "run"
  | "schedule"
  | "reveal"
  | "audit"
)[];
export type DisabledActions = (
  | "view"
  | "use"
  | "preview"
  | "edit"
  | "delete"
  | "publish"
  | "share"
  | "copy"
  | "export"
  | "manage"
  | "run"
  | "schedule"
  | "reveal"
  | "audit"
)[];
export type Explanation1 = PermissionExplanation[];
export type Name110 = string;
export type SubjectId1 = string;
export type SubjectType1 = "user" | "group";
export type GrantSubjects = GrantSubject[];
export type GrantableActions = (
  | "view"
  | "use"
  | "preview"
  | "edit"
  | "delete"
  | "publish"
  | "share"
  | "copy"
  | "export"
  | "manage"
  | "run"
  | "schedule"
  | "reveal"
  | "audit"
)[];
export type Grants = ResourceGrant[];
export type Inherit4 = boolean;
export type Actions3 = (
  | "view"
  | "use"
  | "preview"
  | "edit"
  | "delete"
  | "publish"
  | "share"
  | "copy"
  | "export"
  | "manage"
  | "run"
  | "schedule"
  | "reveal"
  | "audit"
)[];
export type ApplyTo2 = "self" | "self_and_descendants" | "descendants";
export type Effect2 = "allow" | "deny";
export type SourceId1 = string;
export type SourceName = string;
export type SubjectId2 = string;
export type SubjectName = string;
export type SubjectType2 = "user" | "group";
export type InheritedGrants = InheritedResourceGrant[];
export type Kind105 =
  "table" | "collection" | "model" | "workflow" | "folder" | "report" | "connection" | "credential" | "variable_group";
export type PlatformRequiredActions1 = (
  | "view"
  | "use"
  | "preview"
  | "edit"
  | "delete"
  | "publish"
  | "share"
  | "copy"
  | "export"
  | "manage"
  | "run"
  | "schedule"
  | "reveal"
  | "audit"
)[];
export type ResourceId4 = string;
export type Revision12 = number;
export type SpaceId36 = string;
export type SwitchableActions = (
  | "view"
  | "use"
  | "preview"
  | "edit"
  | "delete"
  | "publish"
  | "share"
  | "copy"
  | "export"
  | "manage"
  | "run"
  | "schedule"
  | "reveal"
  | "audit"
)[];
export type ExpectedRevision15 = number;
export type Grants1 = ResourceGrant[];
export type Inherit5 = boolean;
export type Id110 = string;
export type Inherit6 = boolean;
export type Kind106 =
  "table" | "collection" | "model" | "workflow" | "folder" | "report" | "connection" | "credential" | "variable_group";
export type Name111 = string;
export type ParentId15 = string | null;
export type ParentKind1 = "folder" | null;
export type Permissions2 = (
  | "view"
  | "use"
  | "preview"
  | "edit"
  | "delete"
  | "publish"
  | "share"
  | "copy"
  | "export"
  | "manage"
  | "run"
  | "schedule"
  | "reveal"
  | "audit"
)[];
export type PlatformRequiredActions2 = (
  | "view"
  | "use"
  | "preview"
  | "edit"
  | "delete"
  | "publish"
  | "share"
  | "copy"
  | "export"
  | "manage"
  | "run"
  | "schedule"
  | "reveal"
  | "audit"
)[];
export type Shared2 = boolean;
export type SourceSpaceId3 = string | null;
export type SpaceId37 = string;
export type Items21 = ResourceSummary[];
export type AllowedActions1 = (
  | "view"
  | "use"
  | "preview"
  | "edit"
  | "delete"
  | "publish"
  | "share"
  | "copy"
  | "export"
  | "manage"
  | "run"
  | "schedule"
  | "reveal"
  | "audit"
)[];
export type DisplayName5 = string;
export type Explanation2 = PermissionExplanation[];
export type IsOwner = boolean;
export type UserId11 = string;
export type Items22 = ResourcePersonAccess[];
export type Kind107 =
  "table" | "collection" | "model" | "workflow" | "folder" | "report" | "connection" | "credential" | "variable_group";
export type ResourceId5 = string;
export type Revision13 = number;
export type SpaceId38 = string;
export type Total11 = number;
export type DisabledActions1 = (
  | "view"
  | "use"
  | "preview"
  | "edit"
  | "delete"
  | "publish"
  | "share"
  | "copy"
  | "export"
  | "manage"
  | "run"
  | "schedule"
  | "reveal"
  | "audit"
)[];
export type ExpectedRevision16 = number;
export type Actions4 = string[];
export type Description36 = string;
export type ExpectedRevision17 = number;
export type Name112 = string;
export type DatasetId3 = string;
export type ExpectedRevision18 = number;
export type Name113 = string;
export type SpaceId39 = string | null;
export type UnrestrictedMembers = PolicyMember[] | null;
export type UserColumn = string;
export type UserMatch2 = string | null;
export type ValueColumn = string;
export type Id111 = string;
export type IsDefault3 = boolean;
export type Name114 = string;
export type CreatedAt38 = string;
export type Rows17 = number | null;
export type Source18 = string | null;
export type VersionId6 = string;
export type DatasetId4 = string;
export type DatasetName = string;
export type Id112 = string;
export type Name115 = string;
export type OwnerDatasetId1 = string | null;
export type Revision14 = number;
export type SpaceId40 = string | null;
export type UnrestrictedMembers1 = PolicyMember[];
export type UpdatedBy18 = string;
export type UsedBy1 = string[];
export type Id113 = string;
export type Live4 = boolean;
export type Member9 = string;
export type Name116 = string;
export type UsedByDetail = RowPolicyUsage[];
export type UserColumn1 = string;
export type UserMatch3 = string;
export type ValueColumn1 = string;
export type EffectiveRows = number;
export type Client = boolean;
export type Code36 = string;
export type Email3 = string;
export type Id114 = string;
export type Member10 = boolean;
export type Name117 = string;
export type Values6 = string[];
export type Matched1 = MatchedPerson[];
export type NotMembers = string[];
export type NotMembersTotal = number;
export type People2 = number;
export type Problem1 = string | null;
export type Rows18 = number;
export type Reason17 = "no_account" | "ambiguous_name" | "blank" | "conflict" | "duplicate";
export type Row = number;
export type User2 = string;
export type Value6 = string;
export type Unmatched1 = UnmatchedRow[];
export type FirstRow = number;
export type Reason18 = "no_account" | "ambiguous_name" | "blank" | "conflict" | "duplicate";
export type Rows19 = number;
export type User3 = string;
export type Values7 = string[];
export type UnmatchedPeople = UnmatchedPerson[];
export type UnmatchedPeopleTotal = number;
export type UnmatchedTotal = number;
export type VersionId7 = string | null;
export type DatasetId5 = string;
export type ExpectedRevision19 = number;
export type Name118 = string;
export type UnrestrictedMembers2 = PolicyMember[] | null;
export type UserColumn2 = string;
export type UserMatch4 = string | null;
export type ValueColumn2 = string;
export type Label36 = string | null;
export type NodeId8 = string | null;
export type Type14 = "node_started" | "node_finished" | "done";
export type ActorId14 = string;
export type ActorName5 = string;
export type CancelRequested2 = boolean;
export type ClaimedAt = string | null;
export type DeadlineAt = string | null;
export type Error33 = string | null;
export type FinishedAt10 = string | null;
export type HeartbeatAt1 = string | null;
export type Id115 = string;
export type Lane1 = string;
export type NextCheckAt = string | null;
export type DurationMs7 = number;
export type Error34 = string | null;
export type Kind108 = string;
export type Label37 = string;
export type NodeId9 = string;
export type Note22 = string;
export type RowCount8 = number | null;
export type Sample3 = {
  [k: string]: unknown;
}[];
export type Status46 = string;
export type Nodes3 = NodeRunRecord[];
export type RequestIp = string | null;
export type RequestUserAgent = string | null;
export type RowsWritten2 = number;
export type StartedAt8 = string;
export type Status47 = string;
export type TriggerType1 = string;
export type UntilNode = string | null;
export type Version31 = number;
export type VersionId8 = string | null;
export type WorkerId1 = string | null;
export type WorkflowId2 = string;
export type Draft1 = boolean;
export type Until1 = string | null;
export type Ok8 = boolean;
export type Reason19 = string;
export type RuntimeReady = boolean;
export type RuntimeVersion = string;
export type IsDefault4 = boolean;
export type Name119 = string;
export type DatasetId6 = string | null;
export type UnrestrictedMembers3 = PolicyMember[] | null;
export type UserColumn3 = string | null;
export type UserMatch5 = string | null;
export type ValueColumn3 = string | null;
export type Code37 = string;
export type Description37 = string;
export type MemoryMb3 = number;
export type Name120 = string;
export type TimeoutSeconds5 = number;
export type ColumnMode = "all" | "include" | "exclude";
export type Columns10 = string[];
export type Filters4 = ColumnCondition[];
export type KnownColumns = string[];
export type Limit4 = number | null;
export type Offset4 = number;
export type Column13 = string;
export type Direction1 = "asc" | "desc";
export type OrderBy = SortColumn[];
export type SchemaName3 = string;
export type Table4 = string;
export type IsMeasure = boolean;
export type Label38 = string;
export type Name121 = string;
export type Type15 = "string" | "integer" | "decimal" | "boolean" | "date" | "timestamp";
export type Columns11 = ColumnDescription[];
export type DatasetId7 = string;
export type DatasetId8 = string;
export type Hierarchical = boolean;
export type Label39 = string;
export type Name122 = string;
export type Type16 = "string" | "integer" | "decimal" | "boolean" | "date" | "timestamp";
export type Dimensions4 = DimensionDescription[];
export type Metrics2 = string[];
export type Name123 = string;
export type SourceId2 = string;
export type Facts = FactDescription[];
export type ExpectedRevision20 = number;
export type Code38 = string;
export type Message23 = string;
export type Path20 = string[];
export type Severity5 = "error" | "warning" | "info";
export type Issues8 = SemanticModelIssue[];
export type CollectionId7 = string | null;
export type Columns12 = DatasetColumn[];
export type DatasetId9 = string | null;
export type DefinitionRevision4 = number | null;
export type PrimaryKey1 = string[];
export type RegistrationId = string | null;
export type SchemaName4 = string;
export type Sql11 = string | null;
export type Table5 = string | null;
export type TableId9 = string | null;
export type Version32 = string | null;
export type SpaceId41 = string | null;
export type Collections = string[];
export type Description38 = string;
export type FolderId2 = string | null;
export type Id116 = string;
export type Height = number | null;
export type Role7 = string;
export type Width1 = number | null;
export type X1 = number;
export type Y1 = number;
export type Name124 = string;
export type SpaceId42 = string | null;
export type Timezone5 = string;
export type ViewGroups = {
  [k: string]: ViewGrant[];
} | null;
export type Excludes = string[];
export type Group2 = string;
export type Includes = string[] | "*";
export type Masked5 = string[];
export type Name125 = string;
export type ArtifactId4 = string;
export type Description39 = string;
export type HiddenViews1 = number;
export type Id117 = string;
export type Members6 = PublishedSemanticView[];
export type Name126 = string;
export type ReleaseId5 = string;
export type SemanticRevision2 = string;
export type SnapshotSetId4 = string | null;
export type SpaceId43 = string | null;
export type SpaceName7 = string | null;
export type Timezone6 = string;
export type Views12 = string[];
export type Content2 = string;
export type X2 = number;
export type Y2 = number;
export type AuthorId = string;
export type AuthorName = string;
export type Content3 = string;
export type Id118 = string;
export type ModelId15 = string;
export type Revision15 = number;
export type UpdatedAt30 = string;
export type X3 = number;
export type Y3 = number;
export type Content4 = string;
export type ExpectedRevision21 = number;
export type X4 = number;
export type Y4 = number;
export type ArtifactId5 = string;
export type ModelId16 = string;
export type ModelKey1 = string;
export type PublishedAt2 = string;
export type ReleaseId6 = string;
export type SemanticRevision3 = string;
export type SnapshotSetId5 = string;
export type DatasetId10 = string;
export type SnapshotId = string | null;
export type Version33 = string;
export type Timezone7 = string;
export type CurrentSnapshotSetId = string | null;
export type PublishedArtifactId = string | null;
export type PublishedModelKey = string | null;
export type PublishedReleaseId = string | null;
export type PublishedRevision2 = string | null;
export type Revision16 = number;
export type UpdatedAt31 = string;
export type ExpectedRevision22 = number;
export type ArtifactId6 = string;
export type ModelKey2 = string;
export type SemanticRevision4 = string;
export type SnapshotSetId6 = string;
export type Timezone8 = string;
export type Current6 = string;
export type Previous1 = string;
export type Choices1 = string[];
export type Default2 = string | null;
export type Group3 = "cube" | "cube-refresh-worker" | "pg" | "cubestore" | "platform";
export type Key7 = string;
export type Kind109 = "int" | "float" | "bool" | "enum" | "duration" | "size";
export type Maximum1 = number | null;
export type Minimum1 = number | null;
export type Restart = boolean;
export type Units = string[];
export type Catalog = ParamSpec[];
export type Revision17 = number;
export type UpdatedAt32 = string | null;
export type UpdatedBy19 = string;
export type Version34 = string;
export type Choices2 = string[];
export type Default3 = string | null;
export type Group4 = "cube" | "cube-refresh-worker" | "pg" | "cubestore" | "platform";
export type Key8 = string;
export type Kind110 = "int" | "float" | "bool" | "enum" | "duration" | "size";
export type Maximum2 = number | null;
export type Minimum2 = number | null;
export type Restart1 = boolean;
export type Units1 = string[];
export type Added2 = string[];
export type Checked5 = boolean;
export type CheckedAt2 = string | null;
export type Error35 = string;
export type Missing1 = string[];
export type OutboundBlocked2 = boolean;
export type Services = ("cube" | "cube-refresh-worker" | "cubestore")[];
export type Clear = string[];
export type ExpectedRevision23 = number;
export type Fallback2 = boolean;
export type Generation3 = number;
export type Online2 = boolean;
export type PendingRestart = boolean;
export type ReportedAt = string | null;
export type RunningGeneration2 = number | null;
export type Service4 = string;
export type StartedAt9 = string | null;
export type Fallback3 = boolean;
export type Generation4 = number;
export type Online3 = boolean;
export type PendingRestart1 = boolean;
export type ReportedAt1 = string | null;
export type RunningGeneration3 = number | null;
export type Service5 = string;
export type StartedAt10 = string | null;
export type Services1 = ServiceStatus1[];
export type SessionIdleDays = number;
export type SessionMaxDays = number | null;
export type UpdatedAt33 = string | null;
export type UpdatedBy20 = string;
export type SessionIdleDays1 = number;
export type SessionMaxDays1 = number | null;
export type AllowCopy2 = boolean;
export type SourceOwnerId = string;
export type SourceSpaceName = string;
export type Columns13 = DatasetColumn[];
export type Name127 = string;
export type RowCount9 = number;
export type Rows20 = {
  [k: string]: unknown;
}[];
export type Email4 = string;
export type Locale1 = string;
export type TurnstileToken = string;
export type DomainRestricted = boolean;
export type Domains1 = string[];
export type Enabled39 = boolean;
export type LegalReconsent = boolean;
export type LlmDailyTokens = number | null;
export type LlmTotalDailyTokens = number | null;
export type TurnstileEnabled = boolean;
export type TurnstileSecret = string | null;
export type TurnstileSecretSet = boolean;
export type TurnstileSiteKey = string;
export type UpdatedAt34 = string | null;
export type UpdatedBy21 = string;
export type DomainRestricted1 = boolean;
export type Domains2 = string[];
export type Enabled40 = boolean;
export type LegalReconsent1 = boolean;
export type LlmDailyTokens1 = number | null;
export type LlmTotalDailyTokens1 = number | null;
export type TurnstileEnabled1 = boolean;
export type TurnstileSecret1 = string | null;
export type TurnstileSiteKey1 = string;
export type AcceptLegal = boolean;
export type Code39 = string;
export type DisplayName6 = string;
export type Email5 = string;
export type Locale2 = string;
export type Password1 = string;
export type TurnstileToken1 = string;
export type Enabled41 = boolean;
export type DisplayName7 = string;
export type Icon6 = string;
export type Id119 = string;
export type Providers = SignupProvider[];
export type TurnstileSiteKey2 = string;
export type CanCreateTeam = boolean;
export type AllTables1 = boolean;
export type ConnectionId2 = string;
export type DirectQuery1 = boolean;
export type Excluded1 = ConnectionTableRef[];
export type Id120 = string;
export type Kind111 =
  | "postgresql"
  | "mysql"
  | "oracle"
  | "sqlserver"
  | "kingbase"
  | "tidb"
  | "clickhouse"
  | "doris"
  | "starrocks"
  | "duckdb"
  | "hive"
  | "spark"
  | "impala";
export type Name128 = string;
export type PreviewAll = boolean;
export type Shared3 = boolean;
export type SourceSpaceId4 = string;
export type Tables8 = ConnectionTableScope[];
export type Code40 = string | null;
export type Kind112 = "team";
export type Name129 = string;
export type RequestId10 = string | null;
export type Code41 = string;
export type Description42 = string;
export type Id121 = string;
export type Kind113 = string;
export type Name130 = string;
export type SpaceId44 = string | null;
export type ConfirmationName = string;
export type ExpectedRevision24 = number;
export type Count6 = number;
export type Kind114 = string;
export type Archived = boolean;
export type Blockers6 = SpaceDeletionBlocker[];
export type CanDelete = boolean;
export type Name131 = string;
export type Revision18 = number;
export type SpaceId45 = string;
export type Department1 = string;
export type Email6 = string;
export type Id122 = string;
export type JobTitle1 = string;
export type Name132 = string;
export type ProviderId4 = string;
export type ProviderName = string;
export type Id123 = string;
export type Kind115 = "entra" | "feishu";
export type Name133 = string;
export type Description43 = string;
export type Description44 = string;
export type Id124 = string;
export type MemberCount = number;
export type MembersSyncedAt = string | null;
export type Name134 = string;
export type ProviderId5 = string;
export type ProviderLabel = string;
export type Id125 = string;
export type MemberIds2 = string[];
export type Name135 = string;
export type Revision19 = number;
export type RoleIds2 = string[];
export type SyncedMemberIds = string[];
export type Actions5 = string[];
export type Code42 = string;
export type DisplayName8 = string;
export type Email7 = string;
export type Enabled42 = boolean;
export type GroupIds1 = string[];
export type IsOwner1 = boolean;
export type LegacyActions = string[];
export type RoleIds3 = string[];
export type Sources4 = string[];
export type UserId12 = string;
export type Actions6 = (
  | "members.manage"
  | "connections.use"
  | "connections.share"
  | "folders.manage"
  | "reports.edit"
  | "reports.publish"
  | "rowpolicy.manage"
  | "rowpolicy.bind"
  | "alerts.edit"
)[];
export type RoleIds4 = string[] | null;
export type Actions7 = (
  | "members.manage"
  | "connections.use"
  | "connections.share"
  | "folders.manage"
  | "reports.edit"
  | "reports.publish"
  | "rowpolicy.manage"
  | "rowpolicy.bind"
  | "alerts.edit"
)[];
export type DirectoryGroups = string[];
export type Id126 = string;
export type ProviderId6 = string;
export type DirectoryPeople = DirectoryPick[];
export type People3 = string[];
export type RoleIds5 = string[];
export type Added3 = SpaceMemberOut[];
export type Ambiguous2 = string[];
export type Existing = string[];
export type NotFound = string[];
export type Provisioned = string[];
export type WithoutAccount1 = number;
export type Archived1 = boolean | null;
export type Code43 = string | null;
export type ExpectedRevision25 = number;
export type Name136 = string | null;
export type DisplayName9 = string;
export type UserId13 = string;
export type AccessGroups = NamedRef[];
export type Keys = PersonKeyValue[];
export type UnrestrictedRules = NamedRef[];
export type Email8 = string;
export type Groups5 = NamedRef[];
export type Member11 = boolean;
export type Owner = boolean;
export type Roles2 = NamedRef[];
export type SsoGroups = string[];
export type Commit5 = string | null;
export type Content5 = string;
export type Truncated8 = boolean;
export type Actions8 = string[];
export type Description45 = string;
export type Id127 = string;
export type Name137 = string;
export type Revision20 = number;
export type System = string | null;
export type Archived2 = boolean;
export type Code44 = string;
export type Demo = boolean;
export type Id128 = string;
export type Kind116 = "personal" | "team";
export type MemberCount1 = number | null;
export type Name138 = string;
export type OwnerId7 = string;
export type OwnerName3 = string;
export type Permissions3 = string[];
export type ResourceCount = number | null;
export type Revision21 = number;
export type TenantId5 = string;
export type ViaAdmin = boolean;
export type ExpectedRevision26 = number;
export type NewOwnerId = string;
export type Reason20 = string;
export type Total12 = number;
export type ConnectionId3 = string | null;
export type DurationMs8 = number | null;
export type Error36 = string | null;
export type ExecutedAt = string;
export type Id129 = string;
export type RowCount10 = number | null;
export type SourceKind1 = ("platform" | "connection") | null;
export type Sql12 = string;
export type Status48 = "success" | "failed";
export type VersionSpec = string | null;
export type ConnectionId4 = string | null;
export type Limit5 = number;
export type SchemaName5 = string;
export type Sources5 = ExternalSource[];
export type Sql13 = string;
export type Version35 = string | null;
export type Columns14 = Column12[];
export type DurationMs9 = number;
export type RowCount11 = number;
export type Rows21 = unknown[][];
export type Truncated9 = boolean;
export type Description46 = string;
export type Label40 = string;
export type Name139 = string;
export type Type17 = string;
export type Columns15 = SqlColumn[];
export type ConflictWith = string[];
export type Database = string;
export type Label41 = string;
export type Name140 = string;
export type SourceId3 = string;
export type Datasets = SqlDataset[];
export type Error37 = string | null;
export type Ok9 = boolean;
export type IncludeAdmins = string[];
export type PendingIds = string[];
export type Bound1 = number;
export type Skipped4 = number;
export type Code45 = string;
export type DisplayName10 = string;
export type Email9 = string;
export type Id130 = string;
export type Role8 = string;
export type Admin = boolean;
export type DisplayName11 = string;
export type MatchValue = string;
export type PendingId = string;
export type ProviderId7 = string;
export type UserId14 = string;
export type Attempts1 = number;
export type Candidates = SsoPendingCandidate[];
export type CreatedAt39 = string;
export type DisplayName12 = string;
export type Email10 = string;
export type Id131 = string;
export type MatchValue1 = string;
export type Message24 = string;
export type ProviderId8 = string;
export type ProviderName1 = string;
export type Reason21 = string;
export type Status49 = "pending" | "bound" | "created" | "ignored";
export type Subject = string;
export type TenantId6 = string;
export type UpdatedAt35 = string;
export type Enabled43 = boolean;
export type Kind117 = string;
export type Label42 = string;
export type Note23 = string;
export type BytesTotal1 = number;
export type CurrentVersion1 = string | null;
export type Id132 = string;
export type Name141 = string;
export type Rows22 = number;
export type Table6 = string;
export type VersionCount = number;
export type Backend = string;
export type BackendLabel = string;
export type Backends = StorageBackend[];
export type BytesTotal2 = number;
export type DataRoot = string;
export type DatasetCount = number;
export type Datasets1 = StorageDataset[];
export type Engine = string;
export type VersionCount1 = number;
export type Writable = boolean;
export type PersonalTableRowsMax = number;
export type PersonalTablesMax = number;
export type PersonalTableRowsMax1 = number;
export type PersonalTablesMax1 = number;
export type DatasetId11 = string;
export type Error38 = string | null;
export type FinishedAt11 = string | null;
export type Id133 = string;
export type RowsFetched = number;
export type RowsWritten3 = number;
export type SourceId4 = string;
export type StartedAt11 = string;
export type Status50 = string;
export type TriggerType2 = string;
export type VersionId9 = string | null;
export type CustomVersion = string | null;
export type Logo = "comb" | "seal" | "shuzi" | "custom";
export type UpdatedAt36 = string | null;
export type Logo1 = "comb" | "seal" | "shuzi" | "custom";
export type Timezone9 = string;
export type UpdatedAt37 = string | null;
export type UpdatedBy22 = string;
export type Timezone10 = string;
export type Timezone11 = string;
/**
 * 镜像构建时间（UTC，ISO 8601），没有就空
 */
export type BuiltAt = string;
/**
 * 完整提交号；空 = 不是用发布脚本构建的（开发栈、在部署机上直接构建）
 */
export type Revision22 = string;
/**
 * 这个提交的 v 开头 git 标签（如 v1.2.0），没有就空
 */
export type Version36 = string;
export type Comment5 = string;
export type Name142 = string;
export type Nullable1 = boolean;
export type Type18 = string;
export type Columns16 = ColumnRef[];
export type Sample4 = {
  [k: string]: unknown;
}[];
export type SampleError = string;
export type Comment6 = string;
export type Kind118 = "table" | "view";
export type Name143 = string;
export type RowEstimate = number | null;
export type SchemaName6 = string;
export type SizeBytes2 = number | null;
export type TotalRows1 = number;
export type Truncated10 = boolean;
export type Columns17 = ColumnRef[];
export type Rows23 = {
  [k: string]: unknown;
}[];
export type Sql14 = string;
export type Truncated11 = boolean;
export type Description47 = string;
export type Distinct2 = number;
export type Examples = (string | boolean | null)[];
export type Label43 = string;
export type Max = string | boolean | null;
export type Min = string | boolean | null;
export type Name144 = string;
export type Nulls1 = number;
export type PhysicalType = string;
export type Type19 = string;
export type Unique = boolean;
export type Columns18 = TableProfileColumn[];
export type Description48 = string;
export type KeyCandidates = string[];
export type Knowledge1 = string;
export type Name145 = string;
export type Rows24 = number;
export type Table7 = string;
export type Version37 = string;
export type Cursor2 = string | null;
export type DatasetId12 = string;
export type Limit6 = number;
export type ReportId4 = string | null;
export type Version38 = string | null;
export type After = string[];
export type Key9 = string;
export type Kind119 = "dataset" | "check" | "models" | "environment" | "workflow";
export type Reason22 = string | null;
export type Tables9 = string[];
export type TargetId = string | null;
export type Cycle = string[];
export type Nodes4 = TaskPlanNode[];
export type Notes1 = string[];
export type UncheckedUpstreams = string[];
export type Watch = string[];
export type After1 = string[];
export type CollectionId8 = string;
export type Tables10 = string[];
export type WithUpstream = boolean;
export type ActorId15 = string;
export type CancelRequested3 = boolean;
export type CreatedAt40 = string;
export type FinishedAt12 = string | null;
export type Id134 = string;
export type Kind120 = "dataset" | "environment" | "workflow";
export type Reason23 = string | null;
export type RetryIntervalSeconds = number;
export type RetryMax = number;
export type RetryOf2 = string | null;
export type ScheduleId2 = string | null;
export type ScheduledFor = string | null;
export type SpaceId46 = string | null;
export type StartedAt12 = string | null;
export type Status51 = "queued" | "running" | "succeeded" | "failed" | "skipped" | "missed" | "cancelled";
export type TargetId1 = string;
export type TimeoutSeconds6 = number;
export type Trigger2 = "schedule" | "manual" | "upstream" | "retry" | "catchup";
export type ActorId16 = string;
export type CancelRequested4 = boolean;
export type CreatedAt41 = string;
export type CreatedAt42 = string;
export type Id135 = number;
export type Level6 = "info" | "warning" | "error";
export type Message25 = string;
export type NodeKey = string | null;
export type Events = TaskRunEvent[];
export type FinishedAt13 = string | null;
export type Id136 = string;
export type Kind121 = "dataset" | "environment" | "workflow";
export type After2 = string[];
export type Attempt1 = number;
export type Error39 = string | null;
export type FinishedAt14 = string | null;
export type JobId6 = string | null;
export type Key10 = string;
export type Kind122 = "dataset" | "check" | "models" | "environment" | "workflow";
export type NextAttemptAt1 = string | null;
export type StartedAt13 = string | null;
export type Status52 = "pending" | "waiting" | "running" | "succeeded" | "failed" | "blocked" | "skipped";
export type TargetId2 = string | null;
export type Nodes5 = TaskRunNode[];
export type Reason24 = string | null;
export type RetryIntervalSeconds1 = number;
export type RetryMax1 = number;
export type RetryOf3 = string | null;
export type ScheduleId3 = string | null;
export type ScheduledFor1 = string | null;
export type SpaceId47 = string | null;
export type StartedAt14 = string | null;
export type Status53 = "queued" | "running" | "succeeded" | "failed" | "skipped" | "missed" | "cancelled";
export type TargetId3 = string;
export type TimeoutSeconds7 = number;
export type Trigger3 = "schedule" | "manual" | "upstream" | "retry" | "catchup";
export type Items23 = TaskRun[];
export type NextCursor4 = string | null;
export type After3 = string[];
export type ChannelIds = string[];
export type ConsecutiveSkips = number;
export type CreatedAt43 = string;
export type CreatedBy25 = string;
export type Cron2 = string;
export type DataAsOf = string | null;
export type Enabled44 = boolean;
export type Id137 = string;
export type Kind123 = "dataset" | "environment";
export type LastFinishedAt = string | null;
export type LastRunId = string | null;
export type LastStatus1 = ("queued" | "running" | "succeeded" | "failed" | "skipped" | "missed" | "cancelled") | null;
export type MinIntervalSeconds = number;
export type NextFireAt1 = string | null;
export type RetryIntervalSeconds2 = number;
export type RetryMax2 = number;
export type SpaceId48 = string | null;
export type StaleAfterHours = number | null;
export type Tables11 = string[];
export type TargetId4 = string;
export type TimeoutSeconds8 = number;
export type Timezone12 = string;
export type TriggerMode = "cron" | "upstream";
export type UpdatedAt38 = string;
export type UpdatedBy23 = string;
export type WithUpstream1 = boolean;
export type After4 = string[];
export type ChannelIds1 = string[];
export type Cron3 = string;
export type Enabled45 = boolean;
export type MinIntervalSeconds1 = number;
export type RetryIntervalSeconds3 = number;
export type RetryMax3 = number;
export type StaleAfterHours1 = number | null;
export type Tables12 = string[];
export type TimeoutSeconds9 = number;
export type Timezone13 = string;
export type TriggerMode1 = "cron" | "upstream";
export type WithUpstream2 = boolean;
export type AccessToken = string;
export type ExpiresIn = number;
export type RefreshToken = string | null;
export type TokenType = string;
export type DurationMs10 = number;
export type Error40 = string;
export type Logs = string[];
export type Ok10 = boolean;
export type Rows25 = {
  [k: string]: unknown;
}[];
export type ToolName1 = string;
export type Version39 = number;
export type Mode10 = "sql" | "steps";
export type Sql15 = string;
export type Column14 = string;
export type Type20 = "string" | "integer" | "decimal" | "boolean" | "date" | "timestamp";
export type Casts = ColumnCast[];
export type Column15 = string;
export type ColumnMode1 = "all" | "include" | "exclude";
export type Columns19 = string[];
export type Enabled46 = boolean;
export type Expression1 = string;
export type Filters5 = ColumnCondition[];
export type How = "inner" | "left" | "right" | "full";
export type Input1 = string;
export type Kind124 =
  | "source"
  | "filter"
  | "distinct"
  | "sort"
  | "slice"
  | "select"
  | "rename"
  | "cast"
  | "compute"
  | "aggregate"
  | "join"
  | "union";
export type Limit7 = number | null;
export type Alias6 = string;
export type Column16 = string;
export type Func = "count" | "count_distinct" | "sum" | "avg" | "min" | "max";
export type Measures3 = Aggregation[];
export type Offset5 = number;
export type Left = string;
export type Right = string;
export type On = JoinKey[];
export type OrderBy1 = SortColumn[];
export type Source19 = string;
export type Target1 = string;
export type Rules2 = RenameRule[];
export type SetOp = "union" | "intersect" | "except";
export type Steps2 = TransformStep[];
export type Description49 = string;
export type Field4 = string | null;
export type Kind125 = "atomic" | "derived" | "composite" | "custom";
export type Member12 = string;
export type MemberLineage3 = string;
export type ModelId17 = string;
export type ModelName8 = string;
export type Title26 = string;
export type Unit7 = string;
export type View17 = string | null;
export type Columns20 = DatasetColumn[];
export type DatasetId13 = string;
export type Existing1 = boolean;
export type Mode11 = string;
export type Name146 = string;
export type PrimaryKey2 = string[];
export type Sheet1 = string;
export type SpaceId49 = string | null;
export type Table8 = string;
export type Added5 = number;
export type AddedRows = {
  [k: string]: unknown;
}[];
export type Changed5 = number;
export type ChangedKeys = string[];
export type ChangedRows = ChangedRow[];
export type ConflictingKeys = number;
export type DuplicateKeys = number;
export type Removed2 = number;
export type RemovedRows = {
  [k: string]: unknown;
}[];
export type Truncated12 = boolean;
export type Mode12 = "full" | "incremental";
export type Source20 = string;
export type Target2 = string;
export type DatasetId14 = string;
export type Error41 = string | null;
export type JobId7 = string;
export type RowsWritten4 = number;
export type Status54 = string;
export type VersionId10 = string | null;
export type FileName = string;
export type Sheets = SheetPreview[];
export type Size2 = number;
export type Code46 = string;
export type DisplayName13 = string;
export type Email11 = string;
export type Password2 = string;
export type Remark = string;
export type Role9 = "admin" | "viewer";
export type Email12 = string;
export type Icon7 = string;
export type Id138 = string;
export type Issuer4 = string;
export type LinkedAt = string | null;
export type ProviderId9 = string;
export type ProviderLabel1 = string;
export type Subject1 = string;
export type KeyId = string;
export type Name147 = string;
export type Source21 = string;
export type Value7 = string;
export type Sources6 = UserKeySource[];
export type State10 = "ok" | "none" | "conflict" | "duplicate";
export type Value8 = string | null;
export type Value9 = string | null;
export type Ids = string[];
export type Code47 = string | null;
export type DisplayName14 = string | null;
export type Email13 = string | null;
export type Enabled47 = boolean | null;
export type Remark1 = string | null;
export type Role10 = ("admin" | "viewer") | null;
export type Locale3 = ("zh-CN" | "en" | "ja" | "ko" | "fr" | "de" | "es" | "pt-BR") | null;
export type PageOpenMode = "app_tabs" | "browser_tabs";
export type SpaceProvision = boolean;
export type SpaceProvision1 = boolean;
export type Code48 = string;
export type DisplayName15 = string;
export type Email14 = string;
export type Enabled48 = boolean | null;
export type Id139 = string;
export type Kind126 = "user" | "system" | "client" | "unknown";
export type Sources7 = string[] | null;
export type CanChangePassword = boolean;
export type Code49 = string;
export type CreatedAt44 = string | null;
export type DirectoryGroups1 = string[];
export type DisplayName16 = string;
export type Email15 = string;
export type EmailVerified = boolean;
export type Enabled49 = boolean;
export type HasPassword = boolean;
export type Id140 = string;
export type Identities = UserIdentityOut[];
export type LastLoginAt = string | null;
export type ManagerId = string;
export type ManagerManual = boolean;
export type ManagerName = string;
export type ManagerPending = boolean;
export type Remark2 = string;
export type Role11 = "admin" | "viewer";
export type SelfSignup = boolean;
export type SourceLabel1 = string;
export type SourceProviderId = string;
export type TenantId7 = string;
export type TokenCount = number;
export type ExpiresInDays = number;
export type Name148 = string;
export type Scopes9 =
  | (
      "mcp:read" | "mcp:query" | "mcp:sql" | "mcp:reports" | "mcp:factory" | "mcp:source" | "mcp:write" | "mcp:propose"
    )[]
  | null;
export type CreatedAt45 = string | null;
export type Enabled50 = boolean;
export type ExpiresAt8 = string | null;
export type Id141 = string;
export type LastUsedAt7 = string | null;
export type Name149 = string;
export type Prefix2 = string;
export type Scopes10 = string[] | null;
export type Token3 = string;
export type Description50 = string;
export type Editable = boolean;
export type Id142 = string;
export type Name150 = string;
export type OwnerId8 = string;
export type Scope3 = "system" | "personal" | "space";
export type SpaceId50 = string | null;
export type UpdatedAt39 = string;
export type Description51 = string;
export type Name151 = string;
export type Scope4 = "system" | "personal" | "space";
export type SpaceId51 = string | null;
export type Choices3 = string[];
export type Description52 = string;
export type GroupId1 = string;
export type GroupName = string;
export type Id143 = string;
export type LabelEn = string;
export type LabelZh = string;
export type MaxLength = number | null;
export type Name152 = string;
export type Scope5 = "system" | "personal" | "space";
export type SpaceId52 = string | null;
export type Type21 = "text" | "number" | "decimal" | "boolean" | "date" | "datetime" | "enum";
export type UpdatedAt40 = string;
export type Value10 = string;
export type Choices4 = string[];
export type Description53 = string;
export type LabelEn1 = string;
export type LabelZh1 = string;
export type MaxLength1 = number | null;
export type Name153 = string;
export type Type22 = "text" | "number" | "decimal" | "boolean" | "date" | "datetime" | "enum";
export type Value11 = string;
export type CreatedAt46 = string;
export type IsCurrent1 = boolean;
export type Path21 = string;
export type SourceId5 = string;
export type VersionStatus = "building" | "ready" | "failed" | "expired";
export type VersionId11 = string;
export type BytesReclaimable2 = number;
export type BytesTotal3 = number;
export type CreatedAt47 = string;
export type IsCurrent2 = boolean;
export type Status55 = string;
export type VersionId12 = string;
export type Columns21 = DatasetColumn[];
export type Skipped5 = string[];
export type Columns22 = DatasetColumn[];
export type Hidden2 = string;
export type Skipped6 = string[];
export type ActorId17 = string;
export type ActorType2 = string;
export type Audience4 = string | null;
export type ClientId11 = string | null;
export type DisplayName17 = string;
export type LegalReconsent2 = boolean;
export type Role12 = string;
export type Scopes11 = string[] | null;
export type TenantId8 = string;
export type Description54 = string;
export type Channel2 = "dingtalk" | "feishu" | "wecom" | "custom" | "email";
export type Name154 = string;
export type NotifyPublisher = boolean;
export type Recipients2 = string[];
export type Url8 = string;
export type ErrorHandlers = ErrorHandler[];
export type Lane2 = string;
export type Name155 = string;
export type Schedule = string | null;
export type TimeoutSeconds10 = number;
export type Enabled51 = boolean;
export type CodeManaged2 = boolean;
export type Description55 = string;
export type Enabled52 = boolean;
export type ErrorHandlers1 = ErrorHandler[];
export type FolderId3 = string | null;
export type Id144 = string;
export type Lane3 = string;
export type LastRunAt = string | null;
export type LastRunStatus = string | null;
export type Name156 = string;
export type NodeCount = number;
export type PublishedVersion2 = number | null;
export type Schedule1 = string | null;
export type SpaceId53 = string | null;
export type TimeoutSeconds11 = number;
export type UpdatedAt41 = string;
export type ActorId18 = string;
export type CreatedAt48 = string;
export type NodeCount1 = number;
export type Kind127 =
  | "start"
  | "http"
  | "poll"
  | "iterate"
  | "transform"
  | "rename"
  | "template"
  | "condition"
  | "loop"
  | "aggregate"
  | "database"
  | "object"
  | "file"
  | "notify"
  | "write"
  | "script"
  | "tool"
  | "land"
  | "end";
export type Label44 = string;
export type Nodes6 = WorkflowVersionNodeSummary[];
export type Note24 = string;
export type Version40 = number;

/**
 * 由 scripts/export_schema.py 自动生成，请勿手改
 */
export interface ShuziContracts {
  AccessCatalogModel?: AccessCatalogModel;
  AccessGroupSsoPeople?: AccessGroupSsoPeople;
  AccessGroupView?: AccessGroupView;
  AccessReport?: AccessReport;
  AiClientsInfo?: AiClientsInfo;
  AiContentGuardEvents?: AiContentGuardEvents;
  AiContentGuardTestItem?: AiContentGuardTestItem;
  AiGatewaySettings?: AiGatewaySettings;
  AiGatewaySettingsSave?: AiGatewaySettingsSave;
  AiModelChoice?: AiModelChoice;
  AiModelMetadata?: AiModelMetadata;
  AiModelOut?: AiModelOut;
  AiModelSave?: AiModelSave;
  AiModelTestOut?: AiModelTestOut;
  AiOutboundCheck?: AiOutboundCheck;
  AiProviderDiscovery?: AiProviderDiscovery;
  AiProviderOut?: AiProviderOut;
  AiProviderPreset?: AiProviderPreset;
  AiProviderQuota?: AiProviderQuota;
  AiProviderSave?: AiProviderSave;
  AiProviderUsage?: AiProviderUsage;
  AiTenantPolicyOut?: AiTenantPolicyOut;
  AiTenantPolicySave?: AiTenantPolicySave;
  AiUsageReport?: AiUsageReport;
  AiUsageRow?: AiUsageRow;
  AiVisibility?: AiVisibility;
  AlertChannel?: AlertChannel;
  AlertChannelList?: AlertChannelList;
  AlertChannelSave?: AlertChannelSave;
  AlertDelivery?: AlertDelivery;
  AlertTestResult?: AlertTestResult;
  AnalyticsOut?: AnalyticsOut;
  AnalyticsPublic?: AnalyticsPublic;
  AnalyticsSave?: AnalyticsSave;
  AssetFolder?: AssetFolder;
  AssetStorageOverview?: AssetStorageOverview;
  BuildProgress?: BuildProgress;
  Capability?: Capability;
  CapabilityDraft?: CapabilityDraft;
  CapabilitySummary?: CapabilitySummary;
  CapabilityUsage?: CapabilityUsage;
  CapabilityVersion?: CapabilityVersion;
  ClientSummary?: ClientSummary;
  CodeActivityItem?: CodeActivityItem;
  CodeApplyBlocker?: CodeApplyBlocker;
  CodeApplyCheck?: CodeApplyCheck;
  CodeApplyCheckRequest?: CodeApplyCheckRequest;
  CodeApplyItem?: CodeApplyItem;
  CodeApplyRecord?: CodeApplyRecord;
  CodeApplyRequest?: CodeApplyRequest;
  CodeApplyResource?: CodeApplyResource;
  CodeChangeCreate?: CodeChangeCreate;
  CodeChangeDetail?: CodeChangeDetail;
  CodeChangeSummary?: CodeChangeSummary;
  CodeChangeUpdate?: CodeChangeUpdate;
  CodeChangedResource?: CodeChangedResource;
  CodeCheck?: CodeCheck;
  CodeCleanupRequest?: CodeCleanupRequest;
  CodeCleanupResult?: CodeCleanupResult;
  CodeCommitDetail?: CodeCommitDetail;
  CodeCommitInfo?: CodeCommitInfo;
  CodeCommitRequest?: CodeCommitRequest;
  CodeConflictItem?: CodeConflictItem;
  CodeCopyCheck?: CodeCopyCheck;
  CodeCopyItem?: CodeCopyItem;
  CodeCopyRequest?: CodeCopyRequest;
  CodeCopySource?: CodeCopySource;
  CodeDeploymentDetail?: CodeDeploymentDetail;
  CodeDeploymentLog?: CodeDeploymentLog;
  CodeDeploymentRequest?: CodeDeploymentRequest;
  CodeDeploymentSummary?: CodeDeploymentSummary;
  CodeDiffFile?: CodeDiffFile;
  CodeDraft?: CodeDraft;
  CodeDraftDiscard?: CodeDraftDiscard;
  CodeEnvironmentOut?: CodeEnvironmentOut;
  CodeEnvironmentSave?: CodeEnvironmentSave;
  CodeFile?: CodeFile;
  CodeFileSave?: CodeFileSave;
  CodeImpact?: CodeImpact;
  CodeImpactReport?: CodeImpactReport;
  CodeIssue?: CodeIssue;
  CodeKeyRotation?: CodeKeyRotation;
  CodeKeyStatus?: CodeKeyStatus;
  CodePreflight?: CodePreflight;
  CodePresence?: CodePresence;
  CodePresenceBeat?: CodePresenceBeat;
  CodePresenceUser?: CodePresenceUser;
  CodePreviewBuild?: CodePreviewBuild;
  CodePreviewModel?: CodePreviewModel;
  CodePreviewQuery?: CodePreviewQuery;
  CodeProblem?: CodeProblem;
  CodeProblems?: CodeProblems;
  CodeProtection?: CodeProtection;
  CodePublication?: CodePublication;
  CodePublishBlocker?: CodePublishBlocker;
  CodePublishDecision?: CodePublishDecision;
  CodePublishOutcome?: CodePublishOutcome;
  CodePublishRecord?: CodePublishRecord;
  CodePublishRequest?: CodePublishRequest;
  CodePublishRequestItem?: CodePublishRequestItem;
  CodePublishResult?: CodePublishResult;
  CodeQuotaUsage?: CodeQuotaUsage;
  CodeReferences?: CodeReferences;
  CodeRemote?: CodeRemote;
  CodeRemoteSave?: CodeRemoteSave;
  CodeRepoSummary?: CodeRepoSummary;
  CodeResource?: CodeResource;
  CodeResourceDelete?: CodeResourceDelete;
  CodeResourceDocument?: CodeResourceDocument;
  CodeResourceMove?: CodeResourceMove;
  CodeResourceRename?: CodeResourceRename;
  CodeResourceSave?: CodeResourceSave;
  CodeRestoreResult?: CodeRestoreResult;
  CodeReturnRequest?: CodeReturnRequest;
  CodeReturned?: CodeReturned;
  CodeRevertRequest?: CodeRevertRequest;
  CodeRevertResult?: CodeRevertResult;
  CodeReviewCreate?: CodeReviewCreate;
  CodeRowCoverage?: CodeRowCoverage;
  CodeRowCoverageView?: CodeRowCoverageView;
  CodeRowPolicyCandidate?: CodeRowPolicyCandidate;
  CodeRowPolicyMapping?: CodeRowPolicyMapping;
  CodeRowPolicySaved?: CodeRowPolicySaved;
  CodeSearch?: CodeSearch;
  CodeStaleResource?: CodeStaleResource;
  CodeStaleness?: CodeStaleness;
  CodeStash?: CodeStash;
  CodeStashSave?: CodeStashSave;
  CodeSyncRequest?: CodeSyncRequest;
  CodeSyncResult?: CodeSyncResult;
  CodeTree?: CodeTree;
  CollectionBuildJob?: CollectionBuildJob;
  CollectionColumnValues?: CollectionColumnValues;
  CollectionJobRecord?: CollectionJobRecord;
  CollectionPreviewResult?: CollectionPreviewResult;
  CollectionPublishResult?: CollectionPublishResult;
  CollectionPublishedRevision?: CollectionPublishedRevision;
  CollectionRefreshRequest?: CollectionRefreshRequest;
  CollectionRunLogEntry?: CollectionRunLogEntry;
  CollectionSchedule?: CollectionSchedule;
  CollectionScheduleSave?: CollectionScheduleSave;
  CollectionSnapshotRecord?: CollectionSnapshotRecord;
  CollectionStatus?: CollectionStatus;
  CollectionTableCandidate?: CollectionTableCandidate;
  ColumnMatch?: ColumnMatch;
  ColumnSuggestions?: ColumnSuggestions;
  CompiledQuery?: CompiledQuery;
  CompiledSelect?: CompiledSelect;
  CompiledSteps?: CompiledSteps;
  ConnectionCheck?: ConnectionCheck;
  ConnectionKindInfo?: ConnectionKindInfo;
  ConnectionScope?: ConnectionScope;
  ConnectionSpec?: ConnectionSpec;
  ConnectionSummary?: ConnectionSummary;
  ConnectionTableScope?: ConnectionTableScope;
  CredentialCreate?: CredentialCreate;
  CredentialReveal?: CredentialReveal;
  CredentialSecret?: CredentialSecret;
  CredentialSummary?: CredentialSummary;
  CredentialUpdate?: CredentialUpdate;
  CredentialVersionSummary?: CredentialVersionSummary;
  CubeClusterInstance?: InstanceOut;
  CubeClusterNode?: NodeOut;
  CubeClusterOverview?: ClusterOverview;
  CubeInspectRequest?: CubeInspectRequest;
  CubeInspectResult?: CubeInspectResult;
  CubeInstanceRestartOut?: InstanceRestartOut;
  CubeInstanceStatus?: CubeInstanceStatus;
  CubeJobLogEntry?: JobLogEntry1;
  CubeJoinToken?: JoinTokenOut;
  CubeJoinTokenCreate?: JoinTokenCreate;
  CubeJoinTokenCreated?: JoinTokenCreated;
  CubeReleaseNotes?: ReleaseNotesOut;
  CubeRollingJob?: RollingJobOut1;
  CubeTargetVersionSet?: TargetVersionSet;
  CubeUsage?: CubeUsage;
  CubeUsageDay?: CubeUsageDay;
  CubeUsageModel?: CubeUsageModel;
  CubeVersion?: VersionOut;
  CubeVersions?: VersionsOut;
  DataAccessGroupCreate?: DataAccessGroupCreate;
  DataAccessGroupOut?: DataAccessGroupOut;
  DataAccessGroupSave?: DataAccessGroupSave;
  DataAccessOverrideCreate?: DataAccessOverrideCreate;
  DataAccessOverrideDeleted?: DataAccessOverrideDeleted;
  DataAccessOverrideOut?: DataAccessOverrideOut;
  DataAccessOverrideSave?: DataAccessOverrideSave;
  DataFreshness?: DataFreshness;
  DatasetAsset?: DatasetAsset;
  DatasetAssetPage?: DatasetAssetPage;
  DatasetCollectionDraft?: DatasetCollectionDraft;
  DatasetCollectionRecord?: DatasetCollectionRecord;
  DatasetCollectionReference?: DatasetCollectionReference;
  DatasetOption?: DatasetOption;
  DatasetSpec?: DatasetSpec;
  DatasetTableEntry?: DatasetTableEntry;
  DebugColumn?: DebugColumn;
  DebugColumnStats?: DebugColumnStats;
  DebugPage?: DebugPage;
  DebugRequest?: DebugRequest;
  DebugStats?: DebugStats;
  DebugTopValue?: DebugTopValue;
  DeleteOptions?: DeleteOptions;
  DirectoryGroup?: DirectoryGroup;
  DirectoryImport?: DirectoryImport;
  DirectoryImportResult?: DirectoryImportResult;
  DirectoryMember?: DirectoryMember;
  DirectorySource?: DirectorySource;
  DirectorySyncResult?: DirectorySyncResult;
  DownloadItem?: DownloadItem;
  DownloadPage?: DownloadPage;
  DriverInstanceStatus?: DriverInstanceStatus;
  DriversOverview?: DriversOverview;
  EffectiveModelAccess?: EffectiveModelAccess;
  EffectiveViewAccess?: EffectiveViewAccess;
  EmbedReport?: EmbedReport;
  EmbedShare?: EmbedShare;
  EmbedShareCreate?: EmbedShareCreate;
  EmbedShareCreated?: EmbedShareCreated;
  EngineLogItem?: EngineLogItem;
  EngineLogPage?: EngineLogPage;
  ErrorEnvelope?: ErrorEnvelope;
  ErrorLogEntry?: ErrorLogEntry;
  ExportJob?: ExportJob;
  ExportRequest?: ExportRequest;
  FactoryExportItem?: FactoryExportItem;
  FactoryExportPlanRequest?: FactoryExportPlanRequest;
  FactoryExportRequest?: FactoryExportRequest;
  FactoryExportResource?: FactoryExportResource;
  FactoryExportTable?: FactoryExportTable;
  FactoryImportConfirm?: FactoryImportConfirm;
  FactoryImportItem?: FactoryImportItem;
  FactoryImportOptions?: FactoryImportOptions;
  FactoryImportPreview?: FactoryImportPreview;
  FactoryImportResult?: FactoryImportResult;
  FactoryImportSeedOut?: FactoryImportSeedOut;
  FactoryImportTable?: FactoryImportTable;
  FactoryMetadata?: FactoryMetadata;
  FactorySeedRef?: FactorySeedRef;
  FeishuLookup?: FeishuLookup;
  FlowCheck?: FlowCheck;
  FlowRunResult?: FlowRunResult;
  FlowSpec?: FlowSpec;
  GroupSave?: GroupSave;
  IdentityKeyOut?: IdentityKeyOut;
  IdentityKeySave?: IdentityKeySave;
  Inbox?: Inbox;
  InboxNotice?: InboxNotice;
  InboxTodo?: InboxTodo;
  JdbcCatalogOut?: JdbcCatalogOut;
  JdbcDriverOut?: JdbcDriverOut;
  Job?: Job;
  JobPage?: JobPage;
  KeyRuleIn?: KeyRuleIn;
  LandPreview?: LandPreview;
  LandPreviewRequest?: LandPreviewRequest;
  LegalConsentRequest?: LegalConsentRequest;
  LegalDoc?: LegalDoc;
  LegalDocOut?: LegalDocOut;
  LegalStatus?: LegalStatus;
  LibraryAction?: LibraryAction;
  LibraryCreate?: LibraryCreate;
  LibraryItem?: LibraryItem;
  LibraryMove?: LibraryMove;
  LibraryNameCheck?: LibraryNameCheck;
  LibraryNameResult?: LibraryNameResult;
  LibraryPage?: LibraryPage;
  LicenseSave?: LicenseSave;
  LicenseStatus?: LicenseStatus;
  LogLine?: LogLine;
  LogPage?: LogPage;
  LogRetentionOut?: LogRetentionOut;
  LogRetentionSave?: LogRetentionSave;
  LogStream?: LogStream;
  LogStreamList?: LogStreamList;
  MatchChange?: MatchChange;
  McpCallDetail?: McpCallDetail;
  McpCallEntry?: McpCallEntry;
  McpCallPage?: McpCallPage;
  McpCallStat?: McpCallStat;
  McpCallSummary?: McpCallSummary;
  McpCatalogTool?: McpCatalogTool;
  McpOAuthSettings?: McpOAuthSettings;
  McpOAuthSettingsSave?: McpOAuthSettingsSave;
  McpToolInfo?: McpToolInfo;
  MemberAccess?: MemberAccess;
  MemberAccessBatchSave?: MemberAccessBatchSave;
  MemberMatch?: MemberMatch;
  MemberResourceAccess?: MemberResourceAccess;
  MemberResourceAccessPatch?: MemberResourceAccessPatch;
  MetricCodeCheck?: MetricCodeCheck;
  MetricCodeFile?: MetricCodeFile;
  MetricCodeProblem?: MetricCodeProblem;
  MetricCodeSave?: MetricCodeSave;
  MetricDefinitionDiff?: MetricDefinitionDiff;
  MetricDomainOut?: MetricDomainOut;
  MetricDomainSave?: MetricDomainSave;
  MetricFeature?: MetricFeature;
  MetricOwnerHandover?: MetricOwnerHandover;
  MetricPatch?: MetricPatch;
  MetricRegister?: MetricRegister;
  MetricRevisionOut?: MetricRevisionOut;
  MetricStatusChange?: MetricStatusChange;
  MetricSummary?: MetricSummary;
  MetricUsage?: MetricUsage;
  MetricView?: MetricView;
  MyTable?: MyTable;
  NamedRef?: NamedRef;
  NativeQueryRequest?: NativeQueryRequest;
  NativeQueryResult?: NativeQueryResult;
  NewCodes?: NewCodes;
  NewCodesRequest?: NewCodesRequest;
  NodeDescription?: NodeDescription;
  NodeIssue?: NodeIssue;
  OAuthClientBlock?: OAuthClientBlock;
  OAuthClientOut?: OAuthClientOut;
  OAuthClientRef?: OAuthClientRef;
  OAuthClientUser?: OAuthClientUser;
  OAuthConsentDecision?: OAuthConsentDecision;
  OAuthConsentInfo?: OAuthConsentInfo;
  OAuthConsentLimit?: OAuthConsentLimit;
  OAuthConsentResult?: OAuthConsentResult;
  OAuthDeviceDecision?: OAuthDeviceDecision;
  OAuthDeviceInfo?: OAuthDeviceInfo;
  OAuthDeviceLookup?: OAuthDeviceLookup;
  OAuthGrantOut?: OAuthGrantOut;
  OAuthPolicy?: OAuthPolicy;
  OAuthPolicySave?: OAuthPolicySave;
  OidcPreset?: OidcPreset;
  OidcProbe?: OidcProbe;
  OidcProviderOut?: OidcProviderOut;
  OidcProviderUpsert?: OidcProviderUpsert;
  OracleClientOut?: OracleClientOut;
  OutboundPolicyOut?: OutboundPolicyOut;
  OutboundPolicyRules?: OutboundPolicyRules;
  OutboundPolicySave?: OutboundPolicySave;
  OverrideBatch?: OverrideBatch;
  OverrideBatchItem?: OverrideBatchItem;
  OverrideBatchResult?: OverrideBatchResult;
  PasswordSet?: PasswordSet;
  PeopleResolveRequest?: PeopleResolveRequest;
  PeopleResolveResult?: PeopleResolveResult;
  PerfAnalysisOut?: PerfAnalysisOut;
  PerfAnalysisResult?: PerfAnalysisResult;
  PerfAnalysisSubmit?: PerfAnalysisSubmit;
  PerfClientTiming?: ClientTimingIn1;
  PerfClientTimingReport?: PerfClientTimingReport;
  PerfFinding?: PerfFinding;
  PerfMonitoringSettings?: PerfMonitoringSettings;
  PerfMonitoringSettingsSave?: PerfMonitoringSettingsSave;
  PerfPreviewSubmit?: PerfPreviewSubmit;
  PerfRecordDetail?: PerfRecordDetail;
  PerfRecordList?: PerfRecordList;
  PerfStage?: PerfStage;
  PerfSummaryRow?: PerfSummaryRow;
  PerfWatchList?: PerfWatchList;
  PerfWatchOut?: PerfWatchOut;
  PerfWatchUpdate?: PerfWatchUpdate;
  PermissionCapability?: PermissionCapability;
  PermissionCatalog?: PermissionCatalog;
  PermissionExplanation?: PermissionExplanation;
  PermissionSource?: PermissionSource;
  PersonHit?: PersonHit;
  PersonKeyValue?: PersonKeyValue;
  PersonRowScope?: PersonRowScope;
  PlatformDriverOut?: PlatformDriverOut;
  PluginUpload?: PluginUpload;
  PortalAudienceCheck?: PortalAudienceCheck;
  PortalAudienceCheckIn?: PortalAudienceCheckIn;
  PortalAudienceOptions?: PortalAudienceOptions;
  PortalForest?: PortalForest;
  PortalFromFolders?: PortalFromFolders;
  PortalHome?: PortalHome;
  PortalItemView?: PortalItemView;
  PortalMarkSave?: PortalMarkSave;
  PortalMove?: PortalMove;
  PortalNode?: PortalNode;
  PortalNodeCreate?: PortalNodeCreate;
  PortalNodePatch?: PortalNodePatch;
  PortalSearch?: PortalSearch;
  PortalTree?: PortalTree;
  PreviewFilters?: PreviewFilters;
  PreviewValues?: PreviewValues;
  ProviderOut?: ProviderOut;
  ProviderSource?: ProviderSource;
  PublishedSemanticModel?: PublishedSemanticModel;
  PurgeResult?: PurgeResult;
  PurgedVersion?: PurgedVersion;
  QueryLogItem?: QueryLogItem;
  QueryLogPage?: QueryLogPage;
  QueryResult?: QueryResult;
  RecycledItem?: RecycledItem;
  RefreshResult?: RefreshResult;
  ReportCopySource?: ReportCopySource;
  ReportDerive?: ReportDerive;
  ReportDocument?: ReportDocument;
  ReportFile?: ReportFile;
  ReportGrant?: ReportGrant;
  ReportShare?: ReportShare;
  ReportVersion?: ReportVersion;
  ReportVersionDetail?: ReportVersionDetail;
  ReportViewIn?: ReportViewIn;
  ResourceAccess?: ResourceAccess;
  ResourceAccessSave?: ResourceAccessSave;
  ResourceCatalog?: ResourceCatalog;
  ResourceGrant?: ResourceGrant;
  ResourcePeopleAccess?: ResourcePeopleAccess;
  ResourcePersonAccess?: ResourcePersonAccess;
  ResourceSummary?: ResourceSummary;
  ResourceSwitchesSave?: ResourceSwitchesSave;
  RoleSave?: RoleSave;
  RowPolicyCreate?: RowPolicyCreate;
  RowPolicyKey?: RowPolicyKey;
  RowPolicyOut?: RowPolicyOut;
  RowPolicyReport?: RowPolicyReport;
  RowPolicySave?: RowPolicySave;
  RunEvent?: RunEvent;
  RunRecord?: RunRecord;
  RunRequest?: RunRequest;
  SandboxHealth?: SandboxHealth;
  SchemaRef?: SchemaRef;
  ScopeChangeRequest?: ScopeChangeRequest;
  ScriptDefinition?: ScriptDefinition;
  SelectPlan?: SelectPlan;
  SemanticDescription?: SemanticDescription;
  SemanticModelAction?: SemanticModelAction;
  SemanticModelCheck?: SemanticModelCheck;
  SemanticModelCheckRequest?: SemanticModelCheckRequest;
  SemanticModelDraft?: SemanticModelDraft;
  SemanticModelIssue?: SemanticModelIssue;
  SemanticModelLineageSource?: SemanticModelLineageSource;
  SemanticModelMetadata?: SemanticModelMetadata;
  SemanticModelNoteCreate?: SemanticModelNoteCreate;
  SemanticModelNoteRecord?: SemanticModelNoteRecord;
  SemanticModelNoteUpdate?: SemanticModelNoteUpdate;
  SemanticModelPublication?: SemanticModelPublication;
  SemanticModelRecord?: SemanticModelRecord;
  SemanticModelSave?: SemanticModelSave;
  SemanticModelValidation?: SemanticModelValidation;
  SemanticServerDefaultChange?: DefaultChange1;
  SemanticServerOut?: SemanticServerOut;
  SemanticServerParam?: ParamSpec1;
  SemanticServerParamCheck?: ParamCheck1;
  SemanticServerRestart?: SemanticServerRestart;
  SemanticServerRestartOut?: SemanticServerRestartOut;
  SemanticServerSave?: SemanticServerSave;
  SemanticServerServiceStatus?: ServiceStatus;
  SemanticServerStatus?: SemanticServerStatus;
  SessionPolicyOut?: SessionPolicyOut;
  SessionPolicySave?: SessionPolicySave;
  SharedReport?: SharedReport;
  SheetPreview?: SheetPreview;
  SignupCodeRequest?: SignupCodeRequest;
  SignupPolicyOut?: SignupPolicyOut;
  SignupPolicySave?: SignupPolicySave;
  SignupRequest?: SignupRequest;
  SignupStatus?: SignupStatus;
  SnapshotTable?: SnapshotTable;
  SpaceCapabilities?: SpaceCapabilities;
  SpaceConnectionSummary?: SpaceConnectionSummary;
  SpaceCreate?: SpaceCreate;
  SpaceCredential?: SpaceCredential;
  SpaceDelete?: SpaceDelete;
  SpaceDeletionBlocker?: SpaceDeletionBlocker;
  SpaceDeletionPreview?: SpaceDeletionPreview;
  SpaceDirectoryPerson?: SpaceDirectoryPerson;
  SpaceDirectorySource?: SpaceDirectorySource;
  SpaceGroup?: SpaceGroup;
  SpaceMemberOut?: SpaceMemberOut;
  SpaceMemberUpdate?: SpaceMemberUpdate;
  SpaceMembersAdd?: SpaceMembersAdd;
  SpaceMembersAdded?: SpaceMembersAdded;
  SpacePatch?: SpacePatch;
  SpacePerson?: SpacePerson;
  SpacePersonData?: SpacePersonData;
  SpacePersonProfile?: SpacePersonProfile;
  SpaceReadme?: SpaceReadme;
  SpaceRole?: SpaceRole;
  SpaceSummary?: SpaceSummary;
  SpaceTransfer?: SpaceTransfer;
  SqlCount?: SqlCount;
  SqlHistoryEntry?: SqlHistoryEntry;
  SqlRequest?: SqlRequest;
  SqlResult?: SqlResult;
  SqlSchema?: SqlSchema;
  SqlValidation?: SqlValidation;
  SsoBatchBind?: SsoBatchBind;
  SsoBatchResult?: SsoBatchResult;
  SsoBatchRow?: SsoBatchRow;
  SsoPendingBind?: SsoPendingBind;
  SsoPendingOut?: SsoPendingOut;
  StorageBackend?: StorageBackend;
  StorageDataset?: StorageDataset;
  StorageOverview?: StorageOverview;
  StorageQuotaOut?: StorageQuotaOut;
  StorageQuotaSave?: StorageQuotaSave;
  SuggestColumnsRequest?: SuggestColumnsRequest;
  SyncRunSummary?: SyncRunSummary;
  SystemBrandingOut?: SystemBrandingOut;
  SystemBrandingSave?: SystemBrandingSave;
  SystemTimezoneOut?: SystemTimezoneOut;
  SystemTimezoneRules?: SystemTimezoneRules;
  SystemTimezoneSave?: SystemTimezoneSave;
  SystemVersionOut?: SystemVersionOut;
  TableDetail?: TableDetail;
  TablePreview?: TablePreview;
  TableProfile?: TableProfile;
  TableRef?: TableRef;
  TableRowsRequest?: TableRowsRequest;
  TaskPlanNode?: TaskPlanNode;
  TaskPlanPreview?: TaskPlanPreview;
  TaskPlanRequest?: TaskPlanRequest;
  TaskRun?: TaskRun;
  TaskRunDetail?: TaskRunDetail;
  TaskRunEvent?: TaskRunEvent;
  TaskRunNode?: TaskRunNode;
  TaskRunPage?: TaskRunPage;
  TaskSchedule?: TaskSchedule;
  TaskScheduleSave?: TaskScheduleSave;
  TokenPair?: TokenPair;
  ToolOption?: ToolOption;
  ToolParam?: ToolParam;
  ToolResult?: ToolResult;
  ToolSpec?: ToolSpec;
  ToolTrial?: ToolTrial;
  TransformConfig?: TransformConfig;
  TransformStep?: TransformStep;
  UnmatchedRow?: UnmatchedRow;
  UnregisteredMeasure?: UnregisteredMeasure;
  UploadCommit?: UploadCommit;
  UploadDiff?: UploadDiff;
  UploadFromTable?: UploadFromTable;
  UploadJob?: UploadJob;
  UploadPreview?: UploadPreview;
  UserCreate?: UserCreate;
  UserIdentityOut?: UserIdentityOut;
  UserKeyOut?: UserKeyOut;
  UserKeySet?: UserKeySet;
  UserKeySource?: UserKeySource;
  UserLookupRequest?: UserLookupRequest;
  UserPatch?: UserPatch;
  UserPreferences?: UserPreferences;
  UserProvisionPolicyOut?: UserProvisionPolicyOut;
  UserProvisionPolicySave?: UserProvisionPolicySave;
  UserRef?: UserRef;
  UserSummary?: UserSummary;
  UserTokenCreate?: UserTokenCreate;
  UserTokenIssued?: UserTokenIssued;
  UserTokenOut?: UserTokenOut;
  VariableGroupOut?: VariableGroupOut;
  VariableGroupSave?: VariableGroupSave;
  VariableOut?: VariableOut;
  VariableSave?: VariableSave;
  VersionDiff?: VersionDiff;
  VersionRef?: VersionRef;
  VersionSummary?: VersionSummary;
  WarehouseColumns?: WarehouseColumns;
  WarehouseSqlRun?: WarehouseSqlRun;
  WhoAmI?: WhoAmI;
  WorkflowDefinition?: WorkflowDefinition;
  WorkflowEnabled?: WorkflowEnabled;
  WorkflowSummary?: WorkflowSummary;
  WorkflowVersionSummary?: WorkflowVersionSummary;
}
/**
 * 访问组编辑器能选的东西：空间里已上线的模型、它的对外视图和字段
 * （`GET /data-access-groups/catalog`）。
 */
export interface AccessCatalogModel {
  model: Model;
  name: Name;
  view_access_enabled?: ViewAccessEnabled;
  views: Views;
}
export interface AccessCatalogView {
  fields: Fields;
  members?: Members;
  title?: Title1;
  view: View;
}
/**
 * 访问组目录里视图的一个字段：对外名 + 中文名 / 说明 + 维度还是度量（界面按它分组）。
 */
export interface AccessCatalogField {
  description?: Description;
  kind: Kind;
  name: Name1;
  title?: Title;
}
/**
 * 访问组「按 SSO 组添加」：SSO 组里能加进名单的人（有平台账号、且是这个空间的成员），
 * 由界面一次性填进名单（`GET /data-access-groups/sso-people`）。不记组的引用，
 * 之后 SSO 组再变不跟着变；要持续跟随，把关联了这个 SSO 组的空间用户组加进访问组。
 */
export interface AccessGroupSsoPeople {
  outside_space?: OutsideSpace;
  user_ids: UserIds;
  without_account?: WithoutAccount;
}
/**
 * 访问组里的一个视图：模型编码 + 视图名 + 这个组能用其中哪些字段（字段级，设计 2026-11-27）。
 *
 * `field_mode`：`all` 全部字段；`include` 只给 `fields` 里的；`exclude` 除了 `fields` 里的。
 * 字段名是视图对外的成员名（不带视图前缀）。部署生成 Cube 的 `member_level` includes / excludes；
 * 一个人在几个组里时，按 Cube 的规则取并集（任何一个组给了就能用）。
 */
export interface AccessGroupView {
  field_mode?: FieldMode;
  fields?: Fields1;
  masked?: Masked;
  model: Model1;
  view: View1;
}
export interface AccessReport {
  by_channel: ByChannel;
  by_source: BySource;
  by_visitor: ByVisitor;
  daily: Daily;
  days: Days;
  last_view: LastView;
  recent: Recent;
  views: Views3;
  visitors: Visitors2;
}
export interface AccessCount {
  key: Key;
  views: Views1;
  visitors: Visitors;
}
export interface AccessDay {
  day: Day;
  views: Views2;
  visitors: Visitors1;
}
export interface AccessLogEntry {
  channel: Channel;
  device: Device;
  ip: Ip;
  occurred_at: OccurredAt;
  parent_origin: ParentOrigin;
  referrer: Referrer;
  share_id: ShareId;
  share_mode: ShareMode;
  visitor: Visitor;
}
/**
 * 「接入 AI 客户端」整块的数据。
 */
export interface AiClientsInfo {
  assistant_mcp_url: AssistantMcpUrl;
  base_url: BaseUrl;
  base_url_configured: BaseUrlConfigured;
  clients: Clients;
  logo_url: LogoUrl;
  mcp_url: McpUrl;
  oauth_enabled: OauthEnabled;
  skills: Skills;
  version: Version1;
}
/**
 * 一个客户端的接入信息。
 */
export interface AiClientEntry {
  kind: Kind1;
  package_filename?: PackageFilename;
  snippets: Snippets;
}
/**
 * 一段可复制的值。`format` 只管界面怎么显示（单行文字 / 命令 / JSON 代码块）。
 */
export interface AiClientSnippet {
  format: Format;
  key: Key1;
  value: Value;
}
/**
 * 一份技能：名字（= 目录名）、frontmatter 里的描述、版本和更新日期。
 */
export interface AiClientSkill {
  description: Description1;
  name: Name2;
  updated?: Updated;
  version: Version;
}
export interface AiContentGuardEvents {
  items: Items;
  total: Total;
}
/**
 * 一条内容安全事件（网关的 `ai.content_guard` 审计）。不含原文。
 */
export interface AiContentGuardEvent {
  action?: Action;
  actor_email?: ActorEmail;
  actor_id?: ActorId;
  actor_name?: ActorName;
  direction?: Direction;
  id: Id;
  model?: Model2;
  occurred_at: OccurredAt1;
  request_id?: RequestId;
  risk?: Risk;
  rule_id?: RuleId;
  rule_name?: RuleName;
}
export interface AiContentGuardTestItem {
  action?: Action1;
  message?: Message;
  ok: Ok;
  rule_name?: RuleName1;
  sample: Sample;
}
export interface AiGatewaySettings {
  content_guard?: AiContentGuard;
  daily_token_quota?: DailyTokenQuota;
  default_model_id?: DefaultModelId;
  mcp_disabled_tools?: McpDisabledTools;
  mcp_people_info?: McpPeopleInfo;
  updated_at?: UpdatedAt;
  updated_by?: UpdatedBy;
}
/**
 * 读出来的样子：密钥只说有没有，不回明文。
 */
export interface AiContentGuard {
  enabled?: Enabled;
  inbound?: Inbound;
  instance_id?: InstanceId;
  on_error?: OnError;
  outbound?: Outbound;
  region?: Region;
  secret_id?: SecretId;
  secret_key_set?: SecretKeySet;
  service_id?: ServiceId;
  stream_step?: StreamStep;
  timeout_seconds?: TimeoutSeconds;
}
/**
 * 没带的字段保持原值；两项显式给 null = 清掉（额度 null = 不限）。
 */
export interface AiGatewaySettingsSave {
  content_guard?: AiContentGuardSave | null;
  daily_token_quota?: DailyTokenQuota1;
  default_model_id?: DefaultModelId1;
  mcp_disabled_tools?: McpDisabledTools1;
  mcp_people_info?: McpPeopleInfo1;
}
/**
 * 整组保存；`secret_key` 留空 = 不改已存的。
 */
export interface AiContentGuardSave {
  enabled?: Enabled1;
  inbound?: Inbound1;
  instance_id?: InstanceId1;
  on_error?: OnError1;
  outbound?: Outbound1;
  region?: Region1;
  secret_id?: SecretId1;
  secret_key?: SecretKey;
  service_id?: ServiceId1;
  stream_step?: StreamStep1;
  timeout_seconds?: TimeoutSeconds1;
}
/**
 * 给登录用户看的模型选项：不含服务商地址与密钥。`id` 是 `ai_model.id` 的十进制字符串。
 */
export interface AiModelChoice {
  context_window: ContextWindow;
  id: Id1;
  input_modalities?: InputModalities;
  is_default?: IsDefault;
  label: Label;
  max_output_tokens: MaxOutputTokens;
  price?: AiModelPrice | null;
  provider: Provider;
  thinking?: Thinking;
  thinking_default?: ThinkingDefault;
}
/**
 * 单价（每百万 token）。助手按它算每轮费用给用户看；十进制，不过 float。
 */
export interface AiModelPrice {
  currency?: Currency;
  input: Input;
  output: Output;
}
export interface AiThinkingOption {
  id: Id2;
  label: Label1;
}
export interface AiModelMetadata {
  context_window?: ContextWindow1;
  input_modalities?: InputModalities1;
  label?: Label2;
  max_output_tokens?: MaxOutputTokens1;
  model: Model3;
  output_modalities?: OutputModalities;
  provider?: Provider1;
  reasoning?: Reasoning;
  source?: Source;
  temperature?: Temperature;
  tool_call?: ToolCall;
}
export interface AiModelOut {
  compat?: AiModelCompat;
  context_window?: ContextWindow2;
  enabled?: Enabled2;
  id: Id3;
  input_modalities?: InputModalities2;
  label?: Label3;
  limits_mode?: LimitsMode;
  limits_source?: LimitsSource;
  max_output_tokens?: MaxOutputTokens2;
  model: Model4;
  price?: AiModelPrice | null;
  provider_id: ProviderId;
  sort_order?: SortOrder;
  temperature?: Temperature1;
  thinking?: AiModelThinking | null;
  updated_at?: UpdatedAt1;
  visibility?: AiVisibility;
}
/**
 * 各家 OpenAI 兼容服务的差异：网关按这些替每个请求改好（AI 助手第二部分）。
 * 缺省值 = 大多数服务的样子。
 */
export interface AiModelCompat {
  max_tokens_field?: MaxTokensField;
  parallel_tool_calls?: ParallelToolCalls;
  strict?: Strict;
  tool_choice_required?: ToolChoiceRequired;
}
/**
 * 这个大模型支持的思考强度档位（AI 助手第三部分）：对话里可切，网关按档位改请求。
 */
export interface AiModelThinking {
  default?: Default;
  levels: Levels;
}
/**
 * 思考强度的一档：`params` 是网关并进请求体的服务商参数（如 `{"reasoning_effort": "high"}`、
 * `{"enable_thinking": false}`）。
 */
export interface AiThinkingLevel {
  id: Id4;
  label: Label4;
  params?: Params;
}
export interface Params {
  [k: string]: unknown;
}
/**
 * 模型的可见范围：两者都空 = 所有登录用户；否则角色命中或用户命中即可用。管理员永远可用。
 */
export interface AiVisibility {
  roles?: Roles;
  user_ids?: UserIds1;
}
export interface AiModelSave {
  compat?: AiModelCompat;
  context_window?: ContextWindow3;
  enabled?: Enabled3;
  input_modalities?: InputModalities3;
  label?: Label5;
  limits_mode?: LimitsMode1;
  max_output_tokens?: MaxOutputTokens3;
  model: Model5;
  price?: AiModelPrice | null;
  sort_order?: SortOrder1;
  temperature?: Temperature2;
  thinking?: AiModelThinking | null;
  visibility?: AiVisibility;
}
export interface AiModelTestOut {
  checks?: Checks;
  latency_ms: LatencyMs;
  message: Message2;
  ok: Ok2;
}
/**
 * 体检的一项：最小请求、带工具的请求、流式请求。
 */
export interface AiModelCheck {
  message: Message1;
  name: Name3;
  ok: Ok1;
}
/**
 * 助手服务要连一个独立数据库：问平台这个主机过不过全局出站策略（判断只在平台一处）。
 */
export interface AiOutboundCheck {
  host: Host;
  port: Port;
}
export interface AiProviderDiscovery {
  balances?: Balances;
  catalog_updated_at: CatalogUpdatedAt;
  models: Models;
  models_source?: ModelsSource;
  quotas?: Quotas;
  usage?: AiProviderUsage | null;
  warnings?: Warnings;
}
/**
 * 余额或额度；没有返回的金额保持空，数值不经过浮点或汇率换算。
 */
export interface AiProviderUsage {
  total_available?: TotalAvailable;
  total_granted?: TotalGranted;
  total_used?: TotalUsed;
  unit?: Unit;
  unlimited?: Unlimited;
}
export interface AiProviderQuota {
  label: Label6;
  remaining?: Remaining;
  reset_at?: ResetAt;
  total?: Total1;
  unit?: Unit1;
  used?: Used;
}
export interface AiProviderOut {
  api_format?: ApiFormat;
  base_url: BaseUrl1;
  enabled: Enabled4;
  has_key: HasKey;
  id: Id5;
  kind?: Kind2;
  models: Models1;
  name: Name4;
  preset_id?: PresetId;
  sort_order: SortOrder2;
  updated_at?: UpdatedAt2;
  updated_by?: UpdatedBy1;
}
export interface AiProviderPreset {
  anthropic_base_url?: AnthropicBaseUrl;
  api_format?: ApiFormat1;
  base_url: BaseUrl2;
  description?: Description2;
  docs_url?: DocsUrl;
  id: Id6;
  kind?: Kind3;
  name: Name5;
}
export interface AiProviderSave {
  api_format?: ApiFormat2;
  api_key?: ApiKey;
  base_url: BaseUrl3;
  enabled?: Enabled5;
  kind?: Kind4;
  name: Name6;
  preset_id?: PresetId1;
  sort_order?: SortOrder3;
}
export interface AiTenantPolicyOut {
  daily_token_quota: DailyTokenQuota2;
  enabled: Enabled6;
  has_users?: HasUsers;
  model_ids: ModelIds;
  query_replica_ready?: QueryReplicaReady;
  tenant_id: TenantId;
  updated_at?: UpdatedAt3;
  updated_by?: UpdatedBy2;
  used_today?: UsedToday;
}
/**
 * 运营方给一个非默认租户开通 / 调整 AI 助手。
 *
 * `daily_token_quota` **没有缺省值**：必须有人明确选“多少”或“不限（null）”，免得忘了填就成了不限。
 * 开通（`enabled=true`）时 `model_ids` 至少要有一个存在的大模型。
 */
export interface AiTenantPolicySave {
  daily_token_quota: DailyTokenQuota3;
  enabled: Enabled7;
  model_ids?: ModelIds1;
}
export interface AiUsageReport {
  daily_token_quota?: DailyTokenQuota4;
  from: From;
  group_by: GroupBy;
  rows: Rows;
  tenant_daily_token_quota?: TenantDailyTokenQuota;
  tenant_used_today?: TenantUsedToday;
  to: To;
}
/**
 * 某个分组（用户 / 日 / 大模型）的区间用量合计；`estimated_requests` 是按字符数估算的次数。
 */
export interface AiUsageRow {
  cache_read_tokens?: CacheReadTokens;
  cache_write_tokens?: CacheWriteTokens;
  estimated_requests?: EstimatedRequests;
  input_tokens?: InputTokens;
  key: Key2;
  label: Label7;
  output_tokens?: OutputTokens;
  requests?: Requests;
}
export interface AlertChannel {
  created_at: CreatedAt;
  created_by: CreatedBy;
  enabled: Enabled8;
  id: Id7;
  kind: Kind5;
  last_sent_at?: LastSentAt;
  last_status?: LastStatus;
  name: Name7;
  only_platform: OnlyPlatform;
  recipient_count?: RecipientCount;
  recipients: Recipients;
  scope: Scope;
  secret_configured: SecretConfigured;
  space_id: SpaceId;
  updated_at: UpdatedAt4;
  updated_by: UpdatedBy3;
  url_configured: UrlConfigured;
  url_hint: UrlHint;
}
export interface AlertChannelList {
  can_edit?: CanEdit;
  email_available: EmailAvailable;
  email_unavailable_reason?: EmailUnavailableReason;
  items: Items1;
}
/**
 * 新建 / 修改一个渠道。
 *
 * - 飞书 / 企业微信 / 钉钉群机器人：`url` 新建必填；修改时不填（null）= 保留原值。
 *   `secret` 是可选的签名密钥（飞书、钉钉）：null = 保留原值，空字符串 = 去掉。
 * - 邮件：`recipients`（发信服务用部署时的环境变量，没配时不能建）。
 * - `only_platform` 只对全局渠道有意义：只收平台级的告警
 *   （心跳停了、告警发不出去），不收各空间的执行失败。
 */
export interface AlertChannelSave {
  enabled?: Enabled9;
  kind: Kind6;
  name: Name8;
  only_platform?: OnlyPlatform1;
  recipients?: Recipients1;
  secret?: Secret;
  url?: Url;
}
export interface AlertDelivery {
  attempt: Attempt;
  channel_id: ChannelId;
  channel_name: ChannelName;
  created_at: CreatedAt1;
  error: Error;
  event: Event;
  id: Id8;
  run_id: RunId;
  schedule_id: ScheduleId;
  sent_at: SentAt;
  status: Status;
  title: Title2;
}
export interface AlertTestResult {
  error?: Error1;
  ok: Ok3;
}
export interface AnalyticsOut {
  baidu?: Baidu;
  cnzz?: Cnzz;
  custom?: Custom;
  enabled?: Enabled13;
  exclude_paths?: ExcludePaths;
  ga4?: Ga4;
  plausible?: Plausible;
  umami?: Umami;
  updated_at?: UpdatedAt5;
  updated_by?: UpdatedBy4;
}
export interface Baidu {
  enabled?: Enabled10;
  site_id?: SiteId;
}
export interface Cnzz {
  enabled?: Enabled11;
  site_id?: SiteId1;
}
export interface Custom {
  enabled?: Enabled12;
  head?: Head;
}
export interface Ga4 {
  enabled?: Enabled14;
  measurement_id?: MeasurementId;
}
export interface Plausible {
  domain?: Domain;
  enabled?: Enabled15;
  script_url?: ScriptUrl;
}
export interface Umami {
  enabled?: Enabled16;
  script_url?: ScriptUrl1;
  website_id?: WebsiteId;
}
/**
 * 给已登录浏览器的只读配置：只带启用了的工具，没启用的字段一律不出现。
 */
export interface AnalyticsPublic {
  baidu?: Baidu | null;
  cnzz?: Cnzz | null;
  custom?: Custom | null;
  exclude_paths?: ExcludePaths1;
  ga4?: Ga4 | null;
  plausible?: Plausible | null;
  umami?: Umami | null;
}
export interface AnalyticsSave {
  baidu?: Baidu;
  cnzz?: Cnzz;
  custom?: Custom;
  enabled?: Enabled17;
  exclude_paths?: ExcludePaths2;
  ga4?: Ga4;
  plausible?: Plausible;
  umami?: Umami;
}
export interface AssetFolder {
  description?: Description3;
  id: Id9;
  name: Name9;
  parent_id?: ParentId;
}
/**
 * 表资产存储概览，只读。原来的「复制到数据库」（存储目标 / 物化任务）2026-11-30 已删除。
 */
export interface AssetStorageOverview {
  sources: Sources;
  updates: Updates;
  versions: Versions;
}
export interface AssetSourceRecord {
  detail: Detail;
  kind: Kind7;
  name: Name10;
  resource_id?: ResourceId;
}
export interface AssetUpdateEntry {
  detail: Detail1;
  kind: Kind8;
  name: Name11;
  resource_id: ResourceId1;
}
export interface AssetStoredVersion {
  created_at: CreatedAt2;
  is_current: IsCurrent;
  query_copy_at?: QueryCopyAt;
  row_count: RowCount;
  version_id: VersionId;
}
export interface BuildProgress {
  current_started_at?: CurrentStartedAt;
  current_table?: CurrentTable;
  done?: Done;
  rows?: Rows1;
  total?: Total2;
}
/**
 * 一个 provider 的全部信息（不含各版本快照）。
 */
export interface Capability {
  credentials?: Credentials;
  description?: Description4;
  enabled?: Enabled18;
  icon?: Icon;
  id: Id10;
  kind: Kind9;
  label: Label8;
  latest_version?: LatestVersion;
  memory_mb?: MemoryMb;
  source?: ProviderSource;
  timeout_seconds?: TimeoutSeconds2;
  tool_count?: ToolCount;
  tools?: Tools;
  updated_at?: UpdatedAt6;
  updated_by?: UpdatedBy5;
}
export interface Credentials {
  [k: string]: string;
}
/**
 * provider 的"从哪来"。三种 kind 各用其中一部分。
 *
 * 分成三个字段而不是一个 `dict`，是为了让"这个 provider 缺什么"在契约层就能拦下来
 * （见 `CapabilityDraft._check`），而不是等到发现阶段才报一个含糊的错。
 */
export interface ProviderSource {
  base_url?: BaseUrl4;
  package_digest?: PackageDigest;
  package_name?: PackageName;
  schema_text?: SchemaText;
  server_url?: ServerUrl;
}
/**
 * provider 里的一个 tool。
 */
export interface ToolSpec {
  description?: Description5;
  label?: Label9;
  name: Name12;
  output_shape?: OutputShape;
  params?: Params1;
  raw?: Raw1;
  safe_to_repeat?: SafeToRepeat;
}
export interface OutputShape {
  [k: string]: unknown;
}
/**
 * 一个 tool 的一个参数，三种 provider 归一之后的样子。
 */
export interface ToolParam {
  default?: Default1;
  description?: Description6;
  label?: Label10;
  name: Name13;
  options?: Options;
  raw?: Raw;
  required?: Required;
  type?: Type;
}
export interface Default1 {
  [k: string]: unknown;
}
/**
 * 下拉框的一项。
 *
 * **值和显示名必须分开。** 合成一个字符串的话，Dify 插件那种
 * `{value: allowed, label: {zh_Hans: 白名单内}}` 会把"白名单内"当成值传下去——
 * 插件收到一个它不认识的枚举，行为是什么都不做或者按默认分支走，
 * **不报错**。这个坑是实测踩出来的。
 */
export interface ToolOption {
  label?: Label11;
  value: Value1;
}
export interface Raw {
  [k: string]: unknown;
}
export interface Raw1 {
  [k: string]: unknown;
}
/**
 * 新建或改一个 provider。
 */
export interface CapabilityDraft {
  credentials?: Credentials1;
  description?: Description7;
  enabled?: Enabled19;
  icon?: Icon1;
  kind: Kind10;
  label: Label12;
  memory_mb?: MemoryMb1;
  source?: ProviderSource;
  timeout_seconds?: TimeoutSeconds3;
}
export interface Credentials1 {
  [k: string]: string;
}
/**
 * 列表里的一条。
 */
export interface CapabilitySummary {
  description?: Description8;
  enabled?: Enabled20;
  icon?: Icon2;
  id: Id11;
  kind: Kind11;
  label: Label13;
  latest_version?: LatestVersion1;
  tool_count?: ToolCount1;
  updated_at?: UpdatedAt7;
  updated_by?: UpdatedBy6;
}
/**
 * 哪条流程、哪个节点在用这个能力，钉在哪一版。
 *
 * **这是能力页存在的主要理由。** 版本注册表让"升级不影响已有流程"在数据结构上
 * 成立了，但没有任何地方能看见影响面——看不见就等于没有。
 */
export interface CapabilityUsage {
  flow_version: FlowVersion;
  node_id: NodeId;
  node_label: NodeLabel;
  pinned_version: PinnedVersion;
  stale?: Stale;
  tool_name: ToolName;
  workflow_id: WorkflowId;
  workflow_name: WorkflowName;
}
/**
 * 一次发现的结果，不可变。
 */
export interface CapabilityVersion {
  created_at?: CreatedAt3;
  created_by?: CreatedBy1;
  note?: Note;
  provider_id: ProviderId1;
  tools?: Tools1;
  version: Version2;
}
export interface ClientSummary {
  client_id: ClientId;
  created_at: CreatedAt4;
  enabled: Enabled21;
  id: Id12;
  last_used_at: LastUsedAt;
  name: Name14;
  scopes: Scopes;
}
/**
 * 活动记录里的一条（版本管理 spec §8：应用和发布一条时间线，可按资源筛选）。
 *
 * `type = "apply"` 时 `apply` 有值（报表应用，P2a 起；模型应用 P2b 起，含排队中 / 上线中的，
 * 所有人都看得到；`failed` / `stale` 只给发起人自己）；
 * `type = "publish"` 时 `publish` 有值（草稿发布）。
 * `changes` 最多 8 项，`changed_total` 是全部项数。
 */
export interface CodeActivityItem {
  apply?: CodeApplyRecord | null;
  at: At;
  changed_total: ChangedTotal;
  changes: Changes;
  created_by: CreatedBy3;
  created_by_name: CreatedByName2;
  id: Id15;
  publish?: CodePublishRecord | null;
  title: Title6;
  type: Type2;
}
/**
 * 一次应用的记录。
 *
 * `environment_commit` 为空 = 报表已经生效，但空间里还有一次发布在上线，
 * 环境整体还没到这个提交。
 * 模型应用（P2b）是异步的：`queued`（排队，`deployment_id` 为空 = 还在等环境空出来）→ `building`
 * （它那一单部署在编译 / 切换）→ `applied` / `failed` / `stale`（上线前别人改了同一份内容）。
 * 排队期间主线不动，`candidate_commit` 是候选提交；生效时主线和环境在同一个事务里切到它。
 */
export interface CodeApplyRecord {
  approved_by?: ApprovedBy;
  base_commit: BaseCommit;
  candidate_commit?: CandidateCommit;
  created_at: CreatedAt5;
  created_by: CreatedBy2;
  created_by_name?: CreatedByName;
  deployment_id?: DeploymentId;
  environment_commit?: EnvironmentCommit;
  error?: Error2;
  finished_at?: FinishedAt;
  id: Id13;
  issues?: Issues;
  note?: Note1;
  progress?: CodeApplyProgress | null;
  request?: Request;
  resources: Resources;
  result_id?: ResultId;
  state: State;
  title?: Title4;
}
/**
 * 失败的一条具体问题（界面按树展示：资源 → 资源里的位置 → 问题）。
 *
 * 以前这些问题被拼成一串「；」隔开的文字塞进 `error`，几十处问题时整屏的 tooltip 没法读
 * （比如数据集去掉几十列、上线时模型编译失败）。`error` 现在只留一句摘要。
 */
export interface CodeFailureIssue {
  code?: Code;
  message: Message3;
  path?: Path;
  resource_code: ResourceCode;
  resource_kind: ResourceKind;
  resource_name?: ResourceName;
  severity?: Severity;
  views?: Views4;
}
/**
 * 在途模型应用走到哪了（P2b）：`waiting` 排在别人后面（`ahead` 按先后，最多 5 项，
 * `ahead_total` 是全部）；
 * `compiling` 它那一单部署在编译 / 构建 / 准备模型；`switching` 在切换上线。
 */
export interface CodeApplyProgress {
  ahead?: Ahead;
  ahead_total?: AheadTotal;
  stage: Stage;
}
/**
 * 排在一次模型应用前面的：环境里正在跑的那单部署（`deployment`），或更早排队的模型应用（`apply`）。
 * `title`：应用的说明 / 部署那个提交的说明首行。
 */
export interface CodeApplyAhead {
  created_by_name?: CreatedByName1;
  id: Id14;
  title: Title3;
  type: Type1;
}
export interface CodeApplyResource {
  code: Code1;
  copy_of?: CopyOf;
  follow?: Follow;
  kind: Kind12;
  name?: Name15;
  op: Op;
}
/**
 * 发布前的改动清单里的一项。
 *
 * `kind == "file"` 是不属于任何资源的普通文件（`code` 和 `name` 都是路径）。
 */
export interface CodeChangedResource {
  code: Code2;
  kind: Kind13;
  name: Name16;
  status: Status1;
}
/**
 * 发布记录里的一条：已合并的变更。`id` 是变更编号（“撤销这次发布”用它）。
 *
 * `changes` 最多 8 项（资源级：种类、编码、名称、新增 / 修改 / 删除；
 * 整个资源被删的，名称取删除之前的），
 * `changed_total` 是全部项数；`live` 与 `CodePublication.live` 同一个判断：
 * 部署成功了但上线状态没追上不算。
 */
export interface CodePublishRecord {
  changed_total: ChangedTotal1;
  changes: Changes1;
  created_by: CreatedBy4;
  created_by_name: CreatedByName3;
  deployment?: CodeDeploymentSummary | null;
  id: Id17;
  live: Live;
  merge_commit: MergeCommit;
  merged_at: MergedAt;
  merged_by: MergedBy;
  merged_by_name: MergedByName;
  title: Title5;
}
export interface CodeDeploymentSummary {
  approved_by?: ApprovedBy1;
  commit: Commit;
  created_at: CreatedAt6;
  created_by: CreatedBy5;
  error: Error3;
  error_hidden?: ErrorHidden;
  finished_at: FinishedAt1;
  id: Id16;
  issues?: Issues1;
  kind: Kind14;
  phase: Phase;
  started_at: StartedAt;
  status: Status2;
}
/**
 * 不能应用的原因。`recreated` 是唯一能确认后照样应用的一类（`confirm_recreated`）。
 */
export interface CodeApplyBlocker {
  issues?: Issues2;
  kind: Kind15;
  message: Message4;
  paths?: Paths;
}
/**
 * 模型应用前的检查结果（确认框的数据）。
 *
 * `broken` / `hidden_broken`：会坏的报表——看得见的列出来，看不见的空间里的只给个数，
 * 不返回任何名字；`recreated` / `hidden_recreated` 同理（删了又建的同名成员有报表在用）。
 * `using` 是全租户里用到这个模型的
 * 报表份数（含看不见的）。`check_id` 由基线提交、请求内容和结果算出：任何一样变了就变。
 */
export interface CodeApplyCheck {
  access_refs?: AccessRefs;
  base_commit: BaseCommit1;
  blockers: Blockers;
  broken: Broken;
  check_id: CheckId;
  dependents?: CodeDependents | null;
  follow?: Follow1;
  hidden_broken?: HiddenBroken;
  hidden_recreated?: HiddenRecreated;
  recreated?: Recreated;
  renames?: Renames;
  retire_datasets?: RetireDatasets;
  using?: Using;
  warnings?: Warnings1;
}
/**
 * 模型应用会影响到的访问组 / 个人设置（设计 2026-12-11 §B1-7、§B1-8，只提醒不阻断）。
 *
 * `reason`：`model_deleted` / `view_deleted` / `fields_deleted`（`fields` 列出删掉的）
 * = 上线后这条授权失效；
 * `renamed` = 视图或字段改了名，上线时跟着改（`to_view`、`to_fields` 旧名 → 新名）。
 * `kind=override` 时 `name` 是这个人的名字。
 */
export interface CodeAccessRef {
  fields?: Fields2;
  id: Id18;
  kind: Kind16;
  name: Name17;
  reason: Reason;
  to_fields?: ToFields;
  to_view?: ToView;
  view: View2;
}
export interface ToFields {
  [k: string]: string;
}
/**
 * 一份会被这次模型改动弄坏（或受“删了又建”影响）的报表，只出现调用者看得见的空间里的。
 *
 * 本空间的 `id` 是资源编码，别的空间的是报表库条目编号；
 * `problems` 是逐条原因，`fields` 是涉及的字段编号。
 */
export interface CodeImpactReport {
  fields?: Fields3;
  id: Id19;
  kind: Kind17;
  name: Name18;
  problems: Problems;
  same_space: SameSpace;
  space_id: SpaceId1;
  space_name: SpaceName;
}
/**
 * 一个模型被什么用着（设计 2026-12-11 §B2-1）：应用 / 删除前一次看全。
 *
 * 报表只给份数（会坏的那几份另在 `broken` 里点名）；访问组、个人设置、行权限选择只算本空间的。
 */
export interface CodeDependents {
  access?: Access;
  metrics?: Metrics;
  report_spaces?: ReportSpaces;
  reports?: Reports;
  row_policy_environments?: RowPolicyEnvironments;
  usage?: CodeModelUsage | null;
}
export interface CodeDependentAccess {
  id: Id20;
  kind: Kind18;
  name: Name19;
  view: View3;
}
export interface CodeDependentMetric {
  code: Code3;
  id: Id21;
  name: Name20;
  status: Status3;
}
/**
 * 近 `days` 天经后端的取数（query_log，只出聚合：次数、人数、按渠道分；不出谁查了什么）。
 * 渠道 web 平台页面 / api 个人访问令牌 / mcp 外部 AI 客户端 / assistant 平台助手
 * / unknown 老记录；
 * PG 端口不经后端，不在这里。
 */
export interface CodeModelUsage {
  actors?: Actors;
  by_channel?: ByChannel1;
  days: Days1;
  last_at?: LastAt;
  total?: Total3;
}
export interface ByChannel1 {
  [k: string]: number;
}
/**
 * 改名会影响、要跟着改的本空间资源（P3）。模型应用：用到这个模型的报表——浏览器读出来改写，
 * 改了的作为 followers 送回（`included` = 这次请求里带了它）；数据集应用：绑这张表的模型，
 * 由服务端改写 SQL（`auto`），`changes` 是改了哪些（“amt → amount”）；`removed` 是因为列没了、
 * 又没有任何地方在用而跟着删掉的成员（“表.成员”：语义层随数据集的列更新）。
 */
export interface CodeFollow {
  auto?: Auto;
  changes?: Changes2;
  code: Code4;
  included?: Included;
  kind: Kind19;
  name?: Name21;
  removed?: Removed;
}
/**
 * 一条报表要跟着改的改名（P3，`renames.ModelRenames.report_renames`）：`view` = 视图改名
 * （`old` / `new` 是视图名，`explore` 是旧 explore 名），`field` = 字段编号改名（带视图前缀，
 * 时间维度每个粒度一条）。浏览器按顺序套给上游 rename.ts。
 */
export interface CodeRename {
  explore: Explore;
  new: New;
  old: Old;
  type: Type3;
}
/**
 * 删模型时可以一起下线的数据集：本空间里只有这个模型用它（仓库里没有别的模型、数据集、报表引用）。
 * `blocked` 非空 = 还有别的东西钉着它的数据版本（说出是谁），这次不能一起下线；
 * `included` = 这次请求里勾上了。
 */
export interface CodeRetireDataset {
  blocked?: Blocked;
  code: Code5;
  included?: Included1;
  name: Name22;
}
/**
 * 模型应用前的检查（P2b，`POST /spaces/{sid}/code/apply/check`）：只读，不写任何东西。
 */
export interface CodeApplyCheckRequest {
  followers?: Followers;
  items: Items2;
  with_datasets?: WithDatasets;
  with_reports?: WithReports;
}
/**
 * 一次应用里的一份报表（版本管理 P2a）。
 *
 * `op`：save = 新建或修改（带 `definition`）；delete = 删除；
 * move = 挪到别的目录（带 `parent`）；新建时 `directory` 是它的资源目录。
 * `base` 是读到它时的文件（新建为空），和保存同一套基线检查。
 */
export interface CodeApplyItem {
  base?: Base;
  code: Code6;
  definition?: Definition;
  directory?: Directory;
  kind: Kind20;
  name?: Name23;
  op?: Op1;
  parent?: Parent;
  recreated?: Recreated1;
}
export interface Base {
  [k: string]: string;
}
/**
 * 报表应用（版本管理 P2a，`POST /spaces/{sid}/code/apply`）。
 *
 * `idempotency_key`：同一次点击的重试都带同一个，同一个人同一个键只会应用一次。
 * `discard_draft`：我的草稿里改过其中的报表时，先把它们在草稿里恢复成线上的样子。
 */
export interface CodeApplyRequest {
  check_id?: CheckId1;
  confirm_recreated?: ConfirmRecreated;
  discard_draft?: DiscardDraft;
  followers?: Followers1;
  idempotency_key: IdempotencyKey;
  items: Items3;
  note?: Note2;
  with_datasets?: WithDatasets1;
  with_reports?: WithReports1;
}
export interface CodeChangeCreate {
  description?: Description9;
  title: Title7;
}
export interface CodeChangeDetail {
  changes: Changes3;
  conflicts: Conflicts;
  contributors: Contributors;
  created_at: CreatedAt7;
  created_by: CreatedBy6;
  description: Description10;
  external_url?: ExternalUrl;
  head: Head1;
  id: Id22;
  merge_commit: MergeCommit1;
  mergeability: CodeMergeability;
  origin?: Origin;
  pending_files: PendingFiles;
  reviews: Reviews;
  status: Status5;
  title: Title8;
  updated_at: UpdatedAt8;
  updating: Updating;
}
export interface CodeFileChange {
  path: Path1;
  status: Status4;
  uncommitted?: Uncommitted;
}
export interface CodeMergeability {
  approvals: Approvals;
  can_merge: CanMerge;
  conflicts_with_main: ConflictsWithMain;
  owners_missing: OwnersMissing;
  reasons: Reasons;
  required_approvals: RequiredApprovals;
}
export interface CodeReview {
  comment: Comment;
  commit: Commit1;
  created_at: CreatedAt8;
  current: Current;
  reviewer_id: ReviewerId;
  state: State1;
}
export interface CodeChangeSummary {
  conflicts: Conflicts1;
  created_at: CreatedAt9;
  created_by: CreatedBy7;
  external_url?: ExternalUrl1;
  head: Head2;
  id: Id23;
  origin?: Origin1;
  pending_files: PendingFiles1;
  status: Status6;
  title: Title9;
  updated_at: UpdatedAt9;
  updating: Updating1;
}
export interface CodeChangeUpdate {
  description?: Description11;
  title?: Title10;
}
export interface CodeCheck {
  issues: Issues3;
}
export interface CodeIssue {
  message: Message5;
  path: Path2;
  severity: Severity1;
}
/**
 * 清理长期没动过的手动变更（“高级”里用）：N 天没更新、没有未提交保存的才关。
 */
export interface CodeCleanupRequest {
  days?: Days2;
}
export interface CodeCleanupResult {
  closed: Closed;
}
export interface CodeCommitDetail {
  author: Author;
  changes: Changes4;
  message: Message6;
  parents: Parents;
  sha: Sha;
  time: Time;
}
export interface CodeCommitInfo {
  author: Author1;
  message: Message7;
  parents: Parents1;
  sha: Sha1;
  time: Time1;
}
export interface CodeCommitRequest {
  message?: Message8;
}
/**
 * 同步最新时两边都改了的一处，要用户选“我的 / 最新的”。
 *
 * `key` 稳定（路径 + `::` + 文件内的位置），`label` 是给人看的位置（文件级冲突为空）；
 * `mine` / `latest` 是展示用的字符串，那一边没有（被删了）就是 `None`。
 * `type`：`value` 同一处两边改成不同的值；`file_deleted` 一边删了文件、一边改了它；
 * `text` 文本按行合并有冲突（只能整份选一边）。
 */
export interface CodeConflictItem {
  code: Code7;
  key: Key3;
  kind: Kind21;
  label: Label14;
  latest?: Latest;
  mine?: Mine;
  name: Name24;
  path: Path3;
  type: Type4;
}
/**
 * 复制前的检查（确认框）：会复制哪些、哪些表带首版数据（`数据集.表`）、副本模型仍共享的数据集、阻断项。
 */
export interface CodeCopyCheck {
  base_commit: BaseCommit2;
  blockers: Blockers1;
  check_id: CheckId2;
  copied_tables?: CopiedTables;
  copies: Copies;
  shared_datasets?: SharedDatasets;
}
/**
 * 会复制的一份：原来的（种类, 编码）→ 副本编码、副本目录。
 */
export interface CodeCopyItem {
  code: Code8;
  directory: Directory1;
  kind: Kind22;
  to: To1;
}
/**
 * 复制语义模型 / 数据集（版本管理 P5，`POST /code/copy/check` 与 `/code/copy`）。
 *
 * `to`：副本的编码（空 = `原编码_copy`，占用了顺延）；模型才看 `with_datasets`
 * （它绑的本空间数据集一起复制、副本改绑副本）和 `with_reports`
 * （本空间直接用到它的图表 / 看板一起复制、改指副本）。
 * 复制时带 `idempotency_key` 和检查拿到的 `check_id`。
 */
export interface CodeCopyRequest {
  check_id?: CheckId3;
  code: Code9;
  idempotency_key?: IdempotencyKey1;
  kind: Kind23;
  note?: Note3;
  to?: To2;
  with_datasets?: WithDatasets2;
  with_reports?: WithReports2;
}
/**
 * 副本的来源（编辑页“复制自…”横幅）：原编码、复制时主线的提交、那次应用。
 */
export interface CodeCopySource {
  apply_id: ApplyId;
  code: Code10;
  created_at: CreatedAt10;
  created_by: CreatedBy8;
  kind: Kind24;
  source_code: SourceCode;
  source_commit: SourceCommit;
}
export interface CodeDeploymentDetail {
  approved_by?: ApprovedBy2;
  commit: Commit2;
  created_at: CreatedAt11;
  created_by: CreatedBy9;
  error: Error4;
  error_hidden?: ErrorHidden1;
  finished_at: FinishedAt2;
  id: Id24;
  issues?: Issues4;
  kind: Kind25;
  log: Log;
  model_compile?: ModelCompile;
  phase: Phase1;
  started_at: StartedAt1;
  status: Status7;
  timings?: Timings;
}
export interface CodeDeploymentLog {
  at: At1;
  message: Message9;
}
export interface ModelCompile {
  [k: string]: number;
}
export interface Timings {
  [k: string]: CodeDeploymentPhaseTiming;
}
/**
 * 部署一个阶段的耗时（版本管理 P2b 先量再改）。
 *
 * `work`：这一步实际干活的秒数（跨多轮推进累加）；`wall`：从进入这个阶段到离开的秒数，
 * 含“等下一轮推进”“等构建 / 副本”。还没离开的阶段 `wall` 为空。
 */
export interface CodeDeploymentPhaseTiming {
  wall?: Wall;
  work: Work;
}
export interface CodeDeploymentRequest {
  commit?: Commit3;
  kind?: Kind26;
}
export interface CodeDiffFile {
  modified: Modified;
  original: Original;
  path: Path4;
  status: Status8;
}
/**
 * 我的草稿（草稿与发布）：编辑页读写的那份变更。
 *
 * `review` = 已申请发布、等批准，仍是同一份草稿。
 * `returned`：草稿是 `open`、最近一条评审是“退回”、而且退回的就是现在这个头时才有值；
 * 申请人改过内容再申请（头变了）、或重新进入 `review` 之后就没有了。
 */
export interface CodeDraft {
  changed: Changed;
  head: Head3;
  id: Id25;
  items?: Items4;
  returned?: CodeReturned | null;
  status: Status9;
  updated_at: UpdatedAt10;
}
/**
 * 审批人退回时留下的话（草稿回到申请人手里，`by_name` 查不到人名时是用户编码）。
 */
export interface CodeReturned {
  at: At2;
  by: By;
  by_name: ByName;
  comment: Comment1;
}
/**
 * 只放弃我的草稿里这几份报表的修改（报表编辑页的横幅，P2a）：恢复成草稿起点的样子，别的修改不动。
 */
export interface CodeDraftDiscard {
  resources: Resources1;
}
export interface CodeEnvironmentOut {
  active: CodeDeploymentSummary | null;
  approvers?: Approvers;
  auto_deploy: AutoDeploy;
  connections: Connections;
  deployed_commit: DeployedCommit;
  deployment: CodeDeploymentSummary | null;
  id: Id26;
  inherit?: Inherit;
  name: Name25;
  pending?: CodeDeploymentSummary | null;
  refresh_cron: RefreshCron;
  revision: Revision;
  row_policies: RowPolicies;
  row_policy_ineffective?: RowPolicyIneffective;
  row_policy_production?: RowPolicyProduction;
  separate_author?: SeparateAuthor;
  uploads: Uploads;
}
export interface Connections {
  [k: string]: string;
}
export interface RowPolicies {
  [k: string]: RowPolicyChoice;
}
/**
 * 模型的行权限：用规则筛 cube 维度成员（可以几条，**同时生效取交集**），或明确不受限。二选一。
 *
 * 一条规则写在 `policy_id` + `member`（老写法）；两条及以上写在 `rules`（第三批 #8）。
 * `rules` 里只有一条时规整回老写法：环境设置、发布产物、语义哈希里的存量形状一个字节不变
 * （语义哈希变了编译键就变，刷新时模型会停在旧快照）。读规则一律经 `rules_of()`。
 */
export interface RowPolicyChoice {
  member?: Member;
  policy_id?: PolicyId;
  public_cubes?: PublicCubes;
  rules?: Rules;
  unrestricted?: Unrestricted;
  view_access?: ViewAccess;
}
/**
 * 模型上的一条行权限：用规则 `policy_id` 的取值筛 cube 维度成员 `member`。
 */
export interface RowPolicyRule {
  member: Member1;
  policy_id: PolicyId1;
}
export interface Uploads {
  [k: string]: string;
}
export interface CodeEnvironmentSave {
  approvers?: Approvers1;
  auto_deploy?: AutoDeploy1;
  connections?: Connections1;
  expected_revision: ExpectedRevision;
  refresh_cron?: RefreshCron1;
  row_policies?: RowPolicies1;
  separate_author?: SeparateAuthor1;
  uploads?: Uploads1;
}
export interface Connections1 {
  [k: string]: string;
}
export interface RowPolicies1 {
  [k: string]: RowPolicyChoice;
}
export interface Uploads1 {
  [k: string]: string;
}
export interface CodeFile {
  blob: Blob;
  content: Content;
  path: Path5;
  uncommitted?: Uncommitted1;
}
/**
 * `expected_blob` 是打开文件时看到的版本（新文件为空）。和服务器当前版本对不上即 409，
 * 客户端保留文本——两个人在同一个变更里改同一个文件时，后保存的人不会悄悄覆盖前一个。
 */
export interface CodeFileSave {
  content: Content1;
  expected_blob?: ExpectedBlob;
  path: Path6;
}
/**
 * 一个变更的影响：改了哪些资源，以及因此要跟着重新验证、重建的下游。
 */
export interface CodeImpact {
  affected: Affected;
  changed: Changed1;
}
export interface CodeResourceRef {
  code: Code11;
  kind: Kind27;
  name: Name26;
}
/**
 * 轮换租户代码对象数据密钥的结果（代码管理阶段 5a）：之后的新对象用这一版加密。
 */
export interface CodeKeyRotation {
  version: Version3;
}
/**
 * 本租户代码对象加密的状态（代码管理阶段 5a）。`source`：主密钥在哪（没开加密为空）；
 * `versions` 只列已经建出来的数据密钥——第一次写对象时才建第一版。
 */
export interface CodeKeyStatus {
  source: Source1;
  versions: Versions1;
}
export interface CodeKeyVersion {
  created_at: CreatedAt12;
  version: Version4;
}
/**
 * 发布前的预检（只读）：改了什么、影响哪些下游、能不能发、发了会发生什么。
 *
 * `approval`：`none` = 仓库没保护，发布即合并；`self` = 我能批准自己，发布即合并；
 * `needed` = 要有人批准（申请发布）。`blockers` 和 `publish` 同源：
 * 预检说被拦，发布就一定 `blocked`。
 */
export interface CodePreflight {
  affected: Affected1;
  approval: Approval;
  blockers: Blockers2;
  changes: Changes5;
  warnings: Warnings2;
}
/**
 * 不能发布的原因（结构化：前端按类别写文案，不解析字符串）。
 */
export interface CodePublishBlocker {
  kind: Kind28;
  message: Message10;
  paths?: Paths1;
}
/**
 * 此刻（90 秒内）还有谁也打开了这个资源，不含自己。只是提示，不影响任何保存 / 发布。
 */
export interface CodePresence {
  others?: Others;
}
export interface CodePresenceUser {
  last_seen_at: LastSeenAt;
  user_id: UserId;
  user_name: UserName;
}
/**
 * 编辑页的心跳：我此刻打开了这个资源。
 */
export interface CodePresenceBeat {
  code: Code12;
  kind: Kind29;
}
/**
 * 变更里的一单预览构建（总纲 §3.2）。`usable`：构建成功、版本还在（变更没合并 / 关闭），
 * 变更内的模型预览会用它。
 */
export interface CodePreviewBuild {
  created_at: CreatedAt13;
  dataset: Dataset;
  error?: Error5;
  finished_at?: FinishedAt3;
  job_id: JobId;
  status: Status10;
  usable: Usable;
}
/**
 * 变更里的模型编译成的预览产物：钉生产已上线的数据版本（变更里做过预览构建的数据集用
 * 预览构建的那一版），用环境的行权限选择。
 */
export interface CodePreviewModel {
  artifact_id: ArtifactId;
  members: Members1;
  model: Model6;
  snapshot_set_id: SnapshotSetId;
  timezone: Timezone;
  views: Views5;
}
export interface PublishedSemanticView {
  description?: Description12;
  dimensions: Dimensions;
  localizations?: Localizations1;
  measures: Measures;
  name: Name30;
  synonyms?: Synonyms1;
  title?: Title12;
}
export interface PublishedSemanticMember {
  agg_type?: AggType;
  decimals?: Decimals;
  description?: Description13;
  drill_members?: DrillMembers;
  filter_values?: FilterValues;
  format?: Format1;
  label: Label16;
  localizations?: Localizations;
  metric?: MetricBadge | null;
  name: Name29;
  sql?: Sql;
  synonyms?: Synonyms;
  type: Type5;
  unit?: Unit2;
}
export interface FilterValue {
  label?: Label15;
  value: Value2;
}
export interface Localizations {
  [k: string]: LocalizedText;
}
export interface LocalizedText {
  description?: Description14;
  label?: Label17;
  name?: Name27;
  title?: Title11;
}
/**
 * 字段树上的标记：取数页 / 图表编辑器的度量旁带上它（`/schema` 的成员）。
 */
export interface MetricBadge {
  code?: Code13;
  featured?: Featured;
  id: Id27;
  name: Name28;
  status: Status11;
}
export interface Localizations1 {
  [k: string]: LocalizedText;
}
/**
 * 对预览产物发一次查询。产物必须是这个变更编译出来的，服务端核对后才用。
 */
export interface CodePreviewQuery {
  artifact_id: ArtifactId1;
  cursor?: Cursor;
  join?: QueryJoin | null;
  model_id: ModelId;
  /**
   * Ad-hoc members (custom measures, bins, table calcs) named x_...; use as view.x_name
   */
  overlay?: QueryOverlay | null;
  /**
   * Columns (x_c0...), filter and sort on the result rows
   */
  post?: PostProcess | null;
  query: CubeLoadQuery;
  release_id?: ReleaseId;
  snapshot_set_id?: SnapshotSetId1;
  view: View4;
  view_as?: ViewAs;
}
export interface QueryJoin {
  columns?: JoinColumns;
  group_by?: JoinGroupBy;
  how?: JoinHow;
  on: JoinOn;
  table: Table;
  where?: JoinWhereList;
}
export interface QueryJoinKey {
  column: Column;
  member: Member2;
}
export interface QueryJoinWhere {
  column: Column1;
  operator: JoinOperator;
  values?: JoinValues;
}
export interface QueryOverlay {
  bins?: Bins;
  calculations?: Calculations;
  measures?: Measures1;
}
export interface OverlayBin {
  base: Base1;
  groups?: Groups;
  kind: Kind30;
  label?: Label19;
  name: Name31;
  other_label?: OtherLabel;
  ranges?: Ranges;
  width?: Width;
}
export interface OverlayGroup {
  label: Label18;
  values: Values;
}
export interface OverlayRange {
  lower?: Lower;
  upper?: Upper;
}
export interface OverlayCalculation {
  descending?: Descending;
  granularity?: OverlayGranularity;
  kind: Kind31;
  label?: Label20;
  measure: Measure;
  name: Name32;
  partition?: Partition;
  time_dimension?: TimeDimension;
}
export interface OverlayMeasure {
  aggregation: OverlayAggregation;
  base?: Base2;
  filters?: OverlayFilters;
  label?: Label21;
  name: Name33;
  percentile?: Percentile;
  source?: Source2;
}
export interface OverlayFilter {
  member: Member3;
  operator: Operator;
  values?: Values1;
}
export interface PostProcess {
  calculations?: PostCalculations;
  order?: PostOrder;
  where?: PostWhere;
}
/**
 * DuckDB expression on result rows; double-quote keys ("view.amount").
 */
export interface PostCalculation {
  label?: PostLabel;
  name: PostColumnName;
  sql: PostExpression;
  whole_column?: PostWholeColumn;
}
export interface CubeLoadQuery {
  compareShape?: Compareshape;
  dimensions?: Dimensions1;
  filters?: Filters;
  limit?: Limit;
  measures?: Measures2;
  offset?: Offset;
  order?: Order;
  responseFormat?: Responseformat;
  segments?: Segments;
  timeDimensions?: Timedimensions;
  timezone?: Timezone1;
  total?: Total4;
  ungrouped?: Ungrouped;
}
export interface CubeFilter {
  and?: And;
  member?: Member4;
  operator?: Operator1;
  or?: Or;
  values?: Values2;
}
export interface CubeTimeDimension {
  compareDateRange?: Comparedaterange;
  dateRange?: Daterange;
  dimension: Dimension;
  granularity?: Granularity;
}
/**
 * 问题清单的一条（版本管理 spec §6.1）：哪个资源、哪一处、引用了什么找不到。
 *
 * `error_type` 照 Lightdash `ValidationErrorType` 取我们用得上的：model（模型 / 视图不在）、
 * dimension / metric（维度 / 度量不在）、custom_metric（自定义指标的基础字段不在）、filter（筛选
 * 的字段不在）、sorting（排序的字段不在）、chart（看板引用的图表不在或本身有问题）、binding
 * （模型 / 透视表绑的数据集表不在）、definition（定义本身解码出错）、duplicate_field（同一视图里
 * 两个字段拼出了同一个字段编号，报表引用它取到哪一个不确定）。
 *
 * `file` + `pointer` 是给程序定位的（P4 修复用）：资源目录里的哪个文件、文件内容里的 JSON Pointer
 * （如 `chart.yaml` 的 `/config/metricQuery/filters/dimensions/and/1/target/fieldId`）；整份资源的
 * 问题两者可能为空。`problem_id` 由（种类、编码、文件、位置、类型、字段）算出，
 * 同一个问题每次检查都一样。
 */
export interface CodeProblem {
  code: Code14;
  error_type: ErrorType;
  explore?: Explore1;
  field?: Field;
  file?: File;
  kind: Kind32;
  location: Location;
  message: Message11;
  name: Name34;
  pointer?: Pointer;
  problem_id?: ProblemId;
  severity?: Severity2;
  suggestion?: Suggestion;
  suggestion_label?: SuggestionLabel;
  table?: Table1;
}
/**
 * 问题清单。检查的是 `environment` 环境**已部署的提交** `checked_commit`（线上的样子）；
 * 还没部署过时为 None、清单为空。`access` 不看提交：按现在的访问组和线上模型算。
 */
export interface CodeProblems {
  access?: Access1;
  checked_at: CheckedAt;
  checked_commit?: CheckedCommit;
  environment?: Environment;
  problems: Problems1;
}
/**
 * 数据权限里的失效引用（设计 2026-12-11 §B2-4、§B2-6）：访问组 / 个人设置（`id` 是账号编号、
 * `name` 是他的名字）/
 * 生产环境行权限选择（`kind=row_policy`，`id` 是模型编码）指着下线 / 删除的模型、视图、字段。
 * 在空间设置的「数据权限」里移除。
 */
export interface CodeAccessProblem {
  id: Id28;
  kind: Kind33;
  missing_fields?: MissingFields;
  model: Model7;
  model_name?: ModelName;
  name: Name35;
  status: Status12;
  view?: View5;
  view_title?: ViewTitle;
}
/**
 * main 的保护规则。三项都关时 main 不受保护：编写者可直接合并自己的变更。
 */
export interface CodeProtection {
  allow_self_approval?: AllowSelfApproval;
  always_confirm_reports?: AlwaysConfirmReports;
  require_code_owner_review?: RequireCodeOwnerReview;
  required_approvals?: RequiredApprovals1;
}
/**
 * 发布之后上没上线：生产环境部署的提交等于或包含这次合并的提交才算 `live`。
 */
export interface CodePublication {
  deployment: CodeDeploymentSummary | null;
  live: Live1;
  merge_commit: MergeCommit2;
  merged: Merged;
}
/**
 * 批准并发布：批准意见可不写。
 */
export interface CodePublishDecision {
  comment?: Comment2;
}
/**
 * 申请人的结果提示：我的草稿被别人批准并发布了。
 */
export interface CodePublishOutcome {
  id: Id29;
  merged_at: MergedAt1;
  merged_by: MergedBy1;
  merged_by_name: MergedByName1;
  title: Title13;
}
/**
 * 发布草稿：发布说明可不写，不写就按改动的资源自动生成。
 */
export interface CodePublishRequest {
  ask_admin?: AskAdmin;
  note?: Note4;
}
/**
 * “待我批准”里的一条发布申请。
 *
 * `changed` 只看提交上来的头；`stale_work` = 申请之后又保存、还没提交的文件数，大于 0 时审批人
 * 不能批准（要申请人重新申请）；`my_review` 只看当前头上我的最新一条评审，头变了就是 `none`。
 */
export interface CodePublishRequestItem {
  changed: Changed2;
  created_by: CreatedBy10;
  created_by_name: CreatedByName4;
  id: Id30;
  my_review: MyReview;
  stale_work: StaleWork;
  title: Title14;
  updated_at: UpdatedAt11;
}
/**
 * `published` = 已合并，部署随后进行（`deployment_id` 为空表示还没排上，之后会追上）；
 * `awaiting_approval` = 已申请发布，等有批准权的人；`blocked` = 有阻断项，草稿原样没动。
 */
export interface CodePublishResult {
  blockers?: Blockers3;
  deployment_id?: DeploymentId1;
  merge_commit?: MergeCommit3;
  needs_admin?: NeedsAdmin;
  state: State2;
}
/**
 * 仓库用量与本租户配额（代码管理阶段 5b）：文件数、主线树的字节数、未关闭的变更数。
 */
export interface CodeQuotaUsage {
  bytes: Bytes;
  files: Files;
  max_bytes: MaxBytes;
  max_files: MaxFiles;
  max_open_changes: MaxOpenChanges;
  open_changes: OpenChanges;
}
/**
 * 一个资源引用了谁、被谁引用（只看仓库里写着的引用）。
 */
export interface CodeReferences {
  downstream?: Downstream;
  used_by: UsedBy;
  uses: Uses;
}
export interface CodeRemote {
  api_url?: ApiUrl;
  broken_issues?: BrokenIssues;
  broken_sha?: BrokenSha;
  credential: Credential;
  enabled?: Enabled22;
  error?: Error6;
  fetched_sha?: FetchedSha;
  hook_token?: HookToken;
  mode?: Mode;
  next_attempt_at?: NextAttemptAt;
  pending?: Pending;
  provider?: Provider2;
  pushed?: Pushed;
  synced_at?: SyncedAt;
  url: Url1;
  username?: Username;
}
export interface Pushed {
  [k: string]: string;
}
/**
 * 外部 Git 同步的绑定（代码管理阶段 4a：镜像，平台为主、单向推到外部）。
 *
 * 令牌不出现在这里：`credential` 是凭证编号，按仓库所在空间解析（同工作流里的 `{{secret.x}}`）。
 * 地址只收 http/https，且不能内嵌账号口令——那等于把令牌明文写进配置。
 */
export interface CodeRemoteSave {
  api_url?: ApiUrl1;
  credential: Credential1;
  enabled?: Enabled23;
  mode?: Mode1;
  provider?: Provider3;
  url: Url2;
  username?: Username1;
}
export interface CodeRepoSummary {
  apply_blocked_reason?: ApplyBlockedReason;
  apply_ready?: ApplyReady;
  default_branch: DefaultBranch;
  head: Head4;
  id: Id31;
  level: Level;
  model_apply_ready?: ModelApplyReady;
  protected: Protected;
  protection: CodeProtection;
  review_required?: ReviewRequired;
  space_id: SpaceId2;
}
export interface CodeResource {
  code: Code15;
  directory: Directory2;
  errors: Errors;
  kind: Kind34;
  name: Name36;
  warnings: Warnings3;
}
/**
 * 删除整个资源目录。`base` 同保存：读到资源时的 `files`，和服务器当前不一致即 409。
 */
export interface CodeResourceDelete {
  base: Base3;
}
export interface Base3 {
  [k: string]: string;
}
export interface CodeResourceDocument {
  code: Code16;
  definition: Definition1;
  directory: Directory3;
  files: Files1;
  issues: Issues5;
  kind: Kind35;
  name: Name37;
}
export interface Files1 {
  [k: string]: string;
}
/**
 * 报表换目录（目录页里的「移动」）：资源目录挪到 `parent` 下，编码不变、引用不用改。
 * `parent` 是相对仓库根的目录，空 = 根目录；部署后报表进对应的文件夹。
 */
export interface CodeResourceMove {
  parent?: Parent1;
}
/**
 * 改编码：资源目录改名，仓库里引用它的地方在同一个变更里一起改（总纲 §2.1）。
 */
export interface CodeResourceRename {
  to: To3;
}
/**
 * `base` 是读到资源时的 `files`；新建资源传空。和服务器当前不一致即 409。
 */
export interface CodeResourceSave {
  base?: Base4;
  definition: Definition2;
  directory?: Directory4;
  name?: Name38;
}
export interface Base4 {
  [k: string]: string;
}
export interface Definition2 {
  [k: string]: unknown;
}
/**
 * “撤销这次发布”的结果：已经把发布之前的内容放进了我的草稿（还没发布）。
 *
 * `restored`：恢复进草稿的资源 / 文件，状态相对**现在的线上**——那次发布新增的现在是 `deleted`，
 * 删掉的现在是 `added`，修改的还是 `modified`；`skipped`：那次发布之后又被改过、没有恢复的
 * （状态沿用那次发布里的，不去覆盖别人之后的修改）。
 */
export interface CodeRestoreResult {
  draft: CodeDraft;
  restored: Restored;
  skipped: Skipped;
}
/**
 * 退回修改：必须写原因，申请人在草稿条里看到。
 */
export interface CodeReturnRequest {
  comment: Comment3;
}
/**
 * 撤销这次应用。`discard_draft` 同应用：我的草稿里改过这些报表时，先在草稿里恢复它们。
 */
export interface CodeRevertRequest {
  discard_draft?: DiscardDraft1;
}
/**
 * 撤销的结果：`record` 是撤销本身这次应用；`skipped` 是之后又被改过、没有恢复的报表。
 */
export interface CodeRevertResult {
  record: CodeApplyRecord;
  skipped: Skipped1;
}
export interface CodeReviewCreate {
  comment?: Comment4;
  state: State3;
}
/**
 * `POST /changes/{change}/preview/models/{code}/row-coverage` 的回复：对正在编辑的定义
 * （草稿 / 编辑暂存，同试查询用的那份）逐视图逐表跑部署用的同一个探针，
 * 只编译不取数、不因“连不到”抛错。行权限选择取生产环境的设置（同部署）。
 */
export interface CodeRowCoverage {
  model: Model8;
  views: Views6;
}
export interface CodeRowCoverageView {
  ambiguous?: Ambiguous;
  member?: Member5;
  message?: Message12;
  policy_name?: PolicyName;
  status: Status13;
  unreachable_tables?: UnreachableTables;
  view: View6;
}
export interface Ambiguous {
  [k: string]: string[][];
}
/**
 * 编辑暂存里新建、还没上线过的模型（`GET /code/row-policy-candidates`）：
 * 部署页「模型的数据权限」据此给它先选好行权限。只有编码、名字和作者，不带定义（暂存是作者自己的）。
 */
export interface CodeRowPolicyCandidate {
  code: Code17;
  name: Name39;
  user_id: UserId1;
}
/**
 * 只改模型的数据范围（`PUT /environments/{name}/row-policies`）：整份换掉环境里的
 * `row_policies`，不碰连接映射、上传映射、审批人这些要仓库管理员的设置。
 * 模型编码 → 选的规则 + 被筛成员，或标不受限。
 */
export interface CodeRowPolicyMapping {
  deploy?: Deploy;
  expected_revision: ExpectedRevision1;
  row_policies?: RowPolicies2;
}
export interface RowPolicies2 {
  [k: string]: RowPolicyChoice;
}
/**
 * `PUT /environments/{name}/row-policies` 的回复：环境 + 这次保存排的部署。
 *
 * `deployment_id` 空 = 没排部署：没要求（`deploy` 为假），或 `deploy_skipped` 写明原因——
 * `never_deployed` 环境还没上线过、没有已上线的提交可重放（第一次部署会带上这个选择）；
 * `protected` 受保护环境上线要审批人批准，`rowpolicy.bind` 不能代替、也不能顶掉别人
 * 等批准的那一单，只保存、走原来的审批流程。
 */
export interface CodeRowPolicySaved {
  active: CodeDeploymentSummary | null;
  approvers?: Approvers2;
  auto_deploy: AutoDeploy2;
  connections: Connections2;
  deploy_skipped?: DeploySkipped;
  deployed_commit: DeployedCommit1;
  deployment: CodeDeploymentSummary | null;
  deployment_id?: DeploymentId2;
  id: Id32;
  inherit?: Inherit1;
  name: Name40;
  pending?: CodeDeploymentSummary | null;
  refresh_cron: RefreshCron2;
  revision: Revision1;
  row_policies: RowPolicies3;
  row_policy_ineffective?: RowPolicyIneffective1;
  row_policy_production?: RowPolicyProduction1;
  separate_author?: SeparateAuthor2;
  uploads: Uploads2;
}
export interface Connections2 {
  [k: string]: string;
}
export interface RowPolicies3 {
  [k: string]: RowPolicyChoice;
}
export interface Uploads2 {
  [k: string]: string;
}
/**
 * 仓库内搜索（总纲 §3.1"编译索引供搜索"）：按路径和内容找，不区分大小写。
 */
export interface CodeSearch {
  matches: Matches;
  truncated: Truncated;
}
/**
 * 搜到的一处：`line` 为 0 表示是文件路径本身对上了。
 */
export interface CodeSearchMatch {
  line: Line;
  path: Path7;
  text: Text;
}
/**
 * 主线上在草稿的基线之后被别人改过的资源。`also_edited`：我的草稿也改了它（同步时可能要选）。
 */
export interface CodeStaleResource {
  also_edited: AlsoEdited;
  changed_at: ChangedAt;
  changed_by: ChangedBy;
  changed_by_name: ChangedByName;
  code: Code18;
  kind: Kind36;
  name: Name41;
  status: Status14;
}
/**
 * 草稿过期了没有：`stale` 为空就是基线已经是最新的。`main` 是此刻的主线提交。
 */
export interface CodeStaleness {
  main: Main;
  stale: Stale1;
}
/**
 * 我的一份编辑暂存：不进 Git，只有自己读得到。
 * `base` 是开始编辑时的线上文件（应用时作为基线）。
 */
export interface CodeStash {
  base: Base5;
  code: Code19;
  definition: Definition3;
  kind: Kind37;
  revision: Revision2;
  updated_at: UpdatedAt12;
}
export interface Base5 {
  [k: string]: string;
}
export interface Definition3 {
  [k: string]: unknown;
}
/**
 * 写编辑暂存（P2b，`PUT /code/stash/{kind}/{code}`）。
 *
 * `expected_revision`：上次读到 / 写成的版本号；没有暂存时不带（为空）。和服务端那份对不上 →
 * 409 `STASH_CONFLICT`，服务端那份不变、随错误返回（`params.stash`）——另一个标签页写过了。
 */
export interface CodeStashSave {
  base?: Base6;
  definition: Definition4;
  expected_revision?: ExpectedRevision2;
}
export interface Base6 {
  [k: string]: string;
}
export interface Definition4 {
  [k: string]: unknown;
}
/**
 * 同步最新：`choices` 是用户对冲突项的选择（`key` → `mine` / `latest`）；
 * `main` 是他看到冲突时的主线提交，主线又动了就不应用选择、重新返回冲突。
 */
export interface CodeSyncRequest {
  choices?: Choices;
  main?: Main1;
}
export interface Choices {
  [k: string]: "mine" | "latest";
}
/**
 * `up_to_date` 已经是最新；`merged` 已同步（`brought_in` 是带进来的资源）；
 * `conflicts` 有两边都改了的地方，草稿没动，等用户选。
 */
export interface CodeSyncResult {
  brought_in?: BroughtIn;
  conflicts?: Conflicts2;
  draft: CodeDraft;
  main: Main2;
  state: State4;
}
export interface CodeTree {
  commit: Commit4;
  files: Files2;
}
export interface CodeTreeEntry {
  blob: Blob1;
  path: Path8;
  status?: Status15;
  uncommitted?: Uncommitted2;
}
/**
 * 进行中（或刚结束）的一个构建任务。
 */
export interface CollectionBuildJob {
  actor_id?: ActorId1;
  cancel_requested?: CancelRequested;
  collection_id: CollectionId;
  created_at: CreatedAt14;
  definition_revision?: DefinitionRevision;
  error?: Error7;
  follow?: CollectionFollow | null;
  job_id: JobId1;
  kind: Kind38;
  progress?: BuildProgress;
  snapshot_number?: SnapshotNumber1;
  started_at?: StartedAt3;
  status: Status17;
  trigger: Trigger;
}
/**
 * 刷新作业构建成功之后的两步：等这一版每张表的副本发布到查询库，再把绑它的已发布模型切过去。
 *
 * 只有有已发布模型绑着这个数据集时才有；这两步走完之前作业仍是 running（不能先报成功、
 * 模型却还在读旧数据）。`stage`：replicas → models → done / failed；`waiting` 是眼下在等什么。
 */
export interface CollectionFollow {
  error?: Error8;
  finished_at?: FinishedAt4;
  models?: Models2;
  snapshot_number?: SnapshotNumber;
  stage: Stage1;
  started_at: StartedAt2;
  waiting?: Waiting;
}
/**
 * 一次刷新之后，一个绑了这个数据集的已发布模型切没切到新数据（定时刷新第 1 期）。
 *
 * `advanced`：切过去了；`unchanged`：本来就在这一版（或更新的一版）上、或绑的不是这一版定义；
 * `blocked`：没切——`reason` 写明为什么（数据结构变了、编译出的模型变了、绑定解析失败……），
 * 模型继续出上一份数据。版本号是数据集的版本号（第 N 版），不是数据版本编号。
 */
export interface ModelFollow {
  from_version?: FromVersion;
  model_id: ModelId1;
  reason?: Reason1;
  status: Status16;
  to_version?: ToVersion;
}
/**
 * 一列里都有哪些值，给筛选器当勾选清单用。
 *
 * `distinct` 是"一共有多少种"，`values` 只是其中的前若干种——清单列了 200 个
 * 而实际有 5 万种时，界面要说得出来，不能让人勾完这 200 个就以为是全选。
 */
export interface CollectionColumnValues {
  column: Column2;
  distinct?: Distinct;
  truncated?: Truncated1;
  values?: Values3;
}
/**
 * `GET /dataset-collections/jobs/{job_id}` 的响应形状。
 *
 * 这个端点原来没有 `response_model`（`get_collection_job` 直接手拼 dict），
 * 生成器抓不到它，Task 11 的前端只能手写一份 `CollectionJob` 类型镜像它——
 * 两边一旦漂移不会有任何报错。这里补上契约，让它和其它端点一样进
 * `contracts.gen.ts`。
 *
 * **`result` 怎么定型**：`preview`、`publish`、`materialize` 成功时的形状
 * 两两不同（columns+rows / published_revision+tables /
 * table_asset_id+readiness），而三者都不在 JSON 里带一个自我说明"我是哪一
 * 种"的字段——真正区分它们的是这条记录自己的 `kind`。给 `result` 打一个
 * 判别式联合、再让 `kind` 去驱动它，需要一个跨字段的校验器，而这三个模型
 * 的字段集合本来就两两不相交（`extra="forbid"` 保证了这一点：一份 preview
 * 的 dict 拿去验证 `CollectionPublishResult` 必然因为缺字段或多字段直接
 * 报错），所以一个普通的 `A | B | C` 联合已经能唯一确定是哪一种，不需要
 * 再造一个判别字段去维护。
 * 预览读取中或中断后也可以返回部分结果；调用方必须结合 `status` 和
 * `result.complete` 判断完整性。只有成功且完整的结果可以用于采用列、
 * 全量排序与筛选，不能把已有页面当成查询的全部产出。
 */
export interface CollectionJobRecord {
  collection_id: CollectionId1;
  error?: Error9;
  follow?: CollectionFollow | null;
  job_id: JobId2;
  kind: Kind39;
  result?: Result;
  status: Status18;
  table_id: TableId2;
}
/**
 * 预览的可读结果页；读取中或中断后也可包含明确标识的部分结果。
 */
export interface CollectionPreviewResult {
  available_rows?: AvailableRows;
  capped?: Capped;
  columns: Columns;
  complete?: Complete;
  has_more?: HasMore;
  matched_rows?: MatchedRows;
  page?: Page;
  page_size?: PageSize;
  rows: Rows2;
  total_rows?: TotalRows;
}
/**
 * 落地表的一列。
 *
 * 没有 JSONPath 了：数据从工作流来，行本来就是列名到值的字典。
 * 上游列名和落地列名不一致时，用工作流的「字段命名」节点对齐——
 * 那是它存在的意义，不该在这里再做一次映射。
 *
 * 金额类必须是 decimal 并指定精度：用 float 承载金额会引入不可逆的精度损失
 * （见 12-API接口规范.md §5）。
 */
export interface DatasetColumn {
  column: Column3;
  description?: Description15;
  label?: Label22;
  localizations?: Localizations2;
  nullable?: Nullable;
  precision?: Precision;
  scale?: Scale;
  type: Type6;
}
export interface Localizations2 {
  [k: string]: LocalizedText;
}
/**
 * 构建成功（发布或刷新）时作业 `result` 的形状——`collection_builds._finish_ready`
 * 写的那份。沿用这个形状是为了让 `GET /jobs/{id}` 与已有前端不用改。
 *
 * 发布：`published_revision` 是刚发布的修订，`tables` 是它的定义（含逐表可用性）。
 * 刷新：`published_revision` 是所在的已发布修订，`tables` 是该修订的定义。
 * 每张表生成了什么数据看版本记录（`CollectionSnapshotRecord`），不在这里。
 *
 * **`published_revision` 不代表 `tables` 里每一张都能用**（规格 §7.4）：
 * 某个表入口验证不过时发布照常进行，那张表会带着 `availability="unavailable"`
 * 和 `unavailable_reason` 一起出现在这里，不会被整体拒绝挡掉。下游（包括
 * 这个响应最终喂到的界面）必须逐条看 `tables[i].availability`，不能看见
 * `status == "success"` 就当成"全部表可用"。
 */
export interface CollectionPublishResult {
  published_revision: PublishedRevision;
  tables: Tables;
}
/**
 * 集合内的稳定表入口。
 *
 * **`id` 是语义模型绑定的目标**（22 §2），集合内唯一且永不复用——
 * 不稳定会让已发布模型的绑定漂到别的表上。
 *
 * SQL 来源的输入全部显式声明：本集合里的表、平台数据表（有版本），以及
 * 数据源里现场取回的一段（无版本）。执行必须经过只读语句闸门、逐输入授权
 * 和文件沙箱。整表直连（`connection_table`）与工作流输出仍不在本契约中——
 * 要查数据源里的表，写一段带 WHERE 的 `externals`。
 */
export interface DatasetTableEntry {
  availability?: Availability;
  columns?: Columns1;
  description?: Description16;
  grain?: Grain;
  id: Id33;
  lineage?: TableLineage | null;
  localizations?: Localizations3;
  name: Name42;
  prep_steps?: PrepSteps;
  readiness?: Readiness;
  source: Source3;
  storage_mode?: StorageMode;
  tests?: Tests;
  unavailable_reason?: UnavailableReason;
}
/**
 * 列的稳定编号（版本管理 spec §5.1）：**只记改过名的列**——没有记录时，列的编号是“表编码.列名”。
 * 改名时把旧编号记到新列名上，下游据此认出是改名而不是删了再加。没有表级编号：表编码（`id`）是
 * 模型绑定的目标，本来就不可变。不进表的计算身份（`collection_revisions.calculation` 是白名单），
 * 也不进部署的数据集指纹（`deploy._dataset_fingerprint`），所以只改它不会触发重建。
 */
export interface TableLineage {
  columns?: Columns2;
}
export interface Columns2 {
  /**
   * This interface was referenced by `Columns2`'s JSON-Schema definition
   * via the `patternProperty` "^[A-Za-z_][A-Za-z0-9_]*$".
   */
  [k: string]: string;
}
export interface Localizations3 {
  [k: string]: LocalizedText;
}
/**
 * 只保留这些列，顺序即输出顺序。
 */
export interface SelectColumns {
  columns: Columns3;
  id: Id34;
  kind?: Kind40;
}
/**
 * 改列名。**只改这个入口的，不改源表**（规格 §7.2）。
 */
export interface RenameColumn {
  column: Column4;
  id: Id35;
  kind?: Kind41;
  label?: Label23;
  to: To4;
}
/**
 * 类型转换。decimal 必须显式给 precision/scale——金额过一次 float 就回不来了。
 */
export interface CastColumn {
  column: Column5;
  id: Id36;
  kind?: Kind42;
  precision?: Precision1;
  scale?: Scale1;
  type: Type7;
}
/**
 * 清洗：去空白、空串归一成 NULL、按规则替换。
 *
 * `trim` 与 `empty_to_null` 是两件事：`"  "` 只 trim 会变成 `""`，
 * 在主键列上 `""` 和 NULL 的区别决定了它是合并成一行还是两行。
 */
export interface CleanColumn {
  column: Column6;
  empty_to_null?: EmptyToNull;
  id: Id37;
  kind?: Kind43;
  replacements?: Replacements;
  trim?: Trim;
}
/**
 * 行级表达式产出的计算列。
 *
 * `expression` 是在 DuckDB 里求值的标量表达式，只能引用**这个入口**当前
 * 已有的列。执行侧会校验它不含子查询、不调表函数（见 `modules/data_platform/prep.py`）。
 */
export interface ComputedColumn {
  column: Column7;
  expression: Expression;
  id: Id38;
  kind?: Kind44;
  precision?: Precision2;
  scale?: Scale2;
  type: Type8;
}
/**
 * 把几列拼成一个稳定的组合键（规格 §7.2）。
 *
 * 固定字段顺序、类型及空值编码。**不能用不稳定行号**：行号在重排、增量
 * 刷新、去重之后都会变，拿它当键等于每次刷新都换一套主键。
 *
 * **哈希不消除业务重复**：两行业务上就是重复的，拼出来的键也一样，
 * 该报的重复还得报，别指望组合键把它藏起来。
 */
export interface CompositeKey {
  column: Column8;
  fields: Fields4;
  id: Id39;
  kind?: Kind45;
  null_encoding?: NullEncoding;
  separator?: Separator;
}
/**
 * 引用一张已有的共享表资产：授权引用，不重复存储（规格 §3.5）。
 */
export interface TableAssetSource {
  kind?: Kind46;
  table_asset_id: TableAssetId;
}
/**
 * 人上传的表格。
 *
 * `upload_id` 指向 `collection_upload` 表里暂存的那份原始文件——
 * 存原始文件而不是存解析结果，是因为「这一版是从哪个文件来的」事后要
 * 答得出来，而且改了解析规则（选哪个 sheet、表头在第几行）要能重放。
 */
export interface UploadSource {
  kind?: Kind47;
  sheet?: Sheet;
  upload_id?: UploadId;
}
/**
 * 现生成的自然日历（规格 §3.5）。
 *
 * 不存数据：给定范围和粒度，日历是纯函数算出来的。存下来只会多一份
 * 要跟着刷新的东西。
 */
export interface DateTableSource {
  end: End;
  grain?: Grain1;
  kind?: Kind48;
  start: Start;
}
/**
 * 一段 SQL 只在一个来源上执行，来源只由 `query_context` 决定（和 SQL 查询页同一套）：
 *
 *   query_context 有值 —— **连接来源**：整段 SQL 原样交给那个库（裸表补所选库），
 *                        不逐表绑定，`inputs` / `externals` 为空。
 *   query_context 为空 —— **平台来源**：只读 `inputs`（本集合的表、平台数据表），DuckDB 执行。
 *
 * 下面的 `externals` 只出现在 2026-10-14 之前存下的定义里（自动模式：一段 SQL 混平台表和
 * 数据源表，取回后在 DuckDB 执行）。照旧能执行，界面不再产出。
 *
 * 能查三种东西，都要**显式声明**，不从 SQL 文本里反解表名（解析是脆的，
 * 而且藏起了真正的代价）：
 *
 *   inputs    —— 本集合里的表、平台数据表。有版本，可复现。
 *   externals —— 数据源连接里现场取回的一段数据，在这次查询里当一张表。
 *                **没有版本**：是取数那一刻的实时数据，而且外部那一侧是
 *                整段取回再 join、没有谓词下推，所以应由人写 WHERE 圈定
 *                范围。数据集预览分批落盘，超时间或磁盘预算失败，不截断输入。
 *
 * 三者可以在同一段 SQL 里 join——外部表是被取回来注册进 DuckDB 的，不是
 * 下推到来源库执行，所以不存在"够不着本地表"的问题。
 */
export interface SqlSource {
  externals?: Externals;
  inputs?: Inputs;
  kind?: Kind49;
  query_context?: SqlQueryContext | null;
  sql: Sql2;
  wide_decimals?: WideDecimals;
}
/**
 * 从一个数据源现场取一段数据，在这次查询里当一张表用。
 *
 * **为什么要显式声明，而不是让人直接在 SQL 里写 `dw.public.dim`。**
 * 那需要解析 SQL 找出哪些表引用指向外部——解析是脆的，而且藏起了真正的代价：
 * 外部那一侧是**先整段取回再 join** 的，没有谓词下推。逼你在这里写出
 * `WHERE`，正是这个方案要人负责的部分。
 *
 * 取回走的是和数据库直连节点同一条路：单条 SELECT 闸门 + 超行数直接报错
 * （不截断——截断着往下 join 会产出一份看起来正常、其实少了一截的结果）。
 */
export interface ExternalSource {
  alias: Alias;
  connection_id: ConnectionId;
  max_rows?: MaxRows;
  sql: Sql1;
}
/**
 * SQL 里的一个别名绑定到什么。`table_id` 和 `table_asset_id` 二选一。
 *
 * 两种都是**有版本**的输入，区别只在它住在哪儿：
 *   table_id       —— 本集合里的另一张表，沿用它的准备结果（SQL 接 SQL）
 *   table_asset_id —— 平台数据表，读它已发布版本的 Parquet
 *
 * 分成两个字段而不是一个裸 id + 一个 kind：这两者的授权路径完全不同
 * （前者跟着本集合走，后者要过 `table_asset_path` 的租户/空间/内部资产
 * 三道检查），写成一个字段迟早有一处忘了分流。
 */
export interface SqlInput {
  alias: Alias1;
  table_asset_id?: TableAssetId1;
  table_id?: TableId;
}
/**
 * 数据集 SQL 的显式执行来源；空库名用连接配置的默认库，未配置时用驱动会话库。
 */
export interface SqlQueryContext {
  connection_id: ConnectionId1;
  schema_name?: SchemaName;
}
export interface WideDecimals {
  [k: string]: number | "text";
}
/**
 * Python 表（代码管理阶段 3d）：仓库里的 `<表>.py`，输入和 SQL 表一样
 * 在 `<表>.yaml` 里显式声明。
 *
 * 构建时 scheduler 把每个输入读成行，交给沙箱里的 `handle(inputs)`（`{别名: [行, …]}`），
 * 它返回的行就是这张表（隔离与残余风险见 `modules/scripting/sandbox.py`）。只能物化：
 * 每次查询都跑一遍用户代码既慢又没有版本。
 *
 * 输入按批从 DuckDB 取、边取边写进沙箱的输入文件，scheduler 进程里不攒整张表；沙箱那一侧
 * 整份读进来，受 `memory_mb` 兜着。
 *
 * ponytail: 沙箱里是 `python3 -S`、没有第三方包，所以交换格式是 JSON（金额是字符串），
 * 沙箱内整表进内存——适合几百万行以内。要换 Parquet 就得把 pyarrow 的原生库挂进沙箱，
 * 扩大了不可信代码能碰到的东西，要先定这个取舍。
 */
export interface PythonSource {
  code: Code20;
  inputs?: Inputs1;
  kind?: Kind50;
  memory_mb?: MemoryMb2;
  timeout_seconds?: TimeoutSeconds4;
}
/**
 * L5 数据测试（代码管理总纲 §3.1）：一段查询，返回不合格的行，返回 0 行才算通过。
 *
 * 查询里这张表叫 `this`：`select * from this where amount < 0`。构建时对产出跑，有一条不过
 * 这次构建就失败，部署停在旧快照——和"粒度唯一且非空"这条自动测试同一个位置、同一个后果。
 */
export interface TableTest {
  name: Name43;
  sql: Sql3;
}
/**
 * 历史 `kind="materialize"` 成功行的 `result` 形状。逐表物化已下线、不再产生新行，
 * 但旧作业行还在库里，`CollectionJobRecord` 读它们时要认得这个形状（`extra="forbid"`）。
 *
 * 只报落地结果本身，不带 `columns`/`rows`：物化产出已经是一个 TableAsset，
 * 要看数据去查那张资产的版本，不该在作业结果里再背一份重复的行数据。
 */
export interface CollectionMaterializeResult {
  definition_revision?: DefinitionRevision1;
  readiness: Readiness1;
  table_asset_id: TableAssetId2;
  table_id: TableId1;
  version_id?: VersionId1;
}
export interface CollectionPublishedRevision {
  created_at: CreatedAt15;
  definition: DatasetCollectionDraft;
  revision: Revision3;
}
/**
 * 一个集合的准备定义草稿。整体发布（23 §6.5）。
 */
export interface DatasetCollectionDraft {
  description?: Description17;
  folder_id?: FolderId;
  id: Id40;
  localizations?: Localizations4;
  name: Name44;
  space_id?: SpaceId3;
  tables?: Tables1;
  tags?: Tags;
}
export interface Localizations4 {
  [k: string]: LocalizedText;
}
export interface CollectionRefreshRequest {
  retry_of?: RetryOf;
  tables?: Tables2;
}
/**
 * 一条执行记录。**不含数据行**——那是 `CollectionJobRecord.result` 的事，
 * 只给发起人；记录是给"我上次写的是什么"用的，同集合的人都该看得见。
 *
 * `sql` 从作业当时钉住的 `definition` 里取：SQL 后来被改过也不影响这条记录，
 * 它记的是**那一次跑的是什么**。存不下当时的定义就为空，不去猜当前的 SQL——
 * 拿现在的 SQL 冒充历史那一次，比空着更坏。
 */
export interface CollectionRunLogEntry {
  actor_id?: ActorId2;
  error?: Error10;
  finished_at?: FinishedAt5;
  job_id: JobId3;
  kind: Kind51;
  row_count?: RowCount1;
  sql?: Sql4;
  started_at?: StartedAt4;
  status: Status19;
  table_id?: TableId3;
}
export interface CollectionSchedule {
  cron: Cron;
  next_fire_at?: NextFireAt;
  schedule_id?: ScheduleId1;
  set_by?: SetBy;
  tables: Tables3;
  timezone?: Timezone2;
  updated_at?: UpdatedAt13;
}
/**
 * 设数据集的定时刷新。
 * `cron` 空 = 关掉；`tables` 空 = 全部要生成数据的表。
 * `timezone`：按哪个时区解释 cron（定时刷新第 2 期）。不带 = UTC——现在的对话框按 UTC 写 cron、
 * 不传这一项，照旧按 UTC 存才不改它的触发时刻；新的配置界面传时区（`contracts.task`，
 * 默认 Asia/Shanghai）。
 */
export interface CollectionScheduleSave {
  cron?: Cron1;
  tables?: Tables4;
  timezone?: Timezone3;
}
/**
 * 数据集版本（「第 N 版」）。
 */
export interface CollectionSnapshotRecord {
  collection_id: CollectionId2;
  created_at: CreatedAt16;
  created_by?: CreatedBy11;
  current?: Current1;
  definition_revision: DefinitionRevision2;
  error?: Error11;
  failed_tables?: FailedTables;
  finished_at?: FinishedAt6;
  id: Id41;
  job_id?: JobId4;
  number: Number;
  retry_of?: RetryOf1;
  status: Status20;
  tables?: Tables5;
  trigger: Trigger1;
}
export interface FailedTables {
  [k: string]: string;
}
export interface Tables5 {
  [k: string]: SnapshotTable;
}
/**
 * 数据集版本里的一张表。
 */
export interface SnapshotTable {
  asset_id: AssetId;
  from_number?: FromNumber;
  note?: Note5;
  origin: Origin2;
  rows?: Rows3;
  version_id: VersionId2;
}
/**
 * 数据工厂列表每个数据集的一行状态。
 */
export interface CollectionStatus {
  active?: CollectionBuildJob | null;
  collection_id: CollectionId3;
  current?: CollectionSnapshotRecord | null;
  last_failure?: CollectionSnapshotRecord | null;
}
export interface CollectionTableCandidate {
  available: Available;
  collection_id: CollectionId4;
  collection_name: CollectionName;
  columns: Columns4;
  dataset?: DatasetSpec | null;
  definition_revision: DefinitionRevision3;
  direct?: Direct;
  grain: Grain2;
  name: Name46;
  reason?: Reason2;
  storage_mode: StorageMode1;
  table_asset_id?: TableAssetId3;
  table_id: TableId4;
  unstored?: Unstored;
  version?: Version5;
}
/**
 * 一张物理表资产的定义，不承载分析语义。
 */
export interface DatasetSpec {
  columns: Columns5;
  description?: Description18;
  enabled?: Enabled24;
  folder_id?: FolderId1;
  id: Id42;
  knowledge?: Knowledge;
  localizations?: Localizations5;
  name: Name45;
  origin?: Origin3;
  owner_dataset_id?: OwnerDatasetId;
  owner_id?: OwnerId;
  primary_key?: PrimaryKey;
  retention?: RetentionPolicy;
  space_id?: SpaceId4;
  table?: Table2;
  tags?: Tags1;
  uploads?: Uploads3;
  value_labels?: ValueLabels;
}
export interface Localizations5 {
  [k: string]: LocalizedText;
}
/**
 * 版本分级保留策略（见 02-数据平台与数据接入.md §5.3）。
 *
 * 默认值对应文档里的建议：近 7 天留全部版本，7~90 天每天留最后一个，
 * 90 天以外每月留一个，保留 24 个月。
 */
export interface RetentionPolicy {
  keep_all_days?: KeepAllDays;
  keep_daily_days?: KeepDailyDays;
  keep_monthly_months?: KeepMonthlyMonths;
}
export interface ValueLabels {
  [k: string]: {
    [k: string]: string;
  };
}
export interface ColumnMatch {
  column: Column9;
  hit_rate: HitRate;
  sampled: Sampled;
  user_match: UserMatch;
}
export interface ColumnSuggestions {
  columns: Columns6;
  user: User;
}
/**
 * 查询编译出的 SQL，不执行——供 SQL 预览卡片使用。
 *
 * 只支持 semantic_model 绑定的查询：直接绑数据快照那条路径不经过
 * 语义视图，没有"编译成哪张表的 SQL"这个概念。
 */
export interface CompiledQuery {
  params: Params2;
  sql: Sql5;
}
/**
 * 编译出来的 SQL。
 *
 * **UI 模式必须能看到它。** 看不到的话，"这个条件到底生成了什么"只能靠猜，
 * 而配错的表现是行数不对，不是报错。也是从 UI 切到 SQL 模式时的起点。
 */
export interface CompiledSelect {
  sql: Sql6;
}
/**
 * 步骤流水线编译出来的 SQL。
 *
 * **配到一半是常态**，所以缺配不是 400 而是这里的 `error`：编辑器上永远
 * 显示"当前这份配置会跑出什么"，缺哪一步就说缺哪一步。用红色的接口错误来
 * 表达"你还没填完"，会让人以为坏了。
 */
export interface CompiledSteps {
  error?: Error12;
  sql?: Sql7;
}
export interface ConnectionCheck {
  databases?: Databases;
  elapsed_ms?: ElapsedMs;
  message?: Message13;
  ok: Ok4;
  server_version?: ServerVersion;
  steps?: Steps;
}
/**
 * 测试连接的一步（驱动管理设计 §5，参考 OpenMetadata 的 testConnection）。
 *
 * 必需的一步失败就停、后面记 skipped；可选的失败只记 warning。文案由前端按 key 翻译。
 */
export interface CheckStep {
  key: Key4;
  link?: Link;
  mandatory: Mandatory;
  message?: Message14;
  status: Status21;
}
/**
 * 一种库在**这套部署**上能不能用。
 *
 * 枚举里列着不等于连得上：方言由驱动包提供，少装一个的表现是那个选项
 * 一直可选、也存得下，直到有人点「浏览库表」才报 `Can't load plugin`。
 * 与其让人这样发现，不如配置页上直接说清楚。
 */
export interface ConnectionKindInfo {
  available?: Available1;
  category?: Category;
  category_label?: CategoryLabel;
  connection_modes?: ConnectionModes;
  database_label?: DatabaseLabel;
  database_param?: DatabaseParam;
  default_params?: DefaultParams;
  default_port?: DefaultPort;
  direct_query_feature?: DirectQueryFeature;
  driver?: Driver;
  dsn_example: DsnExample;
  has_schema?: HasSchema;
  kind: Kind52;
  label: Label24;
  schema_hint?: SchemaHint;
  supports_direct_query?: SupportsDirectQuery;
  supports_ssh?: SupportsSsh;
  supports_tls?: SupportsTls;
  unavailable_reason?: UnavailableReason1;
}
/**
 * 一个空间能用这条连接的哪些表（整表加进模型、预览原始行、数仓 SQL 表读的表都按它核对）。
 *
 * 两种写法：
 * - **和账号权限一致**（`all_tables`，新登记的默认）：连接账号读得到的表都在范围里，
 *   `excluded` 里的除外，数仓里新建的表自动进来；`preview` 管能不能看原始行。
 * - **只用选中的表**（`tables`，原来的写法）：每张表单独标能不能预览。
 */
export interface ConnectionScope {
  all_tables?: AllTables;
  excluded?: Excluded;
  preview?: Preview;
  tables?: Tables6;
}
/**
 * 一张库表。
 */
export interface ConnectionTableRef {
  name: Name47;
  schema_name?: SchemaName1;
}
export interface ConnectionTableScope {
  name: Name48;
  preview?: Preview1;
  schema_name?: SchemaName2;
}
/**
 * 一个数据库连接。
 */
export interface ConnectionSpec {
  code?: Code21;
  default_schema?: DefaultSchema;
  description?: Description19;
  direct_query?: DirectQuery;
  dsn: Dsn;
  enabled?: Enabled25;
  id: Id43;
  kind: Kind53;
  name: Name49;
  query_timeout?: QueryTimeout;
  read_only?: ReadOnly;
  space_id?: SpaceId5;
  ssh?: SshTunnel | null;
  tls?: TlsFiles | null;
}
/**
 * 通过跳板机连库。
 *
 * 生产库通常不对办公网直接开放，只有一台堡垒机能进。没有这个的话，
 * 唯一的办法是把 BI 部署进内网——而它还要连别的东西。
 *
 * 口令和私钥都走 `{{secret.名字}}`，和数据库口令同一条规矩：明文不进配置。
 */
export interface SshTunnel {
  auth?: Auth;
  enabled?: Enabled26;
  host?: Host1;
  key_passphrase?: KeyPassphrase;
  port?: Port1;
  secret?: Secret1;
  username?: Username2;
}
/**
 * 客户端 TLS 证书。ClickHouse 这类要求双向认证的库用得上。
 *
 * CA 和证书是公开的，直接存；**私钥走 `{{secret.名字}}`**——
 * 它和口令是一回事，明文存进配置就等于把库的钥匙留在配置表里。
 */
export interface TlsFiles {
  ca?: Ca;
  cert?: Cert;
  key_secret?: KeySecret;
}
/**
 * 列表页要的东西。明文口令任何时候都不出后端。
 */
export interface ConnectionSummary {
  last_check_error?: LastCheckError;
  last_check_ok?: LastCheckOk;
  last_checked_at?: LastCheckedAt;
  spec: ConnectionSpec;
}
export interface CredentialCreate {
  allowed_hosts?: AllowedHosts;
  code: Code22;
  description?: Description20;
  kind?: Kind54;
  name?: Name50;
  reason?: Reason3;
  secret: Secret2;
  space_id?: SpaceId6;
}
export interface CredentialReveal {
  reason: Reason4;
}
export interface CredentialSecret {
  code: Code23;
  id: Id44;
  secret: Secret3;
  version: Version6;
}
export interface CredentialSummary {
  actor_id?: ActorId3;
  allowed_hosts?: AllowedHosts1;
  code: Code24;
  description?: Description21;
  id: Id45;
  kind?: Kind55;
  name: Name51;
  space_id?: SpaceId7;
  spaces?: Spaces;
  updated_at: UpdatedAt14;
}
export interface CredentialUpdate {
  allowed_hosts?: AllowedHosts2;
  description?: Description22;
  kind?: Kind56;
  name?: Name52;
  reason?: Reason5;
  secret?: Secret4;
}
/**
 * 一版的元数据。**永远不含明文**——取明文走 `/reveal`。
 */
export interface CredentialVersionSummary {
  actor_id?: ActorId4;
  created_at: CreatedAt17;
  fingerprint: Fingerprint;
  reason?: Reason6;
  superseded_at?: SupersededAt;
  value_available: ValueAvailable;
  version: Version7;
}
export interface InstanceOut {
  drained: Drained;
  error: Error13;
  fallback: Fallback;
  generation: Generation;
  id: Id46;
  running_generation: RunningGeneration;
  service: Service;
  started_at: StartedAt5;
  state: State5;
  target_version: TargetVersion;
  url: Url3;
  version: Version8;
  version_mismatch: VersionMismatch;
}
export interface NodeOut {
  address: Address;
  agent_version: AgentVersion;
  cube_js_mismatch?: CubeJsMismatch;
  deployment_mode?: DeploymentMode;
  deployment_online?: DeploymentOnline;
  hostname: Hostname;
  id: Id47;
  instances: Instances;
  last_seen_at: LastSeenAt1;
  local: Local;
  online: Online;
  role: Role;
}
export interface InstanceOut1 {
  drained: Drained1;
  error: Error14;
  fallback: Fallback1;
  generation: Generation1;
  id: Id48;
  running_generation: RunningGeneration1;
  service: Service1;
  started_at: StartedAt6;
  state: State6;
  target_version: TargetVersion1;
  url: Url4;
  version: Version9;
  version_mismatch: VersionMismatch1;
}
export interface ClusterOverview {
  id: Id49;
  job?: RollingJobOut | null;
  name: Name53;
  nodes: Nodes;
  public_api_url?: PublicApiUrl;
  target_version: TargetVersion3;
  version_mismatch: VersionMismatch2;
}
export interface RollingJobOut {
  automatic?: Automatic;
  created_at: CreatedAt18;
  created_by: CreatedBy12;
  error: Error15;
  id: Id50;
  instances: Instances1;
  kind: Kind57;
  log?: Log1;
  position: Position;
  status: Status22;
  step: Step;
  step_started_at?: StepStartedAt;
  target_version: TargetVersion2;
  updated_at: UpdatedAt15;
}
export interface JobLogEntry {
  at: At3;
  level?: Level1;
  message: Message15;
}
export interface NodeOut1 {
  address: Address1;
  agent_version: AgentVersion1;
  cube_js_mismatch?: CubeJsMismatch1;
  deployment_mode?: DeploymentMode1;
  deployment_online?: DeploymentOnline1;
  hostname: Hostname1;
  id: Id51;
  instances: Instances2;
  last_seen_at: LastSeenAt2;
  local: Local1;
  online: Online1;
  role: Role1;
}
export interface CubeInspectRequest {
  compile_only?: CompileOnly;
  instance?: Instance;
  request: NativeQueryRequest;
}
export interface NativeQueryRequest {
  cursor?: Cursor1;
  join?: QueryJoin | null;
  model_id: ModelId2;
  /**
   * Ad-hoc members (custom measures, bins, table calcs) named x_...; use as view.x_name
   */
  overlay?: QueryOverlay | null;
  /**
   * Columns (x_c0...), filter and sort on the result rows
   */
  post?: PostProcess | null;
  query: CubeLoadQuery;
  release_id?: ReleaseId1;
  snapshot_set_id?: SnapshotSetId2;
  view: View7;
}
export interface CubeInspectResult {
  cube_query: CubeQuery;
  duration_ms: DurationMs;
  instance: Instance1;
  params: Params3;
  result?: NativeQueryResult | null;
  sql: Sql8;
}
export interface CubeQuery {
  [k: string]: unknown;
}
export interface NativeQueryResult {
  annotation: Annotation;
  data: Data;
  join_stats?: QueryJoinStats | null;
  next_cursor?: NextCursor;
  release_id: ReleaseId2;
  snapshot_set_id: SnapshotSetId3;
  total?: Total5;
}
export interface Annotation {
  [k: string]: unknown;
}
/**
 * 关联结果的对账：Agent 拿它如实告诉用户哪些行没关联上。只按本页结果算。
 */
export interface QueryJoinStats {
  grouped?: Grouped;
  matched: Matched;
  rows: Rows4;
  table: Table3;
  table_rows: TableRows;
  unmatched: Unmatched;
  unmatched_examples?: UnmatchedExamples;
  unused_keys: UnusedKeys;
  version: Version10;
}
export interface InstanceRestartOut {
  generation: Generation2;
}
export interface CubeInstanceStatus {
  calls_24h?: Calls24H;
  errors_24h?: Errors24H;
  instance: Instance2;
  latency_ms?: LatencyMs1;
  p95_ms?: P95Ms;
  ready: Ready;
}
export interface JobLogEntry1 {
  at: At4;
  level?: Level2;
  message: Message16;
}
export interface JoinTokenOut {
  created_at: CreatedAt19;
  created_by: CreatedBy13;
  id: Id52;
  last_used_at: LastUsedAt1;
  prefix: Prefix;
  revoked_at: RevokedAt;
  role: Role2;
}
export interface JoinTokenCreate {
  role: Role3;
}
export interface JoinTokenCreated {
  command: Command;
  created_at: CreatedAt20;
  created_by: CreatedBy14;
  id: Id53;
  last_used_at: LastUsedAt2;
  prefix: Prefix1;
  revoked_at: RevokedAt1;
  role: Role4;
  token: Token;
}
export interface ReleaseNotesOut {
  notes: Notes;
  url: Url5;
  version: Version11;
}
export interface RollingJobOut1 {
  automatic?: Automatic1;
  created_at: CreatedAt21;
  created_by: CreatedBy15;
  error: Error16;
  id: Id54;
  instances: Instances3;
  kind: Kind58;
  log?: Log2;
  position: Position1;
  status: Status23;
  step: Step1;
  step_started_at?: StepStartedAt1;
  target_version: TargetVersion4;
  updated_at: UpdatedAt16;
}
export interface TargetVersionSet {
  deploy?: Deploy1;
  version: Version12;
}
export interface CubeUsage {
  daily: Daily1;
  models: Models3;
}
export interface CubeUsageDay {
  calls: Calls;
  day: Day1;
  errors: Errors1;
}
export interface CubeUsageModel {
  calls: Calls1;
  errors: Errors2;
  model_id: ModelId3;
  p50_ms: P50Ms;
  p95_ms: P95Ms1;
}
export interface VersionOut {
  current: Current2;
  param_check?: ParamCheck;
  published_at?: PublishedAt;
  removed_params: RemovedParams;
  status: Status24;
  url?: Url6;
  version: Version13;
}
/**
 * 按 Cube 官方源码核对某个版本的参数（参数随版本设计 §2.6）。没核对过 checked 为 false。
 */
export interface ParamCheck {
  added?: Added;
  checked?: Checked;
  checked_at?: CheckedAt1;
  defaults?: Defaults;
  error?: Error17;
  missing?: Missing;
  outbound_blocked?: OutboundBlocked;
}
export interface Defaults {
  [k: string]: DefaultChange;
}
export interface DefaultChange {
  current: Current3;
  previous: Previous;
}
export interface VersionsOut {
  error: Error18;
  fetched_at: FetchedAt;
  outbound_blocked?: OutboundBlocked1;
  versions: Versions2;
}
export interface VersionOut1 {
  current: Current4;
  param_check?: ParamCheck;
  published_at?: PublishedAt1;
  removed_params: RemovedParams1;
  status: Status25;
  url?: Url7;
  version: Version14;
}
export interface DataAccessGroupCreate {
  description?: Description23;
  expected_revision?: ExpectedRevision3;
  members?: Members2;
  name: Name54;
  space_id: SpaceId8;
  views?: Views7;
}
/**
 * 数据范围里的一个人或一组人：`user` = 账号编号，`group` = 空间里的用户组编号。
 */
export interface PolicyMember {
  id: Id55;
  kind: Kind59;
}
export interface DataAccessGroupOut {
  deployment_id?: DeploymentId3;
  description: Description24;
  id: Id56;
  members: Members3;
  name: Name55;
  problems?: Problems2;
  revision: Revision4;
  space_id: SpaceId9;
  updated_by: UpdatedBy7;
  views: Views8;
}
/**
 * 一条失效的授权（服务端读的时候现算，不存库；设计 2026-12-11 §B1-1）。
 *
 * `model_retired` = 模型已下线（在回收站里，可恢复）；`model_missing` = 模型已不在；
 * `view_missing` = 模型里没有这个视图了；`fields_missing` = 字段设置里有已删除的字段。
 * 失效条目保存时原样带回照样放行（只校验新加 / 改动的），由用户在编辑框里移除。
 */
export interface AccessGrantProblem {
  missing_fields?: MissingFields1;
  model: Model9;
  model_name?: ModelName1;
  status: Status26;
  view: View8;
  view_title?: ViewTitle1;
}
export interface DataAccessGroupSave {
  description?: Description25;
  expected_revision?: ExpectedRevision4;
  members?: Members4;
  name: Name56;
  views?: Views9;
}
export interface DataAccessOverrideCreate {
  denied?: Denied;
  expected_revision?: ExpectedRevision5;
  field_mode?: FieldMode1;
  fields?: Fields5;
  masked?: Masked1;
  model: Model10;
  space_id: SpaceId10;
  user_id: UserId2;
  view: View9;
}
export interface DataAccessOverrideDeleted {
  deployment_id?: DeploymentId4;
}
export interface DataAccessOverrideOut {
  denied?: Denied1;
  deployment_id?: DeploymentId5;
  field_mode?: FieldMode2;
  fields?: Fields6;
  id: Id57;
  masked?: Masked2;
  missing_fields?: MissingFields2;
  model: Model11;
  model_name?: ModelName2;
  revision: Revision5;
  space_id: SpaceId11;
  status?: Status27;
  updated_by: UpdatedBy8;
  user_id: UserId3;
  view: View10;
  view_title?: ViewTitle2;
}
/**
 * 访问组列权限的个人覆盖（第三批 #10）：对（人, 模型编码, 视图）的替换式授权，
 * 取代该成员从各访问组得到的并集。`denied=True` 表示整个视图对该成员不可用。
 */
export interface DataAccessOverrideSave {
  denied?: Denied2;
  expected_revision?: ExpectedRevision6;
  field_mode?: FieldMode3;
  fields?: Fields7;
  masked?: Masked3;
}
/**
 * 数据截至 / 下次刷新（设计 §4.3 最后一条、§4.6 最后一条）：从已有记录现推，不另存。
 *
 * 数据集：现在用的那一版（最新可用版本）什么时候出的、是哪次定时任务执行出的（不是定时任务出的为空）。
 * 模型：它眼下读的各份数据里**最旧**的那一份（数仓直连的表读实时数据，不算，`live` 标出来）。
 * `next_refresh_at` 只在有启用着的定时任务时才有（数据集自己的、所在空间生产环境的；模型取它绑的
 * 数据集里最早的一个）——没配定时的东西不给任何提醒，只给数据截至。
 */
export interface DataFreshness {
  as_of?: AsOf;
  live?: Live2;
  next_refresh_at?: NextRefreshAt;
  run_id?: RunId1;
  source_id?: SourceId;
  source_kind?: SourceKind;
}
export interface DatasetAsset {
  created_at: CreatedAt22;
  created_by: CreatedBy16;
  data_updated_at: DataUpdatedAt;
  dataset: DatasetSpec;
  revision: Revision6;
  tenant_id: TenantId1;
  updated_at: UpdatedAt17;
  updated_by: UpdatedBy9;
}
export interface DatasetAssetPage {
  items: Items5;
  limit: Limit1;
  offset: Offset1;
  total: Total6;
}
/**
 * 读回来的集合：草稿 + 两个版本指针。
 */
export interface DatasetCollectionRecord {
  draft: DatasetCollectionDraft;
  draft_revision?: DraftRevision;
  published_revision?: PublishedRevision1;
}
/**
 * 表资产在可见数据集定义中的直接引用，不代表完整下游影响或删除许可。
 */
export interface DatasetCollectionReference {
  collection_id: CollectionId5;
  collection_name: CollectionName1;
  reference_kind: ReferenceKind;
  revision: Revision7;
  stage: Stage2;
  table_id: TableId5;
  table_name: TableName;
}
/**
 * 能拿来做探索的一张数据表。
 */
export interface DatasetOption {
  current_version: CurrentVersion;
  id: Id58;
  name: Name57;
  space_id: SpaceId12;
}
/**
 * 产出里的一列。类型是从整列的值推出来的，不是声明的。
 */
export interface DebugColumn {
  name: Name58;
  type: Type9;
}
/**
 * 一列的统计。
 *
 * **数值一律用字符串。** 金额在缓存里就是字符串，前端拿到之后只负责显示；
 * 走一趟 JSON number 就等于走一趟 float，精度回不来。
 */
export interface DebugColumnStats {
  distinct?: Distinct1;
  maximum?: Maximum;
  mean?: Mean;
  median?: Median;
  minimum?: Minimum;
  name: Name59;
  nulls?: Nulls;
  stddev?: Stddev;
  top?: Top;
  total?: Total7;
  type: Type10;
}
export interface DebugTopValue {
  count: Count;
  share: Share;
  value: Value3;
}
/**
 * 某个节点产出的一页数据。
 */
export interface DebugPage {
  columns?: Columns7;
  expired?: Expired;
  label?: Label25;
  node_id: NodeId1;
  offset?: Offset2;
  oversized?: Oversized;
  rows?: Rows5;
  shape?: Shape;
  total?: Total8;
  value?: Value4;
}
/**
 * 上游响应结构里的一个位置。
 *
 * **为什么要专门存这个。** `items_path` / `pluck` / `ready_path` 填的都是
 * "响应里的哪个位置"，而节点跑完之后，缓存里剩下的恰恰是**这些路径裁过之后**
 * 的东西——想改路径的人，看不到自己正在路径之外的那部分。这是个死结：
 * 路径写错时，能看的东西最少。
 *
 * 所以把原始响应的**形状**（不是数据）单独记一份：有哪些键、是对象还是数组、
 * 数组多长、值大概长什么样。够拿来挑一个路径，又不会把几十兆的响应搬进库里。
 *
 * 存成一维列表而不是树：前端那个选择器就是一个可搜索的列表（和变量选择器
 * 同一个形状），`depth` 负责缩进。树形还要在生成的 TS 里处理递归类型，
 * 换来的只是同一份东西的另一种写法。
 */
export interface ShapeEntry {
  count?: Count1;
  depth?: Depth;
  kind: Kind60;
  name: Name60;
  path: Path9;
  sample?: Sample1;
  truncated?: Truncated2;
}
/**
 * 只跑一个节点，输入取上一次的运行结果。
 *
 * 改一句 SQL 就要把上游的取数重跑一遍，是调试里最贵的一步——
 * APM 那条链光提交加轮询就是一秒多，而且每跑一次都在上游真建一个任务。
 */
export interface DebugRequest {
  draft?: Draft;
  node_id: NodeId2;
  params?: Params4;
}
export interface Params4 {
  [k: string]: string;
}
export interface DebugStats {
  columns?: Columns8;
  expired?: Expired1;
  node_id: NodeId3;
  oversized?: Oversized1;
  rows?: Rows6;
}
export interface DeleteOptions {
  confirmation?: Confirmation;
  recycle?: Recycle;
}
/**
 * SSO 目录（Microsoft Entra）里的一个组。
 */
export interface DirectoryGroup {
  description?: Description26;
  id: Id59;
  name: Name61;
}
/**
 * 从组里挑人导入。**只传编号**：人的信息由服务端重新从目录读，不信浏览器传来的名字和邮箱。
 */
export interface DirectoryImport {
  group_id?: GroupId;
  member_ids: MemberIds;
  role?: Role5;
}
export interface DirectoryImportResult {
  created?: Created;
  skipped?: Skipped2;
}
/**
 * 组里的一个人。`existing_code` 非空 = 平台里已经有这个人（按目录编号或邮箱），导入时跳过。
 */
export interface DirectoryMember {
  department?: Department;
  email?: Email;
  enabled?: Enabled27;
  existing_code?: ExistingCode;
  id: Id60;
  job_title?: JobTitle;
  name?: Name62;
}
/**
 * 能拉用户清单的 SSO（目前只有 Microsoft Entra ID）。
 */
export interface DirectorySource {
  id: Id61;
  name: Name63;
}
/**
 * 按目录核对离职 / 停用的结果。
 */
export interface DirectorySyncResult {
  checked?: Checked1;
  disabled?: Disabled;
  skipped?: Skipped3;
}
export interface DownloadItem {
  cancellable?: Cancellable;
  created_at: CreatedAt23;
  error?: Error19;
  expires_at?: ExpiresAt;
  finished_at?: FinishedAt7;
  format: Format2;
  id: Id62;
  kind: Kind61;
  row_count?: RowCount2;
  size_bytes?: SizeBytes;
  status: Status28;
  title: Title15;
}
export interface DownloadPage {
  active_count: ActiveCount;
  items: Items6;
  total: Total9;
}
export interface DriverInstanceStatus {
  instance: Instance3;
  loaded: Loaded;
  message?: Message17;
  node: Node;
  service: Service2;
  state: State7;
}
export interface DriversOverview {
  jar_dir: JarDir;
  jdbc: Jdbc;
  oracle: OracleClientOut;
  platform: Platform;
}
export interface JdbcCatalogOut {
  available_versions?: AvailableVersions;
  builtin: Builtin;
  current: JdbcDriverOut | null;
  default_driver?: JdbcDefaultOut | null;
  default_error?: DefaultError;
  download_url: DownloadUrl;
  download_version: DownloadVersion;
  downloadable: Downloadable;
  driver_class: DriverClass2;
  help_url: HelpUrl;
  id: Id64;
  instances: Instances4;
  kinds: Kinds;
  label: Label26;
  needs_restart: NeedsRestart;
  pending: JdbcDriverOut | null;
}
export interface JdbcDriverOut {
  active: Active;
  created_at: CreatedAt24;
  created_by: CreatedBy17;
  driver: Driver1;
  driver_class: DriverClass;
  error: Error20;
  filename: Filename;
  id: Id63;
  path: Path10;
  sha256: Sha256;
  size: Size;
  source: Source4;
  status: Status29;
  version: Version15;
}
/**
 * 随后端镜像提供的默认 JAR；与 Cube 原生 builtin 驱动是两种来源。
 */
export interface JdbcDefaultOut {
  driver_class: DriverClass1;
  filename: Filename1;
  sha256: Sha2561;
  size: Size1;
  version: Version16;
}
/**
 * Oracle 的客户端模式：配了 SHUZI_ORACLE_CLIENT_DIR 且加载成功是 thick，否则 thin。
 */
export interface OracleClientOut {
  error: Error21;
  lib_dir: LibDir;
  mode: Mode2;
  version: Version17;
}
/**
 * 一种库的平台驱动：测连接、浏览库表、导入数据都用它。换版本靠升级镜像。
 */
export interface PlatformDriverOut {
  dialect: Dialect;
  error?: Error22;
  installed: Installed;
  kind: Kind62;
  label: Label27;
  module: Module;
  package: Package;
  path: Path11;
  version: Version18;
}
/**
 * 某个成员在某个模型各对外视图上的当前有效权限（`GET /data-access-groups/effective`）。
 */
export interface EffectiveModelAccess {
  has_override?: HasOverride;
  model: Model12;
  space_id: SpaceId13;
  synthetic_group?: SyntheticGroup;
  user_id: UserId4;
  view_access_enabled?: ViewAccessEnabled1;
  views?: Views10;
}
/**
 * 某个成员在单个视图上的当前有效权限（服务端按访问组并集 + 个人覆盖替换计算）。
 */
export interface EffectiveViewAccess {
  accessible: Accessible;
  group_accessible?: GroupAccessible;
  group_masked_fields?: GroupMaskedFields;
  group_readable_fields?: GroupReadableFields;
  groups?: Groups1;
  hidden_fields?: HiddenFields;
  masked_fields?: MaskedFields;
  override_id?: OverrideId;
  readable_fields?: ReadableFields;
  source: Source5;
  title?: Title16;
  view: View11;
}
/**
 * 嵌入页取到的报表：目前只开放数据应用（自包含 HTML，取数经宿主代取）。
 */
export interface EmbedReport {
  can_export?: CanExport;
  file_id: FileId;
  html: Html;
  kind: Kind63;
  mode: Mode3;
  name: Name64;
  shared_by: SharedBy;
  space_id: SpaceId14;
}
export interface EmbedShare {
  active: Active1;
  allowed_origins: AllowedOrigins;
  created_at: CreatedAt25;
  created_by: CreatedBy18;
  created_by_name: CreatedByName5;
  expires_at: ExpiresAt1;
  file_id: FileId1;
  hide_sharer?: HideSharer;
  id: Id65;
  mode: Mode4;
  note: Note6;
  path: Path12;
  revoked_at: RevokedAt2;
  token_hint: TokenHint;
}
export interface EmbedShareCreate {
  allowed_origins?: AllowedOrigins1;
  expires_days?: ExpiresDays;
  hide_sharer?: HideSharer1;
  mode: Mode5;
  note?: Note7;
}
export interface EmbedShareCreated {
  active: Active2;
  allowed_origins: AllowedOrigins2;
  created_at: CreatedAt26;
  created_by: CreatedBy19;
  created_by_name: CreatedByName6;
  expires_at: ExpiresAt2;
  file_id: FileId2;
  hide_sharer?: HideSharer2;
  id: Id66;
  mode: Mode6;
  note: Note8;
  path: Path13;
  revoked_at: RevokedAt3;
  token?: Token1;
  token_hint: TokenHint1;
}
export interface EngineLogItem {
  detail: Detail2;
  duration_ms: DurationMs1;
  id: Id67;
  instance: Instance4;
  level: Level3;
  message: Message18;
  model_key: ModelKey;
  occurred_at: OccurredAt2;
  request_id: RequestId1;
}
export interface Detail2 {
  [k: string]: unknown;
}
export interface EngineLogPage {
  items: Items7;
  next_before_id?: NextBeforeId;
}
/**
 * 错误响应的线上格式。
 */
export interface ErrorEnvelope {
  error: ErrorBody;
}
export interface ErrorBody {
  code: ErrorCode;
  message: Message19;
  message_key?: MessageKey;
  params?: Params5;
  request_id?: RequestId2;
}
export interface ErrorLogEntry {
  count?: Count2;
  detail?: Detail3;
  event: Event1;
  host?: Host2;
  id: Id68;
  last_seen_at: LastSeenAt3;
  level: Level4;
  logger?: Logger;
  message?: Message20;
  method?: Method;
  occurred_at: OccurredAt3;
  path?: Path14;
  request_id?: RequestId3;
  source: Source6;
  traceback?: Traceback;
}
export interface Detail3 {
  [k: string]: unknown;
}
export interface ExportJob {
  download_url?: DownloadUrl1;
  error?: Error23;
  job_id: JobId5;
  row_count?: RowCount3;
  status: Status30;
}
export interface ExportRequest {
  format?: Format3;
  header_mode?: HeaderMode;
  idempotency_key?: IdempotencyKey2;
  locale?: Locale;
  query: NativeQueryRequest;
}
export interface FactoryExportItem {
  id: Id69;
  kind: Kind64;
}
export interface FactoryExportPlanRequest {
  deployment_id?: DeploymentId6;
  items: Items8;
}
export interface FactoryExportRequest {
  deployment_id?: DeploymentId7;
  include_data?: IncludeData;
  items: Items9;
  skip_tables?: SkipTables;
  title: Title17;
}
/**
 * 导出向导第 1 步：选定那一版里能导出的资源，按仓库目录排成树。
 */
export interface FactoryExportResource {
  code: Code25;
  directory: Directory5;
  id: Id70;
  kind: Kind65;
  name: Name65;
  report_kind?: ReportKind;
}
/**
 * 导出向导第 2 步：要带数据的表（含模型自动带上的数据集里的表）。
 */
export interface FactoryExportTable {
  code: Code26;
  kind: Kind66;
  name: Name66;
  rows: Rows7;
  table_id: TableId6;
  table_name?: TableName1;
}
export interface FactoryImportConfirm {
  ignore_row_policy?: IgnoreRowPolicy;
  mode?: Mode7;
}
export interface FactoryImportItem {
  action: Action2;
  choice?: Choice;
  code: Code27;
  kind: Kind67;
  match?: FactoryImportMatch | null;
  name: Name68;
  source_code?: SourceCode1;
  tables?: Tables7;
}
/**
 * 目标空间里和包里这一项同名（或同编码）的对象。
 */
export interface FactoryImportMatch {
  code: Code28;
  name: Name67;
}
export interface FactoryImportTable {
  data: Data1;
  name?: Name69;
  rows?: Rows8;
  table_id: TableId7;
}
/**
 * 导入时的选择：导哪些、目录怎么放。
 */
export interface FactoryImportOptions {
  keep_directories?: KeepDirectories;
  resolutions?: Resolutions;
  select?: Select;
}
export interface Resolutions {
  [k: string]: "replace" | "new";
}
/**
 * 上传之后、确认之前（设计 2026-10-30-数据工厂导入导出改造 §3.2）：定义已写进一份专门的导入
 * 变更、数据已暂存，**什么都还没上线**。阻断项和发布前预检同源（`publishing.preflight`）。
 */
export interface FactoryImportPreview {
  approval?: Approval1;
  blockers?: Blockers4;
  change_id: ChangeId;
  data_only?: DataOnly;
  items: Items10;
  warnings?: Warnings4;
}
export interface FactoryImportResult {
  blockers?: Blockers5;
  change_id: ChangeId1;
  deployment_id?: DeploymentId8;
  state: State8;
  warnings?: Warnings5;
}
/**
 * 导入带来的一张表的数据现在怎样（导入的数据不能悄悄丢）。
 */
export interface FactoryImportSeedOut {
  applicable?: Applicable;
  code: Code29;
  created_at: CreatedAt27;
  import_id?: ImportId;
  kind: Kind68;
  name?: Name70;
  note?: Note9;
  rows: Rows9;
  status: Status31;
  table_id: TableId8;
  table_name?: TableName2;
  version?: Version19;
}
/**
 * 当前可见定义的直接关联；不推断 SQL 文本、动态变量或历史间接依赖。
 */
export interface FactoryMetadata {
  created_at?: CreatedAt28;
  created_by?: CreatedBy20;
  created_by_name?: CreatedByName7;
  data_updated_at?: DataUpdatedAt1;
  id: Id71;
  kind: Kind69;
  references?: References;
  updated_at?: UpdatedAt18;
  updated_by?: UpdatedBy10;
  updated_by_name?: UpdatedByName;
}
export interface FactoryReference {
  detail: Detail4;
  id: Id72;
  kind: Kind70;
  name: Name71;
  stage: Stage3;
}
/**
 * 「待用的导入数据」里的一项：一个数据集或共享表带来的全部表的数据。
 */
export interface FactorySeedRef {
  code: Code30;
  kind: Kind71;
}
/**
 * 飞书：按邮箱或手机号核实一个人（飞书应用身份不能按名字搜）。
 */
export interface FeishuLookup {
  provider_id: ProviderId2;
  query: Query;
}
/**
 * 运行前的体检结果。
 *
 * **一次说完所有问题，不是只报第一条。** 只报第一条的话，人改一个跑一次，
 * 一条五节点的流程要跑五轮才配得完——而每一轮都在上游真建一次任务、
 * 真拉一次数据，那些副作用撤不回来。
 *
 * 分成两类：`issues` 是"该填的没填"（逐节点列出来，画布可以直接标红），
 * `blocking` 是图本身的毛病（缺出口、引用了不存在的节点），它只有一句话，
 * 因为图的结构错了就没法继续往下查节点了。
 */
export interface FlowCheck {
  blocking?: Blocking;
  issues?: Issues6;
  ok?: Ok5;
}
/**
 * 一个节点还缺什么。
 */
export interface NodeIssue {
  kind: Kind72;
  label: Label28;
  node_id: NodeId4;
  problems?: Problems3;
}
export interface FlowRunResult {
  error?: Error24;
  inputs?: RunInputs;
  resume_at?: ResumeAt;
  rows_written?: RowsWritten;
  status: Status32;
  steps?: Steps1;
  version_id?: VersionId3;
}
/**
 * 这次执行实际取到的外部输入（16-取数工作流.md §10.4）。
 *
 * **为什么必须钉住。** 变量的值会被改，而改一次，所有引用它的流程下次跑出来的数
 * 就变了、还不报错。只有变量的变更历史不够：一次运行跨几十分钟，中间正好有人改了值，
 * 靠时间戳去对是对不准的。不钉住的话，"上个月那次跑的是哪个场景"答不出来，
 * 而回溯重跑更会拿着今天的值去重放历史。
 *
 * **秘密只记名字和指纹，不记值。** 指纹不可逆，但够回答"那次跑的是不是现在这把"——
 * 日常排查多半只要这个答案，不需要真把明文取出来（§10.5）。
 */
export interface RunInputs {
  secrets?: Secrets;
  variables?: Variables;
}
export interface Secrets {
  [k: string]: string;
}
export interface Variables {
  [k: string]: string;
}
/**
 * 一个节点的执行结果。画布上按 node_id 回填运行态。
 */
export interface StepResult {
  duration_ms?: DurationMs2;
  error?: Error25;
  kind: Kind73;
  label: Label29;
  node_id: NodeId5;
  note?: Note10;
  row_count?: RowCount4;
  sample?: Sample2;
  status: Status33;
}
export interface FlowSpec {
  edges?: Edges;
  nodes?: Nodes1;
  variables?: Variables1;
}
export interface FlowEdge {
  handle?: Handle;
  source: Source7;
  target: Target;
}
export interface FlowNode {
  config?: Config;
  id: Id73;
  kind: Kind74;
  label: Label30;
  position?: NodePosition | null;
  request_timeout_seconds?: RequestTimeoutSeconds;
  retry?: NodeRetry | null;
  version?: Version20;
}
export interface Config {
  [k: string]: unknown;
}
/**
 * 节点在画布上的坐标。
 *
 * 单独一个字段，**不塞进 config**：config 会被逐类型用 `extra="forbid"` 的
 * 模型校验，混进一个坐标键，整个工作流就跑不起来了，报错还是
 * "Extra inputs are not permitted"——从这句话看不出问题出在画布上。
 */
export interface NodePosition {
  x?: X;
  y?: Y;
}
/**
 * 节点失败后的重试。
 *
 * 只对**瞬时故障**有意义：上游 5xx、连接被拒、超时。配置错误（SQL 写错、
 * 引用了不存在的字段）重试多少次都是同样的错，重试只会把一次失败拖成三次。
 * 所以引擎按错误类型区分，见 `modules/flow/engine.py` 的 `_RETRYABLE`。
 */
export interface NodeRetry {
  attempts?: Attempts;
  interval_seconds?: IntervalSeconds;
}
export interface GroupSave {
  description?: Description27;
  directory_group_id?: DirectoryGroupId;
  expected_revision?: ExpectedRevision7;
  member_ids?: MemberIds1;
  name: Name72;
  role_ids?: RoleIds;
}
export interface IdentityKeyOut {
  id: Id74;
  is_default: IsDefault1;
  name: Name73;
  pending: Pending1;
  rules: Rules1;
  tenant_id: TenantId2;
}
/**
 * 新建或修改一个权限键。编号在路径里、建了不能改；这里只有显示名和是不是租户默认键。
 */
export interface IdentityKeySave {
  is_default?: IsDefault2;
  name: Name74;
}
export interface Inbox {
  items: Items11;
  notices: Notices;
}
/**
 * 一件等这个人处理的事。处理完（批准、再次申请、重新上线……）下次就不再返回。
 */
export interface InboxTodo {
  actor?: Actor;
  actor_name?: ActorName1;
  at: At5;
  count?: Count3;
  detail?: Detail5;
  id: Id75;
  kind: Kind75;
  resources?: Resources2;
  source?: Source8;
  space_id?: SpaceId15;
  space_name?: SpaceName1;
  stale?: Stale2;
  title?: Title18;
}
export interface InboxResource {
  code: Code31;
  kind: Kind76;
}
/**
 * 一件发生过的事，只给收件人本人。
 */
export interface InboxNotice {
  actor?: Actor1;
  actor_name?: ActorName2;
  at: At6;
  detail?: Detail6;
  id: Id76;
  kind: Kind77;
  read: Read;
  ref_id: RefId;
  resources?: Resources3;
  source: Source9;
  space_id?: SpaceId16;
  space_name?: SpaceName2;
  title?: Title19;
}
/**
 * 队列里的一件活儿。
 */
export interface Job {
  actor_id?: ActorId5;
  cancel_requested?: CancelRequested1;
  cancellable?: Cancellable1;
  collection_id?: CollectionId6;
  detail_href?: DetailHref;
  error?: Error26;
  finished_at?: FinishedAt8;
  heartbeat_at?: HeartbeatAt;
  id: Id77;
  kind: Kind78;
  lane?: Lane;
  note?: Note11;
  progress_done?: ProgressDone;
  progress_total?: ProgressTotal;
  queued_at: QueuedAt;
  raw_status?: RawStatus;
  rows_written?: RowsWritten1;
  started_at?: StartedAt7;
  status: Status34;
  title: Title20;
  trigger_type?: TriggerType;
  uncancellable_reason?: UncancellableReason;
  version?: Version21;
  version_id?: VersionId4;
  worker_id?: WorkerId;
  workflow_id?: WorkflowId1;
}
/**
 * 一页作业，外加各桶的计数。
 *
 * 计数**单独给**，不从当前这一页数——列表是截断过的，
 * 照着页里的行数说"队列里有 3 个"会在第 4 个开始骗人。
 */
export interface JobPage {
  active_count?: ActiveCount1;
  done_count?: DoneCount;
  items?: Items12;
}
/**
 * 一个登录方式取某个键的来源：从 IdP 的哪个 claim 取，整段还是取 `@` 前面那截
 * （值里没有 `@` 就取整段）。
 */
export interface KeyRuleIn {
  claim: Claim;
  take: Take;
}
export interface LandPreview {
  bound?: Bound;
  dataset_id?: DatasetId;
  input_columns?: InputColumns;
  issues?: Issues7;
  sample_at?: SampleAt;
  sample_rows?: SampleRows;
  source_columns?: SourceColumns;
  target?: DatasetSpec | null;
  warnings?: Warnings6;
}
export interface LandPreviewRequest {
  config: LandConfig;
  input_nodes?: InputNodes;
  node_id: NodeId6;
}
/**
 * 落地配置：初始化定义只在首次运行使用，绑定由服务端持久保存。
 */
export interface LandConfig {
  add_columns?: AddColumns;
  column_mapping?: ColumnMapping;
  dataset_id?: DatasetId1;
  expected_columns?: ExpectedColumns;
  expected_primary_key?: ExpectedPrimaryKey;
  ignored_columns?: IgnoredColumns;
  mode?: Mode8;
  new_table?: DatasetSpec | null;
}
export interface ColumnMapping {
  [k: string]: string;
}
/**
 * 已登录的人重新同意：写明同意的是哪一版，和现在的对不上就拒绝（页面开着时条文又改了）。
 */
export interface LegalConsentRequest {
  versions: Versions3;
}
export interface Versions3 {
  [k: string]: string;
}
/**
 * 一份条文。正文整段就是一个 http(s) 网址时按链接处理，否则按 Markdown 显示。
 */
export interface LegalDoc {
  content_en?: ContentEn;
  content_zh?: ContentZh;
  version?: Version22;
}
export interface LegalDocOut {
  content_en?: ContentEn1;
  content_zh?: ContentZh1;
  kind: Kind79;
  version?: Version23;
}
/**
 * 不登录也能读：填了的条文（没填的不在里面）。公开页面和注册页用。
 */
export interface LegalStatus {
  docs: Docs;
}
export interface LibraryAction {
  expected_revision: ExpectedRevision8;
}
export interface LibraryCreate {
  document?: ReportDocument | null;
  keep_both?: KeepBoth;
  kind: Kind83;
  name: Name76;
  parent_id?: ParentId1;
}
export interface ReportDocument {
  binding?: Binding;
  config?: Config1;
  kind: Kind82;
  localizations?: Localizations7;
}
/**
 * 绑定到语义模型的一个视图。口径由语义层保证。
 */
export interface SemanticViewBinding {
  kind?: Kind80;
  model: PublishedSemanticModel;
  view_name: ViewName;
}
export interface PublishedSemanticModel {
  artifact_id: ArtifactId2;
  description?: Description28;
  hidden_views?: HiddenViews;
  id: Id78;
  localizations?: Localizations6;
  members: Members5;
  name: Name75;
  release_id: ReleaseId3;
  semantic_revision: SemanticRevision;
  space_id?: SpaceId17;
  space_name?: SpaceName3;
  timezone?: Timezone4;
  views: Views11;
}
export interface Localizations6 {
  [k: string]: LocalizedText;
}
/**
 * 绑定到一张物理数据表。
 *
 * 数据工厂里的内部表资产和数据集是同一个实体（`DatasetAsset` 就是
 * `DatasetSpec` 包了层审计字段），所以这里只有一种绑定，不分两套。
 *
 * 读的是明细，**不经过任何语义口径**。version=None 表示跟随当前版本。
 */
export interface DatasetBinding {
  dataset_id: DatasetId2;
  kind?: Kind81;
  version?: Version24;
}
export interface Localizations7 {
  [k: string]: LocalizedText;
}
export interface LibraryItem {
  chart_type?: ChartType;
  created_at: CreatedAt29;
  created_by: CreatedBy21;
  created_by_name?: CreatedByName8;
  deleted_at: DeletedAt;
  dimension_count?: DimensionCount;
  expires_at: ExpiresAt3;
  id: Id79;
  kind: Kind84;
  latest_version: LatestVersion2;
  localizations?: Localizations8;
  metric_count?: MetricCount;
  name: Name77;
  parent_id: ParentId2;
  path: Path15;
  published_version: PublishedVersion;
  references?: References1;
  revision: Revision8;
  share_count?: ShareCount;
  source_file_id?: SourceFileId;
  space_id: SpaceId18;
  tile_count?: TileCount;
  trash_root_id: TrashRootId;
  updated_at: UpdatedAt19;
  updated_by: UpdatedBy11;
  updated_by_name?: UpdatedByName1;
}
export interface Localizations8 {
  [k: string]: LocalizedText;
}
/**
 * 目录里的"关联引用"：看板放了哪些图表 / 一张图表被哪些看板用了。
 */
export interface LibraryReference {
  id: Id80;
  kind: Kind85;
  name: Name78;
}
export interface LibraryMove {
  expected_revision: ExpectedRevision9;
  keep_both?: KeepBoth1;
  name: Name79;
  parent_id?: ParentId3;
}
export interface LibraryNameCheck {
  exclude_id?: ExcludeId;
  name: Name80;
  parent_id?: ParentId4;
}
export interface LibraryNameResult {
  conflict: Conflict;
  suggested_name: SuggestedName;
}
export interface LibraryPage {
  items: Items13;
  limit: Limit2;
  offset: Offset3;
  total: Total10;
}
export interface LicenseSave {
  token: Token2;
}
export interface LicenseStatus {
  edition: Edition;
  expires_at?: ExpiresAt4;
  features?: Features;
  licensee?: Licensee;
  max_tenants?: MaxTenants;
  max_users?: MaxUsers;
  reason?: Reason7;
  source?: Source10;
  state: State9;
}
export interface LogLine {
  duration_ms?: DurationMs3;
  event?: Event2;
  file: File1;
  id: Id81;
  kind: Kind86;
  level?: Level5;
  logger?: Logger1;
  method?: Method1;
  path?: Path16;
  request_id?: RequestId4;
  status?: Status35;
  text: Text1;
  truncated?: Truncated3;
  ts?: Ts;
  user?: User1;
  user_id?: UserId5;
}
export interface LogPage {
  lines: Lines;
  next_cursor?: NextCursor1;
  scanned_bytes?: ScannedBytes;
  scanned_until?: ScannedUntil;
  truncated?: Truncated4;
}
export interface LogRetentionOut {
  cleanup_hour?: CleanupHour;
  cube_log_days?: CubeLogDays;
  last_cleanup_at?: LastCleanupAt;
  mcp_log_days?: McpLogDays;
  perf_record_days?: PerfRecordDays;
  query_log_days?: QueryLogDays;
  task_run_days?: TaskRunDays;
  updated_at?: UpdatedAt20;
  updated_by?: UpdatedBy12;
}
export interface LogRetentionSave {
  cleanup_hour?: CleanupHour1;
  cube_log_days?: CubeLogDays1;
  mcp_log_days?: McpLogDays1;
  perf_record_days?: PerfRecordDays1;
  query_log_days?: QueryLogDays1;
  task_run_days?: TaskRunDays1;
}
/**
 * 一个日志流 = 日志根目录下一层或两层里的一个 `*.log`，连同它轮转出的 `.gz`。
 */
export interface LogStream {
  files: Files3;
  id: Id82;
  name: Name81;
  oldest_at: OldestAt;
  service: Service3;
  size_bytes: SizeBytes1;
  updated_at: UpdatedAt21;
}
export interface LogStreamList {
  available: Available2;
  reason?: Reason8;
  streams?: Streams;
}
/**
 * 把一条规则的匹配方式换掉之后，有效人员的变化（设计 §7）：先显示、再由有权限的人决定换不换。
 * 人数是账号数（接口客户端也算一个）；名字最多列 20 个，只给有「管理行权限」的人看。
 */
export interface MatchChange {
  after_people: AfterPeople;
  before_people: BeforePeople;
  gained: Gained;
  gained_names: GainedNames;
  lost: Lost;
  lost_names: LostNames;
  problem?: Problem;
  scope?: ScopeChange | null;
  user_match: UserMatch1;
}
/**
 * 换权限表 / 人员列 / 取值列之后谁多看到、谁少看到（保存前给有「管理行权限」的人看）。
 * 不是本空间成员的人只给个数，不给名字。
 */
export interface ScopeChange {
  after_problem?: AfterProblem;
  before_problem?: BeforeProblem;
  changed: Changed3;
  checked: Checked2;
  hidden: Hidden;
  models: Models4;
  more: More;
  people: People;
  truncated: Truncated5;
}
/**
 * 一个人换表之后多看到 / 少看到的值（`*` = 全部）。按在线模型实际加进查询的值比，
 * 几条规则的模型里别的规则给他空的，那个模型对他没变化。
 */
export interface PersonScopeChange {
  gained: Gained1;
  gained_more?: GainedMore;
  id: Id83;
  lost: Lost1;
  lost_more?: LostMore;
  name: Name82;
}
/**
 * 点开一条：完整参数（含筛选值，令牌 / 密钥类字段写入前已去掉）和截断后的结果
 * （前 100 行 / 64KB）。超过 64KB 的存成 `{"truncated_text": 前 64KB 的 JSON 文本}`。
 * 异步写入前的那一两秒里查不到明细，两项都是 null。
 */
export interface McpCallDetail {
  actor_id: ActorId6;
  actor_name?: ActorName3;
  actor_type: ActorType;
  args_summary: ArgsSummary;
  arguments?: Arguments;
  arguments_truncated?: ArgumentsTruncated;
  client_id?: ClientId1;
  duration_ms: DurationMs4;
  error?: Error27;
  error_code?: ErrorCode1;
  id: Id84;
  model_id?: ModelId4;
  model_name?: ModelName3;
  occurred_at: OccurredAt4;
  request_id: RequestId5;
  result?: Result1;
  result_truncated?: ResultTruncated;
  rows?: Rows10;
  space_id?: SpaceId19;
  status: Status36;
  tool: Tool;
  truncated?: Truncated6;
  via: Via;
  view?: View12;
}
export interface ArgsSummary {
  [k: string]: unknown;
}
export interface Arguments {
  [k: string]: unknown;
}
export interface Result1 {
  [k: string]: unknown;
}
export interface McpCallEntry {
  actor_id: ActorId7;
  actor_name?: ActorName4;
  actor_type: ActorType1;
  args_summary: ArgsSummary1;
  client_id?: ClientId2;
  duration_ms: DurationMs5;
  error?: Error28;
  error_code?: ErrorCode2;
  id: Id85;
  model_id?: ModelId5;
  model_name?: ModelName4;
  occurred_at: OccurredAt5;
  request_id: RequestId6;
  rows?: Rows11;
  space_id?: SpaceId20;
  status: Status37;
  tool: Tool1;
  truncated?: Truncated7;
  via: Via1;
  view?: View13;
}
export interface ArgsSummary1 {
  [k: string]: unknown;
}
export interface McpCallPage {
  items: Items14;
  next_cursor?: NextCursor2;
  scope: Scope1;
}
export interface McpCallStat {
  calls: Calls2;
  errors: Errors3;
  key: Key5;
  label?: Label31;
  last_at: LastAt1;
  p50_ms: P50Ms1;
  p90_ms: P90Ms;
}
export interface McpCallSummary {
  group_by: GroupBy1;
  rows: Rows12;
  scope: Scope2;
  since: Since;
  until: Until;
}
/**
 * 平台 MCP 的一个工具（「模型调用」页的工具清单用，登录就能读）：清单由服务端按工具定义和
 * `TOOL_SCOPES` 现出，新加的工具自动出现。说明是工具定义原文（给大模型写的，可能是英文），
 * 界面按工具名优先用自己的中文标题，没有才取说明的第一句。
 */
export interface McpCatalogTool {
  description: Description29;
  enabled: Enabled28;
  group: Group;
  name: Name83;
  read_only: ReadOnly1;
}
/**
 * `issuer` 为空 = 没配平台对外地址（`CONSOLE_BASE_URL`），整个 OAuth 不开放、
 * 开关打开也不生效。
 */
export interface McpOAuthSettings {
  default_login_provider?: DefaultLoginProvider;
  enabled: Enabled29;
  issuer?: Issuer;
  resources?: Resources4;
  updated_at?: UpdatedAt22;
  updated_by?: UpdatedBy13;
}
/**
 * 只改带了的字段。`default_login_provider` 为空 = 授权要登录时显示平台登录页。
 */
export interface McpOAuthSettingsSave {
  default_login_provider?: DefaultLoginProvider1;
  enabled?: Enabled30;
}
/**
 * 平台 MCP 接口的一个工具（管理员开关用）：名字、说明、现在是否开着。
 */
export interface McpToolInfo {
  description: Description30;
  enabled: Enabled31;
  name: Name84;
}
export interface MemberAccess {
  actions: Actions;
  display_name: DisplayName;
  group_ids: GroupIds;
  resources: Resources5;
  role_ids: RoleIds1;
  user_id: UserId6;
}
export interface MemberResourceAccess {
  can_manage?: CanManage;
  direct_grants?: DirectGrants;
  explanation: Explanation;
  grantable_actions_by_scope?: GrantableActionsByScope;
  id: Id87;
  inherit?: Inherit2;
  kind: Kind88;
  name: Name86;
  parent_id?: ParentId5;
  parent_kind?: ParentKind;
  permissions: Permissions;
  platform_required_actions: PlatformRequiredActions;
  revision?: Revision9;
  shared?: Shared;
  source_space_id?: SourceSpaceId;
  space_id: SpaceId21;
}
export interface ResourceGrant {
  actions?: Actions1;
  apply_to?: ApplyTo;
  effect?: Effect;
  subject_id: SubjectId;
  subject_type: SubjectType;
}
export interface PermissionExplanation {
  action: Action3;
  allowed: Allowed;
  operation_allowed: OperationAllowed;
  platform_allowed: PlatformAllowed;
  reason?: Reason9;
  reason_key?: ReasonKey;
  resource_allowed: ResourceAllowed;
  sources: Sources1;
}
export interface PermissionSource {
  actions: Actions2;
  effect?: Effect1;
  id: Id86;
  kind: Kind87;
  name: Name85;
  via?: Via2;
}
export interface GrantableActionsByScope {
  [k: string]: (
    | "view"
    | "use"
    | "preview"
    | "edit"
    | "delete"
    | "publish"
    | "share"
    | "copy"
    | "export"
    | "manage"
    | "run"
    | "schedule"
    | "reveal"
    | "audit"
  )[];
}
export interface MemberAccessBatchSave {
  items: Items15;
}
export interface MemberResourceAccessPatch {
  apply_to?: ApplyTo1;
  expected_revision?: ExpectedRevision10;
  kind: Kind89;
  patch: Patch;
  resource_id: ResourceId2;
}
export interface Patch {
  [k: string]: "keep" | "allow" | "deny" | "remove";
}
export interface MemberMatch {
  member: Member6;
  overlap: Overlap;
  sampled: Sampled1;
}
export interface MetricCodeCheck {
  text: Text2;
}
/**
 * 一个模型的指标目录文件（`GET /metric-code/{model_id}`，第 4 项方案 B）。
 *
 * 文件在模型所在空间代码仓库里、模型目录下：`<模型目录>/metrics.yaml`，读的是主线。
 * `base` = `{路径: blob}`（还没有文件时为空），保存时原样带回做基线检查。
 * `mode`：apply = 保存即生效；review = 提交审批；blocked = 编辑页不能改（`blocked_reason`），
 * 去代码仓库（高级）改。
 */
export interface MetricCodeFile {
  base?: Base7;
  blocked_reason?: BlockedReason;
  exists: Exists;
  mode: Mode9;
  model_id: ModelId6;
  model_name: ModelName5;
  path: Path17;
  problems?: Problems4;
  space_id: SpaceId22;
  text: Text3;
}
export interface Base7 {
  [k: string]: string;
}
/**
 * `metrics.yaml` 里的一处问题。`metric_id` 是出问题的那一条（文件整体的问题为空）。
 */
export interface MetricCodeProblem {
  message: Message21;
  metric_id?: MetricId;
  severity?: Severity3;
}
/**
 * 保存 `metrics.yaml`（`POST /metric-code/{model_id}`）：能直接应用就同步应用（像报表），
 * 开了审批的空间提交审批。`idempotency_key` 同一次点击的重试带同一个。
 */
export interface MetricCodeSave {
  base?: Base8;
  idempotency_key: IdempotencyKey3;
  note?: Note12;
  text: Text4;
}
export interface Base8 {
  [k: string]: string;
}
/**
 * 治理页的对比：认证那一刻的定义和现在的定义（指纹的原料，按稳定编号作键）。只读、给人看。
 */
export interface MetricDefinitionDiff {
  certified?: Certified;
  certified_at?: CertifiedAt;
  current?: Current5;
}
export interface MetricDomainOut {
  certifier_names?: CertifierNames;
  certifiers?: Certifiers;
  count?: Count4;
  id?: Id88;
  mine?: Mine1;
  name: Name87;
  parent_id?: ParentId6;
  position?: Position2;
  space_id?: SpaceId23;
}
export interface CertifierNames {
  [k: string]: string;
}
/**
 * 整棵主题树一次存（最多两层）。不在这里的主题删掉，挂在上面的指标变成“未归主题”。
 */
export interface MetricDomainSave {
  domains: Domains;
}
export interface MetricDomainNode {
  certifiers?: Certifiers1;
  id?: Id89;
  name: Name88;
  parent_id?: ParentId7;
  position?: Position3;
}
/**
 * 设 / 取消“常用指标”（只有认证人 / 租户管理员；只给已认证 / 待复核的）。
 */
export interface MetricFeature {
  featured: Featured1;
  note?: Note13;
}
/**
 * 交接负责人：换成指标所在空间的另一个成员（平台级指标：本租户启用的账号）。
 */
export interface MetricOwnerHandover {
  note?: Note14;
  owner_id: OwnerId1;
}
/**
 * 改业务字段：只带要改的；`reason` 进变更历史。
 */
export interface MetricPatch {
  additivity?: Additivity;
  alias?: Alias2;
  base_metric_id?: BaseMetricId;
  compare_type?: CompareType;
  definition?: Definition5;
  description?: Description31;
  domain_id?: DomainId;
  name?: Name89;
  name_en?: NameEn;
  owner_id?: OwnerId2;
  reason?: Reason10;
  sensitivity?: Sensitivity;
  tags?: Tags2;
  tech_owner_id?: TechOwnerId;
  unit?: Unit3;
  usage_notes?: UsageNotes;
  value_type?: ValueType;
}
export interface MetricRegister {
  items: Items16;
  reason?: Reason11;
}
/**
 * 登记：绑定某个已发布模型的某个度量（按成员稳定编号）。`id` 不给就按成员名生成。
 */
export interface MetricCreate {
  additivity?: Additivity1;
  alias?: Alias3;
  base_metric_id?: BaseMetricId1;
  compare_type?: CompareType1;
  definition?: Definition6;
  description?: Description32;
  domain_id?: DomainId1;
  id?: Id90;
  member_lineage: MemberLineage;
  model_id: ModelId7;
  name: Name90;
  name_en?: NameEn1;
  owner_id?: OwnerId3;
  sensitivity?: Sensitivity1;
  tags?: Tags3;
  tech_owner_id?: TechOwnerId1;
  unit?: Unit4;
  usage_notes?: UsageNotes1;
  value_type?: ValueType1;
}
export interface MetricRevisionOut {
  action: Action4;
  actor_id: ActorId8;
  id: Id91;
  occurred_at: OccurredAt6;
  reason: Reason12;
  snapshot: Snapshot;
}
export interface Snapshot {
  [k: string]: unknown;
}
/**
 * 认证 / 确认复核（to=certified）、降级 / 退回（draft）、废弃（deprecated，可写改用哪个）。
 */
export interface MetricStatusChange {
  note?: Note15;
  replaced_by?: ReplacedBy;
  to: To5;
}
/**
 * 目录列表的一行。
 */
export interface MetricSummary {
  alias: Alias4;
  base_metric_id?: BaseMetricId2;
  children?: Children;
  code?: Code32;
  code_managed?: CodeManaged;
  compare_type?: CompareType2;
  domain_id: DomainId2;
  effective_owner_ids?: EffectiveOwnerIds;
  featured?: Featured2;
  field?: Field1;
  id: Id92;
  kind: Kind90;
  lost?: Lost2;
  lost_reason?: LostReason;
  model_id: ModelId8;
  model_name?: ModelName6;
  name: Name91;
  name_en?: NameEn2;
  owner_id: OwnerId4;
  owner_left?: OwnerLeft;
  owner_name?: OwnerName;
  replaced_by?: ReplacedBy1;
  sensitivity: Sensitivity2;
  space_id?: SpaceId24;
  status: Status38;
  unit: Unit5;
  updated_at: UpdatedAt23;
  value_type?: ValueType2;
  view?: View14;
}
export interface MetricUsage {
  hidden?: Hidden1;
  reports: Reports1;
}
export interface MetricUsageReport {
  charts: Charts;
  id: Id93;
  kind: Kind91;
  name: Name92;
  space_id: SpaceId25;
}
/**
 * 详情：存的 + 现算的（`kind` 起往下）。
 */
export interface MetricView {
  acting_depth?: ActingDepth;
  acting_level?: ActingLevel;
  additivity?: Additivity2;
  additivity_inferred?: AdditivityInferred;
  alias?: Alias5;
  base_metric_id?: BaseMetricId3;
  base_metric_name?: BaseMetricName;
  binding?: MetricBinding | null;
  can_certify?: CanCertify;
  can_edit?: CanEdit1;
  can_handover?: CanHandover;
  certified_at?: CertifiedAt1;
  certified_by?: CertifiedBy;
  certified_by_name?: CertifiedByName;
  children?: Children1;
  code?: Code33;
  code_managed?: CodeManaged1;
  compare_type?: CompareType3;
  created_by?: CreatedBy22;
  definition?: Definition7;
  description?: Description33;
  dimensions?: Dimensions2;
  domain_id?: DomainId3;
  effective_owner_ids?: EffectiveOwnerIds1;
  effective_owner_names?: EffectiveOwnerNames;
  featured?: Featured3;
  fingerprint_changed?: FingerprintChanged;
  formula?: Formula;
  id: Id94;
  kind?: Kind93;
  lost?: Lost3;
  lost_reason?: LostReason1;
  member_lineage: MemberLineage2;
  model_id: ModelId9;
  name: Name94;
  name_en?: NameEn3;
  owner_id?: OwnerId5;
  owner_left?: OwnerLeft1;
  owner_name?: OwnerName1;
  parents?: Parents2;
  replaced_by?: ReplacedBy2;
  sensitivity?: Sensitivity3;
  space_id?: SpaceId27;
  status: Status40;
  tags?: Tags4;
  tech_owner_id?: TechOwnerId2;
  tech_owner_name?: TechOwnerName;
  unit?: Unit6;
  updated_at: UpdatedAt24;
  usage_notes?: UsageNotes2;
  value_type?: ValueType3;
  value_type_inferred?: ValueTypeInferred;
}
/**
 * 现算：指标在模型里的位置。`view` / `field` 是取数用的对外名（第一个暴露它的公开视图）。
 */
export interface MetricBinding {
  aggregation?: MetricBindingAggregation;
  cube: MetricBindingCube;
  field?: Field2;
  filters?: Filters1;
  format?: Format4;
  member: Member7;
  model_name: ModelName7;
  qualifiers?: Qualifiers;
  release_id?: ReleaseId4;
  source?: Source11;
  source_label?: SourceLabel;
  space_id?: SpaceId26;
  sql?: Sql9;
  view?: View15;
}
export interface Source11 {
  [k: string]: unknown;
}
/**
 * 指标树里的一个节点：模型里的一个度量，登记过就带指标编号和状态。
 */
export interface MetricRef {
  kind: Kind92;
  member: Member8;
  member_lineage: MemberLineage1;
  metric_code?: MetricCode;
  metric_id?: MetricId1;
  name?: Name93;
  status?: Status39;
  title: Title21;
}
/**
 * 指标在它的视图里能不能按这个维度下钻（由模型的关联推出，只走多对一）。
 */
export interface MetricDimension {
  available: Available3;
  field: Field3;
  group: Group1;
  title: Title22;
}
export interface EffectiveOwnerNames {
  [k: string]: string;
}
/**
 * 「我的数据表」里的一行：我上传过数据的一张表（AI 工作台资产库）。
 */
export interface MyTable {
  created_at?: CreatedAt30;
  created_by?: CreatedBy23;
  id: Id95;
  last_used_at?: LastUsedAt3;
  name: Name95;
  rows?: Rows13;
  space_id?: SpaceId28;
  space_kind?: SpaceKind;
  space_name?: SpaceName4;
  uploaded_at?: UploadedAt;
}
export interface NamedRef {
  id: Id96;
  name: Name96;
}
export interface NewCodes {
  codes: Codes;
}
/**
 * 一次可以要几个（一份 Excel 转成几张表）。只是起名字、不占位：拿到后照常走各自的新建接口，
 * 同一次新建的重试要沿用同一个编码，重新要一个就成了另一份。
 */
export interface NewCodesRequest {
  kind: Kind94;
  names: Names;
  space_id?: SpaceId29;
}
/**
 * 面向编辑器的节点版本描述，不包含执行对象或凭证。
 */
export interface NodeDescription {
  config_schema: ConfigSchema;
  default_config: DefaultConfig;
  kind: Kind95;
  latest: Latest1;
  literal_fields: LiteralFields;
  local_vars: LocalVars;
  repeatable: Repeatable;
  version: Version25;
}
export interface ConfigSchema {
  [k: string]: unknown;
}
export interface DefaultConfig {
  [k: string]: unknown;
}
export interface OAuthClientBlock {
  blocked: Blocked1;
  client_id: ClientId3;
}
export interface OAuthClientOut {
  active_grants?: ActiveGrants;
  auth_method: AuthMethod;
  blocked?: Blocked2;
  client_id: ClientId4;
  client_name: ClientName;
  created_at: CreatedAt31;
  created_ip?: CreatedIp;
  last_used_at?: LastUsedAt4;
  max_scopes?: MaxScopes;
  redirect_hosts: RedirectHosts;
  source: Source12;
  trusted_by_policy?: TrustedByPolicy;
  users?: Users;
  verified?: Verified;
}
/**
 * 管理员看客户端时“谁在用它”的一个人：本人还有效的授权合起来。
 * `user_id` 只给界面当 key，显示用名字和邮箱（选人的规矩：不显示编号）。
 */
export interface OAuthClientUser {
  email?: Email1;
  last_used_at?: LastUsedAt5;
  name: Name97;
  scopes?: Scopes1;
  user_id: UserId7;
}
/**
 * 客户端编号可能是一个 https 地址（CIMD），放不进路径，放请求体。
 */
export interface OAuthClientRef {
  client_id: ClientId5;
}
export interface OAuthConsentDecision {
  approve: Approve;
  request: Request1;
  scopes?: Scopes2;
}
/**
 * 同意页显示什么。`skip`：不用再问（`remembered` 同意过同样的作用域、
 * `trusted_host` 已验证来源的主机名在本企业策略的可信来源里），
 * 页面直接替用户点“同意”——判断在服务端，页面不自己猜。
 */
export interface OAuthConsentInfo {
  can_approve?: CanApprove;
  checked?: Checked3;
  client_id: ClientId6;
  client_name: ClientName1;
  client_uri?: ClientUri;
  error?: Error29;
  error_description?: ErrorDescription;
  groups?: Groups2;
  limits?: Limits;
  loopback: Loopback;
  redirect_host: RedirectHost;
  request: Request2;
  resource: Resource;
  scopes: Scopes3;
  skip?: Skip;
  source: Source13;
}
/**
 * 本企业的授权策略让这次不能同意 / 收窄了权限（规则名 + 参数，文案在前端）：
 * - `member_consent_off`：本企业不允许成员自行授权外部 AI 客户端（只有管理员能授权）；
 * - `member_scopes`：成员自行授权最多只能给 `allowed` 这几组，这次要的里 `dropped` 被收掉了
 *   （`allowed` 和这次要的交集为空时不能同意）。
 */
export interface OAuthConsentLimit {
  allowed?: Allowed1;
  dropped?: Dropped;
  rule: Rule;
}
/**
 * 浏览器接着去的地址：客户端的回调（带 `code` 或 `error`、`state`、`iss`）。
 */
export interface OAuthConsentResult {
  redirect: Redirect;
}
export interface OAuthDeviceDecision {
  approve: Approve1;
  scopes?: Scopes4;
  user_code: UserCode;
}
/**
 * 设备授权（RFC 8628）的验证页显示什么；各项含义同 `OAuthConsentInfo`。
 * 没有 `skip`：设备授权一律要人当面确认。
 */
export interface OAuthDeviceInfo {
  can_approve: CanApprove1;
  checked?: Checked4;
  client_name: ClientName2;
  groups?: Groups3;
  limits?: Limits1;
}
/**
 * 验证页提交的用户验证码（放请求体，不进访问日志的地址里）。大小写、空格、连字符不计较。
 */
export interface OAuthDeviceLookup {
  user_code: UserCode1;
}
/**
 * 「已授权的应用」的一行：我授权过的一个客户端（同一客户端的几次授权并成一行）。
 * 豆包工作这类客户端每台设备各自登记一个客户端编号，所以一行就是一台设备上的一个客户端；
 * 设备信息取这个客户端最近一次授权的。
 */
export interface OAuthGrantOut {
  authorized_ip?: AuthorizedIp;
  client_created_ip?: ClientCreatedIp;
  client_id: ClientId7;
  client_name: ClientName3;
  created_at: CreatedAt32;
  device?: Device1;
  last_used_at?: LastUsedAt6;
  redirect_hosts: RedirectHosts1;
  resources: Resources6;
  scopes: Scopes5;
}
/**
 * 一个租户自己的外部 AI 客户端授权策略。本租户的管理员读写。
 */
export interface OAuthPolicy {
  member_consent?: MemberConsent;
  member_scopes?: MemberScopes;
  oauth_enabled?: OauthEnabled1;
  tenant_enabled?: TenantEnabled;
  trusted_hosts?: TrustedHosts;
  updated_at?: UpdatedAt25;
  updated_by?: UpdatedBy14;
}
/**
 * 只改带了的字段。`member_scopes` 显式写 `null` 或全选 = 不限；不能是空列表
 * （完全不让成员授权请关掉 `member_consent`）。`trusted_hosts` 只收主机名，带协议 / 路径 /
 * 写法不对的通配 422。
 */
export interface OAuthPolicySave {
  member_consent?: MemberConsent1;
  member_scopes?: MemberScopes1;
  trusted_hosts?: TrustedHosts1;
}
/**
 * 一种登录方式的表单默认值。存下来的记录里不含 `kind`——它由 issuer 反推。
 */
export interface OidcPreset {
  claim_map?: ClaimMap;
  docs_url?: DocsUrl1;
  endpoints?: Endpoints;
  hosts?: Hosts;
  icon?: Icon3;
  inapp?: Inapp;
  issuer_hint?: IssuerHint;
  issuer_template?: IssuerTemplate;
  kind: Kind96;
  label: Label32;
  match?: Match;
  match_linked?: MatchLinked;
  note?: Note16;
  permissions?: Permissions1;
  protocol?: Protocol;
  scopes?: Scopes6;
  tenant_claim?: TenantClaim;
  trusted_email_claim?: TrustedEmailClaim;
}
export interface ClaimMap {
  [k: string]: string;
}
export interface Endpoints {
  [k: string]: string;
}
export interface Match {
  [k: string]: string;
}
/**
 * 试一下这套配置对不对。**和数据源的「测试连接」是同一个道理**：
 *
 * OIDC 填错的表现全都发生在**跳转出去之后**——授权页报 redirect_uri 不匹配、
 * 回调时报 issuer 不一致、或者一句干巴巴的 invalid_client。那时候人已经离开
 * 配置页了，报错也不在我们的界面上。所以要在这儿先问一遍。
 */
export interface OidcProbe {
  authorization_endpoint?: AuthorizationEndpoint;
  credentials_message?: CredentialsMessage;
  credentials_ok?: CredentialsOk;
  elapsed_ms?: ElapsedMs1;
  issuer?: Issuer1;
  jwks_uri?: JwksUri;
  message?: Message22;
  ok: Ok6;
  scopes_supported?: ScopesSupported;
  token_endpoint?: TokenEndpoint;
}
export interface OidcProviderOut {
  auto_provision?: AutoProvision;
  claim_map: ClaimMap1;
  client_id: ClientId8;
  display_name: DisplayName1;
  enabled: Enabled32;
  endpoints?: Endpoints1;
  id: Id97;
  issuer: Issuer2;
  key_map?: KeyMap;
  kind?: Kind97;
  match?: Match1;
  match_linked?: MatchLinked1;
  match_linked_eligible?: MatchLinkedEligible;
  open_signup?: OpenSignup;
  protocol?: Protocol1;
  scopes: Scopes7;
  tenant_id?: TenantId3;
}
export interface ClaimMap1 {
  [k: string]: string;
}
export interface Endpoints1 {
  [k: string]: string;
}
export interface KeyMap {
  [k: string]: KeyRuleIn;
}
export interface Match1 {
  [k: string]: string;
}
export interface OidcProviderUpsert {
  auto_provision?: AutoProvision1;
  claim_map?: ClaimMap2;
  client_id: ClientId9;
  client_secret?: ClientSecret;
  display_name: DisplayName2;
  enabled?: Enabled33;
  endpoints?: Endpoints2;
  id: Id98;
  issuer: Issuer3;
  key_map?: KeyMap1;
  match?: Match2;
  match_linked?: MatchLinked2;
  open_signup?: OpenSignup1;
  protocol?: Protocol2;
  scopes?: Scopes8;
  tenant_id?: TenantId4;
}
export interface ClaimMap2 {
  [k: string]: string;
}
export interface Endpoints2 {
  [k: string]: string;
}
export interface KeyMap1 {
  [k: string]: KeyRuleIn;
}
export interface Match2 {
  [k: string]: string;
}
export interface OutboundPolicyOut {
  ip_rules?: IpRules;
  site_rules?: SiteRules;
  updated_at?: UpdatedAt26;
  updated_by?: UpdatedBy15;
}
export interface OutboundPolicyRules {
  ip_rules?: IpRules1;
  site_rules?: SiteRules1;
}
export interface OutboundPolicySave {
  ip_rules?: IpRules2;
  site_rules?: SiteRules2;
}
/**
 * 一个人在一个空间里的个人设置一次保存（单独调整抽屉）：一个事务、最多上线一次。
 */
export interface OverrideBatch {
  items?: Items17;
  space_id: SpaceId30;
  user_id: UserId8;
}
/**
 * 按人批量保存里的一个视图：`inherit` 恢复跟随访问组（删掉个人设置）、`set` 单独设置字段、
 * `deny` 这个视图对他不可用。`expected_revision` 是打开时这条个人设置的版本，没有设置写 0。
 */
export interface OverrideBatchItem {
  action: Action5;
  expected_revision?: ExpectedRevision11;
  field_mode?: FieldMode4;
  fields?: Fields8;
  masked?: Masked4;
  model: Model13;
  view: View16;
}
export interface OverrideBatchResult {
  deployment_id?: DeploymentId9;
  overrides: Overrides;
}
/**
 * 管理员设/重置口令，或本人改自己的。
 *
 * 改完之后这个账号的所有已签发令牌立刻失效（`auth_version` +1）——
 * 否则重置口令这件事只挡住了下一次登录，挡不住已经泄漏出去的那个 token。
 */
export interface PasswordSet {
  password: Password;
}
/**
 * 批量粘贴：一整段文本，按换行、中英文逗号、分号、空白切开，每段是一个登录码 / 邮箱 /
 * 邮箱前缀 / 权限键值（名字不认）。
 */
export interface PeopleResolveRequest {
  text: Text5;
}
/**
 * `POST /spaces/{sid}/people/resolve`：认出的人（同一个人只一次，顺序同首次出现）、
 * 其中不是空间成员的（`user_id`，仍在 `found` 里：访问组里加了也用不了，由界面提示）、
 * 认不出的原文、命中多个账号的原文（一个都不收，要人去搜）。
 */
export interface PeopleResolveResult {
  ambiguous?: Ambiguous1;
  found?: Found;
  outside?: Outside;
  unknown?: Unknown;
}
/**
 * 选人 / 显示人用的一行（`modules.governance.people`），给本来就能看人员名册的地方。
 *
 * `user_id` 只用来提交，界面上认人靠名字、邮箱、登录码和登录方式
 * （比如 Microsoft 登录进来的人以邮箱前缀为准，只给名字 + 一串编号就搜不到）。
 */
export interface PersonHit {
  code?: Code34;
  display_name: DisplayName3;
  email?: Email2;
  enabled?: Enabled34;
  sources?: Sources2;
  user_id: UserId9;
}
export interface PerfAnalysisOut {
  created_at: CreatedAt33;
  error?: Error30;
  finished_at?: FinishedAt9;
  id: Id99;
  queue_position?: QueuePosition;
  result?: PerfAnalysisResult | null;
  status: Status41;
}
export interface PerfAnalysisResult {
  cube?: Cube;
  findings?: Findings;
  plan?: Plan;
  plan_mode?: PlanMode;
  sql?: Sql10;
  stages: Stages;
}
export interface Cube {
  [k: string]: number;
}
export interface PerfFinding {
  action: Action6;
  estimated?: Estimated;
  layer: Layer;
  node?: Node1;
  params?: Params6;
  rule: Rule1;
  severity: Severity4;
}
export interface Params6 {
  [k: string]: string | number;
}
/**
 * 一段耗时。`ms` 为空 = 没量到（比如从监控记录进来，没有浏览器那几段）。
 *
 * `detail` 放这一段内部的细分，约定：platform = `{"resolve": ms, "authorize": ms}`，
 * cube = `{"cube_meta": ms, "cube_load": ms}`；规则 `cube_compile` 读 `cube_meta`。
 */
export interface PerfStage {
  detail?: Detail7;
  layer: Layer1;
  ms: Ms;
}
export interface Detail7 {
  [k: string]: number | string;
}
export interface PerfAnalysisSubmit {
  client?: ClientTimingIn | null;
  report_id?: ReportId;
  request: NativeQueryRequest;
  source: Source14;
  tile_id?: TileId;
}
/**
 * 浏览器自己量到的那几段（适配层平时只在内存里留最近一次，点分析时带上来）。
 */
export interface ClientTimingIn {
  bytes?: Bytes1;
  network_ms?: NetworkMs;
  prepare_ms?: PrepareMs;
  render_ms?: RenderMs;
  request_ids?: RequestIds;
  rows?: Rows14;
  server_ms?: ServerMs;
}
export interface ServerMs {
  [k: string]: number;
}
/**
 * 浏览器自己量到的那几段（适配层平时只在内存里留最近一次，点分析时带上来）。
 */
export interface ClientTimingIn1 {
  bytes?: Bytes2;
  network_ms?: NetworkMs1;
  prepare_ms?: PrepareMs1;
  render_ms?: RenderMs1;
  request_ids?: RequestIds1;
  rows?: Rows15;
  server_ms?: ServerMs1;
}
export interface ServerMs1 {
  [k: string]: number;
}
/**
 * 浏览器取数之后补报自己量到的 ①准备 ②网络 ⑦渲染（`X-Shuzi-Perf-Record: 1` 才报）。
 */
export interface PerfClientTimingReport {
  request_id: RequestId7;
  timing: ClientTimingIn;
}
/**
 * 平台总开关。关着时各空间的监控清单都不生效。
 */
export interface PerfMonitoringSettings {
  enabled?: Enabled35;
  updated_at?: UpdatedAt27;
  updated_by?: UpdatedBy16;
}
export interface PerfMonitoringSettingsSave {
  enabled: Enabled36;
}
/**
 * 试查询里的分析：模型还在草稿里，要钉住变更的预览产物，所以多带这三个编号。
 */
export interface PerfPreviewSubmit {
  artifact_id: ArtifactId3;
  change_id: ChangeId2;
  client?: ClientTimingIn | null;
  report_id?: ReportId1;
  request: NativeQueryRequest;
  source: Source15;
  space_id: SpaceId31;
  tile_id?: TileId1;
}
export interface PerfRecordDetail {
  actor_id: ActorId9;
  cube?: Cube1;
  findings?: Findings1;
  id: Id100;
  model_id: ModelId10;
  occurred_at: OccurredAt7;
  report_id?: ReportId2;
  request: Request3;
  request_id: RequestId8;
  row_count: RowCount5;
  source: Source16;
  stages: Stages1;
  status: Status42;
  tile_id?: TileId2;
  total_ms: TotalMs;
}
export interface Cube1 {
  [k: string]: number;
}
export interface Request3 {
  [k: string]: unknown;
}
export interface PerfRecordList {
  items: Items18;
  next_before_id?: NextBeforeId1;
}
export interface PerfRecordItem {
  actor_id: ActorId10;
  id: Id101;
  model_id: ModelId11;
  occurred_at: OccurredAt8;
  report_id?: ReportId3;
  request_id: RequestId9;
  row_count: RowCount6;
  source: Source17;
  status: Status43;
  tile_id?: TileId3;
  total_ms: TotalMs1;
}
/**
 * 按模型的汇总，人人（编辑者以上）可看，不含发起人和查询条件。
 */
export interface PerfSummaryRow {
  count: Count5;
  model_id: ModelId12;
  slow_count: SlowCount;
  slowest_ms: SlowestMs;
}
export interface PerfWatchList {
  models: Models5;
  platform_enabled: PlatformEnabled;
}
/**
 * 空间里一个模型的监控状态。`enabled` = 有一行且没到期；到期的行还在，`expired` 为真
 * （界面要写「已到期」），关掉才删行。
 */
export interface PerfWatchOut {
  enabled: Enabled37;
  enabled_at?: EnabledAt;
  enabled_by?: EnabledBy;
  enabled_by_name?: EnabledByName;
  expired?: Expired2;
  expires_at?: ExpiresAt5;
  model_id: ModelId13;
  name: Name98;
}
/**
 * 打开 / 关闭。再打开一次 = 以这一次为准，到期时间从现在起重新算（幂等）。
 */
export interface PerfWatchUpdate {
  enabled: Enabled38;
  hours?: Hours;
}
export interface PermissionCapability {
  action?: Action7;
  description?: Description34;
  id: Id102;
  label: Label33;
  module: Module1;
  platform_required?: PlatformRequired;
  resource_kind?: ResourceKind1;
}
export interface PermissionCatalog {
  capabilities: Capabilities;
  resource_actions: ResourceActions;
}
export interface ResourceActions {
  [k: string]: (
    | "view"
    | "use"
    | "preview"
    | "edit"
    | "delete"
    | "publish"
    | "share"
    | "copy"
    | "export"
    | "manage"
    | "run"
    | "schedule"
    | "reveal"
    | "audit"
  )[];
}
/**
 * 一个权限键在这个人身上的值：内置的登录码 / 邮箱，和租户自己定义的键。
 * `value` 为空 = 没有值，或算不出（冲突 / 重复）——这个键对他不起作用。
 */
export interface PersonKeyValue {
  key: Key6;
  name: Name99;
  value?: Value5;
}
/**
 * 一条规则给某个人的结果（查人员权限页签，设计 2026-12-09 §5）。
 *
 * `status`：`values` 按权限表的值；`all` 看全部（点名为看全部的人，或权限表里写了 `*`）；
 * `unmatched` 没对上，`reason` 用匹配报告同一组原因码（`no_account` 账号停用或不存在、
 * `ambiguous_name` 重名、`blank` 他没有这个标识、`conflict` / `duplicate` 权限键冲突 / 重复），
 * 外加 `not_in_table`（标识对得上，但权限表里没有他）、`no_table`（权限表读不出来）；
 * `not_member` 不是规则所在空间的成员（看不到这个空间的报表），不算也不给 `values`。
 */
export interface PersonRowScope {
  name: Name100;
  policy_id: PolicyId2;
  reason?: Reason13;
  status: Status44;
  values?: Values4;
}
/**
 * 上传一个 .difypkg 的结果。
 *
 * **这个包没有验签。** 我们没有 Dify 的签名公钥体系，"这确实是 langgenius 发的"
 * 这件事目前没有保证。所以上传权限限到管理员，并且这条信息要显示在页面上
 * （19 号文 §5.4）。
 */
export interface PluginUpload {
  author?: Author2;
  description?: Description35;
  digest: Digest;
  icon?: Icon4;
  label?: Label34;
  name: Name101;
  tool_providers?: ToolProviders;
  unsupported?: Unsupported;
  version?: Version26;
}
export interface PortalAudienceCheck {
  audience_size: AudienceSize;
  ok: Ok7;
  reports: Reports2;
}
export interface PortalBlockedReport {
  blocked: Blocked3;
  can_grant: CanGrant;
  file_id: FileId3;
  model_blocked?: ModelBlocked;
  models?: Models6;
  name: Name103;
}
export interface PortalPerson {
  name: Name102;
  user_id: UserId10;
}
/**
 * 检查一份报表放到某个位置、给某些人看时，谁打不开。`node_id` = 检查已有节点（改受众时）。
 */
export interface PortalAudienceCheckIn {
  audience?: Audience;
  node_id?: NodeId7;
  parent_id?: ParentId8;
  ref?: PortalReportRef | null;
}
/**
 * 一个主体。`everyone` = 空间全体成员（不带 id）；`group` 是商业功能 `portal_pro`。
 */
export interface AudienceEntry {
  id?: Id103;
  type: Type11;
}
/**
 * 引用本空间生产环境的一份报表（含别的空间分享过来的别名行）。
 * 投影编号由（空间, 种类, 编码, 环境）派生，重新部署不变，所以按编号引用。
 * 也可以只给种类 + 编码（AI 页面刚存成数据应用时浏览器只知道编码），保存时换成编号。
 * 以后的 share / link / office 引用按 `type` 判别加进来。
 */
export interface PortalReportRef {
  code?: Code35;
  file_id?: FileId4;
  kind?: Kind98;
  origin?: Origin4;
  type?: Type12;
}
/**
 * 受众编辑器的选项：这个空间的角色、成员；用户组只在商业功能 `portal_pro` 可用时给。
 */
export interface PortalAudienceOptions {
  groups: Groups4;
  groups_enabled: GroupsEnabled;
  people: People1;
  roles: Roles1;
}
export interface PortalOption {
  id: Id104;
  name: Name104;
}
/**
 * 报表中心左栏那一棵树：第一层是我看得到的、有栏目的空间（§11 第 1 条）。
 */
export interface PortalForest {
  spaces: Spaces1;
}
export interface PortalTree {
  can_maintain: CanMaintain;
  nodes: Nodes2;
  space_id: SpaceId33;
  space_name: SpaceName5;
}
export interface PortalNode {
  audience: Audience1;
  created_at: CreatedAt34;
  favorite?: Favorite;
  id: Id105;
  kind: Kind99;
  note: Note17;
  own_title: OwnTitle;
  parent_id: ParentId9;
  pinned?: Pinned;
  position: Position4;
  ref: PortalReportRef | null;
  report?: PortalReportInfo | null;
  revision: Revision10;
  space_id: SpaceId32;
  title: Title23;
  unreachable?: Unreachable;
}
/**
 * 条目引用的报表的目录信息（只有名字、种类、负责人、时间，从不带数据行）。
 */
export interface PortalReportInfo {
  file_id: FileId5;
  kind: Kind100;
  live: Live3;
  name: Name105;
  owner_id: OwnerId6;
  owner_name: OwnerName2;
  shared?: Shared1;
  updated_at: UpdatedAt28;
}
/**
 * 从报表库的文件夹生成栏目：照文件夹结构建栏目、把里面已发布的报表各加一个条目（§5.9）。
 */
export interface PortalFromFolders {
  folder_ids: FolderIds;
  parent_id?: ParentId10;
}
export interface PortalHome {
  favorites: Favorites;
  mine?: Mine2;
  new: New1;
  pinned: Pinned1;
  recent: Recent1;
  report_count: ReportCount;
  space_count: SpaceCount;
}
export interface PortalHit {
  node: PortalNode;
  path: Path18;
  space_name: SpaceName6;
}
/**
 * 查看页：条目、面包屑、同栏目兄弟（已按受众过滤）。
 */
export interface PortalItemView {
  can_maintain: CanMaintain1;
  hit: PortalHit;
  siblings: Siblings;
}
export interface PortalMarkSave {
  favorite?: Favorite1;
  pinned?: Pinned2;
}
export interface PortalMove {
  expected_revision: ExpectedRevision12;
  parent_id?: ParentId11;
  position: Position5;
}
export interface PortalNodeCreate {
  accept_unreachable?: AcceptUnreachable;
  audience?: Audience2;
  check_only?: CheckOnly;
  grant_view?: GrantView;
  kind: Kind101;
  note?: Note18;
  parent_id?: ParentId12;
  position?: Position6;
  ref?: PortalReportRef | null;
  title?: Title24;
}
export interface PortalNodePatch {
  accept_unreachable?: AcceptUnreachable1;
  audience?: Audience3;
  expected_revision: ExpectedRevision13;
  grant_view?: GrantView1;
  inherit?: Inherit3;
  note?: Note19;
  title?: Title25;
}
export interface PortalSearch {
  items: Items19;
  sections: Sections;
}
/**
 * 预览按筛选从全量取数。
 *
 * 只对直接查连接的 SQL 表有用：它的预览只读来源的前 N 行，筛选只在这 N 行里找。
 * 带上筛选重新预览时，条件放进发给来源的查询里；`types` 是列的平台类型，数值列的值写成数字。
 */
export interface PreviewFilters {
  filters?: Filters2;
  types?: Types;
}
/**
 * 一列上的一个条件。
 *
 * 指标的条件聚合（"仅已完成的金额"）和数据集的命名过滤（segment）
 * 用的是同一个形状——都是"某列 满足 某条件"。**共用一个定义**，
 * 否则两边会各自演化出不一样的操作符集合，而人分不清哪个能用哪个不能。
 *
 * 值写成字符串列表：这是**配置**不是请求参数，生成 SQL 时作为字面量拼进去
 * （会转义），不走绑定参数——绑定参数在预聚合和缓存键上会带来别的麻烦。
 */
export interface ColumnCondition {
  column: Column10;
  operator?: Operator2;
  values?: Values5;
}
export interface Types {
  [k: string]: "string" | "integer" | "decimal" | "boolean" | "date" | "timestamp";
}
/**
 * 筛选器的取值清单从来源取：预览只读了来源的前 N 行时，清单只从这 N 行里列，
 * 后面的值根本勾不到。`filters` 是别的列上的筛选（清单跟着缩小），这一列自己的筛选不算。
 */
export interface PreviewValues {
  column: Column11;
  filters?: Filters3;
  limit?: Limit3;
  search?: Search;
  types?: Types1;
}
export interface Types1 {
  [k: string]: "string" | "integer" | "decimal" | "boolean" | "date" | "timestamp";
}
export interface ProviderOut {
  client_id?: ClientId10;
  display_name: DisplayName4;
  icon?: Icon5;
  id: Id106;
  inapp?: Inapp1;
}
export interface PurgeResult {
  bytes_reclaimable: BytesReclaimable;
  deleted: Deleted;
  dry_run: DryRun;
  versions: Versions4;
}
export interface PurgedVersion {
  bytes_reclaimable: BytesReclaimable1;
  bytes_total: BytesTotal;
  reason: Reason14;
  version_id: VersionId5;
}
export interface QueryLogItem {
  actor_id: ActorId11;
  dimensions: Dimensions3;
  duration_ms: DurationMs6;
  error: Error31;
  id: Id107;
  instance: Instance5;
  kind: Kind102;
  metrics: Metrics1;
  model_id: ModelId14;
  occurred_at: OccurredAt9;
  row_count: RowCount7;
  status: Status45;
}
export interface QueryLogPage {
  items: Items20;
  next_before_id?: NextBeforeId2;
}
/**
 * 查询结果。
 *
 * rows 用二维数组而不是对象数组：同样的数据量下体积明显更小，
 * 列信息由 columns 描述，前端按下标取值。
 */
export interface QueryResult {
  columns: Columns9;
  engine_version?: EngineVersion;
  execution_time_ms: ExecutionTimeMs;
  next_cursor?: NextCursor3;
  rows: Rows16;
  semantic_revision?: SemanticRevision1;
  version: Version27;
}
/**
 * 结果集的列描述。
 */
export interface Column12 {
  label?: Label35;
  localizations?: Localizations9;
  name: Name106;
  role?: Role6;
  type: Type13;
}
export interface Localizations9 {
  [k: string]: LocalizedText;
}
export interface RecycledItem {
  deleted_at: DeletedAt1;
  error?: Error32;
  expires_at: ExpiresAt6;
  id: Id108;
  kind: Kind103;
  name: Name107;
  resource_id: ResourceId3;
  space_id: SpaceId34;
}
/**
 * 点一次「刷新」的结果。
 */
export interface RefreshResult {
  created?: Created1;
  diff?: VersionDiff;
  provider_id: ProviderId3;
  tools?: Tools2;
  version: Version28;
}
/**
 * 两版之间差在哪。刷新之后给人看的。
 *
 * 没有这个东西，"刷新了一下"和"把三条流程的出数结果改了"在界面上长得一模一样。
 */
export interface VersionDiff {
  added?: Added1;
  changed?: Changed4;
  removed?: Removed1;
}
/**
 * 另存副本：取源报表的内容。副本是代码仓库里的新资源，由调用方存进当前变更。
 */
export interface ReportCopySource {
  source_file_id: SourceFileId1;
  source_space_id: SourceSpaceId1;
}
/**
 * 在本空间加一条引用，指向别的空间共享来的已发布报表。
 */
export interface ReportDerive {
  keep_both?: KeepBoth2;
  name: Name108;
  parent_id?: ParentId13;
  source_file_id: SourceFileId2;
  source_space_id: SourceSpaceId2;
}
export interface ReportFile {
  chart_type?: ChartType1;
  created_at: CreatedAt35;
  created_by: CreatedBy24;
  created_by_name?: CreatedByName9;
  deleted_at: DeletedAt2;
  dimension_count?: DimensionCount1;
  document: ReportDocument | null;
  expires_at: ExpiresAt7;
  id: Id109;
  kind: Kind104;
  latest_version: LatestVersion3;
  localizations?: Localizations10;
  metric_count?: MetricCount1;
  name: Name109;
  parent_id: ParentId14;
  path: Path19;
  published_version: PublishedVersion1;
  references?: References2;
  revision: Revision11;
  share_count?: ShareCount1;
  source_file_id?: SourceFileId3;
  space_id: SpaceId35;
  tile_count?: TileCount1;
  trash_root_id: TrashRootId1;
  updated_at: UpdatedAt29;
  updated_by: UpdatedBy17;
  updated_by_name?: UpdatedByName2;
}
export interface Localizations10 {
  [k: string]: LocalizedText;
}
export interface ReportGrant {
  allow_copy: AllowCopy;
  recipient_user_id?: RecipientUserId;
  target_owner_id: TargetOwnerId;
  target_space_id: TargetSpaceId;
  target_space_name: TargetSpaceName;
}
export interface ReportShare {
  allow_copy?: AllowCopy1;
  expected_revision: ExpectedRevision14;
  recipient_user_id?: RecipientUserId1;
  target_space_id?: TargetSpaceId1;
}
export interface ReportVersion {
  actor_id: ActorId12;
  actor_name?: ReportVersionActorName;
  created_at: CreatedAt36;
  note: Note20;
  reason: Reason15;
  version: Version29;
}
export interface ReportVersionDetail {
  actor_id: ActorId13;
  actor_name?: ReportVersionActorName1;
  created_at: CreatedAt37;
  document: ReportDocument;
  note: Note21;
  reason: Reason16;
  version: Version30;
}
export interface ReportViewIn {
  channel?: Channel1;
  parent_origin?: ParentOrigin1;
  referrer?: Referrer1;
  share_id?: ShareId1;
}
export interface ResourceAccess {
  allowed_actions: AllowedActions;
  disabled_actions?: DisabledActions;
  explanation: Explanation1;
  grant_subjects?: GrantSubjects;
  grantable_actions?: GrantableActions;
  grantable_actions_by_scope?: GrantableActionsByScope1;
  grants: Grants;
  inherit: Inherit4;
  inherited_grants?: InheritedGrants;
  kind: Kind105;
  platform_required_actions: PlatformRequiredActions1;
  resource_id: ResourceId4;
  revision: Revision12;
  space_id: SpaceId36;
  switchable_actions?: SwitchableActions;
}
export interface GrantSubject {
  name: Name110;
  subject_id: SubjectId1;
  subject_type: SubjectType1;
}
export interface GrantableActionsByScope1 {
  [k: string]: (
    | "view"
    | "use"
    | "preview"
    | "edit"
    | "delete"
    | "publish"
    | "share"
    | "copy"
    | "export"
    | "manage"
    | "run"
    | "schedule"
    | "reveal"
    | "audit"
  )[];
}
export interface InheritedResourceGrant {
  actions?: Actions3;
  apply_to?: ApplyTo2;
  effect?: Effect2;
  source_id: SourceId1;
  source_name: SourceName;
  subject_id: SubjectId2;
  subject_name: SubjectName;
  subject_type: SubjectType2;
}
export interface ResourceAccessSave {
  expected_revision?: ExpectedRevision15;
  grants?: Grants1;
  inherit?: Inherit5;
}
export interface ResourceCatalog {
  counts: Counts;
  items: Items21;
}
export interface Counts {
  [k: string]: number;
}
export interface ResourceSummary {
  id: Id110;
  inherit?: Inherit6;
  kind: Kind106;
  name: Name111;
  parent_id?: ParentId15;
  parent_kind?: ParentKind1;
  permissions: Permissions2;
  platform_required_actions: PlatformRequiredActions2;
  shared?: Shared2;
  source_space_id?: SourceSpaceId3;
  space_id: SpaceId37;
}
export interface ResourcePeopleAccess {
  items: Items22;
  kind: Kind107;
  resource_id: ResourceId5;
  revision: Revision13;
  space_id: SpaceId38;
  total: Total11;
}
export interface ResourcePersonAccess {
  allowed_actions: AllowedActions1;
  display_name: DisplayName5;
  explanation: Explanation2;
  is_owner?: IsOwner;
  user_id: UserId11;
}
/**
 * 改元素级总开关（`PUT …/access/switches`）。`disabled_actions` 是关掉的操作的完整清单。
 */
export interface ResourceSwitchesSave {
  disabled_actions?: DisabledActions1;
  expected_revision?: ExpectedRevision16;
}
export interface RoleSave {
  actions?: Actions4;
  description?: Description36;
  expected_revision?: ExpectedRevision17;
  name: Name112;
}
export interface RowPolicyCreate {
  dataset_id: DatasetId3;
  expected_revision?: ExpectedRevision18;
  name: Name113;
  space_id?: SpaceId39;
  unrestricted_members?: UnrestrictedMembers;
  user_column: UserColumn;
  user_match?: UserMatch2;
  value_column: ValueColumn;
}
/**
 * 规则表单“匹配方式”里能选的权限键（内置三种不在这里）：默认键新建规则时默认选中。
 */
export interface RowPolicyKey {
  id: Id111;
  is_default: IsDefault3;
  name: Name114;
}
export interface RowPolicyOut {
  data_version?: RowPolicyDataVersion | null;
  dataset_id: DatasetId4;
  dataset_name?: DatasetName;
  id: Id112;
  name: Name115;
  owner_dataset_id?: OwnerDatasetId1;
  revision: Revision14;
  space_id: SpaceId40;
  unrestricted_members?: UnrestrictedMembers1;
  updated_by: UpdatedBy18;
  used_by: UsedBy1;
  used_by_detail?: UsedByDetail;
  user_column: UserColumn1;
  user_match: UserMatch3;
  value_column: ValueColumn1;
}
/**
 * 权限表现在用的数据版本（`rows` 取不到是 None）。
 *
 * `source` 是这一版怎么来的：`dataset` = 数据集构建（表是数据集生成的内部表），
 * 其余取写出这一版的落地作业（`upload` 上传、`push` 接口推送、`package` 迁移包导入）；
 * 认不出来（工作流写的、老数据）是 None，界面不显示。
 */
export interface RowPolicyDataVersion {
  created_at: CreatedAt38;
  rows?: Rows17;
  source?: Source18;
  version_id: VersionId6;
}
/**
 * 一个用着这条规则的模型。`member` 是规则在这个模型里筛的维度；
 * `live` = 当前发布产物里用到（只在草稿里 = False，发布后才生效）。
 */
export interface RowPolicyUsage {
  id: Id113;
  live: Live4;
  member: Member9;
  name: Name116;
}
export interface RowPolicyReport {
  effective_rows: EffectiveRows;
  matched?: Matched1;
  not_members: NotMembers;
  not_members_total?: NotMembersTotal;
  people: People2;
  problem?: Problem1;
  rows: Rows18;
  unmatched: Unmatched1;
  unmatched_people?: UnmatchedPeople;
  unmatched_people_total?: UnmatchedPeopleTotal;
  unmatched_total: UnmatchedTotal;
  version_id: VersionId7;
}
/**
 * 对上了的一个人（或接口客户端）和他在权限表里的值（匹配报告按人看）。
 */
export interface MatchedPerson {
  client?: Client;
  code?: Code36;
  email?: Email3;
  id: Id114;
  member?: Member10;
  name: Name117;
  values: Values6;
}
export interface UnmatchedRow {
  reason: Reason17;
  row: Row;
  user: User2;
  value: Value6;
}
/**
 * 没对上的一个人（按人员列的原文合并，权限表里一人多行）：原因、出现在哪几行、他的值。
 */
export interface UnmatchedPerson {
  first_row: FirstRow;
  reason: Reason18;
  rows: Rows19;
  user: User3;
  values: Values7;
}
export interface RowPolicySave {
  dataset_id: DatasetId5;
  expected_revision?: ExpectedRevision19;
  name: Name118;
  unrestricted_members?: UnrestrictedMembers2;
  user_column: UserColumn2;
  user_match?: UserMatch4;
  value_column: ValueColumn2;
}
/**
 * 执行过程中推给前端的一条事件（NDJSON 流）。
 *
 * 整条流程跑完才一次性返回结果，画布上只能把所有节点一起标成"运行中"——
 * 真实的取数动辄几十秒，那期间人是瞎的，不知道卡在哪一步。
 */
export interface RunEvent {
  label?: Label36;
  node_id?: NodeId8;
  result?: FlowRunResult | null;
  step?: StepResult | null;
  type: Type14;
}
export interface RunRecord {
  actor_id?: ActorId14;
  actor_name?: ActorName5;
  cancel_requested?: CancelRequested2;
  claimed_at?: ClaimedAt;
  deadline_at?: DeadlineAt;
  error?: Error33;
  finished_at?: FinishedAt10;
  heartbeat_at?: HeartbeatAt1;
  id: Id115;
  inputs?: RunInputs;
  lane?: Lane1;
  next_check_at?: NextCheckAt;
  nodes?: Nodes3;
  request_ip?: RequestIp;
  request_user_agent?: RequestUserAgent;
  rows_written?: RowsWritten2;
  started_at: StartedAt8;
  status: Status47;
  trigger_type: TriggerType1;
  until_node?: UntilNode;
  version: Version31;
  version_id?: VersionId8;
  worker_id?: WorkerId1;
  workflow_id: WorkflowId2;
}
export interface NodeRunRecord {
  duration_ms?: DurationMs7;
  error?: Error34;
  kind: Kind108;
  label: Label37;
  node_id: NodeId9;
  note?: Note22;
  row_count?: RowCount8;
  sample?: Sample3;
  status: Status46;
}
export interface RunRequest {
  draft?: Draft1;
  params?: Params7;
  until?: Until1;
}
export interface Params7 {
  [k: string]: string;
}
/**
 * 插件运行环境能不能用。部署后先看这个。
 */
export interface SandboxHealth {
  ok?: Ok8;
  reason?: Reason19;
  runtime_ready?: RuntimeReady;
  runtime_version?: RuntimeVersion;
}
/**
 * 连接下的一个库（Hive / MySQL / Doris 是 database，PostgreSQL / SQL Server 是 schema）。
 */
export interface SchemaRef {
  is_default?: IsDefault4;
  name: Name119;
}
/**
 * 换权限表 / 人员列 / 权限值列之后谁多看到、谁少看到（只算，不改规则）。
 * 放请求体：名单进 URL 会超长。没写的表和列 = 规则现在的；名单没写 = 不动。
 */
export interface ScopeChangeRequest {
  dataset_id?: DatasetId6;
  unrestricted_members?: UnrestrictedMembers3;
  user_column?: UserColumn3;
  user_match?: UserMatch5;
  value_column?: ValueColumn3;
}
/**
 * 仓库里一段脚本解码后的样子（`script.yaml` 写名称、说明、预算，`main.py` 是代码）。
 */
export interface ScriptDefinition {
  code?: Code37;
  description?: Description37;
  memory_mb?: MemoryMb3;
  name: Name120;
  timeout_seconds?: TimeoutSeconds5;
}
/**
 * UI 模式的一次查询：选表、选列、加条件、排序、跳过前几行。
 *
 * 单独一个契约而不是复用 `DatabaseConfig`：那个还带着 SQL 模式的字段和
 * 连接 id，而这里只回答"编译成什么 SQL"。
 */
export interface SelectPlan {
  column_mode?: ColumnMode;
  columns?: Columns10;
  filters?: Filters4;
  known_columns?: KnownColumns;
  limit?: Limit4;
  offset?: Offset4;
  order_by?: OrderBy;
  schema_name?: SchemaName3;
  table: Table4;
}
/**
 * 按哪一列、往哪个方向排。
 */
export interface SortColumn {
  column: Column13;
  direction?: Direction1;
}
/**
 * 整个语义层的自描述。`GET /api/v1/schema` 返回它。
 */
export interface SemanticDescription {
  facts?: Facts;
}
/**
 * 一张事实表能查什么。
 *
 * `dataset_id` 这个名字保留是为了不动前端契约，但它装的是**物理表名**——
 * 指标的 `dataset_id` 也是同一个值。给人看的时候用 `name`，
 * 别让人在下拉里认 `fact_apm_valuation` 这种东西。
 */
export interface FactDescription {
  columns?: Columns11;
  dataset_id: DatasetId7;
  dimensions?: Dimensions4;
  metrics?: Metrics2;
  name?: Name123;
  source_id: SourceId2;
}
/**
 * 事实表上的一列，**不区分度量还是维度**。
 *
 * 定义指标时要选"聚合哪一列"，而聚合的对象恰恰是被排除在 `dimensions`
 * 之外的那些度量列——只给维度清单的话，编辑器里选不到 `amount`。
 */
export interface ColumnDescription {
  is_measure?: IsMeasure;
  label?: Label38;
  name: Name121;
  type: Type15;
}
/**
 * 一个可用于 GROUP BY / 过滤的维度。
 */
export interface DimensionDescription {
  dataset_id: DatasetId8;
  hierarchical?: Hierarchical;
  label?: Label39;
  name: Name122;
  type: Type16;
}
export interface SemanticModelAction {
  expected_revision: ExpectedRevision20;
}
export interface SemanticModelCheck {
  issues?: Issues8;
}
/**
 * 一条静态检查问题。path 只用名字不用下标，编辑时下标会漂，名字不会。
 */
export interface SemanticModelIssue {
  code: Code38;
  message: Message23;
  path: Path20;
  severity: Severity5;
}
/**
 * 未保存的草稿也能检查，所以不用 Draft：新模型 id 为空会整请求 422。
 *
 * bindings 的键用 str 而不是 Identifier：非法 cube 名要作为一条 issue 报出来，
 * 而不是让整次检查 422、别的问题一条都看不到。
 */
export interface SemanticModelCheckRequest {
  bindings: Bindings;
  native: Native;
  space_id?: SpaceId41;
}
export interface Bindings {
  [k: string]: CubeBinding;
}
/**
 * This interface was referenced by `Bindings1`'s JSON-Schema definition
 * via the `patternProperty` "^[A-Za-z_][A-Za-z0-9_]*$".
 */
export interface CubeBinding {
  collection_id?: CollectionId7;
  columns?: Columns12;
  dataset_id?: DatasetId9;
  definition_revision?: DefinitionRevision4;
  primary_key?: PrimaryKey1;
  registration_id?: RegistrationId;
  schema_name?: SchemaName4;
  sql?: Sql11;
  table?: Table5;
  table_id?: TableId9;
  version?: Version32;
}
export interface Native {
  [k: string]: unknown;
}
export interface SemanticModelDraft {
  bindings?: Bindings1;
  collections?: Collections;
  description?: Description38;
  folder_id?: FolderId2;
  id: Id116;
  layout?: Layout;
  lineage?: Lineage;
  localizations?: Localizations11;
  member_localizations?: MemberLocalizations;
  name: Name124;
  native?: Native1;
  row_policy?: RowPolicyChoice | null;
  space_id?: SpaceId42;
  timezone?: Timezone5;
  view_groups?: ViewGroups;
  view_localizations?: ViewLocalizations;
}
export interface Bindings1 {
  [k: string]: CubeBinding;
}
export interface Layout {
  [k: string]: CubeLayout;
}
/**
 * This interface was referenced by `Layout`'s JSON-Schema definition
 * via the `patternProperty` "^[A-Za-z_][A-Za-z0-9_]*$".
 */
export interface CubeLayout {
  height?: Height;
  role?: Role7;
  width?: Width1;
  x?: X1;
  y?: Y1;
}
export interface Lineage {
  /**
   * This interface was referenced by `Lineage`'s JSON-Schema definition
   * via the `patternProperty` "^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$".
   */
  [k: string]: string;
}
export interface Localizations11 {
  [k: string]: LocalizedText;
}
export interface MemberLocalizations {
  /**
   * This interface was referenced by `MemberLocalizations`'s JSON-Schema definition
   * via the `patternProperty` "^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$".
   */
  [k: string]: {
    [k: string]: LocalizedText;
  };
}
export interface Native1 {
  [k: string]: unknown;
}
/**
 * 部署时一个视图上的一条授权：哪个访问组、能用哪些字段（生成 access_policy 的一条）。
 */
export interface ViewGrant {
  excludes?: Excludes;
  group: Group2;
  includes?: Includes;
  masked?: Masked5;
}
export interface ViewLocalizations {
  /**
   * This interface was referenced by `ViewLocalizations`'s JSON-Schema definition
   * via the `patternProperty` "^[A-Za-z_][A-Za-z0-9_]*$".
   */
  [k: string]: {
    [k: string]: LocalizedText;
  };
}
/**
 * 取数页的数据流转图谱用：线上（已发布）那一版的模型定义，不是正在改的草稿；
 * `sources` 是每张表的数据来源名（数据集 / 表），图上认得出。
 */
export interface SemanticModelLineageSource {
  bindings: Bindings2;
  name: Name125;
  native: Native2;
  sources?: Sources3;
}
export interface Bindings2 {
  [k: string]: CubeBinding;
}
export interface Native2 {
  [k: string]: unknown;
}
export interface Sources3 {
  [k: string]: string;
}
export interface SemanticModelMetadata {
  artifact_id: ArtifactId4;
  description?: Description39;
  hidden_views?: HiddenViews1;
  id: Id117;
  localizations?: Localizations12;
  members: Members6;
  name: Name126;
  release_id: ReleaseId5;
  semantic_revision: SemanticRevision2;
  snapshot_set_id: SnapshotSetId4;
  space_id?: SpaceId43;
  space_name?: SpaceName7;
  timezone?: Timezone6;
  views: Views12;
}
export interface Localizations12 {
  [k: string]: LocalizedText;
}
export interface SemanticModelNoteCreate {
  content?: Content2;
  x: X2;
  y: Y2;
}
export interface SemanticModelNoteRecord {
  author_id: AuthorId;
  author_name: AuthorName;
  content?: Content3;
  id: Id118;
  model_id: ModelId15;
  revision: Revision15;
  updated_at: UpdatedAt30;
  x: X3;
  y: Y3;
}
export interface SemanticModelNoteUpdate {
  content?: Content4;
  expected_revision: ExpectedRevision21;
  x: X4;
  y: Y4;
}
export interface SemanticModelPublication {
  artifact_id: ArtifactId5;
  metadata: Metadata;
  model_id: ModelId16;
  model_key: ModelKey1;
  published_at: PublishedAt2;
  release_id: ReleaseId6;
  semantic_revision: SemanticRevision3;
  snapshot_set_id: SnapshotSetId5;
  snapshots: Snapshots;
  timezone: Timezone7;
}
export interface Metadata {
  [k: string]: unknown;
}
export interface Snapshots {
  [k: string]: SnapshotBinding;
}
export interface SnapshotBinding {
  dataset_id: DatasetId10;
  snapshot_id?: SnapshotId;
  version: Version33;
}
export interface SemanticModelRecord {
  current_snapshot_set_id?: CurrentSnapshotSetId;
  draft: SemanticModelDraft;
  published_artifact_id?: PublishedArtifactId;
  published_model_key?: PublishedModelKey;
  published_release_id?: PublishedReleaseId;
  published_revision?: PublishedRevision2;
  revision: Revision16;
  updated_at: UpdatedAt31;
}
export interface SemanticModelSave {
  draft: SemanticModelDraft;
  expected_revision?: ExpectedRevision22;
}
export interface SemanticModelValidation {
  artifact_id: ArtifactId6;
  metadata: Metadata1;
  model_key: ModelKey2;
  semantic_revision: SemanticRevision4;
  snapshot_set_id: SnapshotSetId6;
  snapshots: Snapshots1;
  timezone: Timezone8;
}
export interface Metadata1 {
  [k: string]: unknown;
}
export interface Snapshots1 {
  [k: string]: SnapshotBinding;
}
export interface DefaultChange1 {
  current: Current6;
  previous: Previous1;
}
export interface SemanticServerOut {
  catalog: Catalog;
  check?: ParamCheck;
  inactive?: Inactive;
  revision: Revision17;
  running_versions?: RunningVersions;
  updated_at?: UpdatedAt32;
  updated_by?: UpdatedBy19;
  values: Values8;
  version: Version34;
}
/**
 * 一个可配置参数。`default` 为 None 表示不设置时用 Cube / PostgreSQL 的内置值。
 */
export interface ParamSpec {
  choices?: Choices1;
  default?: Default2;
  description?: Description40;
  group: Group3;
  key: Key7;
  kind: Kind109;
  maximum?: Maximum1;
  minimum?: Minimum1;
  restart?: Restart;
  units?: Units;
}
export interface Description40 {
  [k: string]: string;
}
export interface Inactive {
  [k: string]: {
    [k: string]: string;
  };
}
export interface RunningVersions {
  [k: string]: number;
}
export interface Values8 {
  [k: string]: {
    [k: string]: string;
  };
}
/**
 * 一个可配置参数。`default` 为 None 表示不设置时用 Cube / PostgreSQL 的内置值。
 */
export interface ParamSpec1 {
  choices?: Choices2;
  default?: Default3;
  description?: Description41;
  group: Group4;
  key: Key8;
  kind: Kind110;
  maximum?: Maximum2;
  minimum?: Minimum2;
  restart?: Restart1;
  units?: Units1;
}
export interface Description41 {
  [k: string]: string;
}
/**
 * 按 Cube 官方源码核对某个版本的参数（参数随版本设计 §2.6）。没核对过 checked 为 false。
 */
export interface ParamCheck1 {
  added?: Added2;
  checked?: Checked5;
  checked_at?: CheckedAt2;
  defaults?: Defaults1;
  error?: Error35;
  missing?: Missing1;
  outbound_blocked?: OutboundBlocked2;
}
export interface Defaults1 {
  [k: string]: DefaultChange;
}
export interface SemanticServerRestart {
  services: Services;
}
export interface SemanticServerRestartOut {
  generations: Generations;
}
export interface Generations {
  [k: string]: number;
}
export interface SemanticServerSave {
  clear?: Clear;
  expected_revision: ExpectedRevision23;
  values?: Values9;
}
export interface Values9 {
  [k: string]: {
    [k: string]: string;
  };
}
export interface ServiceStatus {
  fallback?: Fallback2;
  generation?: Generation3;
  online: Online2;
  pending_restart?: PendingRestart;
  reported_at?: ReportedAt;
  running_generation?: RunningGeneration2;
  service: Service4;
  started_at?: StartedAt9;
}
export interface SemanticServerStatus {
  services: Services1;
}
export interface ServiceStatus1 {
  fallback?: Fallback3;
  generation?: Generation4;
  online: Online3;
  pending_restart?: PendingRestart1;
  reported_at?: ReportedAt1;
  running_generation?: RunningGeneration3;
  service: Service5;
  started_at?: StartedAt10;
}
export interface SessionPolicyOut {
  session_idle_days?: SessionIdleDays;
  session_max_days?: SessionMaxDays;
  updated_at?: UpdatedAt33;
  updated_by?: UpdatedBy20;
}
export interface SessionPolicySave {
  session_idle_days?: SessionIdleDays1;
  session_max_days?: SessionMaxDays1;
}
export interface SharedReport {
  allow_copy: AllowCopy2;
  file: LibraryItem;
  source_owner_id: SourceOwnerId;
  source_space_name: SourceSpaceName;
}
/**
 * 一张工作表解析出来的样子。
 */
export interface SheetPreview {
  columns: Columns13;
  name: Name127;
  row_count: RowCount9;
  rows?: Rows20;
}
export interface SignupCodeRequest {
  email: Email4;
  locale?: Locale1;
  turnstile_token?: TurnstileToken;
}
export interface SignupPolicyOut {
  domain_restricted?: DomainRestricted;
  domains?: Domains1;
  enabled?: Enabled39;
  legal_reconsent?: LegalReconsent;
  llm_daily_tokens?: LlmDailyTokens;
  llm_total_daily_tokens?: LlmTotalDailyTokens;
  privacy?: LegalDoc;
  terms?: LegalDoc;
  turnstile_enabled?: TurnstileEnabled;
  turnstile_secret?: TurnstileSecret;
  turnstile_secret_set?: TurnstileSecretSet;
  turnstile_site_key?: TurnstileSiteKey;
  updated_at?: UpdatedAt34;
  updated_by?: UpdatedBy21;
}
export interface SignupPolicySave {
  domain_restricted?: DomainRestricted1;
  domains?: Domains2;
  enabled?: Enabled40;
  legal_reconsent?: LegalReconsent1;
  llm_daily_tokens?: LlmDailyTokens1;
  llm_total_daily_tokens?: LlmTotalDailyTokens1;
  privacy?: LegalDoc | null;
  terms?: LegalDoc | null;
  turnstile_enabled?: TurnstileEnabled1;
  turnstile_secret?: TurnstileSecret1;
  turnstile_site_key?: TurnstileSiteKey1;
}
export interface SignupRequest {
  accept_legal?: AcceptLegal;
  code: Code39;
  display_name?: DisplayName6;
  email: Email5;
  legal_versions?: LegalVersions;
  locale?: Locale2;
  password: Password1;
  turnstile_token?: TurnstileToken1;
}
export interface LegalVersions {
  [k: string]: string;
}
/**
 * 登录页 / 注册页用，不登录也能读：只说开没开。域名名单不公开。
 */
export interface SignupStatus {
  enabled: Enabled41;
  providers?: Providers;
  turnstile_site_key?: TurnstileSiteKey2;
}
/**
 * 注册页上的「用 GitHub / Google 注册」按钮。
 */
export interface SignupProvider {
  display_name: DisplayName7;
  icon?: Icon6;
  id: Id119;
}
export interface SpaceCapabilities {
  can_create_team: CanCreateTeam;
}
export interface SpaceConnectionSummary {
  all_tables?: AllTables1;
  connection_id: ConnectionId2;
  direct_query?: DirectQuery1;
  excluded?: Excluded1;
  id: Id120;
  kind: Kind111;
  name: Name128;
  preview_all?: PreviewAll;
  shared: Shared3;
  source_space_id: SourceSpaceId4;
  tables: Tables8;
}
export interface SpaceCreate {
  code?: Code40;
  kind?: Kind112;
  name: Name129;
  request_id?: RequestId10;
}
/**
 * 空间能引用的一条凭证。**只有编号和名称**——能用和能看是两个权限。
 */
export interface SpaceCredential {
  code: Code41;
  description?: Description42;
  id: Id121;
  kind?: Kind113;
  name: Name130;
  space_id?: SpaceId44;
}
export interface SpaceDelete {
  confirmation_name: ConfirmationName;
  expected_revision: ExpectedRevision24;
}
export interface SpaceDeletionBlocker {
  count: Count6;
  kind: Kind114;
}
export interface SpaceDeletionPreview {
  archived: Archived;
  blockers: Blockers6;
  can_delete: CanDelete;
  name: Name131;
  revision: Revision18;
  space_id: SpaceId45;
}
/**
 * 目录里的一个人（还没有平台账号）。选中后提交时只带 `provider_id` + `id`。
 */
export interface SpaceDirectoryPerson {
  department?: Department1;
  email?: Email6;
  id: Id122;
  job_title?: JobTitle1;
  name?: Name132;
  provider_id: ProviderId4;
  provider_name?: ProviderName;
}
/**
 * 空间加成员时能从哪些 SSO 开通账号。
 * `kind`：entra = 能按名字搜；feishu = 只能按邮箱 / 手机号核实。
 */
export interface SpaceDirectorySource {
  id: Id123;
  kind: Kind115;
  name: Name133;
}
export interface SpaceGroup {
  description: Description43;
  directory_group?: SsoGroupRef | null;
  id: Id125;
  member_ids: MemberIds2;
  name: Name135;
  revision: Revision19;
  role_ids: RoleIds2;
  synced_member_ids?: SyncedMemberIds;
}
/**
 * 记下来的一个 SSO 目录组。
 */
export interface SsoGroupRef {
  description?: Description44;
  id: Id124;
  member_count?: MemberCount;
  members_synced_at?: MembersSyncedAt;
  name: Name134;
  provider_id: ProviderId5;
  provider_label?: ProviderLabel;
}
export interface SpaceMemberOut {
  actions: Actions5;
  code?: Code42;
  display_name: DisplayName8;
  email?: Email7;
  enabled?: Enabled42;
  group_ids?: GroupIds1;
  is_owner?: IsOwner1;
  legacy_actions?: LegacyActions;
  role_ids?: RoleIds3;
  sources?: Sources4;
  user_id: UserId12;
}
export interface SpaceMemberUpdate {
  actions?: Actions6;
  role_ids?: RoleIds4;
}
/**
 * 批量加成员：一批人用同一组角色。`people` 每一项是选人框选中的用户编号，
 * 或粘贴进来的登录账号 / 邮箱（不分大小写、精确匹配）；空的、重复的忽略。
 * `directory_groups` 是 SSO 组编号：服务端展开成组里**有平台账号**的人，一次性加进来
 * （之后 SSO 组再变不跟着变；要持续跟随，用“用户组关联 SSO 组”）。
 * `people` 和 `directory_groups` 至少给一样。
 */
export interface SpaceMembersAdd {
  actions?: Actions7;
  directory_groups?: DirectoryGroups;
  directory_people?: DirectoryPeople;
  people?: People3;
  role_ids?: RoleIds5;
}
/**
 * 选人框里选中的一个目录用户（还没有平台账号的）。**只有编号**：名字、邮箱由服务端重新从目录读。
 * `id` 是 Entra 的 oid 或飞书的 union_id。
 */
export interface DirectoryPick {
  id: Id126;
  provider_id: ProviderId6;
}
/**
 * 加了谁；已经在空间里的（跳过、没改他们的角色）；认不出的；
 * 对上不止一个人的（请改用账号或从名单里选）。
 */
export interface SpaceMembersAdded {
  added: Added3;
  ambiguous?: Ambiguous2;
  existing?: Existing;
  not_found?: NotFound;
  provisioned?: Provisioned;
  without_account?: WithoutAccount1;
}
export interface SpacePatch {
  archived?: Archived1;
  code?: Code43;
  expected_revision: ExpectedRevision25;
  name?: Name136;
}
/**
 * 只有名字的一行：给不该看到别人邮箱的选人框（试查询「以…身份查看」、指标负责人）。
 */
export interface SpacePerson {
  display_name: DisplayName9;
  user_id: UserId13;
}
/**
 * 人员卡片的「数据权限」段：只给有「管理行权限」的人。
 */
export interface SpacePersonData {
  access_groups?: AccessGroups;
  keys?: Keys;
  unrestricted_rules?: UnrestrictedRules;
}
/**
 * 人员卡片的「本空间」「数据权限」两段（`GET /spaces/{sid}/people/{user_id}`）。
 * 要空间成员名册读权限。`email`、`sso_groups`、数据权限段里的键值只给本空间的成员
 * （`member=True`）：非成员（比如选人框里点出来的外人）只给名字，名册读者在成员页本来
 * 也只看得到成员的这些。
 */
export interface SpacePersonProfile {
  data?: SpacePersonData | null;
  email?: Email8;
  groups?: Groups5;
  member: Member11;
  owner?: Owner;
  roles?: Roles2;
  sso_groups?: SsoGroups;
}
/**
 * 空间说明：仓库根目录 `README.md`，读当前查看环境已部署的提交；没部署过 `commit` 是 null。
 * `content` 里的 `report:<种类>/<编码>` 链接已换成 `/reports?file=<编号>`，找不到的只留文字。
 * `truncated`：超过上限，只给了前一段。
 */
export interface SpaceReadme {
  commit: Commit5;
  content: Content5;
  truncated?: Truncated8;
}
export interface SpaceRole {
  actions: Actions8;
  description: Description45;
  id: Id127;
  name: Name137;
  revision: Revision20;
  system?: System;
}
export interface SpaceSummary {
  archived: Archived2;
  code: Code44;
  demo?: Demo;
  id: Id128;
  kind: Kind116;
  localizations?: Localizations13;
  member_count?: MemberCount1;
  name: Name138;
  owner_id: OwnerId7;
  owner_name?: OwnerName3;
  permissions: Permissions3;
  resource_count?: ResourceCount;
  revision: Revision21;
  tenant_id: TenantId5;
  via_admin?: ViaAdmin;
}
export interface Localizations13 {
  [k: string]: LocalizedText;
}
export interface SpaceTransfer {
  expected_revision: ExpectedRevision26;
  new_owner_id: NewOwnerId;
  reason: Reason20;
}
/**
 * 一条查询的总行数（结果被行数上限截断时，前端在后台另外要一次）。
 */
export interface SqlCount {
  total: Total12;
}
/**
 * 一条执行历史。点击可回填编辑器。
 */
export interface SqlHistoryEntry {
  connection_id?: ConnectionId3;
  duration_ms: DurationMs8;
  error: Error36;
  executed_at: ExecutedAt;
  id: Id129;
  row_count: RowCount10;
  source_kind?: SourceKind1;
  sql: Sql12;
  status: Status48;
  version_spec: VersionSpec;
}
/**
 * 一次 SQL 执行请求。
 */
export interface SqlRequest {
  connection_id?: ConnectionId4;
  limit?: Limit5;
  schema_name?: SchemaName5;
  sources?: Sources5;
  sql: Sql13;
  version?: Version35;
}
/**
 * 执行结果。形状与 QueryResult 一致，前端的结果表可以直接复用。
 */
export interface SqlResult {
  columns: Columns14;
  duration_ms: DurationMs9;
  live_sources?: LiveSources;
  row_count: RowCount11;
  rows: Rows21;
  truncated: Truncated9;
  versions: Versions5;
}
export interface LiveSources {
  [k: string]: number;
}
export interface Versions5 {
  [k: string]: string;
}
export interface SqlSchema {
  datasets?: Datasets;
}
/**
 * 一张用户可以 SELECT 的表。前端拿它做补全和字段树。
 */
export interface SqlDataset {
  columns?: Columns15;
  conflict_with?: ConflictWith;
  database?: Database;
  label?: Label41;
  name: Name140;
  source_id: SourceId3;
}
export interface SqlColumn {
  description?: Description46;
  label?: Label40;
  name: Name139;
  type: Type17;
}
/**
 * 只校验不执行的结果（PREPARE）。
 */
export interface SqlValidation {
  error?: Error37;
  ok: Ok9;
}
export interface SsoBatchBind {
  include_admins?: IncludeAdmins;
  pending_ids?: PendingIds;
}
export interface SsoBatchResult {
  bound: Bound1;
  skipped: Skipped4;
}
/**
 * 按企业邮箱批量绑定的一行：只列唯一、精确对上的。
 */
export interface SsoBatchRow {
  account: SsoPendingCandidate;
  admin?: Admin;
  display_name?: DisplayName11;
  match_value: MatchValue;
  pending_id: PendingId;
  provider_id: ProviderId7;
}
/**
 * 一个候选账号（给管理员挑）。
 */
export interface SsoPendingCandidate {
  code: Code45;
  display_name?: DisplayName10;
  email?: Email9;
  id: Id130;
  role?: Role8;
}
export interface SsoPendingBind {
  user_id: UserId14;
}
export interface SsoPendingOut {
  attempts?: Attempts1;
  candidates?: Candidates;
  created_at: CreatedAt39;
  display_name?: DisplayName12;
  email?: Email10;
  id: Id131;
  match_value?: MatchValue1;
  message?: Message24;
  provider_id: ProviderId8;
  provider_name?: ProviderName1;
  reason: Reason21;
  status?: Status49;
  subject: Subject;
  tenant_id: TenantId6;
  updated_at: UpdatedAt35;
}
/**
 * 一种存储后端在**这套部署**上能不能用。
 */
export interface StorageBackend {
  enabled: Enabled43;
  kind: Kind117;
  label: Label42;
  note?: Note23;
}
/**
 * 一个数据集在存储里占了什么。
 */
export interface StorageDataset {
  bytes_total?: BytesTotal1;
  current_version?: CurrentVersion1;
  id: Id132;
  name: Name141;
  rows?: Rows22;
  table: Table6;
  version_count?: VersionCount;
}
export interface StorageOverview {
  backend: Backend;
  backend_label: BackendLabel;
  backends?: Backends;
  bytes_total?: BytesTotal2;
  data_root: DataRoot;
  dataset_count?: DatasetCount;
  datasets?: Datasets1;
  engine: Engine;
  version_count?: VersionCount1;
  writable: Writable;
}
export interface StorageQuotaOut {
  personal_table_rows_max?: PersonalTableRowsMax;
  personal_tables_max?: PersonalTablesMax;
}
export interface StorageQuotaSave {
  personal_table_rows_max?: PersonalTableRowsMax1;
  personal_tables_max?: PersonalTablesMax1;
}
export interface SuggestColumnsRequest {
  dataset_id: DatasetId11;
}
export interface SyncRunSummary {
  error: Error38;
  finished_at: FinishedAt11;
  id: Id133;
  rows_fetched: RowsFetched;
  rows_written: RowsWritten3;
  source_id: SourceId4;
  started_at: StartedAt11;
  status: Status50;
  trigger_type: TriggerType2;
  version_id: VersionId9;
}
/**
 * 登录页就要用，所以这个读接口**不需要登录**——只含展示信息，不含操作人。
 */
export interface SystemBrandingOut {
  custom_version?: CustomVersion;
  logo?: Logo;
  updated_at?: UpdatedAt36;
}
export interface SystemBrandingSave {
  logo?: Logo1;
}
export interface SystemTimezoneOut {
  timezone?: Timezone9;
  updated_at?: UpdatedAt37;
  updated_by?: UpdatedBy22;
}
export interface SystemTimezoneRules {
  timezone?: Timezone10;
}
export interface SystemTimezoneSave {
  timezone?: Timezone11;
}
export interface SystemVersionOut {
  built_at?: BuiltAt;
  revision?: Revision22;
  version?: Version36;
}
export interface TableDetail {
  columns?: Columns16;
  sample?: Sample4;
  sample_error?: SampleError;
  table: TableRef;
  total_rows?: TotalRows1;
  truncated?: Truncated10;
}
export interface ColumnRef {
  comment?: Comment5;
  name: Name142;
  nullable?: Nullable1;
  type: Type18;
}
export interface TableRef {
  comment?: Comment6;
  kind?: Kind118;
  name: Name143;
  row_estimate?: RowEstimate;
  schema_name?: SchemaName6;
  size_bytes?: SizeBytes2;
}
/**
 * 按 UI 上配的筛选/排序取一段数据。
 *
 * **这里不接受用户直接写 SQL。** 条件和排序在界面上配，由服务端翻译成本方言的
 * SQL 再执行——能写 SQL 的地方是 SQL 控制台，它有自己的沙箱和授权
 * （见 15 号文）。预览这个入口只做"看看这张表长什么样"。
 */
export interface TablePreview {
  columns?: Columns17;
  rows?: Rows23;
  sql?: Sql14;
  truncated?: Truncated11;
}
/**
 * `GET /table-data/{表}/profile`：工作台「我的数据表」详情页的表特征。
 */
export interface TableProfile {
  columns: Columns18;
  description?: Description48;
  key_candidates?: KeyCandidates;
  knowledge?: Knowledge1;
  name: Name145;
  rows: Rows24;
  table: Table7;
  version: Version37;
}
/**
 * 一列的画像 + 表主人写的说明（和给 AI 的 `table_describe` 同一份）。数字一律十进制字符串。
 */
export interface TableProfileColumn {
  description?: Description47;
  distinct: Distinct2;
  examples?: Examples;
  label: Label43;
  max?: Max;
  min?: Min;
  name: Name144;
  nulls: Nulls1;
  physical_type?: PhysicalType;
  type: Type19;
  unique: Unique;
  values?: Values10;
}
export interface Values10 {
  [k: string]: string;
}
export interface TableRowsRequest {
  cursor?: Cursor2;
  dataset_id: DatasetId12;
  limit?: Limit6;
  report_id?: ReportId4;
  version?: Version38;
}
export interface TaskPlanNode {
  added?: Added4;
  after?: After;
  key: Key9;
  kind: Kind119;
  reason?: Reason22;
  tables?: Tables9;
  target_id: TargetId;
}
export interface Added4 {
  [k: string]: string;
}
/**
 * 给对象和选项，回执行图预览（`POST /spaces/{sid}/tasks/preview`，第 2 期 Task B 实现）。
 */
export interface TaskPlanPreview {
  cycle?: Cycle;
  nodes: Nodes4;
  notes?: Notes1;
  unchecked_upstreams?: UncheckedUpstreams;
  watch?: Watch;
}
/**
 * 预览一个数据集计划的执行图（配置对话框里，保存之前看）。
 */
export interface TaskPlanRequest {
  after?: After1;
  collection_id: CollectionId8;
  tables?: Tables10;
  with_upstream?: WithUpstream;
}
/**
 * 一次执行。`id` 就是执行编号：调度器、构建作业里和它有关的日志行都带 `task_run_id`。
 *
 * `kind = "workflow"`：工作流自己的一次运行（`workflow_run`，第 5 期在任务中心一起列），`id`
 * 是运行编号、
 * `target_id` 是工作流编号，只读——详情、停止都在工作流运行记录页（`/workflows/runs?run=<编号>`）。
 * 触发方式按工作流的记（定时 = schedule，手动 / 接口 = manual），状态 success → succeeded、
 * 挂起等它自己的上游（waiting）→ running。
 */
export interface TaskRun {
  actor_id: ActorId15;
  cancel_requested: CancelRequested3;
  created_at: CreatedAt40;
  finished_at: FinishedAt12;
  id: Id134;
  kind: Kind120;
  reason: Reason23;
  retry_interval_seconds: RetryIntervalSeconds;
  retry_max: RetryMax;
  retry_of: RetryOf2;
  schedule_id: ScheduleId2;
  scheduled_for: ScheduledFor;
  space_id: SpaceId46;
  started_at: StartedAt12;
  status: Status51;
  target_id: TargetId1;
  timeout_seconds: TimeoutSeconds6;
  trigger: Trigger2;
}
export interface TaskRunDetail {
  actor_id: ActorId16;
  cancel_requested: CancelRequested4;
  created_at: CreatedAt41;
  events: Events;
  finished_at: FinishedAt13;
  id: Id136;
  kind: Kind121;
  nodes: Nodes5;
  plan: Plan1;
  reason: Reason24;
  retry_interval_seconds: RetryIntervalSeconds1;
  retry_max: RetryMax1;
  retry_of: RetryOf3;
  schedule_id: ScheduleId3;
  scheduled_for: ScheduledFor1;
  space_id: SpaceId47;
  started_at: StartedAt14;
  status: Status53;
  target_id: TargetId3;
  timeout_seconds: TimeoutSeconds7;
  trigger: Trigger3;
}
export interface TaskRunEvent {
  created_at: CreatedAt42;
  detail: Detail8;
  id: Id135;
  level: Level6;
  message: Message25;
  node_key: NodeKey;
}
export interface Detail8 {
  [k: string]: unknown;
}
export interface TaskRunNode {
  after: After2;
  attempt: Attempt1;
  detail: Detail9;
  error: Error39;
  finished_at: FinishedAt14;
  job_id: JobId6;
  key: Key10;
  kind: Kind122;
  next_attempt_at: NextAttemptAt1;
  started_at: StartedAt13;
  status: Status52;
  target_id: TargetId2;
}
export interface Detail9 {
  [k: string]: unknown;
}
export interface Plan1 {
  [k: string]: unknown;
}
export interface TaskRunPage {
  items: Items23;
  next_cursor?: NextCursor4;
}
export interface TaskSchedule {
  after: After3;
  channel_ids: ChannelIds;
  consecutive_skips: ConsecutiveSkips;
  created_at: CreatedAt43;
  created_by: CreatedBy25;
  cron: Cron2;
  data_as_of?: DataAsOf;
  enabled: Enabled44;
  id: Id137;
  kind: Kind123;
  last_finished_at?: LastFinishedAt;
  last_run_id?: LastRunId;
  last_status?: LastStatus1;
  min_interval_seconds?: MinIntervalSeconds;
  next_fire_at: NextFireAt1;
  retry_interval_seconds: RetryIntervalSeconds2;
  retry_max: RetryMax2;
  space_id: SpaceId48;
  stale_after_hours: StaleAfterHours;
  tables: Tables11;
  target_id: TargetId4;
  timeout_seconds: TimeoutSeconds8;
  timezone: Timezone12;
  trigger_mode?: TriggerMode;
  updated_at: UpdatedAt38;
  updated_by: UpdatedBy23;
  with_upstream: WithUpstream1;
}
/**
 * 设一个计划。`cron` 五段，按 `timezone` 解释；`tables` 空 = 全部要生成数据的表。
 *
 * `trigger_mode = "upstream"`（「上游更新后」，只有数据集能选）：不按时间，它（选的表）
 * 读的共享表出了
 * 新版本就触发，两次至少隔 `min_interval_seconds`；这时 `cron` 不用填、存成空的。
 */
export interface TaskScheduleSave {
  after?: After4;
  channel_ids?: ChannelIds1;
  cron?: Cron3;
  enabled?: Enabled45;
  min_interval_seconds?: MinIntervalSeconds1;
  retry_interval_seconds?: RetryIntervalSeconds3;
  retry_max?: RetryMax3;
  stale_after_hours?: StaleAfterHours1;
  tables?: Tables12;
  timeout_seconds?: TimeoutSeconds9;
  timezone?: Timezone13;
  trigger_mode?: TriggerMode1;
  with_upstream?: WithUpstream2;
}
export interface TokenPair {
  access_token: AccessToken;
  expires_in: ExpiresIn;
  refresh_token?: RefreshToken;
  token_type?: TokenType;
}
/**
 * 一次调用的结果。
 *
 * `rows` 和 `data` 并存是有意的：工作流要的是行，而很多 tool 返回的是一个
 * 对象。两个都给出来，节点按 `items_path` 取行，表达式编辑器按 `data` 建树。
 */
export interface ToolResult {
  data?: Data2;
  duration_ms?: DurationMs10;
  error?: Error40;
  logs?: Logs;
  ok?: Ok10;
  rows?: Rows25;
}
export interface Data2 {
  [k: string]: unknown;
}
/**
 * 在平台页上试跑一次。
 */
export interface ToolTrial {
  parameters?: Parameters;
  tool_name: ToolName1;
  version?: Version39;
}
export interface Parameters {
  [k: string]: unknown;
}
/**
 * 处理上一步的数据。两种模式。
 *
 * `sql`：自由 SQL。上一步的行以表名 `input` 提供，各上游还按**节点名**
 * 各有一张表——`FROM "取合同" a JOIN "取主体" b ON …` 就是这么来的。
 * SQL 里可以用 `{{}}` 引用上游，最常见的是 `WHERE year = '{{开始.year}}'`。
 *
 * `steps`：可视化流水线，一步一步配，编译成同一条 SQL 交给同一个沙箱跑。
 * **界面上永远能看到编译出来的 SQL，也能一键切过去接着改**——UI 表达不了的
 * 东西（子查询、多层窗口）从那儿接手，不用从头写。
 *
 * 默认 `sql`：存量的图都是那么配的，换默认值等于把它们全改了语义。
 */
export interface TransformConfig {
  mode?: Mode10;
  sql?: Sql15;
  steps?: Steps2;
}
/**
 * 流水线里的一步。
 *
 * **用一个带 `kind` 的扁平模型，不用判别联合。** 联合类型在前端要按 kind
 * 切换不同的表单模型，改一步的类型就得整条重建；扁平之后换类型只是换 kind，
 * 填过的字段还留着——这在"先过滤再改成排序"这种试错里差别很大。
 *
 * 代价是每种步骤只用到自己那几个字段，其余留空。编译时按 kind 只读该读的。
 */
export interface TransformStep {
  casts?: Casts;
  column?: Column15;
  column_mode?: ColumnMode1;
  columns?: Columns19;
  enabled?: Enabled46;
  expression?: Expression1;
  filters?: Filters5;
  how?: How;
  input?: Input1;
  kind: Kind124;
  limit?: Limit7;
  measures?: Measures3;
  offset?: Offset5;
  on?: On;
  order_by?: OrderBy1;
  rules?: Rules2;
  set_op?: SetOp;
}
/**
 * 把一列转成另一种类型。
 */
export interface ColumnCast {
  column: Column14;
  type: Type20;
}
/**
 * 一个聚合产出列。
 */
export interface Aggregation {
  alias?: Alias6;
  column?: Column16;
  func?: Func;
}
export interface JoinKey {
  left: Left;
  right: Right;
}
export interface RenameRule {
  source: Source19;
  target: Target1;
}
/**
 * 模型里还没登记成指标的度量（待登记页签）。名字 / 说明 / 单位从模型成员带过来。
 */
export interface UnregisteredMeasure {
  description?: Description49;
  field: Field4;
  kind: Kind125;
  member: Member12;
  member_lineage: MemberLineage3;
  model_id: ModelId17;
  model_name: ModelName8;
  title: Title26;
  unit?: Unit7;
  view: View17;
}
/**
 * 确认之后落地。
 *
 * 列定义整份带回来，不在服务端存一份预览状态——预览是无副作用的，
 * 人可能改了列名、改了类型、去掉了几列，以带回来的这份为准。
 */
export interface UploadCommit {
  columns: Columns20;
  dataset_id: DatasetId13;
  existing?: Existing1;
  mode?: Mode11;
  name: Name146;
  primary_key: PrimaryKey2;
  sheet: Sheet1;
  space_id?: SpaceId49;
  table?: Table8;
}
/**
 * 这批行落下去之后会变成什么样。
 *
 * **计数是全量精确值，`*_rows` 只是给界面渲染用的有界样本。** 比对在 DuckDB
 * 里做，多大的表都不受影响——展示端的行数上限不是校验的上限。
 */
export interface UploadDiff {
  added?: Added5;
  added_rows?: AddedRows;
  changed?: Changed5;
  changed_rows?: ChangedRows;
  conflicting_keys?: ConflictingKeys;
  duplicate_keys?: DuplicateKeys;
  removed?: Removed2;
  removed_rows?: RemovedRows;
  truncated?: Truncated12;
}
/**
 * 同一个主键，落地前后不一样的那些列。
 */
export interface ChangedRow {
  after?: After5;
  before?: Before;
  changed_keys?: ChangedKeys;
}
export interface After5 {
  [k: string]: unknown;
}
export interface Before {
  [k: string]: unknown;
}
/**
 * 把一张表当前那一版的数据复制进另一张表（我的数据表「复制到团队空间」的导入那一步）。
 *
 * 目标表由浏览器先照源表的结构建好（同转成数据表：检查 / 应用 / 审批），这里只搬数据。
 */
export interface UploadFromTable {
  mode?: Mode12;
  source: Source20;
  target: Target2;
}
export interface UploadJob {
  dataset_id: DatasetId14;
  error?: Error41;
  job_id: JobId7;
  rows_written?: RowsWritten4;
  status: Status54;
  version_id?: VersionId10;
}
export interface UploadPreview {
  file_name: FileName;
  sheets?: Sheets;
  size: Size2;
}
/**
 * **先建账号、再等人登录**，而不是反过来。
 *
 * 原来账号只在 OIDC 首次登录时才出现，后果是管理员在同事第一次登录之前
 * 什么都做不了：加不进空间、提不了权、连名字都打不出来。先建一行之后，
 * 这个人第一次用 SSO 登录时按邮箱归并到这一行，权限已经在那儿等着他了。
 */
export interface UserCreate {
  code: Code46;
  display_name?: DisplayName13;
  email?: Email11;
  password?: Password2;
  remark?: Remark;
  role?: Role9;
}
/**
 * 一条第三方身份绑定。**一个人可以绑多个**：换了 IdP、同时接了两家公司的
 * 目录，都不该变成两个账号。
 */
export interface UserIdentityOut {
  email?: Email12;
  icon?: Icon7;
  id: Id138;
  issuer: Issuer4;
  linked_at?: LinkedAt;
  provider_id: ProviderId9;
  provider_label?: ProviderLabel1;
  subject: Subject1;
}
/**
 * 一个账号在一个键下现在的样子。`value` 只在 `state == "ok"` 时有，是原文；
 * 其余状态（没有 / 冲突 / 重复）这个键对这个账号不起作用，`sources` 说明为什么。
 */
export interface UserKeyOut {
  key_id: KeyId;
  name: Name147;
  sources: Sources6;
  state: State10;
  value: Value8;
}
/**
 * 账号在某个键下的一个值从哪来：`source` 是登录方式（提供商）编号，或 `manual`（手填）。
 */
export interface UserKeySource {
  source: Source21;
  value: Value7;
}
/**
 * 手填 / 清除某个账号的某个键值。`null`（或只有空白）= 清除手填值。
 */
export interface UserKeySet {
  value?: Value9;
}
/**
 * 界面上显示「谁」的地方一次认一批编号（`POST /users/lookup`）。
 */
export interface UserLookupRequest {
  ids: Ids;
}
/**
 * 改哪一项就传哪一项。`None` = 不动，不是"清空"。
 */
export interface UserPatch {
  code?: Code47;
  display_name?: DisplayName14;
  email?: Email13;
  enabled?: Enabled47;
  remark?: Remark1;
  role?: Role10;
}
/**
 * 本人展示偏好，保存时仅更新明确传入的字段。
 *
 * locale=None 清除账号语言选择，客户端使用本地选择或中文默认值。
 * 页面默认在系统子标签页打开；浏览器标签页模式也是账号偏好，不跟随空间。
 */
export interface UserPreferences {
  locale?: Locale3;
  page_open_mode?: PageOpenMode;
}
/**
 * 租户级开关：允许空间管理员从 SSO 目录开通访问者账号（默认开）。
 */
export interface UserProvisionPolicyOut {
  space_provision?: SpaceProvision;
}
export interface UserProvisionPolicySave {
  space_provision: SpaceProvision1;
}
/**
 * 一个编号对应的人（或系统 / 外部调用方），给日志、作业、审批、版本记录里的「谁」显示用。
 *
 * 界面上显示名字，点开再看编号和其他信息。最小披露照旧：**不是本租户管理员只给名字**，登录码、邮箱、
 * 登录方式、启用状态为空 / None。别的租户的编号、删掉的账号都是 `unknown`。
 */
export interface UserRef {
  code?: Code48;
  display_name?: DisplayName15;
  email?: Email14;
  enabled?: Enabled48;
  id: Id139;
  kind: Kind126;
  sources?: Sources7;
}
/**
 * 列表页要的东西。**永远不含口令哈希和令牌哈希**。
 */
export interface UserSummary {
  can_change_password?: CanChangePassword;
  code: Code49;
  created_at?: CreatedAt44;
  directory_groups?: DirectoryGroups1;
  display_name?: DisplayName16;
  email?: Email15;
  email_verified?: EmailVerified;
  enabled: Enabled49;
  has_password?: HasPassword;
  id: Id140;
  identities?: Identities;
  last_login_at?: LastLoginAt;
  manager_id?: ManagerId;
  manager_manual?: ManagerManual;
  manager_name?: ManagerName;
  manager_pending?: ManagerPending;
  remark?: Remark2;
  role: Role11;
  self_signup?: SelfSignup;
  source_label?: SourceLabel1;
  source_provider_id?: SourceProviderId;
  tenant_id: TenantId7;
  token_count?: TokenCount;
}
/**
 * 建一把新令牌。
 *
 * **名字是必填的。** 一个人有好几把的时候，"这把是哪儿在用"只能靠名字回答，
 * 而撤销一把没有名字的令牌等于抽签。
 */
export interface UserTokenCreate {
  expires_in_days?: ExpiresInDays;
  name: Name148;
  scopes?: Scopes9;
}
/**
 * 新建令牌的返回值。`token` 只有这一次能拿到。
 */
export interface UserTokenIssued {
  record: UserTokenOut;
  token: Token3;
}
/**
 * 一把 API 令牌的元数据。**永远不含明文**——明文只在创建那一刻给一次。
 */
export interface UserTokenOut {
  created_at?: CreatedAt45;
  enabled?: Enabled50;
  expires_at?: ExpiresAt8;
  id: Id141;
  last_used_at?: LastUsedAt7;
  name: Name149;
  prefix?: Prefix2;
  scopes?: Scopes10;
}
export interface VariableGroupOut {
  description: Description50;
  editable: Editable;
  id: Id142;
  name: Name150;
  owner_id: OwnerId8;
  scope: Scope3;
  space_id?: SpaceId50;
  updated_at: UpdatedAt39;
}
export interface VariableGroupSave {
  description?: Description51;
  name: Name151;
  scope?: Scope4;
  space_id?: SpaceId51;
}
export interface VariableOut {
  choices: Choices3;
  description: Description52;
  group_id: GroupId1;
  group_name: GroupName;
  id: Id143;
  label_en: LabelEn;
  label_zh: LabelZh;
  max_length: MaxLength;
  name: Name152;
  scope: Scope5;
  space_id?: SpaceId52;
  type: Type21;
  updated_at: UpdatedAt40;
  value: Value10;
}
export interface VariableSave {
  choices?: Choices4;
  description?: Description53;
  label_en?: LabelEn1;
  label_zh?: LabelZh1;
  max_length?: MaxLength1;
  name: Name153;
  type?: Type22;
  value?: Value11;
}
/**
 * 一个已确定的版本引用。
 */
export interface VersionRef {
  created_at: CreatedAt46;
  is_current?: IsCurrent1;
  path: Path21;
  source_id: SourceId5;
  status?: VersionStatus;
  version_id: VersionId11;
}
/**
 * 一个版本快照的概要。「平台 → 数据存储」按它渲染。
 */
export interface VersionSummary {
  bytes_reclaimable?: BytesReclaimable2;
  bytes_total?: BytesTotal3;
  created_at: CreatedAt47;
  is_current: IsCurrent2;
  row_counts?: RowCounts;
  status: Status55;
  version_id: VersionId12;
}
export interface RowCounts {
  [k: string]: number;
}
/**
 * 直连表的列（已换成平台类型）。
 */
export interface WarehouseColumns {
  columns: Columns21;
  skipped?: Skipped5;
}
/**
 * 跑一遍数仓 SQL 的结果：能建模的列，加上前若干行（有权限看原始行时）。
 */
export interface WarehouseSqlRun {
  columns: Columns22;
  hidden?: Hidden2;
  result?: SqlResult | null;
  skipped?: Skipped6;
}
export interface WhoAmI {
  actor_id: ActorId17;
  actor_type: ActorType2;
  audience?: Audience4;
  client_id?: ClientId11;
  display_name: DisplayName17;
  legal_reconsent?: LegalReconsent2;
  role: Role12;
  scopes?: Scopes11;
  tenant_id: TenantId8;
}
/**
 * 仓库里一条工作流解码后的样子（代码管理阶段 3c）。
 *
 * 文件是 `workflow.yaml`（这里的字段，节点和连线在 `spec`）+ 节点代码旁文件（SQL、模板）+
 * `layout.json`（节点坐标）。归属空间由仓库决定；"暂停"是运维动作，不在定义里
 * （`PUT /flows/{id}/enabled`），部署不覆盖。
 */
export interface WorkflowDefinition {
  description?: Description54;
  error_handlers?: ErrorHandlers;
  lane?: Lane2;
  name: Name155;
  schedule?: Schedule;
  spec?: FlowSpec;
  timeout_seconds?: TimeoutSeconds10;
}
/**
 * 整条工作流的全局异常处理：跑失败了往哪儿推一条（16-取数工作流.md §10.7）。
 *
 * **和通知节点是两件事。** 通知节点挂在图上，一个节点失败整条流程就停在那里、
 * 下游标记 skipped——所以它恰恰在"出异常"的时候不会被执行（§9）。
 * 这里的处理器由**调度层**在一次运行被标记成 failed 时触发，不在图上，
 * 也就不受"跑到哪一步"的影响。
 *
 * 地址里的密钥写 `{{secret.名字}}`，凭证里选「消息通知」那一类。
 */
export interface ErrorHandler {
  channel?: Channel2;
  name?: Name154;
  notify_publisher?: NotifyPublisher;
  recipients?: Recipients2;
  url?: Url8;
}
/**
 * 暂停 / 恢复一条已上线工作流的调度。运维动作，不改定义、不进仓库。
 */
export interface WorkflowEnabled {
  enabled: Enabled51;
}
/**
 * 列表页要的东西：身份 + 最近一次跑得怎么样。
 */
export interface WorkflowSummary {
  code_managed?: CodeManaged2;
  description?: Description55;
  enabled?: Enabled52;
  error_handlers?: ErrorHandlers1;
  folder_id?: FolderId3;
  id: Id144;
  lane?: Lane3;
  last_run_at?: LastRunAt;
  last_run_status?: LastRunStatus;
  name: Name156;
  node_count?: NodeCount;
  published_version?: PublishedVersion2;
  schedule?: Schedule1;
  space_id?: SpaceId53;
  timeout_seconds?: TimeoutSeconds11;
  updated_at: UpdatedAt41;
}
export interface WorkflowVersionSummary {
  actor_id?: ActorId18;
  created_at: CreatedAt48;
  node_count?: NodeCount1;
  nodes?: Nodes6;
  note?: Note24;
  version: Version40;
}
export interface WorkflowVersionNodeSummary {
  kind: Kind127;
  label: Label44;
}
