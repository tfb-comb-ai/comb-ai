# AI Elements 来源说明

本目录的 `*.tsx`（`conversation`、`message`、`prompt-input`、`reasoning`、`tool`、`loader`、`shimmer`、`code-block`）
是从 Vercel AI Elements 注册库拷进来的源码，拷入后项目自己维护：

- 来源：<https://registry.ai-sdk.dev/{name}.json>（shadcn 注册库格式），拷入日期 2026-10-18
- 许可证：Apache License 2.0，Copyright 2023 Vercel, Inc.（<https://github.com/vercel/ai-elements/blob/main/LICENSE>）
- 同时拷入了注册库依赖的两个 shadcn 组件：`components/ui/hover-card.tsx`、`components/ui/button-group.tsx`

**没有用 shadcn CLI 直接安装**：它会覆盖 12 个已被本项目定制过的 `components/ui/*`
（button、dialog、select、input-group 等）。这里只新增文件、不覆盖任何已有文件。

## 相对注册库原文的改动

- `ui/button-group.tsx`、`ui/hover-card.tsx`：`cn` 从 `@/lib/utils` 取（注册库写的是 `from "cn"`），`Separator` 取本项目的 `@/components/ui/separator`
- `reasoning.tsx`：不再把整份 `props` 同时展开到 `Streamdown`（`dir` 类型对不上，且它们本来就展开在外层了）
- `tool.tsx`：状态徽标、“Parameters”、“Error / Result” 改用 `lib/assistant/text.ts` 的译文（`ToolHeader` 订阅语言变化）
- `tool.tsx`：去掉两处 `@ts-expect-error`（项目用的 `ai@6` 已有 `approval-requested` 状态）

需要和上游对齐时，重新取注册库原文做三方比较，不要直接覆盖。
