---
origin: tangyuanyummy-alt
name: zpd-space-update
description: 更新「认知边界探索空间」新一期内容时使用：按 cadence 的 ZPD 选材、成文、插件化创意交互实验设计（client/src/labs/ 自由新建组件）、原理检验出题、来源核实、防重复账本、候选池补池、往期归档清理、发布与验收。用户要求更新/生成下一期、检查更新一致性、修改更新手册时使用；不用于改空间架构本身（架构变更须用户明确提出）。
---

# 认知边界探索空间 · 更新手册

空间：`认知边界探索空间`，slug `ren-zhi-bian-jie-tan-suo-kong-jian-zpd-space`。周期、时区、发布时间与归档保留期数以空间根目录 `space.config.json` 为准（默认 `cadence_days: 3`、`timezone: Asia/Shanghai`、`publish_time: 17:30`、`max_retained_issues: 10`、`space_id: muse_zpd_mobile`）。本技能是更新的唯一手册：每次更新新一期必须先调用本技能并按其全流程执行；仓库内 `skills/zpd-space-update/SKILL.md` 与本地 `~/workspace/custom-skills/zpd-space-update/SKILL.md` 两份内容保持一致，改一处必须同步另一处。

## 总原则

**内容更新只换「槽位里的内容」，不碰「框架本身」。** 架构、视觉、交互规则的修改只能来自用户的明确要求；生成新一期时禁止顺手改版、换色、挪页面、改导航行为。发现框架问题只能报告，不能顺手修。

## 一、冻结层（更新时永不改变）

- 空间名只保留中文「认知边界探索空间」；图标为黑底靛蓝→极光青发光渐变 ZPD 字母标志。
- 四分页：本期探索 / 交互实验 / 原理检验 / 探索足迹；底部毛玻璃导航四项等宽、图标在上、文字单行不换行、热区 ≥44px；导航项不挂计数徽章（如检验 1/3），检验进度只在原理检验页顶部（大计数 + 进度段）出现一次，首页本期卡不重复计数。
- 深空顶栏与下一期倒计时只出现在首页（回看往期时倒计时换成往期信息）；其余三页无顶栏；足迹页不重复倒计时卡。回看往期时显示状态提示条与「返回最新一期」。
- 导航毛玻璃强模糊（blur 32px + saturate，含 -webkit- 前缀）、背景不透明度约 90%，底下只透模糊色块。
- 滚动规则（分分页）：本期探索 / 原理检验 / 探索足迹向下滑动导航隐藏且停下保持隐藏，向上滑动或回顶部才显示；**交互实验页导航只认位置、不认方向**——仅在最顶部（scrollTop ≤16px）、最底部（距底 ≤24px）或页面本身不足一屏无法滚动时显示，中间区域无论上滑下滑都保持隐藏，杜绝微调时导航弹出遮挡操作按钮（实验页底部预留 pb-24 安全垫高，导航显示时不遮挡任何控件）。显隐约 340ms 过渡；无自动回顶，各页记住滚动位置。
- 回顶按钮：右下角半透明蓝青渐变玻璃圆钮、无描边、填充铺满、白色箭头、随导航避让同步滑动。
- 视觉系统：深空渐变 + 星图/坐标网格、靛蓝 `#4F46E5` 与极光青 `#0EA5E9`、状态色区分舒适区/最近发展区/已内化、单列卡片流（交互实验页除外：去卡片通栏，见第六节）、无横向滚动、桌面居中预览。
- 状态持久化：答题、已内化、候选标记、收藏（pinned）、实验室参数刷新不丢失。脚手架档位**按期次（topic_slug）独立记录**：新一期发布或首次打开未读期次默认从 L1 直觉引导开始，不继承上一期档位；同期切换自动持久化。切换期次/新期到达时界面瞬态自动复位：苏格拉底反问卡全部收起、各分页滚动回顶、新期默认落在「本期探索」。
- 冻结层保护 `App.tsx`、四分页导航、视觉变量（theme.css）与服务端契约；**唯一开放目录是 `client/src/labs/`**：每期更新可按主题自由新建并注册专属创意交互组件（见第六节），改完必须跑 `bun run typecheck` 与 `bun run build` 零报错。
- 导出 JSON schema 向后兼容：`space_id`、`cadence_days`（取配置值）、`current_issue`、`quiz_verification`、`learning_history_dedup` 结构不变。

