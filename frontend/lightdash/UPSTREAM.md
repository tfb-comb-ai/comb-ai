# Lightdash 上游引入说明

本目录是本系统的核心报表层。

## 目录

| 路径                               | 性质                                                                             |
| ---------------------------------- | -------------------------------------------------------------------------------- |
| `common/`、`formula/`、`frontend/` | **生成物**：上游闭包 + 机械变换 + 边界替身。不手改，唯一例外见"SHUZI-PATCH 清单" |
| `LICENSE`、`VENDOR-MANIFEST.json`  | 生成物：上游 MIT 许可原文；本次导入的文件、替身、依赖清单                        |
| `adapter/`                         | 我们写的适配层；宿主只 import `@/lightdash/adapter`                              |
| `tools/`                           | 同步工具                                                                         |
| `upstream.json`                    | 同步配置：tag、入口、替身边界、额外文件 / 依赖、手写替身 overrides               |

## 同步 / 升级

`vendor/lightdash` 分支只放生成物。升级到新 tag：

1. 改 `upstream.json` 的 `tag`，提交到开发分支。
2. `S=$(mktemp -d); git worktree add "$S/vendor" vendor/lightdash`。
3. 在开发分支的工作区里跑 `node frontend/lightdash/tools/sync.ts --out "$S/vendor/frontend/lightdash"`——工具与 `upstream.json` 读开发分支的，只把生成物写进 vendor worktree（不要把工具 checkout 进 vendor 分支，那会被第 4 步一起提交）。同步先校验配置：入口、替身边界、passthrough、overrides 在上游都必须存在，边界被上游改名时这里直接失败，而不是把整个功能原样引进来。
4. 在 worktree 里只 add 生成物（`common formula frontend backend LICENSE VENDOR-MANIFEST.json`）并提交 "vendor(lightdash): <tag>"。
5. 回到开发分支 `git merge --no-ff vendor/lightdash`：git 以上次导入为基线三方合并，冲突只会出在 SHUZI-PATCH 与上游同时改过的地方。
6. 对比 `VENDOR-MANIFEST.json` 的 `packages` 变化，按 Task 4 的方式同步依赖版本。

## 许可证边界

根目录 LICENSE：只有 `packages/backend/src/ee` 属企业许可（Source Available），其余为 MIT。

- `packages/backend/**`：不引入，**只有** `upstream.json` 的 `backendFiles` 白名单里逐个列出的纯逻辑文件例外（2026-11-05 起：`services/RenameService/` 的 `rename.ts`、`rename.test.ts`、`rename.mock.ts`，版本管理 P3 改名跟随用；不在 `ee/`，MIT）。
  同步只稀疏检出它们所在的目录；导入只允许 `@lightdash/common`、`lodash` 和白名单里的同伴文件（`sync-lib.ts` 的 `checkBackendFiles`），闭包里出现别的 `backend/` 文件照旧失败。生成到 `frontend/lightdash/backend/`，上游测试由 vitest 的 `lightdash-common` 项目照跑。
- `packages/frontend/src/ee/`：按根 LICENSE 也是 MIT，排除它是范围选择——除 `passthrough` 里逐个列出的文件外必须全部落在替身边界之外（同步检查，出现即失败）。闭包所在的任何 `ee/` 目录里出现单独的许可证文件，同步失败，重新评估后再引入。
- `packages/common/src/ee/`：按根 LICENSE 属 MIT，目录内没有单独许可证（2026-09-23 核实 2.302.1）；
  common 的桶文件 `export * from './ee'`，非企业版代码依赖其中的类型与工具函数，随 common 引入。

## 机械变换（sync-lib.ts，每次同步自动执行，不算补丁）

- `tools/i18n-transform.ts`：用 Babel AST 仅翻译语言包中明确登记的 JSX 文本、UI 属性、显示对象属性及模板通知。模板保留原参数表达式，模块级 UI 标签通过 getter 读取当前语言；筛选枚举与快捷计算只转换登记的显示用途。生成文件带 `SHUZI-I18N` 标记；组件订阅宿主唯一语言状态，相关 `useMemo/useCallback` 依赖语言。枚举值、ID、查询值、CSS、路由和用户内容不参与，重复生成幂等。该标记仅允许导入 `adapter/i18n`，守护测试核对。
  - 格式类型与摘要仅在 `FormatForm/getFormatSummary.ts` 的显示函数转换，不向纯函数插入 hook；`CompactConfigMap` 仅转换 `label`，保留单位倍率及后缀。`FormatForm` 的 Compact 展示为“数值缩写”，说明普通数字、SI 1000 与 IEC 1024 的区别。指标类型仅转换 UI 显示，默认指标名和只读之外的数据值保留原值。筛选摘要调用上游公开 resolver，空值选项只改标签；缓存依赖语言。弹窗 actions 内的按钮文本按最近的 JSX 容器判断，不被外层属性遮蔽。
  - 自定义指标初始化 effect 使用 Mantine `useCallbackRef` 保存最新字段 setter，避免校验器随语言刷新时覆盖已编辑的名称和格式。数值卡片每次渲染复制缩写选项，使 Select 的解析缓存更新译文；枚举值不变。
  - 格式文本控件将空的 `prefix/suffix/custom` 展示为 `''`，保证输入受控；原始配置继续保留 undefined，数值精度不受影响。
  - 产品文案使用梳子 / Comb AI；原始上游产品字符串在 `adapter/upstream-ui-sources.ts` 中只登记为源码匹配别名，升级同步和枚举标签翻译仍命中原有翻译键，不更改标识符或用户内容。
