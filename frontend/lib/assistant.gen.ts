/* 由助手服务契约自动生成，请勿手改。重新生成：make sync-types */

export type Action = "view" | "export" | "memory_view";
export type AdminId = string;
export type At = string;
export type Id = string;
export type OwnerId = string;
export type SessionId = string | null;
export type Comment = string;
export type CreatedAt = string;
export type LlmModel = string | null;
export type MessageId = string;
export type PromptVersion = string | null;
export type Question = string;
export type Rating = "up" | "down";
export type Reason = ("wrong_number" | "wrong_definition" | "misunderstood" | "slow" | "other") | null;
export type SessionId1 = string;
export type UserId = string;
export type Hidden = boolean;
export type CreatedAt1 = string;
export type Comment1 = string;
export type Rating1 = "up" | "down";
export type Reason1 = ("wrong_number" | "wrong_definition" | "misunderstood" | "slow" | "other") | null;
export type UpdatedAt = string;
export type Id1 = string;
export type LlmModel1 = string | null;
export type LlmModelId = string | null;
export type Memories = MemoryUse[] | null;
export type How = "bound" | "loaded";
export type Id2 = string;
export type Title = string;
export type Version = number;
export type Mode = string | null;
export type ParentId = string | null;
export type Parts = {
  [k: string]: unknown;
}[];
export type Role = "user" | "assistant";
export type Siblings = string[];
export type Status = "complete" | "interrupted" | "error";
export type Thinking = string | null;
export type Usage = {
  [k: string]: unknown;
} | null;
export type Messages = MessageOut[];
export type OwnerId1 = string;
export type Archived = boolean;
export type CompactedThrough = string | null;
export type CreatedAt2 = string;
export type Generating = boolean;
export type Id3 = string;
export type LastMessageAt = string;
export type Origin = ("office_mcp" | "mcp") | null;
export type SpaceId = string | null;
export type Title1 = string;
export type TitleSource = "auto" | "user";
export type UpdatedAt1 = string;
export type Summary = string | null;
export type Cost = string | null;
export type Currency = string | null;
export type InputTokens = number;
export type OutputTokens = number;
export type Archived1 = boolean;
export type CreatedAt3 = string;
/**
 * 助手回复里出错的工具步数（含被拦下的重复调用）
 */
export type FailedSteps = number;
/**
 * 用户删除过（合规保留下只是对本人隐藏）
 */
export type Hidden1 = boolean;
export type Id4 = string;
export type LastMessageAt1 = string;
export type MessageCount = number;
export type OwnerId2 = string;
export type Title2 = string;
export type CreatedAt4 = string;
export type Id5 = string;
export type Kind = "report" | "html" | "svg" | "mermaid" | "office";
export type LatestVersion = number;
export type Code = string;
export type Kind1 = "dataapp";
export type Name = string;
export type SpaceId1 = string;
export type Code1 = string;
export type Kind2 = "dataapp";
export type Name1 = string;
export type SavedAt = string | null;
export type SpaceId2 = string;
export type State = "live" | "draft" | "request";
export type Version1 = number;
export type SecretWarning = string | null;
export type SpaceId3 = string | null;
export type Title3 = string;
export type UpdatedAt2 = string;
export type ActorId = string | null;
export type ActorName = string | null;
export type Content = string;
export type CreatedAt5 = string;
export type Marked = boolean;
export type MessageId1 = string | null;
export type Name2 = string | null;
export type Note = string;
export type Id6 = string;
export type Kind3 = "user" | "assistant";
export type Name3 = string;
export type Present = OfficePresentUser[];
export type Remark = string;
export type Request = string | null;
export type Source = string;
export type Version2 = number;
export type Versions = ArtifactVersionOut[];
export type Hardcoded = string[];
export type SpaceId4 = string | null;
export type Code2 = string;
export type Name4 = string;
export type SpaceId5 = string;
export type State1 = "live" | "draft" | "request";
export type Version3 = number;
export type CreatedAt6 = string;
export type Id7 = string;
export type Kind4 = "report" | "html" | "svg" | "mermaid" | "office";
export type LatestVersion1 = number;
export type SpaceId6 = string | null;
export type Title4 = string;
export type UpdatedAt3 = string;
export type HasText = boolean;
export type Id8 = string;
export type Kind5 = "image" | "document" | "binary";
export type MediaType = string;
export type Name5 = string;
export type Size = number;
export type Source1 = "upload" | "generated";
export type Thumbnail = string | null;
export type Enabled = boolean;
export type Key = string;
export type Kind6 = "tool";
export type Risk = "read" | "write" | "egress";
export type Enabled1 = boolean;
export type Donut = boolean | null;
export type Legend = boolean | null;
export type NumberFormat = ("number" | "currency" | "percent" | "compact_cn") | null;
/**
 * #rrggbb colors in series order
 */
export type Palette = string[] | null;
export type ShowLabels = boolean | null;
export type Smooth = boolean | null;
export type XTitle = string | null;
export type YTitle = string | null;
export type Axis = "left" | "right";
/**
 * combo only: draw this series as bar or line
 */
export type Kind7 = ("bar" | "line") | null;
/**
 * Measure member, `view.measure`
 */
export type Member = string;
/**
 * Series with the same stack name are stacked
 */
export type Stack = string | null;
export type ArtifactId = string;
export type Attachment = boolean;
export type Card = string | null;
export type Component = string | null;
export type Name6 = string | null;
export type Path = string;
export type Role1 = string | null;
export type Selector = string | null;
export type End = number;
export type Start = number;
export type Styles = {
  [k: string]: string;
} | null;
export type Tag = string;
export type Text = string;
export type Version4 = number;
export type Id9 = string;
export type Kind8 = string;
export type Label = string;
export type ArtifactId1 = string;
export type Elements = string[];
export type Format = "xlsx" | "docx" | "pptx" | "md";
export type Page = number | null;
export type Paragraph = number | null;
export type ParagraphEnd = number | null;
export type Range = string | null;
export type Sheet = string | null;
export type Slide = string | null;
export type Text1 = string;
export type Version5 = number;
export type Queries = ContextQuery[] | null;
export type Label1 = string;
export type Query1 = {
  [k: string]: unknown;
} | null;
export type Report = string | null;
export type ArtifactId2 = string | null;
export type AttachmentId = string | null;
export type Lines = unknown[];
export type Path1 = string | null;
export type Preview = string;
export type Read = string | null;
export type Side = ("before" | "after") | null;
export type Source2 = "repo" | "attachment" | "artifact";
export type Version6 = number | null;
export type AutoApplyAllowed = boolean;
export type DefaultModel = string | null;
export type Examples = string[];
export type ContextWindow = number;
export type Id10 = string;
export type InputModalities = string[];
export type IsDefault = boolean;
export type Label2 = string;
export type MaxOutputTokens = number;
export type Provider = string;
export type Id11 = string;
export type Label3 = string;
export type Thinking1 = ThinkingOption[];
export type ThinkingDefault = string | null;
export type Models = ModelChoice[];
export type PageSources = string[];
export type AnalysisTag = string | null;
export type Context = ChatContextItem[];
export type EditMessageId = string | null;
/**
 * 会话 id；先 POST /sessions 取得
 */
export type Id12 = string;
export type Locale = string;
export type Memory = boolean;
/**
 * 重新生成时，要从它重来的用户消息
 */
