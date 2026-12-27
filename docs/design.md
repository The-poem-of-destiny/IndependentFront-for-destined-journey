# 命定之诗 — 前端设计规范

> **最后更新:** 2026-11-16（§6 动效 v1：`--motion-*` token、编排守则、页面/弹窗/提示/资源条动效）；
> 2026-08-05（§7.4 字体：设置严格压过主题 + 自托管字体；玄墨深度重设计同步于 2026-07-19）
> **适用范围:** 所有 `src/ui/` 下的页面和组件
> **状态:** 玄墨（古籍/手稿沉浸奇幻风）体系已落地 — 本文档持续更新

---

## 1. 设计理念

命定之诗是一款**文字 RPG 沉浸式叙事游戏**。UI 的目标是让玩家感觉自己在**读一本精美的古籍手稿**，而不是在使用一个工具。视觉锚点：BG3 日志面板、Fallen London、Disco Elysium。

### 核心原则

| 原则         | 说明                                                                                                   |
| ------------ | ------------------------------------------------------------------------------------------------------ |
| **叙事优先** | 正文区是视觉主角，所有面板退后服务于叙事                                                               |
| **玄墨基调** | 暖墨深底（`--theme-window-bg` #191512）+ 古金强调（`--theme-primary` #c9a86a），暖色由强调色与字体承载 |
| **纸面层次** | 用 `box-shadow` + `border-radius` 模拟纸张叠层，避免扁平化                                             |
| **品质可见** | 品质用**色点 + 名字着色**表达（见 5.3），禁止品质色左边条                                              |
| **衬线叙事** | 叙事正文和标题使用 `var(--theme-font-title)`（Noto Serif SC 衬线），UI 标签使用系统无衬线              |
| **主题无关** | 所有颜色来自 CSS 变量，不从特定主题色调出发设计                                                        |

### 绝对禁令（约定 + 人工 review 把关，**没有**自动扫描钩子）

| 禁令                                                                                   | 替代方案                                                                        |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| **侧边条强调**：`border-left/right` > 1px 的彩色强调条（卡片/列表项/callout）          | 全边 1px `color-mix(强调色 25-55%, var(--theme-card-border))` 边框 + 6-15% 染底 |
| **渐变文字**：`background-clip: text` + 渐变                                           | 单色 + 字重/字号表达强调                                                        |
| **布局属性过渡**：`transition: width/height/max-height/padding`                        | `transform: scaleX()` / opacity / `grid-template-rows`                          |
| **硬编码 `#fff` 于 primary 底上**                                                      | `var(--theme-primary-text)`（金底墨字 #1c150c）                                 |
| **不存在的 token**：`--theme-border` / `--theme-bg-primary` / `--theme-primary-rgb` 等 | 查 `variables.css` 确认后再引用；边框统一 `--theme-card-border`                 |

**激活态/强调徽章通用配方：**

```css
/* 激活态：染底 + 混合边框 */
background: color-mix(in srgb, var(--theme-primary) 8%, var(--theme-card-bg));
border-color: color-mix(in srgb, var(--theme-primary) 30%, var(--theme-card-border));
/* 语义徽章：success/error/warning 同理 */
background: color-mix(in srgb, var(--theme-success) 12%, transparent);
color: var(--theme-success);
border: 1px solid color-mix(in srgb, var(--theme-success) 30%, transparent);
```

---

## 2. 排版

### 2.1 字体家族

| 用途               | 字体                       | CSS 变量                  | 示例                                 |
| ------------------ | -------------------------- | ------------------------- | ------------------------------------ |
| 叙事正文/标题      | Noto Serif SC, serif       | `var(--theme-font-title)` | 对话流正文、页面标题、物品名、角色名 |
| UI 标签/辅助文字   | system-ui, sans-serif      | (默认)                    | 按钮、标签、提示文字                 |
| 英文副标题（装饰） | Palatino Linotype, serif   | —                         | 首页英文副标                         |
| 风味引文（装饰）   | KaiTi/楷体                 | —                         | 首页风味文字                         |
| 代码/脚本          | 'Cascadia Code', monospace | —                         | 脚本展示区、正则预览                 |

**层级约定**：分区大标题（设置页 section h3 等）用 `var(--theme-font-title)` + `1.3-1.4rem`，正文与列表保持无衬线，形成"手稿标题 + 工整正文"的古籍对比。

> 🔴 这两个变量的取值**由用户在设置页决定**（正文字体 / 标题字体两格），主题不参与。
> 写组件时照旧按语义选变量 —— 叙事与标题用 `--theme-font-title`，UI 标签用
> `--theme-font-body` —— 不要硬写字体名，也不要假设 title 一定是衬线。详见 §7.4。

### 2.2 字号层级

| 层级          | 字号                    | 用途                     |
| ------------- | ----------------------- | ------------------------ |
| **页面标题**  | `1.125rem` (18px)       | 角色详情名、物品详情名   |
| **区块标题**  | `0.875rem` (14px)       | NPC 名、消息气泡正文     |
| **正文**      | `0.8125rem` (13px)      | 列表项、描述文字、属性值 |
| **辅助文字**  | `0.75rem` (12px)        | 标签、meta 信息          |
| **小字/徽章** | `0.6875rem` (11px) 以下 | 时间戳、计数 badge、提示 |
| **导航按钮**  | `0.875rem` (14px)       | SideToolbar、Tab 按钮    |

