// Issue content model + the seeded Issue 1.
//
// Every issue (seeded or agent-generated) is one IssueContent object stored
// as JSON in issues.content_json. The zod schemas here are the contract the
// generation agent must fill via the saveIssue action; the server validates
// against them, so a malformed or duplicate issue never reaches the reader.

import { z } from "@hatch/space-sdk";

export const scaffoldingLevelSchema = z.enum([
  "L1_intuition",
  "L2_principle",
  "L3_architecture",
]);
export type ScaffoldingLevel = z.infer<typeof scaffoldingLevelSchema>;

export const sourceSchema = z.object({
  title: z.string().min(1),
  author_or_org: z.string().min(1),
  url: z.string().url(),
  verified: z.boolean(),
  supports: z.string().min(1),
  caveat: z.string().nullable(),
});

export const levelContentSchema = z.object({
  id: scaffoldingLevelSchema,
  label: z.string().min(1),
  tagline: z.string().min(1),
  sections: z
    .array(
      z.object({
        heading: z.string().min(1),
        body: z.string().min(1),
      }),
    )
    .min(2)
    .max(5),
  key_equation: z.string().nullable(),
  takeaway: z.string().min(1),
});

export const socraticCardSchema = z.object({
  question: z.string().min(1),
  hint: z.string().min(1),
  reveal: z.string().min(1),
});

export const transferSchema = z.object({
  domain: z.string().min(1),
  title: z.string().min(1),
  body: z.string().min(1),
});

// Slider copy lives in the spec, not in the renderer, so every issue can
// phrase the controls in its own scenario language. Defaults keep issues
// published before these fields existed rendering with generic copy.
const sliderHintsSchema = z.object({
  delay: z.string().min(1),
  gain: z.string().min(1),
  damping: z.string().min(1),
});

const feedbackDelayLabSchema = z.object({
  kind: z.literal("feedback-delay"),
  title: z.string().min(1),
  intro: z.string().min(1),
  presets: z
    .array(
      z.object({
        label: z.string().min(1),
        delay: z.number().int().min(0).max(8),
        gain: z.number().min(0.05).max(0.8),
        damping: z.number().min(0).max(0.3),
        note: z.string().min(1),
      }),
    )
    .min(2)
    .max(4),
  slider_hints: sliderHintsSchema.default({
    delay: "反馈多久才到达：步数越大，你依据的信息越旧。",
    gain: "发现偏差后纠正有多猛：小步调整低，一次补齐高。",
    damping: "自动回正的力量：固定流程与锚点让系统自己耗散偏差。",
  }),
  readout_label: z.string().min(1).default("增益 × 延迟"),
  insight: z.string().min(1),
});

const curveParamSchema = z.object({
  key: z.enum(["a", "b", "c"]),
  label: z.string().min(1),
  min: z.number(),
  max: z.number(),
  step: z.number().positive(),
  default: z.number(),
  unit: z.string().nullable(),
  hint: z.string().min(1),
});

const curveExplorerLabSchema = z.object({
  kind: z.literal("curve-explorer"),
  title: z.string().min(1),
  intro: z.string().min(1),
  model: z.enum([
    "exponential-decay",
    "logistic-growth",
    "power-law",
    "saturating",
    "inverse-queue",
  ]),
  x_label: z.string().min(1),
  y_label: z.string().min(1),
  x_min: z.number(),
  x_max: z.number(),
  params: z.array(curveParamSchema).min(2).max(3),
  presets: z
    .array(
      z.object({
        label: z.string().min(1),
        values: z.object({
          a: z.number(),
          b: z.number(),
          c: z.number(),
        }),
        note: z.string().min(1),
      }),
    )
    .min(2)
    .max(4),
  readout_label: z.string().min(1),
  insight: z.string().min(1),
});