export type MessageId2 = string | null;
export type Messages1 = {
  [k: string]: unknown;
}[];
export type Mode1 = string | null;
export type Model = string | null;
export type PageStyle = string | null;
export type PageTemplate = string | null;
export type ParentMessageId = string | null;
export type Plan = boolean;
export type Skills = string[];
export type StyleTag = string | null;
export type Thinking2 = string | null;
export type Trigger = "submit-message" | "regenerate-message";
export type Keep = string | null;
export type Code3 = string;
export type CreatedAt7 = string;
export type Description = string;
export type Enabled2 = boolean;
export type Id13 = string;
export type Key1 = string;
export type Name7 = string;
export type Scope = "tenant" | "user";
export type Version7 = number;
export type Message = string;
export type Status1 = "applied" | "already" | "conflict" | "invalid";
export type CallId = string;
export type MessageId3 = string;
export type SessionId2 = string;
export type Html = string;
export type Key2 = string;
export type Problems = string[];
export type Action1 = string;
export type ActorId1 = string;
export type At1 = string;
export type Id14 = string;
export type Target = string;
export type Title5 = string | null;
export type Type = "custom";
export type Version8 = 1;
export type Kind9 = "system" | "external";
export type Label4 = string;
export type MigratedAt = string;
export type Name8 = string;
export type Rows = number;
export type Tables = DatabaseTable[];
export type Overwrite = boolean;
export type Url = string;
export type Overwrite1 = boolean;
export type Kind10 = "system" | "external";
export type Label5 = string;
export type LastError = string | null;
export type MigratedAt1 = string | null;
export type Migrating = boolean;
export type SchemaVersion = string | null;
export type SecretKeyConfigured = boolean;
export type Tables1 = DatabaseTable[];
export type Message1 = string;
export type Ok = boolean;
export type SchemaState = "absent" | "empty" | "has_data";
export type ServerVersion = string;
export type Tables2 = DatabaseTable[];
export type Url1 = string;
export type Event = string;
export type Id15 = string;
export type Level = string;
export type Logger = string;
export type Message2 = string;
export type OccurredAt = string;
export type RequestId = string;
export type Source3 = "assistant";
export type Traceback = string;
export type CreatedAt8 = string;
export type Enabled3 = boolean;
export type ExpectedAt = string | null;
export type ExpectedBy = string | null;
export type ExpectedPreview = string[];
export type Expects = "answer" | "ask" | "missing";
export type Id16 = string;
export type Phrases = string[];
export type Query2 = {
  [k: string]: unknown;
} | null;
export type Question1 = string;
export type SourceMessageId = string | null;
export type UpdatedAt4 = string;
export type Warnings = string[];
export type CaseId = string;
export type Expected = string[];
export type Failures = string[];
export type Outcome = "passed" | "failed" | "not_scored";
export type Stale = "model_unavailable" | null;
export type Enabled4 = boolean;
export type Expects1 = "answer" | "ask" | "missing";
export type Phrases1 = string[];
export type Query3 = {
  [k: string]: unknown;
} | null;
export type Question2 = string;
export type Error = string | null;
export type FinishedAt = string | null;
export type Id17 = string;
export type Memory1 = boolean;
export type NotScored = number;
export type Passed = number;
export type PromptVersion1 = string | null;
export type Results = EvalCaseResult[];
export type StartedAt = string;
export type StartedBy = string;
export type Status2 = "running" | "done" | "failed";
export type Total = number;
export type Memory2 = boolean;
export type Comment2 = string;
export type Rating2 = "up" | "down";
export type Reason2 = ("wrong_number" | "wrong_definition" | "misunderstood" | "slow" | "other") | null;
export type AttachmentId1 = string | null;
export type Format1 = "xlsx" | "docx" | "pptx" | "md";
export type Feature = string;
export type Parts1 = string[];
export type Lossy = OfficeLossy[];
export type Name9 = string;
export type Note1 = string;
export type Count = number | null;
export type Feature1 = string;
export type Where = string | null;
export type Dropped = OfficeFidelityItem[];
export type Warnings1 = OfficeFidelityItem[];
export type SavedAs = "original" | "patch" | "rewrite" | "new";
export type SessionId3 = string | null;
export type SpaceId7 = string | null;
export type Title6 = string;
export type CreatedAt9 = string;
export type Format2 = "xlsx" | "docx" | "pptx" | "md";
export type Id18 = string;
export type Kind11 = "report" | "html" | "svg" | "mermaid" | "office";
export type LatestVersion2 = number;
export type Name10 = string;
export type Pinned = boolean;
export type Size1 = number;
export type SpaceId8 = string | null;
export type Title7 = string;
export type UpdatedAt5 = string;
export type Body = string;
export type Note2 = string;
export type MessageId4 = string;
/**
 * 通用说明的版本；没有通用说明是 0
 */
export type GeneralVersion = number;
export type OwnerId3 = string;
export type UpdatedAt6 = string;
export type WorkCount = number;
export type Code4 = string;
export type Kind12 =
  "dataset" | "model" | "chart" | "dashboard" | "dataapp" | "graphic" | "perspective" | "table" | "workflow";
export type SpaceId9 = string;
export type Bindings = MemoryBinding[];
export type Body1 = string;
export type Description1 = string;
export type Enabled5 = boolean;
export type Id19 = string;
export type Kind13 = "general" | "work";
export type LastUsedAt = string | null;
export type ActorId2 = string;
export type FromVersion = number | null;
export type MessageId5 = string | null;
export type SessionId4 = string | null;
export type Via = "settings" | "chat" | "admin" | "migration" | "rollback";
export type Code5 = string;
export type Kind14 =
  "dataset" | "model" | "chart" | "dashboard" | "dataapp" | "graphic" | "perspective" | "table" | "workflow";
export type SpaceId10 = string;
export type Status3 = "retired" | "missing";
export type StaleBindings = MemoryStaleBinding[];
export type Title8 = string;
export type UpdatedAt7 = string;
export type UseCount = number;
export type Version9 = number;
export type Message3 = string;
export type Status4 = "applied" | "already" | "conflict" | "invalid";
export type Body2 = string | null;
export type CallId1 = string;
export type MessageId6 = string;
export type SessionId5 = string;
export type Enabled6 = boolean;
export type Enabled7 = boolean;
export type AdminId1 = string;
export type At2 = string;
export type Work = MemoryOut[];
export type Version10 = number;
export type Body3 = string;
export type CreatedAt10 = string;
export type CreatedBy = string;
export type Description2 = string;
export type Note3 = string;
export type Title9 = string;
export type Version11 = number;
export type Body4 = string | null;
export type Description3 = string;
export type Kind15 = "skill" | "template";
export type Name11 = string;
export type Scope1 = "tenant" | "user";
export type Instructions = string;
export type ModelId = string;
export type Instructions1 = string;
export type Id20 = string;
export type Kind16 = "report" | "html" | "svg" | "mermaid";
export type LatestVersion3 = number;
export type SessionId6 = string;
export type SessionTitle = string;
export type SpaceId11 = string | null;
export type Title10 = string;
export type UpdatedAt8 = string;
export type TabId = string;
export type Action2 = "select" | "scroll_to";
export type ExpiresAt = string;
export type Id21 = string;
export type TabId1 = string;
export type Commands = OfficeBridgeCommand[];
export type LatestVersion4 = number;
export type Message4 = string;
export type Ok1 = boolean;
export type TabId2 = string;
export type Format3 = "xlsx" | "docx" | "pptx" | "md";
export type FromAttachment = string | null;
export type Lossy1 = OfficeLossy[];
export type Name12 = string;
export type SavedAs1 = "original" | "patch" | "rewrite" | "new";
export type Sha256 = string;
export type Size2 = number;
export type AttachmentId2 = string | null;
export type Format4 = "xlsx" | "docx" | "pptx" | "md";
export type Lossy2 = OfficeLossy[];
export type Name13 = string;
export type Note4 = string;
export type SavedAs2 = "original" | "patch" | "rewrite" | "new";
export type Title11 = string;
export type Fidelity = ("clean" | "lossy" | "unchecked") | null;
export type LatestVersion5 = number;
export type After = number;
export type Before = number;
export type Kind17 = string;
export type Text2 = string;
export type Where1 = string;
export type Lost = OfficeLost[];
export type Message5 = string;
export type Output = string[];
export type Problems1 = string[];
export type Status5 = "ready" | "conflict" | "invalid" | "already" | "failed";
export type Warnings2 = string[];
export type Fidelity1 = ("clean" | "lossy" | "unchecked") | null;
export type LatestVersion6 = number | null;
export type Lost1 = OfficeLost[];
export type Message6 = string;
export type Problems2 = string[];
export type Readback = string;
export type Refreshable = string[];
export type Status6 = "running" | "applied" | "already" | "conflict" | "invalid" | "failed";
export type Version12 = number | null;
export type Warnings3 = string[];
export type CallId2 = string;
export type Locale1 = string;
export type MessageId7 = string;
export type ActorId3 = string | null;
export type ActorName1 = string | null;
export type Note5 = string | null;
export type People = OfficePerson[] | null;
export type ActorId4 = string;
export type ClientId = string;
export type Kind18 = "user" | "assistant";
export type Mine = boolean;
export type Name14 = string;
export type Line = number | null;
export type Page1 = number | null;
export type Paragraph1 = number | null;
export type Range1 = string | null;
export type Sheet1 = string | null;
export type Source4 = string | null;
export type Type1 = "hello" | "version" | "presence";
export type UpdatedAt9 = string | null;
export type Version13 = number | null;
export type ClientId1 = string;
export type BaseSha256 = string | null;
export type BaseVersion = number;
export type EditId = string;
export type Lossy3 = OfficeLossy[];
export type Name15 = string | null;
export type Note6 = string;
export type SavedAs3 = "original" | "patch" | "rewrite" | "new";
export type Example = string;
export type Key3 = string;
export type Examples1 = PageGalleryExample[];
export type Components = string[];
export type Description4 = string;
export type Html1 = string;
export type Id22 = string;
export type Method = string;
export type Name16 = string;
export type Steps = string[];
export type Templates = PageGalleryTemplate[];
export type ArtifactId3 = string;
export type Description5 = string;
export type Name17 = string;
export type SessionId7 = string;
export type CreatedAt11 = string;
export type Description6 = string;
export type Html2 = string;
export type Id23 = string;
export type Name18 = string;
export type Text3 = string;
export type Version14 = string;
export type Text4 = string;
export type Note7 = string;
export type Version15 = number;
export type Body5 = string;
export type Note8 = string;
export type Body6 = string;
export type CreatedAt12 = string | null;
export type CreatedBy1 = string;
/**
 * 正文的字符上限（服务端强制）
 */