### 2.3 字重

| 用途                      | 字重              |
| ------------------------- | ----------------- |
| 页面标题（角色名/物品名） | `700` (bold)      |
| 列表项名                  | `600` (semi-bold) |
| 正文/描述                 | `400` — `500`     |
| 标签/辅助                 | `400` — `500`     |
| 品质徽章                  | `600`             |

### 2.4 行高

| 场景                    | `line-height`             |
| ----------------------- | ------------------------- |
| **叙事正文** (ChatFlow) | `1.7`                     |
| **描述文字** (详情面板) | `1.55` — `1.7`            |
| **列表项**              | `1.5`（单行截断用省略号） |

### 2.5 首行缩进

叙事正文段落（`.narrative-body p`）必须设置 `text-indent: 2em`，段落间距 `margin-bottom: 0.6em`。对话卡片内的段落不缩进。

---

## 3. 间距

### 3.1 Token 系统

所有间距从 `variables.css` 中取值，**禁止硬编码像素**：

| Token                 | 值   | 用途                     |
| --------------------- | ---- | ------------------------ |
| `--theme-spacing-xs`  | 4px  | 紧密元素间距             |
| `--theme-spacing-sm`  | 8px  | 标签间距、图标间隙       |
| `--theme-spacing-md`  | 12px | 卡片内 padding、模块间距 |
| `--theme-spacing-lg`  | 16px | 面板 padding、主区块间距 |
| `--theme-spacing-xl`  | 24px | 大段间隔                 |
| `--theme-spacing-2xl` | 32px | 页面级间距               |

### 3.2 模块间距

| 模块                  | 内部 gap       | 外部 margin/padding        |
| --------------------- | -------------- | -------------------------- |
| 面板根容器            | `gap: 12-14px` | `padding: 16px` (Modal 内) |
| Section 区块          | `gap: 8-10px`  | 上下 `padding: 10-12px`    |
| 列表项                | `gap: 3-6px`   | `padding: 7-10px`          |
| 卡片（NPC/装备/技能） | `gap: 8-10px`  | `padding: 10px`            |
| Tab 按钮              | `gap: 6px`     | `padding: 7-10px`          |

---

## 4. 组件样式规范

### 4.1 按钮

遵循已定义的 `AppButton.vue` 四种变体：

| 变体          | 背景              | 文字色       | 边框                  | hover              |
| ------------- | ----------------- | ------------ | --------------------- | ------------------ |
| **primary**   | `--theme-primary` | primary-text | primary               | `brightness(1.1)`  |
| **secondary** | `--theme-card-bg` | primary      | `--theme-card-border` | bg → surface-muted |
| **danger**    | `--theme-error`   | `#fff`       | error                 | `brightness(1.1)`  |
| **ghost**     | transparent       | secondary    | transparent           | bg → hover         |

**自定义按钮（不在 AppButton 范围内的）：**

- 圆角：`var(--theme-radius-sm)`（4px）
- 过渡：`var(--theme-transition-fast)`（0.15s ease）
- hover: 背景色变化 + 文字色变化，禁止 scale 变换
- 触摸目标：≥ 36px 高度

### 4.2 卡片 — 统一外壳

所有**信息面板卡片**（概述卡片、物品详情、角色详情、系统卡片）共享以下规则：

| 属性            | 值                                   |
| --------------- | ------------------------------------ |
| `background`    | `var(--theme-card-bg)`               |
| `border`        | `1px solid var(--theme-card-border)` |
| `border-radius` | `var(--theme-radius-md)` (6px)       |
| `box-shadow`    | 叠纸阴影（见下）                     |
| 内部 padding    | `10-16px`（根据上下文）              |

**叠纸阴影（`--paper-stack`）：**

```css
--paper-stack:
  0 1px 0 0 color-mix(in srgb, var(--theme-card-border) 40%, transparent),
  0 4px 12px rgba(0, 0, 0, 0.08);
```

**品质色点 + 名字着色（项目统一方案）：** 物品/装备/角色列表项在名字前放一个品质色圆点（`8px` 圆形，`background: qualityVar(...)`），名字本身着品质色。**禁止 `border-left: 3px solid` 品质色左边条。**

**品质光晕：** 详情面板通过 CSS 自定义属性 `--item-detail-glow` 传递品质色，在 `.d-header` 底部用 `box-shadow` 实现微弱光晕。

**选中态：** 选中卡片使用 8% 染底（`color-mix(in srgb, var(--theme-primary) 8%, var(--theme-card-bg))`）+ `box-shadow: 0 0 0 1px var(--theme-color-primary)` 环绕光晕环。

### 4.3 导航 Tab

**下划线式 Tab（推荐用于详情面板）：**

- 背景：`transparent`
- 未选中：`color: var(--theme-text-muted)`，底部透明线
- 选中：`color: var(--theme-text-primary)`，`border-bottom: 2px solid var(--theme-primary)`
- 字体：`var(--theme-font-title)`，`letter-spacing: 0.03em`
- Tab 之间 `gap: 0`，底部边框线连续

**分段按钮式 Tab（推荐用于主类别切换，如背包/装备/技能）：**

