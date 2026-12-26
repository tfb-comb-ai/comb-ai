# 第三方代码声明

本仓库的 `frontend/lightdash/` 等目录来自上游开源项目，各自的来源与许可见该目录下的 `UPSTREAM.md` 等说明。
下面列的是**直接借用了源码思路 / 规则并改写进我们自己代码里**的 MIT 许可项目——许可要求在使用了它的实质部分的副本里保留版权声明和许可全文。
通过包管理器安装的前端、Python 依赖逐个列在 [THIRD_PARTY_NOTICES_DEPENDENCIES.md](THIRD_PARTY_NOTICES_DEPENDENCIES.md)（脚本生成）；
开源前的许可审计结论在本文末尾「许可审计」一节。

## pi（badlogic/pi-mono）

- 来源：https://github.com/badlogic/pi-mono （`packages/coding-agent/src/core/tools/edit-diff.ts`、`edit.ts`、`prompt-templates.ts`）
- 我们用到的：
  - 近似匹配的流程与规整规则（先精确、后近似、近似里也必须唯一；行尾空白、弯引号、各种破折号、特殊空格的折叠）→
    `frontend/lib/assistant/fuzzy-text.ts`。改写：不做 NFKC，用“规整后下标 → 原文下标”的映射，只替换匹配到的那一段；
  - 编辑工具参数的容错读入（`edits` 被写成 JSON 字符串、单个对象）的做法 → `assistant/shuzi_assistant/proposals.py`、
    `frontend/lib/assistant/proposal-view.ts`。
  - 提示词模板的参数切分与替换（`packages/coding-agent/src/core/prompt-templates.ts` 的 `parseCommandArgs`、`substituteArgs`）→
    `frontend/lib/assistant/template.ts`。改写：只保留 `$1`、`$@`、`${N:-默认}` 三种写法（去掉 `$ARGUMENTS` 和 `${@:N}` 切片）。
- 许可（原文）：

    MIT License
    
    Copyright (c) 2025 Mario Zechner
    
    Permission is hereby granted, free of charge, to any person obtaining a copy
    of this software and associated documentation files (the "Software"), to deal
    in the Software without restriction, including without limitation the rights
    to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
    copies of the Software, and to permit persons to whom the Software is
    furnished to do so, subject to the following conditions:
    
    The above copyright notice and this permission notice shall be included in all
    copies or substantial portions of the Software.
    
    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
    OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
    SOFTWARE.

## PEV2 离线页面（`frontend/public/vendor/pev2/`）

`frontend/public/vendor/pev2/` 是 `npm run vendor:pev2` 的构建产物（源在 `frontend/pev2-frame/`），把下面这些原样打进一个 js 和一个 css，
在查询性能分析里用 `<iframe sandbox="allow-scripts">` 显示执行计划。它们没有改写，只是随包分发，所以各自的版权声明和许可要在这里保留。
PEV2 的发布包（`node_modules/pev2/dist/pev2.es.js`，只 `import "vue"`）已经把下面这些库（Vue、Bootstrap 除外；lodash、Tippy.js、Popper、splitpanes、d3-hierarchy 都在它里面，不是我们另打的）自己打好，所以表里的版本是我们 `node_modules` 里装到的、与 PEV2 1.25.0 依赖声明相符的版本，仅供参考；Vue 和 Bootstrap 是我们这边打进去的，版本以 `frontend/package-lock.json` 为准。

### PEV2 1.25.0 — PostgreSQL License

- 来源：https://github.com/dalibo/pev2
- 许可（原文）：

    Copyright (c) 2019, Dalibo

    Permission to use, copy, modify, and distribute this software and its documentation for any purpose, without fee, and without a written agreement is hereby granted, provided that the above copyright notice and this paragraph and the following two paragraphs appear in all copies.

    IN NO EVENT SHALL DALIBO BE LIABLE TO ANY PARTY FOR DIRECT, INDIRECT, SPECIAL, INCIDENTAL, OR CONSEQUENTIAL DAMAGES, INCLUDING LOST PROFITS, ARISING OUT OF THE USE OF THIS SOFTWARE AND ITS DOCUMENTATION, EVEN IF DALIBO HAS BEEN ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

    DALIBO SPECIFICALLY DISCLAIMS ANY WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE. THE SOFTWARE PROVIDED HEREUNDER IS ON AN "AS IS" BASIS, AND DALIBO HAS NO OBLIGATIONS TO PROVIDE MAINTENANCE, SUPPORT, UPDATES, ENHANCEMENTS, OR MODIFICATIONS.

### 随 PEV2 一起打进去的库