- `tools/report-help-transform.ts`：用 Babel AST 将已登记的上游报表帮助入口映射至应用内同主题文档，覆盖 JSX `href`、帮助对象 `href`、`window.open` 与查询空状态的专用帮助常量。生成文件带 `SHUZI-HELP-LINKS` 标记；可以幂等应用到已有生成物，不覆盖已有补丁。不参与转换的包括技术 schema URL、外部标准文档、版权归属链接与用户内容；不会创建上游后端请求或关闭功能的部署流程。
- 脚本文件首行加 `// @ts-nocheck`：上游不是 strict，宿主是。
- `@tanstack/react-query` → `@tanstack/react-query-v4`（v4 以 npm 别名安装，与宿主 v5 共存）。
- `import.meta.env.DEV / VITEST / BASE_URL` → 常量；其他键直接失败。
- `*.svg?react` → 用 @svgr/core 生成的 `*.svg.react.tsx`。
- 替身边界（`upstream.json` 的 `stubs`，按路径段匹配）内被引用的模块生成 SHUZI-SHIM 惰性实现：枚举原样保留，全大写常量是只读空数组，`use*` 是 hook 替身（未知属性为 `undefined`，只有 `refetch` / `mutate` 等是空函数），其余大写开头是渲染为空的组件、小写开头是空函数。名字猜不准的，守护测试按用法核对（当 hook 调的必须是 hook 替身、被 `.` / `[` 取值的不能是组件或函数替身）。
- `passthrough`：边界内原样引入的小文件。上游在“非嵌入、功能关闭”时的真实行为就是我们要的行为（`useEmbed` 在没有 EmbedProvider 时返回默认上下文），比任何替身都准；依赖照常走闭包、仍受边界约束。
  - `features/externalSources/utils/exploreIcons.ts` 是普通语义模型列表也使用的图标工具，保留真实组件返回值；它不启用外部数据源功能。
- `overrides`：真实行为会拉进整个功能、惰性替身又给错值的模块（返回布尔的 hook），换成 `adapter/shims/overrides/` 下的手写实现，文件必须带 SHUZI-SHIM 标记。
- `AskAiAgentButton` / `AskAiAgentMenuItem`（`ee/features/aiCopilot/components/AskAiAgentMenuItem/`）是“问 AI”入口，换成手写实现：点了调 `adapter/ask-ai.ts` 里宿主登记的回调（宿主在助手面板新开对话，带上这张图 / 这个看板眼下的查询），没有宿主（没有可用的大模型）就不渲染。上游传给它们的 props 只有编号，查询由适配层在发出的那一刻按图表 / 看板记下（`query.ts` 的三个处理器）；升级时核对这两个组件的 props 和使用点（`DashboardChartTile`、`DashboardDataAppTile`、`DashboardHeader`、`ChartActionsMenu`）。
  - `AskAiAgentMenuItem` 另外渲染「分析性能」（查询性能分析的入口）：看 `adapter/perf.ts` 的 `usePerfHost()`（宿主 `PerfBridge` 在平台管理员 / 空间编辑者时才登记），与「问 AI」的宿主各自独立；点了调 `perfFor({ chartUuid, dashboardUuid })`，没有记下的请求时 `disabled`，数据应用不渲染。升级时除了上面的 props 要不变，还要核对三处使用点仍然渲染它：`ChartActionsMenu`（已保存图表的操作菜单）、`DashboardHeader`（看板页头菜单）、`DashboardChartTile` 的 `mobileMenuItems`（图块菜单；桌面布局的图块头部本来就没有菜单项，桌面上的图块从页头的甘特进）。`frontend/scripts/perf-smoke.mjs` 覆盖前两处。
- `useUiStrings` 使用 override 接入宿主语言，而非上游的默认英文 resolver；保留原生公开键及 `{token}` 插值，由语言包覆盖筛选、日期、图块和菜单文案。`adapter/native-ui.test.ts` 对照完整原生键表核对双语及 token，升级新增键必须补译文。
- 请求的边界：`lightdashApi` 的每个地址模板在 `adapter/api/registry.ts` 分类；地址不是字面量的调用点登记在 `NON_LITERAL_URL_SITES`，绕开 `lightdashApi` 直接 `fetch` 的地方登记在 `DIRECT_FETCH_SITES`，两张表都由守护测试逐个核对。

## 包替身（tsconfig paths，不安装真包）

- `@sentry/react`、`rudder-sdk-js`：不向第三方发送任何数据（出站访问策略）。
- `@shopify/react-web-worker`：Next 没有它的构建插件，改为主线程执行。
- `@tanstack/react-query-devtools`：内部依赖的 react-query 在本工程解析到宿主 v5，渲染为空。
- `react-leaflet`：3.0 起是 Hippocratic-2.1（带用途限制），和社区版 AGPL-3.0 不兼容（#249）。换成直接基于 `leaflet` 的同名小封装，只实现地图（`components/SimpleMap/`）用到的组件和 hook；上游再用到别的，补替身，不要把真包装回来。

## npm peer 依赖

`frontend/.npmrc` 设 `legacy-peer-deps=true`：react-query v4 声明的 peer 只到 React 18，npm 无法对别名安装的包
定向 override（写别名报 EOVERRIDE、写真实包名不生效）；上游用 pnpm，peer 不匹配只警告。2026-09-23 安装预演中
放行的 peer 不匹配：`@hello-pangea/dnd@16.5.0`、`@tabler/icons-react@2.47.0`、`react-ace@9.5.0`、
`react-json-view@1.21.3`、`react-leaflet@4.2.1`（后已换成包替身）、`use-local-storage-state@17.3.0`、`@tanstack/react-query@4.36.1`
（以上为 React 18 peer）、`@mastra/schema-compat@0.11.2`（peer `ai@^4||^5`，上游装的是 6）。

## SHUZI-PATCH 清单

- `lightdash/frontend/pages/Explorer.tsx`：通过 `tools/page-opening-transform.ts` 的受控 AST 变换接入公开的 `ExploreSideBar.onExploreClick`，选择视图按用户的页面打开偏好处理。应用内页签保留上游内存路由，浏览器标签页使用宿主 `/explore?explore=…&space=…`；返回、保存及编辑器状态不受影响（1 行 adapter import、1 行 hook 与侧栏属性接缝）。重复应用幂等，缺少接缝则明确失败，升级时核对该导航接缝。另：进入门槛从 `cannot('manage', Explore)` 改成 `cannot('view', Explore)`（1 处，带 `SHUZI-PATCH`，2026-12-14）：只读用户下钻落在这里，能看、能改查询，存图表另要 `create SavedChart`，他们没有。
- `lightdash/frontend/hooks/explorer/buildQueryArgs.ts`：数据尚未就绪的视图仅允许浏览和配置字段，不生成手动、自动或已保存图表的查询参数。依据宿主授权元数据中的就绪标记判断；后端的查询快照及权限校验仍然保留（1 行 import、1 行守卫，均带 `SHUZI-PATCH`）。
- `lightdash/frontend/components/RefreshButton.tsx`：同上，运行按钮与运行快捷键同时检查数据就绪状态；页面提示用户完成数据准备、重新发布并刷新页面。字段配置仍可使用（1 行 import、查询 hook 取 explore、运行条件，均带 `SHUZI-PATCH`）。