// Monte-Carlo primitive: discrete probability / sampling distributions
// (pity waits, binomial counts, sample-mean convergence). Params a/b/c
// carry the model parameters with scenario labels; the renderer simulates
// with a seeded RNG and shows the histogram plus simulated vs theoretical
// expectation.
const monteCarloLabSchema = z.object({
  kind: z.literal("monte-carlo-sim"),
  title: z.string().min(1),
  intro: z.string().min(1),
  model: z.enum(["geometric-wait", "binomial-count", "sample-mean"]),
  outcome_label: z.string().min(1),
  params: z.array(curveParamSchema).min(2).max(3),
  presets: z
    .array(
      z.object({
        label: z.string().min(1),
        values: z.object({
          a: z.number(),
          b: z.number(),
          c: z.number(),
        }),
        note: z.string().min(1),
      }),
    )
    .min(2)
    .max(4),
  readout_label: z.string().min(1),
  insight: z.string().min(1),
});

// Queue-state primitive: arrival rate vs service rate against a finite
// buffer. Slider copy is spec-driven; the renderer simulates queue length
// over time and judges 稳定 / 临界拥堵 / 溢出过载 from utilization + overflow.
const queueStateLabSchema = z.object({
  kind: z.literal("queue-state"),
  title: z.string().min(1),
  intro: z.string().min(1),
  presets: z
    .array(
      z.object({
        label: z.string().min(1),
        arrival_rate: z.number().min(0.1).max(10),
        service_rate: z.number().min(0.1).max(10),
        buffer_capacity: z.number().int().min(5).max(200),
        note: z.string().min(1),
      }),
    )
    .min(2)
    .max(4),
  slider_hints: z
    .object({
      arrival: z.string().min(1),
      service: z.string().min(1),
      buffer: z.string().min(1),
    })
    .default({
      arrival: "每步新进入系统的任务数。",
      service: "每步能处理完成的任务数。",
      buffer: "队列最多能积压多少，超过就溢出丢失。",
    }),
  labels: z
    .object({
      arrival: z.string().min(1),
      service: z.string().min(1),
      buffer: z.string().min(1),
      queue: z.string().min(1),
    })
    .default({
      arrival: "到达率 λ",
      service: "处理率 μ",
      buffer: "缓冲区容量",
      queue: "队列长度",
    }),
  insight: z.string().min(1),
});

// Custom creative lab: the issue only names a registered component
// (client/src/labs/registry.ts) plus its starting parameters; the
// interaction form itself is free (clickable draws, drag canvas, game
// sandbox, audio, ...) while the visual language stays unified through
// LabShell + theme.css variables. The four primitives above remain as
// fallbacks when a topic does not need a bespoke component.
const customLabSchema = z.object({
  kind: z.literal("custom"),
  component_id: z
    .string()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "component_id must be kebab-case"),
  title: z.string().min(1),
  intro: z.string().min(1),
  insight: z.string().min(1),
  initial_params: z.record(z.string(), z.number()).default({}),
});

export const labSpecSchema = z.discriminatedUnion("kind", [
  feedbackDelayLabSchema,
  curveExplorerLabSchema,
  monteCarloLabSchema,
  queueStateLabSchema,
  customLabSchema,
]);
export type LabSpec = z.infer<typeof labSpecSchema>;

// Issue 2's lab, upgraded in place to the first custom creative lab
// (bayesian-gacha-balance). Only the lab slot changes; article, quiz,
// ledger and candidate marks are untouched. ensureSeeded swaps this in
// once for databases where Issue 2 still carries the monte-carlo spec.
export const BAYESIAN_GACHA_CUSTOM_LAB: LabSpec = {
  kind: "custom",
  component_id: "bayesian-gacha-balance",
  title: "信念天平：亲手抽，亲眼看后验挪动",
  intro:
    "这是直觉模型：池子要么是单抽 3% 的「大方池」，要么是 0.6% 的「抠门池」，开抽前你觉得各占一半，另有 90 抽保底计数器。亲手单抽或十连，看后验天平如何随连败一格格倾斜；再切到批量蒙特卡洛视角，对比单次体感与大数收敛。",
  insight:
    "连抽 50 次没出，后验只从 50% 挪到约 23%——证据的力度由似然比决定，不由情绪决定。而保底必出那一抽不更新信念：它是规则状态，不是证据。",
  initial_params: { prior: 0.5, pity: 90, actual: 0 },
};