- 外层容器：`background: var(--theme-surface-muted)` + `border-radius: var(--theme-radius-md)` + `padding: 4px`
- 未选中按钮：`background: transparent` + `color: var(--theme-text-secondary)`
- 选中按钮：`background: var(--theme-card-bg)` + `color: var(--theme-text-primary)` + `font-weight: 600` + `box-shadow: var(--theme-shadow-sm)`
- hover：`background: var(--theme-tab-hover-bg)` + `color: var(--theme-text-primary)`

### 4.4 面板（Panel）

**信息页面板（Modal 内打开）：**

- Master-Detail 两栏布局：左栏 `18rem`（列表）+ `gap: 16px` + 右栏 `flex:1`（详情）
- 左栏列表：卡片背景 + `box-shadow: var(--paper-stack)`
- 右栏详情：同上 + Section 标题用 `::after` 渐变装饰线

**侧边面板（ScenePanel / StatusHUD）：**

- 背景：`var(--theme-content-bg)`
- 分隔：`border-right` 或 `border-left: 1px solid var(--theme-card-border)`

### 4.5 Modal 对话框

| 属性            | 值                                                       |
| --------------- | -------------------------------------------------------- |
| `background`    | `var(--theme-overlay-bg)` + `backdrop-filter: blur(4px)` |
| `border-radius` | `var(--theme-radius-xl)` (12px)                          |
| `box-shadow`    | `var(--theme-shadow-lg)`                                 |
| 关闭按钮        | × 字符，hover 变色                                       |
| Esc 关闭        | 必须支持                                                 |

### 4.6 系统通知条 / 折叠卡片

- 折叠态通知条：窄条 + 名字前品质色点 + 右箭头 `▶`（不使用品质色左边框）
- 展开态：完整卡片（参考 cards-shared.css）
- 过渡：卡片展开用 `<Transition>` 内的 `v-if`

---

## 5. 装饰规范

### 5.1 Section 标题装饰线

块级 section 标题（如"效果""描述""基础信息"）使用 `::after` 伪元素画渐变装饰线：

```css
.d-label::after {
  content: '';
  flex: 1;
  height: 1px;
  background: linear-gradient(to right, var(--theme-card-border), transparent);
}
```

标题本身设置 `display: flex; align-items: center; gap: 6px;` 使装饰线填充剩余空间。

### 5.2 空态

空态不使用纯文字"暂无数据"，统一为：

```html
<div class="empty-tab">
  <!-- ::before 伪元素渲染装饰分隔符 -->
  暂无物品 / 暂无角色 / 书页尚空…
</div>
```

CSS：

```css
.empty-tab {
  padding: 32px 0;
  text-align: center;
  color: var(--theme-text-muted);
  font-size: 0.8125rem;
  font-style: italic;
}
.empty-tab::before {
  content: '—';
  display: block;
  margin-bottom: 8px;
  font-size: 1.25rem;
  opacity: 0.3;
}
```

### 5.3 品质色使用

所有与物品/角色/装备品质相关的颜色统一通过 `quality-colors.ts` 的 `qualityVar()` 获取：

```ts
import { qualityVar } from '../../lib/quality-colors'
// 用法：内联 style 绑定
:style="{ color: qualityVar(item.rarity) }"        // 名字着色
:style="{ background: qualityVar(item.rarity) }"   // 品质色点
```

**表达形式统一为"色点 + 名字着色"**，禁止品质色左边条。**禁止在组件中硬编码品质色 hex。**

---

## 6. 过渡与动画

> 📌 **2026-11-16 动效 v1**：时长与缓动收进 `themes/variables.css` 的 `--motion-*` token，
> 本节数值即 token 取值；旧名 `--theme-transition-fast` / `--theme-transition-normal`
> 保留（200+ 处引用），改由新 token 组成 —— 时长不变，缓动由 `ease` 换成 standard 曲线。
> 写新动效一律引用 token，不写裸秒数。

### 6.0 Token 与编排守则

| Token                       | 值                              | 用途                                     |
| --------------------------- | ------------------------------- | ---------------------------------------- |
| `--motion-ease-standard`    | `cubic-bezier(0.2, 0, 0, 1)`    | 状态切换：hover / 选中 / 展开 / 数值变化 |
| `--motion-ease-enter`       | `cubic-bezier(0.16, 1, 0.3, 1)` | 入场：迅速到位、长尾落定                 |
| `--motion-ease-exit`        | `cubic-bezier(0.4, 0, 1, 1)`    | 离场：起步缓、加速离开                   |
| `--motion-duration-instant` | `90ms`                          | 即将被替换的旧内容一瞬淡出               |
| `--motion-duration-fast`    | `150ms`                         | hover、按钮、一切离场                    |
| `--motion-duration-base`    | `240ms`                         | 淡入、数值条、状态色                     |
| `--motion-duration-slow`    | `360ms`                         | 入场位移、弹窗面板、交错入场的每一项     |
| `--motion-duration-page`    | `420ms`                         | 顶层页面入场                             |
| `--motion-stagger-step`     | `36ms`                          | 交错入场每一级的间隔                     |