（上游文件里每一处 `SHUZI-PATCH` 都必须登记在这里，守护测试会核对。）

- `lightdash/frontend/components/common/modal/DashboardExportModal.tsx`（标准 Office 遗留 e，2026-11-15）：导出格式多一个「PPT」（值 `pptx`，适配层 `PPTX_FORMAT`：精简看板页里逐个图块截图，一页一个图块 + 标题，先复查导出权限，经下载中心），两处 `exportType !== IMAGE` 的表格选项条件把 PPT 也排除（选项 1 行 + 条件 2 处，均带 `SHUZI-PATCH`）。升级时核对格式选项和这两处条件还在。

- `lightdash/frontend/components/Explorer/ExploreTree/TableTree/Tree/TreeSingleNode.tsx`（指标中心 P0，2026-11-22）：字段名后面渲染适配层 `MetricBadge`（`adapter/metric-badge.tsx`，import 1 行 + 组件 1 处，均带 `SHUZI-PATCH`）：已认证的度量一个小勾、待复核黄点、已废弃灰点，点了在新页签打开指标详情。数据是 `/schema` 成员上的 `metric`，`cube/explore.ts` 挂在字段的 `shuziMetric` 上。这个文件也经 i18n 机械变换，升级时核对这两处还在。
- `lightdash/frontend/components/Explorer/ExploreTree/TableTree/Tree/utils.ts`（同义词，2026-11-27）：字段树搜索（`getSearchResults` 的 Fuse）多一个键 `1.shuziSynonyms`——模型里给成员写的同义词（`meta.synonyms`，`/schema` 成员上的 `synonyms`），`cube/explore.ts` 挂在字段的 `shuziSynonyms` 上，搜“营收”能找到显示名叫“收入”的度量（1 处改动，带 `SHUZI-PATCH`）。升级时核对 `keys` 这一行还在。
- `lightdash/frontend/components/Explorer/ExploreTree/TableTree/Virtualization/VirtualMissingField.tsx`（版本管理 P4）：找不到的字段图标从黄（`yellow.9`）换成红（`red.7`），“移除”旁加适配层 `MissingFieldFix`（import 1 行 + 组件 1 处，均带 `SHUZI-PATCH`）：已保存的图表上按报表编号 + 字段在问题清单里找到那一条，给“修复”（宿主 `FixDialog`）；找不到就不出按钮。这个文件也经 i18n 机械变换，升级时核对这三处还在。

