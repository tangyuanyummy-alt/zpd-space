// Interactive lab renderers. Four generic primitives cover topics that
// fit a standard shape, all driven by the lab spec stored with the issue
// (copy included — no issue-specific wording lives in this file):
// - feedback-delay: discrete delay/gain/damping simulator
// - curve-explorer: parameterized curve (saturating, inverse-queue, ...)
// - monte-carlo-sim: seeded sampling distributions + expectation readouts
// - queue-state: arrival/service/buffer queue with congestion verdict
// kind "custom" dispatches to a registered creative component in
// ./labs/registry.ts, so an issue can invent its own interaction form.
// All labs share the LabShell visual language (./labs/shared.tsx):
// card-free full-bleed sticky display zone (badge + single-line data
// strip + visual + core actions, ≤45% of viewport height), detail
// below the sticky zone, 2-column presets, axis captions outside the
// chart, persisted parameters — phone-safe at 375px, first screen
// shows the picture and its core controls with no scrolling.

import { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { LabParams, LabSpec } from "./labs/types";
import { resolveCustomLab } from "./labs/registry";
import {
  AxisCaption,
  LabShell,
  PresetButtons,
  SegmentedControl,
  SliderRow,
  fmt,
  useDebouncedSave,
  type VerdictTone,
} from "./labs/shared";

export type { LabSpec };

type Params = LabParams;

// ---------- feedback-delay simulator ----------

const STEPS = 48;
const Y_CLIP = 2.5;

function simulate(delay: number, gain: number, damping: number): number[] {
  const e: number[] = [1];
  const at = (t: number) => (t < 0 ? 0 : (e[t] ?? 0));
  for (let t = 0; t < STEPS; t++) {
    const current = e[t] ?? 0;
    e.push(current - gain * at(t - delay) - damping * current);
  }
  return e;
}

type Verdict = { kind: "stable" | "oscillating" | "diverging"; label: string; detail: string };

function verdictFor(series: number[]): Verdict {
  const tail = series.slice(-16);
  const maxTail = Math.max(...tail.map((v) => Math.abs(v)));
  const maxAll = Math.max(...series.map((v) => Math.abs(v)));
  if (maxTail > 2.2 || maxAll > 6) {
    return {
      kind: "diverging",
      label: "发散过冲",
      detail: `偏差没有被拉回，反而放大到初始值的 ${fmt(maxTail)} 倍。增益 × 延迟太大了。`,
    };
  }
  if (maxTail > 0.15) {
    return {
      kind: "oscillating",
      label: "持续振荡",
      detail: `偏差在目标两侧来回摆动，后段幅度仍有 ${fmt(maxTail)}，没有衰减的迹象。`,
    };
  }
  return {
    kind: "stable",
    label: "稳定收敛",
    detail: "偏差被平稳拉回目标附近。延迟够短、纠正够小步、阻尼在起作用。",
  };
}

function FeedbackDelayLab(props: {
  lab: Extract<LabSpec, { kind: "feedback-delay" }>;
  savedParams?: Params;
  onSave: (p: Params) => void;
}) {
  const fallback = props.lab.presets[0] ?? { delay: 6, gain: 0.3, damping: 0.06 };
  const [local, setLocal] = useState<Params | null>(null);
  const params: Params =
    local ??
    (props.savedParams && typeof props.savedParams.delay === "number"
      ? props.savedParams
      : { delay: fallback.delay, gain: fallback.gain, damping: fallback.damping });
  const delay = Math.round(params.delay ?? fallback.delay);
  const gain = params.gain ?? fallback.gain;
  const damping = params.damping ?? fallback.damping;

  useDebouncedSave({ delay, gain, damping }, props.onSave);

  const series = useMemo(() => simulate(delay, gain, damping), [delay, gain, damping]);
  const verdict = verdictFor(series);
  const clipped = Math.max(...series.map((v) => Math.abs(v))) > Y_CLIP;
  const data = series.map((e, t) => ({
    t,
    e: Math.max(-Y_CLIP, Math.min(Y_CLIP, e)),
  }));
  const activePreset = props.lab.presets.findIndex(
    (p) => p.delay === delay && Math.abs(p.gain - gain) < 1e-9 && Math.abs(p.damping - damping) < 1e-9,
  );

  const verdictTone: VerdictTone =
    verdict.kind === "stable" ? "green" : verdict.kind === "oscillating" ? "amber" : "red";

  return (
    <div className="space-y-3">
      {/* Display panel sticks to the top while the controls below scroll,
          so dragging a slider always shows the curve reacting. */}
      <LabShell
        badge={{ label: verdict.label, tone: verdictTone }}
        metrics={[
          { label: props.lab.readout_label, value: fmt(gain * delay) },
          { label: "延迟/增益", value: `${delay} 步/${fmt(gain)}` },
        ]}
        detail={{
          tone: verdictTone,
          text: (
            <>
              {verdict.detail}
              {clipped ? `（曲线超出 ±${Y_CLIP} 的部分已截断，实际偏差还在放大。）` : null}
            </>
          ),
        }}
      >
        <div
          className="mt-1 h-[clamp(140px,22dvh,190px)] w-full"
          role="img"
          aria-label={`偏差随时间变化曲线，当前判定：${verdict.label}`}
        >
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={{ top: 8, right: 8, bottom: 4, left: -18 }}>
              <CartesianGrid stroke="#94a3b8" strokeOpacity={0.18} />
              <XAxis
                dataKey="t"
                tick={{ fontSize: 11, fill: "#667085" }}
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                domain={[-Y_CLIP, Y_CLIP]}
                ticks={[-2, -1, 0, 1, 2]}
                tick={{ fontSize: 11, fill: "#667085" }}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip
                formatter={(value) => [fmt(Number(value ?? 0)), "偏差 e"]}
                labelFormatter={(t) => `第 ${String(t)} 步`}
                contentStyle={{
                  borderRadius: 12,
                  border: "1px solid var(--border)",
                  background: "var(--surface)",
                  color: "var(--text)",
                  fontSize: 13,
                }}
              />
              <ReferenceLine y={0} stroke="#0ea5e9" strokeDasharray="4 4" />
              <Line
                type="linear"
                dataKey="e"
                stroke="#4f46e5"
                strokeWidth={2.5}
                dot={false}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
        <AxisCaption>横轴：时间步 · 纵轴：偏差 e（目标为 0）</AxisCaption>
      </LabShell>

      <PresetButtons
        presets={props.lab.presets}
        activeIndex={activePreset}
        onPick={(i) => {
          const preset = props.lab.presets[i];
          if (preset) setLocal({ delay: preset.delay, gain: preset.gain, damping: preset.damping });
        }}
      />

      <div className="space-y-2">
        <SliderRow
          label="反馈延迟 delay"
          value={delay}
          min={0}
          max={8}
          step={1}
          unit="步"
          hint={props.lab.slider_hints.delay}
          onChange={(v) => setLocal({ delay: v, gain, damping })}
        />
        <SliderRow
          label="纠正增益 gain"
          value={gain}
          min={0.05}
          max={0.8}
          step={0.01}
          hint={props.lab.slider_hints.gain}
          onChange={(v) => setLocal({ delay, gain: v, damping })}
        />
        <SliderRow
          label="阻尼 damping"
          value={damping}
          min={0}
          max={0.3}
          step={0.01}
          hint={props.lab.slider_hints.damping}
          onChange={(v) => setLocal({ delay, gain, damping: v })}
        />
      </div>
    </div>
  );
}

// ---------- generic curve explorer ----------

function curveValue(
  model: Extract<LabSpec, { kind: "curve-explorer" }>["model"],
  x: number,
  a: number,
  b: number,
  c: number,
): number {
  switch (model) {
    case "exponential-decay":
      return a * Math.exp(-b * x) + c;
    case "logistic-growth":
      return a / (1 + Math.exp(-b * (x - c)));
    case "power-law":
      return a * Math.pow(Math.max(x, 1e-6), -b) + c;
    case "saturating":
      return (a * x) / (x + b) + c;
    case "inverse-queue": {
      const denom = b - x;
      if (Math.abs(denom) < 1e-6) return Number.POSITIVE_INFINITY;
      return a / denom + c;
    }
  }
}

function CurveExplorerLab(props: {
  lab: Extract<LabSpec, { kind: "curve-explorer" }>;
  savedParams?: Params;
  onSave: (p: Params) => void;
}) {
  const { lab } = props;
  const defaults: Params = { a: 1, b: 1, c: 0 };
  for (const param of lab.params) defaults[param.key] = param.default;
  const [local, setLocal] = useState<Params | null>(null);
  const params: Params = local ?? props.savedParams ?? defaults;
  const a = params.a ?? defaults.a ?? 1;
  const b = params.b ?? defaults.b ?? 1;
  const c = params.c ?? defaults.c ?? 0;
  const [probe, setProbe] = useState<number | null>(null);
  const probeX = probe ?? lab.x_min + (lab.x_max - lab.x_min) * 0.7;

  useDebouncedSave({ a, b, c }, props.onSave);

  const data = useMemo(() => {
    const points: { x: number; y: number }[] = [];
    const N = 60;
    for (let i = 0; i <= N; i++) {
      const x = lab.x_min + ((lab.x_max - lab.x_min) * i) / N;
      const y = curveValue(lab.model, x, a, b, c);
      points.push({ x, y: Number.isFinite(y) ? y : Number.NaN });
    }
    return points;
  }, [lab, a, b, c]);

  const finiteYs = data.map((p) => p.y).filter((y) => Number.isFinite(y));
  const yMin = finiteYs.length ? Math.min(...finiteYs) : 0;
  const yMax = finiteYs.length ? Math.max(...finiteYs) : 1;
  const pad = (yMax - yMin || 1) * 0.08;
  const probeY = curveValue(lab.model, probeX, a, b, c);
  const activePreset = lab.presets.findIndex(
    (p) =>
      Math.abs(p.values.a - a) < 1e-9 &&
      Math.abs(p.values.b - b) < 1e-9 &&
      Math.abs(p.values.c - c) < 1e-9,
  );

  return (
    <div className="space-y-3">
      <LabShell
        badge={{ label: lab.readout_label, tone: "accent" }}
        metrics={[
          { label: lab.x_label, value: fmt(probeX) },
          { label: lab.y_label, value: fmt(probeY) },
        ]}
      >
        <div
          className="mt-1 h-[clamp(140px,22dvh,190px)] w-full"
          role="img"
          aria-label={`${lab.y_label}随${lab.x_label}变化的曲线`}
        >
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 8, bottom: 4, left: -6 }}>
            <CartesianGrid stroke="#94a3b8" strokeOpacity={0.18} />
            <XAxis
              dataKey="x"
              type="number"
              domain={[lab.x_min, lab.x_max]}
              tick={{ fontSize: 11, fill: "#667085" }}
              tickLine={false}
              axisLine={false}
              tickFormatter={(v: number) => fmt(v)}
            />
            <YAxis
              domain={[yMin - pad, yMax + pad]}
              tick={{ fontSize: 11, fill: "#667085" }}
              tickLine={false}
              axisLine={false}
              tickFormatter={(v: number) => fmt(v)}
            />
            <Tooltip
              formatter={(value) => [fmt(Number(value ?? 0)), lab.y_label]}
              labelFormatter={(x) => `${lab.x_label} = ${fmt(Number(x))}`}
              contentStyle={{
                borderRadius: 12,
                border: "1px solid var(--border)",
                background: "var(--surface)",
                color: "var(--text)",
                fontSize: 13,
              }}
            />
            <Line
              type="monotone"
              dataKey="y"
              stroke="#4f46e5"
              strokeWidth={2.5}
              dot={false}
              connectNulls={false}
              isAnimationActive={false}
            />
            {Number.isFinite(probeY) ? (
              <ReferenceDot x={probeX} y={probeY} r={5} fill="#0ea5e9" stroke="#fff" strokeWidth={2} />
            ) : null}
          </LineChart>
        </ResponsiveContainer>
        </div>
        <AxisCaption>
          横轴：{lab.x_label} · 纵轴：{lab.y_label}
        </AxisCaption>
      </LabShell>

      <PresetButtons
        presets={lab.presets}
        activeIndex={activePreset}
        onPick={(i) => {
          const preset = lab.presets[i];
          if (preset) setLocal({ ...preset.values });
        }}
      />

      <div className="space-y-2">
        <SliderRow
          label={`观察点 · ${lab.x_label}`}
          value={probeX}
          min={lab.x_min}
          max={lab.x_max}
          step={(lab.x_max - lab.x_min) / 100}
          onChange={setProbe}
        />
        {lab.params.map((param) => (
          <SliderRow
            key={param.key}
            label={param.label}
            value={params[param.key] ?? param.default}
            min={param.min}
            max={param.max}
            step={param.step}
            unit={param.unit}
            hint={param.hint}
            onChange={(v) => setLocal({ a, b, c, [param.key]: v })}
          />
        ))}
      </div>
    </div>
  );
}

