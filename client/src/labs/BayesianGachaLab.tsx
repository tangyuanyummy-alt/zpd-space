// First custom creative lab (Issue 2): a Bayesian belief balance you
// feed with your own draws. The pool is either generous (3%) or stingy
// (0.6%); every miss/hit moves the posterior by its likelihood ratio,
// while a pity-guaranteed hit moves nothing — it is rule state, not
// evidence. A batch Monte-Carlo view contrasts single-run feel with
// large-number convergence.

import { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { CustomLabProps } from "./types";
import {
  AxisCaption,
  LabShell,
  SegmentedControl,
  SliderRow,
  fmt,
  usePersistedParams,
  type VerdictTone,
} from "./shared";

const P_GENEROUS = 0.03;
const P_STINGY = 0.006;

type DrawResult = "hit" | "miss" | "pity";

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function BayesianGachaLab(props: CustomLabProps) {
  const [params, update] = usePersistedParams(
    props.lab.initial_params,
    props.savedParams,
    props.onSave,
  );
  const prior = Math.min(0.9, Math.max(0.1, params.prior ?? 0.5));
  const pity = Math.round(params.pity ?? 90);
  const actual = params.actual === 1 ? 1 : 0;
  const actualP = actual === 1 ? P_GENEROUS : P_STINGY;
  const misses = Math.round(params.misses ?? 0);
  const hits = Math.round(params.hits ?? 0);
  const sinceHit = Math.round(params.since_hit ?? 0);
  const total = Math.round(params.total ?? 0);
  const view = params.view === 1 ? 1 : 0;
  const trialsRaw = params.trials ?? 1000;
  const trials = [100, 1000, 10000].includes(trialsRaw) ? trialsRaw : 1000;
  const seed = Math.round(params.seed ?? 0);
  const [recent, setRecent] = useState<DrawResult[]>([]);

  const posterior = useMemo(() => {
    const logOdds =
      Math.log(prior / (1 - prior)) +
      hits * Math.log(P_GENEROUS / P_STINGY) +
      misses * Math.log((1 - P_GENEROUS) / (1 - P_STINGY));
    return 1 / (1 + Math.exp(-logOdds));
  }, [prior, hits, misses]);
  const posteriorPct = posterior * 100;

  const badge: { label: string; tone: VerdictTone } =
    total === 0
      ? { label: "还没抽，天平停在先验", tone: "accent" }
      : posteriorPct >= 65
        ? { label: "天平倾向大方池", tone: "green" }
        : posteriorPct <= 35
          ? { label: "天平倾向抠门池", tone: "amber" }
          : { label: "证据还不够，天平微倾", tone: "accent" };

  const draw = (count: number) => {
    let nextMisses = misses;
    let nextHits = hits;
    let nextSince = sinceHit;
    const results: DrawResult[] = [];
    for (let i = 0; i < count; i++) {
      if (nextSince + 1 >= pity) {
        // Pity guarantee: rule state fires. It is not evidence about the
        // pool, so the posterior does not move for this draw.
        results.push("pity");
        nextSince = 0;
      } else if (Math.random() < actualP) {
        results.push("hit");
        nextHits += 1;
        nextSince = 0;
      } else {
        results.push("miss");
        nextMisses += 1;
        nextSince += 1;
      }
    }
    setRecent((prev) => [...prev, ...results].slice(-30));
    update({
      misses: nextMisses,
      hits: nextHits,
      since_hit: nextSince,
      total: total + count,
    });
  };

  const resetBelief = () => {
    setRecent([]);
    update({ misses: 0, hits: 0, since_hit: 0, total: 0 });
  };

  // Batch view: waiting-time distribution for the actual pool + pity.
  const batch = useMemo(() => {
    const rng = mulberry32(
      (Math.round(actualP * 100000) * 1000003 + pity * 9176 + trials + seed * 131) >>> 0,
    );
    const samples: number[] = [];
    for (let i = 0; i < trials; i++) {
      let wait = 1;
      while (wait < pity && rng() >= actualP) wait += 1;
      samples.push(wait);
    }
    const mean = samples.reduce((sum, v) => sum + v, 0) / samples.length;
    const sorted = [...samples].sort((x, y) => x - y);
    const median = sorted[Math.floor(sorted.length / 2)] ?? mean;
    const p90 = sorted[Math.floor(sorted.length * 0.9)] ?? mean;
    const theoretical = (1 - Math.pow(1 - actualP, pity)) / actualP;
    const width = Math.max(1, Math.ceil(pity / 18));
    const binCount = Math.ceil(pity / width);
    const bins = Array.from({ length: binCount }, (_, i) => ({
      label: width === 1 ? String(i + 1) : `${i * width + 1}–${Math.min(pity, (i + 1) * width)}`,
      count: 0,
    }));
    for (const v of samples) {
      const bin = bins[Math.min(binCount - 1, Math.floor((v - 1) / width))];
      if (bin) bin.count += 1;
    }
    return { bins, mean, median, p90, theoretical };
  }, [actualP, pity, trials, seed]);

  const relError =
    batch.theoretical > 0
      ? Math.abs(batch.mean - batch.theoretical) / batch.theoretical
      : 0;
  const batchBadge: { label: string; tone: VerdictTone } =
    relError <= 0.03
      ? { label: "已贴近期望", tone: "green" }
      : relError <= 0.1
        ? { label: "正在收敛", tone: "amber" }
        : { label: "波动还很大", tone: "red" };

  return (
    <div className="space-y-3">
      <SegmentedControl
        label="实验视角"
        value={view}
        onChange={(value) => update({ view: value })}
        options={[
          { value: 0, short: "手动抽卡", aria: "手动单抽与十连抽，看后验天平" },
          { value: 1, short: "批量模拟", aria: "批量蒙特卡洛分布视角" },
        ]}
      />

      {view === 0 ? (
        <>
          {/* Sticky zone = badge + data strip + balance/pity bars + core
              draw buttons, all on the first screen; dots and the evidence
              ledger live below it. */}
          <LabShell
            badge={badge}
            metrics={[
              { label: "大方池", value: `${fmt(posteriorPct)}%` },
              { label: "抠门池", value: `${fmt(100 - posteriorPct)}%` },
              { label: "已抽", value: String(total) },
              { label: "保底", value: `${sinceHit}/${pity}` },
            ]}
            actions={
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => draw(1)}
                  className="min-h-12 min-w-0 flex-1 rounded-2xl bg-[var(--accent)] px-3 py-3 text-base font-semibold text-[var(--on-accent)]"
                  aria-label="单抽一次，观察后验天平变化"
                >
                  单抽
                </button>
                <button
                  type="button"
                  onClick={() => draw(10)}
                  className="min-h-12 min-w-0 flex-[1.3] rounded-2xl bg-gradient-to-r from-indigo-600 to-sky-500 px-3 py-3 text-base font-semibold text-white"
                  aria-label="十连抽，观察后验天平变化"
                >
                  十连抽
                </button>
                <button
                  type="button"
                  onClick={resetBelief}
                  className="min-h-12 min-w-0 flex-[0.8] rounded-2xl bg-[var(--surface-2)] px-3 py-3 text-sm font-medium text-[var(--text)]"
                  aria-label="重置信念与计数器，回到先验"
                >
                  重置
                </button>
              </div>
            }
          >
            {/* Belief balance: two segments whose widths are the posterior. */}
            <div
              className="flex h-8 w-full overflow-hidden rounded-full bg-[var(--surface-2)]"
              role="img"
              aria-label={`信念天平：大方池（单抽 3%）后验 ${fmt(posteriorPct)}%，抠门池（单抽 0.6%）后验 ${fmt(100 - posteriorPct)}%`}
            >
              <div
                className="h-full shrink-0 bg-gradient-to-r from-indigo-600 to-sky-500 transition-[width] duration-500"
                style={{ width: `${posteriorPct}%` }}
              />
            </div>
            <div className="mt-1 flex items-baseline justify-between gap-3 text-[11px] leading-4">
              <span className="min-w-0 font-medium text-[var(--accent)]">大方池 3%</span>
              <span className="min-w-0 text-right font-medium text-[var(--dim)]">
                抠门池 0.6%
              </span>
            </div>
            {/* Pity counter progress, tight under the balance bar. */}
            <div className="mt-1.5 flex items-center gap-2">
              <span className="shrink-0 text-[11px] leading-4 text-[var(--dim)]">
                保底计数
              </span>
              <div className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-[var(--surface-2)]">
                <div
                  className="h-full rounded-full bg-[var(--amber)] transition-[width] duration-300"
                  style={{ width: `${Math.min(100, (sinceHit / pity) * 100)}%` }}
                />
              </div>
              <span className="tnum shrink-0 text-[11px] leading-4 text-[var(--dim)]">
                {sinceHit}/{pity} · 距保底 {Math.max(0, pity - sinceHit)} 抽
              </span>
            </div>
          </LabShell>

          {recent.length > 0 ? (
            <div>
              <p className="text-xs text-[var(--dim)]">最近抽卡结果（旧 → 新）</p>
              <div className="mt-1.5 flex flex-wrap gap-1" aria-hidden="true">
                {recent.map((result, i) => (
                  <span
                    key={i}
                    className={
                      result === "hit"
                        ? "flex h-5 w-5 items-center justify-center rounded-full bg-[var(--green)] text-[10px] font-bold text-white"
                        : result === "pity"
                          ? "flex h-5 w-5 items-center justify-center rounded-full bg-[var(--amber)] text-[10px] font-bold text-white"
                          : "flex h-5 w-5 items-center justify-center rounded-full bg-[var(--surface-2)] text-[10px] font-medium text-[var(--dim)]"
                    }
                  >
                    {result === "hit" ? "出" : result === "pity" ? "保" : "·"}
                  </span>
                ))}
              </div>
              <p className="mt-1.5 text-[11px] leading-4 text-[var(--dim)]">
                「出」是真出货（强证据），「保」是保底必出（规则状态，不更新信念）。
              </p>
            </div>
          ) : null}

          <p className="border-t border-[var(--border)] pt-3 text-[13px] leading-5 text-[var(--dim)]" role="status">
            {total === 0
              ? `先验 ${fmt(prior * 100)}% 对 ${fmt((1 - prior) * 100)}%。抽一发试试：连败只让天平慢慢倾斜，出货则猛推一把；保底必出那一抽不算证据。`
              : `证据账本：连败 ${misses} 次、出货 ${hits} 次。每次连败把赔率乘上 ${fmt((1 - P_GENEROUS) / (1 - P_STINGY))}，每次出货乘上 ${fmt(P_GENEROUS / P_STINGY)}——后验只认似然比，不认情绪。`}
          </p>

          <div className="border-t border-[var(--border)] pt-3">
            <p className="mb-1.5 break-words text-[13px] font-medium text-[var(--text)]">
              实际池子（上帝视角，信念仍从先验出发）
            </p>
            <SegmentedControl
              label="实际池子"
              value={actual}
              onChange={(value) => update({ actual: value })}
              options={[
                { value: 0, short: "抠门池 0.6%", aria: "实际池子是抠门池，单抽概率 0.6%" },
                { value: 1, short: "大方池 3%", aria: "实际池子是大方池，单抽概率 3%" },
              ]}
            />
          </div>

          <div className="space-y-2 border-t border-[var(--border)] pt-3">
            <SliderRow
              label="先验：开抽前觉得是大方池的概率"
              value={prior}
              min={0.1}
              max={0.9}
              step={0.05}
              hint="先验越强，同样的连败能挪动的幅度越小——证据要先说服开局名单。"
              onChange={(v) => update({ prior: v })}
            />
            <SliderRow
              label="保底上限（第几抽必出）"
              value={pity}
              min={30}
              max={150}
              step={5}
              unit="抽"
              hint="保底截断等待长尾，但保底那一抽本身不提供关于池子的证据。"
              onChange={(v) => update({ pity: v })}
            />
          </div>
        </>
      ) : (
        <>
          <LabShell
            badge={batchBadge}
            metrics={[
              { label: "均值", value: `${fmt(batch.mean)} 抽` },
              { label: "理论", value: `${fmt(batch.theoretical)} 抽` },
              { label: "中位", value: `${Math.round(batch.median)} 抽` },
              { label: "P90", value: `${Math.round(batch.p90)} 抽` },
            ]}
            detail={{
              tone: batchBadge.tone,
              text: `实际池子单抽 ${actual === 1 ? "3%" : "0.6%"}、保底 ${pity} 抽，共模拟 ${trials.toLocaleString("zh-CN")} 次。手动抽时一次连败的体感很强，批量看分布才知道它有多寻常。`,
            }}
            actions={
              <div className="flex items-stretch gap-2">
                <div className="min-w-0 flex-1">
                  <SegmentedControl
                    label="批量模拟次数"
                    value={trials}
                    onChange={(value) => update({ trials: value })}
                    options={[
                      { value: 100, short: "100", aria: "模拟 100 次" },
                      { value: 1000, short: "1K", aria: "模拟 1000 次" },
                      { value: 10000, short: "10K", aria: "模拟 10000 次" },
                    ]}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => update({ seed: seed + 1 })}
                  className="min-h-11 shrink-0 rounded-2xl bg-[var(--surface-2)] px-4 py-2.5 text-sm font-medium text-[var(--accent)]"
                >
                  重新模拟
                </button>
              </div>
            }
          >
            <div
              className="h-[clamp(130px,20dvh,180px)] w-full"
              role="img"
              aria-label={`首次出货抽数的批量模拟分布，当前判定：${batchBadge.label}`}
            >
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={batch.bins} margin={{ top: 8, right: 8, bottom: 4, left: -18 }}>
                  <CartesianGrid stroke="#94a3b8" strokeOpacity={0.18} vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 10, fill: "#667085" }}
                    tickLine={false}
                    axisLine={false}
                    interval="preserveStartEnd"
                  />
                  <YAxis tick={{ fontSize: 11, fill: "#667085" }} tickLine={false} axisLine={false} />
                  <Tooltip
                    formatter={(value) => [`${fmt(Number(value ?? 0))} 次`, "模拟次数"]}
                    labelFormatter={(label) => `首次出货抽数：${String(label)}`}
                    contentStyle={{
                      borderRadius: 12,
                      border: "1px solid var(--border)",
                      background: "var(--surface)",
                      color: "var(--text)",
                      fontSize: 13,
                    }}
                  />
                  <Bar dataKey="count" fill="#4f46e5" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <AxisCaption>横轴：首次出货的抽数（保底封顶 {pity} 抽）</AxisCaption>
          </LabShell>

          <p className="break-words text-xs leading-5 text-[var(--dim)]">
            切回「手动抽卡」继续亲手抽：批量视角看的是分布，手动视角感受的是每条证据如何一格格挪动信念。
          </p>
        </>
      )}
    </div>
  );
}
