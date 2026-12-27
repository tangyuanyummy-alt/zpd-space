// Actions for the ZPD Space （认知边界探索空间）.
//
// The ledger is the source of truth: issues, candidates, quiz state and
// preferences live in ctx.db. Future issues are produced by an agent task
// (spawned by generateNextIssue on the 3-day cadence) that reads the ledger
// through getGenerationContext, researches verified sources, and saves via
// saveIssue — which re-validates dedupe server-side before publishing.

import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { asc, desc, eq } from "drizzle-orm";
import * as schema from "./schema";
import {
  BAYESIAN_GACHA_CUSTOM_LAB,
  CANDIDATE_SEEDS,
  ISSUE_1,
  issueContentSchema,
  scaffoldingLevelSchema,
  type IssueContent,
} from "./issue-content";
import {
  SPACE_CONFIG,
  addDays,
  diffDays,
  publishInstant,
  todayInTimezone,
} from "./space-config";
import { cadenceGateAllows, slugifyTitle } from "./generation-gate";

// Cadence / timezone / publish time come from space.config.json at the
// repo root (shared with the client countdown). Reader-personal anchors
// live in profile.json (local, gitignored; template profile.example.json)
// and are read by the generation agent per the zpd-space-update skill —
// never hardcoded here.
const CADENCE_DAYS = SPACE_CONFIG.cadence_days;
const PUBLISH_TIME = SPACE_CONFIG.publish_time;

// ---------- seeding ----------

// Runs at the head of nearly every action, so it must stay cheap:
// existence probes select only the id column (never content_json), the
// preferences row is read once, and the issue-2 lab check below sniffs
// the lab kind from raw JSON instead of zod-parsing the whole article
// on every request.
async function ensureSeeded(ctx: Ctx): Promise<void> {
  const db = ctx.db<typeof schema>();
  const existingIssues = await db
    .select({ id: schema.issues.id })
    .from(schema.issues)
    .limit(1);
  if (existingIssues.length === 0) {
    // Fresh install: Issue 1 publishes today (configured timezone) and the
    // next issue follows the configured cadence. Existing databases keep
    // their real dates — this branch only runs on an empty issues table.
    const publishDate = todayInTimezone();
    const [inserted] = await db
      .insert(schema.issues)
      .values({
        issueNo: 1,
        topicSlug: ISSUE_1.topic_slug,
        title: ISSUE_1.title,
        domain: ISSUE_1.zpd_domain,
        publishDate,
        nextPublishDate: addDays(publishDate, CADENCE_DAYS),
        contentJson: JSON.stringify(ISSUE_1),
        status: "pending",
      })
      .returning();
    if (inserted) {
      await db.insert(schema.quizState).values({ issueId: inserted.id });
    }
  }
  const existingCandidates = await db
    .select({ id: schema.candidates.id })
    .from(schema.candidates)
    .limit(1);
  if (existingCandidates.length === 0) {
    await db.insert(schema.candidates).values(
      CANDIDATE_SEEDS.map((c, i) => ({ ...c, sort: i, status: "candidate" as const })),
    );
  }
  let pref = (await db.select().from(schema.preferences).limit(1))[0];
  if (!pref) {
    const [inserted] = await db
      .insert(schema.preferences)
      .values({ id: 1 })
      .returning();
    pref = inserted;
  }
  if (!pref) return;

  // One-time migration to per-issue scaffolding levels: the legacy global
  // value belongs to the first issue the reader read; every other issue
  // (including each newly published one) starts at L1_intuition because
  // it simply has no entry in the map yet.
  const levels = parseScaffoldingLevels(pref.scaffoldingLevelsJson);
  if (Object.keys(levels).length === 0) {
    const firstIssue = (
      await db
        .select({ topicSlug: schema.issues.topicSlug })
        .from(schema.issues)
        .orderBy(asc(schema.issues.issueNo))
        .limit(1)
    )[0];
    if (firstIssue) {
      levels[firstIssue.topicSlug] = pref.scaffoldingLevel;
      await db
        .update(schema.preferences)
        .set({ scaffoldingLevelsJson: JSON.stringify(levels), updatedAt: new Date() })
        .where(eq(schema.preferences.id, pref.id));
    }
  }

  // Issue 2 lab upgrade (reader-requested): swap its monte-carlo spec for
  // the first custom creative lab, touching only the lab slot. Article,
  // quiz answers, ledger and candidate marks are preserved; the old lab
  // parameters for that slug are cleared so the new component starts
  // from its initial_params. Idempotent: once kind is "custom" this
  // never runs again.
  const issue2Rows = await db
    .select({
      id: schema.issues.id,
      topicSlug: schema.issues.topicSlug,
      archivedAt: schema.issues.archivedAt,
      contentJson: schema.issues.contentJson,
    })
    .from(schema.issues)
    .where(eq(schema.issues.topicSlug, "bayesian-updating-gacha-pity"))
    .limit(1);
  const issue2 = issue2Rows[0];
  if (issue2 && issue2.archivedAt === null && issue2.contentJson) {
    try {
      // Cheap kind sniff first; the full zod parse only runs on the
      // one-time upgrade path, not on every action call.
      const raw: unknown = JSON.parse(issue2.contentJson);
      const labKind =
        raw && typeof raw === "object" && "lab" in raw
          ? (raw as { lab?: { kind?: unknown } }).lab?.kind
          : undefined;
      if (labKind !== "custom") {
        const content = issueContentSchema.parse(raw);
        content.lab = BAYESIAN_GACHA_CUSTOM_LAB;
        await db
          .update(schema.issues)
          .set({ contentJson: JSON.stringify(content) })
          .where(eq(schema.issues.id, issue2.id));
        const labMap = parseLabParams(pref.labParamsJson);
        if (issue2.topicSlug in labMap) {
          delete labMap[issue2.topicSlug];
          await db
            .update(schema.preferences)
            .set({ labParamsJson: JSON.stringify(labMap), updatedAt: new Date() })
            .where(eq(schema.preferences.id, pref.id));
        }
      }
    } catch {
      // Unparseable stored content is left untouched; getState surfaces it.
    }
  }
}

// ---------- shared loaders ----------

type IssueRow = typeof schema.issues.$inferSelect;
type CandidateRow = typeof schema.candidates.$inferSelect;

async function loadLedger(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const issueRows = await db
    .select()
    .from(schema.issues)
    .orderBy(desc(schema.issues.issueNo));
  const candidateRows = await db
    .select()
    .from(schema.candidates)
    .orderBy(asc(schema.candidates.sort), asc(schema.candidates.id));
  return { issueRows, candidateRows };
}

function dedupeLists(issueRows: IssueRow[], candidateRows: CandidateRow[]) {
  return {
    completedSlugs: issueRows.filter((i) => i.status === "mastered").map((i) => i.topicSlug),
    publishedSlugs: issueRows.map((i) => i.topicSlug),
    masteredExcludedSlugs: candidateRows
      .filter((c) => c.status === "mastered_excluded")
      .map((c) => c.slug),
    nextPrioritySlug:
      candidateRows.find((c) => c.status === "next_priority")?.slug ?? null,
  };
}

