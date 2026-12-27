import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { api, type ApiResponse } from "./api";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";

const FIELDS = actionFields<typeof Actions>();
import { Lab } from "./Lab";
import { SPACE_CONFIG, publishInstantMs } from "./space-config";

type State = ApiResponse<typeof api, "getState">;
type Current = State["current"];
type Candidate = State["candidates"][number];
type Tab = "explore" | "lab" | "quiz" | "ledger";
type LevelId = State["preferences"]["scaffolding_level"];
type IssueView = ApiResponse<typeof api, "getIssue">;
type AnswerResult = ApiResponse<typeof api, "submitQuizAnswer">;

// ---------- optimistic quiz cache patches ----------
// Answering used to wait for submitQuizAnswer AND a full getState
// refetch before anything on screen changed (the 1–2s lag). Now the tap
// paints a neutral "selected · 判定中" state instantly from local state,
// and the server's per-question verdict is patched into the query cache
// in place — no refetch. Unanswered questions still never receive
// correct_index/explanation from the server; the patch only writes what
// the verdict response returned for the question just answered.

interface PendingAnswer {
  issueId: number;
  questionIndex: number;
  choiceIndex: number;
}

function patchCurrentQuiz(
  current: Current,
  questionIndex: number,
  choiceIndex: number,
  result: AnswerResult,
): Current {
  return {
    ...current,
    status: result.status,
    quiz: current.quiz.map((q, i) =>
      i === questionIndex
        ? {
            ...q,
            choice: choiceIndex,
            correct: result.correct,
            correct_index: result.correct_index,
            explanation: result.explanation,
          }
        : q,
    ),
  };
}

function patchStateAfterAnswer(
  state: State,
  vars: { issueId: number; issueNo: number; topicSlug: string; questionIndex: number; choiceIndex: number },
  result: AnswerResult,
): State {
  const isLatest = state.current.issue_id === vars.issueId;
  const completed = state.export_json.learning_history_dedup.completed_slugs;
  return {
    ...state,
    current: isLatest
      ? patchCurrentQuiz(state.current, vars.questionIndex, vars.choiceIndex, result)
      : state.current,
    quiz: isLatest
      ? { correct_count: result.correct_count, status: result.status }
      : state.quiz,
    history: state.history.map((h) =>
      h.issue_no === vars.issueNo ? { ...h, status: result.status } : h,
    ),
    export_json: isLatest
      ? {
          ...state.export_json,
          quiz_verification: {
            ...state.export_json.quiz_verification,
            status: result.status,
          },
          learning_history_dedup: {
            ...state.export_json.learning_history_dedup,
            completed_slugs:
              result.status === "mastered"
                ? completed.includes(vars.topicSlug)
                  ? completed
                  : [...completed, vars.topicSlug]
                : completed.filter((slug) => slug !== vars.topicSlug),
          },
        }
      : state.export_json,
  };
}

function patchIssueViewAfterAnswer(
  view: IssueView,
  vars: { questionIndex: number; choiceIndex: number },
  result: AnswerResult,
): IssueView {
  return {
    ...view,
    issue: patchCurrentQuiz(view.issue, vars.questionIndex, vars.choiceIndex, result),
    quiz: { correct_count: result.correct_count, status: result.status },
  };
}

function clearCurrentQuiz(current: Current): Current {
  return {
    ...current,
    status: "pending",
    quiz: current.quiz.map((q) => ({
      ...q,
      choice: null,
      correct: null,
      correct_index: null,
      explanation: null,
    })),
  };
}

function patchStateAfterReset(
  state: State,
  vars: { issueId: number; issueNo: number; topicSlug: string },
): State {
  const isLatest = state.current.issue_id === vars.issueId;
  return {
    ...state,
    current: isLatest ? clearCurrentQuiz(state.current) : state.current,
    quiz: isLatest ? { correct_count: 0, status: "pending" } : state.quiz,
    history: state.history.map((h) =>
      h.issue_no === vars.issueNo ? { ...h, status: "pending" as const } : h,
    ),
    export_json: isLatest
      ? {
          ...state.export_json,
          quiz_verification: {
            ...state.export_json.quiz_verification,
            status: "pending" as const,
          },
          learning_history_dedup: {
            ...state.export_json.learning_history_dedup,
            completed_slugs:
              state.export_json.learning_history_dedup.completed_slugs.filter(
                (slug) => slug !== vars.topicSlug,
              ),
          },
        }
      : state.export_json,
  };
}

// ---------- small icons (inline SVG, stroke style) ----------

function Icon({ path, className = "h-5 w-5" }: { path: string; className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}

const ICONS = {
  compass: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm3.5-12.5-2 5-5 2 2-5 5-2Z",
  flask: "M9 3h6M10 3v6L4.6 18.6A2 2 0 0 0 6.4 21h11.2a2 2 0 0 0 1.8-2.4L14 9V3M7.5 15h9",
  check: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm-3.5-9 2.5 2.5L15.5 10",
  route: "M6 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm12-6a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM6 16v-1a4 4 0 0 1 4-4h4a4 4 0 0 0 4-4",
  chevron: "m6 9 6 6 6-6",
  external: "M14 4h6v6M20 4 11 13M9 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3",
  copy: "M9 9h11v11H9zM5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1",
  download: "M12 3v12m0 0 4-4m-4 4-4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2",
  refresh: "M21 12a9 9 0 1 1-2.6-6.4M21 4v5h-5",
  arrowUp: "M12 19V5m0 0-6 6m6-6 6 6",
};

// ---------- helpers ----------

function useCountdown(nextPublishDate: string) {
  const target = useMemo(() => publishInstantMs(nextPublishDate), [nextPublishDate]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const diff = target - now;
  if (diff <= 0) return { passed: true, text: "已到更新时间" };
  const totalSeconds = Math.floor(diff / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    passed: false,
    text: days > 0 ? `${days} 天 ${pad(hours)}:${pad(minutes)}:${pad(seconds)}` : `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`,
  };
}

function Paragraphs({ text, className = "" }: { text: string; className?: string }) {
  return (
    <div className={`space-y-3 ${className}`}>
      {text.split(/\n\n+/).map((paragraph, i) => (
        <p key={i} className="text-base leading-7 text-[var(--text)]">
          {paragraph}
        </p>
      ))}
    </div>
  );
}

function SectionTitle(props: { index: string; title: string; sub?: string }) {
  return (
    <div className="mb-3 flex items-baseline gap-2.5">
      <span className="tnum text-sm font-bold text-[var(--accent-2)]">{props.index}</span>
      <h2 className="font-serif-cn text-xl font-semibold text-[var(--text)]">{props.title}</h2>
      {props.sub ? <span className="text-xs text-[var(--dim)]">{props.sub}</span> : null}
    </div>
  );
}

function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <section
      className={`rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[0_1px_3px_rgba(17,24,39,0.05)] ${className}`}
    >
      {children}
    </section>
  );
}


// ---------- markdown review card + downloads ----------

interface MarkdownIssue {
  issue_no?: number;
  title: string;
  subtitle: string;
  zpd_domain: string;
  publish_date?: string;
  core_principle: { statement: string; body: string };
  levels: { label: string; takeaway: string }[];
  sources: { title: string; author_or_org: string; url: string; verified: boolean }[];
}

function buildMarkdown(issue: MarkdownIssue): string {
  const lines: string[] = [
    `# ${issue.title}`,
    ``,
    `> ${issue.subtitle}`,
    ``,
    `- 领域：${issue.zpd_domain}`,
  ];
  if (issue.issue_no) lines.push(`- 期号：第 ${issue.issue_no} 期`);
  if (issue.publish_date) lines.push(`- 发布日期：${issue.publish_date}`);
  lines.push(
    ``,
    `## 核心原理`,
    ``,
    issue.core_principle.statement,
    ``,
    issue.core_principle.body,
    ``,
    `## 三档脚手架带走一句`,
    ``,
    ...issue.levels.map((level) => `- **${level.label}**：${level.takeaway}`),
    ``,
    `## 参考来源（已核实）`,
    ``,
    ...issue.sources
      .filter((source) => source.verified)
      .map((source) => `- [${source.title}](${source.url}) — ${source.author_or_org}`),
    ``,
  );
  return lines.join("\n");
}

function downloadText(filename: string, text: string, type: string) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

// ---------- hero ----------

function Hero(props: { current: Current; isLatest: boolean }) {
  const { current } = props;
  const countdown = useCountdown(current.next_publish_date);
  const mastered = current.status === "mastered";
  return (
    <header className="hero-space overflow-hidden rounded-[28px] p-6 text-white shadow-[0_16px_40px_rgba(30,27,75,0.35)]">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="rounded-full bg-white/15 px-3 py-1.5 font-medium backdrop-blur">
          第 {current.issue_no} 期
        </span>
        <span className="rounded-full bg-white/15 px-3 py-1.5 backdrop-blur">{current.zpd_domain}</span>
        <span
          className={
            mastered
              ? "rounded-full bg-emerald-400/90 px-3 py-1.5 font-medium text-emerald-950"
              : "rounded-full bg-gradient-to-r from-indigo-400 to-sky-400 px-3 py-1.5 font-medium text-white"
          }
        >
          {mastered ? "已内化" : "最近发展区"}
        </span>
      </div>

      <h1 className="font-serif-cn mt-5 text-[27px] font-bold leading-snug">{current.title}</h1>
      <p className="mt-2 text-base font-medium text-sky-200">{current.subtitle}</p>
      <p className="mt-3 text-sm leading-6 text-white/85">{current.hero_summary}</p>

      <div className="mt-6 border-t border-white/15 pt-4">
        {props.isLatest ? (
          <>
            <p className="whitespace-nowrap text-xs text-white/65">
              距下一期更新 · {current.next_publish_date} {SPACE_CONFIG.publish_time}
            </p>
            <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <p className="tnum whitespace-nowrap text-2xl font-bold tracking-tight">{countdown.text}</p>
              <p className="whitespace-nowrap text-xs text-white/70">
                {current.publish_date} 发布 · 约 {current.reading_minutes} 分钟
              </p>
            </div>
          </>
        ) : (
          <p className="text-xs leading-5 text-white/70">
            往期回看 · {current.publish_date} 发布 · 约 {current.reading_minutes} 分钟
          </p>
        )}
      </div>
    </header>
  );
}