1. **只动 opacity / transform**（§1 禁令）。数值条用 `translateX`，描线用 `scaleX`。
2. **离场比入场短**：入场 = enter 缓动 + slow/page；离场 = exit 缓动 + fast。
3. **由交互或状态变化触发**，不做常驻循环的装饰动画（加载指示除外）。
   > 📌 **2026-11-16 修正（特效层，实验分支 `effects-experiment`）**：本条增设一个有记录的例外 ——
   > 特效闸门打开时，每个招牌主题**至多一个**超慢环境循环（obsidian 刻度环 600s 一圈、ocean 焦散慢漂、
   > misty-lilac 极光带约 140s 往返），其余特效一律一次性。闸门关着时本条照旧成立。详见 §6.4。
4. **嵌套过渡**：Vue 只读 `<Transition>` **根元素**的时长判断何时结束 —— 根的时长必须
   不短于子元素，否则子元素会被半路摘掉 `*-active` 类、当场跳到终态。
5. **一次性入场动画用 `backwards` 填充**，不用 `both`：`both` 会把终帧 `transform` 永久钉在
   元素上，盖掉主题给它的位移，并让它常驻一个层叠上下文。
6. 全局关键帧写在 `styles/transitions.css`（任何组件可直接引用）；组件 scoped 块里声明的
   关键帧会被按组件改名，只能本组件用。

### 6.1 微交互

| 场景           | 时长 / 缓动                          | 效果                                                                      |
| -------------- | ------------------------------------ | ------------------------------------------------------------------------- |
| 按钮 hover     | fast · standard                      | 背景色/边框色过渡                                                         |
| Tab 切换       | fast · standard                      | 颜色 + 下划线过渡                                                         |
| 卡片展开/折叠  | base · standard                      | `grid-template-rows: 0fr→1fr` + opacity（禁止 max-height 过渡）           |
| 通知条 ⇄ 卡片  | 旧的 instant 淡出；新的 slow · enter | `<Transition name="card-unfold" mode="out-in">`，自顶部 scaleY(0.96) 展开 |
| 消息入场       | slow · enter                         | opacity + translateY(12px)                                                |
| 资源条数值变化 | base · standard                      | 填充层 `translateX`；下降时同色残影停留 320ms 后 640ms 追上（只读不改数） |
| 提示（Toast）  | 入场 slow · enter；离场 fast · exit  | 右侧滑入 + 轻微放大；其余提示 FLIP 补位；底部细线显示剩余时间，悬停时停住 |
| 数值滚动       | 480ms · ease-out cubic               | 金币 / 命运点 / 资源条读数滚到新值，期间按涨跌短暂染 success / error 色   |

> 📌 **数值滚动与「一个真相来源」**（PRODUCT.md，2026-11-16 主人裁定可做）：只改**显示**、从不改
> 数据 —— 终点恒等于源值，挂载时不滚，非整数不插值，减动效下直接到位。统一走
> `composables/useTweenedNumber.ts`，别在组件里各写一个计时器。

### 6.2 面板与页面切换

| 场景         | 过渡                                                | 说明                                                                            |
| ------------ | --------------------------------------------------- | ------------------------------------------------------------------------------- |
| 顶层页面     | `<transition name="view" mode="out-in">`（App.vue） | 离场 fast 淡出 + 上提 4px；入场 page · enter 自下 10px 落定                     |
| 页面尚未载入 | `shared/ViewLoading.vue`                            | 前 200ms 不显示；失败给「重试」；离场瞬时。配合 `lib/view-loader.ts` 的空闲预取 |
| Modal        | `<Transition name="modal">`（AppModal）             | 遮罩淡入；面板自下 12px、scale(0.98) 升起落定                                   |
| 设置页分区   | `section-fade` + 分区根的 `.motion-stagger`         | 分区整体只淡入，标题 / 说明 / 各卡片依次升起                                    |
| 列表首次出现 | 容器加 `.motion-stagger`（styles/transitions.css）  | 直接子元素依次升起，间隔 `--motion-stagger-step`，排到第 12 个为止              |

### 6.3 prefers-reduced-motion

全局已设置 `@media (prefers-reduced-motion: reduce)` 禁用所有动画。所有自定义动画必须配合此媒体查询。

### 6.4 特效层（2026-11-16，实验分支）

> 📌 分支 `effects-experiment`，**尚未在浏览器或真机上验证观感与性能**。本节是该分支的约定，
> 合并前若取舍有变，在此加注，不改写原文。

**闸门。** 特效层整体挂在 `<html data-fx="on">` 上。属性只在设置「界面特效」（`visualEffects`，
外观主题分区）打开**且**不处于减动效（系统偏好 ∪ 应用内开关）时存在；判定与写入唯一在
`lib/fx-gate.ts`（`syncFxGate` 由 App.vue 的 watch 调用，组件用 `useFxEnabled()`）。
📌 `visualEffects` 在本实验分支**默认开**，便于走查；合并前默认值由主人裁定。

1. 一切特效 CSS 写在 `:root[data-fx='on']` 之下；特效组件一律 `v-if` 在闸门上。关掉特效或开减动效 =
   今天的界面：没有属性、没有监听、没有多出的 DOM。
