# 变更记录

版本号规则见 [docs/RELEASE.md](docs/RELEASE.md)：修 bug / 改文案走 patch，加功能走 minor，改工具参数或答案格式走 major。

## 0.5.0

智慧树（知到）接进通用流程：`quiz_read` / `quiz_fill` / `quiz_check` 三个工具直接可用，`quiz_open` 换链接即可。

**新增**

- **智慧树表面**（`onlineexamh5new.zhihuishu.com`）：一次只渲染一题、靠「上一题 / 下一题」翻页、翻页时平台保存当前题。适配器做法：
  - 读：一次性读出全部 5 题的题型、选项、当前已选（题目块全在 DOM 里，只有一块可见）
  - 填：按 `qid` 定到题号 → 点选项 → 翻页（翻页即保存），最后停在「提交作业」前面
  - 查：用同一份状态读回，逐题核对
- `Page.shadowTexts(selector)`：CDP `DOM.getDocument({pierce:true})` 穿透 closed shadow root 取文本，用于读题干
- 工具返回值统一过一遍 JSON（`jsonSafe`）：插件返回里只要有一个 `undefined`/稀疏数组，宿主就报 `value is not lossless JSON` 并丢掉整个结果

**已知限制**

- 第三章那份卷子的题干在 DOM 里读不到（`.subject_describe` 为空，shadow root 也不在这几个块的子树里），报告里显示为「第 N 题」。下一步是抓 `doHomework` 接口响应里的题干，而不是靠 DOM。

**测试**

- 97 项单测 + 43 项浏览器回归不变；智慧树的验证靠真实页面（本 CHANGELOG 上方的记录）。

## 0.4.0

仓库改名 + 多平台定位。

**改名**

- 仓库与包名：`dsh-chaoxing` → **`dsh-quiz`**（GitHub 旧链接自动重定向）
- 六个工具：`chaoxing_read/fill/check/status/open/glyphs` → **`quiz_*`**；命令 `/chaoxing` → `/quiz`

**新增**

- `docs/PLATFORMS.md`：平台适配规格。超星（作业 / 考试两个表面）已实现；**智慧树现场探测完成**——一次只渲染一题（靠「下一题」翻页且翻页即保存）、答案存在隐藏 `input[type=radio|checkbox]`、**题干在 closed shadow root 里**（CDP `pierce` 可读，实测明文、0 个 PUA 字符，不需要截图或 OCR）
- README 中英双版加「平台支持」表

## 0.3.5

issue #38 收口：**计划与点击之间的整页替换**不再靠运气。

**修正**

- `pagePlanFill` 现在给规划时的那份文档盖一个记号（`data-cx-plan`），随计划一起返回。`session.fill` 在派发点击**之前**复核这个记号：
  - 记号还在 → 照计划点；
  - 记号没了（页面被换掉）→ 针对新文档重新计划一次；
  - 连续两次都被换掉 → 返回 `refused` + `PAGE_RELOADED`，一个点击都不发。
- 报告与手册里新增 `PAGE_RELOADED` 的处置说明。

**测试（这次是能证明的测试）**

- 新套件 `test/e2e/reload-race.test.mjs`：
  - 一个 `MutationObserver` 盯着 `data-cx-plan`，**计划一盖章就 `location.reload()`** —— 竞态在构造上必然发生在"计划→点击"之间，不靠时序碰运气；断言 3 次点击都落在留在屏幕上的那份文档里
  - 第二个用例让页面**永远不稳定**（每次盖章都刷新），断言工具拒绝执行且 **0 次点击**
- 验证过测试真的能抓 bug：把令牌校验短路成 `if (true)`，两条用例**同时变红**；恢复后同时变绿。

合计 **97 项单测 + 43 项浏览器回归**。

## 0.3.4

把"作业页"和"考试页"的关系说清楚，并把作业填空这条路径补齐。

**新增**

- `quiz_read` 的 `page` 里多一个 `surface: "homework" | "exam"`，与 `exam` 布尔并存。作业和考试**共用一条流程**，这个字段只是让人（和模型）知道现在在哪种表面。差异全部在抽取/写入适配器里，见 `docs/ARCHITECTURE.md` 的「一套流程，两个表面」。
- 新夹具 `fixtures/homework-blank.html` + 6 项 e2e：作业页填空（一题两空、裸 `input[type=text]`，`北京|上海` 要拆成两格）、判断题选中、以及"静态页面刷新后确实为空"这条现实。

**修正**