- `lightdash/frontend/hooks/useExplore.tsx`：单个授权 Explore 的 React Query 键加入宿主语言；会话缓存保留授权后的原始元数据，语言切换在适配层重建显示标签，查询、字段 ID 与保存草稿不清空。切换到任意注册语言时临时沿用同项目/同Explore缓存，避免等待显示元数据时卸载编辑器。
- `lightdash/frontend/hooks/useExplores.tsx`：Explore 列表缓存键加入宿主语言，同上。
- `lightdash/frontend/api.ts`：`lightdashApi`、`lightdashApiStream` 开头转交 `@/lightdash/adapter/api/router`，原实现保留在后面但不再执行（改动最小，升级合并时最不易冲突）。
- `lightdash/common/utils/formatting.ts`：`applyDefaultFormat`、`applyCustomFormat`、`formatValueWithExpression` 入口各插一段——值是十进制字符串时交给 `adapter/format/decimal.ts`（`Intl.NumberFormat` 的字符串路径，截断不进位，与宿主 `lib/format.ts` 同一规则），上游原逻辑不动。自定义表达式只在值转成 float 会变样时才退回十进制默认格式。升级时三方合并若冲突，保留这 4 处插入（1 行 import + 3 段，均带 `SHUZI-PATCH` 行尾标记）。另有中文数字缩写的 3 处同样带标记：`isChineseCompact` 的 import 1 行、`applyCompact` 里中文「自动」分支（与英文自动共用一段，按 `Compact.AUTO_ZH` 换单位表）、`hasDynamicCompact` 里的中文守卫（百 = 10²、万 = 10⁴ 这类数量级不是 3 的倍数，逗号缩放的格式表达式表示不了，必须走结构化路径），见下一条。另：`applyCustomFormat` 入口先过 `adapter/format/units.ts` 的 `localUnits`（import 1 行 + 调用 1 行，带 `SHUZI-PATCH`）：界面不是中文时把万 / 亿换成 K / M / B、小数位至少 2、「元」换成前缀 CN¥（仍是数字格式）、常见单位换成英文写法，只改显示、不改存下的格式。
- `lightdash/common/utils/formatting.test.ts`：`convert numbers` 里"数值字符串"那一条的期望值由 `'foo 12,345.124 bar'`（四舍五入到 3 位）改为 `'foo 12,345.123 bar'`（十进制字符串没给小数位时最多 3 位、截断不进位，2026-10-30；之前是保留全部有效小数）——上一条补丁有意改变的行为；同一用例里对 JS number 的断言不受影响。
- `lightdash/common/pivot/pivotQueryResults.ts`：`toFiniteNumber` 开头插一行——十进制字符串原样返回。列合计 / 行合计只用于显示（`formatItemValue`），转成 float 会让 18 位金额的合计变样（1a-2 烟测抓到：页脚显示成另一个数）。
- `lightdash/frontend/components/Explorer/ChartGallery/useChartTypeOptions.tsx`：返回的 `options` 去掉地图。地图的底图瓦片来自 openstreetmap / arcgis，或经上游后端的瓦片代理（本系统没有），选了就会发外部请求或加载失败（1b-3）。
- `lightdash/frontend/components/CustomVisualization/index.tsx`（各处带 `SHUZI-PATCH`）：Vega 嵌入固定选项——不加载外部资源的 `loader`（文件内常量 + 1 行）、不渲染 `image` 的提示框（实现在 `adapter/shims/vegaTooltip.ts`）、`renderer: 'canvas'`；规格里的 `usermeta` 去掉；合并配置时固定 `events.globalCursor: false`、`events.bind: 'none'`（规格里定义的输入控件不生成，vega-lite 的 `bind: "legend"` / `"scales"` 不受影响）；外层 div 加类 `shuzi-vega-no-cursor`（样式在 `app/globals.css`，光标固定为默认）；合并配置处套一层 `resolveCssVars`（`adapter/shims/vegaColors.ts`：canvas 不认 `var()`，渲染前换成当前主题的计算色）。守护：`adapter/shims/customVisualization.test.ts`、`scripts/assistant-chart-smoke.mjs`。
- `lightdash/formula/codegen/dialects.ts`：`DUCKDB_CONFIG` 加 `generateDivision`，除法输出 `shuzi_div(a, b)`（后端 `cube_gateway/postprocess.py` 注册的精确除法宏）。DuckDB 里凡涉及 DECIMAL 的除法都走浮点，公式 `金额 / 10000` 会让 18 位金额变样（1b-2）。本系统的 DuckDB 方言只用于结果集后处理，不影响别的方言。
- `lightdash/frontend/components/common/Filters/FilterInputs/FilterNumberInput.tsx`：`parseNumberInput` 导出（供测试），匹配到的数字原样返回十进制字符串，不再 `parseInt` / `parseFloat`——金额筛选值经 float 会变成另一个数发给 Cube（1a-2 终审 I4）。适配层 `cube/query.ts` 本来就把筛选值原样转成字符串。
- `lightdash/frontend/components/DashboardTiles/AddTileButton.tsx`："添加图块"菜单不出 Loom 视频（`showLoom` 恒为 false，1 行）。Loom 图块嵌入 loom.com 的 iframe，违反不发外部请求；后端保存时也拒收 `loom` 图块（1c 终审 I3）。
- `lightdash/frontend/components/DashboardTiles/DashboardMarkdownTile.tsx`：看板 Markdown 图块渲染前经 `adapter/shims/markdown.ts` 的 `sanitizeMarkdown`（rehype-sanitize + 去掉自动外部请求的属性；import 1 行 + 插件 1 处）。@uiw/react-markdown-preview 默认带 rehype-raw、不清洗：看板 Markdown 图块写一个 srcdoc iframe，脚本与父页同源、能读 localStorage 的 token，有编辑权的人就能接管打开看板的人的账号；外部图片与 url() 样式违反不发外部请求（1c 终审 C1）。守护测试核对每个值 import 了这两个包的上游文件都用了它。
- `lightdash/frontend/components/DashboardTiles/TileForms/MarkdownTileForm.tsx`：Markdown 图块编辑框的预览（MDEditor 的 `previewOptions`），同上条。 另：标题输入框换成同一个标题编辑器（没有原标题、不能隐藏；隐藏边框时整个禁用），2 处插入，带 `SHUZI-PATCH` 标记。
- `lightdash/frontend/hooks/toaster/useToaster.tsx`：提示框副标题按 Markdown 渲染，内容来自错误消息（可含用户写的名称、标签），同上。另：`showToastApiError` 把 `apiError` 连同其余属性一起展开给 `showToast`，后者再原样交给 Mantine 通知，落到 DOM 上报 "React does not recognize the `apiError` prop"（看板导出失败时的提示框抓到）——展开前先把它拿掉（3 处，带 `SHUZI-PATCH`）。另（报表里的提示要和系统别处一样，出错的一条不能挂一分钟不走）：`showToast` 开头一行转交宿主的 sonner（`adapter/shims/toast.ts`，副标题里的 Mantine 组件——错误详情、多条错误——换成文字，出错的停 8 秒），下面的 Mantine 实现保留不执行；`renderGroupedErrors` 里两处 `notifications.hide` 换成 `dismissHostToast`（import 1 行 + 3 处，均带 `SHUZI-PATCH`）。升级时核对 `showToast` 的参数（`key` / `subtitle` / `action` / `autoClose` / `loading` / `onClose`）没改名。
- `lightdash/frontend/hooks/toaster/MultipleToastBody.tsx`：合并提示框（两处），同上。
- `lightdash/frontend/components/Explorer/ExplorerHeader/QueryWarnings.tsx`：查询警告，同上。
- `lightdash/frontend/components/Explorer/ExploreTree/TableTree/ItemDetailPreview.tsx`：字段说明（已 skipHtml，但 Markdown 图片语法仍会加载外部图片），同上。
- `lightdash/frontend/components/common/Table/RichTextCell.tsx`：富文本单元格：上游已清洗，但它的方案放行 style，`url()` 会发外部请求；换成 `sanitizeMarkdown(上游方案)`，方案不变、再去掉外部加载。
- `lightdash/frontend/components/Explorer/ExploreTree/TableTree/Tree/TreeSingleNodeActions.tsx`：字段「…」菜单（字段树和已选字段共用）给模型里原有的数值指标、日期 / 数字维度加一项「Edit format」（JSX 注释 + 一个 `Menu.Item` + 2 处 import 各加一个名字，均带 `SHUZI-PATCH` 标记）。打开的是结果列头菜单同一个 `FormatModal`，格式存为查询的 `metricOverrides` / `dimensionOverrides`、随图表保存，不改语义模型——上游只在结果表格列头给这个入口，而我们的使用方式是先在字段上调好格式。升级时三方合并若冲突，保留这一处插入。
- `lightdash/common/types/field.ts`：中文数字缩写（百 / 千 / 万 / 百万 / 千万 / 亿 / 万亿，加一个「自动（百、千、万、百万、亿）」：按量级取最大的一档，千万、万亿只作固定单位可选）——`Compact` 枚举加 8 个值（`autoZh` / `bai` / `qian` / `wan` / `baiwan` / `qianwan` / `yi` / `wanyi`）、`CompactConfigMap` 加 8 项、导出 `ChineseCompacts` / `isChineseCompact`、`getCompactOptionsForFormatType` 在数字 / 货币里把中文单位接在英文单位后面。英文的 K / M / B / T 原样保留，用户按场景选。后缀是中文，选项标签直接写中文单位名（没有翻译条目时原样显示，本来就是中文）。十进制字符串走 `adapter/format/decimal.ts` 里同一张单位表。
- `lightdash/frontend/components/VisualizationConfigs/BigNumberConfig/common/index.ts`：大数字卡片的「缩写」下拉里这份写死的单位列表接上中文单位（`Compact.AUTO_ZH` 与 `ChineseCompacts`，import 1 处 + 列表 2 行，均带 `SHUZI-PATCH` 标记）。
- `lightdash/frontend/hooks/usePieChartConfig.ts`：饼图每个分组的数值上游先 `Number()` 再按分组名求和，再拿这个 float 去格式化（数据标签和提示框都用 `meta.value.formatted`）。分组只有一行时没有求和可言，改用那一行的十进制原值字符串（`adapter/shims/pieTooltip.ts` 的 `pieValueForFormat`，import 1 行 + 调用 1 行，带 `SHUZI-PATCH`）；同名多行才沿用求和值。
- `lightdash/frontend/hooks/echarts/useEchartsPieConfig.ts`：饼图提示框里的金额改取数据点上 `meta.value.formatted`（`adapter/shims/pieTooltip.ts` 的 `pieTooltipValue`，import 1 行 + 调用处改写，带 `SHUZI-PATCH`）。上游提示框用 ECharts 给的 `Number` 去格式化，超过 15 位有效数字的金额会变样（21 位的 123456789012345678.129 显示成 …680.00）；同文件的数据标签用的本来就是 `meta.value.formatted`。
- `lightdash/frontend/components/Explorer/SavedChartsHeader/index.tsx`：编辑图表时"有没保存的修改"交给宿主（`adapter/unsaved.ts`），宿主据此在关页签、返回目录时弹应用内确认框（`components/use-unsaved-guard.ts`）；**切页签不问**：编辑器挂在页签保活里（`components/keep-alive.tsx`），草稿原样留着。`useReportUnsaved` 把结果交给承载它的外壳（`ReportDirtyContext`），每个编辑器报给自己的页签。**判定不直接用上游的 `hasUnsavedChanges`**：它拿已保存配置和编辑器当前状态逐字段比，而编辑器一进编辑状态就会补全默认值（排序、`conditionalFormattings: {}`、饼图 / 数值卡片的默认字段……），配置不全的图表（脚本写入的、老版本保存的、上游升级新增了默认字段的）什么都没改就被判成有修改，切页签时误弹提示。改用 `useSettledUnsaved`：基准是"编辑器初始化完成后的状态"，用户第一次操作（按下鼠标 / 敲键盘）之前基准跟着编辑器走，之后冻结，之后的改动才算。上游自己的浏览器关闭提示（`beforeunload`）和路由拦截（`useBlocker`）也改用这个判定；**保存按钮是否可用仍用上游的 `hasUnsavedChanges`**（配置不全的图表允许直接保存一次，把补全后的配置存下来）。8 处插入，均带 `SHUZI-PATCH` 标记。升级时三方合并若冲突，保留这些插入。 **报表顶栏合成一行**：标题前渲染 `adapter/report-header.tsx` 的 `ReportHeaderStart`、操作区前渲染 `ReportHeaderEnd`，宿主经 `ReportHeaderProvider` 把「返回」、访问日志、草稿条放进页头（import 1 行 + 两处插槽，另带 `SHUZI-PATCH`；没有宿主提供时不渲染）。
- `lightdash/frontend/pages/Dashboard.tsx`：同上，编辑看板时 `isEditMode` 且图块 / 筛选 / 页签 / 自定义指标任一有改动即报"有未保存修改"（与上游 `useBlocker` 的判据一致）。
- `lightdash/frontend/components/common/SuggestionList/generateSuggestion.ts`：公式编辑器输入 `@` / `#` 弹出的补全弹层（tippy）原来挂在 `document.body`，而我们把报表层样式限定在 `.lightdash-root` 里，弹层在容器外就没有背景、边框和布局，几行字叠在公式框里。`appendTo` 改成编辑器所在的 `.lightdash-root`（找不到才退回 `body`），1 处改动、带 `SHUZI-PATCH` 标记。升级时三方合并若冲突，保留这一处。
- `lightdash/frontend/features/tableCalculation/components/TableCalculationModal.tsx`：弹窗标题栏（展开 / 收起按钮旁）加一个「查看文档」图标，新标签页打开应用内帮助文档 `/docs?p=explore/table-calculations`（`IconBook` 的 import 1 个名字 + `headerActions` 里一个 `ActionIcon`，均带 `SHUZI-PATCH` 标记；提示文字走翻译目录 `docs_table_calculations`）。官方文档站从产品里的入口进，我们的帮助文档也该在写表计算的地方够得着。升级时三方合并若冲突，保留这一处。
- `lightdash/frontend/components/DashboardTiles/TileBase/index.tsx`：看板图块标题样式。上游图块标题固定 16px / 600、只有「隐藏标题」一个开关；这里读 `tile.properties.titleStyle`（字号 / 字体 / 字重 / 斜体 / 下划线 / 颜色 / 对齐，兼容上一版的 `titleSize`），行内样式写在标题文字上、字号同时写在标题栏容器上（标题的 `font-size: inherit`，栏高 `1lh` 随之变）；覆盖标题里的 `{title}` 换成原标题（`chartName`）；编辑图表图块的 `onConfirm` 多收一个样式存回 `properties.titleStyle`，并把原标题传给编辑弹窗（9 处插入，均带 `SHUZI-PATCH`）。样式的校验、默认值、`{title}` 替换都在 `adapter/tile-title.ts`（有测试）：文档里读到认不出的字段逐个丢掉。
- `lightdash/frontend/components/DashboardTiles/TileBase/TileBase.module.css`：标题默认 14px / 1.4 行高、标题下间距 6px，与 TileBase 的 12px 内边距一起提高看板内容密度。自定义字号仍通过 `1lh` 增高；全宽内容的负边距同步到 12px，透明图块不加负边距。精简标题同样继承字号，隐藏标题与操作区条件不变。升级时核对标题区域、全宽和透明图块的几何关系。
- `lightdash/frontend/components/DashboardTiles/TileForms/ChartUpdateModal.tsx`：编辑图表图块内容的弹窗里，原来的「标题输入框 + 没有文字的眼睛图标」整块换成 `adapter/tile-title-editor.tsx` 的完整标题编辑器（显示 / 隐藏、原标题或覆盖、字号、字体、字重、斜体、下划线、颜色、对齐、预览），弹窗放宽到 `lg`。
- `lightdash/frontend/components/DashboardTiles/DashboardChartTile.tsx`：「从这里继续探索」（图块菜单）。上游先 `POST /share/` 换分享短链，再 `window.open('/share/<nanoid>')`；宿主是静态导出、没有那个动态路由，适配层又把 `/share` 登记为不支持，点了只会得到一个未处理的拒绝（控制台里一个空的 `{}`）。改成调 `adapter/explore-from-here.ts` 的 `useExploreFromHere()`：把图表当前的查询状态交接给按用户偏好打开的「取数」页面（应用内页签用 sessionStorage；浏览器标签页用按账户隔离、10 分钟过期且接收后清理的 localStorage 交接，地址只带交接 id，见 `adapter/explore-handoff.ts`），不请求任何接口（1 行 import、1 行 hook、`handleCreateShareUrl` 的函数体，均带 `SHUZI-PATCH` 标记）。`/share` 短链接口本身仍是「不支持」（复制分享链接给别人，对应的是宿主页签自己的地址）。升级时三方合并若冲突，保留这几处。；另（版本管理 P4）错误分支 `SuboptimalState` 的 `description` 换成适配层 `MissingFieldNotice`（import 1 行 + 组件 1 处）：适配层取数时找不到字段（`FieldNotFoundError`，`data.fieldId`）就显示“『字段』在模型里找不到”、改名建议和“修复”（宿主 `FixDialog`），别的错误原样显示上游的文字。升级时核对错误分支的结构。
- `lightdash/frontend/components/ExploreFromHereButton/index.tsx`：同上，已保存图表页上的「从这里继续探索」按钮（原来 `navigate('/share/<nanoid>')`）。
- `lightdash/frontend/components/MetricQueryData/UnderlyingDataModal.tsx`：同上，「查看底层数据」弹窗里的「从这里继续探索」（原来 `navigate('/share/<nanoid>')`；没有接口调用了，"正在创建"的加载状态恒为 false）。
- `lightdash/frontend/hooks/useContextMenuPermissions.ts`（下钻给只读用户，2026-12-14）：上游把图上的「下钻」挂在 `manage Explore` 上（= 能编辑），我们只要 `view Explore`——下钻只是带着被点那格的值另发一条查询，数据权限（行权限、访问组、脱敏、空间隔离）全在后端照常收。这里是 `canDrillInto`（看板图块 / 数值卡 / 饼图 / 漏斗 / 透视表都读它），1 行、带 `SHUZI-PATCH`。下面 4 个文件同一件事；`pages/Explorer.tsx` 的进入门槛也改成 `view`（见那一条）。升级时核对这几处还在，上游新加的下钻入口照此改。
- `lightdash/frontend/components/SimpleTable/CellContextMenu.tsx`：同上，表格单元格菜单里的下钻 `I="view"`（1 处，带 `SHUZI-PATCH`）。
- `lightdash/frontend/components/SimpleTable/DashboardCellContextMenu.tsx`：同上，看板表格图块（1 处）。
- `lightdash/frontend/components/Explorer/ResultsCard/CellContextMenu.tsx`：同上，取数页结果表（1 处）。
- `lightdash/frontend/components/SimpleMap/MapContextMenu.tsx`：同上，地图（1 处）。
- `lightdash/frontend/components/MetricQueryData/DrillDownModal.tsx`：下钻弹窗的「在新页签打开」原来是 `<a target="_blank" href="/projects/…/tables/…">`，宿主没有这个路由（新页签 404）。换成和「继续探索」同一条路（`adapter/explore-from-here.ts`：交接图表状态、按用户偏好打开取数页）；嵌入场景的 `onExplore` 分支不动（import 1 行 + 回调 1 段 + 按钮 1 处，均带 `SHUZI-PATCH`）。
- `lightdash/frontend/components/common/ShareShortLinkButton/index.tsx`：看板 / 已保存图表 / 取数页头部的「复制分享链接」。上游 `POST /share/` 换短链，后端没有这个接口（适配层登记为不支持），点了复制不到任何东西。改成 `adapter/share-link.ts` 的 `shareLinkFor()`：已保存的图表 / 看板复制宿主里的 `/reports?file=ID&space=空间ID`（**带空间**：当前空间只是浏览器偏好，不带的话别人打开就是「不存在」；接收端由 `components/space-link-gate.tsx` 处理，见 `lib/space-link.ts`），取数页没保存的状态没有可复制的地址，按钮不显示（1 行 import、替换 `useCreateShareMutation` 的几行、1 处提前返回，均带 `SHUZI-PATCH` 标记）。只读外壳（`adapter/read-only.tsx`，AI 工作台的报表页签）里也不显示：上游按导出能力显示这个按钮，只读外壳要留着刷新 / 导出，所以单独看 `useReportReadOnly()`（再 1 行 import、1 行 hook，提前返回多一个条件）。升级时三方合并若冲突，保留这几处。
- `lightdash/frontend/features/explorer/store/explorerSlice.ts`：`setPivotRows`——没透视的表格只按 `tableConfig.columnOrder` 排列（`getDataAndColumns`），上游的「行」拖动只写 `pivotConfig.rows`（那份顺序只有透视表用），面板换了顺序、表格不动，保存后两份顺序各存一份。改成没透视时把拖动后的维度顺序填回 columnOrder 里它们原来占的位置（`adapter/table-column-order.ts`，指标原地不动；列顺序为空时按查询字段的默认顺序补齐），并且不再单独存 rows；透视时照上游（1 行 import + reducer 开头一段，均带 `SHUZI-PATCH` 标记）。升级时三方合并若冲突，保留这几处。
- `lightdash/frontend/hooks/tableVisualization/pivotRows.ts`：同上，`resolvePivotRowFieldIds` 在没透视时忽略存过的 rows、按列顺序推「行」——旧图表里那份过期的行顺序不再让面板和表格两样（1 行，带 `SHUZI-PATCH`）。
- `lightdash/frontend/components/VisualizationConfigs/TableConfigPanel/GeneralSettings.tsx`：表格配置栏「指标」也能上下拖动排序。上游指标列表 `disableReorder`、只有透视时能拖到「行」的值字段可拖；改为都能拖、能排序，同一列表内的拖动写 `tableConfig.columnOrder`（`adapter/table-column-order.ts` 的 `moveMetric`，只在指标占的格子里换，维度原地不动；表格与透视表都按 columnOrder 排）。用 `useExplorerDispatch` 发 `setColumnOrder`——配置栏里别的组件（如 `ColorPaletteSection`）也是这么做的；这些表格页签只在取数编辑器里渲染（3 行 import、1 行 hook、`onDragEnd` 一个分支与依赖、指标列表两项属性，均带 `SHUZI-PATCH`）。升级时三方合并若冲突，保留这几处。
- `lightdash/common/types/savedCharts.ts`：表格展示配置增加可选 `fontSize`，沿原有展示配置透传保存，不改变取数或后端契约。
- `lightdash/frontend/hooks/tableVisualization/useTableConfig.ts`：整体字号接入初始状态、setter 和保存白名单；`adapter/table-display.ts` 校验 10–20px，默认 12px，并推导统一行高与留白。
- `lightdash/frontend/components/SimpleTable/index.tsx`：编辑时图表里这张表（不透视的那条路）的列头也能拖动调整列顺序：列带上 `draggable`、`onColumnOrderChange` 发 `explorerActions.setColumnOrder`，和「结果」表拖列头、「配置 → 指标」拖把手改的是同一份 `tableConfig.columnOrder`；用 `ReactReduxContext` 判断有没有取数页的 store，看板、内嵌图没有就不给拖（2 行 import、一段 hook 与列、`Table` 两项属性，均带 `SHUZI-PATCH`）。另外：普通表与透视表共用 `adapter/table-display-context.tsx` 的字号与几何；没有结果合计时移除底部空白。字号控件通过 GeneralSettings 的 `adapter/table-display-editor.tsx` 接入，支持键盘暂存输入并保存到图表。
- `lightdash/frontend/components/common/Table/index.tsx`：普通表容器挂接 adapter 的局部样式类和 CSS 变量，文字、数字、表头、合计统一字号；不改变条件格式或虚拟占位行。
- `lightdash/frontend/components/common/Table/ScrollableTable/TableBody.tsx`：行高估算和骨架随字号更新，字号变化清空测量缓存；保留真实行高测量、合并重复行与增量加载行为。
- `lightdash/frontend/components/common/Table/TablePagination/index.tsx`：没有分页和结果合计时不渲染空的页脚容器，避免占用看板表格高度。
- `lightdash/frontend/components/common/PivotTable/index.tsx`：透视表估算与测量使用同一行高，字号变化重新测量；真实行带虚拟索引，不给虚拟占位行套字体密度。
- `lightdash/frontend/components/common/LightTable/index.tsx`：透视表单元格应用同一字号与行高，两处 sticky 偏移按动态行高计算，防止多层表头重叠。
- `lightdash/frontend/components/Explorer/VisualizationCard/VisualizationConfig.tsx`：图表配置栏的滚动条 `type` 由 `hover` 改为 `auto`，内容底部留 96px 空白。嵌在宿主页里（上面还有文件目录条和标题）高度不够，「结果」等设置落在下面、滚动条又只在悬停时出现，用户以为被收起了；滚到底时最后一项（合并重复行值）又贴着页面底边（2 处，带 `SHUZI-PATCH`）。
- `lightdash/frontend/components/ExportResults/index.tsx`：图表结果导出（CSV / Excel）拿到文件地址后不再造 `<a download>` 直接存到浏览器，改交 `adapter/export/downloads.ts` 的 `saveExport` 进宿主下载中心——平台里所有下载都先进下载中心、留一份历史（2026-10-09 用户要求）。import 1 行 + 替换 1 段，均带 `SHUZI-PATCH`。
- `lightdash/frontend/hooks/dashboard/useDashboard.ts`：看板导出（PNG / CSV / Excel zip）同上。只改下载那一段；看板预览拿同一个图片地址去显示，不受影响。import 1 行 + 替换 1 段，均带 `SHUZI-PATCH`。
- `lightdash/frontend/components/common/ChartDownload/chartDownloadUtils.ts`：图表另存为图片 / JSON / PDF 同上——`downloadImage`、`downloadImageUrl`、`downloadJson` 的存盘段和 `downloadPdf` 的 `doc.save` 换成 `saveExport`（PDF 用 `doc.output('blob')`）。`downloadImageUrl` 原来自己 `fetch` 取图，现在读取在适配层，这个文件也就从 `DIRECT_FETCH_SITES` 里去掉了。import 1 行 + 4 处，均带 `SHUZI-PATCH`。
- `lightdash/frontend/components/Explorer/ExplorerHeader/index.tsx`：取数 / 编辑图表的头部、「运行查询」前面加撤销 / 重做 / 动作列表（`adapter/history.tsx` 的 `ExplorerHistoryControls`）。记的是正在编辑的图表版本，撤销经上游的 `reset` 只换这一块（import 1 行、渲染 1 行）。
- `lightdash/frontend/components/common/Dashboard/DashboardHeader.tsx`：编辑看板时「添加图块」前面同上（`DashboardHistoryControls`，记图块、筛选、页签；import 1 行、渲染 1 行）。 另：**报表顶栏合成一行**，标题前 `ReportHeaderStart`、查看模式操作区前 `ReportHeaderEnd`（`adapter/report-header.tsx`，import 1 行 + 两处插槽，均带 `SHUZI-PATCH`）。

