# 参与贡献

欢迎提 issue、参与讨论和提交 pull request。参与本项目即表示你同意遵守[行为准则](CODE_OF_CONDUCT.md)。

> English summary is at the [end of this file](#english).

## 贡献前请先看

> **当前状态**：贡献者许可协议（CLA）尚待律师定稿并接入签署流程。**在 CLA 定稿并接入之前，本仓库允许正常公开发布和接受社区反馈，但暂不合并外部代码 PR。**
> 这段时间欢迎提 issue、在 Discussions 讨论、提文档改进建议；代码 PR 可以先提，我们会审阅、留意见，
> 等 CLA 就绪后请你签署，再合并。

## 怎么参与

| 想做的事 | 去哪里 |
| --- | --- |
| 报告缺陷 | 新建 issue，选「缺陷报告」模板 |
| 提新功能或改进 | 新建 issue，选「需求建议」模板；较大的想法也可以先在 Discussions 聊 |
| 使用中的问题 | Discussions 的「问答」，或新建 issue 选「使用问题」 |
| 安全漏洞 | **不要公开提 issue**，按 [SECURITY.md](SECURITY.md) 私下报告 |

我们尽量在 **3 个工作日内** 对新 issue 和 PR 给出第一次回复。

## 提交代码的流程

1. **先开 issue 说明要改什么**，较大的改动先对齐方向，免得白做。标有「欢迎贡献」「适合新人」的 issue 可以直接认领，
   在 issue 里留言说一声即可。
2. **Fork 本仓库，从 `main` 拉分支开发**。一个 PR 只做一件事。
3. **本地跑通检查**：`make check`（lint、类型、模块依赖方向、契约同步）和相关测试（`make test`，
   或只跑相关文件：`cd backend && .venv/bin/pytest tests/<文件> -k <名字>`）。
4. **回归测试要能证明修复**：撤掉修复它应当变红。这个项目里的问题大多是“不报错但数不对”，
   一条永远是绿的测试没有意义。
5. **提 PR**，按模板写清楚：关联的 issue、改了什么、为什么、怎么测的；界面改动附截图。
6. **签署 CLA**：第一次提 PR 时机器人会提示你签署（见下文）。
7. **审阅**：需要 CI 通过、CLA 已签、至少一名维护者批准。

### 合并是怎么发生的

本仓库是 Comb AI 社区版的公开仓库，日常开发在维护者的主仓库进行，本仓库按快照定期从主仓库同步发布。所以：

- 你的 PR 审阅通过后，维护者会把改动合入内部主仓库，并在下一次公开版快照同步中带出；
- 由于公开仓库以快照提交方式同步，GitHub 不会自动把你的 PR 标为「Merged」：同步完成后，维护者会手动关闭该 PR，并在 PR 评论中附上对应的同步提交链接，同时在发布说明和 PR 评论中注明贡献者致谢；
- `main` 分支只接受快照同步，不直接在本仓库合并。

## 贡献者许可协议（CLA）

为了让贡献可以同时用于社区版和商业版，我们采用 **个人 CLA（ICLA）+ 公司 CLA（CCLA）** 方案（含商业再授权），而不是 DCO：

- **个人贡献者**签[个人 CLA](CLA/individual-cla.md)，提 PR 时由 CLA 机器人引导在线签署，只需签一次。
- **代表公司贡献**的，请公司先签[公司 CLA](CLA/corporate-cla.md) 并列出授权的贡献者名单；授权员工另需在线确认个人 CLA。
- CLA 不转让你的版权：你仍是作者，只是授予项目使用、按 AGPL-3.0 及其他条款（含商业许可）再授权你的贡献的权利。

## 几条代码约定

- **契约先行**：接口的形状以 `backend/contracts/` 为准；改了契约要 `make sync-types`，
  前端的 `lib/contracts.gen.ts` 是生成物，不要手改。
- **模块分层**由 import-linter 强制（`backend/pyproject.toml` 的 `[tool.importlinter]`，`make imports`）。
- **社区代码不 import `ee`**：需要区分版本时只问 `core.edition`。
- **数据平面只有 scheduler 写**：要写数据的接口入队，返回 202 + 作业编号，不在 API 进程里写文件。
- **行权限只在 `cube/cube.js` 的 `queryRewrite`**，不要在别处再加一份过滤。
- `frontend/lightdash/` 下的 `common/`、`formula/`、`frontend/` 是上游同步的生成物，改上游行为走
  `upstream.json` 的 `overrides` 或登记补丁，见 `frontend/lightdash/UPSTREAM.md`。
- 数据库迁移用 alembic（`backend/db/migrations`），合并分支出现两个 head 时加一个合并迁移，不要改已有迁移。
- **提交说明和 PR 说明写清楚“为什么”**，中文或英文都可以。

## 标签

| 类别 | 标签 |
| --- | --- |
| 类型 | `缺陷`、`需求`、`文档`、`问题` |
| 状态 | `待确认`、`欢迎贡献`、`适合新人` |
| 模块 | `语义模型`、`指标中心`、`报告与页面`、`Office`、`数据工厂`、`权限与身份`、`调度与告警`、`对外接入`、`导入转换` |

## 许可

本仓库以 [AGPL-3.0](LICENSE) 发布。你提交的贡献按本仓库的许可证发布，并按你签署的 CLA 授予项目相应权利。
项目名称和标识的使用见[商标政策](TRADEMARKS.md)，项目怎么做决定见[治理说明](GOVERNANCE.md)。

---

## English

Thanks for your interest in Comb AI. By participating you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).

- **Status:** our Contributor License Agreement (CLA) is pending legal finalization and signing setup. **While the
  repository is public, we do not merge external code PRs until the CLA is finalized and integrated.** Issues,
  discussions and documentation suggestions are very welcome; you can still open a code PR and we will review it, then
  ask you to sign the CLA before merging.
- **Bugs and features:** open an issue using the templates. For anything large, open an issue first to agree on the
  direction. **Security issues:** never open a public issue; follow [SECURITY.md](SECURITY.md).
- **Before a PR:** run `make check` and the relevant tests. A regression test should fail when the fix is removed.
- **How merging works:** this repository is published as periodic snapshot syncs from the maintainers' main repository.
  After review, maintainers merge your changes into the main repository and include them in the next public snapshot
  sync. Because syncs are snapshot commits rather than direct GitHub merges, maintainers will close your PR manually
  with a link to the sync commit and credit you in the PR comment and release notes. `main` only receives snapshot syncs.
- **CLA:** we use an Individual CLA (ICLA) + Corporate CLA (CCLA) model with commercial relicensing rights (not DCO).
  Individuals sign the [Individual CLA](CLA/individual-cla.md) once, via the CLA bot on their first PR. If you
  contribute on behalf of your employer, your company signs the [Corporate CLA](CLA/corporate-cla.md) first and each
  authorized employee also confirms the Individual CLA online. You keep the copyright in your contribution.
- We aim to give a first response to new issues and PRs within 3 working days. Chinese is the project's main
  language; English is welcome in issues and PRs.
- The project is licensed under [AGPL-3.0](LICENSE). Use of the project's name and logo is covered by the
  [Trademark Policy](TRADEMARKS.md); how decisions are made is in [GOVERNANCE.md](GOVERNANCE.md).