// ---------- monte-carlo simulator ----------

// Deterministic seeded RNG so a given parameter set renders the same
// distribution every time; "重新模拟" bumps the seed for a fresh sample.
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

function seedFrom(values: number[]): number {
  let hash = 2166136261;
  for (const value of values) {
    const scaled = Math.round(value * 10000);
    hash ^= scaled & 0xffffffff;
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

const TRIAL_OPTIONS = [100, 1000, 10000];

function MonteCarloLab(props: {
  lab: Extract<LabSpec, { kind: "monte-carlo-sim" }>;
  savedParams?: Params;
  onSave: (p: Params) => void;
}) {
  const { lab } = props;
  const defaults: Params = { a: 0.1, b: 50, c: 0 };
  for (const param of lab.params) defaults[param.key] = param.default;
  const [local, setLocal] = useState<Params | null>(null);
  const params: Params = local ?? props.savedParams ?? defaults;
  const a = params.a ?? defaults.a ?? 0.1;
  const b = params.b ?? defaults.b ?? 50;
  const c = params.c ?? defaults.c ?? 0;
  const trialsRaw = params.trials ?? 1000;
  const trials = TRIAL_OPTIONS.includes(trialsRaw) ? trialsRaw : 1000;
  const seedBump = Math.round(params.seed ?? 0);

  useDebouncedSave({ a, b, c, trials, seed: seedBump }, props.onSave);

  const sim = useMemo(() => {
    const p = Math.min(0.999, Math.max(0.0001, a));
    const n = Math.max(1, Math.round(b));
    const rng = mulberry32(seedFrom([a, b, c, trials, seedBump]));
    const samples: number[] = [];
    for (let i = 0; i < trials; i++) {
      if (lab.model === "geometric-wait") {
        // Trials until first success, hard-capped at b (pity guarantee).
        let wait = 1;
        while (wait < n && rng() >= p) wait += 1;
        samples.push(wait);
      } else {
        let successes = 0;
        for (let t = 0; t < n; t++) if (rng() < p) successes += 1;
        samples.push(lab.model === "sample-mean" ? successes / n : successes);
      }
    }
    const mean = samples.reduce((sum, v) => sum + v, 0) / samples.length;
    const sorted = [...samples].sort((x, y) => x - y);
    const median = sorted[Math.floor(sorted.length / 2)] ?? mean;
    const p90 = sorted[Math.floor(sorted.length * 0.9)] ?? mean;
    const theoretical =
      lab.model === "geometric-wait"
        ? (1 - Math.pow(1 - p, n)) / p
        : lab.model === "binomial-count"
          ? n * p
          : p;

    // Histogram: integer bins for count/wait models (grouped when wide),
    // fixed 20 bins across [0,1] for sample means.
    const bins: { label: string; count: number }[] = [];
    if (lab.model === "sample-mean") {
      const binCount = 20;
      for (let i = 0; i < binCount; i++) {
        bins.push({ label: fmt((i + 0.5) / binCount), count: 0 });
      }
      for (const v of samples) {
        const idx = Math.min(binCount - 1, Math.floor(v * binCount));
        const bin = bins[idx];
        if (bin) bin.count += 1;
      }
    } else {
      const maxV = Math.max(...samples, 1);
      const width = Math.max(1, Math.ceil((maxV + 1) / 24));
      const binCount = Math.ceil((maxV + 1) / width);
      for (let i = 0; i < binCount; i++) {
        bins.push({
          label: width === 1 ? String(i) : `${i * width}–${(i + 1) * width - 1}`,
          count: 0,
        });
      }
      for (const v of samples) {
        const idx = Math.min(binCount - 1, Math.floor(v / width));
        const bin = bins[idx];
        if (bin) bin.count += 1;
      }
    }
    return { bins, mean, median, p90, theoretical };
  }, [lab.model, a, b, c, trials, seedBump]);

  const relError =
    sim.theoretical > 0 ? Math.abs(sim.mean - sim.theoretical) / sim.theoretical : 0;
  const verdict =
    relError <= 0.03
      ? {
          label: "已贴近期望",
          tone: "green" as VerdictTone,
          detail: `模拟均值与理论期望只差 ${fmt(relError * 100)}%。样本够多时，随机波动被平均掉了。`,
        }
      : relError <= 0.1
        ? {
            label: "正在收敛",
            tone: "amber" as VerdictTone,
            detail: `模拟均值偏离理论期望 ${fmt(relError * 100)}%。把模拟次数调大，看它如何被拉回。`,
          }
        : {
            label: "波动还很大",
            tone: "red" as VerdictTone,
            detail: `模拟均值偏离理论期望 ${fmt(relError * 100)}%。小样本下运气占主导，别把噪声当信号。`,
          };

  const activePreset = lab.presets.findIndex(
    (preset) =>
      Math.abs(preset.values.a - a) < 1e-9 &&
      Math.abs(preset.values.b - b) < 1e-9 &&
      Math.abs(preset.values.c - c) < 1e-9,
  );

  return (
    <div className="space-y-3">
      <LabShell
        badge={{ label: verdict.label, tone: verdict.tone }}
        metrics={[
          { label: "模拟均值", value: fmt(sim.mean) },
          { label: "理论期望", value: fmt(sim.theoretical) },
          { label: "中位数", value: fmt(sim.median) },
          { label: "90 分位", value: fmt(sim.p90) },
        ]}
        detail={{
          tone: verdict.tone,
          text: (
            <>
              {verdict.detail}
              <span className="tnum">
                {" "}
                读数是{lab.readout_label}，共模拟 {trials.toLocaleString("zh-CN")} 次。
              </span>
            </>
          ),
        }}
      >
        <div
          className="mt-1 h-[clamp(140px,22dvh,190px)] w-full"
          role="img"
          aria-label={`${lab.outcome_label}的模拟分布柱状图，当前判定：${verdict.label}`}
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={sim.bins} margin={{ top: 8, right: 8, bottom: 4, left: -18 }}>
              <CartesianGrid stroke="#94a3b8" strokeOpacity={0.18} vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 10, fill: "#667085" }}
                tickLine={false}
                axisLine={false}
                interval="preserveStartEnd"
              />
              <YAxis
                tick={{ fontSize: 11, fill: "#667085" }}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip
                formatter={(value) => [`${fmt(Number(value ?? 0))} 次`, "模拟次数"]}
                labelFormatter={(label) => `${lab.outcome_label}：${String(label)}`}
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
        <AxisCaption>横轴：{lab.outcome_label}</AxisCaption>
      </LabShell>

      <PresetButtons
        presets={lab.presets}
        activeIndex={activePreset}
        onPick={(i) => {
          const preset = lab.presets[i];
          if (preset) setLocal({ ...preset.values, trials, seed: seedBump });
        }}
      />

      <div>
        <p className="mb-1.5 text-[13px] font-medium text-[var(--text)]">模拟次数</p>
        <SegmentedControl
          label="模拟次数"
          value={trials}
          onChange={(option) => setLocal({ a, b, c, trials: option, seed: seedBump })}
          options={TRIAL_OPTIONS.map((option) => ({
            value: option,
            short: option >= 1000 ? `${option / 1000}K` : String(option),
            aria: `模拟 ${option.toLocaleString("zh-CN")} 次`,
          }))}
        />
        <button
          type="button"
          onClick={() => setLocal({ a, b, c, trials, seed: seedBump + 1 })}
          className="mt-2 min-h-11 w-full rounded-2xl bg-[var(--surface-2)] px-3 py-2.5 text-sm font-medium text-[var(--accent)]"
        >
          重新模拟
        </button>
      </div>

      <div className="space-y-2">
        {lab.params.map((param) => (
          <SliderRow
            key={param.key}
            label={param.label}
            value={params[param.key] ?? param.default}
            min={param.min}
            max={param.max}
            step={param.step}
            unit={param.unit}
            hint={param.hint}
            onChange={(v) => setLocal({ a, b, c, trials, seed: seedBump, [param.key]: v })}
          />
        ))}
      </div>
    </div>
  );
}