export const quizQuestionSchema = z.object({
  tag: z.string().min(1),
  question: z.string().min(1),
  options: z.array(z.string().min(1)).length(4),
  correct_index: z.number().int().min(0).max(3),
  explanation: z.string().min(1),
});

export const issueContentSchema = z.object({
  topic_slug: z
    .string()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "topic_slug must be kebab-case"),
  title: z.string().min(1),
  subtitle: z.string().min(1),
  zpd_domain: z.string().min(1),
  reading_minutes: z.number().int().min(3).max(40),
  hero_summary: z.string().min(1),
  zones: z.object({
    comfort: z.string().min(1),
    zpd: z.string().min(1),
    internalized: z.string().min(1),
  }),
  case_study: z.object({
    title: z.string().min(1),
    body: z.string().min(1),
  }),
  core_principle: z.object({
    statement: z.string().min(1),
    body: z.string().min(1),
  }),
  levels: z.array(levelContentSchema).length(3),
  socratic_cards: z.array(socraticCardSchema).min(2).max(3),
  transfers: z.array(transferSchema).min(2).max(4),
  lab: labSpecSchema,
  quiz: z.array(quizQuestionSchema).length(3),
  sources: z.array(sourceSchema).min(2).max(6),
});
export type IssueContent = z.infer<typeof issueContentSchema>;

