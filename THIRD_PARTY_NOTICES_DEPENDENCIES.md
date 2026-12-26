# 依赖许可清单（生成物）

由 `scripts/third_party_licenses.py` 生成，**不要手改**；依赖变了重跑脚本。
复制进仓库的第三方代码、字体、图标和 Docker 基础镜像不在这里，见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)，
那里也有下面这些风险项的结论和处理办法。各包的版权声明和许可原文在各自的发行包里（`node_modules/<包>/LICENSE*`、
Python 包的 `*.dist-info/licenses/`），随依赖安装、随镜像分发。

- 前端运行时依赖（`frontend/package-lock.json` 里不是开发依赖的）：1281 个
- Python 运行时依赖（backend + assistant，不含开发工具）：135 个

## 需要注意的许可

`risk` = 和 AGPL-3.0 不兼容、没有许可证或看不懂，公开前要处理；`weak` = 弱 copyleft，可以用，但要守它的条件。

| 生态 | 包 | 版本 | 许可证 | 级别 | 已有结论 |
| --- | --- | --- | --- | --- | --- |
| Python | certifi | 2026.11.20 | MPL-2.0 | weak |  |
| Python | paramiko | 5.1.0 | LGPL-2.1-only | weak |  |
| Python | psycopg | 3.3.10 | LGPL-3.0-only | weak |  |
| Python | psycopg | 3.3.9 | LGPL-3.0-only | weak |  |
| Python | psycopg-binary | 3.3.10 | LGPL-3.0-only | weak |  |
| Python | psycopg-binary | 3.3.9 | LGPL-3.0-only | weak |  |
| Python | pymssql | 2.4.8 | LGPL-2.1-or-later | weak |  |
| npm | @img/sharp-libvips-darwin-arm64 | 1.3.5 | LGPL-3.0-or-later | weak | LGPL-3.0，Next 图片优化的可选原生依赖；静态导出不用，产物和镜像里都不带 |
| npm | @img/sharp-libvips-darwin-x64 | 1.3.5 | LGPL-3.0-or-later | weak | LGPL-3.0，Next 图片优化的可选原生依赖；静态导出不用，产物和镜像里都不带 |
| npm | @img/sharp-libvips-linux-arm | 1.3.5 | LGPL-3.0-or-later | weak | LGPL-3.0，Next 图片优化的可选原生依赖；静态导出不用，产物和镜像里都不带 |
| npm | @img/sharp-libvips-linux-arm64 | 1.3.5 | LGPL-3.0-or-later | weak | LGPL-3.0，Next 图片优化的可选原生依赖；静态导出不用，产物和镜像里都不带 |
| npm | @img/sharp-libvips-linux-ppc64 | 1.3.5 | LGPL-3.0-or-later | weak | LGPL-3.0，Next 图片优化的可选原生依赖；静态导出不用，产物和镜像里都不带 |
| npm | @img/sharp-libvips-linux-riscv64 | 1.3.5 | LGPL-3.0-or-later | weak | LGPL-3.0，Next 图片优化的可选原生依赖；静态导出不用，产物和镜像里都不带 |
| npm | @img/sharp-libvips-linux-s390x | 1.3.5 | LGPL-3.0-or-later | weak | LGPL-3.0，Next 图片优化的可选原生依赖；静态导出不用，产物和镜像里都不带 |
| npm | @img/sharp-libvips-linux-x64 | 1.3.5 | LGPL-3.0-or-later | weak | LGPL-3.0，Next 图片优化的可选原生依赖；静态导出不用，产物和镜像里都不带 |
| npm | @img/sharp-libvips-linuxmusl-arm64 | 1.3.5 | LGPL-3.0-or-later | weak | LGPL-3.0，Next 图片优化的可选原生依赖；静态导出不用，产物和镜像里都不带 |
| npm | @img/sharp-libvips-linuxmusl-x64 | 1.3.5 | LGPL-3.0-or-later | weak | LGPL-3.0，Next 图片优化的可选原生依赖；静态导出不用，产物和镜像里都不带 |
| npm | @img/sharp-wasm32 | 0.35.6 | Apache-2.0 AND LGPL-3.0-or-later AND MIT | weak | 同上 |
| npm | @img/sharp-win32-arm64 | 0.35.6 | Apache-2.0 AND LGPL-3.0-or-later | weak | 同上 |
| npm | @img/sharp-win32-ia32 | 0.35.6 | Apache-2.0 AND LGPL-3.0-or-later | weak | 同上 |
| npm | @img/sharp-win32-x64 | 0.35.6 | Apache-2.0 AND LGPL-3.0-or-later | weak | 同上 |
| npm | buffer-pipe | 0.0.3 | MPL-2.0 | weak |  |
| npm | leb128 | 0.0.5 | MPL-2.0 | weak |  |

## 前端（npm）