function parseAnswers(json: string): (number | null)[] {
  try {
    const parsed: unknown = JSON.parse(json);
    if (Array.isArray(parsed)) {
      return [0, 1, 2].map((i) => {
        const v: unknown = parsed[i];
        return typeof v === "number" ? v : null;
      });
    }
  } catch {
    // fall through to empty answers
  }
  return [null, null, null];
}

type ScaffoldingLevelValue = "L1_intuition" | "L2_principle" | "L3_architecture";

function parseScaffoldingLevels(
  json: string,
): Record<string, ScaffoldingLevelValue> {
  try {
    const parsed: unknown = JSON.parse(json);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const out: Record<string, ScaffoldingLevelValue> = {};
      for (const [slug, value] of Object.entries(parsed)) {
        if (
          value === "L1_intuition" ||
          value === "L2_principle" ||
          value === "L3_architecture"
        ) {
          out[slug] = value;
        }
      }
      return out;
    }
  } catch {
    // fall through
  }
  return {};
}

function parseLabParams(json: string): Record<string, Record<string, number>> {
  try {
    const parsed: unknown = JSON.parse(json);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const out: Record<string, Record<string, number>> = {};
      for (const [slug, value] of Object.entries(parsed)) {
        if (value && typeof value === "object" && !Array.isArray(value)) {
          const params: Record<string, number> = {};
          for (const [k, v] of Object.entries(value)) {
            if (typeof v === "number") params[k] = v;
          }
          out[slug] = params;
        }
      }
      return out;
    }
  } catch {
    // fall through
  }
  return {};
}

// ---------- consistency contract v1: structural validation ----------
// Content updates only replace fixed slots; saveIssue refuses to publish
// anything that does not fill every slot completely, so a malformed issue
// can never break the frozen frame. Returns a human-readable reason or null.

function validateIssueStructure(content: IssueContent): string | null {
  const blank = (s: string) => s.trim().length === 0;
  if (blank(content.title)) return "标题为空，拒绝发布。";
  if (blank(content.subtitle)) return "副标题为空，拒绝发布。";
  if (blank(content.zpd_domain)) return "领域（zpd_domain）为空，拒绝发布。";
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(content.topic_slug)) {
    return `topic_slug「${content.topic_slug}」不是 kebab-case，拒绝发布。`;
  }
  if (blank(content.hero_summary)) return "本期卡摘要（hero_summary）为空，拒绝发布。";
  if (blank(content.zones.comfort) || blank(content.zones.zpd) || blank(content.zones.internalized)) {
    return "认知地图三档（舒适区/最近发展区/已内化）不完整，拒绝发布。";
  }
  if (blank(content.case_study.title) || blank(content.case_study.body)) {
    return "切入案例不完整，拒绝发布。";
  }
  if (blank(content.core_principle.statement) || blank(content.core_principle.body)) {
    return "核心原理不完整，拒绝发布。";
  }

  const levelIds = content.levels.map((l) => l.id).join(",");
  if (content.levels.length !== 3 || levelIds !== "L1_intuition,L2_principle,L3_architecture") {
    return "脚手架必须恰好三档且依次为 L1_intuition、L2_principle、L3_architecture，拒绝发布。";
  }
  const levelBodies = new Set<string>();
  for (const level of content.levels) {
    if (blank(level.label) || blank(level.tagline) || blank(level.takeaway)) {
      return `脚手架 ${level.id} 的标签/导语/带走一句不完整，拒绝发布。`;
    }
    if (level.sections.length < 2) {
      return `脚手架 ${level.id} 至少需要 2 个小节，拒绝发布。`;
    }
    for (const section of level.sections) {
      if (blank(section.heading) || blank(section.body)) {
        return `脚手架 ${level.id} 有空小节，拒绝发布。`;
      }
    }
    const joined = level.sections.map((s) => s.body.trim()).join("\n");
    if (levelBodies.has(joined)) {
      return "三档脚手架内容不能相同，必须层层深入，拒绝发布。";
    }
    levelBodies.add(joined);
  }

  if (content.socratic_cards.length !== 3) {
    return `苏格拉底反问卡必须恰好 3 张（收到 ${content.socratic_cards.length} 张），拒绝发布。`;
  }
  for (const card of content.socratic_cards) {
    if (blank(card.question) || blank(card.hint) || blank(card.reveal)) {
      return "苏格拉底反问卡有空字段（question/hint/reveal），拒绝发布。";
    }
  }

  if (content.transfers.length < 2 || content.transfers.length > 4) {
    return "跨学科联想需要 2–4 条，拒绝发布。";
  }
  for (const transfer of content.transfers) {
    if (blank(transfer.domain) || blank(transfer.title) || blank(transfer.body)) {
      return "跨学科联想有空字段，拒绝发布。";
    }
  }

  if (!content.lab || blank(content.lab.title) || blank(content.lab.intro) || blank(content.lab.insight)) {
    return "交互实验规格不完整（title/intro/insight），拒绝发布。";
  }
  if (content.lab.kind === "custom") {
    // Creative labs are registered components (client/src/labs/registry.ts);
    // the spec only names the component and its starting parameters. The
    // component itself ships with the client, so the server validates the
    // reference shape, not the interaction form.
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(content.lab.component_id)) {
      return `自定义实验 component_id「${content.lab.component_id}」不是 kebab-case，拒绝发布。`;
    }
    for (const [key, value] of Object.entries(content.lab.initial_params)) {
      if (!Number.isFinite(value)) {
        return `自定义实验初始参数「${key}」不是有限数值，拒绝发布。`;
      }
    }
  } else {
    if (content.lab.presets.length < 2 || content.lab.presets.length > 4) {
      return "交互实验需要 2–4 个预设，拒绝发布。";
    }
    const presetLabels = new Set(content.lab.presets.map((p) => p.label.trim()));
    if (presetLabels.size !== content.lab.presets.length) {
      return "交互实验预设名称不能重复，拒绝发布。";
    }
  }
  // Shared slider-spec validation for the parameterized lab kinds
  // (curve-explorer, monte-carlo-sim).
  const validateParams = (
    params: { key: "a" | "b" | "c"; label: string; hint: string; min: number; max: number; step: number; default: number }[],
    presets: { label: string; values: { a: number; b: number; c: number } }[],
  ): string | null => {
    if (params.length < 2 || params.length > 3) {
      return "实验需要 2–3 个参数滑杆，拒绝发布。";
    }
    const paramKeys = new Set(params.map((param) => param.key));
    if (paramKeys.size !== params.length) {
      return "实验参数 key（a/b/c）不能重复，拒绝发布。";
    }
    for (const param of params) {
      if (blank(param.label) || blank(param.hint)) {
        return "实验参数缺少 label 或 hint，拒绝发布。";
      }
      if (!(param.max > param.min) || !(param.step > 0)) {
        return `实验参数「${param.label}」的范围或步长不合法，拒绝发布。`;
      }
      if (param.default < param.min || param.default > param.max) {
        return `实验参数「${param.label}」的默认值超出范围，拒绝发布。`;
      }
    }
    for (const preset of presets) {
      for (const param of params) {
        const value = preset.values[param.key];
        if (value < param.min || value > param.max) {
          return `实验预设「${preset.label}」的参数「${param.label}」超出范围，拒绝发布。`;
        }
      }
    }
    return null;
  };

  if (content.lab.kind === "curve-explorer") {
    const lab = content.lab;
    if (!(lab.x_max > lab.x_min)) return "实验曲线 x_max 必须大于 x_min，拒绝发布。";
    if (blank(lab.x_label) || blank(lab.y_label) || blank(lab.readout_label)) {
      return "实验曲线缺少坐标轴或读数标签，拒绝发布。";
    }
    const paramError = validateParams(lab.params, lab.presets);
    if (paramError) return paramError;
  }

  if (content.lab.kind === "monte-carlo-sim") {
    const lab = content.lab;
    if (blank(lab.outcome_label) || blank(lab.readout_label)) {
      return "蒙特卡洛实验缺少结果或读数标签，拒绝发布。";
    }
    const paramError = validateParams(lab.params, lab.presets);
    if (paramError) return paramError;
    // Model parameter semantics: a is a probability in every model.
    const prob = lab.params.find((param) => param.key === "a");
    if (!prob || prob.min < 0 || prob.max > 1) {
      return "蒙特卡洛实验的参数 a 必须是 0–1 的概率滑杆，拒绝发布。";
    }
  }

  if (content.lab.kind === "queue-state") {
    const lab = content.lab;
    for (const preset of lab.presets) {
      if (
        !(preset.arrival_rate > 0) ||
        !(preset.service_rate > 0) ||
        !(preset.buffer_capacity >= 5)
      ) {
        return `排队实验预设「${preset.label}」的到达率/处理率/缓冲区不合法，拒绝发布。`;
      }
    }
  }

  if (content.lab.kind === "feedback-delay") {
    const hints = content.lab.slider_hints;
    if (blank(hints.delay) || blank(hints.gain) || blank(hints.damping)) {
      return "反馈延迟实验缺少滑杆提示文案（slider_hints），拒绝发布。";
    }
  }

  if (content.quiz.length !== 3) {
    return `原理检验必须恰好 3 道题（收到 ${content.quiz.length} 道），拒绝发布。`;
  }
  for (const [i, question] of content.quiz.entries()) {
    if (blank(question.tag) || blank(question.question) || blank(question.explanation)) {
      return `第 ${i + 1} 道检验题缺少 tag/题干/原理解析，拒绝发布。`;
    }
    if (question.options.length !== 4) {
      return `第 ${i + 1} 道检验题必须有 4 个选项，拒绝发布。`;
    }
    const options = question.options.map((o) => o.trim());
    if (options.some((o) => o.length === 0)) {
      return `第 ${i + 1} 道检验题有空选项，拒绝发布。`;
    }
    if (new Set(options).size !== options.length) {
      return `第 ${i + 1} 道检验题选项重复，无法保证唯一正确答案，拒绝发布。`;
    }
    if (
      !Number.isInteger(question.correct_index) ||
      question.correct_index < 0 ||
      question.correct_index > 3
    ) {
      return `第 ${i + 1} 道检验题的唯一正确答案下标不合法，拒绝发布。`;
    }
  }

  if (content.sources.length < 2) {
    return `参考来源至少需要 2 条（收到 ${content.sources.length} 条），拒绝发布。`;
  }
  const sourceUrls = new Set<string>();
  for (const source of content.sources) {
    if (blank(source.title) || blank(source.author_or_org) || blank(source.supports)) {
      return "参考来源缺少标题/作者/支撑说明，拒绝发布。";
    }
    if (!source.url.startsWith("https://")) {
      return `来源链接必须是 https 原始链接：${source.url}，拒绝发布。`;
    }
    if (source.verified !== true) {
      return `来源「${source.title}」未标记为已核实，拒绝发布。`;
    }
    if (sourceUrls.has(source.url)) {
      return `来源链接重复：${source.url}，拒绝发布。`;
    }
    sourceUrls.add(source.url);
  }

  return null;
}