2. 特效住在 `components/fx/*` 的**叶子覆盖层**里：`aria-hidden="true"`、`pointer-events: none`，
   基类 `.fx-overlay` 见 `styles/fx-core.css`。**不写进主题样式表，不借主题的伪元素**，不改别人组件的结构。
   例外只有三处正文流内件（`game/NarrativeParagraph.vue`、`game/TurnSeal.vue`、`shared/FxFrameTrace.vue`）
   与箔光指令（`lib/fx-foil.ts` 往宿主追加一个子节点、样式表由它按需注入）。
3. **永不逐帧往 html / body 写 CSS 变量**（整棵树样式失效）。指针坐标只写在特效元素自己身上；
   全应用至多一个 `pointermove` 监听（`lib/fx-pointer.ts`），帧经 `lib/fx-ticker.ts` 合并，指针不动零 rAF。
4. 「偶发」效果走 `scheduleOccasional`：页面隐藏或闸门关闭时跳过本次、不补发。
5. 游戏状态投影（时段 / 天气 / 战斗）由 `useFxGameState` 写 `data-fx-daypart|weather|combat`，
   全应用只有 `FxGameLayer` 调它一次。

**十四项特效。** 指针光泽；偶发闪光（40–90s，crimson 不播）；底盘视差；主题招牌（见下表）；
流式正文墨迹洇开；名字初次登场下划线（只活在本次会话）；回合印记；资源条回升；
传说 / 神话 / 唯一卡片箔光；物品飞入背包图标；时段与天气氛围；战斗暗角与接缝染色；弹窗描框入场。

**主题招牌。**

| 主题        | 招牌                             | 循环                     | 底盘视差 |
| ----------- | -------------------------------- | ------------------------ | -------- |
| obsidian    | 顶栏刻度环 + 指针每回合走 6°     | 刻度环 600s 一圈（唯一） | 有       |
| bronze      | 顶栏擒纵轮每回合走一齿（略回弹） | 无                       | 无       |
| ocean       | 左右侧条焦散                     | 焦散慢漂（唯一）         | 无       |
| misty-lilac | 顶带极光                         | 极光约 140s 往返（唯一） | 有       |
| forest      | 偶发一颗凝露沿侧条滑下           | 无                       | 无       |
| ivory       | 偶发一缕金线亮过                 | 无                       | 无       |
| crimson     | 无（DESIGN.md 明令不做氛围动画） | 无                       | 无       |
| sakura      | 无（本轮不做）                   | 无                       | 无       |
| parchment   | 无（本轮不做）                   | 无                       | 无       |
| indigo      | 无（本轮不做）                   | 无                       | 无       |
| wanxiang    | 游戏页两侧的地图与天气           | 两栏共用特效帧源         | 无       |

招牌只住在左右侧条或顶栏带，**绝不**垫在中间正文阅读栏背后。通用招牌表在 `lib/fx-theme-signature.ts`。

**「动态」主题（2026-12-26）。** 游戏页的 `useWanxiang` 从当前楼层读取地点、时间和天气。天气变量为空时，读取当前分支最近一次叙事的时地报告，旧存档也可从正文前的 `<tp>` 取值。旅行后没有当地报告时不沿用出发地天气。侧栏复用当前内容包的地图和地块轮廓，缺图时显示罗盘。`FxWanxiangWeather.vue` 通过 `fx-ticker` 只绘制可见的侧栏。关闭特效后保留静态地图、配色与表针。

**强度（2026-11-16 浏览器走查后上调）。** 首版在深色 obsidian 上黄昏染色与雨丝几乎看不出，按下表定值：

| 特效                        | 取值                                                        |
| --------------------------- | ----------------------------------------------------------- |
| 时段染色                    | 黎明 / 黄昏 alpha 约 0.08，夜晚约 0.09；4s opacity 交叉淡入 |
| 雨丝                        | 整层 opacity 约 0.135（首版 0.09 的 1.5 倍）                |
| 雾                          | 边缘纱 4%–6% 主题次级文字色                                 |
| 战斗暗角                    | opacity 0.35（未调）                                        |
| 顶栏纹饰（刻度环 / 擒纵轮） | 环与刻度描边约 28%，指针与齿约 45%                          |
| 指针光泽                    | puck 峰值约 0.15，描边环约 30%                              |
| 主题氛围（侧条 / 顶带）     | ≤ 0.08                                                      |

时段染色、雾与雨丝都用同一张 25% | 50% | 25% 横向遮罩抠掉中间阅读栏（雾的上下边带也不例外），
在任何主题下正文栏背后都没有氛围层。

**相对 §6.0 / §1 的登记例外**（除此之外仍只动 opacity / transform）：

| 例外                                | 范围与理由                                                                                  |
| ----------------------------------- | ------------------------------------------------------------------------------------------- |
| 招牌主题各至多一个超慢循环          | 见上表；修正 §6.0 第 3 条，其余特效一律一次性                                               |
| 墨迹洇开过渡 `filter: blur()`       | 只作用于流式正文短暂存活的片段 span（同时至多 48 个），强度 2px；整段与整块浮现只动 opacity |
| 名字下划线过渡 `background-size`    | 一次性描线；不是布局属性                                                                    |
| 战斗接缝过渡 `border-color`         | 进出战斗各一次；不是布局属性                                                                |
| 角色登场遮罩动画 `mask-position`    | 📌 2026-11-19 增补，见表后说明                                                              |
| 氛围层在 `.game-page-layout` 内 z 2 | 侧栏底色不透明，垫在 z -1 会被整个盖住；染色、雾与雨都遮掉中间阅读栏                        |
| 光泽 / 闪光层 z 1500                | 压在弹窗之上（弹窗里也有光泽），提示条之下                                                  |
| 战斗暗角 z 1002                     | 战斗遮罩 1000、其收起 / 返回按钮 1001 之上                                                  |
| 箔光样式由 `lib/fx-foil.ts` 注入    | 指令按需注入一次，规则同样挂在 `:root[data-fx='on']` 下                                     |