| 包 | 版本 | 许可证 |
| --- | --- | --- |
| @ai-sdk/gateway | 3.0.248 | Apache-2.0 |
| @ai-sdk/provider | 3.0.19 | Apache-2.0 |
| @ai-sdk/provider-utils | 4.0.69 | Apache-2.0 |
| @ai-sdk/react | 3.0.346 | Apache-2.0 |
| @antfu/install-pkg | 2.1.0 | MIT |
| @babel/code-frame | 7.29.7 | MIT |
| @babel/compat-data | 7.29.7 | MIT |
| @babel/core | 7.29.7 | MIT |
| @babel/generator | 7.29.8 | MIT |
| @babel/helper-annotate-as-pure | 7.29.7 | MIT |
| @babel/helper-compilation-targets | 7.29.7 | MIT |
| @babel/helper-create-class-features-plugin | 7.29.7 | MIT |
| @babel/helper-globals | 7.29.7 | MIT |
| @babel/helper-member-expression-to-functions | 7.29.7 | MIT |
| @babel/helper-module-imports | 7.29.7 | MIT |
| @babel/helper-module-transforms | 7.29.7 | MIT |
| @babel/helper-optimise-call-expression | 7.29.7 | MIT |
| @babel/helper-plugin-utils | 7.29.7 | MIT |
| @babel/helper-replace-supers | 7.29.7 | MIT |
| @babel/helper-skip-transparent-expression-wrappers | 7.29.7 | MIT |
| @babel/helper-string-parser | 7.29.11 | MIT |
| @babel/helper-validator-identifier | 7.29.7 | MIT |
| @babel/helper-validator-option | 7.29.7 | MIT |
| @babel/helpers | 7.29.7 | MIT |
| @babel/parser | 7.29.0 | MIT |
| @babel/parser | 7.29.9 | MIT |
| @babel/plugin-syntax-jsx | 7.29.7 | MIT |
| @babel/plugin-syntax-typescript | 7.29.7 | MIT |
| @babel/plugin-transform-modules-commonjs | 7.29.7 | MIT |
| @babel/plugin-transform-typescript | 7.29.7 | MIT |
| @babel/preset-typescript | 7.29.7 | MIT |
| @babel/runtime | 7.29.7 | MIT |
| @babel/template | 7.29.7 | MIT |
| @babel/traverse | 7.29.8 | MIT |
| @babel/types | 7.29.0 | MIT |
| @babel/types | 7.29.8 | MIT |
| @braintree/sanitize-url | 7.1.2 | MIT |
| @casl/ability | 6.8.0 | MIT |
| @casl/react | 5.0.1 | MIT |
| @chevrotain/cst-dts-gen | 13.2.0 | Apache-2.0 |
| @chevrotain/gast | 13.2.0 | Apache-2.0 |
| @chevrotain/regexp-to-ast | 13.2.0 | Apache-2.0 |
| @chevrotain/types | 13.2.0 | Apache-2.0 |
| @chevrotain/utils | 13.2.0 | Apache-2.0 |
| @codemirror/autocomplete | 6.20.3 | MIT |
| @codemirror/commands | 6.11.0 | MIT |
| @codemirror/lang-css | 6.3.1 | MIT |
| @codemirror/lang-html | 6.4.12 | MIT |
| @codemirror/lang-javascript | 6.2.5 | MIT |
| @codemirror/lang-json | 6.0.2 | MIT |
| @codemirror/lang-markdown | 6.5.2 | MIT |
| @codemirror/lang-python | 6.2.1 | MIT |
| @codemirror/lang-sql | 6.10.0 | MIT |
| @codemirror/lang-yaml | 6.1.3 | MIT |
| @codemirror/language | 6.12.4 | MIT |
| @codemirror/lint | 6.9.7 | MIT |
| @codemirror/merge | 6.12.2 | MIT |
| @codemirror/search | 6.7.2 | MIT |
| @codemirror/state | 6.7.2 | MIT |
| @codemirror/theme-one-dark | 6.1.3 | MIT |
| @codemirror/view | 6.43.10 | MIT |
| @dnd-kit/accessibility | 3.1.1 | MIT |
| @dnd-kit/core | 6.1.0 | MIT |
| @dnd-kit/sortable | 8.0.0 | MIT |
| @dnd-kit/utilities | 3.2.2 | MIT |
| @dotenvx/dotenvx | 1.75.1 | BSD-3-Clause |
| @dotenvx/primitives | 0.8.0 | BSD-3-Clause |
| @emnapi/runtime（可选） | 1.11.3 | MIT |
| @emotion/is-prop-valid | 1.2.2 | MIT |
| @emotion/memoize | 0.8.1 | MIT |
| @emotion/unitless | 0.8.1 | MIT |
| @fast-csv/format | 4.3.5 | MIT |
| @fast-csv/parse | 4.3.6 | MIT |
| @flatten-js/interval-tree | 1.1.3 | MIT |
| @floating-ui/core | 1.8.0 | MIT |
| @floating-ui/dom | 1.8.0 | MIT |
| @floating-ui/react | 0.27.20 | MIT |
| @floating-ui/react-dom | 2.1.9 | MIT |
| @floating-ui/utils | 0.2.12 | MIT |
| @grpc/grpc-js | 1.14.7 | Apache-2.0 |
| @grpc/proto-loader | 0.8.1 | Apache-2.0 |
| @hello-pangea/dnd | 16.5.0 | Apache-2.0 |
| @iconify/types | 2.0.0 | MIT |
| @iconify/utils | 3.1.7 | MIT |
| @img/colour（可选） | 1.1.0 | MIT |
| @img/sharp-darwin-arm64（可选） | 0.35.6 | Apache-2.0 |
| @img/sharp-darwin-x64（可选） | 0.35.6 | Apache-2.0 |
| @img/sharp-freebsd-wasm32（可选） | 0.35.6 | Apache-2.0 |
| @img/sharp-libvips-darwin-arm64（可选） | 1.3.5 | LGPL-3.0-or-later |
| @img/sharp-libvips-darwin-x64（可选） | 1.3.5 | LGPL-3.0-or-later |
| @img/sharp-libvips-linux-arm（可选） | 1.3.5 | LGPL-3.0-or-later |
| @img/sharp-libvips-linux-arm64（可选） | 1.3.5 | LGPL-3.0-or-later |
| @img/sharp-libvips-linux-ppc64（可选） | 1.3.5 | LGPL-3.0-or-later |
| @img/sharp-libvips-linux-riscv64（可选） | 1.3.5 | LGPL-3.0-or-later |
| @img/sharp-libvips-linux-s390x（可选） | 1.3.5 | LGPL-3.0-or-later |
| @img/sharp-libvips-linux-x64（可选） | 1.3.5 | LGPL-3.0-or-later |
| @img/sharp-libvips-linuxmusl-arm64（可选） | 1.3.5 | LGPL-3.0-or-later |
| @img/sharp-libvips-linuxmusl-x64（可选） | 1.3.5 | LGPL-3.0-or-later |
| @img/sharp-linux-arm（可选） | 0.35.6 | Apache-2.0 |
| @img/sharp-linux-arm64（可选） | 0.35.6 | Apache-2.0 |
| @img/sharp-linux-ppc64（可选） | 0.35.6 | Apache-2.0 |
| @img/sharp-linux-riscv64（可选） | 0.35.6 | Apache-2.0 |
| @img/sharp-linux-s390x（可选） | 0.35.6 | Apache-2.0 |
| @img/sharp-linux-x64（可选） | 0.35.6 | Apache-2.0 |
| @img/sharp-linuxmusl-arm64（可选） | 0.35.6 | Apache-2.0 |
| @img/sharp-linuxmusl-x64（可选） | 0.35.6 | Apache-2.0 |
| @img/sharp-wasm32（可选） | 0.35.6 | Apache-2.0 AND LGPL-3.0-or-later AND MIT |
| @img/sharp-webcontainers-wasm32（可选） | 0.35.6 | Apache-2.0 |
| @img/sharp-win32-arm64（可选） | 0.35.6 | Apache-2.0 AND LGPL-3.0-or-later |
| @img/sharp-win32-ia32（可选） | 0.35.6 | Apache-2.0 AND LGPL-3.0-or-later |
| @img/sharp-win32-x64（可选） | 0.35.6 | Apache-2.0 AND LGPL-3.0-or-later |
| @isaacs/nonrecursive-glob-match | 1.1.0 | BlueOak-1.0.0 |
| @jridgewell/gen-mapping | 0.3.13 | MIT |
| @jridgewell/remapping | 2.3.5 | MIT |
| @jridgewell/resolve-uri | 3.1.2 | MIT |
| @jridgewell/sourcemap-codec | 1.6.0 | MIT |
| @jridgewell/trace-mapping | 0.3.31 | MIT |
| @js-sdsl/ordered-map | 4.4.2 | MIT |
| @lezer/common | 1.5.2 | MIT |
| @lezer/css | 1.3.9 | MIT |
| @lezer/highlight | 1.2.3 | MIT |
| @lezer/html | 1.3.13 | MIT |
| @lezer/javascript | 1.5.6 | MIT |
| @lezer/json | 1.0.3 | MIT |
| @lezer/lr | 1.4.10 | MIT |
| @lezer/markdown | 1.8.0 | MIT |
| @lezer/python | 1.1.19 | MIT |
| @lezer/yaml | 1.0.4 | MIT |
| @mantine/code-highlight | 9.6.0 | MIT |
| @mantine/core | 9.6.0 | MIT |
| @mantine/dates | 9.6.0 | MIT |
| @mantine/form | 9.6.0 | MIT |
| @mantine/hooks | 9.6.0 | MIT |
| @mantine/modals | 9.6.0 | MIT |
| @mantine/notifications | 9.6.0 | MIT |
| @mantine/store | 9.6.0 | MIT |
| @mantine/tiptap | 9.6.0 | MIT |
| @marijn/find-cluster-break | 1.0.4 | MIT |
| @mastra/schema-compat | 0.11.2 | Apache-2.0 |
| @mermaid-js/parser | 2.0.1 | MIT |
| @modelcontextprotocol/core | 2.4.0 | Apache-2.0 |
| @modelcontextprotocol/server | 2.4.0 | Apache-2.0 |
| @monaco-editor/loader | 1.7.0 | MIT |
| @monaco-editor/react | 4.7.0 | MIT |
| @napi-rs/canvas（可选） | 1.1.0 | MIT |
| @napi-rs/canvas-android-arm64（可选） | 1.1.0 | MIT |
| @napi-rs/canvas-darwin-arm64（可选） | 1.1.0 | MIT |
| @napi-rs/canvas-darwin-x64（可选） | 1.1.0 | MIT |
| @napi-rs/canvas-linux-arm-gnueabihf（可选） | 1.1.0 | MIT |
| @napi-rs/canvas-linux-arm64-gnu（可选） | 1.1.0 | MIT |
| @napi-rs/canvas-linux-arm64-musl（可选） | 1.1.0 | MIT |
| @napi-rs/canvas-linux-riscv64-gnu（可选） | 1.1.0 | MIT |
| @napi-rs/canvas-linux-x64-gnu（可选） | 1.1.0 | MIT |
| @napi-rs/canvas-linux-x64-musl（可选） | 1.1.0 | MIT |
| @napi-rs/canvas-win32-arm64-msvc（可选） | 1.1.0 | MIT |
| @napi-rs/canvas-win32-x64-msvc（可选） | 1.1.0 | MIT |
| @next/env | 16.5.0 | MIT |
| @next/safe-image-optimization | 0.0.5 | MIT |
| @next/safe-image-optimization-darwin-arm64（可选） | 0.0.5 | MIT |
| @next/safe-image-optimization-darwin-x64（可选） | 0.0.5 | MIT |
| @next/safe-image-optimization-freebsd-wasm（可选） | 0.0.5 | MIT |
| @next/safe-image-optimization-linux-arm64-gnu（可选） | 0.0.5 | MIT |
| @next/safe-image-optimization-linux-arm64-musl（可选） | 0.0.5 | MIT |
| @next/safe-image-optimization-linux-riscv64-gnu（可选） | 0.0.5 | MIT |
| @next/safe-image-optimization-linux-x64-gnu（可选） | 0.0.5 | MIT |
| @next/safe-image-optimization-linux-x64-musl（可选） | 0.0.5 | MIT |
| @next/safe-image-optimization-webcontainers-wasm（可选） | 0.0.5 | MIT |
| @next/safe-image-optimization-win32-arm64-msvc（可选） | 0.0.5 | MIT |
| @next/safe-image-optimization-win32-x64-msvc（可选） | 0.0.5 | MIT |
| @next/swc-darwin-arm64（可选） | 16.5.0 | MIT |
| @next/swc-darwin-x64（可选） | 16.5.0 | MIT |
| @next/swc-linux-arm64-gnu（可选） | 16.5.0 | MIT |
| @next/swc-linux-arm64-musl（可选） | 16.5.0 | MIT |
| @next/swc-linux-x64-gnu（可选） | 16.5.0 | MIT |
| @next/swc-linux-x64-musl（可选） | 16.5.0 | MIT |
| @next/swc-win32-arm64-msvc（可选） | 16.5.0 | MIT |
| @next/swc-win32-x64-msvc（可选） | 16.5.0 | MIT |
| @noble/hashes | 1.8.0 | MIT |
| @nodelib/fs.scandir | 2.1.5 | MIT |
| @nodelib/fs.stat | 2.0.5 | MIT |
| @nodelib/fs.walk | 1.2.8 | MIT |
| @opentelemetry/api | 1.10.0 | Apache-2.0 |
| @perspective-dev/client | 5.5.0 | Apache-2.0 |
| @perspective-dev/server | 5.5.0 | Apache-2.0 |
| @perspective-dev/viewer | 5.5.0 | Apache-2.0 |
| @perspective-dev/viewer-charts | 5.5.0 | Apache-2.0 |
| @perspective-dev/viewer-datagrid | 5.5.0 | Apache-2.0 |
| @popperjs/core | 2.11.8 | MIT |
| @protobufjs/aspromise | 1.1.2 | BSD-3-Clause |
| @protobufjs/base64 | 1.1.2 | BSD-3-Clause |
| @protobufjs/codegen | 2.0.5 | BSD-3-Clause |
| @protobufjs/eventemitter | 1.1.1 | BSD-3-Clause |
| @protobufjs/fetch | 1.1.1 | BSD-3-Clause |
| @protobufjs/float | 1.0.2 | BSD-3-Clause |
| @protobufjs/path | 1.1.2 | BSD-3-Clause |
| @protobufjs/pool | 1.1.0 | BSD-3-Clause |
| @protobufjs/utf8 | 1.1.2 | BSD-3-Clause |
| @radix-ui/number | 1.1.3 | MIT |
| @radix-ui/primitive | 1.1.7 | MIT |
| @radix-ui/react-accessible-icon | 1.1.15 | MIT |
| @radix-ui/react-accordion | 1.2.20 | MIT |
| @radix-ui/react-alert-dialog | 1.1.23 | MIT |
| @radix-ui/react-arrow | 1.1.15 | MIT |
| @radix-ui/react-aspect-ratio | 1.1.15 | MIT |
| @radix-ui/react-avatar | 1.2.6 | MIT |
| @radix-ui/react-checkbox | 1.3.11 | MIT |
| @radix-ui/react-collapsible | 1.1.20 | MIT |
| @radix-ui/react-collection | 1.1.15 | MIT |
| @radix-ui/react-compose-refs | 1.1.5 | MIT |
| @radix-ui/react-context | 1.2.2 | MIT |
| @radix-ui/react-context-menu | 2.3.7 | MIT |
| @radix-ui/react-dialog | 1.1.23 | MIT |
| @radix-ui/react-direction | 1.1.4 | MIT |
| @radix-ui/react-dismissable-layer | 1.1.19 | MIT |
| @radix-ui/react-dropdown-menu | 2.1.24 | MIT |
| @radix-ui/react-focus-guards | 1.1.6 | MIT |
| @radix-ui/react-focus-scope | 1.1.16 | MIT |
| @radix-ui/react-form | 0.1.16 | MIT |
| @radix-ui/react-hover-card | 1.1.23 | MIT |
| @radix-ui/react-id | 1.1.4 | MIT |
| @radix-ui/react-label | 2.1.15 | MIT |
| @radix-ui/react-menu | 2.1.24 | MIT |
| @radix-ui/react-menubar | 1.1.24 | MIT |
| @radix-ui/react-navigation-menu | 1.2.22 | MIT |
| @radix-ui/react-one-time-password-field | 0.1.16 | MIT |
| @radix-ui/react-password-toggle-field | 0.1.11 | MIT |
| @radix-ui/react-popover | 1.1.23 | MIT |
| @radix-ui/react-popper | 1.3.7 | MIT |
| @radix-ui/react-portal | 1.1.17 | MIT |
| @radix-ui/react-presence | 1.1.10 | MIT |
| @radix-ui/react-primitive | 2.1.10 | MIT |
| @radix-ui/react-progress | 1.1.16 | MIT |
| @radix-ui/react-radio-group | 1.4.7 | MIT |
| @radix-ui/react-roving-focus | 1.1.19 | MIT |
| @radix-ui/react-scroll-area | 1.2.18 | MIT |
| @radix-ui/react-select | 2.3.7 | MIT |
| @radix-ui/react-separator | 1.1.15 | MIT |
| @radix-ui/react-slider | 1.4.7 | MIT |
| @radix-ui/react-slot | 1.3.3 | MIT |
| @radix-ui/react-switch | 1.3.7 | MIT |
| @radix-ui/react-tabs | 1.1.21 | MIT |
| @radix-ui/react-toast | 1.2.23 | MIT |
| @radix-ui/react-toggle | 1.1.18 | MIT |
| @radix-ui/react-toggle-group | 1.1.19 | MIT |
| @radix-ui/react-toolbar | 1.1.19 | MIT |
| @radix-ui/react-tooltip | 1.2.16 | MIT |
| @radix-ui/react-use-callback-ref | 1.1.4 | MIT |
| @radix-ui/react-use-controllable-state | 1.2.6 | MIT |
| @radix-ui/react-use-effect-event | 0.0.5 | MIT |
| @radix-ui/react-use-escape-keydown | 1.1.5 | MIT |
| @radix-ui/react-use-is-hydrated | 0.1.3 | MIT |
| @radix-ui/react-use-layout-effect | 1.1.4 | MIT |
| @radix-ui/react-use-previous | 1.1.4 | MIT |
| @radix-ui/react-use-rect | 1.1.4 | MIT |
| @radix-ui/react-use-size | 1.1.4 | MIT |
| @radix-ui/react-visually-hidden | 1.2.11 | MIT |
| @radix-ui/rect | 1.1.3 | MIT |
| @reduxjs/toolkit | 2.2.6 | MIT |
| @sec-ant/readable-stream | 0.4.1 | MIT |
| @shadcn/registry | 0.3.1 | MIT |
| @shikijs/core | 4.5.0 | MIT |
| @shikijs/engine-javascript | 4.5.0 | MIT |
| @shikijs/engine-oniguruma | 4.5.0 | MIT |
| @shikijs/langs | 4.5.0 | MIT |
| @shikijs/primitive | 4.5.0 | MIT |
| @shikijs/themes | 4.5.0 | MIT |
| @shikijs/types | 4.5.0 | MIT |
| @shikijs/vscode-textmate | 10.0.2 | MIT |
| @sidvind/better-ajv-errors | 7.0.0 | Apache-2.0 |
| @sindresorhus/merge-streams | 4.0.0 | MIT |
| @standard-schema/spec | 1.1.0 | MIT |
| @swc/helpers | 0.5.24 | Apache-2.0 |
| @tabler/icons | 2.47.0 | MIT |
| @tabler/icons-react | 2.47.0 | MIT |
| @tailwindcss/browser | 4.3.3 | MIT |
| @tanstack/query-core | 4.36.1 | MIT |
| @tanstack/query-core | 5.102.8 | MIT |
| @tanstack/react-query | 4.36.1 | MIT |
| @tanstack/react-query | 5.102.8 | MIT |
| @tanstack/react-table | 8.21.3 | MIT |
| @tanstack/react-virtual | 3.13.19 | MIT |
| @tanstack/table-core | 8.21.3 | MIT |
| @tanstack/virtual-core | 3.13.19 | MIT |
| @tiptap/core | 3.30.5 | MIT |
| @tiptap/extension-blockquote | 3.30.5 | MIT |
| @tiptap/extension-bold | 3.30.5 | MIT |
| @tiptap/extension-bubble-menu（可选） | 3.31.3 | MIT |
| @tiptap/extension-bullet-list | 3.30.5 | MIT |
| @tiptap/extension-code | 3.30.5 | MIT |
| @tiptap/extension-code-block | 3.30.5 | MIT |
| @tiptap/extension-document | 3.30.5 | MIT |
| @tiptap/extension-dropcursor | 3.30.5 | MIT |
| @tiptap/extension-floating-menu（可选） | 3.31.3 | MIT |
| @tiptap/extension-gapcursor | 3.30.5 | MIT |
| @tiptap/extension-hard-break | 3.30.5 | MIT |
| @tiptap/extension-heading | 3.30.5 | MIT |
| @tiptap/extension-horizontal-rule | 3.30.5 | MIT |
| @tiptap/extension-image | 3.30.5 | MIT |
| @tiptap/extension-italic | 3.30.5 | MIT |
| @tiptap/extension-link | 3.30.5 | MIT |
| @tiptap/extension-list | 3.30.5 | MIT |
| @tiptap/extension-list-item | 3.30.5 | MIT |
| @tiptap/extension-list-keymap | 3.30.5 | MIT |
| @tiptap/extension-mention | 3.30.5 | MIT |
| @tiptap/extension-ordered-list | 3.30.5 | MIT |
| @tiptap/extension-paragraph | 3.30.5 | MIT |
| @tiptap/extension-placeholder | 3.30.5 | MIT |
| @tiptap/extension-strike | 3.30.5 | MIT |
| @tiptap/extension-text | 3.30.5 | MIT |
| @tiptap/extension-underline | 3.30.5 | MIT |
| @tiptap/extensions | 3.30.5 | MIT |
| @tiptap/pm | 3.30.5 | MIT |
| @tiptap/react | 3.30.5 | MIT |
| @tiptap/starter-kit | 3.30.5 | MIT |
| @tiptap/suggestion | 3.30.5 | MIT |
| @ts-morph/common | 0.29.1 | MIT |
| @types/d3 | 7.4.3 | MIT |
| @types/d3-array | 3.2.2 | MIT |
| @types/d3-axis | 3.0.6 | MIT |
| @types/d3-brush | 3.0.6 | MIT |
| @types/d3-chord | 3.0.6 | MIT |
| @types/d3-color | 3.1.3 | MIT |
| @types/d3-contour | 3.0.6 | MIT |
| @types/d3-delaunay | 6.0.4 | MIT |
| @types/d3-dispatch | 3.0.7 | MIT |
| @types/d3-drag | 3.0.7 | MIT |
| @types/d3-dsv | 3.0.7 | MIT |
| @types/d3-ease | 3.0.2 | MIT |
| @types/d3-fetch | 3.0.7 | MIT |
| @types/d3-force | 3.0.10 | MIT |
| @types/d3-format | 3.0.4 | MIT |
| @types/d3-geo | 3.1.1 | MIT |
| @types/d3-hierarchy | 3.1.7 | MIT |
| @types/d3-interpolate | 3.0.4 | MIT |
| @types/d3-path | 3.1.1 | MIT |
| @types/d3-polygon | 3.0.2 | MIT |
| @types/d3-quadtree | 3.0.6 | MIT |
| @types/d3-random | 3.0.4 | MIT |
| @types/d3-scale | 4.0.9 | MIT |
| @types/d3-scale-chromatic | 3.1.0 | MIT |
| @types/d3-selection | 3.0.11 | MIT |
| @types/d3-shape | 3.2.0 | MIT |
| @types/d3-time | 3.0.4 | MIT |
| @types/d3-time-format | 4.0.3 | MIT |
| @types/d3-timer | 3.0.2 | MIT |
| @types/d3-transition | 3.0.9 | MIT |
| @types/d3-zoom | 3.0.8 | MIT |
| @types/debug | 4.1.13 | MIT |
| @types/estree | 1.0.9 | MIT |
| @types/estree-jsx | 1.0.5 | MIT |
| @types/geojson | 7946.0.16 | MIT |
| @types/hast | 2.3.10 | MIT |
| @types/hast | 3.0.5 | MIT |
| @types/hoist-non-react-statics | 3.3.7 | MIT |
| @types/js-cookie | 3.0.6 | MIT |
| @types/katex | 0.16.8 | MIT |
| @types/mdast | 4.0.4 | MIT |
| @types/ms | 2.1.0 | MIT |
| @types/node | 14.18.63 | MIT |
| @types/node | 22.20.1 | MIT |
| @types/pako | 2.0.4 | MIT |
| @types/prismjs | 1.26.6 | MIT |
| @types/raf（可选） | 3.4.3 | MIT |
| @types/stylis | 4.2.5 | MIT |
| @types/trusted-types（可选） | 2.0.7 | MIT |
| @types/unist | 2.0.11 | MIT |
| @types/unist | 3.0.3 | MIT |
| @types/use-sync-external-store | 0.0.3 | MIT |
| @types/use-sync-external-store | 0.0.6 | MIT |
| @types/validate-npm-package-name | 4.0.2 | MIT |
| @ucast/core | 1.10.2 | Apache-2.0 |
| @ucast/js | 3.1.0 | Apache-2.0 |
| @ucast/mongo | 2.4.3 | Apache-2.0 |
| @ucast/mongo2js | 1.4.1 | Apache-2.0 |
| @uiw/codemirror-extensions-basic-setup | 4.25.11 | MIT |
| @uiw/copy-to-clipboard | 1.0.21 | MIT |
| @uiw/react-codemirror | 4.25.11 | MIT |
| @uiw/react-markdown-preview | 5.1.3 | MIT |
| @uiw/react-md-editor | 4.0.5 | MIT |
| @ungap/structured-clone | 1.4.0 | ISC |
| @univerjs/core | 1.5.0 | Apache-2.0 |
| @univerjs/design | 1.5.0 | Apache-2.0 |
| @univerjs/docs | 1.5.0 | Apache-2.0 |
| @univerjs/docs-drawing | 1.5.0 | Apache-2.0 |
| @univerjs/docs-drawing-ui | 1.5.0 | Apache-2.0 |
| @univerjs/docs-ui | 1.5.0 | Apache-2.0 |
| @univerjs/drawing | 1.5.0 | Apache-2.0 |
| @univerjs/drawing-ui | 1.5.0 | Apache-2.0 |
| @univerjs/engine-formula | 1.5.0 | Apache-2.0 |
| @univerjs/engine-render | 1.5.0 | Apache-2.0 |
| @univerjs/icons | 1.47.0 | MIT |
| @univerjs/network | 1.5.0 | Apache-2.0 |
| @univerjs/preset-docs-core | 1.5.0 | Apache-2.0 |
| @univerjs/preset-docs-drawing | 1.5.0 | Apache-2.0 |
| @univerjs/preset-sheets-conditional-formatting | 1.5.0 | Apache-2.0 |
| @univerjs/preset-sheets-core | 1.5.0 | Apache-2.0 |
| @univerjs/preset-sheets-drawing | 1.5.0 | Apache-2.0 |
| @univerjs/presets | 1.5.0 | Apache-2.0 |
| @univerjs/protocol | 1.5.0 | Apache-2.0 |
| @univerjs/rpc | 1.5.0 | Apache-2.0 |
| @univerjs/sheets | 1.5.0 | Apache-2.0 |
| @univerjs/sheets-conditional-formatting | 1.5.0 | Apache-2.0 |
| @univerjs/sheets-conditional-formatting-ui | 1.5.0 | Apache-2.0 |
| @univerjs/sheets-drawing | 1.5.0 | Apache-2.0 |
| @univerjs/sheets-drawing-ui | 1.5.0 | Apache-2.0 |
| @univerjs/sheets-formula | 1.5.0 | Apache-2.0 |
| @univerjs/sheets-formula-ui | 1.5.0 | Apache-2.0 |
| @univerjs/sheets-numfmt | 1.5.0 | Apache-2.0 |
| @univerjs/sheets-numfmt-ui | 1.5.0 | Apache-2.0 |
| @univerjs/sheets-ui | 1.5.0 | Apache-2.0 |
| @univerjs/telemetry | 1.5.0 | Apache-2.0 |
| @univerjs/themes | 1.5.0 | Apache-2.0 |
| @univerjs/ui | 1.5.0 | Apache-2.0 |
| @upsetjs/venn.js | 2.0.0 | MIT |
| @vercel/oidc | 3.2.0 | Apache-2.0 |
| @wendellhu/redi | 1.1.3 | MIT |
| @xobotyi/scrollbar-width | 1.9.5 | MIT |
| @xyflow/react | 12.11.6 | MIT |
| @xyflow/system | 0.0.82 | MIT |
| ace-builds | 1.4.14 | BSD-3-Clause |
| ai | 6.0.343 | Apache-2.0 |
| ajv | 8.18.0 | MIT |
| ajv-errors | 3.0.0 | MIT |
| ajv-formats | 2.1.1 | MIT |
| ansi-colors | 4.1.3 | MIT |
| ansi-regex | 5.0.1 | MIT |
| ansi-regex | 6.3.0 | MIT |
| ansi-styles | 4.3.0 | MIT |
| ansi-styles | 6.2.3 | MIT |
| antlr4-c3 | 3.3.7 | MIT |
| antlr4ng | 2.0.11 | BSD-3-Clause |
| archiver | 5.3.2 | MIT |
| archiver-utils | 2.1.0 | MIT |
| archiver-utils | 3.0.4 | MIT |
| argparse | 2.0.1 | Python-2.0 |
| aria-hidden | 1.2.6 | MIT |
| asap | 2.0.6 | MIT |
| ast-types | 0.16.3 | MIT |
| async | 3.2.6 | MIT |
| async-lock | 1.5.0 | MIT |
| atomically | 1.7.0 | MIT |
| bail | 2.0.2 | MIT |
| balanced-match | 1.0.2 | MIT |
| balanced-match | 4.0.4 | MIT |
| base16 | 1.0.0 | MIT |
| base64-arraybuffer | 1.0.2 | MIT |
| base64-js | 1.5.1 | MIT |
| baseline-browser-mapping | 2.11.42 | Apache-2.0 |
| basic-auth | 2.0.1 | MIT |
| bcp-47-match | 2.0.3 | MIT |
| bl | 4.1.0 | MIT |
| bluebird | 3.4.7 | MIT |
| bn.js | 5.2.5 | MIT |
| boolbase | 1.0.0 | ISC |
| brace-expansion | 1.1.21 | MIT |
| brace-expansion | 2.1.8 | MIT |
| brace-expansion | 5.1.2 | MIT |
| braces | 3.0.3 | MIT |
| browserslist | 4.29.6 | MIT |
| buffer | 5.7.1 | MIT |
| buffer-crc32 | 0.2.13 | MIT |
| buffer-pipe | 0.0.3 | MPL-2.0 |
| bundle-name | 4.1.1 | MIT |
| call-bind-apply-helpers | 1.0.2 | MIT |
| call-bound | 1.0.4 | MIT |
| camelize | 1.0.1 | MIT |
| caniuse-lite | 1.0.30001830 | CC-BY-4.0 |
| canvg（可选） | 3.0.11 | MIT |
| ccount | 2.0.1 | MIT |
| chalk | 4.1.2 | MIT |
| chalk | 5.6.2 | MIT |
| character-entities | 2.0.2 | MIT |
| character-entities-html4 | 2.1.0 | MIT |
| character-entities-legacy | 3.0.0 | MIT |
| character-reference-invalid | 2.0.1 | MIT |
| chevrotain | 13.2.0 | Apache-2.0 |
| class-variance-authority | 0.7.1 | Apache-2.0 |
| classcat | 5.0.5 | MIT |
| cli-cursor | 5.0.0 | MIT |
| cli-spinners | 2.9.2 | MIT |
| client-only | 0.0.1 | MIT |
| cliui | 8.0.1 | ISC |
| cliui | 9.0.1 | ISC |
| clsx | 1.2.1 | MIT |
| clsx | 2.1.1 | MIT |
| cmdk | 1.1.1 | MIT |
| cn | 0.2.6 | MIT |
| code-block-writer | 13.0.3 | MIT |
| codemirror | 6.0.2 | MIT |
| collapse-white-space | 2.1.0 | MIT |
| color-convert | 2.0.1 | MIT |
| color-name | 1.1.4 | MIT |
| colorjs.io | 0.5.2 | MIT |
| comma-separated-tokens | 2.0.3 | MIT |
| commander | 10.0.1 | MIT |
| commander | 11.1.0 | MIT |
| commander | 14.0.3 | MIT |
| commander | 15.0.0 | MIT |
| commander | 2.20.3 | MIT |
| commander | 7.2.0 | MIT |
| company-email-validator | 1.2.4 | Unlicense |
| compress-commons | 4.1.2 | MIT |
| concat-map | 0.0.1 | MIT |
| conf | 10.2.0 | MIT |
| convert-source-map | 2.0.0 | MIT |
| cookie | 1.1.1 | MIT |
| copy-to-clipboard | 3.3.3 | MIT |
| core-js（可选） | 3.50.0 | MIT |
| core-util-is | 1.0.3 | MIT |
| corser | 2.0.1 | MIT |
| cose-base | 1.0.3 | MIT |
| cose-base | 2.2.0 | MIT |
| countup.js | 2.10.1 | MIT |
| crc-32 | 1.2.2 | Apache-2.0 |
| crc32-stream | 4.0.3 | MIT |
| crelt | 1.0.7 | MIT |
| cronstrue | 2.23.0 | MIT |
| cross-fetch | 3.2.0 | MIT |
| cross-spawn | 7.1.2 | MIT |
| css-box-model | 1.2.1 | MIT |
| css-color-keywords | 1.0.0 | ISC |
| css-in-js-utils | 3.1.0 | MIT |
| css-line-break | 2.1.0 | MIT |
| css-selector-parser | 3.3.0 | MIT |
| css-to-react-native | 3.2.0 | MIT |
| css-tree | 1.1.3 | MIT |
| csstype | 3.1.3 | MIT |
| csstype | 3.2.3 | MIT |
| cytoscape | 3.34.4 | MIT |
| cytoscape-cose-bilkent | 4.1.0 | MIT |
| cytoscape-fcose | 2.2.0 | MIT |
| d3 | 7.9.0 | ISC |
| d3-array | 2.12.1 | BSD-3-Clause |
| d3-array | 3.2.4 | ISC |
| d3-axis | 3.0.0 | ISC |
| d3-brush | 3.0.0 | ISC |
| d3-chord | 3.0.1 | ISC |
| d3-color | 3.1.0 | ISC |
| d3-contour | 4.0.2 | ISC |
| d3-delaunay | 6.0.4 | ISC |
| d3-dispatch | 3.0.1 | ISC |
| d3-drag | 3.0.0 | ISC |
| d3-dsv | 3.0.1 | ISC |
| d3-ease | 3.0.1 | BSD-3-Clause |
| d3-fetch | 3.0.1 | ISC |
| d3-force | 3.0.0 | ISC |
| d3-format | 3.1.2 | ISC |
| d3-geo | 3.1.1 | ISC |
| d3-geo-projection | 4.0.1 | ISC |
| d3-hierarchy | 3.1.2 | ISC |
| d3-interpolate | 3.0.1 | ISC |
| d3-path | 1.0.9 | BSD-3-Clause |
| d3-path | 3.1.0 | ISC |
| d3-polygon | 3.0.1 | ISC |
| d3-quadtree | 3.0.1 | ISC |
| d3-random | 3.0.1 | ISC |
| d3-sankey | 0.12.3 | BSD-3-Clause |
| d3-scale | 4.0.2 | ISC |
| d3-scale-chromatic | 3.1.0 | ISC |
| d3-selection | 3.0.0 | ISC |
| d3-shape | 1.3.7 | BSD-3-Clause |
| d3-shape | 3.2.0 | ISC |
| d3-time | 3.1.0 | ISC |
| d3-time-format | 4.1.0 | ISC |
| d3-timer | 3.0.1 | ISC |
| d3-transition | 3.0.1 | ISC |
| d3-zoom | 3.0.0 | ISC |
| dagre-d3-es | 7.0.14 | MIT |
| date-fns | 4.1.0 | MIT |
| dayjs | 1.11.10 | MIT |
| dayjs | 1.11.23 | MIT |
| debounce-fn | 4.0.0 | MIT |
| debug | 4.4.3 | MIT |
| decimal.js | 10.6.0 | MIT |
| decode-named-character-reference | 1.3.0 | MIT |
| dedent | 1.7.2 | MIT |
| deepmerge | 4.3.1 | MIT |
| default-browser | 5.5.1 | MIT |
| default-browser-id | 5.0.1 | MIT |
| define-lazy-prop | 2.0.0 | MIT |
| define-lazy-prop | 3.0.0 | MIT |
| delaunator | 5.1.0 | ISC |
| dependency-graph | 0.11.0 | MIT |
| dequal | 2.0.3 | MIT |
| detect-libc | 2.1.2 | Apache-2.0 |
| detect-node-es | 1.1.0 | MIT |
| devlop | 1.1.0 | MIT |
| diff | 8.0.4 | BSD-3-Clause |
| diff-match-patch | 1.0.5 | Apache-2.0 |
| direction | 2.0.1 | MIT |
| discontinuous-range | 1.0.0 | MIT |
| dom-helpers | 5.2.1 | MIT |
| dom-serializer | 3.2.0 | MIT |
| domelementtype | 3.0.0 | BSD-2-Clause |
| domhandler | 6.0.1 | BSD-2-Clause |
| dompurify | 3.5.1 | (MPL-2.0 OR Apache-2.0) |
| domutils | 4.1.2 | BSD-2-Clause |
| dot-prop | 6.0.1 | MIT |
| dotenv | 17.4.2 | BSD-2-Clause |
| dt-sql-parser | 4.5.1 | MIT |
| dunder-proto | 1.0.1 | MIT |
| duplexer2 | 0.1.4 | BSD-3-Clause |
| echarts | 5.6.0 | Apache-2.0 |
| echarts-for-react | 3.0.6 | MIT |
| electron-to-chromium | 1.5.501 | ISC |
| elkjs | 0.12.2 | EPL-2.0 OR GPL-3.0-or-later |
| email-validator | 2.0.4 | Unlicense |
| emoji-regex | 10.6.0 | MIT |
| emoji-regex | 8.0.0 | MIT |
| end-of-stream | 1.4.5 | MIT |
| enquirer | 2.4.1 | MIT |
| entities | 8.1.0 | BSD-2-Clause |
| entities | 9.0.0 | BSD-2-Clause |
| env-paths | 2.2.1 | MIT |
| error-stack-parser | 2.1.4 | MIT |
| es-define-property | 1.0.1 | MIT |
| es-errors | 1.3.0 | MIT |
| es-object-atoms | 1.1.2 | MIT |
| es-toolkit | 1.54.0 | MIT |
| escalade | 3.2.0 | MIT |
| escape-string-regexp | 4.0.0 | MIT |
| escape-string-regexp | 5.0.0 | MIT |
| esprima | 4.0.1 | BSD-2-Clause |
| estree-util-is-identifier-name | 3.0.0 | MIT |
| eventemitter3 | 4.0.7 | MIT |
| eventsource-parser | 3.1.1 | MIT |
| exceljs | 4.4.0 | MIT |
| execa | 5.1.1 | MIT |
| execa | 9.6.1 | MIT |
| extend | 3.0.2 | MIT |
| fast-csv | 4.3.6 | MIT |
| fast-deep-equal | 3.1.3 | MIT |
| fast-diff | 1.3.0 | Apache-2.0 |
| fast-equals | 5.4.3 | MIT |
| fast-glob | 3.3.3 | MIT |
| fast-json-patch | 3.2.0 | MIT |
| fast-png | 6.4.0 | MIT |
| fast-shallow-equal | 1.0.0 | Unlicense |
| fast-uri | 3.1.9 | BSD-3-Clause |
| fastest-stable-stringify | 2.0.2 | MIT |
| fastq | 1.20.3 | ISC |
| fbemitter | 3.0.0 | BSD-3-Clause |
| fbjs | 3.0.5 | MIT |
| fbjs-css-vars | 1.0.2 | MIT |
| fdir | 6.5.0 | MIT |
| fflate | 0.8.3 | MIT |
| figures | 6.1.0 | MIT |
| fill-range | 7.1.1 | MIT |
| find-up | 3.0.0 | MIT |
| flux | 4.0.4 | BSD-3-Clause |
| follow-redirects | 1.16.3 | MIT |
| framer-motion | 12.43.0 | MIT |
| franc-min | 6.2.0 | MIT |
| fs-constants | 1.0.0 | MIT |
| fs-extra | 11.4.0 | MIT |
| fs.realpath | 1.0.0 | ISC |
| function-bind | 1.1.2 | MIT |
| fuse.js | 6.5.3 | Apache-2.0 |
| fuzzysort | 3.1.0 | MIT |
| gensync | 1.0.0-beta.2 | MIT |
| get-caller-file | 2.0.5 | ISC |
| get-east-asian-width | 1.6.0 | MIT |
| get-intrinsic | 1.3.0 | MIT |
| get-nonce | 1.0.1 | MIT |
| get-own-enumerable-keys | 1.0.0 | MIT |
| get-proto | 1.0.1 | MIT |
| get-stream | 6.0.1 | MIT |
| get-stream | 9.0.1 | MIT |
| github-slugger | 2.0.0 | ISC |
| glob | 7.2.3 | ISC |
| glob-parent | 5.1.2 | ISC |
| gopd | 1.2.0 | MIT |
| graceful-fs | 4.2.11 | ISC |
| h3-js | 4.4.0 | Apache-2.0 |
| hachure-fill | 0.5.2 | MIT |
| handlebars | 4.7.10 | MIT |
| has-flag | 4.0.0 | MIT |
| has-symbols | 1.1.0 | MIT |
| hasown | 2.0.4 | MIT |
| hast | 1.0.0 | MIT |
| hast-util-from-dom | 5.0.1 | ISC |
| hast-util-from-html | 2.1.0 | MIT |
| hast-util-from-html-isomorphic | 2.0.0 | MIT |
| hast-util-from-parse5 | 8.0.3 | MIT |
| hast-util-has-property | 3.0.0 | MIT |
| hast-util-heading-rank | 3.0.0 | MIT |
| hast-util-is-element | 3.0.0 | MIT |
| hast-util-parse-selector | 3.1.1 | MIT |
| hast-util-parse-selector | 4.0.0 | MIT |
| hast-util-raw | 9.2.2 | MIT |
| hast-util-sanitize | 5.0.2 | MIT |
| hast-util-select | 6.0.4 | MIT |
| hast-util-to-html | 9.0.5 | MIT |
| hast-util-to-jsx-runtime | 2.3.6 | MIT |
| hast-util-to-parse5 | 8.0.1 | MIT |
| hast-util-to-string | 3.0.1 | MIT |
| hast-util-to-text | 4.0.3 | MIT |
| hast-util-whitespace | 3.0.0 | MIT |
| hastscript | 7.2.0 | MIT |
| hastscript | 9.0.1 | MIT |
| he | 1.2.0 | MIT |
| highlight.js | 11.10.0 | BSD-3-Clause |
| hoist-non-react-statics | 3.3.2 | BSD-3-Clause |
| html-encoding-sniffer | 3.0.0 | MIT |
| html-parse-stringify | 3.1.0 | MIT |
| html-to-image | 1.11.13 | MIT |
| html-url-attributes | 3.0.1 | MIT |
| html-void-elements | 3.0.0 | MIT |
| html2canvas（可选） | 1.4.1 | MIT |
| html2canvas-pro | 1.5.13 | MIT |
| htmlparser2 | 12.0.0 | MIT |
| http-proxy | 1.18.1 | MIT |
| http-server | 14.1.1 | MIT |
| https | 1.0.0 | ISC |
| human-signals | 2.1.0 | Apache-2.0 |
| human-signals | 8.0.1 | Apache-2.0 |
| hyphenate-style-name | 1.1.0 | BSD-3-Clause |
| i18next | 26.3.4 | MIT |
| iconv-lite | 0.6.3 | MIT |
| ieee754 | 1.2.1 | BSD-3-Clause |
| ignore | 5.3.2 | MIT |
| image-size | 2.1.0 | MIT |
| immediate | 3.0.6 | MIT |
| immer | 10.1.1 | MIT |
| import-meta-resolve | 4.2.0 | MIT |
| inflight | 1.0.6 | ISC |
| inherits | 2.0.4 | ISC |
| inline-style-parser | 0.2.7 | MIT |
| inline-style-prefixer | 7.0.1 | MIT |
| internmap | 1.0.1 | ISC |
| internmap | 2.0.3 | ISC |
| iobuffer | 5.4.0 | MIT |
| ip-address | 10.7.7 | MIT |
| is-absolute-url | 4.0.1 | MIT |
| is-alphabetical | 2.0.1 | MIT |
| is-alphanumerical | 2.0.1 | MIT |
| is-decimal | 2.0.1 | MIT |
| is-docker | 2.2.1 | MIT |
| is-docker | 3.0.0 | MIT |
| is-extglob | 2.1.1 | MIT |
| is-fullwidth-code-point | 3.0.0 | MIT |
| is-glob | 4.0.3 | MIT |
| is-hexadecimal | 2.0.1 | MIT |
| is-in-ssh | 1.0.0 | MIT |
| is-inside-container | 1.0.0 | MIT |
| is-interactive | 2.0.0 | MIT |
| is-number | 7.0.0 | MIT |
| is-obj | 2.0.0 | MIT |
| is-obj | 3.0.0 | MIT |
| is-plain-obj | 4.1.0 | MIT |
| is-plain-object | 5.1.0 | MIT |
| is-regexp | 3.1.0 | MIT |
| is-stream | 2.0.1 | MIT |
| is-stream | 4.0.1 | MIT |
| is-unicode-supported | 1.3.0 | MIT |
| is-unicode-supported | 2.1.0 | MIT |
| is-wsl | 2.2.0 | MIT |
| is-wsl | 3.1.1 | MIT |
| isarray | 1.0.0 | MIT |
| isexe | 2.0.0 | ISC |
| isexe | 3.1.5 | BlueOak-1.0.0 |
| js-cookie | 3.0.8 | MIT |
| js-tokens | 4.0.0 | MIT |
| js-yaml | 4.3.2 | MIT |
| jsesc | 3.1.0 | MIT |
| json-schema | 0.4.0 | (AFL-2.1 OR BSD-3-Clause) |
| json-schema-traverse | 1.0.0 | MIT |
| json-schema-typed | 7.0.3 | BSD-2-Clause |
| json-stringify-pretty-compact | 4.0.0 | MIT |
| json5 | 2.2.3 | MIT |
| jsonfile | 6.2.1 | MIT |
| jspdf | 4.2.1 | MIT |
| jszip | 3.10.1 | (MIT OR GPL-3.0-or-later) |
| katex | 0.18.10 | MIT |
| kdbush | 4.1.0 | ISC |
| khroma | 2.1.0 | MIT |
| kleur | 3.0.3 | MIT |
| kleur | 4.1.5 | MIT |
| klona | 2.0.6 | MIT |
| launder | 1.7.2 | MIT |
| layout-base | 1.0.2 | MIT |
| layout-base | 2.0.1 | MIT |
| lazystream | 1.0.1 | MIT |
| leaflet | 1.9.4 | BSD-2-Clause |
| leaflet.heat | 0.2.0 | BSD-2-Clause |
| leb128 | 0.0.5 | MPL-2.0 |
| lie | 3.3.0 | MIT |
| linkifyjs | 4.3.3 | MIT |
| liquidjs | 10.27.2 | MIT |
| locate-path | 3.0.0 | MIT |
| lodash | 4.18.1 | MIT |
| lodash-es | 4.18.1 | MIT |
| lodash.camelcase | 4.3.0 | MIT |
| lodash.curry | 4.1.1 | MIT |
| lodash.defaults | 4.2.0 | MIT |
| lodash.difference | 4.5.0 | MIT |
| lodash.escaperegexp | 4.1.2 | MIT |
| lodash.flatten | 4.4.0 | MIT |
| lodash.flow | 3.5.0 | MIT |
| lodash.get | 4.4.2 | MIT |
| lodash.groupby | 4.6.0 | MIT |
| lodash.isboolean | 3.0.3 | MIT |
| lodash.isequal | 4.5.0 | MIT |
| lodash.isfunction | 3.0.9 | MIT |
| lodash.isnil | 4.0.0 | MIT |
| lodash.isplainobject | 4.0.6 | MIT |
| lodash.isundefined | 3.0.1 | MIT |
| lodash.union | 4.6.0 | MIT |
| lodash.uniq | 4.5.0 | MIT |
| log-symbols | 6.0.0 | MIT |
| long | 5.3.2 | Apache-2.0 |
| longest-streak | 3.1.0 | MIT |
| loose-envify | 1.4.0 | MIT |
| lru-cache | 5.1.1 | ISC |
| lucide-react | 0.469.0 | ISC |
| magic-string | 0.30.21 | MIT |
| mantine-form-zod-resolver | 1.3.0 | MIT |
| markdown-table | 3.0.4 | MIT |
| marked | 14.0.0 | MIT |
| marked | 16.4.2 | MIT |
| marked | 18.1.1 | MIT |
| math-intrinsics | 1.1.0 | MIT |
| mdast-util-find-and-replace | 3.0.2 | MIT |
| mdast-util-from-markdown | 2.0.3 | MIT |
| mdast-util-gfm | 3.1.0 | MIT |
| mdast-util-gfm-autolink-literal | 2.0.1 | MIT |
| mdast-util-gfm-footnote | 2.1.0 | MIT |
| mdast-util-gfm-strikethrough | 2.0.0 | MIT |
| mdast-util-gfm-table | 2.0.0 | MIT |
| mdast-util-gfm-task-list-item | 2.0.0 | MIT |
| mdast-util-math | 3.0.0 | MIT |
| mdast-util-mdx-expression | 2.0.1 | MIT |
| mdast-util-mdx-jsx | 3.2.0 | MIT |
| mdast-util-mdxjs-esm | 2.0.1 | MIT |
| mdast-util-phrasing | 4.1.0 | MIT |
| mdast-util-to-hast | 13.2.1 | MIT |
| mdast-util-to-markdown | 2.2.3 | MIT |
| mdast-util-to-markdown-cjk-friendly | 1.0.1 | MIT |
| mdast-util-to-string | 4.0.0 | MIT |
| mdn-data | 2.0.14 | CC0-1.0 |
| memoize-one | 6.0.0 | MIT |
| merge-stream | 2.0.0 | MIT |
| merge2 | 1.4.1 | MIT |
| mermaid | 12.2.0 | MIT |
| micromark | 4.0.2 | MIT |
| micromark-core-commonmark | 2.0.3 | MIT |
| micromark-extension-cjk-friendly | 2.0.2 | MIT |
| micromark-extension-cjk-friendly-util | 3.0.1 | MIT |
| micromark-extension-gfm | 3.0.0 | MIT |
| micromark-extension-gfm-autolink-literal | 2.1.0 | MIT |
| micromark-extension-gfm-footnote | 2.1.0 | MIT |
| micromark-extension-gfm-strikethrough | 2.1.0 | MIT |
| micromark-extension-gfm-table | 2.1.2 | MIT |
| micromark-extension-gfm-tagfilter | 2.0.0 | MIT |
| micromark-extension-gfm-task-list-item | 2.1.0 | MIT |
| micromark-extension-math | 3.1.0 | MIT |
| micromark-factory-destination | 2.0.1 | MIT |
| micromark-factory-label | 2.0.1 | MIT |
| micromark-factory-space | 2.0.1 | MIT |
| micromark-factory-title | 2.0.1 | MIT |
| micromark-factory-whitespace | 2.0.1 | MIT |
| micromark-util-character | 2.1.1 | MIT |
| micromark-util-chunked | 2.0.1 | MIT |
| micromark-util-classify-character | 2.0.1 | MIT |
| micromark-util-combine-extensions | 2.0.1 | MIT |
| micromark-util-decode-numeric-character-reference | 2.0.2 | MIT |
| micromark-util-decode-string | 2.0.1 | MIT |
| micromark-util-encode | 2.0.1 | MIT |
| micromark-util-html-tag-name | 2.0.1 | MIT |
| micromark-util-normalize-identifier | 2.0.1 | MIT |
| micromark-util-resolve-all | 2.0.1 | MIT |
| micromark-util-sanitize-uri | 2.0.1 | MIT |
| micromark-util-subtokenize | 2.1.0 | MIT |
| micromark-util-symbol | 2.0.1 | MIT |
| micromark-util-types | 2.0.2 | MIT |
| micromatch | 4.0.8 | MIT |
| mime | 1.6.0 | MIT |
| mimic-fn | 2.1.0 | MIT |
| mimic-fn | 3.1.0 | MIT |
| mimic-function | 5.0.1 | MIT |
| minimatch | 11.0.10 | BlueOak-1.0.0 |
| minimatch | 3.1.5 | ISC |
| minimatch | 5.1.9 | ISC |
| minimist | 1.2.8 | MIT |
| moment | 2.31.0 | MIT |
| moment-timezone | 0.5.45 | MIT |
| monaco-editor | 0.54.0 | MIT |
| moo | 0.5.3 | BSD-3-Clause |
| motion | 12.43.0 | MIT |
| motion-dom | 12.43.0 | MIT |
| motion-utils | 12.39.0 | MIT |
| ms | 2.1.3 | MIT |
| n-gram | 2.0.2 | MIT |
| nano-css | 5.6.2 | Unlicense |
| nanoid | 3.3.20 | MIT |
| nanoid | 6.0.2 | MIT |
| nearley | 2.20.1 | MIT |
| neo-async | 2.6.2 | MIT |
| next | 16.5.0 | MIT |
| next-themes | 0.4.6 | MIT |
| node-fetch | 2.7.0 | MIT |
| node-int64 | 0.4.0 | MIT |
| node-releases | 2.0.67 | MIT |
| normalize-path | 3.0.0 | MIT |
| npm-run-path | 4.0.1 | MIT |
| npm-run-path | 6.0.0 | MIT |
| nth-check | 2.1.1 | BSD-2-Clause |
| numfmt | 3.2.1 | MIT |
| object-assign | 4.1.1 | MIT |
| object-inspect | 1.13.4 | MIT |
| object-treeify | 1.1.33 | MIT |
| once | 1.4.0 | ISC |
| onetime | 5.1.2 | MIT |
| onetime | 7.0.0 | MIT |
| oniguruma-parser | 0.12.2 | MIT |
| oniguruma-to-es | 4.3.6 | MIT |
| open | 11.0.4 | MIT |
| open | 8.4.2 | MIT |
| opener | 1.5.2 | (WTFPL OR MIT) |
| ora | 8.2.0 | MIT |
| orderedmap | 2.1.1 | MIT |
| ot-json1 | 1.0.2 | ISC |
| ot-text-unicode | 4.0.0 | ISC |
| p-limit | 2.3.0 | MIT |
| p-locate | 3.0.0 | MIT |
| p-try | 2.2.0 | MIT |
| package-manager-detector | 1.9.0 | MIT |
| pako | 1.0.11 | (MIT AND Zlib) |
| pako | 2.2.0 | (MIT AND Zlib) |
| parse-entities | 4.0.2 | MIT |
| parse-ms | 4.0.0 | MIT |
| parse-numeric-range | 1.3.0 | ISC |
| parse-srcset | 1.0.2 | MIT |
| parse5 | 8.1.1 | MIT |
| path-browserify | 1.0.1 | MIT |
| path-data-parser | 0.1.0 | MIT |
| path-exists | 3.0.0 | MIT |
| path-is-absolute | 1.0.1 | MIT |
| path-key | 3.1.1 | MIT |
| path-key | 4.0.0 | MIT |
| pdfjs-dist | 6.4.299 | Apache-2.0 |
| penpal | 8.0.1 | MIT |
| performance-now（可选） | 2.1.0 | MIT |
| picocolors | 1.1.1 | ISC |
| picomatch | 2.3.2 | MIT |
| picomatch | 4.0.7 | MIT |
| pkg-up | 3.1.0 | MIT |
| points-on-curve | 0.2.0 | MIT |
| points-on-path | 0.2.1 | MIT |
| polished | 4.2.2 | MIT |
| portfinder | 1.0.38 | MIT |
| postcss | 8.5.26 | MIT |
| postcss-selector-parser | 7.2.1 | MIT |
| postcss-value-parser | 4.2.0 | MIT |
| powershell-utils | 0.2.1 | MIT |
| pptxgenjs | 4.0.1 | MIT |
| pptxtojson | 2.2.0 | MIT |
| pretty-ms | 9.3.1 | MIT |
| pro_self_extracting_wasm | 0.0.9 | Apache-2.0 |
| process-nextick-args | 2.0.1 | MIT |
| promise | 7.3.1 | MIT |
| prompts | 2.4.2 | MIT |
| prop-types | 15.8.1 | MIT |
| property-information | 6.5.0 | MIT |
| property-information | 7.2.0 | MIT |
| prosemirror-changeset | 2.4.3 | MIT |
| prosemirror-commands | 1.7.2 | MIT |
| prosemirror-dropcursor | 1.8.3 | MIT |
| prosemirror-gapcursor | 1.4.1 | MIT |
| prosemirror-history | 1.5.0 | MIT |
| prosemirror-inputrules | 1.5.1 | MIT |
| prosemirror-keymap | 1.2.3 | MIT |
| prosemirror-model | 1.25.12 | MIT |
| prosemirror-schema-list | 1.5.1 | MIT |
| prosemirror-state | 1.4.4 | MIT |
| prosemirror-tables | 1.8.5 | MIT |
| prosemirror-transform | 1.12.1 | MIT |
| prosemirror-view | 1.42.5 | MIT |
| protobufjs | 7.6.6 | BSD-3-Clause |
| pure-color | 1.3.0 | MIT |
| qs | 6.17.1 | BSD-3-Clause |
| queue-microtask | 1.2.3 | MIT |
| quickselect | 3.0.0 | ISC |
| radix-ui | 1.6.7 | MIT |
| raf（可选） | 3.4.1 | MIT |
| raf-schd | 4.0.3 | MIT |
| railroad-diagrams | 1.0.0 | CC0-1.0 |
| randexp | 0.4.6 | MIT |
| rbush | 4.0.1 | MIT |
| react | 19.2.8 | MIT |
| react-ace | 9.5.0 | MIT |
| react-base16-styling | 0.6.0 | MIT |
| react-device-detect | 2.2.3 | MIT |
| react-dom | 19.2.8 | MIT |
| react-draggable | 4.7.2 | MIT |
| react-grid-layout | 1.3.4 | MIT |
| react-i18next | 17.0.1 | MIT |
| react-is | 16.13.1 | MIT |
| react-is | 18.3.1 | MIT |
| react-json-view | 1.21.3 | MIT |
| react-lifecycles-compat | 3.0.4 | MIT |
| react-markdown | 10.1.0 | MIT |
| react-markdown | 9.0.3 | MIT |
| react-number-format | 5.4.5 | MIT |
| react-redux | 8.1.3 | MIT |
| react-redux | 9.2.0 | MIT |
| react-remove-scroll | 2.7.2 | MIT |
| react-remove-scroll-bar | 2.3.8 | MIT |
| react-resizable | 3.2.0 | MIT |
| react-resizable-panels | 4.12.4 | MIT |
| react-router | 7.18.7 | MIT |
| react-style-singleton | 2.2.3 | MIT |
| react-textarea-autosize | 8.5.9 | MIT |
| react-transition-group | 4.4.5 | BSD-3-Clause |
| react-universal-interface | 0.6.2 | Unlicense |
| react-use | 17.6.1 | Unlicense |
| react-use-intercom | 4.1.0 | MIT |
| react-use-measure | 2.1.7 | MIT |
| react-vega | 8.0.0 | BSD-3-Clause |
| readable-stream | 2.3.8 | MIT |
| readable-stream | 3.6.2 | MIT |
| readdir-glob | 1.1.3 | Apache-2.0 |
| recast | 0.23.21 | MIT |
| redux | 4.2.1 | MIT |
| redux | 5.0.1 | MIT |
| redux-thunk | 3.1.0 | MIT |
| refractor | 4.9.0 | MIT |
| regenerator-runtime（可选） | 0.13.11 | MIT |
| regex | 6.1.0 | MIT |
| regex-recursion | 6.0.2 | MIT |
| regex-utilities | 2.3.0 | MIT |
| regular-layout | 0.6.1 | Apache-2.0 |
| regular-table | 0.9.1 | Apache-2.0 |
| rehype | 13.0.2 | MIT |
| rehype-attr | 3.0.3 | MIT |
| rehype-autolink-headings | 7.1.0 | MIT |
| rehype-external-links | 3.0.0 | MIT |
| rehype-harden | 1.1.8 | MIT |
| rehype-ignore | 2.0.3 | MIT |
| rehype-katex | 7.0.1 | MIT |
| rehype-parse | 9.0.1 | MIT |
| rehype-prism-plus | 2.0.0 | MIT |
| rehype-raw | 7.0.0 | MIT |
| rehype-rewrite | 4.0.4 | MIT |
| rehype-sanitize | 6.0.0 | MIT |
| rehype-slug | 6.0.0 | MIT |
| rehype-stringify | 10.0.1 | MIT |
| remark-cjk-friendly | 2.3.3 | MIT |
| remark-gfm | 4.0.1 | MIT |
| remark-github-blockquote-alert | 1.3.1 | MIT |
| remark-math | 6.0.0 | MIT |
| remark-parse | 11.0.0 | MIT |
| remark-rehype | 11.1.2 | MIT |
| remark-stringify | 11.0.0 | MIT |
| remend | 1.4.0 | Apache-2.0 |
| require-directory | 2.1.1 | MIT |
| require-from-string | 2.0.2 | MIT |
| requires-port | 1.0.0 | MIT |
| reselect | 5.3.0 | MIT |
| resize-observer-polyfill | 1.5.1 | MIT |
| restore-cursor | 5.1.0 | MIT |
| ret | 0.1.15 | MIT |
| reusify | 1.1.0 | MIT |
| rgbcolor（可选） | 1.0.1 | MIT |
| robust-predicates | 3.0.3 | Unlicense |
| rope-sequence | 1.3.4 | MIT |
| roughjs | 4.6.6 | MIT |
| rtl-css-js | 1.16.1 | MIT |
| run-applescript | 7.1.0 | MIT |
| run-parallel | 1.2.0 | MIT |
| rw | 1.3.3 | BSD-3-Clause |
| rxjs | 7.8.2 | Apache-2.0 |
| safe-buffer | 5.1.2 | MIT |
| safe-buffer | 5.2.1 | MIT |
| safer-buffer | 2.1.2 | MIT |
| sanitize-html | 2.18.2 | MIT |
| saxes | 5.0.1 | ISC |
| scheduler | 0.27.0 | MIT |
| screenfull | 5.2.0 | MIT |
| secure-compare | 3.0.1 | MIT |
| semver | 6.3.2 | ISC |
| semver | 7.8.6 | ISC |
| set-cookie-parser | 2.7.2 | MIT |
| set-harmonic-interval | 1.0.1 | Unlicense |
| setimmediate | 1.0.5 | MIT |
| shadcn | 4.24.1 | MIT |
| shallowequal | 1.1.0 | MIT |
| sharp（可选） | 0.35.6 | Apache-2.0 |
| shebang-command | 2.0.0 | MIT |
| shebang-regex | 3.0.0 | MIT |
| shiki | 4.5.0 | MIT |
| side-channel | 1.1.1 | MIT |
| side-channel-list | 1.0.1 | MIT |
| side-channel-map | 1.0.1 | MIT |
| side-channel-weakmap | 1.0.2 | MIT |
| signal-exit | 3.0.7 | ISC |
| signal-exit | 4.1.0 | ISC |
| sisteransi | 1.0.5 | MIT |
| size-sensor | 1.0.3 | ISC |
| smart-buffer | 4.2.0 | MIT |
| socks | 2.8.10 | MIT |
| sonner | 2.0.8 | MIT |
| source-map | 0.5.6 | BSD-3-Clause |
| source-map | 0.6.1 | BSD-3-Clause |
| source-map-js | 1.2.2 | BSD-3-Clause |
| space-separated-tokens | 2.0.2 | MIT |
| sql-formatter | 15.7.3 | MIT |
| stack-generator | 2.0.10 | MIT |
| stackblur-canvas（可选） | 2.7.0 | MIT |
| stackframe | 1.3.4 | MIT |
| stacktrace-gps | 3.1.2 | MIT |
| stacktrace-js | 2.0.2 | MIT |
| state-local | 1.0.7 | MIT |
| stdin-discarder | 0.2.2 | MIT |
| stoppable | 1.1.0 | MIT |
| streamdown | 2.7.0 | Apache-2.0 |
| string-width | 4.2.3 | MIT |
| string-width | 7.2.0 | MIT |
| string_decoder | 1.1.1 | MIT |
| string_decoder | 1.3.0 | MIT |
| stringify-entities | 4.0.4 | MIT |
| stringify-object | 5.0.0 | BSD-2-Clause |
| strip-ansi | 6.0.1 | MIT |
| strip-ansi | 7.2.0 | MIT |
| strip-bom | 3.0.0 | MIT |
| strip-final-newline | 2.0.0 | MIT |
| strip-final-newline | 4.0.0 | MIT |
| style-mod | 4.1.3 | MIT |
| style-to-js | 1.1.21 | MIT |
| style-to-object | 1.0.14 | MIT |
| styled-components | 6.1.19 | MIT |
| styled-jsx | 5.1.6 | MIT |
| stylis | 4.3.2 | MIT |
| stylis | 4.4.0 | MIT |
| supports-color | 7.2.0 | MIT |
| svg-pathdata（可选） | 6.0.3 | MIT |
| swr | 2.5.1 | MIT |
| systeminformation | 5.33.32 | MIT |
| tabbable | 6.5.0 | MIT |
| tabulator-tables | 6.7.1 | MIT |
| tagged-tag | 1.0.0 | MIT |
| tailwind-merge | 3.6.0 | MIT |
| tar-stream | 2.2.0 | MIT |
| text-segmentation | 1.0.3 | MIT |
| throttle-debounce | 3.0.1 | MIT |
| throttleit | 2.1.0 | MIT |
| through2 | 3.0.2 | MIT |
| tiny-invariant | 1.3.3 | MIT |
| tinycolor2 | 1.6.0 | MIT |
| tinyexec | 1.3.1 | MIT |
| tinyglobby | 0.2.17 | MIT |
| tippy.js | 6.3.7 | MIT |
| tmp | 0.2.7 | MIT |
| to-regex-range | 5.0.1 | MIT |
| toggle-selection | 1.0.6 | MIT |
| topojson-client | 3.1.0 | ISC |
| tr46 | 0.0.3 | MIT |
| trigram-utils | 2.0.1 | MIT |
| trim-lines | 3.0.1 | MIT |
| trough | 2.2.0 | MIT |
| ts-dedent | 2.3.0 | MIT |
| ts-easing | 0.2.0 | Unlicense |
| ts-morph | 28.0.0 | MIT |
| tsconfig-paths | 4.2.0 | MIT |
| tslib | 2.3.0 | 0BSD |
| tslib | 2.6.2 | 0BSD |
| tslib | 2.8.1 | 0BSD |
| tw-animate-css | 1.4.0 | MIT |
| txml | 5.2.1 | MIT |
| type-fest | 4.32.0 | (MIT OR CC0-1.0) |
| type-fest | 4.41.0 | (MIT OR CC0-1.0) |
| type-fest | 5.10.0 | (MIT OR CC0-1.0) |
| ua-parser-js | 1.0.41 | MIT |
| uglify-js（可选） | 3.19.3 | BSD-2-Clause |
| undici | 6.29.2 | MIT |
| undici | 7.30.5 | MIT |
| undici-types | 6.21.0 | MIT |
| unicorn-magic | 0.3.0 | MIT |
| unicount | 1.1.0 | ISC |
| unified | 11.0.5 | MIT |
| union | 0.5.0 | MIT |
| unist-util-filter | 5.0.1 | MIT |
| unist-util-is | 6.0.1 | MIT |
| unist-util-position | 5.0.0 | MIT |
| unist-util-remove-position | 5.0.0 | MIT |
| unist-util-stringify-position | 4.0.0 | MIT |
| unist-util-visit | 5.0.0 | MIT |
| unist-util-visit | 5.1.0 | MIT |
| unist-util-visit-parents | 6.0.2 | MIT |
| universalify | 2.0.1 | MIT |
| unzipper | 0.12.1 | MIT |
| update-browserslist-db | 1.4.0 | MIT |
| url-join | 4.0.1 | MIT |
| use-callback-ref | 1.3.3 | MIT |
| use-composed-ref | 1.4.0 | MIT |
| use-context-selector | 1.4.1 | MIT |
| use-isomorphic-layout-effect | 1.2.1 | MIT |
| use-latest | 1.3.0 | MIT |
| use-local-storage-state | 17.3.0 | MIT |
| use-memo-one | 1.1.3 | MIT |
| use-sidecar | 1.1.3 | MIT |
| use-stick-to-bottom | 1.1.6 | MIT |
| use-sync-external-store | 1.6.0 | MIT |
| util-deprecate | 1.0.2 | MIT |
| utrie | 1.0.2 | MIT |
| uuid | 11.1.1 | MIT |
| validate-npm-package-name | 7.0.2 | ISC |
| vega | 6.4.3 | BSD-3-Clause |
| vega-canvas | 2.0.0 | BSD-3-Clause |
| vega-crossfilter | 5.1.5 | BSD-3-Clause |
| vega-dataflow | 6.1.5 | BSD-3-Clause |
| vega-embed | 7.0.1 | BSD-3-Clause |
| vega-encode | 5.2.3 | BSD-3-Clause |
| vega-event-selector | 4.0.0 | BSD-3-Clause |
| vega-expression | 6.1.0 | BSD-3-Clause |
| vega-expression | 6.2.3 | BSD-3-Clause |
| vega-force | 5.1.4 | BSD-3-Clause |
| vega-format | 2.1.4 | BSD-3-Clause |
| vega-functions | 6.2.3 | BSD-3-Clause |
| vega-geo | 5.1.4 | BSD-3-Clause |
| vega-hierarchy | 5.1.4 | BSD-3-Clause |
| vega-interpreter | 2.3.3 | BSD-3-Clause |
| vega-label | 2.1.5 | BSD-3-Clause |
| vega-lite | 6.4.1 | BSD-3-Clause |
| vega-loader | 5.1.4 | BSD-3-Clause |
| vega-parser | 7.1.4 | BSD-3-Clause |
| vega-projection | 2.1.4 | BSD-3-Clause |
| vega-regression | 2.1.5 | BSD-3-Clause |
| vega-runtime | 7.1.4 | BSD-3-Clause |
| vega-scale | 8.1.4 | BSD-3-Clause |
| vega-scenegraph | 5.3.2 | BSD-3-Clause |
| vega-schema-url-parser | 3.0.2 | BSD-3-Clause |
| vega-selections | 6.1.6 | BSD-3-Clause |
| vega-statistics | 2.0.1 | BSD-3-Clause |
| vega-themes | 3.0.0 | BSD-3-Clause |
| vega-time | 3.3.2 | BSD-3-Clause |
| vega-tooltip | 1.0.0 | BSD-3-Clause |
| vega-transforms | 5.2.4 | BSD-3-Clause |
| vega-typings | 2.3.2 | BSD-3-Clause |
| vega-util | 2.1.4 | BSD-3-Clause |
| vega-view | 6.2.2 | BSD-3-Clause |
| vega-view-transforms | 5.2.3 | BSD-3-Clause |
| vega-voronoi | 5.1.4 | BSD-3-Clause |
| vega-wordcloud | 5.1.4 | BSD-3-Clause |
| vfile | 6.0.3 | MIT |
| vfile-location | 5.0.3 | MIT |
| vfile-message | 4.0.3 | MIT |
| void-elements | 3.1.0 | MIT |
| w3c-keyname | 2.2.8 | MIT |
| web-namespaces | 2.0.1 | MIT |
| webidl-conversions | 3.0.1 | BSD-2-Clause |
| whatwg-encoding | 2.0.0 | MIT |
| whatwg-url | 5.0.0 | MIT |
| which | 2.0.2 | ISC |
| which | 4.0.0 | ISC |
| wordwrap | 1.0.0 | MIT |
| wrap-ansi | 7.0.0 | MIT |
| wrap-ansi | 9.0.2 | MIT |
| wrappy | 1.0.2 | ISC |
| ws | 8.23.1 | MIT |
| wsl-utils | 1.0.1 | MIT |
| xmlchars | 2.2.0 | MIT |
| y18n | 5.0.8 | ISC |
| yallist | 3.1.1 | ISC |
| yaml | 2.8.3 | ISC |
| yargs | 17.7.3 | MIT |
| yargs | 18.0.0 | MIT |
| yargs-parser | 21.1.1 | ISC |
| yargs-parser | 22.0.0 | ISC |
| yocto-spinner | 1.2.2 | MIT |
| yoctocolors | 2.2.0 | MIT |
| zip-stream | 4.1.1 | MIT |
| zod | 3.25.76 | MIT |
| zod | 4.6.7 | MIT |
| zod-from-json-schema | 0.0.5 | MIT |
| zod-from-json-schema | 0.5.6 | MIT |
| zod-to-json-schema | 3.25.2 | ISC |
| zrender | 5.6.1 | BSD-3-Clause |
| zustand | 4.5.7 | MIT |
| zwitch | 2.0.4 | MIT |
| zx | 8.8.5 | Apache-2.0 |