- `lightdash/frontend/hooks/leaflet/useLeafletMapConfig.ts`（区域地图只内置美国底图）：`getGeoJsonUrl` 的内置分支换成 `adapter/map-basemap.ts` 的 `builtinGeoJsonUrl`——只有美国给 `/geojson/us-states.geojson`，「世界」「欧洲」给 null（世界底图的国界画法没定，`public/geojson/countries.geojson` 不内置；别的地区用「自定义区域」）。import 1 行 + 1 行，均带 `SHUZI-PATCH`。散点地图的在线瓦片不动。升级时核对 `getGeoJsonUrl` 还在。
- `lightdash/frontend/components/SimpleMap/index.tsx`：同上，存成「世界」（或没存地区、按上游默认当世界）的老区域地图不去取已经没有的底图，画一句提示：底图已不再提供，把「地图区域」改成美国或用「自定义区域」（`retiredBasemap` + `basemapText`，import 1 行 + `!mapConfig` 之后一段，均带 `SHUZI-PATCH`）。
- `lightdash/frontend/components/VisualizationConfigs/MapConfig/MapLayoutConfig.tsx`：同上，「地图区域」去掉「世界」选项；关掉「自定义区域」、把地图类型换成区域地图时落到美国（`DEFAULT_REGION`），老图表的「世界」在下拉里显示为空（import 1 行 + 3 处，带 `SHUZI-PATCH`；删掉的选项那一行没有标记）。这个文件也经 i18n 机械变换。
- `lightdash/frontend/hooks/useTimeAgo.ts`：图表 / 看板页头「最后编辑 …」等处的相对时间。上游 `formatDistanceToNow` 不带语言包，任何界面语言都显示“12 minutes ago”；换成 `adapter/i18n.tsx` 的 `biTimeAgo`（宿主 `formatRelative`，八语种），并订阅界面语言（`useBiLocale`）切换后跟着变（import 1 行 + 3 处，均带 `SHUZI-PATCH`）。升级时核对 hook 的形状没变。