function MarkdownCopyButton(props: { issue: Current }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(buildMarkdown(props.issue));
      setCopied(true);
      setFailed(false);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setFailed(true);
    }
  };
  return (
    <div>
      <button
        type="button"
        onClick={copy}
        className="flex w-full items-center justify-center gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-5 py-3.5 text-sm font-medium text-[var(--text)]"
        aria-label="复制 Markdown 笔记（标题、核心原理、三档 takeaway 与已核实来源）"
      >
        <Icon path={ICONS.copy} className="h-4 w-4" />
        {copied ? "已复制，去 Obsidian / Notion 粘贴吧" : "复制 Markdown 笔记"}
      </button>
      {failed ? (
        <p className="mt-2 text-center text-xs text-[var(--red)]" role="alert">
          复制失败，浏览器未允许访问剪贴板。
        </p>
      ) : null}
    </div>
  );
}

// ---------- explore tab ----------

function ExploreTab(props: {
  state: State;
  level: LevelId;
  onLevelChange: (level: LevelId) => void;
  onGoLab: () => void;
  onGoQuiz: () => void;
}) {
  const { current } = props.state;
  const [openCards, setOpenCards] = useState<Set<number>>(new Set());
  const activeLevel = current.levels.find((l) => l.id === props.level) ?? current.levels[0];

  const toggleCard = (index: number) =>
    setOpenCards((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });

  return (
    <div className="zpd-rise space-y-8">
      <Card>
        <SectionTitle index="01" title="切入案例" sub={current.case_study.title} />
        <Paragraphs text={current.case_study.body} />
      </Card>

      <section className="rounded-3xl bg-gradient-to-br from-indigo-600 to-sky-500 p-5 text-white shadow-[0_12px_32px_rgba(79,70,229,0.35)]">
        <p className="text-xs font-medium tracking-wide text-white/75">核心原理</p>
        <p className="font-serif-cn mt-2 text-lg font-semibold leading-8">
          {current.core_principle.statement}
        </p>
        <p className="mt-3 text-sm leading-6 text-white/90">{current.core_principle.body}</p>
      </section>

      <div>
        <SectionTitle index="02" title="三档脚手架" sub="按你现在的理解深度切换" />
        <div
          className="grid grid-cols-3 gap-1 rounded-2xl bg-[var(--surface-2)] p-1"
          role="tablist"
          aria-label="脚手架难度"
        >
          {current.levels.map((level) => {
            const active = level.id === props.level;
            return (
              <button
                key={level.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => props.onLevelChange(level.id)}
                className={
                  active
                    ? "rounded-xl bg-[var(--surface)] px-2 py-2 text-sm font-semibold text-[var(--accent)] shadow-sm"
                    : "rounded-xl px-2 py-2 text-sm font-medium text-[var(--dim)]"
                }
              >
                {level.label}
                <span className="mt-0.5 block text-[11px] font-normal leading-4 opacity-75">
                  {level.id === "L1_intuition" ? "L1 · 先摸直觉" : level.id === "L2_principle" ? "L2 · 推导关系" : "L3 · 看架构"}
                </span>
              </button>
            );
          })}
        </div>

        {activeLevel ? (
          <Card key={activeLevel.id} className="zpd-rise mt-3">
            <p className="text-sm font-medium text-[var(--accent-2)]">{activeLevel.tagline}</p>
            <div className="mt-4 space-y-6">
              {activeLevel.sections.map((section) => (
                <div key={section.heading}>
                  <h3 className="font-serif-cn text-lg font-semibold text-[var(--text)]">
                    {section.heading}
                  </h3>
                  <Paragraphs text={section.body} className="mt-2" />
                </div>
              ))}
            </div>
            {activeLevel.key_equation ? (
              <pre className="mt-5 overflow-x-auto whitespace-pre-wrap rounded-2xl bg-[var(--surface-2)] px-4 py-3 font-mono text-[13px] leading-6 text-[var(--text)]">
                {activeLevel.key_equation}
              </pre>
            ) : null}
            <div className="mt-5 rounded-2xl bg-[var(--green-bg)] px-4 py-3">
              <p className="text-sm leading-6 text-[var(--text)]">
                <span className="font-semibold text-[var(--green)]">带走这一句：</span>
                {activeLevel.takeaway}
              </p>
            </div>
          </Card>
        ) : null}
      </div>

      <div>
        <SectionTitle index="03" title="交互实验" sub={current.lab.title} />
        <button
          type="button"
          onClick={props.onGoLab}
          className="block w-full rounded-3xl bg-gradient-to-br from-indigo-600 to-sky-500 p-5 text-left text-white shadow-[0_12px_32px_rgba(79,70,229,0.35)]"
          aria-label={`去交互实验页：${current.lab.title}`}
        >
          <span className="flex items-center gap-2 text-sm font-semibold">
            <Icon path={ICONS.flask} className="h-5 w-5" />
            {current.lab.title}
          </span>
          <span className="mt-2 block text-sm leading-6 text-white/90">{current.lab.intro}</span>
          <span className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-sm font-semibold text-indigo-700">
            去交互实验页动手调一调 →
          </span>
        </button>
      </div>

      <div>
        <SectionTitle index="04" title="苏格拉底反问" sub="先想一想，再展开" />
        <div className="space-y-3">
          {current.socratic_cards.map((card, i) => {
            const open = openCards.has(i);
            return (
              <Card key={i} className="!p-0 overflow-hidden">
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => toggleCard(i)}
                  className="flex w-full items-start justify-between gap-3 px-5 py-4 text-left"
                >
                  <span className="text-base font-medium leading-7 text-[var(--text)]">
                    <span className="tnum mr-2 font-bold text-[var(--accent-2)]">Q{i + 1}</span>
                    {card.question}
                  </span>
                  <span
                    className={`mt-1 shrink-0 text-[var(--dim)] transition-transform ${open ? "rotate-180" : ""}`}
                  >
                    <Icon path={ICONS.chevron} className="h-5 w-5" />
                  </span>
                </button>
                {open ? (
                  <div className="zpd-rise border-t border-[var(--border)] px-5 py-4">
                    <p className="text-xs leading-5 text-[var(--dim)]">提示：{card.hint}</p>
                    <p className="mt-2 text-base leading-7 text-[var(--text)]">{card.reveal}</p>
                  </div>
                ) : null}
              </Card>
            );
          })}
        </div>
      </div>

      <div>
        <SectionTitle index="05" title="跨学科联想" sub="同一条规律，换个系统" />
        <div className="space-y-3">
          {current.transfers.map((transfer) => (
            <Card key={transfer.title}>
              <span className="rounded-full bg-[var(--surface-2)] px-3 py-1 text-xs font-medium text-[var(--accent)]">
                {transfer.domain}
              </span>
              <h3 className="font-serif-cn mt-3 text-lg font-semibold text-[var(--text)]">
                {transfer.title}
              </h3>
              <p className="mt-2 text-base leading-7 text-[var(--text)]">{transfer.body}</p>
            </Card>
          ))}
        </div>
      </div>

      <div>
        <SectionTitle index="06" title="参考来源" sub="原始链接，可直接核实" />
        <div className="space-y-3">
          {current.sources.map((source) => (
            <Card key={source.url}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-base font-semibold leading-6 text-[var(--text)]">{source.title}</h3>
                  <p className="mt-1 text-sm text-[var(--dim)]">{source.author_or_org}</p>
                </div>
                {source.verified ? (
                  <span className="shrink-0 rounded-full bg-[var(--green-bg)] px-2.5 py-1 text-xs font-medium text-[var(--green)]">
                    已核实
                  </span>
                ) : null}
              </div>
              <p className="mt-3 text-sm leading-6 text-[var(--text)]">{source.supports}</p>
              {source.caveat ? (
                <p className="mt-2 rounded-xl bg-[var(--amber-bg)] px-3 py-2 text-xs leading-5 text-[var(--amber)]">
                  注意：{source.caveat}
                </p>
              ) : null}
              <a
                href={source.url}
                target="_blank"
                rel="noreferrer"
                className="mt-3 inline-flex min-h-[44px] items-center gap-1.5 text-sm font-medium text-[var(--accent)]"
                aria-label={`打开原始来源：${source.title}`}
              >
                打开原始来源
                <Icon path={ICONS.external} className="h-4 w-4" />
              </a>
            </Card>
          ))}
        </div>
      </div>

      <MarkdownCopyButton issue={current} />

      <button
        type="button"
        onClick={props.onGoQuiz}
        className="w-full rounded-2xl bg-[var(--accent)] px-5 py-4 text-base font-semibold text-[var(--on-accent)] shadow-[0_10px_28px_rgba(79,70,229,0.35)]"
      >
        读完了，去做三道原理检验 →
      </button>
    </div>
  );
}

// ---------- page heading (non-home pages start with a small title, no hero) ----------

function PageHeading(props: { title: string; sub?: string }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
      <h2 className="font-serif-cn text-[22px] font-semibold text-[var(--text)]">{props.title}</h2>
      {props.sub ? <span className="text-sm text-[var(--dim)]">{props.sub}</span> : null}
    </div>
  );
}

// ---------- lab tab ----------

function LabTab(props: {
  state: State;
  onSaveLab: (slug: string, params: Record<string, number>) => void;
}) {
  const { current } = props.state;
  // Card-free full-bleed layout: one compact title line, then the
  // experiment itself — vertical space belongs to the picture and its
  // core controls, not to headings, instructions, or nested cards.
  return (
    <div className="zpd-rise">
      <div className="flex min-w-0 items-baseline gap-2">
        <h2 className="font-serif-cn shrink-0 text-lg font-semibold leading-6 text-[var(--text)]">
          交互实验
        </h2>
        <span className="min-w-0 truncate text-sm leading-6 text-[var(--dim)]">
          {current.lab.title}
        </span>
      </div>
      <div className="mt-1.5">
        <Lab
          key={current.topic_slug}
          lab={current.lab}
          savedParams={props.state.preferences.lab_params[current.topic_slug]}
          onSave={(params) => props.onSaveLab(current.topic_slug, params)}
        />
      </div>
    </div>
  );
}