## 二、读者画像（profile.json）

- 个性化锚点只存在于空间根目录 `profile.json`（本地文件，已被 `.gitignore` 忽略）：昵称、作息、兴趣、正在做的项目、游戏/音乐偏好、舒适区与选材备注。代码、种子数据与本技能中不写死任何个人绑定信息。
- 每次选材与成文前先读 `profile.json`；不存在时回退脱敏模板 `profile.example.json`（通用开发者/学习者画像）。画像缺失或字段为空时按通用读者写作，不要编造读者经历细节。
- 案例优先挂靠画像里的真实场景（工作/学习节奏、正在做的系统、兴趣系统），不要泛泛举例；画像更新只能由用户本人提供，生成时不擅自改写 `profile.json`。

## 三、选材（最近发展区）

1. 先读生成上下文（空间 action `getGenerationContext`）：账本、候选池、已掌握排除、下一期优先。**没读账本不许选材。**
2. 优先级：`next_priority_slug` > 候选池 > 新主题。严格跳过 completed、mastered_excluded、已发布 slug（正文已清理的往期 slug 同样永久跳过，见第七节归档）。
3. ZPD 标准：读者尚未掌握、但经适当引导和独立思考能理解。舒适区（已会）不选，远超当前理解（需大量前置知识）不选。
4. 每期只讲**一个**核心原理，跨学科迁移是把同一规律搬到别的系统，不是堆多个知识点。

## 四、成文槽位（顺序固定，缺一不可）

首页文章顺序：本期卡（标题/领域/发布日期/倒计时）→ 切入案例（贴近画像中的现实场景）→ 核心原理 → 三档脚手架 → 交互实验入口卡 → 3 张苏格拉底反问卡 → 跨学科联想 → 参考来源 → 复制 Markdown 笔记 → 原理检验入口。

- 三档脚手架必须真实切换内容：L1 直觉引导（生活类比）、L2 原理推演（机制/公式/定量关系）、L3 系统架构（结构图式拆解、迁移到软件/系统设计）；每档一个 takeaway（Markdown 复习卡会引用）。
- 苏格拉底卡固定 3 张：先提问、点击展开思考方向，不直接给标准答案式说教。
- 跨学科联想逐条点明共同结构与类比边界；类比不是同一机制时要注明。
- 语气：陪读者探索，亲切但不幼稚；中文界面；不把类比写成已证实的机制。

## 五、来源核实（严禁编造）

- 关键知识、数据、观点必须附真实可核实来源：论文、官方文档、经典著作出版社页等，附可直接跳转的原始链接，逐条注明支撑哪句话。
- 发布前实测每条链接可达（HTTP 200 或浏览器打开核实）；失效或无法核实的来源换掉或删掉对应论断，不许猜 URL、不许改写 URL。
- 理论/假设类文章注明「提供解释框架而非定论」；数据注明出处与年份。

## 六、交互实验（插件化创意架构：形态自由，视觉统一）

每期 1 个按主题定制的交互模块，放在独立「交互实验」页；首页文章留入口卡跳到实验页。模型要真的可玩：操作产生可解释的结果差异，并给一句人话判定；简化模型注明是直觉模型。进度与参数按 topic_slug 持久化，刷新不丢失。

**优先为本期主题设计专属创意交互**，不要默认套「一张图 + 预设 + 滑杆」模板。形态不设限，例如：可点击的单抽/十连与实时信念天平、可拖拽节点或路径推演画布、双人博弈回合沙盒、队列动画/粒子碰撞、因果链拆解器、带 Web Audio 反馈的节律/波形交互。做法：