export type Limit = number;
export type Note9 = string;
export type Version16 = number;
export type Compacted = boolean;
export type KeptFrom = string | null;
export type Summary1 = string | null;
export type UsedTokens = number;
export type Window = number | null;
export type SpaceId12 = string | null;
export type Messages2 = MessageOut[];
export type Summary2 = string | null;
export type Archived2 = boolean | null;
export type Title12 = string | null;
export type ArtifactId4 = string;
export type Token = string;
export type Version17 = number | null;
export type ArtifactId5 = string | null;
export type ArtifactVersion = number | null;
export type HideAuthor = boolean;
export type Kind19 = "conversation" | "artifact";
export type MessageId8 = string | null;
export type CreatedAt13 = string;
export type Id24 = string;
export type Token1 = string;
export type Token2 = string;
export type ArtifactId6 = string | null;
export type ArtifactVersion1 = number | null;
export type CreatedAt14 = string;
export type HideAuthor1 = boolean;
export type Id25 = string;
export type Kind20 = "conversation" | "artifact";
export type LastOpenedAt = string | null;
export type OpenCount = number;
export type RevokedAt = string | null;
export type Id26 = string;
export type Kind21 = "report" | "html" | "svg" | "mermaid";
export type Title13 = string;
export type Version18 = number;
export type Content1 = string;
export type Id27 = string;
export type Kind22 = "report" | "html" | "svg" | "mermaid";
export type TextRemoved = boolean;
export type Title14 = string;
export type Version19 = number;
export type AuthorName = string;
export type CreatedAt15 = string;
export type Kind23 = "conversation" | "artifact";
export type Messages3 = MessageOut[];
export type ShowText = boolean;
export type TextWrittenAt = string | null;
export type Title15 = string;
export type Kind24 = "skill" | "template";
/**
 * SKILL.md 全文
 */
export type Markdown = string;
export type Note10 = string;
export type Scope2 = "tenant" | "user";
export type Body7 = string;
export type CreatedBy2 = string;
export type Description7 = string;
export type Enabled8 = boolean;
export type Id28 = string;
export type Kind25 = "skill" | "template";
/**
 * 导出同一格式的 SKILL.md 全文
 */
export type Markdown1 = string;
export type Name19 = string;
export type Note11 = string;
export type Scope3 = "tenant" | "user";
export type UpdatedAt10 = string;
export type Version20 = number;
export type Enabled9 = boolean;
export type Note12 = string;
export type Version21 = number;
export type Description8 = string;
export type Enabled10 = boolean;
export type Id29 = string;
export type Kind26 = "skill" | "template";
export type Name20 = string;
export type Scope4 = "tenant" | "user";
export type UpdatedAt11 = string;
export type Version22 = number;
export type Markdown2 = string;
export type Note13 = string;
export type Body8 = string;
export type CreatedAt16 = string;
export type CreatedBy3 = string;
export type Description9 = string;
export type Markdown3 = string;
export type Note14 = string;
export type Version23 = number;
export type CreatedAt17 = string;
export type CreatedBy4 = string;
export type Description10 = string;
export type Note15 = string;
export type Version24 = number;
/**
 * Dimension member that splits the data into series
 */
export type SeriesBy = string | null;
export type Subtitle = string | null;
export type Title16 = string | null;
export type Type2 =
  "column" | "bar" | "line" | "area" | "scatter" | "combo" | "pie" | "funnel" | "big_number" | "table";
export type Version25 = 1;
/**
 * Dimension member for the category / time axis
 */
export type X = string | null;
export type Axis1 = "left" | "right";
/**
 * combo only: draw this series as bar or line
 */
export type Kind27 = ("bar" | "line") | null;
/**
 * Measure member, `view.measure`
 */
export type Member1 = string;
/**
 * Series with the same stack name are stacked
 */
export type Stack1 = string | null;
export type Y = ChartYSeries1[];
/**
 * 允许用户打开“自动执行”：助手提议的改动一到就自动批准、写进用户自己的草稿。这只是界面上的开关，不是安全边界——写入永远是用户的浏览器用用户自己的令牌做的
 */
export type AutoApply = boolean;
/**
 * 打开后用户“删除”会话只是对本人隐藏，仍保留到保留期结束
 */
export type ComplianceHold = boolean;
/**
 * 一轮回答里大模型最多请求几次（兜底上限，防失控）
 */
export type MaxToolRounds = number;
/**
 * 个人记忆：关了不装载、不提议，已有的记忆保留（用户仍能在设置页看、改、删）
 */
export type MemoryEnabled = boolean;
/**
 * HTML 页面的可信来源：页面可以从这些主机加载脚本、样式、字体（流量走用户自己的浏览器）。名单里的主机能收到页面发出的请求，只放静态资源 CDN；空 = 只用平台托管的库
 */
export type PageSources1 = string[];
export type RetentionDays = number | null;
export type AutoApply1 = boolean | null;
export type ComplianceHold1 = boolean | null;
export type MaxToolRounds1 = number | null;
export type MemoryEnabled1 = boolean | null;
export type PageSources2 = string[] | null;
export type RetentionDays1 = number | null;
export type Calls = number;
export type Failures1 = number;
export type Tool = string;
export type Bindings1 = MemoryBinding[];
export type Body9 = string;
export type Description11 = string;
export type Note16 = string;
export type Title17 = string;

/**
 * 由 assistant/scripts/export_schema.py 自动生成，请勿手改
 */