## 已知的上游开发期警告（适配层过滤，不是 SHUZI-PATCH）

上游在 React 19 **开发模式**下有 6 条警告（前 4 条常驻，后 2 条在特定操作下出现）（注意：守护测试把本文件里「SHUZI-PATCH 清单」标题之后所有以反引号开头的列表项都当补丁登记，所以这一节的列表项不能以反引号开头），都是上游自己的写法问题、不影响功能，生产构建里 React 不发。每次开着 `make dev`
打开看板，Next 的提示徽标会一直亮着红色的 "4 Issues"，真正的新问题反而被淹没：

- 一条是 `forwardRef` 的渲染函数只接了一个参数（`frontend/components/SortButton/Sorting.tsx`，**模块加载时**就报）。
- 一条是 `isInDashboard` / `$shouldExpand` 这两个内部属性被 `{...props}` 展开到 DOM 层（`SimpleChart`、`SimplePieChart` 等把 props 展开到 `EChartsReact`），
  React 报"不认识这个属性"，`$shouldExpand` 还多报一条"无效属性名"。

- 还有两条：`SaveChartButton` 把 Mantine 的选择器样式写进了 DOM `style`（`Unsupported style property`，打开 Explorer 就出现）；图表悬停时上游自定义的
  "淡化其他系列"动作（`chartSeriesFocus.ts`）在个别元素上 `useState` 找不到状态（`State lightdash-muted-series not exists.`，zrender 只在开发模式下打，**没能稳定复现**，
  按消息精确过滤，效果上只是那个元素没被淡化）。