| 库 | 版本 | 许可证 | 版权 |
| --- | --- | --- | --- |
| Vue（vue、@vue/\*） | 3.5.44 | MIT | Copyright (c) 2018-present, Yuxi (Evan) You |
| Bootstrap（只用 css） | 5.3.8 | MIT | Copyright (c) 2011-2025 The Bootstrap Authors |
| Motion（framer-motion、motion-dom、motion-utils） | 12.x | MIT | Copyright (c) 2018 Framer B.V.；Copyright (c) 2024 Motion B.V. |
| splitpanes | 4.1.2 | MIT | Copyright (c) 2018 Antoni Andre |
| Tippy.js | 6.3.7 | MIT | Copyright (c) 2017-present atomiks |
| Popper（@popperjs/core） | 2.11.8 | MIT | Copyright (c) 2019 Federico Zivolo |
| vue-clipboard3 | 2.0.0 | MIT | Copyright (c) 2020 Jamie Curnow |
| lodash | 4.18.1 | MIT | Copyright OpenJS Foundation and other contributors；基于 Underscore.js，Copyright Jeremy Ashkenas, DocumentCloud and Investigative Reporters & Editors |
| Font Awesome Free（@fortawesome/fontawesome-svg-core、vue-fontawesome、free-solid-svg-icons、free-regular-svg-icons） | 6.7.x / 3.x / 6.7.x / 7.x | 图标 CC BY 4.0；字体 SIL OFL 1.1（页面不带字体文件，只用 SVG 图标）；代码 MIT | Copyright (c) 2024 Fonticons, Inc.（https://fontawesome.com/license/free） |
| d3-selection、d3-transition、d3-interpolate、d3-scale、d3-zoom、d3-drag、d3-color、d3-timer、d3-dispatch、d3-brush（d3-format、d3-array、d3-path 同） | 3.x / 4.x | ISC | Copyright 2010-2026 Mike Bostock（各包年份略有不同，见各包 LICENSE） |
| d3-ease | 3.0.1 | BSD-3-Clause | Copyright 2010-2021 Mike Bostock；Copyright 2001 Robert Penner |
| d3-hierarchy（d3-flextree 自带的那份） | 1.1.9 | BSD-3-Clause | Copyright 2010-2016 Mike Bostock |
| highlight.js | 11.10.0 | BSD-3-Clause | Copyright (c) 2006, Ivan Sagalaev |
| d3-flextree | 2.1.2 | WTFPL | Copyright (C) 2004 Sam Hocevar（许可证文本是 WTFPL v2 本身，随包分发不受限制） |