export interface ShuziAssistantContracts {
  AccessLogOut?: AccessLogOut;
  AdminFeedbackRow?: AdminFeedbackRow;
  AdminSessionDetail?: AdminSessionDetail;
  AdminSessionOut?: AdminSessionOut;
  ArtifactDetail?: ArtifactDetail;
  ArtifactPublishCheck?: ArtifactPublishCheck;
  ArtifactSavedRequest?: ArtifactSavedRequest;
  ArtifactSummary?: ArtifactSummary;
  ArtifactVersionOut?: ArtifactVersionOut;
  AttachmentMeta?: AttachmentMeta;
  CapabilityOut?: CapabilityOut;
  CapabilityPut?: CapabilityPut;
  ChartStyle?: ChartStyle;
  ChartYSeries?: ChartYSeries;
  ChatContextItem?: ChatContextItem;
  ChatOptions?: ChatOptions;
  ChatRequest?: ChatRequest;
  CompactRequest?: CompactRequest;
  ComponentApplied?: ComponentApplied;
  ComponentApply?: ComponentApply;
  ComponentOut?: ComponentOut;
  ComponentPreview?: ComponentPreview;
  ConfigAuditOut?: ConfigAuditOut;
  CustomChart?: CustomChart;
  DatabaseMigrateOut?: DatabaseMigrateOut;
  DatabaseMigrateRequest?: DatabaseMigrateRequest;
  DatabaseResetRequest?: DatabaseResetRequest;
  DatabaseStatus?: DatabaseStatus;
  DatabaseTable?: DatabaseTable;
  DatabaseTestOut?: DatabaseTestOut;
  DatabaseTestRequest?: DatabaseTestRequest;
  ErrorLogEntry?: ErrorLogEntry;
  EvalCaseOut?: EvalCaseOut;
  EvalCaseResult?: EvalCaseResult;
  EvalCaseSave?: EvalCaseSave;
  EvalRunOut?: EvalRunOut;
  EvalRunStart?: EvalRunStart;
  FeedbackOut?: FeedbackOut;
  FeedbackSave?: FeedbackSave;
  FileCreateMeta?: FileCreateMeta;
  FileSummary?: FileSummary;
  GeneralSave?: GeneralSave;
  HeadSet?: HeadSet;
  MemberMemorySummary?: MemberMemorySummary;
  MemoryApplied?: MemoryApplied;
  MemoryApply?: MemoryApply;
  MemoryBinding?: MemoryBinding;
  MemoryEnabledPut?: MemoryEnabledPut;
  MemoryList?: MemoryList;
  MemoryNotice?: MemoryNotice;
  MemoryOut?: MemoryOut;
  MemoryRollback?: MemoryRollback;
  MemorySource?: MemorySource;
  MemoryVersionOut?: MemoryVersionOut;
  MenuItem?: MenuItem;
  MessageOut?: MessageOut;
  ModelChoice?: ModelChoice;
  ModelSettingOut?: ModelSettingOut;
  ModelSettingPut?: ModelSettingPut;
  MyArtifact?: MyArtifact;
  OfficeBridgeClaim?: OfficeBridgeClaim;
  OfficeBridgeCommand?: OfficeBridgeCommand;
  OfficeBridgePoll?: OfficeBridgePoll;
  OfficeBridgePollOut?: OfficeBridgePollOut;
  OfficeBridgeResult?: OfficeBridgeResult;
  OfficeContent?: OfficeContent;
  OfficeCreateMeta?: OfficeCreateMeta;
  OfficeDryRunOut?: OfficeDryRunOut;
  OfficeExecOut?: OfficeExecOut;
  OfficeExecRequest?: OfficeExecRequest;
  OfficeFileEvent?: OfficeFileEvent;
  OfficePresenceIn?: OfficePresenceIn;
  OfficeSaveMeta?: OfficeSaveMeta;
  PageGallery?: PageGallery;
  PageTemplateCreate?: PageTemplateCreate;
  PageTemplateOut?: PageTemplateOut;
  PromptBuiltin?: PromptBuiltin;
  PromptPreview?: PromptPreview;
  PromptRollback?: PromptRollback;
  PromptSave?: PromptSave;
  PromptState?: PromptState;
  SessionContext?: SessionContext;
  SessionCreate?: SessionCreate;
  SessionDetail?: SessionDetail;
  SessionOut?: SessionOut;
  SessionPatch?: SessionPatch;
  ShareArtifactRequest?: ShareArtifactRequest;
  ShareCreate?: ShareCreate;
  ShareCreated?: ShareCreated;
  ShareOpen?: ShareOpen;
  ShareOut?: ShareOut;
  SharedArtifact?: SharedArtifact;
  SharedArtifactContent?: SharedArtifactContent;
  SharedView?: SharedView;
  SkillCreate?: SkillCreate;
  SkillDetail?: SkillDetail;
  SkillEnable?: SkillEnable;
  SkillRollback?: SkillRollback;
  SkillSummary?: SkillSummary;
  SkillUpdate?: SkillUpdate;
  SkillVersionDetail?: SkillVersionDetail;
  SkillVersionOut?: SkillVersionOut;
  StandardChart?: StandardChart;
  TenantSettings?: TenantSettings;
  TenantSettingsPatch?: TenantSettingsPatch;
  ToolStat?: ToolStat;
  WorkSave?: WorkSave;
}
/**
 * `memory_view`（管理员打开了某人的记忆）没有会话，`session_id` 是 null。
 */
export interface AccessLogOut {
  action: Action;
  admin_id: AdminId;
  at: At;
  id: Id;
  owner_id: OwnerId;
  session_id: SessionId;
}
export interface AdminFeedbackRow {
  comment: Comment;
  created_at: CreatedAt;
  llm_model: LlmModel;
  message_id: MessageId;
  prompt_version: PromptVersion;
  question: Question;
  rating: Rating;
  reason: Reason;
  session_id: SessionId1;
  user_id: UserId;
}
/**
 * 审阅看到的会话：和用户自己看到的同形，外加所有者；**不含**工具结果原文。
 */
export interface AdminSessionDetail {
  hidden: Hidden;
  messages: Messages;
  owner_id: OwnerId1;
  session: SessionOut;
  summary?: Summary;
  usage_total?: UsageTotal;
}
/**
 * parts 是 AI SDK 的 UI 消息部件；cube_query 的输出是引用，不含数据行。
 */
export interface MessageOut {
  created_at: CreatedAt1;
  feedback?: FeedbackOut | null;
  id: Id1;
  llm_model?: LlmModel1;
  llm_model_id?: LlmModelId;
  memories?: Memories;
  mode?: Mode;
  parent_id: ParentId;
  parts: Parts;
  role: Role;
  siblings?: Siblings;
  status: Status;
  thinking?: Thinking;
  usage?: Usage;
}
export interface FeedbackOut {
  comment: Comment1;
  rating: Rating1;
  reason: Reason1;
  updated_at: UpdatedAt;
}
/**
 * 一条回复用到的一份工作说明：哪一份、哪一版、怎么带上的（按对象绑定 / 大模型自己读的）。
 */
export interface MemoryUse {
  how: How;
  id: Id2;
  title: Title;
  version: Version;
}
export interface SessionOut {
  archived: Archived;
  compacted_through?: CompactedThrough;
  created_at: CreatedAt2;
  generating?: Generating;
  id: Id3;
  last_message_at: LastMessageAt;
  origin?: Origin;
  space_id: SpaceId;
  title: Title1;
  title_source: TitleSource;
  updated_at: UpdatedAt1;
}
/**
 * 会话里所有分支的用量合计（重新生成、编辑前的回答也花了）；`cost` 只在每一轮都有费用、
 * 且币种相同时给（十进制字符串），否则为 null。
 */
export interface UsageTotal {
  cost?: Cost;
  currency?: Currency;
  input_tokens?: InputTokens;
  output_tokens?: OutputTokens;
}
export interface AdminSessionOut {
  archived: Archived1;
  created_at: CreatedAt3;
  failed_steps?: FailedSteps;
  hidden: Hidden1;
  id: Id4;
  last_message_at: LastMessageAt1;
  message_count: MessageCount;
  owner_id: OwnerId2;
  title: Title2;
}
export interface ArtifactDetail {
  created_at: CreatedAt4;
  id: Id5;
  kind: Kind;
  latest_version: LatestVersion;
  origin?: PageOrigin | null;
  saved_to?: PageSaved | null;
  secret_warning?: SecretWarning;
  space_id?: SpaceId3;
  title: Title3;
  updated_at: UpdatedAt2;
  versions: Versions;
}
/**
 * 副本取自哪个平台对象。只是“取自哪里”：读它、发布回去的权限照旧由平台判。
 */
export interface PageOrigin {
  code: Code;
  kind: Kind1;
  name: Name;
  space_id: SpaceId1;
}
/**
 * 一份 HTML 产物存到了平台的哪个数据应用（用户点「保存到平台」后浏览器回报）。
 * 只是界面上的记号：写进平台走浏览器里现成的报表应用 / 草稿那条路，权限照旧由平台判。
 */
export interface PageSaved {
  code: Code1;
  kind?: Kind2;
  name: Name1;
  saved_at?: SavedAt;
  space_id: SpaceId2;
  state?: State;
  version: Version1;
}
export interface ArtifactVersionOut {
  actor_id?: ActorId;
  actor_name?: ActorName;
  content: Content;
  created_at: CreatedAt5;
  marked?: Marked;
  message_id?: MessageId1;
  name?: Name2;
  note?: Note;
  present?: Present;
  remark?: Remark;
  request?: Request;
  source?: Source;
  version: Version2;
}
/**
 * 存某一版时还开着这份文件的人（存的人自己不算；AI 执行时 `kind = assistant`）。
 */
export interface OfficePresentUser {
  id: Id6;
  kind?: Kind3;
  name?: Name3;
}
/**
 * 「保存到平台」之前的检查：页面里写死的、本会话查询结果里的数值（`hardcoded.py`，最多 5 个）。
 * 副本只算相对第 1 版新增的。它认“照抄”，认不出四舍五入 / 换算单位，所以界面另有提示。
 */
export interface ArtifactPublishCheck {
  hardcoded: Hardcoded;
  space_id?: SpaceId4;
}
/**
 * 「保存到平台」写成功之后记下：存成了哪个数据应用、存的是第几版。
 */