没有给这些上游文件打补丁（要登记、每次升级都可能冲突，只为几行开发期提示不划算），而是在适配层
`adapter/shell/upstreamWarnings.ts` 里按**消息和属性名精确匹配**过滤：只丢这 4 条，别的 React 警告 / 报错原样放行；
生产环境不装。`installUpstreamWarningFilter.ts` 被 `shell/pages.tsx` **最先** import——`forwardRef` 那条是上游模块加载时就报的，晚装就拦不住。

升级时若上游修了某一条，对应的匹配分支成了死代码，可以删；新出现的同类警告不会被吞，会照常显示。

- `lightdash/frontend/components/common/Filters/FilterInputs/FilterStringAutoComplete.tsx`（参数维度只能选预算好的几档）：维度的 `filterAutocomplete` 是上游的固定值且 `fetchFromWarehouse: false`（适配层由模型里维度 `meta.filter_values` 生成，`adapter/cube/explore.ts`）时，筛选值只能从这几个里选——`shouldCreate` 关掉不许手填新值，`handleChange` 把粘贴 / 遗留的不在清单里的值丢掉（`closedValues` 一行 + 三处使用，均带 `SHUZI-PATCH`）。没定可选值的维度行为与上游相同。升级时核对 `shouldCreate` 与 `handleChange` 还在。
- `lightdash/frontend/hooks/echarts/useEchartsCartesianConfig.ts`（底部时间轴）：上游「可滚动图表」只为类目轴设计，按行号给 `startValue / endValue` 并锁死窗口宽度；日期轴上行号被当成 1970 年的时间戳，图打开是空的、日期标签挤成一团。改由适配层 `adapter/data-zoom.ts` 的 `zoomWindow` 给窗口：类目轴与上游相同，日期 / 数值轴按百分比给初始窗口、不锁宽度（两端可拖、窗口可缩放）。import 1 行 + dataZoom 配置 1 行，均带 `SHUZI-PATCH`。升级时核对 dataZoom 那段还在。
- `lightdash/frontend/components/VisualizationConfigs/ChartConfigPanel/Axes/AxesLabelSections.tsx`（同上）：「可滚动图表」开关原来只在类目横轴时出现，日期横轴也给出（条件 1 行，带 `SHUZI-PATCH`）。