// ---------- response schemas ----------

const publicQuizSchema = z
  .array(
    z.object({
      tag: z.string(),
      question: z.string(),
      options: z.array(z.string()).length(4),
      choice: z.number().nullable(),
      correct: z.boolean().nullable(),
      correct_index: z.number().nullable(),
      explanation: z.string().nullable(),
    }),
  )
  .length(3);

const publicIssueSchema = issueContentSchema.omit({ quiz: true }).extend({
  quiz: publicQuizSchema,
  issue_id: z.number(),
  issue_no: z.number(),
  publish_date: z.string(),
  next_publish_date: z.string(),
  status: z.enum(["pending", "mastered"]),
});

const exportSchema = z.object({
  space_id: z.string(),
  cadence_days: z.number(),
  current_issue: z.object({
    issue_no: z.number(),
    publish_date: z.string(),
    next_publish_date: z.string(),
    topic_slug: z.string(),
    title: z.string(),
    zpd_domain: z.string(),
    scaffolding_levels: z.array(z.string()),
    sources: z.array(
      z.object({
        title: z.string(),
        author_or_org: z.string(),
        url: z.string(),
        verified: z.boolean(),
      }),
    ),
  }),
  quiz_verification: z.object({
    question_count: z.literal(3),
    type: z.literal("closed_ended_principle_check"),
    pass_threshold: z.literal(3),
    status: z.enum(["pending", "mastered"]),
  }),
  learning_history_dedup: z.object({
    completed_slugs: z.array(z.string()),
    mastered_excluded_slugs: z.array(z.string()),
    next_priority_slug: z.string().nullable(),
  }),
});

const okResponse = z.object({ ok: z.literal(true) });

// ---------- generation ----------

