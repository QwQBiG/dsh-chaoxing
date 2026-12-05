# 架构

**中文** ｜ [English](ARCHITECTURE.en.md)

七层？不。四层，单向依赖，每一层都能单独测。

```
index.js            注册面：工具 schema、/chaoxing 命令、Config
  ↓
lib/report.mjs      给人/给模型看的文字（纯函数，输入结果对象，输出字符串）
lib/session.mjs     编排：读 → 解码 → 计划 → 落地 → 校验
  ↓
lib/browser.mjs     CDP：起浏览器、attach、遍历 frame、派发点击与输入
lib/page-scripts.mjs  注入页面里跑的函数（自包含，不 require 任何东西）
  ↓
lib/guard.mjs       闸门：计划审计、回读比对（纯函数）
lib/format.mjs      题型码、答案格式归一化与校验（纯函数）
lib/model.mjs       题干归一化、选题身份、SimHash（纯函数）
lib/paths.mjs       所有落盘路径
lib/images.mjs      题干图片：下载 + 按 URL 内容寻址缓存（`downloadImages`）
lib/verdicts.mjs    裁决缓存：同题干复用上次决定（`useVerdictCache`）
lib/cdp.mjs         DevTools socket 的最小封装
lib/host.mjs        从 Host 安装目录解析 Harness 自带包
```

依赖只向下，不向上：`lib/` 里任何文件都不许 import `index.js`、`tools/`、`test/`（`test/layering.test.mjs` 盯着这条）。
`index.js` 只做接线，不放文案（同一个测试也盯着）。

## 为什么这么切

| 切法 | 解决的问题 |
|---|---|
| 文案搬进 `lib/report.mjs` | 用户真正看到的就是这些字，之前埋在注册闭包里，只能靠伪造 ctx 才能测；现在是纯函数，直接断言字符串 |
| 闸门（`guard.mjs`）与落地（`session.mjs`）分开 | 拒绝执行的全部理由都能在无浏览器的情况下复现：qid 不存在、格式非法、题型不符、题干变了 |
| 路径集中（`paths.mjs`） | 浏览器配置目录和字形缓存是两回事，一个被清另一个不能跟着没；Chrome 与 Edge 必须各用各的登录态 |
| 页面脚本自包含（`page-scripts.mjs`） | 函数被 `toString()` 注进页面执行，所以不能引用外部变量——这条约束写进文件头，避免有人加 import 后静默失效 |

## 数据流

```
chaoxing_read
  session.read() → pageExtract（每个 frame 跑一遍）→ 取题目最多的 frame
  → glyph 解码（字形图片 + 缓存）→ questions[]

chaoxing_fill
  ensureRead() → auditPlan（纯）→ pagePlanFill（算出点击/输入差集）
  → 逐个 rect/focus + 点击/insertText → pageVerify（回读）→ diffVerify（纯）→ verdict
```

判定的三个词：`refused`（闸门拒绝，零点击）、`filled`（填了没校验）、`verified` / `drifted`（回读结果）。

## 平台

| 平台 | 浏览器发现 | 配置目录 | 状态 |
|---|---|---|---|
| Windows | Edge / Chrome 的安装路径 + `browserExe` 显式指定 | `%USERPROFILE%\.dsh\chaoxing` | 实测 |
| macOS | `/Applications/*.app/Contents/MacOS/*`（Edge、Chrome、Chromium）+ `browserExe` | `~/.dsh/chaoxing` | 路径已覆盖、有测试，未在真机跑过 |
| Linux | `/usr/bin`、`/snap/bin`、`/opt/microsoft` | `~/.dsh/chaoxing` | 路径已覆盖、有测试，未在真机跑过 |

`lib/host.mjs` 用 `process.resourcesPath` 找宿主包，这个 API 三端一致；找不到就返回 null，插件仍然能起来（只是设置页没有表单）。

## 可移植边界（为移动端留的口子）

纯核心 = `format.mjs` / `guard.mjs` / `model.mjs` / `report.mjs` / `paths.mjs`：不碰浏览器、不碰 CDP、不发请求。
`test/layering.test.mjs` 有一条守卫盯着这条边界。

一个非桌面宿主（比如 WebView 里的移动端）要复用的正是这条线：

```
        ┌── 桌面适配器：session.mjs → browser.mjs(CDP) → page-scripts.mjs
宿主 ───┤
        └── 移动适配器：自己读 DOM（page-scripts.mjs 可直接复用，纯 DOM 操作）
                        → 同一套 guard/format/model → 同一套 report 文案
```

`page-scripts.mjs` 里的函数不依赖 CDP，只依赖 DOM 和 `window`；换宿主时注入方式不同，函数体不用改。
真正需要重写的只有"怎么把计划变成动作"：桌面是 `Input.dispatchMouseEvent`，WebView 是合成事件或直接调页面自己的点击处理。

## 一套流程，两个表面

作业页（`mooc-ans/work/dowork`）和考试页（`exam-ans/…/exam/preview`）**不是两条流水线**，是同一条流程加一组 DOM 适配器。分层上，"读→计划→落地→校验→停在提交前"只有一份实现；差异全部落在最底层的抽取器与写入器里：

| 环节 | 共用 | 表面差异（只在适配器里） |
|---|---|---|
| 抽取 | 遍历 frame、按 qid 去重、题干归一化 | 选项容器 `div.answerBg`；答案键 `span.num_option[data]`（考试页选项按人打乱）；题型 `input[name="type<qid>"]`；空数 `blankNum<qid>`；`page.surface` 标注 homework / exam |
| 计划 | 差集点击、已选跳过、`\|` 只切填空 | 无 |
| 落地 | 真实鼠标事件、真实键盘、间隔可控 | 文本字段优先走编辑器 `setContent + sync`（UEditor），拿不到才退回输入 |
| 校验 | 按 qid 比对、丢弃 `missing` 行、忽略空白 | 比的是 `data` 键而不是屏幕上的字母；编辑器内容先解码实体再去标签 |
| 提交 | 永不点 | 无 |

**为什么不分两套**：这次的教训就是分叉会漂移——`optionNodes` 曾经在 `pagePlanFill` 和 `pageVerify` 里各写一份，考试页适配必须改两处，漏一处就出"读到选项但填不进去"。所以差异只允许出现在**读 DOM 的地方**，流程本身共用一份；新增表面（比如某天出现第三种题型页）只加适配器，不复制流程。

## 不可越过的线

- **没有提交路径**。`pageSubmitHint` 只读按钮存在性；测试断言页面里 `__submitted === false`。
- **计划先于动作**。`auditPlan` 不通过就一个字节都不写。
- **回读是唯一证据**。点击"看起来成功了"不算，页面说选上了才算。

## 目录

```
index.js              注册面
lib/                  全部逻辑（见上）
tools/                命令行等价物：cli / inspect / capture-fixture / probe
fixtures/              四套夹具：作业页 / 考试页 / 字体加密 / 晚渲染
test/                 单测（无浏览器）与 test/e2e（真浏览器，独立端口 + 临时 profile）
docs/                 DETAIL（给用户）、EXAM（考试页）、RELEASE（发布）、本文件
research/             实现前的调研（历史文档，不随 npm 包发布）
locale/               插件标题与简介
```