export interface ArtifactSavedRequest {
  code: Code2;
  name: Name4;
  space_id: SpaceId5;
  state?: State1;
  version: Version3;
}
export interface ArtifactSummary {
  created_at: CreatedAt6;
  id: Id7;
  kind: Kind4;
  latest_version: LatestVersion1;
  origin?: PageOrigin | null;
  saved_to?: PageSaved | null;
  space_id?: SpaceId6;
  title: Title4;
  updated_at: UpdatedAt3;
}
/**
 * 会话附件的元信息。原件在 `/raw`、解析文字在 `/text`，这里从不带。
 */
export interface AttachmentMeta {
  has_text: HasText;
  id: Id8;
  kind: Kind5;
  media_type: MediaType;
  name: Name5;
  size: Size;
  source: Source1;
  thumbnail?: Thumbnail;
}
/**
 * 能力注册表里的一项。一期只有内置工具；`risk` 为二期的审批规则预留。
 */
export interface CapabilityOut {
  enabled: Enabled;
  key: Key;
  kind: Kind6;
  risk: Risk;
}
export interface CapabilityPut {
  enabled: Enabled1;
}
export interface ChartStyle {
  donut?: Donut;
  legend?: Legend;
  number_format?: NumberFormat;
  palette?: Palette;
  show_labels?: ShowLabels;
  smooth?: Smooth;
  x_title?: XTitle;
  y_title?: YTitle;
}
export interface ChartYSeries {
  axis?: Axis;
  kind?: Kind7;
  member: Member;
  stack?: Stack;
}
/**
 * 页面登记的「当前对象」（语义模型、视图、报表……）。只是提示，工具侧照常校验权限。
 *
 * `query` / `queries` 是用户**眼下看到的**查询（已叠加看板筛选与日期缩放的
 * `NativeQueryRequest`），不是图上的数据：助手要看数得自己用 `cube_query` 经平台、
 * 按调用者授权重跑。太大就不接收（422），绝不截断成一个错的查询。
 */
export interface ChatContextItem {
  element?: ContextElement | null;
  id: Id9;
  kind: Kind8;
  label: Label;
  office?: ContextOffice | null;
  queries?: Queries;
  query?: Query1;
  report?: Report;
  snippet?: ContextSnippet | null;
}
/**
 * 用户在 HTML 页面上点选 / 框选到的一个元素（`ChatContextItem.kind == "element"`）。
 *
 * **只是定位的线索**：路径和文字是拾取那一刻的样子，页面在那之后可能被改过，助手按标签和文字自己在最新版本里找。
 * 不收整段 HTML 和数据行——浏览器那边只发图卡编号、路径、标签、可见文字前 200 字。
 */
export interface ContextElement {
  artifact_id: ArtifactId;
  attachment?: Attachment;
  card?: Card;
  component?: Component;
  name?: Name6;
  path: Path;
  role?: Role1;
  selector?: Selector;
  source?: ElementSource | null;
  styles?: Styles;
  tag: Tag;
  text: Text;
  version: Version4;
}
/**
 * 拾取到的元素在那一版源码里的起止（字符位置，`end` 是整个元素结束处）
 */
export interface ElementSource {
  end: End;
  start: Start;
}
/**
 * 用户在 Office 页签里选中、「加进对话」的一处（`ChatContextItem.kind == "office"`，标准
 * Office 第 3 阶段）。
 *
 * 同页面元素：**只是定位的线索**（选的那一刻、那一版的样子），助手要看内容用 `office_read` 读。
 * 位置按格式各写一种：表格 `sheet` + `range`（A1）；文档 `paragraph`（段落号，从 1 数，到
 * `paragraph_end`）；
 * 演示 `slide`（页编号）+ `page` + `elements`（元素编号）。`text` 是文字摘要（前 200 字）。
 * **不带位置 = 整份文件**：右侧开着的 Office 页签这样把文件带进对话（文件不属于会话，
 * 带着它发消息这个对话才引用它，迁移 0024）。
 */
export interface ContextOffice {
  artifact_id: ArtifactId1;
  elements?: Elements;
  format: Format;
  page?: Page;
  paragraph?: Paragraph;
  paragraph_end?: ParagraphEnd;
  range?: Range;
  sheet?: Sheet;
  slide?: Slide;
  text?: Text1;
  version: Version5;
}
/**
 * 看板上一个图块眼下的查询（标签是别人起的名字，进提示词前要单行化）。
 */
export interface ContextQuery {
  label: Label1;
  query: Query;
}
export interface Query {
  [k: string]: unknown;
}
/**
 * 用户在文件 / 代码里选中、「加进对话」的一段（`ChatContextItem.kind == "snippet"`，
 * 代码阅读设计 §5.4）。
 *
 * **只带位置，正文由服务端取**（不信浏览器给的文字）：附件、产物在助手库里，助手服务按 `lines`
 * 自己切；仓库文件由助手服务用用户的令牌经平台 `code_get(kind="doc")` 读那几行，平台照同一道遮蔽
 * 疑似密钥。
 * `preview` 只给界面显示。超上限的不收（422），不截断。
 */
export interface ContextSnippet {
  artifact_id?: ArtifactId2;
  attachment_id?: AttachmentId;
  lines: Lines;
  path?: Path1;
  preview?: Preview;
  read?: Read;
  side?: Side;
  source: Source2;
  version?: Version6;
}
/**
 * `GET /api/v1/assistant/options`：输入框旁的大模型选择器和空状态的示例问题。
 */
export interface ChatOptions {
  auto_apply_allowed?: AutoApplyAllowed;
  default_model: DefaultModel;
  examples: Examples;
  models: Models;
  page_sources?: PageSources;
}
/**
 * 对话里可选的大模型（来自平台，已按当前用户的可见范围过滤）。
 */
export interface ModelChoice {
  context_window: ContextWindow;
  id: Id10;
  input_modalities?: InputModalities;
  is_default?: IsDefault;
  label: Label2;
  max_output_tokens: MaxOutputTokens;
  provider: Provider;
  thinking?: Thinking1;
  thinking_default?: ThinkingDefault;
}
export interface ThinkingOption {
  id: Id11;
  label: Label3;
}
/**
 * `POST /api/v1/assistant/chat`。
 *
 * 历史由服务端持有：请求里**只能带这一条新的用户消息**，不接受客户端回传的历史
 * （否则谁都能伪造一条「助手说过」的话塞进上下文）。
 *
 * 三种用法：
 * - 普通提交：`messages` 一条新用户消息，接在 `parent_message_id`（缺省 = 当前分支末端）后面；
 * - 编辑：同上，再加 `edit_message_id`——新消息接在被编辑那条用户消息的父消息后面，成为它的兄弟；
 * - 重新生成：`trigger = "regenerate-message"` 加 `message_id`（要从它重来的**用户消息**），
 *   不带 `messages`。
 * 新用户消息的 id 取 `messages[0].id`（是 UUID 就用它，前端据此引用到这条消息）。
 * 消息部件只认文字和附件引用 `{"type": "data-attachment", "data": {"id": …}}`（先上传到本会话），
 * 别的（如 `file` 部件）丢掉；有附件时可以没有文字。
 */
export interface ChatRequest {
  analysis_tag?: AnalysisTag;
  context?: Context;
  edit_message_id?: EditMessageId;
  id: Id12;
  locale?: Locale;
  memory?: Memory;
  message_id?: MessageId2;
  messages?: Messages1;
  mode?: Mode1;
  model?: Model;
  page_style?: PageStyle;
  page_template?: PageTemplate;
  parent_message_id?: ParentMessageId;
  plan?: Plan;
  skills?: Skills;
  style_tag?: StyleTag;
  thinking?: Thinking2;
  trigger?: Trigger;
}
/**
 * 手动压缩时可以写一句“要保留什么”，摘要一定会留着它。
 */
export interface CompactRequest {
  keep?: Keep;
}
/**
 * `already`：这个提议存过了；`conflict`：提议之后这个版本被占了 / 团队里有了同名的；
 * `invalid`：提议本身过不了检查。只有 `applied` 写了东西。
 */
export interface ComponentApplied {
  component?: ComponentOut | null;
  message: Message;
  status: Status1;
}
/**
 * 用户组件库里的一版（不含运行脚本）。
 */
export interface ComponentOut {
  code: Code3;
  created_at: CreatedAt7;
  description: Description;
  enabled: Enabled2;
  id: Id13;
  key: Key1;
  name: Name7;
  scope: Scope;
  version: Version7;
}
/**
 * 批准 / 预览对话里的一次 `propose_component`：只认会话 + 消息 + 调用编号
 * （服务端按库里存的入参）。
 */