许可证原文（MIT / ISC / BSD-3-Clause 三份各一份，上表按名字对应；表里的 Font Awesome 图标与字体各自的条款见 https://fontawesome.com/license/free ）：

    MIT License

    Permission is hereby granted, free of charge, to any person obtaining a copy
    of this software and associated documentation files (the "Software"), to deal
    in the Software without restriction, including without limitation the rights
    to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
    copies of the Software, and to permit persons to whom the Software is
    furnished to do so, subject to the following conditions:

    The above copyright notice and this permission notice shall be included in all
    copies or substantial portions of the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
    OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
    SOFTWARE.

    ISC License

    Permission to use, copy, modify, and/or distribute this software for any purpose
    with or without fee is hereby granted, provided that the above copyright notice
    and this permission notice appear in all copies.

    THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
    REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
    FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
    INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
    OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
    TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
    THIS SOFTWARE.

    BSD 3-Clause License

    Redistribution and use in source and binary forms, with or without modification,
    are permitted provided that the following conditions are met:

    * Redistributions of source code must retain the above copyright notice, this
      list of conditions and the following disclaimer.

    * Redistributions in binary form must reproduce the above copyright notice,
      this list of conditions and the following disclaimer in the documentation
      and/or other materials provided with the distribution.

    * Neither the name of the copyright holder nor the names of its contributors
      may be used to endorse or promote products derived from this software
      without specific prior written permission.

    THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
    ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
    WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
    DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR
    ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
    (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
    LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON
    ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
    (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
    SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

## LobeHub Icons（lobehub/lobe-icons）

- 来源：https://github.com/lobehub/lobe-icons ，npm 包 `@lobehub/icons-static-svg` 1.102.0
- 我们用到的：23 个大模型 / 服务商品牌的静态 SVG，原样放在 `frontend/public/model-icons/`，由
  `frontend/lib/assistant/model-brand.ts` 按大模型名字和服务商名字匹配，显示在对话输入框的大模型选择器里。
  各品牌的标志是各自所有者的商标，这里只用来标明是哪家的大模型。
- 许可（MIT）：

    MIT License

    Copyright (c) 2023 LobeHub

    Permission is hereby granted, free of charge, to any person obtaining a copy
    of this software and associated documentation files (the "Software"), to deal
    in the Software without restriction, including without limitation the rights
    to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
    copies of the Software, and to permit persons to whom the Software is
    furnished to do so, subject to the following conditions:

    The above copyright notice and this permission notice shall be included in all
    copies or substantial portions of the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
    OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
    SOFTWARE.

## 页面可选库（随前端产物分发，供助手写的 HTML 页面加载）

`frontend/scripts/sync-page-libs.mjs` 把下面几个 npm 包的发行文件原样拷到 `public/page-libs/`，不做修改：

- Apache ECharts（`echarts` 5.6.0）：Apache License 2.0，https://github.com/apache/echarts
- Tailwind CSS 浏览器构建（`@tailwindcss/browser` 4.3.3）：MIT，https://github.com/tailwindlabs/tailwindcss
- CountUp.js（`countup.js` 2.10.1）：MIT，https://github.com/inorganik/countUp.js
- Tabulator（`tabulator-tables` 6.7.1）：MIT，https://github.com/olifolkerd/tabulator —— 表格组件用；脚本拷到 `public/page-libs/`，
  基础样式 `tabulator_simple.min.css` 原样拷了一份在 `assistant/shuzi_assistant/page_kit/components/table/v1/tabulator.css`
  （页面的 CSP 只让样式来自 `page-kit`，所以随组件包走），外观由同目录的 `style.css` 覆盖
- Penpal（`penpal` 8.0.1）：MIT，https://github.com/Aaronius/penpal —— 编辑模式里宿主和隔离框之间的调用；
  只在自己的页面、看着最新一版时由宿主注入，页面自己用不到
- html-to-image（`html-to-image` 1.11.13）：MIT，Copyright (c) 2017-2025 W.Y.，https://github.com/bubkoo/html-to-image ——
  任意元素截图；只在自己的页面（拾取 / 编辑）由宿主注入，页面自己用不到

各包的许可全文在其 npm 包内（`node_modules/<包>/LICENSE*`），随依赖安装。

## 页面托管字体（随前端产物分发，供 HTML 页面的风格加载）

`frontend/scripts/build-page-fonts.py` 从下面的字体切子集（GB2312 一级字 + ASCII + 常用标点）、转成 woff2，
放在 `frontend/public/page-kit/fonts/`，只供页面加载，不单独售卖。都以 SIL Open Font License 1.1 发布
（https://openfontlicense.org），许可全文是同一目录下的 `OFL-*.txt`（各项目仓库里的原文，未改）。
用户导出离线 HTML 时，`frontend/lib/page-export.ts` 会把页面所用风格引用的字体（思源宋体）转成 base64 嵌进导出的文件，字体随那份文件一起流转，仍按 OFL 1.1 授权；
所用字体的 OFL 全文写在导出文件样式最前面的注释里，只带实际嵌进去的那几款：

- 思源宋体 Noto Serif SC（`noto-serif-sc-400/700.woff2`）：字体文件里写的是 (c) 2017-2024 Adobe (http://www.adobe.com/).，
  上游 `OFL.txt` 的版权行是 Copyright 2012 Google Inc. All Rights Reserved.，两处都照录。
  https://github.com/google/fonts/tree/main/ofl/notoserifsc

## 编辑模式的源码定位（前端依赖，打进前端产物）

HTML 页面的编辑模式（`frontend/lib/assistant/page-source.ts`）用下面两个库认标签、按位置改源码，未修改：

- parse5（`parse5` 8.1.1）：MIT，Copyright (c) 2013-2019 Ivan Nikulin，https://github.com/inikulin/parse5
- magic-string（`magic-string` 0.30.21）：MIT，Copyright 2018 Rich Harris，https://github.com/rich-harris/magic-string

编辑面板的容器样式一组参考了 Onlook（Apache-2.0，https://github.com/onlook-dev/onlook）样式面板的分组方式，没有引入它的代码。

## GrapesJS（GrapesJS/grapesjs，编辑面板的数字框与三种状态）

- 来源：https://github.com/GrapesJS/grapesjs （读的是 `dev` 上的提交 `bf2d83c`（2026-11-13），`packages/core/src/style_manager/`、
  `packages/core/src/domain_abstract/ui/InputNumber.ts`；选型见编辑模式设计 §8）。
- 改编进我们代码里的：`frontend/lib/assistant/scrub.ts` 的拖动调值（`moveIncrement`：位移 × 步长）和按步长小数位取整
  （`normalizeValue`），改成在标签上横向拖、每 2 像素一步；面板“写在元素上的值（可单项清除）/ 继承或计算来的值”两种状态
  照 `PropertyView.updateStatus` 的做法（`frontend/components/assistant/style-field.tsx`，自己写的 React）。
  按键约定（Shift ×10、Alt ×0.1）取自 Chrome DevTools 的习惯；Webstudio（AGPL-3.0）只借了“在标签上拖动”这个思路，没有看、没有用它的代码。
- 许可（原文）：

    Copyright (c) 2017-current, Artur Arseniev
    All rights reserved.

    Redistribution and use in source and binary forms, with or without modification,
    are permitted provided that the following conditions are met:

    - Redistributions of source code must retain the above copyright notice, this
      list of conditions and the following disclaimer.
    - Redistributions in binary form must reproduce the above copyright notice, this
      list of conditions and the following disclaimer in the documentation and/or
      other materials provided with the distribution.
    - Neither the name "GrapesJS" nor the names of its contributors may be
      used to endorse or promote products derived from this software without
      specific prior written permission.

    THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
    ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
    WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
    DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR
    ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
    (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
    LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON
    ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
    (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
    SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

## affectUI（flohoeller/affectui，免费件）

- 来源：https://www.affectui.com （仓库 https://github.com/flohoeller/affectui ），经 shadcn 注册库 `@affectui` 安装
- 我们用到的：`tool-call-card-clean`、`thinking-loader-clean` 两个文件，放在 `frontend/components/affect/`
  （`tool-call-card.tsx`、`thinking-loader.tsx`），用在 AI 对话的「思考过程」里。改过：界面文字换成八语种、
  颜色映射到我们的主题变量（`theme.css`）。只用免费件；affectUI Pro 是付费件，不进本仓库。
- 许可（MIT）：

    MIT License

    Copyright (c) 2026 Florian Höller (adfects)

    Permission is hereby granted, free of charge, to any person obtaining a copy
    of this software and associated documentation files (the "Software"), to deal
    in the Software without restriction, including without limitation the rights
    to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
    copies of the Software, and to permit persons to whom the Software is
    furnished to do so, subject to the following conditions:

    The above copyright notice and this permission notice shall be included in all
    copies or substantial portions of the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
    OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
    SOFTWARE.

## AnimateIcons（Avijit07x/animateicons）

- 来源：https://animateicons.in （仓库 https://github.com/Avijit07x/animateicons ），经 shadcn 注册库 `@animateicons` 安装
- 我们用到的：20 个 Lucide 风格的动画图标，放在 `frontend/components/icons/animated/`。改过：去掉外层 div、
  悬停改由所在的按钮触发（`host-hover.ts`）、默认时长 ×0.6、带上和 lucide 相同的类名。
- 许可（MIT）：

    MIT License

    Copyright (c) 2025 Avijit Dey

    Permission is hereby granted, free of charge, to any person obtaining a copy
    of this software and associated documentation files (the "Software"), to deal
    in the Software without restriction, including without limitation the rights
    to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
    copies of the Software, and to permit persons to whom the Software is
    furnished to do so, subject to the following conditions:

    The above copyright notice and this permission notice shall be included in all
    copies or substantial portions of the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
    OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
    SOFTWARE.

## Animate UI（imskyleen/animate-ui）

- 来源：https://github.com/imskyleen/animate-ui ，提交 `38b917762e3b6059c06a7af703071ba11a89091e`（2025-09-15）。
- 我们用到的：Radix 版的 Tabs、ToggleGroup、Toggle、Switch、Checkbox、SlidingNumber 及其原语，放在
  `frontend/components/animate-ui/`，外观改成和 `components/ui/` 一致；随它们一起来的还有
  `frontend/hooks/use-controlled-state.tsx`、`use-auto-height.tsx`、`use-is-in-view.tsx` 和
  `frontend/lib/get-strict-context.tsx`。
- 许可：**MIT**，只限上面这个提交。它是上游改许可之前的最后一版，下一个提交（2025-09-16）起是
  MIT + Commons Clause，不允许再分发组件本身，和本项目的开源许可冲突。`frontend/components.json`
  里的 `@animate-ui` 因此钉在这个提交上；**不要改回 animate-ui.com，也不要删掉这一行**——
  shadcn 的公共目录里有同名注册库，删了照样会装到新版。
  原文：

    MIT License

    Copyright (c) 2025 Elliot Sutton

    Permission is hereby granted, free of charge, to any person obtaining a copy
    of this software and associated documentation files (the "Software"), to deal
    in the Software without restriction, including without limitation the rights
    to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
    copies of the Software, and to permit persons to whom the Software is
    furnished to do so, subject to the following conditions:

    The above copyright notice and this permission notice shall be included in all
    copies or substantial portions of the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
    OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
    SOFTWARE.

## 标准 Office（在线编辑 xlsx / docx / pptx）

2026-11-21 起标准 Office 是 Craft 套件的官方发布物，原样部署、不改一个字节（版本和哈希在 `assistant/craft/versions.yml`）。
SheetJS 社区版不再随产品分发；Univer 那一套 2026-11-22 作为「Web 版」加回来了，见下一节。

- **GridCraft / WordCraft / DeckCraft**（storytold 发布的网页版 `<app>-web-<版本>.zip`，部署在 `/craft/<app>@<版本>/`；
  官方命令行 `<app>-cli` 在 `shuzi-craft-exec` 镜像里）：MIT 或 Apache-2.0 任选，
  Copyright (c) 2026 ArtCraft Team and the GridCraft / WordCraft / DeckCraft contributors，https://github.com/storytold 。
  许可原文和 NOTICE 在每个包里（`LICENSE-MIT`、`LICENSE-APACHE`、`NOTICE`、`ATTRIBUTION.md`，原样部署）；
  ArtCraft 的名称和标志是商标，不在开源许可范围内，我们的界面上不用它们。WordCraft 网页包自带的字体（BIZ UD 明朝 / P ゴシック、
  霞鹜文楷 Lite）是 SIL OFL 1.1，许可原文在包里（`OFL-*.txt`）。
- **Noto Sans CJK SC**（`NotoSansCJKsc-Regular.otf`，取自 storytold/craft-fonts 提交 26a79230，部署在 `/craft/fonts/`，
  打开文档 / 演示后交给应用的 `font.add`）：SIL Open Font License 1.1，Copyright 2014-2021 Adobe (http://www.adobe.com/)，
  with Reserved Font Name 'Source'。
- **PptxGenJS**（`pptxgenjs` 4.0.1，只用来新建空白演示，看板导出 PPT 也用它）：MIT，Copyright (c) 2015-2022 Brent Ely，https://github.com/gitbrent/PptxGenJS 。
- **JSZip**（`jszip` 3.10.1，生成新建的空白表格 / 文档、读写表格的自定义属性）：MIT 或 GPLv3 双许可，我们按 MIT 使用，
  Copyright (c) 2009-2016 Stuart Knightley, David Duponchel, Franz Buchinger, António Afonso，https://github.com/Stuk/jszip 。

## Web 版 Office（在线编辑 xlsx / docx / pptx，前端依赖与搬来的代码）

2026-11-21 第 4 批删掉、2026-11-22 加回来：
Office 页签的档位是 Web 版 / 标准版 / 高阶版，这一节是 Web 版用的。

- **Univer 开源版**（`@univerjs/presets`、`@univerjs/preset-sheets-core`、`@univerjs/preset-sheets-conditional-formatting`、
  `@univerjs/preset-sheets-drawing`、`@univerjs/preset-docs-core`、`@univerjs/preset-docs-drawing` 1.5.0 及其依赖的 `@univerjs/*`）：
  Apache-2.0，Copyright 2023-present DreamNum Co., Ltd.，https://github.com/dream-num/univer 。
  **只用开源包，不用 `@univerjs-pro/*`、不用任何 Univer 授权**（`frontend/lib/office/no-pro.test.ts` 守着）。
- **what-iff**（theimaginaryfoundation/what-iff，PR #461 的 xlsx / docx 转换器，取自提交 696f56ac）：Apache-2.0，
  Copyright 2026 Imagination Foundry，https://github.com/theimaginaryfoundation/what-iff 。
  搬到 `frontend/lib/office/vendor/what-iff/`（许可原文同目录 `LICENSE`），每个文件头写明出处和我们改了什么：
  import 路径、Angular signal 换成 `signal-shim.ts`、openpyxl 文件的 ExcelJS 预处理（`lib/office/exceljs-prepass.ts`）、
  列表编号的起始值（Univer 的 `startNumber` 是偏移）、单栏的 `w:cols` 栏间距。
  第 2 阶段另搬了它的 pptx 转换器（`pptx/`：deck 数据结构、pptxtojson → deck、在原包上打补丁的导出）和幻灯片编辑器的纯函数部分
  （`slides/`：改法、预设形状的 SVG 路径、文字 ↔ HTML）；我们的改动在文件里标 `SHUZI`：没改的文字格式照原样留着（主题色不变成固定色）、
  字体同时写 `a:ea`、编辑器里插入的表格写进文件、表格列宽行高按改动写回。它的幻灯片编辑器界面（Angular）没有搬，
  `frontend/components/office/slides-editor.tsx` 是我们用 React 重写的。
- **pptxtojson**（`pptxtojson` 2.2.0，读 pptx）：MIT，Copyright (c) 2020-present pipipi-pikachu，https://github.com/pipipi-pikachu/pptxtojson ；
  它依赖的 `txml` 5（MIT）、`tinycolor2` 1.6（MIT）。
- **Casual Sheets**（Casual Office，`packages/sdk/src/charts/ChartLayer.tsx`、`univer-dom.ts`）：Apache-2.0，Copyright 2026 Casual Office。
  没有搬它的文件；`frontend/components/office/office-editor.tsx` 的图表层照它的定位算法（视口起始格 + 偏移、行号栏 / 列标栏）重写，补了冻结窗格。
- **ExcelJS**（`exceljs` 4.4.0）：MIT，Copyright (c) 2014-2019 Guyon Roche，https://github.com/exceljs/exceljs 。
- **ECharts**（已有依赖）：表格里的图表层。

## Orca（stablyai/orca，代码阅读、Markdown 预览、页面元素拾取）

- 来源：https://github.com/stablyai/orca （读的是 `main` 上 2026-11-14 的提交 `7348dca9`）。
- 改编进我们代码里的（文件头都写着“改编自 Orca（MIT）+ 原路径”，`frontend/lib/third-party-orca.test.ts` 核对这张清单）：
  - `frontend/lib/file-viewer.ts`：前 8192 字节有 NUL 算二进制（`src/shared/file-preview/binary-buffer.ts`）；
  - `frontend/lib/selection-copy.ts`：围栏长度、整行选中的末行规则、带位置的复制写法（`contextual-copy/selection-copy.ts`）；
  - `frontend/lib/markdown/github-callouts.ts`：GitHub 提示块（`shared/github/markdown/github-callouts.ts`、`lib/markdown/remark-github-callouts.ts`）；
  - `frontend/lib/markdown/prose-url-boundary.ts`：裸链接停在中文标点前（`shared/prose-url-boundary.ts`、`remark-autolink-literal-prose-boundary.ts`）；
  - `frontend/lib/markdown/pipeline.ts`：清洗白名单和插件顺序（`markdown-preview-plugins.ts`，去掉 `file:` 和 `[[文档]]`）；
  - `frontend/lib/markdown/toc.ts`：目录（`markdown/navigation/markdown-table-of-contents.ts`）；
  - `frontend/lib/data-app.ts` 里 `PICK_JS` 的高亮层（closed shadow root + popover top layer）、选择器、计算后样式、无障碍名、属性遮蔽
    （`main/browser/element-grab/grab-guest-*.ts`，改成 ES5、加 `pk` 前缀、结果走 `postMessage`），宿主再校验（`browser-grab-payload.ts` 的预算）。
- 许可（原文）：

    MIT License
    
    Copyright (c) 2026 Lovecast Inc.
    
    Permission is hereby granted, free of charge, to any person obtaining a copy
    of this software and associated documentation files (the "Software"), to deal
    in the Software without restriction, including without limitation the rights
    to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
    copies of the Software, and to permit persons to whom the Software is
    furnished to do so, subject to the following conditions:
    
    The above copyright notice and this permission notice shall be included in all
    copies or substantial portions of the Software.
    
    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
    OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
    SOFTWARE.

## 界面字体（`frontend/app/fonts/`）

Fontsource 5.3.0 的 latin 子集，随仓库和前端产物分发，未修改。都以 SIL Open Font License 1.1 发布，许可原文是同目录的 `OFL-*.txt`：

- IBM Plex Sans / IBM Plex Mono：Copyright 2019 IBM Corp.，https://github.com/IBM/plex
- Inter：Copyright 2016 The Inter Project Authors，https://github.com/rsms/inter
- Instrument Serif：Copyright 2022 The Instrument Serif Project Authors，https://github.com/Instrument/instrument-serif

## shadcn/ui、Kibo UI、AI Elements（经 shadcn 注册库拷进来的组件源码）

- **shadcn/ui**（`frontend/components/ui/`）：MIT，Copyright (c) 2023 shadcn，https://github.com/shadcn-ui/ui 。拷入后按我们的外观改过。
- **Kibo UI**（`frontend/components/kibo-ui/`：`choicebox`、`theme-switcher`）：MIT，Copyright (c) 2023 — Present shadcnblocks，
  https://github.com/haydenbleasel/kibo 。
- **AI Elements**（`frontend/components/ai-elements/`，连带的 `components/ui/hover-card.tsx`、`button-group.tsx`）：Apache License 2.0，
  Copyright 2023 Vercel, Inc.，https://github.com/vercel/ai-elements 。来源和改动见同目录 `SOURCE.md`。

## Lightdash（`frontend/lightdash/`）

- 来源：https://github.com/lightdash/lightdash ，tag 2.302.1（`frontend/lightdash/upstream.json`）。
- 许可：只引入 MIT 部分，许可原文是 `frontend/lightdash/LICENSE`；上游 `packages/backend/src/ee` 的企业许可代码不引入，
  边界和同步办法见 `frontend/lightdash/UPSTREAM.md`。Copyright (c) 2021-present Telescope Technology Limited（trading as “Lightdash”）。

## 构建时拷进前端产物的发行文件（不进 git，`predev` / `prebuild` 生成）

都原样拷贝、不修改，许可原文在各自的 npm 包里：

- **Perspective**（`@perspective-dev/*` 5.5.0 → `public/vendor/perspective/`，`scripts/sync-perspective.mjs`）：Apache License 2.0，
  https://github.com/perspective-dev/perspective
- **PDF.js**（`pdfjs-dist` 6.4.299 → `public/pdfjs/`，`scripts/sync-pdfjs.mjs`）：Apache License 2.0，Copyright Mozilla，
  https://github.com/mozilla/pdf.js 。其中 `standard_fonts/` 的 Foxit 字体是 BSD 式许可（Copyright 2014 PDFium Authors，原文
  `LICENSE_FOXIT`），Liberation Sans 是 GPL-2.0 加字体例外（Red Hat，原文 `LICENSE_LIBERATION`）；两者都是单独的字体文件，
  只供 PDF 预览加载，不和我们的代码合在一起。
- **Craft 网页包**（→ `public/craft/`，`scripts/sync-craft.mjs`）：见上文「标准 Office」。

## Docker 基础镜像

镜像是我们构建时拉取的，不随源码分发；用户自己构建或拉我们发布的镜像时，镜像里的系统软件按各自许可（大多是 GPL / LGPL /
宽松许可）随基础镜像一起分发，属于聚合，不影响本项目的许可。

| 用途 | 镜像 | 主要许可 |
| --- | --- | --- |
| 后端、助手、craft-exec | `python:3.12-slim`（Debian） | Python：PSF-2.0；系统软件按 Debian 各包 |
| 前端构建 | `node:22-alpine` | Node.js：MIT；系统软件按 Alpine 各包 |
| 前端运行 | `nginx:1.30-alpine` | nginx：BSD-2-Clause |
| cube-agent | `node:22.12.0-alpine3.21` | 同上 |
| 语义计算 | `cubejs/cube:v1.8.31-jdk`、`cubejs/cubestore:v1.8.31` | Cube Core：Apache-2.0；JDK：GPL-2.0 加 Classpath 例外 |
| 控制平面 | `postgres:16-alpine` | PostgreSQL License |

`docker/compose.warehouse-test.yml` 里的 Spark、Hive、Impala、Doris（Apache-2.0）只给测试用，不是产品的一部分。

## Natural Earth（区域地图内置底图，`frontend/public/geojson/`）

- 来源：https://github.com/nvkelso/natural-earth-vector ，tag v5.1.2 的 `geojson/ne_50m_admin_1_states_provinces`。
- 许可：公有领域（public domain），不要求署名，https://www.naturalearthdata.com/about/terms-of-use/ 。
- 改动：只生成 `us-states.geojson`：取美国 51 个州级单位，留 `name` / `code`，坐标取整到 3 位小数。不内置世界底图。
  生成脚本是 `frontend/scripts/build-geojson-basemaps.py`，文件头写明下载地址和每一步处理。

## 许可审计（2026-12-20）

范围：社区版会带上的东西，也就是 `scripts/delivery_paths.py` 的 `INTERNAL`、`ENTERPRISE` 删掉之后剩下的源码，前端运行时依赖
（`frontend/package-lock.json` 里不是开发依赖的 1281 个包），backend + assistant 的 Python 运行时依赖（135 个），
上面列的 Docker 镜像，以及复制进仓库的代码、字体、图标。根目录和 `docs/mintlify` 的 npm 依赖只是开发和文档工具，不分发。
依赖清单由 `python3 scripts/third_party_licenses.py` 生成，`--check` 只核对、有新的风险许可就失败。

### 公开前要处理的

目前没有。下面四项原来是风险项，已经处理，生成的依赖清单里不再出现：

| 项 | 原来的问题 | 现在 |
| --- | --- | --- |
| react-leaflet、@react-leaflet/core 4.2.1、2.1.0 | Hippocratic-2.1（带用途限制，不是开源许可，和 AGPL 冲突）；报表地图在用 | 不再安装。报表地图（`frontend/lightdash/frontend/components/SimpleMap/`）改用直接基于 `leaflet`（BSD-2-Clause）写的同名封装 `frontend/lightdash/adapter/shims/packages/react-leaflet.tsx` |
| react-leaflet、@react-leaflet/core 5.0.0、3.0.0 | 同上；由 `@kanaries/graphic-walker` 0.5.2 带进来，且已打进它的发布包 | 自由探索工具下线，`@kanaries/graphic-walker` 从代码和依赖里移除，它内嵌的 react-leaflet 也随之不在 |
| elkjs 0.9.3 | 只有 EPL-2.0，和 GPL / AGPL 不兼容 | `mermaid` 的 elkjs 用 `overrides` 升到 0.12.2，许可是 `EPL-2.0 OR GPL-3.0-or-later`，按 GPL 一侧使用 |
| buffers 0.1.1 | 没有许可证（`exceljs` → `unzipper` 0.10.14 → `binary` 带进来） | `exceljs` 的 `unzipper` 用 `overrides` 换成 0.12.1（MIT），不再依赖 `binary` / `buffers`；0.12.2 起它会 require `@aws-sdk/client-s3`，构建会失败，所以固定 0.12.1 |

### 可以用，但要守条件的（弱 copyleft / 字体许可，和 AGPL-3.0 兼容）

- **LGPL**：Python 的 `psycopg` / `psycopg-binary`（LGPL-3.0）、`paramiko`、`pymssql`（LGPL-2.1，pymssql 自带 FreeTDS）。都是原样通过
  pip 安装、动态导入，用户可以自己换版本，满足 LGPL。前端 `sharp` 的 libvips（LGPL-3.0）是 Next 图片优化的可选原生依赖，
  静态导出用不到，前端镜像里只有 nginx 和静态文件，不带它。
- **MPL-2.0**：Python 的 `certifi`，npm 的 `buffer-pipe`、`leb128`（Perspective 带进来的）。都没改，按原样分发即可。
- **双许可按宽松的一边用**：`jszip`（MIT 或 GPL-3.0，按 MIT）、`dulwich`（Apache-2.0 或 GPL-2.0+，按 Apache-2.0；
  它可选的 `merge3` 是 GPL，没装）、`dompurify`（MPL-2.0 或 Apache-2.0，按 Apache-2.0）、`oracledb`（UPL-1.0 或 Apache-2.0）。
- **要署名的数据**：`caniuse-lite`（CC-BY-4.0）。
- **SIL OFL 1.1（页面托管字体与离线 HTML 导出）**：离线 HTML 导出把所用字体内嵌成 base64 woff2，并把这些字体的 OFL-1.1 全文写在导出文件样式最前面的注释里（`frontend/lib/page-export.ts`）。霞鹜文楷切子集后，字体内部的名字和样式里的 font-family 都改成了 Comb Kai，不再使用保留字体名（`frontend/scripts/build-page-fonts.py`）。社区版只带思源宋体，不带霞鹜文楷和 JetBrains Mono。

### 核过、没有问题的

- **Animate UI**（`frontend/components/animate-ui/`）：已回退至上游最后一个纯 MIT 提交 `38b917762e3b6059c06a7af703071ba11a89091e`（2025-09-15），`frontend/components.json` 已钉死该提交；仓库中已无 MIT + Commons Clause 代码残留。
- 其余前端依赖都是 MIT、Apache-2.0、ISC、BSD、0BSD、Unlicense、CC0、BlueOak、Zlib、Python-2.0（argparse）这类宽松许可。
  lock 里没写许可的另外 7 个包（khroma、union、react-vega 等）对过上游仓库的 LICENSE，结论写在脚本的 `NPM_KNOWN` 里。
- **Craft 套件**：GridCraft / WordCraft / DeckCraft 的官方发布物是 MIT 或 Apache-2.0
  （三个仓库都有 `LICENSE-MIT`、`LICENSE-APACHE`），原样下载、校验 sha256、原样部署，许可文件也在包里。社区版可以带
  `assistant/craft/versions.yml` 和下载脚本；ArtCraft 的名称和标志是商标，界面上照旧不用。
- Univer 只用开源包（Apache-2.0），`@univerjs-pro/*` 由 `frontend/lib/office/no-pro.test.ts` 守着。
- 本仓库 `backend/ee`、`frontend/ee`、助手的 `ee` 是我们自己的商业代码，社区版导出时整个删掉。
