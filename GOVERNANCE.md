# 项目治理 / Governance

> English version below.

Comb AI 社区版是一个由公司主导、对社区开放的开源项目。这份文件说明谁在维护、怎么做决定、
怎样成为维护者。项目还小，规则从简，随社区成长再调整；调整本身也按下面的方式公开讨论。

## 角色

| 角色 | 谁 | 能做什么 |
| --- | --- | --- |
| 用户 | 使用 Comb AI 的任何人 | 提 issue、参与讨论、反馈问题 |
| 贡献者 | 提交过 issue、文档或代码的人 | 提 PR；签署 CLA 后代码可以被合并 |
| 提交者（Committer） | 长期稳定贡献、由维护者邀请的贡献者 | 审阅 PR、给 issue 打标签和分流、在负责的模块里批准 PR |
| 维护者（Maintainer） | 项目发起方指定的核心成员 | 决定路线图、发布版本、最终合并、处理行为准则和安全问题 |

当前维护者见 [`.github/CODEOWNERS`](.github/CODEOWNERS)。

## 怎么做决定

- **日常改动**：在 PR 里讨论，CI 通过、CLA 已签、一名维护者（或负责该模块的提交者）批准即可合并。
- **较大的改动**（新模块、改公共接口或数据格式、引入新依赖、影响升级兼容）：先开 issue 或 Discussions 说明动机和方案，
  留出至少 5 个工作日听取意见，再由维护者决定。
- **有分歧时**：尽量在讨论里达成一致；达不成时由维护者做最终决定，并在 issue 里写明理由。
- **路线图**：维护者在 GitHub 上公开一份社区版路线图，欢迎在 Discussions 里提建议。

## 社区版与商业版

项目同时有社区版（本仓库，AGPL-3.0）和商业版。原则是：

- 社区版是完整可用的产品，不是试用版；
- 一项功能放社区版还是商业版，由维护者决定，并在 README 的「社区版与商业版」一节公开说明差异；
- 贡献者通过 [CLA](CLA/) 授予项目再授权的权利，所以社区贡献也可能出现在商业版里。这一点在签署前就写明。

## 成为提交者或维护者

- 持续一段时间有质量地贡献（代码、审阅、文档、回答问题都算），维护者可以提名你成为提交者，在 issue 里公开征询意见后确认。
- 提交者长期活跃、熟悉项目方向的，可以被提名为维护者，由现有维护者一致同意。
- 长期（例如 6 个月以上）不活跃的提交者或维护者，会在沟通后转为荣誉成员，随时可以回来。

## 行为准则、安全与商标

- 行为准则：[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)，由维护者负责执行。
- 安全问题：[SECURITY.md](SECURITY.md)。
- 名称和标识的使用：[TRADEMARKS.md](TRADEMARKS.md)。

---

## English

Comb AI Community Edition is a company-led open-source project that is open to community contributions.
The rules are kept simple while the project is small and will evolve with the community, through public discussion.

**Roles.** *Users* use the software and open issues. *Contributors* have submitted issues, docs or code; their code
can be merged once they have signed the CLA. *Committers* are long-term contributors invited by maintainers; they
review PRs, triage issues and approve PRs in the areas they look after. *Maintainers* are core members appointed by
the project sponsor; they set the roadmap, cut releases, make final merge decisions and handle Code of Conduct and
security matters. Current maintainers are listed in [`.github/CODEOWNERS`](.github/CODEOWNERS).

**Decisions.** Routine changes are merged when CI passes, the CLA is signed and one maintainer (or the committer for
that area) approves. Larger changes (new modules, public API or data format changes, new dependencies, upgrade
compatibility) start as an issue or discussion with at least 5 working days for feedback before a maintainer decides.
If consensus cannot be reached, a maintainer makes the final call and records the reasoning in the issue.

**Community and commercial editions.** The Community Edition is a complete product, not a trial. Maintainers decide
which features belong to which edition and publish the differences in the README. Because contributors grant
relicensing rights through the [CLA](CLA/), community contributions may also appear in the commercial edition; this is
stated before anyone signs.

**Becoming a committer or maintainer.** Sustained, quality contributions (code, reviews, docs, answering questions)
can lead to a nomination as committer, confirmed after public comment in an issue. Active committers who know the
project's direction can be nominated as maintainers with the agreement of all current maintainers. Members inactive
for a long period (for example 6 months) become emeritus after a conversation and are welcome back any time.

See also: [Code of Conduct](CODE_OF_CONDUCT.md), [Security Policy](SECURITY.md), [Trademark Policy](TRADEMARKS.md).
