import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listFunctions, parse } from "@lightdash/formula";
import {
  DEFAULT_DOC,
  DOC_GROUPS,
  DOC_LOCALES,
  allDocPages,
  docLocale,
  docUrl,
  findDoc,
  resolveDocHref,
  visibleDocGroups,
} from "./docs";

const CONTENT = join(__dirname, "..", "public", "docs-content");
const read = (locale: string, slug: string) =>
  readFileSync(join(CONTENT, locale, `${slug}.md`), "utf8");
const pages = allDocPages();
const fences = (text: string, lang: string) =>
  [...text.matchAll(new RegExp("```" + lang + "\\n([\\s\\S]*?)```", "g"))].map((m) => m[1]);

describe("文档清单与文件", () => {
  it("清单里每一篇、每种文档语言都有文件，slug 不重复，默认篇在清单里", () => {
    const slugs = pages.map((p) => p.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    expect(slugs).toContain(DEFAULT_DOC);
    const missing = DOC_LOCALES.flatMap((l) =>
      pages
        .filter((p) => !existsSync(join(CONTENT, l, `${p.slug}.md`)))
        .map((p) => `${l}/${p.slug}`),
    );
    expect(missing).toEqual([]);
  });

  it("文件里不写一级标题（标题取自清单，页面自己画），也没有空文件", () => {
    for (const l of DOC_LOCALES)
      for (const p of pages) {
        const text = read(l, p.slug);
        expect(text.trim().length, `${l}/${p.slug} 是空的`).toBeGreaterThan(200);
        expect(
          text.split("\n").some((line) => /^# /.test(line)),
          `${l}/${p.slug} 有一级标题`,
        ).toBe(false);
      }
  });

  it("中英文结构一致：二级标题个数相同、代码块个数相同", () => {
    for (const p of pages) {
      const count = (l: string, re: RegExp) => (read(l, p.slug).match(re) ?? []).length;
      expect(count("en", /^## /gm), `${p.slug} 二级标题`).toBe(count("zh-CN", /^## /gm));
      expect(count("en", /^```/gm), `${p.slug} 代码块`).toBe(count("zh-CN", /^```/gm));
    }
  });

  it("文档之间的链接都指向清单里的篇目", () => {
    const bad: string[] = [];
    for (const l of DOC_LOCALES)
      for (const p of pages)
        for (const m of read(l, p.slug).matchAll(/\]\(([^)\s]+)\)/g)) {
          const href = resolveDocHref(m[1]);
          if (!href.startsWith("/docs?p=")) continue;
          const slug = href.slice("/docs?p=".length).split("#")[0];
          if (!findDoc(slug)) bad.push(`${l}/${p.slug} -> ${m[1]}`);
        }
    expect(bad).toEqual([]);
  });
});

describe("文档地址", () => {
  it("管理员篇目只给管理员：别人的目录里没有、按地址找不到，上一篇 / 下一篇跳过它们", () => {
    const hidden = allDocPages()
      .filter((page) => page.admin)
      .map((page) => page.slug);
    expect(hidden).toEqual(expect.arrayContaining(["assistant/configure", "assistant/review"]));
    for (const slug of hidden) {
      expect(findDoc(slug, false)).toBeNull();
      expect(findDoc(slug, true)).not.toBeNull();
    }
    const visible = allDocPages(false);
    expect(visible.some((page) => page.admin)).toBe(false);
    for (const slug of visible.map((page) => page.slug)) {
      const found = findDoc(slug, false)!;
      expect(found.prev?.admin).not.toBe(true);
      expect(found.next?.admin).not.toBe(true);
    }
    expect(visibleDocGroups(false).every((group) => group.pages.length > 0)).toBe(true);
  });

  it("给所有人看的文档不链到管理员篇目", () => {
    const hidden = new Set(
      allDocPages()
        .filter((page) => page.admin)
        .map((page) => page.slug),
    );
    for (const page of allDocPages(false))
      for (const locale of DOC_LOCALES) {
        const text = read(locale, page.slug);
        for (const slug of hidden)
          expect(text, `${locale}/${page.slug} → ${slug}`).not.toContain(`](${slug}`);
      }
  });

  it("清单外的 slug（含路径穿越）查不到，不会被拿去拼文件路径", () => {
    expect(findDoc("explore/table-calculations")?.page.slug).toBe("explore/table-calculations");
    for (const bad of ["../../etc/passwd", "explore/nope", "", null, undefined])
      expect(findDoc(bad)).toBeNull();
  });

  it("上一篇 / 下一篇按清单顺序，首尾为空", () => {
    expect(findDoc(pages[0].slug)?.prev).toBeNull();
    expect(findDoc(pages[0].slug)?.next?.slug).toBe(pages[1].slug);
    expect(findDoc(pages.at(-1)!.slug)?.next).toBeNull();
    expect(DOC_GROUPS.flatMap((g) => g.pages)).toEqual(pages);
  });

  it("没有译文的界面语言退回英文；链接解析", () => {
    expect(docLocale("zh-CN")).toBe("zh-CN");
    for (const l of ["en", "ja", "ko", "de", "es", "fr", "pt-BR"]) expect(docLocale(l)).toBe("en");
    expect(resolveDocHref("explore/formula-functions")).toBe(docUrl("explore/formula-functions"));
    expect(resolveDocHref("explore/formula-functions#if")).toBe(
      "/docs?p=explore/formula-functions#if",
    );
    expect(resolveDocHref("https://example.com")).toBe("https://example.com");
    expect(resolveDocHref("#section")).toBe("#section");
    expect(resolveDocHref("/models")).toBe("/models");
  });
});

describe("表计算文档的内容和实现对得上", () => {
  it("公式示例（```formula）都能被公式解析器编译", () => {
    const failures: string[] = [];
    let total = 0;
    for (const l of DOC_LOCALES)
      for (const p of pages)
        for (const block of fences(read(l, p.slug), "formula"))
          for (const line of block
            .split("\n")
            .filter((s) => s.trim() && !s.trim().startsWith("#"))) {
            total++;

            const text = line.replace(/@[\p{L}\p{N}_]+/gu, "field_x");
            try {
              parse(text);
            } catch (e) {
              failures.push(`${l}/${p.slug}: ${line}  →  ${(e as Error).message.slice(0, 60)}`);
            }
          }
    expect(total).toBeGreaterThan(8);
    expect(failures).toEqual([]);
  });

  it("函数参考一个不漏：公式包里每个函数都在两种语言的参考页里出现", () => {
    for (const l of DOC_LOCALES) {
      const text = read(l, "explore/formula-functions");
      const missing = listFunctions()
        .map((f) => f.name)
        .filter((name) => !new RegExp(`\`${name}\\(`).test(text));
      expect(missing, `${l} 缺少`).toEqual([]);
    }
  });

  it("五个快速计算的名字就是界面上的名字（中文取自翻译目录）", () => {
    const zh = JSON.parse(
      readFileSync(join(__dirname, "..", "i18n", "locales", "zh-CN", "lightdash.json"), "utf8"),
    ) as Record<string, string>;
    const en = JSON.parse(
      readFileSync(join(__dirname, "..", "i18n", "locales", "en", "lightdash.json"), "utf8"),
    ) as Record<string, string>;
    const keyOf = (value: string) => Object.keys(en).find((k) => en[k] === value)!;
    const labels = [
      "Percent change from previous",
      "Percent of previous value",
      "Percent of column total",
      "Rank in column",
      "Running total",
    ];
    const text = read("zh-CN", "explore/table-calculations");
    for (const label of labels) {
      const key = keyOf(label);
      expect(key, `目录里找不到 ${label}`).toBeTruthy();
      expect(text, `文档里没有「${zh[key]}」`).toContain(zh[key]);
    }
  });
});

describe("助手文档里的事实和实现对得上", () => {
  const REPO = join(__dirname, "..", "..");
  const source = (path: string) => readFileSync(join(REPO, path), "utf8");
  const docs = (locale: string) =>
    ["overview", "configure", "review"].map((n) => read(locale, `assistant/${n}`)).join("\n");


  const constant = (path: string, pattern: RegExp): string => {
    const match = source(path).match(pattern);
    expect(match, `${path} 里找不到 ${pattern}`).not.toBeNull();
    return match![1].replace(/_/g, "");
  };

  it("上限数字（提示词字符数、技能个数 / 长度、目录条数、轮数）和代码里的常量一致", () => {
    const limits = [
      constant("assistant/shuzi_assistant/contracts.py", /PROMPT_TENANT_LIMIT = ([\d_]+)/),
      constant("assistant/shuzi_assistant/contracts.py", /PROMPT_USER_LIMIT = ([\d_]+)/),
      constant("assistant/shuzi_assistant/skills.py", /BODY_LIMIT = ([\d_]+)/),
      constant("assistant/shuzi_assistant/skills.py", /DESCRIPTION_LIMIT = ([\d_]+)/),
      constant("assistant/shuzi_assistant/skill_store.py", /"tenant": ([\d_]+)/),
      constant("assistant/shuzi_assistant/skill_store.py", /"user": ([\d_]+)/),
      constant("assistant/shuzi_assistant/skill_store.py", /CATALOG_LIMIT = ([\d_]+)/),

      constant("assistant/shuzi_assistant/memory_store.py", /WORK_LIMIT = ([\d_]+)/),
      constant("assistant/shuzi_assistant/memory_store.py", /BODY_LIMIT = ([\d_]+)/),
      constant("assistant/shuzi_assistant/memory_context.py", /CATALOG_LIMIT = ([\d_]+)/),

      constant("backend/modules/codebase/agents.py", /FILE_LIMIT = ([\d_]+)/),
      constant("backend/modules/codebase/agents.py", /TOTAL_LIMIT = ([\d_]+)/),
    ];

    limits.push(
      constant(
        "assistant/shuzi_assistant/contracts.py",
        /max_tool_rounds: int = Field\(\s*ge=1, le=(\d+)/,
      ),
    );
    for (const locale of DOC_LOCALES)
      for (const value of limits)
        expect(docs(locale), `${locale} 的助手文档里没有出现上限 ${value}`).toMatch(
          new RegExp(`(?<![\\d])${value}(?![\\d])`),
        );
  });

  it("文档里写的界面名称和界面文案一致（标签页、按钮、分隔线）", () => {

    const text = source("frontend/lib/assistant/text.ts");
    const en = JSON.parse(source("frontend/i18n/locales/en/host.json")) as Record<string, string>;
    const zhCN = JSON.parse(source("frontend/i18n/locales/zh-CN/host.json")) as Record<
      string,
      string
    >;
    const label = (name: string) => {
      const line = text.split("\n").find((l) => new RegExp(`^\\s*${name}: `).test(l));
      expect(line, `text.ts 里没有 ${name}`).toBeDefined();
      const key = line!.match(/host:(m_[0-9a-f]{12})/)![1];
      return { zh: zhCN[key], en: en[key] };
    };
    const used = [
      "tabProvider",
      "tabPrompts",
      "tabSkills",
      "tabCapabilities",
      "tabReview",
      "tabUsage",
      "tabDatabase",
      "openDock",
      "openFullPage",
      "compactContext",
      "importSkill",
      "personalSettings",
      "myMemory",
      "generalNote",
      "workNotes",
      "projectNotes",
      "accessLog",
      "hiddenByUser",
      "summarizedBefore",
      "viewEffectivePrompt",
    ];
    for (const name of used) {
      const { zh, en: english } = label(name);
      expect(docs("zh-CN"), `中文文档里没有「${zh}」`).toContain(zh);
      expect(docs("en"), `英文文档里没有 “${english}”`).toContain(english);
    }
  });

  it("设置页路径在导航里确实存在", () => {
    expect(source("frontend/lib/nav.ts")).toContain('href: "/settings/ai-provider"');
    for (const locale of DOC_LOCALES) expect(docs(locale)).toContain("/settings/ai-provider");
  });
});

describe("“保存与发布”文档：用词和界面对得上", () => {
  const publishing = pages.filter((p) => p.slug.startsWith("publishing/"));
  const text = (l: string) => publishing.map((p) => read(l, p.slug)).join("\n");

  it("这一组有两篇，在清单里", () => {
    expect(publishing.map((p) => p.slug)).toEqual([
      "publishing/save-and-publish",
      "publishing/review-and-history",
    ]);
  });

  it("中文版用的是界面上的词，不出现“变更 / 提交审核 / 主线 / 分支”", () => {
    const zh = text("zh-CN");
    for (const word of [
      "保存",
      "发布",
      "申请发布",
      "撤回申请",
      "待我批准",
      "批准并发布",
      "退回修改",
      "同步最新",
      "活动记录",
      "撤销这次发布",
      "保存即生效",
      "立即生效",
      "跟模型一起发布",
      "撤销这次应用",
      "请管理员协助发布",
      "代码仓库（高级）",

      "已暂存",
      "继续编辑",
      "未同步",
      "另一个标签页",
      "排队中",
      "编译中",
      "切换中",

      "提交审批",
      "批准并应用",
      "撤回申请",
      "一起上线",
      "以前的草稿",
    ])
      expect(zh, `缺少「${word}」`).toContain(word);
    for (const word of ["变更", "提交审核", "主线", "分支"])
      expect(zh, `不该出现「${word}」`).not.toContain(word);
  });

  it("英文版也用界面上的词", () => {
    const en = text("en");
    for (const word of [
      "Save",
      "Publish",
      "Request publishing",
      "Withdraw request",
      "Awaiting my approval",
      "Approve and publish",
      "Send back",
      "Sync latest",
      "Activity",
      "Undo this publish",
      "Apply now",
      "Publish with the model",
      "Undo this change",
      "Ask an admin to publish",
      "Code repository (advanced)",

      "Saved",
      "Continue editing",
      "Not synced",
      "another tab",
      "Queued",
      "Compiling",
      "Going live",
    ])
      expect(en, `missing "${word}"`).toContain(word);
  });
});