1. 在 `client/src/labs/` 新建组件（如 `BayesianGachaLab.tsx`），接受 `CustomLabProps`（见 `labs/types.ts` 契约注释）。
2. 在 `client/src/labs/registry.ts` 按 kebab-case `component_id` 注册。
3. 发布时 lab spec 用 `{ kind: "custom", component_id, title, intro, insight, initial_params }`（initial_params 为数值键值对）；服务端校验 component_id 形态与初始参数有限性。
4. 跑 `bun run typecheck` 与 `bun run build`，并在 375px 宽度逐项检查（见第九节）。

视觉统一约束（所有自定义实验必须遵守）：复用 `labs/shared.tsx` 的 `LabShell`、`PresetButtons`（2 列网格）、`SegmentedControl`（短标签）、`SliderRow`、`AxisCaption` 与 `usePersistedParams` 持久化钩子；颜色只用 theme.css 变量（`--surface`、`--surface-2`、`--border`、`--accent`、`--accent-2`、`--text`、`--dim` 及状态色）；控件热区 ≥44px、拖动不带动页面横滚。

**去卡片化通栏纪律（实验页专属）**：实验页不用多层卡片嵌套——无外层 `<Card>` 白底圆角包裹、无阴影/边框套娃；页面左右仅极窄边距（`px-3`），区域之间用 1px 分隔线（`var(--border)`）或轻色带区分。顶部标题压缩为一行（「交互实验」+ 实验名），引导语（intro/insight）移到实验下方作次要阅读，不占首屏。吸顶展示区（`LabShell`：判定徽章 + 单行紧凑数据条如 `大方池 81.9% | 抠门池 18.1% | 已抽 50 | 保底 32/130` + 主画面 + 核心操作按钮）高度严格控制在手机视口高度的 38%–45% 以内：指标禁止大灰底卡片阵列（用数据条、标签取短名），图表高度用 `clamp(140px,22dvh,190px)` 量级，核心操作按钮（如单抽/十连/重置）经 `LabShell` 的 `actions` 槽紧贴主画面下方、位于吸顶区内——打开实验页第一屏不滚动即可点击操作并实时看到变化。次要信息（最近结果圆点、证据账本/判定详情 `detail`、参数滑杆）一律放在核心按钮下方，绝不塞进吸顶区。

手机窄屏（375–390px）硬规则：数据条允许自然换行、禁止 `whitespace-nowrap` 硬挤截断；图表 X 轴标题放图表外部下方（`AxisCaption`）并给足 `margin.bottom`，绝不与刻度数字重叠；预设按钮禁止 3–4 列硬塞，用 2 列网格（`grid-cols-2`、`px-3 py-2.5`、文字在按钮内换行）；分段控制用短标签（如 `100` / `1K` / `10K`），保证单行居中、零截断、零重叠、零拥挤折行。

四种通用原语作为兜底（主题确实贴合时才用，`lab.kind`，服务端 Zod + 结构校验同步把关；所有滑杆文案写进 lab spec，渲染器不写死场景话术）：

- `feedback-delay`：反馈延迟模拟器（delay 0–8 / gain 0.05–0.80 / damping 0–0.30）。必须提供 `slider_hints`（delay/gain/damping 三条场景化提示）与 `readout_label`；预设 2–4 个。
- `curve-explorer`：参数曲线。`model` 从 exponential-decay / logistic-growth / power-law / saturating / inverse-queue 选最贴合原理的；`params` 给 2–3 个有真实含义的滑杆（key a/b/c，含 label/min/max/step/default/unit/hint）；预设 values 必须落在参数范围内。
- `monte-carlo-sim`：离散概率/采样分布。`model` 三选一：`geometric-wait`（首次成功等待，b 为保底上限，如抽卡保底）、`binomial-count`（b 次试验的成功计数）、`sample-mean`（样本均值收敛，大数定律；探索与利用可用二项/样本均值近似）。参数 a 必须是 0–1 概率滑杆，b 为次数/上限；提供 `outcome_label` 与 `readout_label`。渲染器支持模拟次数切换（100/1K/10K 短标签）、分布柱状图与模拟 vs 理论期望 2 列读数。
- `queue-state`：排队/状态流转。预设给 `arrival_rate` / `service_rate`（0.1–10）/ `buffer_capacity`（5–200）；可提供 `slider_hints` 与 `labels` 把到达/处理/缓冲换成主题语言。渲染器展示队列长度变化与「稳定 / 临界拥堵 / 溢出过载」判定。