// ---------- queue-state simulator ----------

const QUEUE_STEPS = 120;

function poisson(rng: () => number, lambda: number): number {
  const limit = Math.exp(-lambda);
  let k = 0;
  let product = 1;
  do {
    k += 1;
    product *= rng();
  } while (product > limit);
  return k - 1;
}

function QueueStateLab(props: {
  lab: Extract<LabSpec, { kind: "queue-state" }>;
  savedParams?: Params;
  onSave: (p: Params) => void;
}) {
  const { lab } = props;
  const fallback = lab.presets[0] ?? { arrival_rate: 2, service_rate: 2.5, buffer_capacity: 40 };
  const [local, setLocal] = useState<Params | null>(null);
  const params: Params =
    local ??
    (props.savedParams && typeof props.savedParams.arrival_rate === "number"
      ? props.savedParams
      : {
          arrival_rate: fallback.arrival_rate,
          service_rate: fallback.service_rate,
          buffer_capacity: fallback.buffer_capacity,
          seed: 0,
        });
  const arrival = params.arrival_rate ?? fallback.arrival_rate;
  const service = params.service_rate ?? fallback.service_rate;
  const buffer = Math.round(params.buffer_capacity ?? fallback.buffer_capacity);
  const seedBump = Math.round(params.seed ?? 0);

  useDebouncedSave(
    { arrival_rate: arrival, service_rate: service, buffer_capacity: buffer, seed: seedBump },
    props.onSave,
  );

  const sim = useMemo(() => {
    const rng = mulberry32(seedFrom([arrival, service, buffer, seedBump]));
    let queue = 0;
    let serviceCredit = 0;
    let overflow = 0;
    const data: { t: number; queue: number }[] = [{ t: 0, queue: 0 }];
    for (let t = 1; t <= QUEUE_STEPS; t++) {
      queue += poisson(rng, arrival);
      if (queue > buffer) {
        overflow += queue - buffer;
        queue = buffer;
      }
      serviceCredit += service;
      const served = Math.min(queue, Math.floor(serviceCredit));
      queue -= served;
      serviceCredit = Math.min(serviceCredit - served, 0.999);
      data.push({ t, queue });
    }
    const queues = data.map((d) => d.queue);
    const avg = queues.reduce((sum, v) => sum + v, 0) / queues.length;
    const max = Math.max(...queues);
    return { data, avg, max, overflow };
  }, [arrival, service, buffer, seedBump]);

  const utilization = service > 0 ? arrival / service : Number.POSITIVE_INFINITY;
  const verdict =
    sim.overflow > 0 || utilization >= 1
      ? {
          label: "溢出过载",
          tone: "red" as VerdictTone,
          detail: `利用率 ρ = ${fmt(utilization)}，到达快于处理，队列撞满缓冲区并溢出 ${sim.overflow} 个。缓冲区再大也只是推迟溢出。`,
        }
      : utilization >= 0.85 || sim.max >= buffer * 0.8
        ? {
            label: "临界拥堵",
            tone: "amber" as VerdictTone,
            detail: `利用率 ρ = ${fmt(utilization)}，已进入临界区：平均队列 ${fmt(sim.avg)}，峰值 ${sim.max}，随机波动随时能把它顶满。`,
          }
        : {
            label: "稳定",
            tone: "green" as VerdictTone,
            detail: `利用率 ρ = ${fmt(utilization)}，处理能力有余量：平均队列 ${fmt(sim.avg)}，峰值 ${sim.max}，波动被及时消化。`,
          };

  const activePreset = lab.presets.findIndex(
    (preset) =>
      Math.abs(preset.arrival_rate - arrival) < 1e-9 &&
      Math.abs(preset.service_rate - service) < 1e-9 &&
      preset.buffer_capacity === buffer,
  );

  return (
    <div className="space-y-3">
      <LabShell
        badge={{ label: verdict.label, tone: verdict.tone }}
        metrics={[
          { label: "利用率 ρ = λ/μ", value: fmt(utilization) },
          { label: "平均/峰值", value: `${fmt(sim.avg)}/${sim.max}` },
        ]}
        detail={{
          tone: verdict.tone,
          text: (
            <>
              {verdict.detail}
              <span className="tnum">
                {" "}
                平均等待约 {arrival > 0 ? fmt(sim.avg / arrival) : "∞"} 步（Little 定律 L/λ）。
              </span>
            </>
          ),
        }}
      >
        <div
          className="mt-1 h-[clamp(140px,22dvh,190px)] w-full"
          role="img"
          aria-label={`${lab.labels.queue}随时间变化曲线，当前判定：${verdict.label}`}
        >
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={sim.data} margin={{ top: 8, right: 8, bottom: 4, left: -18 }}>
              <CartesianGrid stroke="#94a3b8" strokeOpacity={0.18} />
              <XAxis
                dataKey="t"
                tick={{ fontSize: 11, fill: "#667085" }}
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                domain={[0, Math.max(buffer, sim.max, 1)]}
                tick={{ fontSize: 11, fill: "#667085" }}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip
                formatter={(value) => [fmt(Number(value ?? 0)), lab.labels.queue]}
                labelFormatter={(t) => `第 ${String(t)} 步`}
                contentStyle={{
                  borderRadius: 12,
                  border: "1px solid var(--border)",
                  background: "var(--surface)",
                  color: "var(--text)",
                  fontSize: 13,
                }}
              />
              <ReferenceLine
                y={buffer}
                stroke="#dc2626"
                strokeDasharray="4 4"
              />
              <Line
                type="linear"
                dataKey="queue"
                stroke="#4f46e5"
                strokeWidth={2.5}
                dot={false}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
        <AxisCaption>
          横轴：时间步 · 纵轴：{lab.labels.queue}（红虚线为缓冲区上限 {buffer}）
        </AxisCaption>
      </LabShell>

      <PresetButtons
        presets={lab.presets}
        activeIndex={activePreset}
        onPick={(i) => {
          const preset = lab.presets[i];
          if (preset) {
            setLocal({
              arrival_rate: preset.arrival_rate,
              service_rate: preset.service_rate,
              buffer_capacity: preset.buffer_capacity,
              seed: seedBump,
            });
          }
        }}
      />

      <div className="space-y-2">
        <SliderRow
          label={lab.labels.arrival}
          value={arrival}
          min={0.1}
          max={10}
          step={0.1}
          unit="个/步"
          hint={lab.slider_hints.arrival}
          onChange={(v) =>
            setLocal({ arrival_rate: v, service_rate: service, buffer_capacity: buffer, seed: seedBump })
          }
        />
        <SliderRow
          label={lab.labels.service}
          value={service}
          min={0.1}
          max={10}
          step={0.1}
          unit="个/步"
          hint={lab.slider_hints.service}
          onChange={(v) =>
            setLocal({ arrival_rate: arrival, service_rate: v, buffer_capacity: buffer, seed: seedBump })
          }
        />
        <SliderRow
          label={lab.labels.buffer}
          value={buffer}
          min={5}
          max={200}
          step={5}
          unit="个"
          hint={lab.slider_hints.buffer}
          onChange={(v) =>
            setLocal({ arrival_rate: arrival, service_rate: service, buffer_capacity: v, seed: seedBump })
          }
        />
      </div>

      <button
        type="button"
        onClick={() =>
          setLocal({
            arrival_rate: arrival,
            service_rate: service,
            buffer_capacity: buffer,
            seed: seedBump + 1,
          })
        }
        className="w-full rounded-2xl bg-[var(--surface-2)] px-4 text-sm font-medium text-[var(--accent)]"
      >
        换一串随机到达重新模拟
      </button>
    </div>
  );
}