export const ISSUE_1: IssueContent = {
  topic_slug: "feedback-delay-gain-stability",
  title: "延迟决定稳定性：为什么你越用力纠正，系统越容易摆动",
  subtitle: "短视频赢的不是意志力，而是延迟",
  zpd_domain: "系统动力学 × 控制论 × 行为设计",
  reading_minutes: 12,
  hero_summary:
    "你的夜晚同时运行着两个反馈回路：短视频的奖励延迟约等于零，而你对自己的纠正，信号要等一天甚至一周才到。这一期用控制论拆开这件事——为什么越用力纠正，摆动反而越大。",
  zones: {
    comfort: "你已经知道「刷短视频不好、要自律」，也试过发誓和补进度。",
    zpd: "用增益 × 延迟解释摆动，并能动手调节模拟器验证它。",
    internalized: "三道检验全对后，你能把这条原理迁移到队列、库存与自己的计划里。",
  },
  case_study: {
    title: "22:47，还差一点",
    body: "晚上十点四十七，电脑前的工作还差最后一点收尾。你想：刷五分钟放松一下，回来一口气做完。五分钟变成十一点，十一点变成十一点四十。等你放下手机，收尾的状态已经散了，只能明天再说，睡觉也从零点滑向一点。\n\n第二天你下定决心：今晚绝不刷手机，还要把昨晚欠的进度补回来。于是晚上的安排更满、目标更狠。结果是更累、更抗拒，到了十点半意志力先投降——刷得比昨晚还久。\n\n这看起来像自律问题。但换一个视角：你其实在同时运行两个反馈回路，而它们的延迟差了几个数量级。短视频的奖励几乎即时到达；你对自己的纠正，信号却要等一天、甚至一周才汇总。这一期要拆的，就是这件事。",
  },
  core_principle: {
    statement:
      "平衡回路能不能稳定，不取决于纠正的决心有多大，而取决于增益 × 延迟：延迟越长，你能安全使用的纠正强度就越小。",
    body: "短视频是一个延迟约等于零的增强回路：刷 → 爽 → 更想刷，每一环都快得来不及思考。自我调节是一个平衡回路：发现偏离 → 纠正 → 回到目标，但它的传感器太慢——进度一周才汇总一次，睡眠债第二天才显形。当纠正信号到达时，情况早已变了样，于是纠正过冲；过冲又触发反向的强纠正，系统就开始摆动。摆动不是意志薄弱，而是参数选错了区域。",
  },
  levels: [
    {
      id: "L1_intuition",
      label: "直觉引导",
      tagline: "先用生活经验把原理摸一遍",
      sections: [
        {
          heading: "两个回路，一个快一个慢",
          body: "增强回路的特点是自我放大：越刷越想刷，越想刷越刷。它的每一环几乎零延迟，所以它跑得飞快。平衡回路的特点是自我纠正：偏离目标时把它拉回来。但你的平衡回路有个慢传感器——你多久才真正「看见」一次自己的进度？如果答案是周末复盘时，那它的延迟就是以天计的。快回路对慢回路，天然占便宜，这和意志力强弱无关。",
        },
        {
          heading: "淋浴与方向盘",
          body: "酒店淋浴的热水要等几秒才到：你觉得凉，拧大一点；热水涌来，烫得你又拧回去；然后又凉……水温在冷热之间摆动。开车也一样：盯着车头猛打方向，车会蛇形；看远处、小幅修正，车才走得直。共同点是：你根据旧信息做强纠正，纠正到达时情况已经变了，于是过冲。过冲不是不用心，恰恰是用力过猛加上信息过时。",
        },
        {
          heading: "为什么「更努力」反而摆动",
          body: "发誓今晚绝不刷、明天把欠的补回来，本质上是提高纠正增益：偏差越大，纠正越狠。但延迟没有变，于是增益 × 延迟变大，系统从「缓慢收敛」进入「来回摆动」。昨晚放纵、今晚苦行、明晚崩盘——这条摆动曲线，正是高增益 + 长延迟的典型波形。",
        },
      ],
      key_equation: null,
      takeaway: "先别问「我够不够自律」，先问「我的反馈有多慢，我的纠正有多猛」。",
    },
    {
      id: "L2_principle",
      label: "原理推演",
      tagline: "把直觉写成可计算的关系",
      sections: [
        {
          heading: "回路的两种基本形态",
          body: "系统动力学把世界看成存量（stock）、流量（flow）和反馈回路。增强回路让存量指数式增长或崩塌；平衡回路让存量趋向目标。延迟可以出现在信息通道（你晚知道）或行动通道（你做了但生效晚）。Donella Meadows 在《Thinking in Systems》里反复强调：延迟是系统行为出人意料的头号来源，因为它让因果在时间上错位，人却本能地按「即时因果」做决策。",
        },
        {
          heading: "相位滞后：负反馈如何变成正反馈",
          body: "设纠正动作以角频率 ω 变化，反馈延迟为 T，则信号到达时相位滞后 φ = ωT。当 φ 接近 π（半个周期）时，你以为的「往回拉」恰好与当前偏差同相，负反馈翻转成正反馈，振荡被自我放大。这直接给出一条缩放律：延迟 T 翻倍时，想保持同样的相位滞后，纠正频率 ω 必须减半。换句话说，反馈越慢，你的纠正节奏就必须越慢、越小步——这不是态度问题，是几何问题。",
        },
        {
          heading: "离散模型与四个干预杠杆",
          body: "把原理写成最简模型：e 是与目标的偏差（今晚的进度/睡眠偏离），每一步的纠正量正比于 delay 步之前看到的偏差，比例系数是增益 gain；damping 是与当前偏差成正比的阻尼（收尾仪式、睡眠锚点这类「自动回正」的力量）。下面的实验室就是这个模型。四个干预杠杆一一对应：给增强回路加摩擦（手机放远 = 给短视频注入延迟）；缩短平衡回路的延迟（25 分钟就让进度可见）；降低单次增益（小步纠正，不搞报复性补进度）；增加阻尼（固定的收尾流程，让系统自己耗散偏差）。",
        },
      ],
      key_equation:
        "φ = ωT\ne[t+1] = e[t] − gain · e[t − delay] − damping · e[t]",
      takeaway:
        "稳定性由增益 × 延迟决定。延迟降不下来时，唯一安全的选择是把纠正变小、变慢。",
    },
    {
      id: "L3_architecture",
      label: "系统架构",
      tagline: "把夜晚当作一个控制系统来设计",
      sections: [
        {
          heading: "传感器、控制器、执行器",
          body: "任何反馈控制系统都有三件套：传感器测量状态，控制器决定纠正，执行器施加作用。映射到你的夜晚：传感器是可见进度与计时器（25 分钟一格的进度条），控制器是计划与复盘，执行器是环境设计（手机放在哪、应用有没有摩擦），被控对象是精力与注意力这两个存量。大多数人只升级控制器——更狠的计划、更严的自责——却不动传感器和执行器。传感器一周才采样一次时，再聪明的控制器也只能摆动。",
        },
        {
          heading: "同构：软件系统里的同步队列",
          body: "软件系统里早就处理过同一条原理。同步队列失败后自动重试：如果重试间隔太短、并发太高，故障期间的请求会被放大数倍，形成重试风暴——这是一个增强回路。工程上的解法是退避（主动加延迟）、限流（降低增益）、熔断（加阻尼）。注意顺序：没有人靠「更努力地重试」解决重试风暴。个人系统同理：没有人靠「更努力地纠正」解决长延迟摆动。",
        },
        {
          heading: "杠杆点排序：先结构，后参数",
          body: "Meadows 的杠杆点清单里，改参数（目标定多高、纠正多狠）排在最末，改信息流与回路结构排在前面。翻译成个人版排序：先改延迟结构——反馈多快到达、诱惑的摩擦有多大；再改增益——目标多狠、单次纠正多强。顺序反过来，就是每晚和摆动搏斗。架构问题不能用决心解决；先修传感器和执行器，再谈控制器。",
        },
      ],
      key_equation:
        "传感器（可见进度）→ 控制器（计划/复盘）→ 执行器（环境摩擦）→ 精力与注意力存量\n延迟主要藏在传感器与执行器里，不在控制器里。",
      takeaway: "先改结构（延迟与回路），再改参数（增益与目标）。顺序就是杠杆。",
    },
  ],
  socratic_cards: [
    {
      question: "如果短视频的奖励延迟 30 秒才出现，你还会一刷一小时吗？",
      hint: "想想增强回路靠什么维持运转。",
      reveal:
        "大概率不会。增强回路的燃料是即时反馈：动作与奖励之间的延迟越短，回路转得越快。把手机放远、退出登录、给应用加打开等待，本质上都是给这个回路注入延迟——你没有变自律，你只是改了它的参数。",
    },
    {
      question:
        "昨晚 23:40 才睡，你决定今晚把所有欠的进度一次补完。这个纠正信号，用的是多久之前的数据？",
      hint: "偏差是什么时候产生的，纠正又是什么时候生效的？",
      reveal:
        "延迟约一天，增益却拉到最大。按 φ = ωT，这正是过冲的配方：今晚的猛补制造明天的疲惫，明天的疲惫制造明晚的放纵。摆动的周期，恰好等于延迟的两倍左右。",
    },
    {
      question: "为什么 25 分钟专注计时有效，哪怕它并没有让你「更自律」？",
      hint: "它改变的是回路里的哪个量？",
      reveal:
        "它缩短了平衡回路的反馈延迟：进度从「一周后才知道」变成「25 分钟就可见」。延迟变短后，同样的纠正强度从振荡区进入稳定区。计时器不是意志力工具，它是传感器升级。",
    },
  ],
  transfers: [
    {
      domain: "供应链",
      title: "牛鞭效应：订单延迟逐级放大",
      body: "零售端需求只波动一点点，但每一级经销商都根据延迟的订单信息做强纠正（多订一点以防缺货），波动被逐级放大，上游工厂的库存剧烈摆动。解法不是让每一级「更努力预测」，而是共享真实终端需求——缩短信息延迟，让每一级看到同一个信号。",
    },
    {
      domain: "恒温控制",
      title: "空调为什么频繁启停",
      body: "温度传感器有延迟，压缩机功率又大（增益高）：房间还没凉下来，空调已经过冲制冷，随后停机、回温、再启动。变频空调的本质是降低增益、连续小纠正——用小步高频代替大步低频，恰好是 φ = ωT 的工程应用。",
    },
    {
      domain: "软件系统",
      title: "重试风暴与指数退避",
      body: "服务故障时，所有客户端同时重试，负载瞬间放大数倍，把刚恢复的服务再次压垮。指数退避加随机抖动，就是主动注入延迟与阻尼：让纠正信号错开、变慢。这和把手机放远是同一种设计——给增强回路加摩擦。",
    },
  ],
  lab: {
    kind: "feedback-delay",
    title: "反馈延迟模拟器",
    intro:
      "e 是你与目标的偏差（比如今晚进度或睡眠的偏离），初始偏差为 1。拖动三个滑杆，观察偏差是收敛、振荡还是发散。先试三个预设，再自己找稳定区。",
    presets: [
      {
        label: "短视频之夜",
        delay: 6,
        gain: 0.3,
        damping: 0.06,
        note: "反馈一周才汇总（延迟长），纠正不弱，几乎没有收尾仪式（阻尼低）——偏差来回摆动且不衰减。",
      },
      {
        label: "手机放远 + 25 分钟",
        delay: 1,
        gain: 0.25,
        damping: 0.12,
        note: "25 分钟就看见进度（延迟短），小步纠正，固定收尾（阻尼）——平稳收敛到目标。",
      },
      {
        label: "凌晨猛补",
        delay: 3,
        gain: 0.6,
        damping: 0,
        note: "欠了几天后一次性猛补（增益拉满）、没有阻尼——每次纠正都过冲，幅度越摆越大。",
      },
    ],
    slider_hints: {
      delay: "你多久才看见一次真实进度：25 分钟一格 ≈ 1 步，一周复盘 ≈ 6 步。",
      gain: "发现偏差后纠正有多猛：小步调整低，报复性补进度高。",
      damping: "自动回正的力量：固定收尾仪式、睡眠锚点、手机充电位置。",
    },
    readout_label: "增益 × 延迟",
    insight:
      "试着只把 delay 从 6 拖到 1，其余不动：同样的纠正强度会从振荡变成稳定。缩短延迟，比加大决心便宜得多。",
  },
  quiz: [
    {
      tag: "定量缩放推理",
      question:
        "反馈延迟 T 翻倍时，为保持相位滞后 φ = ωT 不变，纠正动作的频率 ω 应该如何变化？",
      options: ["翻倍", "保持不变", "减半", "变为原来的四分之一"],
      correct_index: 2,
      explanation:
        "φ = ωT，T 变为 2T 时，要让乘积不变，ω 必须变为 ω/2。直觉翻译：反馈慢一倍，纠正节奏就要慢一倍——小步、慢速，而不是更猛。",
    },
    {
      tag: "场景诊断",
      question:
        "同步队列在服务故障时自动重试 3 次，100 个请求被放大成 300 个，进一步压垮刚恢复的服务。这属于哪种回路？",
      options: ["平衡回路", "增强回路", "纯延迟、没有回路", "阻尼回路"],
      correct_index: 1,
      explanation:
        "失败 → 重试 → 负载更高 → 更多失败：输出反过来放大输入，是典型的增强回路。解法是退避与限流——给它加延迟、降增益，而不是重试得更努力。",
    },
    {
      tag: "原理判断",
      question:
        "一周没看进度，周日猛学 6 小时后崩盘。按本期原理，最优先的改法是哪一个？",
      options: [
        "下个周日再加 2 小时，把欠的补回来",
        "每天 25 分钟让进度可见，并降低单次纠正强度",
        "彻底放弃计划，顺其自然",
        "把目标定得更高，用压力逼自己跟上",
      ],
      correct_index: 1,
      explanation:
        "崩盘来自长延迟（一周才汇总）× 高增益（一次猛补）。优先缩短反馈延迟、降低单次纠正强度，系统才进入稳定区；加时长和加目标都是继续提高增益，只会摆得更凶。",
    },
  ],
  sources: [
    {
      title: "Thinking in Systems: A Primer",
      author_or_org: "Donella H. Meadows · Chelsea Green Publishing（出版社页）",
      url: "https://www.chelseagreen.com/product/thinking-in-systems/",
      verified: true,
      supports:
        "存量/流量、增强与平衡回路、延迟与杠杆点的整体框架，本期 L2/L3 的结构来源。",
      caveat: null,
    },
    {
      title: "Recitation 11: Time Delays（16.30 Feedback Control Systems）",
      author_or_org: "Emilio Frazzoli · MIT OpenCourseWare",
      url: "https://ocw.mit.edu/courses/16-30-feedback-control-systems-fall-2010/cb4fd48f2435b6d67fb6d3c3ecf9bc86_MIT16_30F10_rec11.pdf",
      verified: true,
      supports: "时滞如何进入反馈回路、为何延迟会破坏稳定性。",
      caveat: null,
    },
    {
      title: "Chapter 7: Control（6.003 Signals and Systems）",
      author_or_org: "MIT OpenCourseWare",
      url: "https://ocw.mit.edu/courses/6-003-signals-and-systems-fall-2011/3e3b1a649250e8d0b0043c83da667bd6_MIT6_003F11_chap7.pdf",
      verified: true,
      supports:
        "反馈控制的形式化处理，含传感器延迟（Sensor delays）一节，相位滞后推导的依据。",
      caveat: null,
    },
    {
      title:
        "Hypernatural Monitoring: A Social Rehearsal Account of Smartphone Addiction",
      author_or_org: "Veissière & Stendel (2018) · Frontiers in Psychology",
      url: "https://www.frontiersin.org/journals/psychology/articles/10.3389/fpsyg.2018.00141/full",
      verified: true,
      supports:
        "手机即时社交奖励与习惯回路的理论视角，支撑「短视频是快回路」这侧的讨论。",
      caveat: "假设与理论类文章，提出的是解释框架而非定论，引用时请保留这一限定。",
    },
  ],
};