首个自定义示范：第 2 期 `bayesian-gacha-balance`（手动单抽/十连/重置一行紧贴信念天平与保底条下方、单行数据条、圆点与证据账本在核心按钮下方 + 批量蒙特卡洛分布视角，次数切换与重新模拟同行入吸顶区）。

## 七、原理检验、账本、候选池与归档

- 检验固定 3 道非开放性、唯一答案：原理判断、定量缩放推理、场景诊断各一为佳；即时反馈 + 原理解析；答错可重试；3 题全对才标记「已内化」并写入账本 completed_slugs。未作答前服务端不下发 `correct_index`/`explanation`（`getState`/`getIssue` 一致）。
- 检验点击即时反馈（2026-12-27 延迟优化）：点选瞬间本地中性高亮 + 「判定中」指示并锁重复点击，不等网络；`submitQuizAnswer` 只回该题判定 + 进度，前端局部 patch 缓存转绿/红并显示解析，禁止提交后全量 `getState` 刷新（服务端该 action 也不得 `ctx.invalidateQueries()`）；失败回滚原状并提示重试。候选标记、收藏 toggle、清空重答同为乐观更新 + 失败回滚；脚手架切换与实验参数本就是本地即时 + 后台持久化。提速不得把未作答题的答案下发前端。
- 往期回看：`getIssue({ issue_no })` 返回指定期次全文、实验规格与该期检验状态；足迹页点击进入，实验可重玩、检验可重做。
- 候选池补池：发布后用 `addCandidates({ items })` 补入新候选（slug 可省略自动生成；服务端按 slug 去重，跳过已发布/已掌握/已存在并返回原因）。用户也可在足迹页「+ 添加感兴趣主题」表单手动添加。用户标记（已掌握/下一期优先）永不被更新覆盖。
- 归档清理（正文清理与防重复并存）：
  - `togglePinIssue({ issue_no })` 切换收藏；收藏期免清理。
  - `pruneIssueContent({ issue_no })` 手动清理指定往期：只清空 `content_json`、关联 quiz_state 与 lab 参数，`archived_at` 记时；最新一期服务端硬性禁止，收藏期拒绝并提示。
  - `pruneOldIssues({ keep_recent_count })` 批量清理：保留最近 `keep_recent_count` 期（缺省读配置 `max_retained_issues`，默认 10）及所有收藏期，其余更早往期清空正文，返回清理期数与估算释放体积。
  - 清理绝不删除 issue_no/topic_slug/title/domain/status 元数据；published/completed 防重复索引永久完整，已清理主题不得再次选材。UI 清理必须页内确认弹窗（禁止原生 confirm），提示「清理后无法再回看正文，但仍会保留防重复记录」，并提供「先导出 Markdown / JSON」快捷按钮。
  - 生成流程默认不主动清理；只有用户明确要求或正文期数明显超过保留上限且用户同意时才执行批量清理。

## 八、数据与发布

JSON schema 固定不变（`cadence_days` 取 `space.config.json` 配置值）：

