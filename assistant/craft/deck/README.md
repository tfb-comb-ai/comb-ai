# 演示构建器（craft/deck）

`deck_create` 的固定构建器：`node build.mjs <plan.json> <out.pptx>`。读助手服务排好的版面计划
（`shuzi_assistant/deck_layout.py`，大模型的 spec 校验、排版之后的结果），用 PptxGenJS 写 .pptx。
不执行大模型写的任何代码；在执行器里跑（`craft/deck_exec.py`，同 Craft 命令的隔离：空临时目录、环境变量只有
HOME / LANG / TMPDIR、超时、内存上限，外加 Node 的权限模型——只读构建器目录和临时目录、只写临时目录、不能起子进程）。
设计与前端要的数据见 `docs/演示生成.md`。

## 依赖（锁死版本，不提交 node_modules）

| 包 | 版本 | 许可证 | 用途 |
|---|---|---|---|
| pptxgenjs | 4.0.1 | MIT | 写 pptx |
| jszip | 3.10.1 | MIT OR GPL-3.0-or-later（按 MIT 用） | 写完后补主题、图表字体、清理内容类型 |

传递依赖 16 个（image-size、pako、readable-stream 等，MIT / ISC；`https@1.0.0` 是 pptxgenjs 声明的空包，ISC），
每个的 sha512 都在 `package-lock.json` 的 `integrity` 里，`npm ci` 逐个校验，对不上就失败——
和 `craft/versions.yml` 用 sha256 锁 Craft 命令行是同一个思路。

```bash
make deck-deps        # = cd craft/deck && npm ci --ignore-scripts --no-audit --no-fund
```

- **离线 / 内网**：`npm ci` 认 `package-lock.json` 里的 `integrity`，下载地址可以换：
  `npm ci --registry=https://<内网 npm 镜像>/`（npm 9+ 默认 `replace-registry-host=npmjs`，锁文件里的
  registry.npmjs.org 会换成这个地址）；完全断网时先在能联网的机器上 `npm ci` 一次，把 `~/.npm/_cacache`
  （或 `npm pack` 出的 18 个 tgz）拷进镜像构建上下文，再 `npm ci --offline --cache <目录>`。哈希不变，换源不换内容。
- 不要 `npm install` 升级：升级 = 改 `package.json` 里的精确版本、在联网环境 `npm install --save-exact` 重新生成锁文件，
  跑 `tests/test_deck_builder.py`（真 Node、独立读法核对）和 `tests/test_deck_render.py`（真 DeckCraft 渲染），
  再看一遍 `docs/演示生成.md` 里的人工核对清单。
- `--ignore-scripts`：这几个包都没有安装脚本，也不允许有。

## 坑

PptxGenJS 已知的坑（来源：anthropics/skills 的 `skills/pptx/SKILL.md`，提交 e4bb5d96，2026-11-16，Apache-2.0）
和这次实测发现的几处，都在 `build.mjs` 里就地注明。实测新增的三处：

1. 一段里几个文字段时，PptxGenJS 每段前面都写一个 `<a:pPr>`（不合 schema）——写完后只留第一个；
2. `[Content_Types].xml` 按页数登记了不存在的 `slideMaster2…N`——写完后删掉；
3. 图表里的字只写 latin 字体、主题字体没有东亚字体——写完后补 `<a:ea>`。