export interface ComponentApply {
  call_id: CallId;
  message_id: MessageId3;
  session_id: SessionId2;
}
/**
 * 卡片上的预览：例子 + 这个组件的定义拼成的整页（和保存页面时同一条注入），由浏览器放进页面沙箱
 * 用查看者自己的令牌取数画出来。`problems` 非空时 `html` 是空的（提议过不了检查）。
 */
export interface ComponentPreview {
  html: Html;
  key: Key2;
  problems: Problems;
}
export interface ConfigAuditOut {
  action: Action1;
  actor_id: ActorId1;
  at: At1;
  detail: Detail;
  id: Id14;
  target: Target;
}
export interface Detail {
  [k: string]: unknown;
}
/**
 * Custom chart: `spec` is a Vega-Lite spec **without data**; styling goes in `spec.config`.
 */
export interface CustomChart {
  spec: Spec;
  title?: Title5;
  type: Type;
  version?: Version8;
}
export interface Spec {
  [k: string]: unknown;
}
export interface DatabaseMigrateOut {
  kind: Kind9;
  label: Label4;
  migrated_at: MigratedAt;
  tables: Tables;
}
export interface DatabaseTable {
  name: Name8;
  rows: Rows;
}
export interface DatabaseMigrateRequest {
  overwrite?: Overwrite;
  url: Url;
}
export interface DatabaseResetRequest {
  overwrite?: Overwrite1;
}
/**
 * 当前助手连的库。`label` 是脱敏后的地址（不含口令）。
 */
export interface DatabaseStatus {
  kind: Kind10;
  label: Label5;
  last_error: LastError;
  migrated_at: MigratedAt1;
  migrating: Migrating;
  schema_version: SchemaVersion;
  secret_key_configured: SecretKeyConfigured;
  tables: Tables1;
}
/**
 * 目标库能不能连、里面有没有助手的数据。错误信息是脱敏的固定文案，不回显地址和口令。
 */
export interface DatabaseTestOut {
  message: Message1;
  ok: Ok;
  schema_state: SchemaState;
  server_version: ServerVersion;
  tables: Tables2;
}
export interface DatabaseTestRequest {
  url: Url1;
}
/**
 * 助手的一条报错，形状和平台 `/admin/error-logs` 的一样，前端合在一起显示
 * （来源 assistant）。
 */
export interface ErrorLogEntry {
  event: Event;
  id: Id15;
  level: Level;
  logger?: Logger;
  message?: Message2;
  occurred_at: OccurredAt;
  request_id?: RequestId;
  source?: Source3;
  traceback?: Traceback;
}
export interface EvalCaseOut {
  created_at: CreatedAt8;
  enabled?: Enabled3;
  expected_at: ExpectedAt;
  expected_by: ExpectedBy;
  expected_preview: ExpectedPreview;
  expects: Expects;
  id: Id16;
  phrases?: Phrases;
  query?: Query2;
  question: Question1;
  source_message_id: SourceMessageId;
  updated_at: UpdatedAt4;
  warnings?: Warnings;
}
export interface EvalCaseResult {
  case_id: CaseId;
  expected: Expected;
  failures: Failures;
  outcome: Outcome;
  stale?: Stale;
}
/**
 * 评测题。`expects="answer"` 存的是助手当时执行的那份查询（`NativeQueryRequest`），
 * **不存数字**：期望值每次运行时用运行者的令牌现算。`ask` / `missing` 题存回答里必须出现的话。
 */
export interface EvalCaseSave {
  enabled?: Enabled4;
  expects: Expects1;
  phrases?: Phrases1;
  query?: Query3;
  question: Question2;
}
export interface EvalRunOut {
  error: Error;
  finished_at: FinishedAt;
  id: Id17;
  memory?: Memory1;
  not_scored: NotScored;
  passed: Passed;
  prompt_version: PromptVersion1;
  results: Results;
  started_at: StartedAt;
  started_by: StartedBy;
  status: Status2;
  total: Total;
}
/**
 * `memory` = 带不带运行者自己的个人记忆和项目说明
 * （衡量“越用越聪明”：两种各跑一遍比通过率）。
 */
export interface EvalRunStart {
  memory?: Memory2;
}
/**
 * 给一条助手回答点赞 / 点踩。原因只有踩的时候才有；再点同一个等于撤回（走 DELETE）。
 */
export interface FeedbackSave {
  comment?: Comment2;
  rating: Rating2;
  reason?: Reason2;
}
/**
 * 新建一份 Office 文件（`POST /files`，multipart 的 `meta`）。不需要对话。
 *
 * - `session_id`：在某个对话里建的（在线编辑附件、图存成表格）——文件随**对话的空间**
 *   （忽略 `space_id`），建完这个对话就引用它；
 * - `attachment_id` 要和 `session_id` 一起给（附件在那个会话里）；我已经有取自这份附件的文件
 *   就返回那一份（以先到的为准）。
 */
export interface FileCreateMeta {
  attachment_id?: AttachmentId1;
  format: Format1;
  lossy?: Lossy;
  name: Name9;
  note?: Note1;
  report?: OfficeReport;
  saved_as?: SavedAs;
  session_id?: SessionId3;
  space_id?: SpaceId7;
  title: Title6;
}
/**
 * 打开时扫出来的、标准 Office 留不住的东西（宏、SmartArt、嵌入对象……）：保存会丢掉它们。
 * 扫描在浏览器里做（我们自己的扫描，不靠转换器的报告），这里只存形状。
 */
export interface OfficeLossy {
  feature: Feature;
  parts?: Parts1;
}
export interface OfficeReport {
  dropped?: Dropped;
  warnings?: Warnings1;
}
/**
 * 转换器的还原度报告里的一条：什么东西、在哪（工作表 / 段落）、几处。
 */
export interface OfficeFidelityItem {
  count?: Count;
  feature: Feature1;
  where?: Where;
}
/**
 * 资产库里的一份 Office 文件（`GET /files`）：归“人 + 空间”，不属于哪个对话（迁移 0024）。
 * `space_id` 为空 = 老对话里建的、没有空间，在哪个空间都列出。后三项取自最新一版。
 */
export interface FileSummary {
  created_at: CreatedAt9;
  format: Format2;
  id: Id18;
  kind: Kind11;
  latest_version: LatestVersion2;
  name: Name10;
  origin?: PageOrigin | null;
  pinned?: Pinned;
  saved_to?: PageSaved | null;
  size: Size1;
  space_id?: SpaceId8;
  title: Title7;
  updated_at: UpdatedAt5;
}
export interface GeneralSave {
  body: Body;
  note?: Note2;
}
export interface HeadSet {
  message_id: MessageId4;
}
/**
 * 管理员「成员记忆」的列表一行：不含正文（打开才看得到，打开会留访问记录）。
 */
export interface MemberMemorySummary {
  general_version: GeneralVersion;
  owner_id: OwnerId3;
  updated_at: UpdatedAt6;
  work_count: WorkCount;
}
/**
 * `already`：这个提议写过了；
 * `conflict`：提议之后那份说明被改过 / 删掉了（或新建的标题被占了）；
 * `invalid`：提议本身套不上。只有 `applied` 写了东西。
 */
export interface MemoryApplied {
  memory?: MemoryOut | null;
  message: Message3;
  status: Status4;
}
export interface MemoryOut {
  bindings: Bindings;
  body: Body1;
  description: Description1;
  enabled: Enabled5;
  id: Id19;
  kind: Kind13;
  last_used_at: LastUsedAt;
  source: MemorySource;
  stale_bindings?: StaleBindings;
  title: Title8;
  updated_at: UpdatedAt7;
  use_count: UseCount;
  version: Version9;
}
/**
 * 工作说明绑定的对象：空间 + 种类 + 编码（绑编码，对象改名不影响）。
 */
export interface MemoryBinding {
  code: Code4;
  kind: Kind12;
  space_id: SpaceId9;
}
/**
 * 这一版是从哪来的：设置页、对话（哪个会话的哪条消息）、管理员、迁移、回滚（从第几版）。
 */
export interface MemorySource {
  actor_id: ActorId2;
  from_version?: FromVersion;
  message_id?: MessageId5;
  session_id?: SessionId4;
  via: Via;
}
/**
 * 绑定的对象现在用不上了（agent#5）：`retired` 模型已下线（在平台回收站里，恢复后
 * 自动回到正常）；`missing` 已删除或你看不到（平台不区分，不泄露存在性）。
 * 按**查看者**的令牌问平台，读的时候算、不存库。
 */
export interface MemoryStaleBinding {
  code: Code5;
  kind: Kind14;
  space_id: SpaceId10;
  status: Status3;
}
/**
 * 批准对话里的一次 `propose_memory`：只认会话 + 消息 + 调用编号（服务端按库里存的入参写）；
 * `body` 是用户“先改再批”改成的最终正文（删除不收）。
 */