export interface CandidateSeed {
  slug: string;
  title: string;
  domain: string;
  hook: string;
}

export const CANDIDATE_SEEDS: CandidateSeed[] = [
  {
    slug: "bayesian-updating-gacha-pity",
    title: "贝叶斯更新 × 抽卡保底",
    domain: "概率与决策",
    hook: "歪了之后，你的信念应该更新多少？用抽卡保底把先验、似然与后验算清楚。",
  },
  {
    slug: "littles-law-queueing",
    title: "Little 定律与排队爆炸",
    domain: "系统与运营",
    hook: "队列为什么在利用率接近 100% 时突然爆炸？L = λW 背后的非线性。",
  },
  {
    slug: "kuramoto-synchronization",
    title: "藏本模型与自发同步",
    domain: "复杂系统",
    hook: "节拍器为什么会自己对齐？耦合强度越过临界点，秩序如何自发涌现。",
  },
  {
    slug: "explore-exploit-bandits",
    title: "探索与利用：多臂老虎机",
    domain: "决策科学",
    hook: "新歌单还是老歌单？在「试新」与「用熟」之间，数学给出的最优比例。",
  },
  {
    slug: "information-bottleneck",
    title: "信息瓶颈：压缩即理解",
    domain: "信息论 × 深度学习",
    hook: "把信息压缩到什么程度才算理解？瓶颈原理如何解释表征学习。",
  },
  {
    slug: "scaling-laws",
    title: "规模定律：幂律的统治",
    domain: "AI 系统",
    hook: "为什么模型变大，能力以幂律变强？缩放律的预测力与它的边界。",
  },
];