// The generation prompt is intentionally slim: the zpd-space-update skill
// is the single source of truth for frozen-frame rules, slot order, source
// verification, lab/quiz standards and the acceptance checklist, and the
// reader profile lives in profile.json. Duplicating either here is what
// caused drift, so this prompt only carries the issue number and entry
// points.
function generationPrompt(nextIssueNo: number): string {
  return [
    `你是「认知边界探索空间」第 ${nextIssueNo} 期的内容生成者，全程使用简体中文写作。`,
    ``,
    `第一步（强制）：先调用并完整阅读更新手册技能 zpd-space-update（仓库内 skills/zpd-space-update/SKILL.md，或本地 ~/workspace/custom-skills/zpd-space-update/SKILL.md，两份一致），按其全流程执行：读账本防重复 → 选材 → 核实来源 → 按固定槽位成文 → 设计交互实验与 3 道原理检验 → 发布 → 按验收清单自检 → 通知读者。该技能是唯一手册，本指令不重复其规则；若有出入以技能为准。`,
    `读者画像：读取空间根目录的 profile.json；不存在时回退 profile.example.json。个性化锚点以画像为准，不要凭空编造读者经历。`,
    `空间配置：space.config.json（cadence_days / timezone / publish_time），期号与日期由服务端分配。`,
    ``,
    `入口 action（web artifact slug 见技能手册）：`,
    `- getGenerationContext({})：生成前必须先读学习账本（completed / mastered_excluded / next_priority / published 与候选池），没读账本不许选材。`,
    `- saveIssue({ content })：发布新一期；服务端做防重复与结构校验，校验不过不发布、保留旧一期，按错误信息修正后重试一次。`,
    `- addCandidates({ items })：发布后补齐候选池（服务端按 slug 去重，自动跳过已发布/已掌握/已存在的主题）。`,
    ``,
    `发布成功后在主对话通知读者：第 ${nextIssueNo} 期已发布，附标题与一句话钩子，并说明实验怎么玩；最终失败也要说明原因，禁止静默失败、禁止重复发布。`,
  ].join("\n");
}

async function startGeneration(
  ctx: Ctx,
  force: boolean,
): Promise<{ status: "started" | "skipped" | "running" | "failed"; detail: string }> {
  const db = ctx.db<typeof schema>();
  const { issueRows } = await loadLedger(ctx);
  const current = issueRows[0];
  if (!current) return { status: "failed", detail: "尚无已发布期次，无法生成下一期。" };
  const nextIssueNo = current.issueNo + 1;

  const recentRuns = await db
    .select()
    .from(schema.generationRuns)
    .where(eq(schema.generationRuns.forIssueNo, nextIssueNo))
    .orderBy(desc(schema.generationRuns.id))
    .limit(1);
  const latestRun = recentRuns[0];
  if (
    latestRun?.status === "running" &&
    Date.now() - latestRun.requestedAt.getTime() < 45 * 60 * 1000
  ) {
    return { status: "running", detail: `第 ${nextIssueNo} 期正在生成中。` };
  }

  if (!force && Date.now() < publishInstant(current.nextPublishDate).getTime() - 30 * 60 * 1000) {
    return {
      status: "skipped",
      detail: `未到更新时间，下一期计划于 ${current.nextPublishDate} ${PUBLISH_TIME} 发布。`,
    };
  }

  const [run] = await db
    .insert(schema.generationRuns)
    .values({
      forIssueNo: nextIssueNo,
      status: "running",
      force,
      detail: force ? "已派发给生成任务（手动提前生成）" : "已派发给生成任务",
    })
    .returning();

  const result = await ctx.agent.spawnTask(generationPrompt(nextIssueNo), {
    expectsAction: "saveIssue",
    dedupeKey: `zpd-issue-${nextIssueNo}`,
  });

  if (!result.ok) {
    if (run) {
      await db
        .update(schema.generationRuns)
        .set({ status: "failed", detail: result.error, finishedAt: new Date() })
        .where(eq(schema.generationRuns.id, run.id));
    }
    return { status: "failed", detail: `生成任务派发失败：${result.error}` };
  }
  ctx.invalidateQueries();
  return { status: "started", detail: `第 ${nextIssueNo} 期生成任务已启动。` };
}

// ---------- archive / prune ----------

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

// Clears one issue's body only: content_json, its quiz state, and its lab
// parameters. Metadata (issue_no/topic_slug/title/domain/status) stays, so
// published/completed dedupe lists remain complete forever.
async function pruneIssueBody(ctx: Ctx, issue: IssueRow): Promise<number> {
  const db = ctx.db<typeof schema>();
  const freed = byteLength(issue.contentJson);
  await db
    .update(schema.issues)
    .set({ contentJson: "", archivedAt: new Date() })
    .where(eq(schema.issues.id, issue.id));
  await db.delete(schema.quizState).where(eq(schema.quizState.issueId, issue.id));
  const prefRows = await db.select().from(schema.preferences).limit(1);
  const pref = prefRows[0];
  if (pref) {
    const labMap = parseLabParams(pref.labParamsJson);
    const levels = parseScaffoldingLevels(pref.scaffoldingLevelsJson);
    const hadLab = issue.topicSlug in labMap;
    const hadLevel = issue.topicSlug in levels;
    if (hadLab) delete labMap[issue.topicSlug];
    if (hadLevel) delete levels[issue.topicSlug];
    if (hadLab || hadLevel) {
      await db
        .update(schema.preferences)
        .set({
          labParamsJson: JSON.stringify(labMap),
          scaffoldingLevelsJson: JSON.stringify(levels),
          updatedAt: new Date(),
        })
        .where(eq(schema.preferences.id, pref.id));
    }
  }
  return freed;
}

// ---------- public issue view ----------

// Strips quiz answers the reader has not given yet: correct_index and
// explanation are only exposed for questions already answered.
function buildPublicIssue(
  issue: IssueRow,
  answers: (number | null)[],
  parsed?: IssueContent,
) {
  const content = parsed ?? issueContentSchema.parse(JSON.parse(issue.contentJson));
  return {
    ...content,
    quiz: content.quiz.map((q, i) => {
      const choice = answers[i] ?? null;
      const answered = choice !== null;
      return {
        tag: q.tag,
        question: q.question,
        options: q.options,
        choice,
        correct: answered ? choice === q.correct_index : null,
        correct_index: answered ? q.correct_index : null,
        explanation: answered ? q.explanation : null,
      };
    }),
    issue_id: issue.id,
    issue_no: issue.issueNo,
    publish_date: issue.publishDate,
    next_publish_date: issue.nextPublishDate,
    status: issue.status,
  };
}

async function loadQuizState(ctx: Ctx, issueId: number) {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.quizState)
    .where(eq(schema.quizState.issueId, issueId))
    .limit(1);
  const row = rows[0];
  return {
    answers: row ? parseAnswers(row.answersJson) : [null, null, null],
    correct_count: row?.correctCount ?? 0,
    status: row?.status ?? ("pending" as const),
  };
}

// ---------- actions ----------