export interface MemoryApply {
  body?: Body2;
  call_id: CallId1;
  message_id: MessageId6;
  session_id: SessionId5;
}
export interface MemoryEnabledPut {
  enabled: Enabled6;
}
/**
 * `GET /memories`：我的通用说明、工作说明；`enabled` 是租户有没有开着个人记忆。
 */
export interface MemoryList {
  enabled: Enabled7;
  general: MemoryOut | null;
  notice?: MemoryNotice | null;
  work: Work;
}
/**
 * 管理员改过你的记忆、你还没看到。
 */
export interface MemoryNotice {
  admin_id: AdminId1;
  at: At2;
}
export interface MemoryRollback {
  version: Version10;
}
export interface MemoryVersionOut {
  body: Body3;
  created_at: CreatedAt10;
  created_by: CreatedBy;
  description: Description2;
  note: Note3;
  source: MemorySource;
  title: Title9;
  version: Version11;
}
/**
 * 输入框 `/` 菜单的一项：启用的租户 + 本人的技能和模板。模板带正文（浏览器要展开），技能不带
 * （技能正文只经 load_skill 的工具结果进对话）。
 */
export interface MenuItem {
  body?: Body4;
  description: Description3;
  kind: Kind15;
  name: Name11;
  scope: Scope1;
}
export interface ModelSettingOut {
  instructions: Instructions;
  model_id: ModelId;
}
export interface ModelSettingPut {
  instructions: Instructions1;
}
/**
 * 我在各个对话里的产物（不含 Office 文件——它们归人 + 空间，另有 `/files`），工作台左侧列它。
 */
export interface MyArtifact {
  id: Id20;
  kind: Kind16;
  latest_version: LatestVersion3;
  origin?: PageOrigin | null;
  saved_to?: PageSaved | null;
  session_id: SessionId6;
  session_title: SessionTitle;
  space_id?: SpaceId11;
  title: Title10;
  updated_at: UpdatedAt8;
}
export interface OfficeBridgeClaim {
  tab_id: TabId;
}
/**
 * 一条界面命令：`target` 是位置（表格 `{range}`、文档 `{paragraph}`、
 * 演示 `{slide, element?}`），
 * `expires_at` 之前没领取 / 没回执就算超时。
 */
export interface OfficeBridgeCommand {
  action: Action2;
  expires_at: ExpiresAt;
  id: Id21;
  target: Target1;
}
export interface Target1 {
  [k: string]: string | number;
}
/**
 * 开着这份 Office 文件的页签来领命令（长轮询）：`tab_id` 是这个页签自己起的编号。
 */
export interface OfficeBridgePoll {
  tab_id: TabId1;
}
export interface OfficeBridgePollOut {
  commands: Commands;
  latest_version: LatestVersion4;
}
export interface OfficeBridgeResult {
  message?: Message4;
  ok: Ok1;
  tab_id: TabId2;
}
/**
 * Office 产物每一版的 `content`（JSON 文本）。字节不在这里：
 * `sha256` 指 `office_blob` 里那一份。
 *
 * - `saved_as`：这份字节是怎么来的——`original` 原样取进来的文件；
 * `patch` 在原文件包上只改了动过的部分；
 *   `rewrite` 整份重写（改了结构，只能整份写出）；`new` 新建的空白文件。
 * - `from_attachment`：取自会话里哪份附件（只有第 1 版有；同一会话同一附件只取一份）。
 */
export interface OfficeContent {
  format: Format3;
  from_attachment?: FromAttachment;
  lossy?: Lossy1;
  name: Name12;
  report?: OfficeReport;
  saved_as?: SavedAs1;
  sha256: Sha256;
  size: Size2;
}
/**
 * 新建一份 Office 产物（`POST …/office`，multipart 的 `meta` 字段）：取自附件、导入的文件、
 * 新建的空白文件。
 * 字节在 `file` 字段里（浏览器已经转成 xlsx / docx / pptx：csv、ods、xls 导入时先转成 xlsx）。
 */
export interface OfficeCreateMeta {
  attachment_id?: AttachmentId2;
  format: Format4;
  lossy?: Lossy2;
  name: Name13;
  note?: Note4;
  report?: OfficeReport;
  saved_as?: SavedAs2;
  title: Title11;
}
/**
 * A proposal **dry-run on the file's latest version, not saved** (the card preview,
 * `POST …/office/{id}/assistant/dry-run`). `ready` carries each command's output (for Markdown
 * the changed lines); `invalid`: `message` says which item and why (old-format proposals are
 * invalid too); `conflict` = the latest version is not the one the proposal read; `already` =
 * applying it changes nothing (only detectable for Markdown); `failed` = the executor itself
 * failed. `ready` also carries `fidelity` / `lost` / `warnings`: what a full rewrite by the
 * command line would drop. `lossy` can still be approved (the user decides); say what will be
 * lost. `ready`'s `problems` match the execution result's (`OfficeExecOut.problems`): new
 * formula errors (#DIV/0!, #REF!…), lost content, command-line warnings — shown before
 * approval, not blocking it. Executor unavailable = HTTP 503.
 */
export interface OfficeDryRunOut {
  fidelity?: Fidelity;
  latest_version: LatestVersion5;
  lost?: Lost;
  message?: Message5;
  output?: Output;
  problems?: Problems1;
  status: Status5;
  warnings?: Warnings2;
}
/**
 * Something present before that is gone (or reduced) in the new version after a dry run /
 * execution, although the proposal did not ask to delete it. `kind` is a stable kind name
 * (chart, conditional_format_x14, tracked_change…), `where` is the location (a sheet, slide 2,
 * the body, the whole file), `text` is one sentence for the user.
 */
export interface OfficeLost {
  after: After;
  before: Before;
  kind: Kind17;
  text: Text2;
  where: Where1;
}
/**
 * Result of server-side execution (also the execution record, `GET …/assistant/execution`).
 * Checked in the order already → conflict → invalid; `applied` carries the saved version and
 * the values read back after execution; `failed` = the executor itself failed (timeout, crash),
 * `message` says why. `running` = another request is executing it; fetch again later.
 */
export interface OfficeExecOut {
  fidelity?: Fidelity1;
  latest_version?: LatestVersion6;
  lost?: Lost1;
  message?: Message6;
  problems?: Problems2;
  readback?: Readback;
  refreshable?: Refreshable;
  status: Status6;
  version?: Version12;
  warnings?: Warnings3;
}
/**
 * 用户在卡片上批准了助手的一次 `office_propose`，
 * 交给**服务端**执行（`POST …/office/{id}/assistant/execute`，
 * 设计 §4.4）：只传是哪次提议（消息 + 调用编号），改法和文件都由服务端从库里取，浏览器不经手字节。
 * `locale` 是回执文字（读回、问题清单）用的界面语言。
 */
export interface OfficeExecRequest {
  call_id: CallId2;
  locale?: Locale1;
  message_id: MessageId7;
}
/**
 * `GET /files/{id}/events` 的一条（SSE `data:`）。`type`：
 * `hello` 连上时的现状、`version` 存了新的一版（或同一版被改写：`updated_at` 变了）、
 * `presence` 在场的人变了。`version` 类带 `version` / `actor_*` / `source` / `note` / `at`。
 */
export interface OfficeFileEvent {
  actor_id?: ActorId3;
  actor_name?: ActorName1;
  note?: Note5;
  people?: People;
  source?: Source4;
  type: Type1;
  updated_at?: UpdatedAt9;
  version?: Version13;
}
/**
 * 推送里的一个在场者（一个页签一个；同一个人开着两个页签是两条）。
 */
export interface OfficePerson {
  actor_id: ActorId4;
  client_id: ClientId;
  kind: Kind18;
  mine?: Mine;
  name: Name14;
  position?: OfficePosition | null;
}
/**
 * 在场的人正在看哪里（粗粒度，设计 §2）：表格 = 表 + 区域，文档 = 段落，演示 = 页，
 * Markdown = 行。
 * 只是线索：浏览器报的，别的页签据此“跳过去”，不当作任何判断的依据。
 */
export interface OfficePosition {
  line?: Line;
  page?: Page1;
  paragraph?: Paragraph1;
  range?: Range1;
  sheet?: Sheet1;
}
/**
 * `PUT /files/{id}/presence`：这个页签现在在看哪里（`null` = 没选中东西）。
 */