- **回读把编辑器 HTML 原样喂给了模型**：`current.raw` 之前是 `<p>…</p>` 拼接的原文。现在抽取时就转成纯文本，报告里长答案显示为「已作答 N 字：前 80 字…」。
- **两条 e2e 共用一个调试端口**（paper 与 fonts 都用 9412）：全量跑时两个浏览器抢同一端口，试卷套件的 fill 会成片失败。fonts 改用 9419，全量 41 项恢复稳定。

**测试**

- 合计 **97 项单测 + 41 项浏览器回归**（五套夹具：作业页 / 考试页 / 字体 / 晚渲染 / 作业填空）。

**已知问题**

- issue #38：reload 后立刻 fill 存在窄窗口竞态（点击偶尔落到正在消失的文档上）。现场风险低，但测试偶发红，按 bug 处理；修法是给计划加文档令牌并在点击前复核。

## 0.3.3

真实作业页（4 道计算机组成原理简答，页面带 8 个 UEditor iframe）暴露的三个问题。

**修正**

- **回读全部报"不一致"，其实内容已经在页面上**：回读会把**每个**执行上下文的结果合并，而 UEditor 的 8 个 iframe 对同一个 qid 各回一条 `missing`。`Map` 后写覆盖先写，真实那一行被 `missing` 行盖掉，于是每题都判"没落地"。现在合并时丢弃 `missing` 行（`session` 与 `guard` 两层都过滤），并用单测钉住。
- **卡死的标签页要等 15 秒才报一句泛泛的超时**：页面渲染进程挂住时，WebSocket 连得上、但 `Page.enable` 永远不回。现在握手每步 4 秒上限，失败直接指名是哪个标签页（"作业作答"）并给出处置办法，不再干等。
- **`quiz_status` 输出校验失败**（`value.lastRead must be an object`）：上一版给 `lastRead` 声明的类型是 object，但没读过时返回的是 `null`。现在没读过就不带这个字段；`url` 也统一成空字符串，与文档描述一致。
- 被拒绝或干跑时不再返回 `verify: null`，报告层改成 `value.verify?.checked`，拒绝路径不会因为读 `null` 而崩。

**测试**

- 新增 3 条：拒绝渲染、干跑渲染、`missing` 行不得遮蔽真实行。
- 合计 **96 项单测 + 35 项浏览器回归**。

**现场验证**

- 卡死的浏览器进程只清掉自动化那一棵（按 `--remote-debugging-port=9411` 过滤），新实例读题正常，裁决缓存把上次 4 道简答的答案原样带回，重填后 `回读：4 题全部确认`。

## 0.3.2

三轮全面 review 的结果。行为没变、契约更准、两个缓存不再白转。

**修正**

- **图片缓存第二轮仍然重新下载**：文件名跟 content-type 走，命中检查却按 URL 猜的扩展名找。URL 没有扩展名时（学习通 `…/star3/origin/<hash>` 就是）两次名字永远不一致。现在 `images/index.json` 记住 `url → 文件名`，索引按插入顺序裁到最近 1000 条；旧缓存不需要迁移。
- **裁决缓存没有上限**：`verdicts.json` 只增不减。现在保留最近 500 条，按 `at` 淘汰最旧的。
- **`tools/inspect.mjs` 对真实页面满屏 `Cannot find context with specified id`**：导航后立刻遍历上下文列表，拿到的是旧文档的 id。现在等上下文稳定再跑，并新增 `--port`（非默认端口自动用临时 profile），诊断不会把你正在答题的标签页导航走。

**整理**

- 输出 schema 补齐渲染层真正依赖的字段：`status` 的 `port/channel/family/version/exe/lastRead`、`read` 的 `page`、`fill` 的 `partial/planned/unanswered/verdictsSaved`
- 删掉 `format.mjs` 里零引用的 `TYPE_LABEL`、`countBlanks`；去掉 `session.check({check})` 与 `Page#attachChild(params, parentSession)` 的死参数
- `docs/02-流程契约.md` 按当前实现重写（考试页、编辑器写入、`|` 只对填空切分、局部补填、幂等差异）
- `docs/01-选型报告.md` 移到 `research/`：它是实现前调研，里面的"提交"通道并未采用，不该跟着 npm 包发出去
- 新增测试：每个设置项都必须出现在两份 README 表里；图片索引裁剪；裁决缓存封顶；简答保留 `|`

合计 **93 项单测 + 35 项浏览器回归**。

## 0.3.1

一次真实作业（4 道计算机组成原理简答）暴露的三个问题，全修在插件里而不是靠人工绕。

**修正**