export const Actions = {
  getState: defineAction({
    description:
      "Returns the current ZPD issue, learning ledger, candidate pool, quiz state, preferences, generation status and the live JSON export.",
    request: z.object({}),
    response: z.object({
      current: publicIssueSchema,
      history: z.array(
        z.object({
          issue_no: z.number(),
          topic_slug: z.string(),
          title: z.string(),
          domain: z.string(),
          publish_date: z.string(),
          next_publish_date: z.string(),
          status: z.enum(["pending", "mastered"]),
          archived: z.boolean(),
          pinned: z.boolean(),
        }),
      ),
      candidates: z.array(
        z.object({
          slug: z.string(),
          title: z.string(),
          domain: z.string(),
          hook: z.string(),
          status: z.enum(["candidate", "mastered_excluded", "next_priority", "published"]),
        }),
      ),
      quiz: z.object({
        correct_count: z.number(),
        status: z.enum(["pending", "mastered"]),
      }),
      preferences: z.object({
        // Level for the latest issue (L1 when that issue was never read);
        // scaffolding_levels carries every issue's own level by slug.
        scaffolding_level: scaffoldingLevelSchema,
        scaffolding_levels: z.record(z.string(), scaffoldingLevelSchema),
        lab_params: z.record(z.string(), z.record(z.string(), z.number())),
      }),
      generation: z.object({
        status: z.enum(["idle", "running", "failed", "succeeded"]),
        detail: z.string(),
        requested_at: z.string().nullable(),
      }),
      export_json: exportSchema,
      config: z.object({
        space_id: z.string(),
        cadence_days: z.number(),
        timezone: z.string(),
        publish_time: z.string(),
        max_retained_issues: z.number(),
      }),
      archive_stats: z.object({
        stored_issues: z.number(),
        total_issues: z.number(),
        estimated_bytes: z.number(),
        max_retained_issues: z.number(),
      }),
      server_now: z.string(),
    }),
    async handler(ctx) {
      await ensureSeeded(ctx);
      const db = ctx.db<typeof schema>();
      const { issueRows, candidateRows } = await loadLedger(ctx);
      const current = issueRows[0];
      if (!current) throw new Error("尚无已发布期次");
      const content = issueContentSchema.parse(JSON.parse(current.contentJson));
      const quizState = await loadQuizState(ctx, current.id);
      const answers = quizState.answers;
      const quizStatus = quizState.status;

      const prefRows = await db.select().from(schema.preferences).limit(1);
      const pref = prefRows[0];

      const runRows = await db
        .select()
        .from(schema.generationRuns)
        .orderBy(desc(schema.generationRuns.id))
        .limit(1);
      const latestRun = runRows[0];

      const dedupe = dedupeLists(issueRows, candidateRows);

      return {
        current: buildPublicIssue(current, answers, content),
        history: issueRows.map((i) => ({
          issue_no: i.issueNo,
          topic_slug: i.topicSlug,
          title: i.title,
          domain: i.domain,
          publish_date: i.publishDate,
          next_publish_date: i.nextPublishDate,
          status: i.status,
          archived: i.archivedAt !== null,
          pinned: i.pinned,
        })),
        candidates: candidateRows.map((c) => ({
          slug: c.slug,
          title: c.title,
          domain: c.domain,
          hook: c.hook,
          status: c.status,
        })),
        quiz: {
          correct_count: quizState.correct_count,
          status: quizStatus,
        },
        preferences: (() => {
          const levels = pref ? parseScaffoldingLevels(pref.scaffoldingLevelsJson) : {};
          return {
            scaffolding_level: levels[current.topicSlug] ?? ("L1_intuition" as const),
            scaffolding_levels: levels,
            lab_params: pref ? parseLabParams(pref.labParamsJson) : {},
          };
        })(),
        generation: {
          status: latestRun ? latestRun.status : ("idle" as const),
          detail: latestRun?.detail ?? "",
          requested_at: latestRun ? latestRun.requestedAt.toISOString() : null,
        },
        export_json: {
          space_id: SPACE_CONFIG.space_id,
          cadence_days: CADENCE_DAYS,
          current_issue: {
            issue_no: current.issueNo,
            publish_date: current.publishDate,
            next_publish_date: current.nextPublishDate,
            topic_slug: current.topicSlug,
            title: current.title,
            zpd_domain: current.domain,
            scaffolding_levels: content.levels.map((l) => l.id),
            sources: content.sources.map((s) => ({
              title: s.title,
              author_or_org: s.author_or_org,
              url: s.url,
              verified: s.verified,
            })),
          },
          quiz_verification: {
            question_count: 3 as const,
            type: "closed_ended_principle_check" as const,
            pass_threshold: 3 as const,
            status: quizStatus,
          },
          learning_history_dedup: {
            completed_slugs: dedupe.completedSlugs,
            mastered_excluded_slugs: dedupe.masteredExcludedSlugs,
            next_priority_slug: dedupe.nextPrioritySlug,
          },
        },
        archive_stats: {
          stored_issues: issueRows.filter((i) => i.archivedAt === null).length,
          total_issues: issueRows.length,
          estimated_bytes: issueRows.reduce(
            (sum, i) => sum + (i.archivedAt === null ? byteLength(i.contentJson) : 0),
            0,
          ),
          max_retained_issues: SPACE_CONFIG.max_retained_issues,
        },
        config: { ...SPACE_CONFIG },
        server_now: new Date().toISOString(),
      };
    },
  }),

  submitQuizAnswer: defineAction({
    description:
      "Records one quiz answer for the current issue, returns instant correctness feedback with the principle explanation, and marks the topic internalized when all three are correct.",
    request: z.object({
      issue_id: z.number().int().positive(),
      question_index: z.number().int().min(0).max(2),
      choice_index: z.number().int().min(0).max(3),
    }),
    response: z.object({
      correct: z.boolean(),
      correct_index: z.number(),
      explanation: z.string(),
      correct_count: z.number(),
      status: z.enum(["pending", "mastered"]),
    }),
    async handler(ctx, args) {
      await ensureSeeded(ctx);
      const db = ctx.db<typeof schema>();
      const issueRows = await db
        .select({
          id: schema.issues.id,
          archivedAt: schema.issues.archivedAt,
          contentJson: schema.issues.contentJson,
        })
        .from(schema.issues)
        .where(eq(schema.issues.id, args.issue_id))
        .limit(1);
      const issue = issueRows[0];
      if (!issue) throw new Error("找不到这一期");
      if (issue.archivedAt !== null) throw new Error("这一期正文已清理，无法再作答。");
      const content: IssueContent = issueContentSchema.parse(JSON.parse(issue.contentJson));
      const question = content.quiz[args.question_index];
      if (!question) throw new Error("题目不存在");

      const stateRows = await db
        .select({ id: schema.quizState.id, answersJson: schema.quizState.answersJson })
        .from(schema.quizState)
        .where(eq(schema.quizState.issueId, issue.id))
        .limit(1);
      const answers = stateRows[0]
        ? parseAnswers(stateRows[0].answersJson)
        : [null, null, null];
      answers[args.question_index] = args.choice_index;
      const correctCount = content.quiz.reduce(
        (sum, q, i) => sum + (answers[i] === q.correct_index ? 1 : 0),
        0,
      );
      const status = correctCount === 3 ? ("mastered" as const) : ("pending" as const);

      const quizWrite = stateRows[0]
        ? db
            .update(schema.quizState)
            .set({
              answersJson: JSON.stringify(answers),
              correctCount,
              status,
              updatedAt: new Date(),
            })
            .where(eq(schema.quizState.id, stateRows[0].id))
        : db.insert(schema.quizState).values({
            issueId: issue.id,
            answersJson: JSON.stringify(answers),
            correctCount,
            status,
          });
      await db.batch([
        quizWrite,
        db.update(schema.issues).set({ status }).where(eq(schema.issues.id, issue.id)),
      ]);

      // No ctx.invalidateQueries(): the response already carries this
      // question's verdict + progress and the client patches its cache
      // locally. Invalidating here would force a full getState refetch
      // after every tap — that round trip was the visible 1–2s lag.
      return {
        correct: args.choice_index === question.correct_index,
        correct_index: question.correct_index,
        explanation: question.explanation,
        correct_count: correctCount,
        status,
      };
    },
  }),

  resetQuiz: defineAction({
    description: "Clears the quiz answers for an issue so it can be retaken.",
    request: z.object({ issue_id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db.batch([
        db
          .update(schema.quizState)
          .set({
            answersJson: "[null,null,null]",
            correctCount: 0,
            status: "pending",
            updatedAt: new Date(),
          })
          .where(eq(schema.quizState.issueId, args.issue_id)),
        db
          .update(schema.issues)
          .set({ status: "pending" })
          .where(eq(schema.issues.id, args.issue_id)),
      ]);
      // Client clears its cache optimistically; no full refetch needed.
      return { ok: true };
    },
  }),

  setCandidateStatus: defineAction({
    description:
      "Marks a candidate topic as mastered-excluded （已掌握，不再推荐）, next-priority （下一期优先， only one at a time), or back to plain candidate.",
    request: z.object({
      slug: z.string().min(1),
      status: z.enum(["candidate", "mastered_excluded", "next_priority"]),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await ensureSeeded(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select({ id: schema.candidates.id, status: schema.candidates.status })
        .from(schema.candidates)
        .where(eq(schema.candidates.slug, args.slug))
        .limit(1);
      const target = rows[0];
      if (!target) throw new Error("找不到这个候选主题");
      if (target.status === "published") throw new Error("这个主题已经发布过了");
      if (args.status === "next_priority") {
        const others = await db
          .select({ id: schema.candidates.id, slug: schema.candidates.slug })
          .from(schema.candidates)
          .where(eq(schema.candidates.status, "next_priority"));
        for (const other of others) {
          if (other.slug !== args.slug) {
            await db
              .update(schema.candidates)
              .set({ status: "candidate", updatedAt: new Date() })
              .where(eq(schema.candidates.id, other.id));
          }
        }
      }
      await db
        .update(schema.candidates)
        .set({ status: args.status, updatedAt: new Date() })
        .where(eq(schema.candidates.id, target.id));
      // Client marks optimistically and patches its cache; no refetch.
      return { ok: true };
    },
  }),

  savePreferences: defineAction({
    description:
      "Persists the reader's per-issue scaffolding level (keyed by topic slug; unread issues default to L1) and interactive-lab parameters so they survive refresh.",
    request: z.object({
      scaffolding_level: scaffoldingLevelSchema.nullable(),
      scaffolding_slug: z.string().nullable().default(null),
      lab_slug: z.string().nullable(),
      lab_params: z.record(z.string(), z.number()).nullable(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await ensureSeeded(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.preferences).limit(1);
      const pref = rows[0];
      const labMap = pref ? parseLabParams(pref.labParamsJson) : {};
      if (args.lab_slug && args.lab_params) {
        labMap[args.lab_slug] = args.lab_params;
      }
      const levels = pref ? parseScaffoldingLevels(pref.scaffoldingLevelsJson) : {};
      if (args.scaffolding_level) {
        // Attribute the level to its own issue; a legacy caller without a
        // slug means the latest issue.
        let slug = args.scaffolding_slug;
        if (!slug) {
          const latest = (
            await db
              .select()
              .from(schema.issues)
              .orderBy(desc(schema.issues.issueNo))
              .limit(1)
          )[0];
          slug = latest?.topicSlug ?? null;
        }
        if (slug) levels[slug] = args.scaffolding_level;
      }
      const values = {
        scaffoldingLevel: args.scaffolding_level ?? pref?.scaffoldingLevel ?? "L1_intuition",
        scaffoldingLevelsJson: JSON.stringify(levels),
        labParamsJson: JSON.stringify(labMap),
        updatedAt: new Date(),
      };
      if (pref) {
        await db.update(schema.preferences).set(values).where(eq(schema.preferences.id, 1));
      } else {
        await db.insert(schema.preferences).values({ id: 1, ...values });
      }
      return { ok: true };
    },
  }),

  getGenerationContext: defineAction({
    description:
      "Returns the learning ledger (completed, mastered-excluded, next-priority and published slugs plus the candidate pool) that the generation agent must check before choosing the next topic.",
    request: z.object({}),
    response: z.object({
      next_issue_no: z.number(),
      current_issue_no: z.number(),
      current_topic_slug: z.string(),
      next_publish_date: z.string(),
      completed_slugs: z.array(z.string()),
      mastered_excluded_slugs: z.array(z.string()),
      next_priority_slug: z.string().nullable(),
      published_slugs: z.array(z.string()),
      candidates: z.array(
        z.object({
          slug: z.string(),
          title: z.string(),
          domain: z.string(),
          hook: z.string(),
          status: z.string(),
        }),
      ),
    }),
    async handler(ctx) {
      await ensureSeeded(ctx);
      const { issueRows, candidateRows } = await loadLedger(ctx);
      const current = issueRows[0];
      if (!current) throw new Error("尚无已发布期次");
      const dedupe = dedupeLists(issueRows, candidateRows);
      return {
        next_issue_no: current.issueNo + 1,
        current_issue_no: current.issueNo,
        current_topic_slug: current.topicSlug,
        next_publish_date: current.nextPublishDate,
        completed_slugs: dedupe.completedSlugs,
        mastered_excluded_slugs: dedupe.masteredExcludedSlugs,
        next_priority_slug: dedupe.nextPrioritySlug,
        published_slugs: dedupe.publishedSlugs,
        candidates: candidateRows.map((c) => ({
          slug: c.slug,
          title: c.title,
          domain: c.domain,
          hook: c.hook,
          status: c.status,
        })),
      };
    },
  }),

  saveIssue: defineAction({
    description:
      "Publishes a newly generated issue only after server-side structural validation (per the zpd-space-update skill): dedupe (slug not completed/mastered-excluded/published), next-priority honored, and full slot structure (3 scaffolding levels, exactly 3 Socratic cards, exactly 3 unique-answer quiz questions with explanations, ≥2 verified https sources, complete lab spec); incomplete issues are rejected with a clear reason and the previous issue stays. Assigns issue number and the 3-day cadence dates.",
    request: z.object({ content: issueContentSchema }),
    response: z.object({
      ok: z.literal(true),
      issue_no: z.number(),
      topic_slug: z.string(),
      publish_date: z.string(),
      next_publish_date: z.string(),
    }),
    async handler(ctx, args) {
      await ensureSeeded(ctx);
      const db = ctx.db<typeof schema>();
      const { issueRows, candidateRows } = await loadLedger(ctx);
      const current = issueRows[0];
      if (!current) throw new Error("尚无已发布期次");
      const content = args.content;
      const dedupe = dedupeLists(issueRows, candidateRows);

      if (dedupe.publishedSlugs.includes(content.topic_slug)) {
        throw new Error(`主题 ${content.topic_slug} 已经发布过，禁止重复推荐。`);
      }
      if (dedupe.masteredExcludedSlugs.includes(content.topic_slug)) {
        throw new Error(`主题 ${content.topic_slug} 已被标记为已掌握（不再推荐）。`);
      }
      if (dedupe.completedSlugs.includes(content.topic_slug)) {
        throw new Error(`主题 ${content.topic_slug} 已内化，禁止重复推荐。`);
      }
      if (dedupe.nextPrioritySlug && content.topic_slug !== dedupe.nextPrioritySlug) {
        throw new Error(
          `已标记「下一期优先」的主题是 ${dedupe.nextPrioritySlug}，本期必须发布它，不能改选 ${content.topic_slug}。`,
        );
      }
      const structureError = validateIssueStructure(content);
      if (structureError) {
        throw new Error(`结构校验未通过：${structureError}旧一期保留，未发布。`);
      }

      const today = todayInTimezone();
      const issueNo = current.issueNo + 1;
      // Cadence gate: scheduled generation (force: false) is strictly
      // throttled to the configured interval; a manual early generation
      // started with generateNextIssue({ force: true }) records force on
      // its run row, and only that run may publish ahead of schedule.
      const gateRuns = await db
        .select()
        .from(schema.generationRuns)
        .where(eq(schema.generationRuns.forIssueNo, issueNo))
        .orderBy(desc(schema.generationRuns.id))
        .limit(1);
      const latestRunForce = gateRuns[0] ? gateRuns[0].force : null;
      if (
        !cadenceGateAllows({
          daysSinceLastPublish: diffDays(current.publishDate, today),
          cadenceDays: CADENCE_DAYS,
          latestRunForce,
        })
      ) {
        throw new Error(
          `距上一期（${current.publishDate}）不足 ${CADENCE_DAYS} 天，未到发布时间，拒绝提前发布。如需手动提前生成，请先调用 generateNextIssue({ force: true })。`,
        );
      }

      const nextPublishDate = addDays(today, CADENCE_DAYS);
      const [inserted] = await db
        .insert(schema.issues)
        .values({
          issueNo,
          topicSlug: content.topic_slug,
          title: content.title,
          domain: content.zpd_domain,
          publishDate: today,
          nextPublishDate,
          contentJson: JSON.stringify(content),
          status: "pending",
        })
        .returning();
      if (!inserted) throw new Error("发布失败：插入无返回行");
      await db.insert(schema.quizState).values({ issueId: inserted.id });

      const candidate = candidateRows.find((c) => c.slug === content.topic_slug);
      if (candidate) {
        await db
          .update(schema.candidates)
          .set({ status: "published", updatedAt: new Date() })
          .where(eq(schema.candidates.id, candidate.id));
      }

      const runRows = gateRuns;
      if (runRows[0]) {
        await db
          .update(schema.generationRuns)
          .set({
            status: "succeeded",
            detail: `第 ${issueNo} 期《${content.title}》已发布`,
            finishedAt: new Date(),
          })
          .where(eq(schema.generationRuns.id, runRows[0].id));
      }

      ctx.invalidateQueries();
      return {
        ok: true as const,
        issue_no: issueNo,
        topic_slug: content.topic_slug,
        publish_date: today,
        next_publish_date: nextPublishDate,
      };
    },
  }),

  getIssue: defineAction({
    description:
      "Returns one published issue by issue number for past-issue review: full article, lab spec and that issue's quiz state. Unanswered quiz questions still hide correct_index and explanation, exactly like the current issue.",
    request: z.object({ issue_no: z.number().int().positive() }),
    response: z.object({
      issue: publicIssueSchema,
      quiz: z.object({
        correct_count: z.number(),
        status: z.enum(["pending", "mastered"]),
      }),
      is_latest: z.boolean(),
      latest_issue_no: z.number(),
    }),
    async handler(ctx, args) {
      await ensureSeeded(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.issues)
        .where(eq(schema.issues.issueNo, args.issue_no))
        .limit(1);
      const issue = rows[0];
      if (!issue) throw new Error(`找不到第 ${args.issue_no} 期`);
      if (issue.archivedAt !== null) {
        throw new Error(`第 ${args.issue_no} 期正文已清理，只能保留主题记录，无法再回看。`);
      }
      const latestRows = await db
        .select()
        .from(schema.issues)
        .orderBy(desc(schema.issues.issueNo))
        .limit(1);
      const latestIssueNo = latestRows[0]?.issueNo ?? issue.issueNo;
      const quizState = await loadQuizState(ctx, issue.id);
      return {
        issue: buildPublicIssue(issue, quizState.answers),
        quiz: { correct_count: quizState.correct_count, status: quizState.status },
        is_latest: issue.issueNo === latestIssueNo,
        latest_issue_no: latestIssueNo,
      };
    },
  }),

  addCandidates: defineAction({
    description:
      "Adds candidate topics to the pool with server-side slug dedupe: items whose slug is already published, mastered-excluded, completed or already in the pool are skipped with a reason. Slug is optional and auto-generated from the title when omitted. Used by the generation agent to refill the pool after publishing and by the reader's add-topic form.",
    request: z.object({
      items: z
        .array(
          z.object({
            slug: z
              .string()
              .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "slug must be kebab-case")
              .optional(),
            title: z.string().trim().min(1).max(80),
            domain: z.string().trim().min(1).max(40),
            hook: z.string().trim().min(1).max(200),
          }),
        )
        .min(1)
        .max(20),
    }),
    response: z.object({
      added: z.array(z.string()),
      skipped: z.array(z.object({ slug: z.string(), reason: z.string() })),
    }),
    async handler(ctx, args) {
      await ensureSeeded(ctx);
      const db = ctx.db<typeof schema>();
      const { issueRows, candidateRows } = await loadLedger(ctx);
      const dedupe = dedupeLists(issueRows, candidateRows);
      const existingSlugs = new Set(candidateRows.map((c) => c.slug));
      let nextSort = candidateRows.reduce((max, c) => Math.max(max, c.sort), -1) + 1;

      const added: string[] = [];
      const skipped: { slug: string; reason: string }[] = [];
      const seenInBatch = new Set<string>();
      for (const item of args.items) {
        const slug = item.slug ?? slugifyTitle(item.title);
        if (seenInBatch.has(slug)) {
          skipped.push({ slug, reason: "本批重复" });
          continue;
        }
        seenInBatch.add(slug);
        if (dedupe.publishedSlugs.includes(slug)) {
          skipped.push({ slug, reason: "已发布" });
          continue;
        }
        if (dedupe.masteredExcludedSlugs.includes(slug)) {
          skipped.push({ slug, reason: "已标记已掌握（不再推荐）" });
          continue;
        }
        if (dedupe.completedSlugs.includes(slug)) {
          skipped.push({ slug, reason: "已内化" });
          continue;
        }
        if (existingSlugs.has(slug)) {
          skipped.push({ slug, reason: "候选池中已存在" });
          continue;
        }
        await db.insert(schema.candidates).values({
          slug,
          title: item.title,
          domain: item.domain,
          hook: item.hook,
          status: "candidate",
          sort: nextSort,
        });
        nextSort += 1;
        existingSlugs.add(slug);
        added.push(slug);
      }
      if (added.length > 0) ctx.invalidateQueries();
      return { added, skipped };
    },
  }),

  exportIssue: defineAction({
    description:
      "Exports one issue as a standard IssueContent JSON topic pack (full article, lab spec, quiz and verified sources) for reuse and community contribution. This is an explicit export, so it includes quiz answers; the reading views (getState/getIssue) still hide unanswered answers.",
    request: z.object({ issue_no: z.number().int().positive() }),
    response: z.object({
      issue_no: z.number(),
      topic_slug: z.string(),
      filename: z.string(),
      content: issueContentSchema,
    }),
    async handler(ctx, args) {
      await ensureSeeded(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.issues)
        .where(eq(schema.issues.issueNo, args.issue_no))
        .limit(1);
      const issue = rows[0];
      if (!issue) throw new Error(`找不到第 ${args.issue_no} 期`);
      if (issue.archivedAt !== null) {
        throw new Error(`第 ${args.issue_no} 期正文已清理，无法导出主题包。`);
      }
      const content = issueContentSchema.parse(JSON.parse(issue.contentJson));
      return {
        issue_no: issue.issueNo,
        topic_slug: issue.topicSlug,
        filename: `zpd-issue-${issue.issueNo}-${issue.topicSlug}.json`,
        content,
      };
    },
  }),

  togglePinIssue: defineAction({
    description:
      "Toggles the pinned （收藏， prune-exempt) flag on an issue. Pinned issues are never cleared by pruneIssueContent or pruneOldIssues.",
    request: z.object({ issue_no: z.number().int().positive() }),
    response: z.object({
      ok: z.literal(true),
      issue_no: z.number(),
      pinned: z.boolean(),
    }),
    async handler(ctx, args) {
      await ensureSeeded(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select({
          id: schema.issues.id,
          issueNo: schema.issues.issueNo,
          pinned: schema.issues.pinned,
        })
        .from(schema.issues)
        .where(eq(schema.issues.issueNo, args.issue_no))
        .limit(1);
      const issue = rows[0];
      if (!issue) throw new Error(`找不到第 ${args.issue_no} 期`);
      const pinned = !issue.pinned;
      await db
        .update(schema.issues)
        .set({ pinned })
        .where(eq(schema.issues.id, issue.id));
      // Client toggles optimistically and patches its cache; no refetch.
      return { ok: true as const, issue_no: issue.issueNo, pinned };
    },
  }),

  pruneIssueContent: defineAction({
    description:
      "Manually clears one past issue's body (content_json, quiz state, lab params) while keeping its metadata row forever for dedupe. The latest issue can never be pruned, and pinned issues are refused until unpinned.",
    request: z.object({ issue_no: z.number().int().positive() }),
    response: z.object({
      ok: z.literal(true),
      issue_no: z.number(),
      freed_bytes: z.number(),
    }),
    async handler(ctx, args) {
      await ensureSeeded(ctx);
      const { issueRows } = await loadLedger(ctx);
      const latest = issueRows[0];
      const issue = issueRows.find((i) => i.issueNo === args.issue_no);
      if (!issue) throw new Error(`找不到第 ${args.issue_no} 期`);
      if (latest && issue.issueNo === latest.issueNo) {
        throw new Error("最新一期不能清理正文。");
      }
      if (issue.pinned) {
        throw new Error(`第 ${args.issue_no} 期已收藏（防清理），先取消收藏才能清理。`);
      }
      if (issue.archivedAt !== null) {
        throw new Error(`第 ${args.issue_no} 期正文已经清理过了。`);
      }
      const freed = await pruneIssueBody(ctx, issue);
      ctx.invalidateQueries();
      return { ok: true as const, issue_no: issue.issueNo, freed_bytes: freed };
    },
  }),

  pruneOldIssues: defineAction({
    description:
      "Batch-prunes old issue bodies, keeping the most recent keep_recent_count issues (default: max_retained_issues from space.config.json) plus every pinned issue. Metadata rows are kept forever so dedupe stays complete. Returns pruned issue numbers and estimated freed bytes.",
    request: z.object({
      keep_recent_count: z.number().int().min(1).max(100).optional(),
    }),
    response: z.object({
      ok: z.literal(true),
      keep_recent_count: z.number(),
      pruned_issue_nos: z.array(z.number()),
      pruned_count: z.number(),
      freed_bytes: z.number(),
    }),
    async handler(ctx, args) {
      await ensureSeeded(ctx);
      const keepRecent = args.keep_recent_count ?? SPACE_CONFIG.max_retained_issues;
      const { issueRows } = await loadLedger(ctx); // newest first
      const keepNos = new Set(issueRows.slice(0, keepRecent).map((i) => i.issueNo));
      const targets = issueRows.filter(
        (i) => !keepNos.has(i.issueNo) && !i.pinned && i.archivedAt === null,
      );
      let freed = 0;
      for (const target of targets) {
        freed += await pruneIssueBody(ctx, target);
      }
      if (targets.length > 0) ctx.invalidateQueries();
      return {
        ok: true as const,
        keep_recent_count: keepRecent,
        pruned_issue_nos: targets.map((i) => i.issueNo),
        pruned_count: targets.length,
        freed_bytes: freed,
      };
    },
  }),

  generateNextIssue: defineAction({
    description:
      "Starts generation of the next issue on the configured cadence (scheduled entry point; also called by the client when overdue). force: true is the manual early-generation path and waives the cadence gate in saveIssue for that run only. Spawns an agent task that follows the zpd-space-update skill, publishes via saveIssue and notifies the reader.",
    request: z.object({ force: z.boolean().default(false) }),
    response: z.object({
      status: z.enum(["started", "skipped", "running", "failed"]),
      detail: z.string(),
    }),
    async handler(ctx, args) {
      await ensureSeeded(ctx);
      return startGeneration(ctx, args.force);
    },
  }),
} satisfies ActionsModule;