// ---------- quiz tab ----------

function QuizTab(props: {
  state: State;
  onAnswer: (questionIndex: number, choiceIndex: number) => void;
  onReset: () => void;
  answering: boolean;
  // The tap that is still waiting for its verdict: painted instantly as
  // a neutral selected state so the finger never waits on the network.
  pending: PendingAnswer | null;
}) {
  const { current, quiz } = props.state;
  const mastered = quiz.status === "mastered";
  const letters = ["A", "B", "C", "D"];

  return (
    <div className="zpd-rise space-y-5">
      <Card>
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="font-serif-cn text-xl font-semibold text-[var(--text)]">原理检验</h2>
            <p className="mt-1 text-sm leading-6 text-[var(--dim)]">
              三道非开放性问题，每题只有一个正确答案。全部答对，本期主题标记为「已内化」并写入学习足迹。答错可以改。
            </p>
          </div>
          <div className="shrink-0 text-center">
            <p className="tnum text-3xl font-bold text-[var(--accent)]">
              {quiz.correct_count}
              <span className="text-lg text-[var(--dim)]"> / 3</span>
            </p>
            <p className="text-xs text-[var(--dim)]">已答对</p>
          </div>
        </div>
        <div className="mt-4 flex gap-2" aria-hidden="true">
          {current.quiz.map((q, i) => (
            <div
              key={i}
              className={`h-2 flex-1 rounded-full transition-colors ${
                props.pending?.questionIndex === i
                  ? "animate-pulse bg-[var(--accent)]"
                  : q.correct === true
                    ? "bg-[var(--green)]"
                    : q.correct === false
                      ? "bg-[var(--red)]"
                      : "bg-[var(--surface-2)]"
              }`}
            />
          ))}
        </div>
      </Card>

      {mastered ? (
        <section className="rounded-3xl bg-[var(--green-bg)] p-5 text-center">
          <p className="font-serif-cn text-xl font-bold text-[var(--green)]">已内化</p>
          <p className="mt-2 text-sm leading-6 text-[var(--text)]">
            三道检验全部答对。「{current.title}」已写入学习足迹账本，后续选材不会再重复推荐这个主题。
          </p>
        </section>
      ) : null}

      {current.quiz.map((question, qi) => (
        <Card key={qi}>
          <span className="rounded-full bg-[var(--surface-2)] px-3 py-1 text-xs font-medium text-[var(--accent)]">
            {question.tag}
          </span>
          <h3 className="mt-3 text-base font-semibold leading-7 text-[var(--text)]">
            <span className="tnum mr-2 text-[var(--accent-2)]">{qi + 1}.</span>
            {question.question}
          </h3>
          <div
            className="mt-4 space-y-2.5"
            role="group"
            aria-label={`第 ${qi + 1} 题选项`}
            aria-busy={props.pending?.questionIndex === qi}
          >
            {question.options.map((option, oi) => {
              const isPendingChoice =
                props.pending?.questionIndex === qi &&
                props.pending.choiceIndex === oi;
              const questionPending = props.pending?.questionIndex === qi;
              const chosen = questionPending ? isPendingChoice : question.choice === oi;
              const isCorrectAnswer = question.correct_index === oi;
              const answered = !questionPending && question.choice !== null;
              let classes =
                "border-[var(--border)] bg-[var(--surface)] text-[var(--text)]";
              if (isPendingChoice) {
                // Neutral indigo highlight: selected, verdict not known yet.
                classes =
                  "border-[var(--accent)] bg-[var(--surface-2)] text-[var(--text)]";
              } else if (answered && chosen && question.correct) {
                classes = "border-[var(--green)] bg-[var(--green-bg)] text-[var(--text)]";
              } else if (answered && chosen && !question.correct) {
                classes = "border-[var(--red)] bg-[var(--red-bg)] text-[var(--text)]";
              } else if (answered && isCorrectAnswer) {
                classes = "border-[var(--green)] bg-[var(--surface)] text-[var(--text)]";
              }
              return (
                <button
                  key={oi}
                  type="button"
                  aria-pressed={chosen}
                  disabled={props.answering}
                  onClick={() => props.onAnswer(qi, oi)}
                  className={`flex w-full touch-manipulation items-start gap-3 rounded-2xl border-2 px-4 py-3.5 text-left text-base leading-6 transition-colors ${classes}`}
                >
                  <span
                    className={`tnum mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                      isPendingChoice
                        ? "bg-[var(--accent)] text-white"
                        : answered && isCorrectAnswer
                          ? "bg-[var(--green)] text-white"
                          : answered && chosen
                            ? "bg-[var(--red)] text-white"
                            : "bg-[var(--surface-2)] text-[var(--dim)]"
                    }`}
                  >
                    {letters[oi]}
                  </span>
                  <span className="min-w-0 flex-1">{option}</span>
                  {isPendingChoice ? (
                    <span
                      className="mt-0.5 flex shrink-0 items-center gap-1.5 text-xs font-medium text-[var(--accent)]"
                      role="status"
                    >
                      <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-[var(--accent)] border-t-transparent" />
                      判定中
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
          {props.pending?.questionIndex === qi ? (
            <p className="mt-3 text-sm text-[var(--dim)]" role="status">
              已选中 {letters[props.pending.choiceIndex]}，正在判定…
            </p>
          ) : question.choice !== null && question.explanation ? (
            <div
              className={`zpd-rise mt-4 rounded-2xl px-4 py-3 ${
                question.correct ? "bg-[var(--green-bg)]" : "bg-[var(--red-bg)]"
              }`}
              role="status"
            >
              <p
                className={`text-sm font-semibold ${
                  question.correct ? "text-[var(--green)]" : "text-[var(--red)]"
                }`}
              >
                {question.correct ? "答对了" : "还不对，再想想"}
              </p>
              <p className="mt-1 text-sm leading-6 text-[var(--text)]">{question.explanation}</p>
            </div>
          ) : null}
        </Card>
      ))}

      <button
        type="button"
        onClick={props.onReset}
        disabled={props.answering}
        className="w-full touch-manipulation rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-5 py-3.5 text-sm font-medium text-[var(--dim)] disabled:opacity-50"
      >
        清空答案，重新作答
      </button>
    </div>
  );
}

// ---------- ledger tab ----------

const CANDIDATE_ORDER: Record<Candidate["status"], number> = {
  next_priority: 0,
  candidate: 1,
  mastered_excluded: 2,
  published: 3,
};

type HistoryItem = State["history"][number];

type PruneConfirm =
  | { kind: "single"; issue: HistoryItem }
  | { kind: "bulk"; targets: HistoryItem[] };

function LedgerTab(props: {
  state: State;
  viewedIssueNo: number | null;
  onOpenIssue: (issueNo: number) => void;
  onCandidate: (slug: string, status: "candidate" | "mastered_excluded" | "next_priority") => void;
  onCheckGeneration: () => void;
  checking: boolean;
  notice: string;
  onChanged: () => void;
  onIssuePruned: (issueNo: number) => void;
}) {
  const { state } = props;
  const { current } = state;
  const latestIssueNo = current.issue_no;
  const [showJson, setShowJson] = useState(false);
  const [copied, setCopied] = useState(false);
  const [localNotice, setLocalNotice] = useState("");
  const [confirm, setConfirm] = useState<PruneConfirm | null>(null);
  const [confirmError, setConfirmError] = useState("");
  const [exportIssueNo, setExportIssueNo] = useState<number>(latestIssueNo);
  // Ledger folds past the latest 2 issues (history is newest-first);
  // purely transient UI state, resets to folded on remount.
  const [ledgerExpanded, setLedgerExpanded] = useState(false);
  const visibleHistory = ledgerExpanded ? state.history : state.history.slice(0, 2);
  const exportText = useMemo(() => JSON.stringify(state.export_json, null, 2), [state.export_json]);
  const masteredCount = state.history.filter((h) => h.status === "mastered").length;
  const candidates = [...state.candidates].sort(
    (a, b) => CANDIDATE_ORDER[a.status] - CANDIDATE_ORDER[b.status],
  );
  const keepRecent = state.archive_stats.max_retained_issues;
  const bulkTargets = state.history
    .slice(keepRecent)
    .filter((h) => !h.pinned && !h.archived);

  const flash = (text: string) => {
    setLocalNotice(text);
    setTimeout(() => setLocalNotice(""), 5000);
  };
  const showMutationError = (error: unknown) =>
    flash(error instanceof Error ? error.message : "操作失败，请重试。");

  const queryClient = useQueryClient();
  const pinMutation = useMutation({
    mutationFn: (issueNo: number) => api.togglePinIssue({ issue_no: issueNo }),
    // Optimistic: the 收藏 badge flips on tap; the server result only
    // confirms it (or rolls the cache back on failure). No full refetch.
    onMutate: async (issueNo: number) => {
      await queryClient.cancelQueries({ queryKey: ["zpd-state"] });
      const previous = queryClient.getQueryData<State>(["zpd-state"]);
      queryClient.setQueryData<State>(["zpd-state"], (old) =>
        old
          ? {
              ...old,
              history: old.history.map((h) =>
                h.issue_no === issueNo ? { ...h, pinned: !h.pinned } : h,
              ),
            }
          : old,
      );
      return { previous };
    },
    onSuccess: (result) => {
      queryClient.setQueryData<State>(["zpd-state"], (old) =>
        old
          ? {
              ...old,
              history: old.history.map((h) =>
                h.issue_no === result.issue_no ? { ...h, pinned: result.pinned } : h,
              ),
            }
          : old,
      );
      flash(
        result.pinned
          ? `第 ${result.issue_no} 期已收藏，清理时会自动跳过。`
          : `第 ${result.issue_no} 期已取消收藏。`,
      );
    },
    onError: (error, _issueNo, context) => {
      if (context?.previous) {
        queryClient.setQueryData(["zpd-state"], context.previous);
      }
      showMutationError(error);
    },
  });

  const pruneSingleMutation = useMutation({
    mutationFn: (issueNo: number) => api.pruneIssueContent({ issue_no: issueNo }),
    onSuccess: (result) => {
      setConfirm(null);
      setConfirmError("");
      flash(
        `第 ${result.issue_no} 期正文已清理，释放约 ${formatBytes(result.freed_bytes)}；主题记录仍保留在防重复账本中。`,
      );
      props.onIssuePruned(result.issue_no);
      props.onChanged();
    },
    onError: (error) =>
      setConfirmError(error instanceof Error ? error.message : "清理失败，请重试。"),
  });

  const pruneBulkMutation = useMutation({
    mutationFn: () => api.pruneOldIssues({ keep_recent_count: keepRecent }),
    onSuccess: (result) => {
      setConfirm(null);
      setConfirmError("");
      flash(
        result.pruned_count > 0
          ? `已清理 ${result.pruned_count} 期久远往期正文，释放约 ${formatBytes(result.freed_bytes)}；防重复记录完整保留。`
          : "没有可清理的久远往期（最近保留期内或已收藏）。",
      );
      for (const issueNo of result.pruned_issue_nos) props.onIssuePruned(issueNo);
      props.onChanged();
    },
    onError: (error) =>
      setConfirmError(error instanceof Error ? error.message : "清理失败，请重试。"),
  });

  const exportIssueMutation = useMutation({
    mutationFn: (issueNo: number) => api.exportIssue({ issue_no: issueNo }),
    onSuccess: (result) => {
      downloadText(
        result.filename,
        JSON.stringify(result.content, null, 2),
        "application/json",
      );
      flash(`第 ${result.issue_no} 期主题包 JSON 已下载。`);
    },
    onError: showMutationError,
  });

  // Export-before-prune shortcuts inside the confirm dialog.
  const exportBeforePrune = async (format: "markdown" | "json") => {
    if (!confirm) return;
    const targets = confirm.kind === "single" ? [confirm.issue] : confirm.targets;
    try {
      const packs = await Promise.all(
        targets.map((target) => api.exportIssue({ issue_no: target.issue_no })),
      );
      if (format === "json") {
        if (packs.length === 1 && packs[0]) {
          downloadText(packs[0].filename, JSON.stringify(packs[0].content, null, 2), "application/json");
        } else {
          downloadText(
            "zpd-issues-archive.json",
            JSON.stringify(packs.map((pack) => pack.content), null, 2),
            "application/json",
          );
        }
      } else {
        const markdown = packs
          .map((pack) => buildMarkdown({ ...pack.content, issue_no: pack.issue_no }))
          .join("\n---\n\n");
        downloadText(
          packs.length === 1 && packs[0]
            ? `zpd-issue-${packs[0].issue_no}-${packs[0].topic_slug}.md`
            : "zpd-issues-archive.md",
          markdown,
          "text/markdown",
        );
      }
      flash("已导出，确认无误后可以继续清理。");
    } catch (error) {
      setConfirmError(error instanceof Error ? error.message : "导出失败，请重试。");
    }
  };

  const copyJson = async () => {
    try {
      await navigator.clipboard.writeText(exportText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setShowJson(true);
    }
  };

  const downloadJson = () => {
    downloadText("zpd-space-export.json", exportText, "application/json");
  };

  return (
    <div className="zpd-rise space-y-8">
      <div>
        <PageHeading title="探索足迹" />
        <div className="mt-2 flex items-center justify-between gap-3">
          <p className="text-sm text-[var(--dim)]">
            每 {SPACE_CONFIG.cadence_days} 天一期，生成前检索账本防重复。
          </p>
          <button
            type="button"
            onClick={props.onCheckGeneration}
            disabled={props.checking}
            className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--surface-2)] px-4 text-sm font-medium text-[var(--accent)] disabled:opacity-50"
          >
            <Icon path={ICONS.refresh} className="h-4 w-4" />
            检查更新
          </button>
        </div>
        {state.generation.status === "running" ? (
          <p className="mt-3 rounded-xl bg-[var(--amber-bg)] px-3 py-2 text-sm text-[var(--amber)]" role="status">
            新一期正在生成中，完成后会通知你。
          </p>
        ) : state.generation.status === "failed" ? (
          <p className="mt-3 rounded-xl bg-[var(--red-bg)] px-3 py-2 text-sm text-[var(--red)]" role="status">
            上次生成未成功：{state.generation.detail}。到点后会自动重试，也可以点「检查更新」。
          </p>
        ) : props.notice ? (
          <p className="mt-3 rounded-xl bg-[var(--surface-2)] px-3 py-2 text-sm text-[var(--dim)]" role="status">
            {props.notice}
          </p>
        ) : null}
        {localNotice ? (
          <p className="mt-3 rounded-xl bg-[var(--surface-2)] px-3 py-2 text-sm text-[var(--text)]" role="status">
            {localNotice}
          </p>
        ) : null}
      </div>

      <div>
        <SectionTitle index="01" title="认知地图" sub={`已内化 ${masteredCount} 个主题`} />
        <Card>
          <div className="space-y-4">
            <div className="flex gap-3">
              <span className="mt-1.5 h-3 w-3 shrink-0 rounded-full bg-slate-400" aria-hidden="true" />
              <div>
                <p className="text-sm font-semibold text-[var(--text)]">舒适区</p>
                <p className="mt-0.5 text-sm leading-6 text-[var(--dim)]">{current.zones.comfort}</p>
              </div>
            </div>
            <div className="flex gap-3">
              <span
                className="mt-1.5 h-3 w-3 shrink-0 rounded-full bg-gradient-to-r from-indigo-500 to-sky-400"
                aria-hidden="true"
              />
              <div>
                <p className="text-sm font-semibold text-[var(--text)]">
                  最近发展区 · 最新一期
                </p>
                <p className="mt-0.5 text-sm leading-6 text-[var(--dim)]">{current.zones.zpd}</p>
              </div>
            </div>
            <div className="flex gap-3">
              <span className="mt-1.5 h-3 w-3 shrink-0 rounded-full bg-[var(--green)]" aria-hidden="true" />
              <div>
                <p className="text-sm font-semibold text-[var(--text)]">已内化</p>
                <p className="mt-0.5 text-sm leading-6 text-[var(--dim)]">{current.zones.internalized}</p>
              </div>
            </div>
          </div>
        </Card>
      </div>

      <div>
        <SectionTitle index="02" title="学习足迹账本" sub="防重复的依据 · 可回看往期" />
        <Card className="mb-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm leading-6 text-[var(--dim)]">
              已存正文{" "}
              <span className="tnum font-semibold text-[var(--text)]">
                {state.archive_stats.stored_issues}
              </span>{" "}
              / {state.archive_stats.total_issues} 期 · 估算占用{" "}
              <span className="tnum font-semibold text-[var(--text)]">
                {formatBytes(state.archive_stats.estimated_bytes)}
              </span>
              <br />
              批量清理保留最近 {keepRecent} 期与所有收藏期；清理只删正文，主题记录永久保留防重复。
            </p>
            <button
              type="button"
              disabled={bulkTargets.length === 0}
              onClick={() => {
                setConfirmError("");
                setConfirm({ kind: "bulk", targets: bulkTargets });
              }}
              className="shrink-0 rounded-xl bg-[var(--surface-2)] px-4 text-sm font-medium text-[var(--text)] disabled:opacity-40"
            >
              一键清理久远往期{bulkTargets.length > 0 ? `（${bulkTargets.length} 期）` : ""}
            </button>
          </div>
        </Card>
        <div className="space-y-3">
          {visibleHistory.map((issue) => {
            const isLatest = issue.issue_no === latestIssueNo;
            const isViewed = props.viewedIssueNo === issue.issue_no;
            return (
              <Card key={issue.topic_slug} className={issue.archived ? "opacity-60" : ""}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs text-[var(--dim)]">
                      第 {issue.issue_no} 期 · {issue.publish_date} · {issue.domain}
                      {isLatest ? " · 最新一期" : ""}
                    </p>
                    <h3 className="font-serif-cn mt-1.5 text-base font-semibold leading-6 text-[var(--text)]">
                      {issue.title}
                    </h3>
                    <p className="mt-1 break-all font-mono text-[11px] text-[var(--dim)]">
                      {issue.topic_slug}
                    </p>
                    {issue.archived ? (
                      <p className="mt-1.5 text-xs font-medium text-[var(--dim)]">
                        正文已清理 · 仍计入防重复
                      </p>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <span
                      className={
                        issue.status === "mastered"
                          ? "rounded-full bg-[var(--green-bg)] px-2.5 py-1 text-xs font-medium text-[var(--green)]"
                          : "rounded-full bg-[var(--surface-2)] px-2.5 py-1 text-xs font-medium text-[var(--accent)]"
                      }
                    >
                      {issue.status === "mastered" ? "已内化" : "探索中"}
                    </span>
                    {issue.pinned ? (
                      <span className="rounded-full bg-[var(--amber-bg)] px-2.5 py-1 text-xs font-medium text-[var(--amber)]">
                        已收藏 · 防清理
                      </span>
                    ) : null}
                  </div>
                </div>
                {!issue.archived ? (
                  <div className="mt-3 flex gap-2">
                    <button
                      type="button"
                      onClick={() => props.onOpenIssue(issue.issue_no)}
                      className={
                        isViewed || (isLatest && props.viewedIssueNo === null)
                          ? "min-h-11 flex-1 rounded-xl bg-[var(--accent)] px-3 py-2.5 text-sm font-medium text-[var(--on-accent)]"
                          : "min-h-11 flex-1 rounded-xl bg-[var(--surface-2)] px-3 py-2.5 text-sm font-medium text-[var(--text)]"
                      }
                      aria-label={`回看第 ${issue.issue_no} 期：${issue.title}`}
                    >
                      {isLatest ? "阅读最新一期" : "回看这一期"}
                    </button>
                    <button
                      type="button"
                      aria-pressed={issue.pinned}
                      disabled={pinMutation.isPending}
                      onClick={() => pinMutation.mutate(issue.issue_no)}
                      className="min-h-11 flex-1 rounded-xl bg-[var(--surface-2)] px-3 py-2.5 text-sm font-medium text-[var(--text)] disabled:opacity-50"
                      aria-label={`${issue.pinned ? "取消收藏" : "收藏（防清理）"}第 ${issue.issue_no} 期`}
                    >
                      {issue.pinned ? "取消收藏" : "收藏（防清理）"}
                    </button>
                    {!isLatest ? (
                      <button
                        type="button"
                        disabled={issue.pinned}
                        onClick={() => {
                          setConfirmError("");
                          setConfirm({ kind: "single", issue });
                        }}
                        className="min-h-11 flex-1 rounded-xl bg-[var(--surface-2)] px-3 py-2.5 text-sm font-medium text-[var(--red)] disabled:opacity-40"
                        aria-label={`清理第 ${issue.issue_no} 期正文`}
                      >
                        清理正文
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </Card>
            );
          })}
        </div>
        {state.history.length > 2 ? (
          <button
            type="button"
            aria-expanded={ledgerExpanded}
            aria-label={
              ledgerExpanded
                ? "收起学习足迹账本"
                : `展开全部学习足迹账本，共 ${state.history.length} 期`
            }
            onClick={() => setLedgerExpanded((expanded) => !expanded)}
            className="mt-3 flex min-h-11 w-full items-center justify-center gap-1.5 rounded-3xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-sm font-medium text-[var(--accent)] shadow-[0_1px_3px_rgba(17,24,39,0.05)]"
          >
            {ledgerExpanded ? "收起" : `展开全部（共 ${state.history.length} 期）`}
            <span
              className={`shrink-0 text-[var(--dim)] transition-transform ${ledgerExpanded ? "rotate-180" : ""}`}
            >
              <Icon path={ICONS.chevron} className="h-5 w-5" />
            </span>
          </button>
        ) : null}
      </div>

      <div>
        <SectionTitle index="03" title="候选前沿主题" sub="标记会影响下一期选材" />
        <AddCandidateForm onChanged={props.onChanged} onNotice={flash} />
        <div className="mt-3 space-y-3">
          {candidates.map((candidate) => (
            <Card key={candidate.slug}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="font-serif-cn text-base font-semibold leading-6 text-[var(--text)]">
                    {candidate.title}
                  </h3>
                  <p className="mt-0.5 text-xs text-[var(--dim)]">
                    {candidate.domain} · <span className="font-mono">{candidate.slug}</span>
                  </p>
                </div>
                {candidate.status === "next_priority" ? (
                  <span className="shrink-0 rounded-full bg-gradient-to-r from-indigo-500 to-sky-400 px-2.5 py-1 text-xs font-medium text-white">
                    下一期优先
                  </span>
                ) : candidate.status === "mastered_excluded" ? (
                  <span className="shrink-0 rounded-full bg-[var(--green-bg)] px-2.5 py-1 text-xs font-medium text-[var(--green)]">
                    已掌握 · 不再推荐
                  </span>
                ) : candidate.status === "published" ? (
                  <span className="shrink-0 rounded-full bg-[var(--surface-2)] px-2.5 py-1 text-xs font-medium text-[var(--dim)]">
                    已发布
                  </span>
                ) : null}
              </div>
              <p className="mt-2 text-sm leading-6 text-[var(--dim)]">{candidate.hook}</p>
              {candidate.status !== "published" ? (
                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    aria-pressed={candidate.status === "next_priority"}
                    onClick={() =>
                      props.onCandidate(
                        candidate.slug,
                        candidate.status === "next_priority" ? "candidate" : "next_priority",
                      )
                    }
                    className={
                      candidate.status === "next_priority"
                        ? "min-h-11 flex-1 rounded-xl bg-[var(--accent)] px-3 py-2.5 text-sm font-medium text-[var(--on-accent)]"
                        : "min-h-11 flex-1 rounded-xl bg-[var(--surface-2)] px-3 py-2.5 text-sm font-medium text-[var(--text)]"
                    }
                  >
                    {candidate.status === "next_priority" ? "取消优先" : "下一期优先"}
                  </button>
                  <button
                    type="button"
                    aria-pressed={candidate.status === "mastered_excluded"}
                    onClick={() =>
                      props.onCandidate(
                        candidate.slug,
                        candidate.status === "mastered_excluded" ? "candidate" : "mastered_excluded",
                      )
                    }
                    className={
                      candidate.status === "mastered_excluded"
                        ? "min-h-11 flex-1 rounded-xl bg-[var(--green)] px-3 py-2.5 text-sm font-medium text-white"
                        : "min-h-11 flex-1 rounded-xl bg-[var(--surface-2)] px-3 py-2.5 text-sm font-medium text-[var(--text)]"
                    }
                  >
                    {candidate.status === "mastered_excluded" ? "取消已掌握" : "已掌握（不再推荐）"}
                  </button>
                </div>
              ) : null}
            </Card>
          ))}
        </div>
      </div>

      <div>
        <SectionTitle index="04" title="JSON 导出" sub="账本与单期主题包" />
        <Card>
          <p className="text-sm leading-6 text-[var(--dim)]">
            账本 JSON 按固定 schema 实时生成（space_id / cadence_days / current_issue /
            quiz_verification / learning_history_dedup），供外部工具接入；单期主题包是标准
            IssueContent JSON，方便复用与社区贡献。
          </p>
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={() => setShowJson((v) => !v)}
              aria-expanded={showJson}
              className="min-h-11 flex-1 rounded-xl bg-[var(--surface-2)] px-3 py-2.5 text-sm font-medium text-[var(--text)]"
            >
              {showJson ? "收起 JSON" : "查看 JSON"}
            </button>
            <button
              type="button"
              onClick={copyJson}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--surface-2)] px-3 text-sm font-medium text-[var(--text)]"
            >
              <Icon path={ICONS.copy} className="h-4 w-4" />
              {copied ? "已复制" : "复制"}
            </button>
            <button
              type="button"
              onClick={downloadJson}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-3 text-sm font-medium text-[var(--on-accent)]"
            >
              <Icon path={ICONS.download} className="h-4 w-4" />
              下载账本
            </button>
          </div>
          <div className="mt-3 flex gap-2">
            <label className="sr-only" htmlFor="export-issue-select">
              选择要导出的期次
            </label>
            <select
              id="export-issue-select"
              value={exportIssueNo}
              onChange={(e) => setExportIssueNo(Number(e.target.value))}
              className="min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 text-sm text-[var(--text)]"
            >
              {state.history
                .filter((h) => !h.archived)
                .map((h) => (
                  <option key={h.issue_no} value={h.issue_no}>
                    第 {h.issue_no} 期 · {h.title}
                  </option>
                ))}
            </select>
            <button
              type="button"
              disabled={exportIssueMutation.isPending}
              onClick={() => exportIssueMutation.mutate(exportIssueNo)}
              className="flex shrink-0 items-center gap-1.5 rounded-xl bg-[var(--surface-2)] px-4 text-sm font-medium text-[var(--text)] disabled:opacity-50"
            >
              <Icon path={ICONS.download} className="h-4 w-4" />
              导出单期主题包
            </button>
          </div>
          {showJson ? (
            <pre className="zpd-rise mt-4 max-h-[420px] overflow-auto rounded-2xl bg-[var(--surface-2)] p-4 font-mono text-[11px] leading-5 text-[var(--text)]">
              {exportText}
            </pre>
          ) : null}
        </Card>
      </div>

      {confirm
        ? createPortal(
            <div
              className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-4 pb-safe sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-label="确认清理正文"
        >
          <div className="zpd-rise w-full max-w-[520px] rounded-3xl bg-[var(--surface)] p-5 shadow-2xl">
            <h3 className="font-serif-cn text-lg font-semibold text-[var(--text)]">
              {confirm.kind === "single"
                ? `清理第 ${confirm.issue.issue_no} 期正文？`
                : `一键清理 ${confirm.targets.length} 期久远往期？`}
            </h3>
            <p className="mt-2 text-sm leading-6 text-[var(--dim)]">
              {confirm.kind === "single"
                ? `《${confirm.issue.title}》`
                : `将清理第 ${confirm.targets.map((t) => t.issue_no).join("、")} 期（保留最近 ${keepRecent} 期与所有收藏期）。`}
              清理后无法再回看正文、实验与检验题，但仍会保留防重复记录（主题、期号与内化状态永久计入账本）。
            </p>
            {confirmError ? (
              <p className="mt-3 rounded-xl bg-[var(--red-bg)] px-3 py-2 text-sm text-[var(--red)]" role="alert">
                {confirmError}
              </p>
            ) : null}
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => void exportBeforePrune("markdown")}
                className="min-h-11 flex-1 rounded-xl bg-[var(--surface-2)] px-3 py-2.5 text-sm font-medium text-[var(--text)]"
              >
                先导出 Markdown
              </button>
              <button
                type="button"
                onClick={() => void exportBeforePrune("json")}
                className="min-h-11 flex-1 rounded-xl bg-[var(--surface-2)] px-3 py-2.5 text-sm font-medium text-[var(--text)]"
              >
                先导出 JSON
              </button>
            </div>
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setConfirm(null);
                  setConfirmError("");
                }}
                className="min-h-11 flex-1 rounded-xl bg-[var(--surface-2)] px-3 py-2.5 text-sm font-medium text-[var(--text)]"
              >
                取消
              </button>
              <button
                type="button"
                disabled={pruneSingleMutation.isPending || pruneBulkMutation.isPending}
                onClick={() => {
                  if (confirm.kind === "single") {
                    pruneSingleMutation.mutate(confirm.issue.issue_no);
                  } else {
                    pruneBulkMutation.mutate();
                  }
                }}
                className="flex-1 rounded-xl bg-[var(--red)] px-3 text-sm font-semibold text-white disabled:opacity-50"
              >
                确认清理正文
              </button>
            </div>
            </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

function AddCandidateForm(props: { onChanged: () => void; onNotice: (text: string) => void }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [domain, setDomain] = useState("");
  const [hook, setHook] = useState("");
  const [error, setError] = useState("");

  const addMutation = useMutation({
    mutationFn: () =>
      api.addCandidates({
        items: [{ title: title.trim(), domain: domain.trim(), hook: hook.trim() }],
      }),
    onSuccess: (result) => {
      if (result.added.length > 0) {
        props.onNotice(`已加入候选池：${result.added.join("、")}。可以把它标记为「下一期优先」。`);
        setTitle("");
        setDomain("");
        setHook("");
        setError("");
        setOpen(false);
        props.onChanged();
      } else {
        const skipped = result.skipped[0];
        setError(
          skipped
            ? `没有加入：${skipped.slug}（${skipped.reason}）。换个主题试试。`
            : "没有加入，请检查填写内容。",
        );
      }
    },
    onError: (mutationError) =>
      setError(mutationError instanceof Error ? mutationError.message : "添加失败，请重试。"),
  });

  const submit = () => {
    if (!title.trim()) {
      setError("请填写主题标题。");
      return;
    }
    if (!domain.trim()) {
      setError("请填写所属领域。");
      return;
    }
    if (!hook.trim()) {
      setError("请填写一句话钩子：为什么想探索它？");
      return;
    }
    setError("");
    addMutation.mutate();
  };

  const inputClass =
    "w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-3 text-base text-[var(--text)] placeholder:text-[var(--dim)]";

  return (
    <Card className="!p-0 overflow-hidden">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-5 py-4 text-left"
      >
        <span className="text-base font-medium text-[var(--accent)]">+ 添加感兴趣主题</span>
        <span className={`text-[var(--dim)] transition-transform ${open ? "rotate-180" : ""}`}>
          <Icon path={ICONS.chevron} className="h-5 w-5" />
        </span>
      </button>
      {open ? (
        <div className="zpd-rise space-y-3 border-t border-[var(--border)] px-5 py-4">
          <div>
            <label htmlFor="candidate-title" className="mb-1.5 block text-sm font-medium text-[var(--text)]">
              主题标题
            </label>
            <input
              id="candidate-title"
              className={inputClass}
              value={title}
              {...FIELDS.addCandidates.items.title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：反馈回路与习惯养成"
            />
          </div>
          <div>
            <label htmlFor="candidate-domain" className="mb-1.5 block text-sm font-medium text-[var(--text)]">
              领域
            </label>
            <input
              id="candidate-domain"
              className={inputClass}
              value={domain}
              {...FIELDS.addCandidates.items.domain}
              onChange={(e) => setDomain(e.target.value)}
              placeholder="例如：行为科学 × 系统动力学"
            />
          </div>
          <div>
            <label htmlFor="candidate-hook" className="mb-1.5 block text-sm font-medium text-[var(--text)]">
              一句话钩子
            </label>
            <input
              id="candidate-hook"
              className={inputClass}
              value={hook}
              {...FIELDS.addCandidates.items.hook}
              onChange={(e) => setHook(e.target.value)}
              placeholder="为什么想探索它？它和你的生活有什么关系？"
            />
          </div>
          <p className="text-xs leading-5 text-[var(--dim)]">
            提交后自动生成 slug 并写入候选池；已发布、已掌握或已存在的主题会被自动跳过。
          </p>
          {error ? (
            <p className="rounded-xl bg-[var(--red-bg)] px-3 py-2 text-sm text-[var(--red)]" role="alert">
              {error}
            </p>
          ) : null}
          <button
            type="button"
            disabled={addMutation.isPending}
            onClick={submit}
            className="w-full rounded-xl bg-[var(--accent)] px-4 py-3 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-50"
          >
            {addMutation.isPending ? "正在加入…" : "加入候选池"}
          </button>
        </div>
      ) : null}
    </Card>
  );
}

// ---------- app shell ----------

// The SDK shell scrolls inside [data-generated-space-root]
// (position:fixed; overflow:auto) — the window itself never scrolls,
// so every scroll read/write must go through this element.
function getScrollRoot(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-generated-space-root]");
}

function scrollRootTop(): number {
  return getScrollRoot()?.scrollTop ?? 0;
}

export function App() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>("explore");
  // Live tab for the mount-only scroll listener (nav rules differ per tab).
  const tabRef = useRef<Tab>(tab);
  tabRef.current = tab;
  // Optimistic scaffolding level, keyed by issue slug so it can never
  // leak into another issue; the persisted per-issue map is the truth.
  const [levelOverride, setLevelOverride] = useState<{
    slug: string;
    level: LevelId;
  } | null>(null);
  const [notice, setNotice] = useState("");
  const [progress, setProgress] = useState(0);
  const [navVisible, setNavVisible] = useState(true);
  const [showBackToTop, setShowBackToTop] = useState(false);
  // Mounted only after first scrolling past ~one screen, so no invisible
  // control sits on the page while at the top.
  const [backToTopMounted, setBackToTopMounted] = useState(false);
  const generationTriggeredFor = useRef<string | null>(null);
  // Scroll-direction tracking for the auto-hiding bottom nav.
  const lastScrollY = useRef(0);
  const scrollAccum = useRef(0);
  // Frames of scroll events to ignore after a programmatic tab-restore
  // scroll, so restoring a page's position never reads as a direction.
  const suppressScrollFrames = useRef(0);
  const sliderActive = useRef(false);
  const scrollRaf = useRef<number | null>(null);

  const stateQuery = useQuery({
    queryKey: ["zpd-state"],
    queryFn: () => api.getState({}),
    refetchInterval: (query) =>
      query.state.data?.generation.status === "running" ? 20000 : false,
  });
  const state = stateQuery.data;
  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["zpd-state"] });
    void queryClient.invalidateQueries({ queryKey: ["zpd-issue"] });
  };

  // Past-issue review: null = viewing the latest issue. Explore/lab/quiz
  // tabs render the viewed issue; the ledger always shows the full history.
  const [viewedIssueNo, setViewedIssueNo] = useState<number | null>(null);
  const issueQuery = useQuery({
    queryKey: ["zpd-issue", viewedIssueNo],
    queryFn: () => api.getIssue({ issue_no: viewedIssueNo ?? 0 }),
    enabled: viewedIssueNo !== null,
  });
  const viewedIssue =
    viewedIssueNo !== null && issueQuery.data ? issueQuery.data.issue : state?.current;
  const viewedQuiz =
    viewedIssueNo !== null && issueQuery.data ? issueQuery.data.quiz : state?.quiz;
  const viewState: State | undefined =
    state && viewedIssue && viewedQuiz
      ? { ...state, current: viewedIssue, quiz: viewedQuiz }
      : state;

  // Reading progress + back-to-top visibility, derived from scroll position.
  // On the lab tab the bottom nav is position-only (see below), so its
  // visibility is also derived here — every scroll frame and every
  // tab/height change re-evaluates it, no direction involved.
  const updateScrollChrome = () => {
    const root = getScrollRoot();
    if (!root) return;
    const max = root.scrollHeight - root.clientHeight;
    setProgress(max > 0 ? Math.min(1, root.scrollTop / max) : 0);
    const pastOneScreen = root.scrollTop > root.clientHeight * 0.9;
    setShowBackToTop(pastOneScreen);
    if (pastOneScreen) setBackToTopMounted(true);
    if (tabRef.current === "lab") {
      // Lab nav rule: visible only at the very top (≤16px), at the very
      // bottom (≤24px from the end), or when the page cannot scroll at
      // all. Anywhere in between it stays hidden in both directions, so
      // it can never pop up over the controls mid-adjustment.
      const distToBottom = max - root.scrollTop;
      setNavVisible(max <= 1 || root.scrollTop <= 16 || distToBottom <= 24);
    }
  };

  // Bottom nav on explore/quiz/ledger follows scroll direction: scrolling
  // down hides it and it stays hidden when scrolling stops (previewing);
  // only scrolling up — or being near the top — shows it again. The lab
  // tab ignores direction entirely (position-only rule above).
  // Direction needs >8px of accumulated travel (no jitter), updates are
  // rAF-throttled, and dragging a lab slider never triggers a hide.
  useEffect(() => {
    const onFrame = () => {
      scrollRaf.current = null;
      const y = scrollRootTop();
      updateScrollChrome();
      const dy = y - lastScrollY.current;
      lastScrollY.current = y;
      // Lab tab: updateScrollChrome already applied the position-only
      // nav rule; direction must never show/hide it there.
      if (tabRef.current === "lab") {
        scrollAccum.current = 0;
        return;
      }
      // Programmatic scrolls (tab restore) and slider drags don't count
      // as reading-direction changes.
      if (suppressScrollFrames.current > 0) {
        suppressScrollFrames.current -= 1;
        scrollAccum.current = 0;
        return;
      }
      if (sliderActive.current) {
        scrollAccum.current = 0;
        return;
      }
      if (y <= 80) {
        scrollAccum.current = 0;
        setNavVisible(true);
        return;
      }
      if (dy > 0) {
        scrollAccum.current = scrollAccum.current > 0 ? scrollAccum.current + dy : dy;
        if (scrollAccum.current > 8) setNavVisible(false);
      } else if (dy < 0) {
        scrollAccum.current = scrollAccum.current < 0 ? scrollAccum.current + dy : dy;
        if (scrollAccum.current < -8) setNavVisible(true);
      }
    };
    const onScroll = () => {
      if (scrollRaf.current === null) {
        scrollRaf.current = requestAnimationFrame(onFrame);
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest('input[type="range"]')) {
        sliderActive.current = true;
      }
    };
    const onPointerEnd = () => {
      if (!sliderActive.current) return;
      sliderActive.current = false;
      scrollAccum.current = 0;
      lastScrollY.current = scrollRootTop();
    };
    lastScrollY.current = scrollRootTop();
    updateScrollChrome();
    const scrollTarget: EventTarget = getScrollRoot() ?? window;
    scrollTarget.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("pointerdown", onPointerDown, { passive: true });
    window.addEventListener("pointerup", onPointerEnd, { passive: true });
    window.addEventListener("pointercancel", onPointerEnd, { passive: true });
    return () => {
      scrollTarget.removeEventListener("scroll", onScroll);
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", onPointerEnd);
      window.removeEventListener("pointercancel", onPointerEnd);
      if (scrollRaf.current !== null) cancelAnimationFrame(scrollRaf.current);
    };
    // Mount-only listener; updateScrollChrome reads the live scroll root.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Page height changes on tab/issue switches even without a scroll event.
  useEffect(() => {
    const raf = requestAnimationFrame(updateScrollChrome);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, state?.current.issue_no, viewedIssueNo]);

  const showError = (error: unknown) => {
    setNotice(error instanceof Error ? error.message : "操作失败，请重试。");
    setTimeout(() => setNotice(""), 4000);
  };

  // Instant quiz feedback: the tap sets pendingAnswer synchronously
  // (neutral highlight + 判定中）, the verdict response is patched into
  // the caches in place, and nothing refetches getState. The ref lock
  // makes same-tick double taps submit exactly once.
  const [pendingAnswer, setPendingAnswer] = useState<PendingAnswer | null>(null);
  const pendingAnswerRef = useRef<PendingAnswer | null>(null);
  const clearPendingAnswer = (vars: PendingAnswer) => {
    if (
      pendingAnswerRef.current?.issueId === vars.issueId &&
      pendingAnswerRef.current.questionIndex === vars.questionIndex &&
      pendingAnswerRef.current.choiceIndex === vars.choiceIndex
    ) {
      pendingAnswerRef.current = null;
      setPendingAnswer(null);
    }
  };
  type AnswerVars = PendingAnswer & {
    issueNo: number;
    topicSlug: string;
    viewedIssueNo: number | null;
  };
  const answerMutation = useMutation({
    mutationFn: (args: AnswerVars) =>
      api.submitQuizAnswer({
        issue_id: args.issueId,
        question_index: args.questionIndex,
        choice_index: args.choiceIndex,
      }),
    onSuccess: (result, vars) => {
      queryClient.setQueryData<State>(["zpd-state"], (old) =>
        old ? patchStateAfterAnswer(old, vars, result) : old,
      );
      if (vars.viewedIssueNo !== null) {
        queryClient.setQueryData<IssueView>(
          ["zpd-issue", vars.viewedIssueNo],
          (old) => (old ? patchIssueViewAfterAnswer(old, vars, result) : old),
        );
      }
      clearPendingAnswer(vars);
    },
    onError: (error, vars) => {
      // Rollback is just dropping the pending paint: the cached answers
      // were never touched, so the previous state reappears as-is.
      clearPendingAnswer(vars);
      showError(
        new Error(
          `提交失败，已恢复原状，请再点一次。${error instanceof Error ? `（${error.message}）` : ""}`,
        ),
      );
    },
  });
  const handleAnswer = (questionIndex: number, choiceIndex: number) => {
    if (pendingAnswerRef.current || !viewedIssue) return;
    const vars: AnswerVars = {
      issueId: viewedIssue.issue_id,
      issueNo: viewedIssue.issue_no,
      topicSlug: viewedIssue.topic_slug,
      questionIndex,
      choiceIndex,
      viewedIssueNo,
    };
    pendingAnswerRef.current = vars;
    setPendingAnswer(vars);
    answerMutation.mutate(vars);
  };
  const resetMutation = useMutation({
    mutationFn: (args: {
      issueId: number;
      issueNo: number;
      topicSlug: string;
      viewedIssueNo: number | null;
    }) => api.resetQuiz({ issue_id: args.issueId }),
    // Optimistic clear with snapshot rollback; no full refetch.
    onMutate: async (vars) => {
      await queryClient.cancelQueries({ queryKey: ["zpd-state"] });
      const previousState = queryClient.getQueryData<State>(["zpd-state"]);
      const previousIssue =
        vars.viewedIssueNo !== null
          ? queryClient.getQueryData<IssueView>(["zpd-issue", vars.viewedIssueNo])
          : undefined;
      queryClient.setQueryData<State>(["zpd-state"], (old) =>
        old ? patchStateAfterReset(old, vars) : old,
      );
      if (vars.viewedIssueNo !== null) {
        queryClient.setQueryData<IssueView>(
          ["zpd-issue", vars.viewedIssueNo],
          (old) =>
            old
              ? {
                  ...old,
                  issue: clearCurrentQuiz(old.issue),
                  quiz: { correct_count: 0, status: "pending" as const },
                }
              : old,
        );
      }
      return { previousState, previousIssue };
    },
    onError: (error, vars, context) => {
      if (context?.previousState) {
        queryClient.setQueryData(["zpd-state"], context.previousState);
      }
      if (vars.viewedIssueNo !== null && context?.previousIssue) {
        queryClient.setQueryData(
          ["zpd-issue", vars.viewedIssueNo],
          context.previousIssue,
        );
      }
      showError(error);
    },
  });
  const candidateMutation = useMutation({
    mutationFn: (args: {
      slug: string;
      status: "candidate" | "mastered_excluded" | "next_priority";
    }) => api.setCandidateStatus(args),
    // Optimistic mark (next_priority stays exclusive, mirroring the
    // server) with snapshot rollback; no full refetch.
    onMutate: async (args) => {
      await queryClient.cancelQueries({ queryKey: ["zpd-state"] });
      const previous = queryClient.getQueryData<State>(["zpd-state"]);
      queryClient.setQueryData<State>(["zpd-state"], (old) =>
        old
          ? {
              ...old,
              candidates: old.candidates.map((c) => {
                if (c.slug === args.slug) return { ...c, status: args.status };
                if (args.status === "next_priority" && c.status === "next_priority") {
                  return { ...c, status: "candidate" as const };
                }
                return c;
              }),
              export_json:
                args.status === "next_priority" ||
                old.export_json.learning_history_dedup.next_priority_slug === args.slug ||
                args.status === "mastered_excluded" ||
                old.export_json.learning_history_dedup.mastered_excluded_slugs.includes(
                  args.slug,
                )
                  ? {
                      ...old.export_json,
                      learning_history_dedup: {
                        ...old.export_json.learning_history_dedup,
                        next_priority_slug:
                          args.status === "next_priority"
                            ? args.slug
                            : old.export_json.learning_history_dedup
                                  .next_priority_slug === args.slug
                              ? null
                              : old.export_json.learning_history_dedup
                                  .next_priority_slug,
                        mastered_excluded_slugs:
                          args.status === "mastered_excluded"
                            ? old.export_json.learning_history_dedup.mastered_excluded_slugs.includes(
                                args.slug,
                              )
                              ? old.export_json.learning_history_dedup
                                  .mastered_excluded_slugs
                              : [
                                  ...old.export_json.learning_history_dedup
                                    .mastered_excluded_slugs,
                                  args.slug,
                                ]
                            : old.export_json.learning_history_dedup.mastered_excluded_slugs.filter(
                                (slug) => slug !== args.slug,
                              ),
                      },
                    }
                  : old.export_json,
            }
          : old,
      );
      return { previous };
    },
    onError: (error, _args, context) => {
      if (context?.previous) {
        queryClient.setQueryData(["zpd-state"], context.previous);
      }
      showError(error);
    },
  });
  const prefsMutation = useMutation({
    mutationFn: (args: {
      scaffolding_level: LevelId | null;
      scaffolding_slug: string | null;
      lab_slug: string | null;
      lab_params: Record<string, number> | null;
    }) => api.savePreferences(args),
    onError: () => {},
  });
  const [generationNotice, setGenerationNotice] = useState("");
  const generateMutation = useMutation({
    mutationFn: () => api.generateNextIssue({ force: false }),
    onSuccess: (result) => {
      setGenerationNotice(result.detail);
      invalidate();
    },
    onError: showError,
  });

  // If the cadence time has passed and no new issue arrived (e.g. the
  // schedule was missed), kick generation once per due date on open.
  const nextPublishDate = state?.current.next_publish_date;
  const generationStatus = state?.generation.status;
  useEffect(() => {
    if (!nextPublishDate || generationStatus === "running") return;
    const due = publishInstantMs(nextPublishDate);
    if (Date.now() >= due && generationTriggeredFor.current !== nextPublishDate) {
      generationTriggeredFor.current = nextPublishDate;
      generateMutation.mutate();
    }
    // generateMutation identity changes each render; the ref guard dedupes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nextPublishDate, generationStatus]);

  // True paged navigation: each page remembers its own scroll position,
  // so switching pages never carries the previous page's place over and
  // nothing scrolls back to the top on its own — returning to the top is
  // the manual button's job. Tapping the current tab does nothing.
  const scrollPositions = useRef<Partial<Record<Tab, number>>>({});
  const switchTab = (next: Tab) => {
    if (next === tab) return;
    scrollPositions.current[tab] = scrollRootTop();
    suppressScrollFrames.current = 3;
    scrollAccum.current = 0;
    setTab(next);
  };
  useEffect(() => {
    suppressScrollFrames.current = 3;
    scrollAccum.current = 0;
    getScrollRoot()?.scrollTo(0, scrollPositions.current[tab] ?? 0);
    lastScrollY.current = scrollRootTop();
    if (tab === "lab") {
      // Position-only rule at the restored position: top/bottom shows,
      // a restored middle position starts hidden.
      updateScrollChrome();
    } else if (scrollRootTop() <= 80) {
      // Nav visibility carries across pages; landing near the top shows it.
      setNavVisible(true);
    }
    // updateScrollChrome reads the live scroll root + tabRef.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const backToTop = () => {
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    getScrollRoot()?.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" });
  };

  // Switching issues (or a new issue arriving) resets every transient
  // reading state: Socratic cards collapse (ExploreTab remounts per slug),
  // every page's remembered scroll returns to the top, and the reader
  // lands on 本期探索. The scaffolding level itself is per-issue persisted
  // state, so an unread issue naturally starts at L1.
  const resetReadingTransient = () => {
    scrollPositions.current = { explore: 0, lab: 0, quiz: 0, ledger: 0 };
    suppressScrollFrames.current = 3;
    scrollAccum.current = 0;
    setNavVisible(true);
    if (tab === "explore") {
      getScrollRoot()?.scrollTo(0, 0);
      lastScrollY.current = 0;
    } else {
      setTab("explore");
    }
  };

  const openIssue = (issueNo: number) => {
    setViewedIssueNo(state && issueNo === state.current.issue_no ? null : issueNo);
    resetReadingTransient();
  };
  const returnToLatest = () => {
    setViewedIssueNo(null);
    resetReadingTransient();
  };

  // A newly published issue (latest issue number changed while the space
  // is open, e.g. generation finished) is a fresh read: drop any past-
  // issue view and reset transient state onto 本期探索.
  const latestIssueNo = state?.current.issue_no;
  const prevLatestIssueNo = useRef<number | null>(null);
  useEffect(() => {
    if (latestIssueNo === undefined) return;
    if (
      prevLatestIssueNo.current !== null &&
      prevLatestIssueNo.current !== latestIssueNo
    ) {
      setViewedIssueNo(null);
      resetReadingTransient();
    }
    prevLatestIssueNo.current = latestIssueNo;
    // resetReadingTransient reads current tab; issue-number change is the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latestIssueNo]);

  const tabs: { id: Tab; label: string; icon: string }[] = [
    { id: "explore", label: "本期探索", icon: ICONS.compass },
    { id: "lab", label: "交互实验", icon: ICONS.flask },
    { id: "quiz", label: "原理检验", icon: ICONS.check },
    { id: "ledger", label: "探索足迹", icon: ICONS.route },
  ];

  return (
    <div className="min-h-screen bg-[var(--bg)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      {tab === "explore" ? (
        <div
          className="fixed inset-x-0 top-0 z-50 h-[3px] bg-gradient-to-r from-indigo-500 to-sky-400 transition-[width] duration-150"
          style={{ width: `${progress * 100}%` }}
          role="progressbar"
          aria-label="阅读进度"
          aria-valuenow={Math.round(progress * 100)}
          aria-valuemin={0}
          aria-valuemax={100}
        />
      ) : null}

      <main
        className={
          tab === "lab"
            ? // Lab page is full-bleed: narrow px-3 margins, tight top,
              // pb-24 bottom reserve so the nav (shown at top/bottom or
              // when the page cannot scroll) never covers a control.
              "mx-auto w-full max-w-[620px] px-3 pb-24 pt-2"
            : "mx-auto w-full max-w-[620px] px-4 pb-36 pt-4"
        }
      >
        {stateQuery.isPending ? (
          <div className="py-24 text-center">
            <p className="font-serif-cn text-lg text-[var(--dim)]">正在打开认知边界…</p>
          </div>
        ) : stateQuery.isError || !state ? (
          <div className="py-24 text-center">
            <p className="text-base text-[var(--text)]">内容加载失败。</p>
            <button
              type="button"
              onClick={() => stateQuery.refetch()}
              className="mt-4 rounded-full bg-[var(--accent)] px-6 text-sm font-medium text-[var(--on-accent)]"
            >
              重新加载
            </button>
          </div>
        ) : !viewState ? (
          <div className="py-24 text-center">
            <p className="font-serif-cn text-lg text-[var(--dim)]">正在打开认知边界…</p>
          </div>
        ) : (
          <>
            {viewedIssueNo !== null && tab !== "ledger" ? (
              <div
                className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[var(--amber-bg)] ${
                  tab === "lab" ? "mb-2 px-3 py-1.5" : "mb-4 px-4 py-2.5"
                }`}
                role="status"
              >
                <p className="text-sm font-medium text-[var(--amber)]">
                  正在回看第 {viewedIssueNo} 期（往期）· 最新一期是第 {state.current.issue_no} 期
                  {issueQuery.isPending ? " · 加载中…" : ""}
                  {issueQuery.isError ? " · 加载失败" : ""}
                </p>
                <button
                  type="button"
                  onClick={returnToLatest}
                  className="shrink-0 rounded-full bg-[var(--surface)] px-4 text-sm font-semibold text-[var(--accent)]"
                >
                  返回最新一期
                </button>
              </div>
            ) : null}
            {tab === "explore" ? (
              <Hero current={viewState.current} isLatest={viewedIssueNo === null} />
            ) : null}
            <div className={tab === "explore" ? "mt-6" : ""}>
              {tab === "explore" ? (
                <ExploreTab
                  // Remount per issue so Socratic cards start collapsed.
                  key={viewState.current.topic_slug}
                  state={viewState}
                  level={
                    levelOverride?.slug === viewState.current.topic_slug
                      ? levelOverride.level
                      : (state.preferences.scaffolding_levels[
                          viewState.current.topic_slug
                        ] ?? "L1_intuition")
                  }
                  onLevelChange={(level) => {
                    setLevelOverride({
                      slug: viewState.current.topic_slug,
                      level,
                    });
                    prefsMutation.mutate({
                      scaffolding_level: level,
                      scaffolding_slug: viewState.current.topic_slug,
                      lab_slug: null,
                      lab_params: null,
                    });
                  }}
                  onGoLab={() => switchTab("lab")}
                  onGoQuiz={() => switchTab("quiz")}
                />
              ) : tab === "lab" ? (
                <LabTab
                  state={viewState}
                  onSaveLab={(slug, params) =>
                    prefsMutation.mutate({
                      scaffolding_level: null,
                      scaffolding_slug: null,
                      lab_slug: slug,
                      lab_params: params,
                    })
                  }
                />
              ) : tab === "quiz" ? (
                <QuizTab
                  state={viewState}
                  answering={pendingAnswer !== null || resetMutation.isPending}
                  pending={
                    pendingAnswer?.issueId === viewState.current.issue_id
                      ? pendingAnswer
                      : null
                  }
                  onAnswer={handleAnswer}
                  onReset={() => {
                    if (pendingAnswerRef.current) return;
                    resetMutation.mutate({
                      issueId: viewState.current.issue_id,
                      issueNo: viewState.current.issue_no,
                      topicSlug: viewState.current.topic_slug,
                      viewedIssueNo,
                    });
                  }}
                />
              ) : (
                <LedgerTab
                  state={state}
                  viewedIssueNo={viewedIssueNo}
                  onOpenIssue={openIssue}
                  onCandidate={(slug, status) => candidateMutation.mutate({ slug, status })}
                  onCheckGeneration={() => generateMutation.mutate()}
                  checking={generateMutation.isPending}
                  notice={generationNotice}
                  onChanged={invalidate}
                  onIssuePruned={(issueNo) => {
                    if (viewedIssueNo === issueNo) setViewedIssueNo(null);
                  }}
                />
              )}
            </div>
          </>
        )}
      </main>

      {notice ? (
        <div
          className="fixed inset-x-0 bottom-36 z-50 mx-auto w-fit max-w-[90vw] rounded-full bg-[var(--text)] px-5 py-3 text-sm text-[var(--bg)] shadow-lg"
          role="alert"
        >
          {notice}
        </div>
      ) : null}

      {/* Manual back-to-top: translucent indigo-to-sky glass bubble with a
          white arrow (same palette as the hero and active nav pill), fades
          in after ~one screen of scrolling, sits above the bottom nav
          while it is visible and glides lower as the nav auto-hides. */}
      {backToTopMounted ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 pb-safe">
          <div className="mx-auto flex w-full max-w-[620px] justify-end px-4">
            <button
              type="button"
              aria-label="回到顶部"
              tabIndex={showBackToTop ? 0 : -1}
              onClick={backToTop}
              data-hidden={showBackToTop ? undefined : "true"}
              className={`zpd-fade-in zpd-backtop-motion zpd-backtop-glass flex h-12 w-12 items-center justify-center rounded-full text-white active:scale-95 ${
                navVisible ? "mb-[92px]" : "mb-5"
              } ${
                showBackToTop
                  ? "visible pointer-events-auto opacity-100"
                  : "invisible pointer-events-none translate-y-2 opacity-0"
              }`}
            >
              <Icon path={ICONS.arrowUp} className="h-[22px] w-[22px]" />
            </button>
          </div>
        </div>
      ) : null}

      <nav
        data-hidden={navVisible ? undefined : "true"}
        className={`zpd-nav-motion fixed inset-x-0 bottom-0 z-40 pb-safe ${
          // No translate class while visible: a resting translate on this
          // ancestor would form a backdrop root and kill the pill's
          // backdrop-filter blur. The transition still animates from
          // `translate: none` when hiding/showing.
          navVisible
            ? "visible opacity-100"
            : "invisible pointer-events-none translate-y-[calc(100%+24px)] opacity-0"
        }`}
        aria-label="空间导航"
      >
        <div className="mx-auto w-full max-w-[620px] px-4 pb-3">
          <div className="zpd-nav-glass flex gap-1 rounded-full border border-[var(--border)] p-1.5 shadow-[0_12px_36px_rgba(17,24,39,0.16)]">
            {tabs.map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => switchTab(item.id)}
                  className={
                    active
                      ? "relative flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-full bg-gradient-to-r from-indigo-600 to-sky-500 px-2 py-2 text-[13px] font-semibold text-white"
                      : "relative flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-full px-2 py-2 text-[13px] font-medium text-[var(--dim)]"
                  }
                >
                  <Icon path={item.icon} className="h-5 w-5 shrink-0" />
                  <span className="whitespace-nowrap leading-4">{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </nav>
    </div>
  );
}