- **作业页异步渲染时 `read` 误报 0 题**：页面在 `load` 之后才用 XHR 填试卷，而 `readyState === 'complete'` 早就在了。`read` 现在轮询到题目出现为止，上限由新设置 `readWaitMs` 控制（默认 6000 毫秒，最大 30000）。
- **`fill` 报 `NO_PAGE`**：页面刚导航或重载时执行上下文还没建立，`runEverywhere` 遍历空列表后静默返回空计划。现在先等上下文（≤4 秒），等不到抛明确错误；`page()` 的重试判定也认 `no execution context`，页面重载后能自愈。
- **简答里的 `|` 被截断**：`pagePlanFill` 对所有非选择题都按 `|` 切分，`OP(4位) | A1(4位)` 只剩第一段。现在只有题型 2（填空）按 `|` 切分，简答整段写入。

**测试**

- 新增 `fixtures/slow-paper.html`（load 后 2.5 秒才注入题目）与 2 项 e2e：晚渲染读得到；`readWaitMs: 0` 时确实读不到——两条一起证明轮询是必要的，不是安慰剂。
- 考试夹具补 1 项：含 `|` 的简答必须整段落到编辑器里。
- 合计 90 项单测 + 35 项浏览器回归。

## 0.3.0

**新增**

- **考试页（exam surface）支持**：选项按学生打乱，答案改按 `span.num_option[data]` 的键解析；题型取 `input[name="type<qid>"]`；空数取 `blankNum<qid>`。
- **UEditor 写入**：填空与简答的编辑区在 iframe 里，`textarea` 只是镜像。新 `pageSetField` 走 `setContent + sync`，并把前导空格写成 `&nbsp;`，代码缩进不再被 HTML 吃掉。
- `quiz_read` 识别到考试页时明确提示「选项被打乱、答案按 data 键走」，不再让模型猜。
- `docs/EXAM.md` 记录两套 DOM 的差异与三个坑（打乱、UEditor、实体与缩进）。

**修正**

- 回读比对忽略空白差异，并解码 `&quot;` / `&#39;` 等实体：编辑器存的是 HTML，原来会误报不一致。
- `blanks` 之前是数字而报告层按 `{count}` 读，填空处数从来没显示过；现在统一成 `{count, declared}`。
- `else` 缺少花括号导致 `z='好'` 无条件执行（第 25 题）——这条写进了 AGENTS.md 的代码题规则：能编译就先编译。

## 0.2.0

**新增**

- **题型表覆盖 0–7**：除单选 / 多选 / 填空 / 判断 / 简答，还把真实卷子上见到的 `5 名词解释`、`6 论述`、`7 计算` 纳入类型表；5–7 一律按长答案处理（格式按文本校验，按规则不往页面里打字）。
- **题干公式图片本地缓存**：`<img>` 里的公式下载到 `~/.dsh/chaoxing/images/`（按 URL 内容寻址，重复读不重复下），`quiz_read` 返回本地路径；每题带 `needsVision` 和未下载成功的张数。新设置 `downloadImages`（默认开）。
- **裁决缓存**：决定过的答案按题干身份（`titleKey`）存进 `verdicts.json`，下次遇到同题干直接复用，并在结果里标明"这是缓存，不是本次推理"。新设置 `useVerdictCache`（默认开）。
- **`quiz_status` 列出每个标签的标题**，并用 `*` 标出当前正在驱动的那一个。

**修正**

- 从 link 安装切到 npm / 市场安装时的 `EPERM`：真正的成因是旧安装条目占着目录，文档里给出了处理办法（管理器提示的"修权限"是误导）。
- `quiz_read` 的登录页判定同时看 URL 和登录态，跳转链中途不再误报。

**工程**

- 分层守卫：`lib/` 不许反向 import 入口 / 工具 / 测试；入口不放文案。
- 路径集中到 `lib/paths.mjs`（浏览器配置目录与字形缓存不会再互相覆盖）。
- `Page.navigate` 的 URL 稳定窗口可按调用注入，新增 e2e 锁住"返回即新文档"的契约。
- 单测 87 项、浏览器回归 25 项；GitHub Actions 在 Ubuntu 与 Windows × Node 22.13 上跑。

## 0.1.0

首个可安装版本。

- 读整页题目（题干、选项、当前已选、每题的填空处数）
- 逐题点选 / 填写，回读校验，**永不提交**（没有提交或暂时保存的代码路径）
- 字体加密页面：字形渲图 → 识别 → 按签名永久缓存；未认全时返回原文 + sprite 图片，不做半解码
- 多选只点差集，不取消已有选择
- 六个工具 + `/chaoxing` 自查命令
- 闸门：qid 不存在、答案格式非法、题型不符 → 整批拒绝，零点击
