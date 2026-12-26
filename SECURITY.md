# 安全策略 / Security Policy

> English version below.

## 报告漏洞

发现安全漏洞时**请不要公开提 issue、PR 或在 Discussions 里讨论**，请私下报告。两种方式任选：

1. **GitHub 私密漏洞报告（推荐）**：在本仓库的 Security 页点「Report a vulnerability」。
2. **邮件**：`pbzhong@comb-ai.top`

报告里请尽量写明：

- 影响的版本或提交；
- 复现步骤或概念验证（PoC）；
- 可能的影响（例如越权读取数据、绕过行权限、远程执行代码）；
- 你希望如何署名致谢（可以匿名）。

## 我们的承诺

| 阶段 | 时间 |
| --- | --- |
| 确认收到 | 3 个工作日内 |
| 初步评估（是否成立、严重程度） | 10 个工作日内 |
| 修复与发布 | 视严重程度而定，期间会告诉你进展 |

修复在私下进行，发布新版本后再公开安全公告（GitHub Security Advisory），并在征得你同意后致谢。
**修复发布之前请不要公开细节。**

## 支持的版本

项目处于 `0.x` 阶段，只为**最新发布的版本**提供安全修复。请先升级到最新版本再确认问题是否仍然存在。

## 不在范围内

- 自行修改代码后引入的问题；
- 部署配置不当（例如把服务直接暴露在公网又关闭登录、使用 `DEV_SKIP_AUTH=true` 运行生产环境）；
- 需要已经拿到服务器管理员权限才能利用的问题；
- 第三方依赖的漏洞：请同时报告给上游，我们会跟进升级。

---

## Reporting a vulnerability

**Please do not report security issues through public issues, pull requests or Discussions.** Report them privately:

1. **GitHub private vulnerability reporting (preferred):** open the Security tab of this repository and click
   "Report a vulnerability".
2. **Email:** `pbzhong@comb-ai.top`

Please include the affected version or commit, steps to reproduce or a proof of concept, the potential impact,
and how you would like to be credited (anonymous is fine).

## What to expect

- We acknowledge your report within **3 working days** and give an initial assessment within **10 working days**.
- Fixes are developed privately. We publish a GitHub Security Advisory after the fixed release and credit you
  if you agree. **Please keep details private until a fix is released.**
- While the project is at `0.x`, only the **latest release** receives security fixes.
- Out of scope: issues introduced by your own code changes, insecure deployments (for example running production
  with `DEV_SKIP_AUTH=true`), issues that require existing server administrator access, and vulnerabilities in
  third-party dependencies (please report those upstream too).