> 📌 **2026-11-19 增补（交互式推进，分支 `feat/interactive-progression`，未真机验证）**：
> `game/CharacterEntrance.vue`（直出正文逐节演出里新角色首次登场的立绘或名字题签）用一条上实下虚的
> 渐变遮罩自上而下扫过，同时淡入透明度，动画属性是 `mask-position` 加 `opacity`，不在 §6.0 第 1 条
> 「只动 opacity / transform」之内。理由：主人要的是「被画出来」式浮现，不要旋转、发光或弹跳，
> 只靠位移与透明度做不出自上而下显形；遮罩位置不是布局属性，不触发重排。范围：每个登场格只播一次
> （立牌约 1000ms，题签 700ms），只在新放出的节且特效闸门打开时播；闸门关、减动效或已读过的节一律静态
> 显示，`prefers-reduced-motion` 下撤掉遮罩与动画。与本节第 1、2 条的差异：该组件不在 `components/fx/*`，
> 动画样式也不挂在 `:root[data-fx='on']` 下，而是由组件经 `useFxEnabled()` 决定是否加 `is-drawing` 类；
> 闸门关时不加类，DOM 与静态显示相同。设计见
> [交互式推进设计](planning/2026-11-19-interactive-progression-design.md)。

> 📌 **2026-11-23 增补（行动面板样式，未真机验证）**：`game/ActionPanel.vue` 的五种收起样式
> （`game/action-panel/ActionStyle*.vue`，另有资源条 `ActionGauge.vue`）各带一段一次性入场，与
> `CharacterEntrance` 同样由组件自己决定播不播，但**不新增任何属性例外**：关键帧只动 `opacity` / `transform`
> （招式箭与资源条用 `scaleX`，行与数字用位移 / 缩放加淡入），`backwards` 填充，时长缓动取 `--motion-*`。
> 对决条约 600ms（箭画出 → 目标行升起 → 结论印落定）；血条残影约 960ms（下降段先被同色盖片挡住，停 320ms
> 后 640ms 收拢露出残影，即 §6.1「资源条数值变化」的同一节拍；回升段 `scaleX` 长出）；战报行各行依次淡入右移 4px
> （间隔 140ms，只排前 8 行）；跳字舞台约 870ms（数字自下升起放大落定，暴击自 1.25 倍压回，
> 失手只淡入）；打出的牌约 780ms（目标小牌最后一张落定）。以上是最长一段动画（延迟 + 时长），各样式的 `entranceMs` 再留约 60ms 余量（跳字 930ms、打牌 840ms，由 `tests/ui/lib/action-panel-styles.test.ts` 按 token 现算校验）。触发：`ActionPanel` 的 `entrance` prop 只在挂载时读一次，由
> `BeautifiedNarrative` 在 once 档生效时传入（`reveal === 'once'` 且 `onceActive`，`effectiveReveal` 先过特效闸门
> `useFxEnabled()`），所以闸门关、减动效、历史消息与重渲染一律静态；过了样式的 `entranceMs` 定时撤掉
> `is-entering` 类（不等 animationend），换样式立即撤。各组件另写 `prefers-reduced-motion` 与
> `:root[data-reduced-motion='true']` 兜底。面板不再叠 `fx-ink-block`（两段动画会互相覆盖）。展开体的淡入只在玩家
> 亲手点开时播（§6.1「卡片展开/折叠」口径），`defaultOpen` 的初始展开不播。关键帧写在各样式组件的 scoped 块里
> （§6.0 第 6 条），共用静态类 `action-panel-base.css` 不写动画。
>
> 📌 **2026-11-25 更正（`chore/ui-cleanup-batch`）**：上一条「各组件另写减动效兜底」只对五个 `ActionStyle*.vue`
> 仍成立；`ActionPanel.vue` 展开体那两条 `animation: none`（`@media` 与 `data-reduced-motion` 各一）已删 ——
> 它是 `backwards` 填充，`themes/variables.css` 的全局减动效规则（时长与延迟压到 0.01ms、只跑一轮）瞬间跑完即回到
> 静态，与 `animation: none` 观感一致，且全局规则两种减动效来源都管。同批删掉的还有其他组件里被全局规则**完全覆盖**的
> `animation: none`：无填充或 `backwards` 填充的循环转圈 / 呼吸 / 骨架闪烁与一次性入场（`ChatFlow` 两处转圈、
> `CombatMessageFlow`、`SceneImageSegment`、`StageControls`、`StagedNarrative`、`StateEditorPanel`、`PlotOutlinePreview`），
> 以及 `fx/FxThemeAmbient`、`fx/FxTurnOrnament` 的兜底（减动效下闸门已关，`styles/fx-core.css` 的安全网再把整层
> `display: none`）。**仍保留**、写新规则时照此判断：①动画是 `both` / `forwards` 填充 —— 全局规则会把终帧
> `transform` 永久钉住（§6.0 第 5 条），只有 `animation: none` 才撤得掉（`ChatFlow` 的 `.bubble-row`、首页入场）；
> ②同一条规则里还改了别的属性（`opacity`、`mask-image`、`transform` 等，如 `CgGalleryPanel`、`CharacterEntrance`、
> `SideToolbar`、`AssetImportStrip`）；③`settings/agent/agent-chrome.css` 的那条随文件头「原样搬来、三件同进同出」约定保留。
>
> 📌 **2026-11-25 增补（`refactor/action-style-shared-views`）**：行动面板的「通用」与「名册」收起视图抽成两个共用
> 组件 `game/action-panel/ActionViewGeneric.vue`（对决条 / 血条残影 / 跳字舞台）与 `ActionViewRoster.vue`
> （对决条 / 跳字舞台 / 打出的牌；单位读数走插槽），DOM 类名与入场动画不变。🔴 共用组件渲染的元素不带样式组件的
> scoped 属性，样式组件给它们写的规则（含入场的 `.is-entering …`）一律包 `:deep()`；@keyframes 仍留在样式组件里
> （§6.0 第 6 条）。交错的上限与步长只出自 `game/action-panel/entrance-timing.ts`（`STAGGER_INDEX_MAX`、
> `STAGGER_STEP_MS` = `--motion-stagger-step`、战报行的 `BATTLELOG_STAGGER_LINES`），`BeautifiedNarrative` 算撤类名
> 时机也引它；常量与 token 同值由 `tests/ui/lib/action-panel-styles.test.ts` 断言。