```json
{
  "space_id": "muse_zpd_mobile",
  "cadence_days": 3,
  "current_issue": {
    "issue_no": 1,
    "publish_date": "YYYY-MM-DD",
    "next_publish_date": "YYYY-MM-DD",
    "topic_slug": "unique-kebab-case-id",
    "title": "string",
    "zpd_domain": "string",
    "scaffolding_levels": ["L1_intuition", "L2_principle", "L3_architecture"],
    "sources": [{"title": "string", "author_or_org": "string", "url": "https://...", "verified": true}]
  },
  "quiz_verification": {"question_count": 3, "type": "closed_ended_principle_check", "pass_threshold": 3, "status": "pending | mastered"},
  "learning_history_dedup": {"completed_slugs": [], "mastered_excluded_slugs": [], "next_priority_slug": null}
}
```

单期主题包导出：`exportIssue({ issue_no })` 返回标准 `IssueContent` JSON（含检验答案，属显式导出）；社区贡献的新主题包必须能通过同一套结构校验才能经 `saveIssue` 发布。

发布流程：

1. 读 `profile.json`（或回退 example）+ `getGenerationContext` 读账本 → 按第三节选材。
2. 核实来源 → 按槽位成文 → 设计实验与检验题。
3. 通过空间 action `saveIssue` 发布（服务端防重复 + 结构校验：标题/slug/领域、来源 ≥2 且 https、三档脚手架齐全且内容互异、苏格拉底卡 =3、检验题 =3 且各有唯一正确答案与解析、实验规格完整含新原语参数范围）。期号与 cadence 日期由服务端按配置分配。
4. 校验不过：不发布、保留旧一期、通知用户失败原因。**不许静默失败，不许发半成品。**
5. 发布后用 `addCandidates` 补齐候选池，保持池子有可选主题。
6. 发布后在主对话通知用户：期号、标题、为什么选它、实验怎么玩；并按第九节自检后汇报。

定时入口：cron 每 `cadence_days` 天（`publish_time`，配置时区）调用空间 action `generateNextIssue({ force: false })`；未到期返回 skipped 属正常。手动提前生成用 `generateNextIssue({ force: true })`：该次运行在 `generation_runs` 记录 force 标记，`saveIssue` 只对这一次放行间隔限制；常规定时仍严格节流。`generationPrompt` 只保留期号、入口与「必须先调用本技能」，规则与画像不在代码里重复维护——本技能与 `profile.json` 是唯一真相源。

## 九、每期验收清单

- [ ] 四分页与导航（单行、毛玻璃、显隐动画）未被改动；实验页导航仅顶/底（或不可滚动）显示、中间区域上下滑都隐藏，其他三页上滑显示；回看往期有提示条与返回最新一期
- [ ] 顶栏只在首页，倒计时只出现一次且与 `space.config.json` 一致（下一期 = 发布日 + cadence_days，publish_time 发布）
- [ ] 文章槽位齐全且顺序一致，来源链接逐条可点开；Markdown 笔记可复制
- [ ] 实验在独立页、去卡片通栏、吸顶区 ≤45% 视口高、主画面 + 核心操作按钮首屏同屏可点、次要信息在核心按钮下方、参数持久化；滑杆文案来自 lab spec
- [ ] 3 道检验唯一答案、即时反馈、全对转已内化；未答不暴露答案
- [ ] 账本追加、候选标记保留、候选池已补池、JSON 与 schema 一致；单期主题包可导出
- [ ] 归档状态正确：收藏期免清理、最新一期不可清理、已清理期仍计入防重复
- [ ] 手机无横向滚动、热区 ≥44px、状态刷新不丢失
- [ ] 新一期打开时默认从 L1 开始、滚动回顶、反问卡收起
- [ ] 在 375px 手机宽度下检查交互实验所有文字、按钮、图表轴标签，确认无截断、无重叠、无拥挤折行
- [ ] 已在主对话通知用户

## 十、变更纪律

- 架构变更只能由用户明确提出；改完同步修订本技能（仓库内与本地 custom-skills 两份一致）。
- 本技能是唯一手册，不另设契约文件或空间内契约卡片；生成 agent 指令只需引用本技能名。
- 个人信息只进 `profile.json`；开源发布前检查代码、种子、技能与 README 无个人绑定信息，`profile.json` 与 `app.db` 不进仓库。