// Custom creative labs resolve through the registry by component_id.
// An unregistered id (e.g. an issue pack imported without its component)
// degrades to an honest notice instead of a blank panel.
function CustomLab(props: {
  lab: Extract<LabSpec, { kind: "custom" }>;
  savedParams?: Params;
  onSave: (p: Params) => void;
}) {
  const Component = resolveCustomLab(props.lab.component_id);
  if (!Component) {
    return (
      <div
        className="rounded-2xl bg-[var(--amber-bg)] px-4 py-3 text-sm leading-6 text-[var(--amber)]"
        role="status"
      >
        本期自定义实验组件「{props.lab.component_id}」尚未注册到
        client/src/labs/registry.ts，暂时无法交互。文章与原理检验不受影响。
      </div>
    );
  }
  return <Component lab={props.lab} savedParams={props.savedParams} onSave={props.onSave} />;
}

export function Lab(props: {
  lab: LabSpec;
  savedParams?: Params;
  onSave: (p: Params) => void;
}) {
  // Card-free: the experiment itself leads (first screen = picture +
  // core controls); intro and insight are secondary reading below it,
  // separated by hairline dividers instead of nested cards.
  return (
    <div>
      {props.lab.kind === "custom" ? (
        <CustomLab lab={props.lab} savedParams={props.savedParams} onSave={props.onSave} />
      ) : props.lab.kind === "feedback-delay" ? (
        <FeedbackDelayLab lab={props.lab} savedParams={props.savedParams} onSave={props.onSave} />
      ) : props.lab.kind === "monte-carlo-sim" ? (
        <MonteCarloLab lab={props.lab} savedParams={props.savedParams} onSave={props.onSave} />
      ) : props.lab.kind === "queue-state" ? (
        <QueueStateLab lab={props.lab} savedParams={props.savedParams} onSave={props.onSave} />
      ) : (
        <CurveExplorerLab lab={props.lab} savedParams={props.savedParams} onSave={props.onSave} />
      )}
      <div className="mt-4 space-y-2 border-t border-[var(--border)] pt-3">
        <p className="text-[13px] leading-5 text-[var(--dim)]">{props.lab.intro}</p>
        <p className="text-sm leading-6 text-[var(--text)]">
          <span className="font-semibold text-[var(--accent)]">试一试：</span>
          {props.lab.insight}
        </p>
      </div>
    </div>
  );
}