**层级表。**

| 层                                   | z-index | 所在层叠上下文                       |
| ------------------------------------ | ------- | ------------------------------------ |
| 底盘视差 / 主题氛围（`--fx-z-back`） | -1      | `.game-page-layout`（fx 下 isolate） |
| 主题强制的游戏页内容                 | 1       | `.game-page-layout`                  |
| 时段 / 天气氛围                      | 2       | `.game-page-layout`                  |
| 物品飞入（`--fx-z-front`）           | 900     | 根                                   |
| AppModal / 战斗遮罩                  | 1000    | 根                                   |
| 战斗遮罩的收起 / 返回按钮            | 1001    | 根                                   |
| 战斗暗角                             | 1002    | 根（Teleport 到 body）               |
| 指针光泽 / 偶发闪光                  | 1500    | 根                                   |
| Toast                                | 2000    | 根                                   |

---

## 7. 数据展示模式

### 7.1 Master-Detail 布局

信息页（背包、角色列表）统一使用 Master-Detail：

- **左栏（Master）:** `width: 18rem`，列表/卡片区，可滚动
- **右栏（Detail）:** `flex: 1`，选中项详情，可滚动
- 两栏间距：`gap: 16px`

### 7.2 KV 信息网格

属性信息使用 grid 布局：

```css
.ov-info-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 2px 14px;
}
```

每个 KV 行：`display: flex; justify-content: space-between`，左侧标签 `color: --theme-text-muted`，右侧值 `color: --theme-text-primary`。

### 7.3 装备/技能列表

每项用独立卡片：`padding: 10px` + `border: 1px solid var(--theme-card-border)` + 名字前品质色点 + 效果行用虚线分隔。

---

## 7.4 字体：设置严格压过主题（2026-08-05 定案）

> 本节此前是「已知问题 · 未修复」，记着两个待拍板的方案。**主人已拍板：走方案 A
> 的严格版，并把三档单选拆成正文 / 标题两格独立设置。**

### 规则

**字体由设置页「外观主题」分区的两格决定，主题一律不参与。**

| 设置项       | 写的变量             | 出厂默认              | 影响面                                           |
| ------------ | -------------------- | --------------------- | ------------------------------------------------ |
| **正文字体** | `--theme-font-body`  | 无衬线 (Noto Sans SC) | UI 标签、表单、列表、说明文字                    |
| **标题字体** | `--theme-font-title` | 衬线 (Noto Serif SC)  | 分区标题、叙事正文、角色名、物品名（111 处引用） |

`--theme-font-display`（Cinzel）**不可配置** —— 它是纯装饰拉丁字体，没有中文字形，
只服务英文副标/章节数字。

### 三条硬约束

1. **主题 CSS 里不许出现 `--theme-font-*` 声明。** 唯一允许的地方是
   `themes/variables.css` 的 `:root`（没有 JS 时的兜底）。闸门：`themes/theme-fonts.test.ts`
   逐文件扫描，注释里提这个名字可以，写成声明就红。
2. **`initFonts()` 必须在挂载前跑**（`main.ts`，紧跟 `init()` / `initFontSize()`）。
   它把两格写成 `<html>` 的**内联变量** —— 内联压得过任何 `[data-theme]` 规则，
   「设置说了算」就是靠这个强制的。
3. **默认值也要写内联变量**，不能因为「等于默认」就跳过。跳过等于在默认档上把
   决定权又交还给主题。

### 修掉的三处（症状全都不在改动处）