## Python

`backend` 没有锁文件，表中版本为清单生成当天解析到的版本，用户实际安装时解析到的版本可能不同（`assistant` 按 `assistant/constraints.txt` 固定版本）。

| 包 | 版本 | 许可证 | 用在 |
| --- | --- | --- | --- |
| aiofile | 3.12.3 | Apache-2.0 | assistant |
| alembic | 1.20.1 | MIT | assistant、backend |
| annotated-doc | 0.0.7 | MIT | assistant、backend |
| annotated-types | 0.8.0 | MIT | assistant、backend |
| anyio | 4.16.0 | MIT | assistant、backend |
| APScheduler | 3.11.3 | MIT | backend |
| asynch | 0.4.1 | Apache-2.0 | backend |
| attrs | 26.1.0 | MIT | assistant |
| Authlib | 1.9.12 | BSD-3-Clause | backend |
| backports.zstd | 1.9.0 | PSF-2.0 | backend |
| bcrypt | 5.1.0 | Apache-2.0 | backend |
| beartype | 0.23.1 | MIT | assistant |
| bitarray | 3.13.0 | PSF-2.0 | backend |
| boto3 | 1.45.5 | Apache-2.0 | backend |
| botocore | 1.45.5 | Apache-2.0 | backend |
| cachetools | 8.0.3 | MIT | assistant |
| caio | 0.12.10 | Apache-2.0 | assistant |
| certifi | 2026.11.20 | MPL-2.0 | assistant、backend |
| cffi | 2.1.1 | MIT-0 | assistant、backend |
| charset-normalizer | 3.5.3 | MIT | assistant、backend |
| ciso8601 | 2.4.1 | MIT | backend |
| click | 8.5.1 | BSD-3-Clause | assistant、backend |
| clickhouse-connect | 1.14.0 | Apache-2.0 | backend |
| clickhouse-driver | 0.2.11 | MIT | backend |
| clickhouse-sqlalchemy | 0.3.2 | MIT | backend |
| cryptography | 50.0.2 | Apache-2.0 OR BSD-3-Clause | assistant |
| cryptography | 51.0.1 | Apache-2.0 OR BSD-3-Clause | backend |
| dnspython | 2.9.2 | ISC | assistant |
| duckdb | 1.5.6 | MIT | backend |
| duckdb_engine | 0.17.0 | MIT | backend |
| dulwich | 1.2.22 | Apache-2.0 OR GPL-2.0-or-later | backend |
| email-validator | 2.4.0 | Unlicense | assistant |
| et_xmlfile | 2.0.0 | MIT | backend |
| exceptiongroup | 1.3.2 | MIT | assistant |
| fastapi | 0.165.0 | MIT | assistant |
| fastapi | 0.168.3 | MIT | backend |
| fastmcp-slim | 4.2.6 | Apache-2.0 | assistant |
| genai-prices | 0.2.5 | MIT | assistant |
| greenlet | 3.5.6 | MIT AND PSF-2.0 | assistant、backend |
| griffelib | 2.4.1 | ISC | assistant |
| h11 | 0.16.0 | MIT | assistant、backend |
| httpcore | 1.0.9 | BSD-3-Clause | assistant、backend |
| httpcore2 | 2.16.2 | BSD-3-Clause | assistant |
| httptools | 0.9.0 | MIT | assistant、backend |
| httpx | 0.29.0 | BSD-3-Clause | assistant、backend |
| httpx2 | 2.16.2 | BSD-3-Clause | assistant |
| idna | 3.20 | BSD-3-Clause | assistant |
| idna | 3.22 | BSD-3-Clause | backend |
| ijson | 3.6.0 | BSD-3-Clause AND ISC | backend |
| impyla | 0.24.0 | Apache-2.0 | backend |
| invoke | 3.0.3 | BSD-2-Clause | backend |
| itsdangerous | 2.2.0 | BSD-3-Clause | backend |
| Jinja2 | 3.1.6 | BSD-3-Clause | backend |
| jiter | 0.19.0 | MIT | assistant |
| jmespath | 1.1.0 | MIT | backend |
| joserfc | 1.8.0 | BSD-3-Clause | backend |
| jsonpath-ng | 1.18.0 | Apache-2.0 | backend |
| jsonschema | 4.26.0 | MIT | assistant |
| jsonschema-specifications | 2025.9.1 | MIT | assistant |
| logfire-api | 6.0.1 | MIT | assistant |
| lz4 | 4.4.5 | BSD-3-Clause | backend |
| Mako | 1.4.3 | MIT | assistant、backend |
| markdown-it-py | 4.3.0 | MIT | assistant |
| MarkupSafe | 3.0.4 | BSD-3-Clause | assistant、backend |
| mcp | 2.3.0 | MIT | assistant |
| mcp-types | 2.3.0 | MIT | assistant |
| mdurl | 0.1.2 | MIT | assistant |
| openai | 3.60.0 | Apache-2.0 | assistant |
| openpyxl | 3.1.5 | MIT | backend |
| opentelemetry-api | 1.45.2 | Apache-2.0 | assistant |
| opentelemetry-api | 1.46.2 | Apache-2.0 | backend |
| oracledb | 26.2.0 | UPL-1.0 OR Apache-2.0 | backend |
| packaging | 26.4 | Apache-2.0 OR BSD-2-Clause | backend |
| paramiko | 5.1.0 | LGPL-2.1-only | backend |
| platformdirs | 4.14.9 | MIT | assistant |
| psycopg | 3.3.10 | LGPL-3.0-only | backend |
| psycopg | 3.3.9 | LGPL-3.0-only | assistant |
| psycopg-binary | 3.3.10 | LGPL-3.0-only | backend |
| psycopg-binary | 3.3.9 | LGPL-3.0-only | assistant |
| pure-sasl | 0.6.2 | MIT | backend |
| py-key-value-aio | 0.5.0 | Apache-2.0 | assistant |
| pyarrow | 26.0.1 | Apache-2.0 | backend |
| pycparser | 3.12 | BSD-3-Clause | assistant、backend |
| pydantic | 2.14.4 | MIT | assistant、backend |
| pydantic-ai-slim | 2.77.0 | MIT | assistant |
| pydantic-graph | 2.77.0 | MIT | assistant |
| pydantic-settings | 2.16.3 | MIT | assistant |
| pydantic-settings | 2.16.4 | MIT | backend |
| pydantic_core | 2.50.5 | MIT | assistant、backend |
| Pygments | 2.21.0 | BSD-2-Clause | assistant |
| PyJWT | 2.15.1 | MIT | assistant、backend |
| pymssql | 2.4.8 | LGPL-2.1-or-later | backend |
| PyMySQL | 1.2.4 | MIT | backend |
| PyNaCl | 1.6.2 | Apache-2.0 | backend |
| pypinyin | 0.55.0 | MIT | backend |
| python-dateutil | 4.0.0 | BSD-3-Clause | backend |
| python-dotenv | 1.2.4 | BSD-3-Clause | assistant、backend |
| python-multipart | 0.0.34 | Apache-2.0 | assistant |
| python-multipart | 0.0.37 | Apache-2.0 | backend |
| pytz | 2026.6 | MIT | backend |
| PyYAML | 6.0.4 | MIT | assistant |
| PyYAML | 6.0.5 | MIT | backend |
| referencing | 0.37.0 | MIT | assistant |
| regex | 2026.11.25 | Apache-2.0 AND CNRI-Python | assistant |
| requests | 2.34.2 | Apache-2.0 | assistant、backend |
| rich | 15.0.0 | MIT | assistant |
| rpds-py | 2026.9.1 | MIT | assistant |
| ruamel.yaml | 0.19.1 | MIT | backend |
| s3transfer | 0.19.4 | Apache-2.0 | backend |
| six | 1.17.0 | MIT | backend |
| sniffio | 1.3.1 | MIT OR Apache-2.0 | assistant |
| SQLAlchemy | 2.0.59 | MIT | backend |
| SQLAlchemy | 2.1.9 | MIT | assistant |
| sqlglot | 30.35.0 | MIT | backend |
| sse-starlette | 3.7.1 | BSD-3-Clause | assistant |
| sshtunnel | 0.5.1 | MIT | backend |
| starlette | 1.10.0 | BSD-3-Clause | assistant |
| starlette | 1.11.2 | BSD-3-Clause | backend |
| structlog | 26.1.0 | MIT OR Apache-2.0 | backend |
| thrift | 0.25.0 | Apache-2.0 | backend |
| thrift-sasl | 0.4.3 | Apache-2.0 | backend |
| tiktoken | 0.14.0 | MIT | assistant |
| truststore | 0.10.5 | MIT | assistant |
| typing-inspection | 0.4.5 | MIT | assistant、backend |
| typing_extensions | 4.16.0 | PSF-2.0 | assistant、backend |
| tzdata | 2026.6 | Apache-2.0 | backend |
| tzlocal | 5.4.5 | MIT | backend |
| urllib3 | 2.8.0 | MIT | assistant |
| urllib3 | 2.8.1 | MIT | backend |
| uvicorn | 0.55.0 | BSD-3-Clause | assistant |
| uvicorn | 0.58.0 | BSD-3-Clause | backend |
| uvloop | 0.23.0 | MIT | assistant |
| uvloop | 0.24.0 | MIT | backend |
| watchfiles | 1.3.0 | MIT | assistant、backend |
| websockets | 17.4 | BSD-3-Clause | assistant、backend |