export interface OfficePresenceIn {
  client_id: ClientId1;
  position?: OfficePosition | null;
}
/**
 * 保存一版（`PUT …/office/{id}`，multipart 的 `meta` 字段），同 HTML 编辑模式的规矩：
 * `base_version` 不是最新一版 409；同一个 `edit_id` 再存 = 改写它上一次存出来的那一版，
 * 不叠新版本。
 */
export interface OfficeSaveMeta {
  base_sha256?: BaseSha256;
  base_version: BaseVersion;
  edit_id: EditId;
  lossy?: Lossy3;
  name?: Name15;
  note?: Note6;
  report?: OfficeReport;
  saved_as?: SavedAs3;
}
/**
 * 模板库的预览素材：内置分析模板的骨架、内置组件的例子。都是平台写的数据，不含任何查询结果。
 */
export interface PageGallery {
  examples: Examples1;
  templates: Templates;
}
/**
 * 一个内置组件的例子（查询声明 + 组件标签的片段），模板库的组件页签拿它预览。
 */
export interface PageGalleryExample {
  example: Example;
  key: Key3;
}
/**
 * 模板库里的一个内置分析模板：方法、步骤、组件，加整页骨架
 * （预览用，根元素风格是占位 STYLE_ID）。
 */
export interface PageGalleryTemplate {
  components: Components;
  description: Description4;
  html: Html1;
  id: Id22;
  method: Method;
  name: Name16;
  steps: Steps;
}
/**
 * 把对话里一份 HTML 页面另存成我的模板：只认会话 + 产物，
 * 内容按库里最新一版（不信浏览器传来的页面）。
 */
export interface PageTemplateCreate {
  artifact_id: ArtifactId3;
  description?: Description5;
  name: Name17;
  session_id: SessionId7;
}
/**
 * 我的模板：骨架（版式 + 组件标签 + 查询结构，风格是占位 STYLE_ID），没有任何查询结果。
 */
export interface PageTemplateOut {
  created_at: CreatedAt11;
  description: Description6;
  html: Html2;
  id: Id23;
  name: Name18;
}
export interface PromptBuiltin {
  text: Text3;
  version: Version14;
}
/**
 * 有效提示词预览：内置层 + 租户层 + 运行时层（不含个人层，那是每个人自己的）。
 */
export interface PromptPreview {
  text: Text4;
}
/**
 * 回滚 = 把旧版的正文存成新的一版，历史不丢。
 */
export interface PromptRollback {
  note: Note7;
  version: Version15;
}
/**
 * 租户层保存必须写变更说明；个人层不需要。
 */
export interface PromptSave {
  body: Body5;
  note?: Note8;
}
/**
 * 某一层提示词的当前版本。`version = 0` 表示还没保存过（正文为空）。
 */
export interface PromptState {
  body: Body6;
  created_at: CreatedAt12;
  created_by: CreatedBy1;
  limit: Limit;
  note: Note9;
  version: Version16;
}
/**
 * 上下文用了多少：`used_tokens` 是最近一次请求的整个输入（它就是当前上下文的大小）。
 */
export interface SessionContext {
  compacted: Compacted;
  kept_from?: KeptFrom;
  summary?: Summary1;
  usage_total?: UsageTotal;
  used_tokens: UsedTokens;
  window: Window;
}
export interface SessionCreate {
  space_id?: SpaceId12;
}
export interface SessionDetail {
  messages: Messages2;
  session: SessionOut;
  summary?: Summary2;
  usage_total?: UsageTotal;
}
/**
 * 改名和归档至少给一个。
 */
export interface SessionPatch {
  archived?: Archived2;
  title?: Title12;
}
export interface ShareArtifactRequest {
  artifact_id: ArtifactId4;
  token: Token;
  version?: Version17;
}
/**
 * 分享一段对话（截至 `message_id`，缺省 = 当前分支的最后一条）或一份产物的某个版本。
 */
export interface ShareCreate {
  artifact_id?: ArtifactId5;
  artifact_version?: ArtifactVersion;
  hide_author?: HideAuthor;
  kind: Kind19;
  message_id?: MessageId8;
}
/**
 * 令牌只在创建时返回这一次，库里只存它的 sha256。
 */
export interface ShareCreated {
  created_at: CreatedAt13;
  id: Id24;
  token: Token1;
}
/**
 * 令牌放请求体里，不进路径：免得进反向代理的访问日志。
 */
export interface ShareOpen {
  token: Token2;
}
export interface ShareOut {
  artifact_id: ArtifactId6;
  artifact_version: ArtifactVersion1;
  created_at: CreatedAt14;
  hide_author?: HideAuthor1;
  id: Id25;
  kind: Kind20;
  last_opened_at: LastOpenedAt;
  open_count: OpenCount;
  revoked_at: RevokedAt;
}
/**
 * 产物分享打开时的摘要；内容要另用 `POST /shares/artifact` 取。
 */
export interface SharedArtifact {
  id: Id26;
  kind: Kind21;
  title: Title13;
  version: Version18;
}
export interface SharedArtifactContent {
  content: Content1;
  id: Id27;
  kind: Kind22;
  text_removed: TextRemoved;
  title: Title14;
  version: Version19;
}
/**
 * 打开分享看到的东西。`show_text` 为假时，所有文字部件和产物正文都已经在服务端去掉。
 */
export interface SharedView {
  artifact?: SharedArtifact | null;
  author_name: AuthorName;
  created_at: CreatedAt15;
  kind: Kind23;
  messages: Messages3;
  show_text: ShowText;
  text_written_at: TextWrittenAt;
  title: Title15;
}
export interface SkillCreate {
  kind?: Kind24;
  markdown: Markdown;
  note?: Note10;
  scope: Scope2;
}
export interface SkillDetail {
  body: Body7;
  created_by: CreatedBy2;
  description: Description7;
  enabled: Enabled8;
  id: Id28;
  kind?: Kind25;
  markdown: Markdown1;
  name: Name19;
  note: Note11;
  scope: Scope3;
  updated_at: UpdatedAt10;
  version: Version20;
}
export interface SkillEnable {
  enabled: Enabled9;
}
export interface SkillRollback {
  note?: Note12;
  version: Version21;
}
export interface SkillSummary {
  description: Description8;
  enabled: Enabled10;
  id: Id29;
  kind?: Kind26;
  name: Name20;
  scope: Scope4;
  updated_at: UpdatedAt11;
  version: Version22;
}
/**
 * 存成新的一版；名称不能改。
 */
export interface SkillUpdate {
  markdown: Markdown2;
  note?: Note13;
}
export interface SkillVersionDetail {
  body: Body8;
  created_at: CreatedAt16;
  created_by: CreatedBy3;
  description: Description9;
  markdown: Markdown3;
  note: Note14;
  version: Version23;
}
export interface SkillVersionOut {
  created_at: CreatedAt17;
  created_by: CreatedBy4;
  description: Description10;
  note: Note15;
  version: Version24;
}
/**
 * Standard chart: `column` = vertical bars, `bar` = horizontal bars.
 */
export interface StandardChart {
  series_by?: SeriesBy;
  style?: ChartStyle;
  subtitle?: Subtitle;
  title?: Title16;
  type: Type2;
  version?: Version25;
  x?: X;
  y?: Y;
}
export interface ChartYSeries1 {
  axis?: Axis1;
  kind?: Kind27;
  member: Member1;
  stack?: Stack1;
}
/**
 * 租户级设置。`retention_days` 为空 = 永久保留。
 */
export interface TenantSettings {
  auto_apply: AutoApply;
  compliance_hold: ComplianceHold;
  max_tool_rounds: MaxToolRounds;
  memory_enabled?: MemoryEnabled;
  page_sources?: PageSources1;
  retention_days: RetentionDays;
}
/**
 * 只改给出的字段；`retention_days` 显式给 null = 永久保留。
 */
export interface TenantSettingsPatch {
  auto_apply?: AutoApply1;
  compliance_hold?: ComplianceHold1;
  max_tool_rounds?: MaxToolRounds1;
  memory_enabled?: MemoryEnabled1;
  page_sources?: PageSources2;
  retention_days?: RetentionDays1;
}
/**
 * 一个工具在一段时间里的调用与失败（管理员用量页的「工具调用」）。只有计数，没有会话内容。
 */
export interface ToolStat {
  calls: Calls;
  classes: Classes;
  failures: Failures1;
  tool: Tool;
}
export interface Classes {
  [k: string]: number;
}
export interface WorkSave {
  bindings?: Bindings1;
  body: Body9;
  description?: Description11;
  note?: Note16;
  title: Title17;
}