1. `setFonts()` 往 `fated-poem-fonts` **写了却没有任何读取点** —— 刷新后 ref 重置、
   DOM 无内联覆盖，字体退回主题说了算，而下拉框仍显示用户选的值。补 `initFonts()`。
2. `parchment` / `ivory` 把 `--theme-font-body` 定义成衬线 —— 换主题悄悄改掉正文字体。
   已从主题 CSS 移除（`misty-lilac` 那两行只是原样重复 `:root`，一并删掉，
   留着会诱使人以为「主题可以定字体」）。
3. `mixed` 档写的是 `'Noto Sans SC', 'Noto Serif SC', sans-serif` —— 一条字体栈，
   有中文字形的字符全部命中第一个，**渲染出来和 `sans` 一模一样**。三个选项实际只有
   两种结果。拆成两格后这一档自然消失。

### 字体从哪来 —— 自托管，零外部请求（2026-08-05）

2026-08-05 之前，字体与图标从两个 CDN **运行时加载**（`fonts.googleapis.com` 与
`cdnjs.cloudflare.com`）。现已全部自托管，`index.html` 里**一条外链都不剩**。

| 资源                                       | 包                              | 许可                                 |
| ------------------------------------------ | ------------------------------- | ------------------------------------ |
| Noto Sans SC / Noto Serif SC / Cinzel      | `@fontsource-variable/*`        | SIL OFL 1.1                          |
| Font Awesome Free 6.7.2（solid + regular） | `@fortawesome/fontawesome-free` | 图标 CC BY 4.0 · 字体 OFL · 代码 MIT |

**为什么必须改**：CDN 失败时**没有任何报错** —— `font-display: swap` 安静地落到系统字体，
图标退化成方框，而设置页仍显示「衬线」。`fonts.googleapis.com` 在中国大陆长期不可达，
对一款中文游戏来说，这意味着相当一部分玩家从来没见过设计里那套字体。§1「玄墨基调」
写着「暖色由强调色**与字体**承载」，而那一半此前是挂在一条会静默失效的外链上的。

**用变量字体而不是逐字重静态包**：静态包 4 字重 × 2 中文族约 34MB，变量包一共 10.6MB
覆盖 100–900 全区间。两者都保留 Google 的 unicode-range 切片（每族 101 个子集），
浏览器只下载正文用到的那几片。

🔴 **族名带 `Variable` 后缀**（`'Noto Sans SC Variable'`）。写成不带后缀的名字不会报错，
只会安静地退回系统字体 —— 与它替掉的那个 bug 一模一样的失败形态。闸门：
`tests/theme-fonts-invariant.test.ts` 逐条断言第一顺位必须带后缀。

🔴 **署名是许可义务，不是装饰**：Font Awesome 图标按 CC BY 4.0 授权，要求署名可见 ——
写在设置页「关于」分区，删之前先读 `THIRD-PARTY-NOTICES.md`。许可证全文随 `dist` 分发在
`/licenses/`（`public/licenses/` 被 Vite 逐字复制）。

🔴 **CSS 里那批专有系统字体不能打包**（Monaco / Menlo / Consolas / Courier New /
Palatino Linotype / KaiTi / STKaiti）。它们只是兜底：本应用从不下载，用户机器上有就用。
**按名字引用不是分发**，把 `.ttf` 放进仓库才是侵权。这条边界别越过去。

闸门：`tests/no-external-assets.test.ts`（无外链 / 只引用到的 FA 分册 / 许可证与署名齐全）。

### 旧设置怎么迁

旧的三档只影响正文，从没碰过 `--theme-font-title`。所以**照用户实际看到的样子迁**：
`'serif'` → 正文衬线；`'sans'` / `'mixed'` → 正文无衬线；标题一律取默认衬线。
迁移只在两个新键都没设过时发生（`theme-store.fonts.test.ts` 钉住）。

---

## 8. 检查清单

每个新页面/组件交付前应确认：

- [ ] 所有颜色来自 CSS 变量，无硬编码 hex（primary 底上文字用 `--theme-primary-text`，不用 `#fff`）
- [ ] 没有引用不存在的 token（`--theme-border` / `--theme-bg-primary` 等）
- [ ] 没有 >1px 的彩色侧边条（border-left/right），品质用色点 + 名字着色
- [ ] 没有渐变文字（`background-clip: text`）
- [ ] 过渡不使用布局属性（width/height/max-height/padding）
- [ ] 时长与缓动取 `--motion-*` token（§6.0），离场比入场短，一次性入场动画用 `backwards` 填充
- [ ] 叙事/标题文字使用 `var(--theme-font-title)`（Noto Serif SC）
- [ ] 间距使用 `--theme-spacing-*` 变量
- [ ] 卡片使用 `--paper-stack` 阴影或等效纸叠效果
- [ ] 空态有装饰符 + 斜体说明文字
- [ ] Section 标题有 `::after` 渐变装饰线
- [ ] 品质相关颜色通过 `qualityVar()` 获取
- [ ] 按钮 hover/active 有过渡动画
- [ ] 可折叠区域使用 `<Transition>` 包裹
- [ ] `prefers-reduced-motion` 已考虑
- [ ] 触摸目标高度 ≥ 36px（桌面端最低要求）
- [ ] 交互元素有 `role` / `aria-label` / 键盘事件（如适用）
