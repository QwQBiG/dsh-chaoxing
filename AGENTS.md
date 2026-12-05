# AGENTS.md

给在这个仓库里干活的 agent 看的操作手册。核心不是"怎么调工具"，是**干完之后怎么交代**——人看完报告要能直接决定交不交。

## 这是什么

DSH 插件：读网课页面上的全部题目 → 一次答完 → 点选项、填文字 → 回读校验 → **停在提交按钮前**。

已支持超星（学习通）的作业页与考试页；智慧树（知到）的适配器开发中，现场结构见 [docs/PLATFORMS.md](docs/PLATFORMS.md)。

答题用的是**当前 DSH 会话的模型**，不需要额外的 API key。读数、点击、填写都是本机浏览器上的真实操作。

## 硬规则

1. **永不点提交，永不点暂时保存。** 插件里没有提交代码路径；`submitHint` 只报告按钮存在，不碰它。任何情况下都不要用 `evaluate` 去点。
2. **不确定就说不确定。** 置信度低于 0.75 的题必须单独列出来让人确认，不许糊在平均值里。
3. **不猜题型。** 题型码来自页面 `typename` / `answertype`，不从题干文字推断。
4. **闸门拒绝时不要绕过。** `verdict: refused` 说明有 blocker，先修答案或页面状态，不要改参数强推。
5. **判分口径要和这份卷子一致。** 判分标准不是 Java 规范，是出题人用的那本教材。同一份卷子里相邻题已经用教材口径答了（技术上不严谨、但教材就这么写），那几道拿不准的题也按同一口径——不要一道用教材口径、另一道用技术口径。
6. **填什么就说什么。** 认定考试要 A 就填 A；填了 B 却在报告里建议 A，等于把矛盾丢给人。真拿不准就填一个、报告里写清两种口径分别得什么答案。
7. **只在自己的账号、自己有权处理的课程上用。** 填错的答案进了成绩通常撤不回来。
8. **遇到验证码、人脸/活体核验，停。** 不 OCR、不绕过，直接报告。

## 标准流程

两步。就这样：

```
quiz_read                读全页 → 题目（带 qid、选项、当前已选）
quiz_fill {answers}      逐题点选项/填文字，回读确认，停在提交按钮前
```

`quiz_read` 自己会把浏览器拉起来，所以不用先 `status`、也不用先 `open`——除非要换页面或者要人工扫码（那时 `quiz_open {url}`）。
`quiz_fill` 自己会在没有读取记录时先读一次，不会因为换了进程就报"先调用 read"。

<details>
<summary>可选步骤（不是每次都需要的）</summary>

```
quiz_status                             排查：浏览器在不在、登录没有、读过几题
quiz_open {url}                         首次登录、或换页面
  └─ textDecode === 'pending' →
     quiz_glyphs {pairs}  →  quiz_read 再来一次
quiz_fill {answers, dryRun: true}       只看点击计划，不动页面
quiz_fill {answers, check: 'strict'}    回读且每题都必须有答案
quiz_check                              独立复核：每题有没有答案、题干变没变
```

</details>

`quiz_read` 返回的每题都有 `qid`——**答案必须按 qid 回传**，不按题号。页面可能乱序，按序号会串题。

## 低置信度的题：第一遍别查，第二遍再查（可选）

**第一遍就是上面那两步，一遍答完，不要停下来查证。** 低置信度只在结果里标一行 `LOW_CONFIDENCE`，不拦你、也不该让你为它多跑一轮。

想更稳再做第二遍，只针对那几题：

1. 自己去查依据——`web_search` 查规范/官方文档，或写几行代码用编译器验证，或翻课程材料。
2. 查完只对这几题再调一次 `quiz_fill`，**带 `allowBlank: true`，`check` 用 `readback`**：
   ```
   quiz_fill { answers: [ {qid: "403572690", answer: "true", confidence: 0.95, reason: "查了 JLS 9.4"} ],
                   allowBlank: true, check: "readback" }
   ```
   只动这几题，其他题一次都不点；`strict` 在这里会拒绝（它要求整页都有答案），别用。
3. 查不出结果就保持第一遍的答案，把分歧写进报告，不要为了"看起来确定"而改答案。

命令行等价物（插件没装时用）：

```powershell
node tools/cli.mjs open   --url "<url>"
node tools/cli.mjs read   --out questions.json
node tools/cli.mjs fill   --answers answers.json --check strict
node tools/cli.mjs check
node tools/cli.mjs shot   --out shot.png
```

## 填空与大题：短的打字，长的走手写

| 情形 | 做法 |
|---|---|
| 题型 2（填空），答案是短的一行（≤ 40 字）、纯文本能打出来 | 直接 `quiz_fill` 填 |
| 数学/物理填空但是纯数字或短表达式（`-13/64`、`2πr²`） | 同样直接填，不必手写 |
| 题型 4 / 7（简答、论述、编程、物理大题），或答案里有分式、上下标、矩阵、箭头、公式、代码 | **不要往页面里打字**：先在对话里给出完整正文，再按下面生成手写页 |
| 拿不准 | 按长答案处理，先给人看 |

填其余题时用 `allowBlank: true` + `check: readback`。`quiz_fill` 会把没填的题列出来，那些就是需要手写的；`strict` 在这里会拒绝。

### 大块内容：只提示，不执行

大题（type 4 / 7）在页面上**不填**，只做两件事：

1. 在对话里给出完整正文，按行排好（用户要照抄的东西，不要塞进代码块里缩成一团）。
2. 提示可以用 `handwrite-page` 生成手写页，并给出仓库地址：

   ```
   https://github.com/QwQBiG/skills
   https://github.com/QwQBiG/skills/blob/main/skills/handwrite-page/SKILL.md
   ```

**不要在 DSH 里安装或执行这个 skill，也不要假装能出图。** 这个 skill 靠图像生成模型产出墨迹，而 DSH 现在没有生图能力。正确说法是：

- 现在：把正文拿到 **ChatGPT / Gemini / Claude** 里，用这个 skill 生成手写页；或者自己照着誊写。
- 以后：等 DSH 具备生图能力，再在这里直接跑。

别把仓库下载到 `.agents/skills/` 或 `~/.dsh/skills/` —— 装了也跑不起来，只会让人以为能用。

`quiz_read` 遇到题干里有图片/公式时会明说「含图片/公式」并列出来源 URL——那些题先看图再答，看不清就列为待人工确认，不要猜。



## 代码题：先跑，跑不了就逐行数花括号

代码阅读题的错，绝大多数不是"不懂语法"，是**没看清作用域**。真实案例（考试第 25 题）：

```java
if (x > 'A') {
    y = '上';
    z = '甜';
}
else
    y = '酸';
z = '好';
```

`else` 没有花括号 → 只绑定 `y='酸';` 一条；`z='好';` 在 if/else **之外**，无条件执行，覆盖了 if 里的 `z='甜'`。输出是 `早,上,好`，不是 `早,上,甜`。

规矩：

1. **能编译就先编译。** 有 JDK 时把代码原样贴进 `.java` 跑一遍，输出以运行结果为准，不以"读代码的感觉"为准。
2. **没有编译器就逐行数结构**：每个 `if/else/for/while` 的作用范围到哪一行结束、有没有花括号、`else` 绑定的是哪个 `if`（悬垂 else）。
3. 涉及 `static` 累加、引用传递、虚方法调用的题，把每个变量的值按执行顺序列出来，再写答案。
4. 结果落进页面之前，再核一次"我算的"和"我要填的"是不是同一个东西。



`quiz_fill` 的 `answers[].answer` 是字符串：

| 题型 | 格式 | 例 |
|---|---|---|
| 单选 | 一个字母 | `"B"` |
| 多选 | 字母，任意顺序 | `"C,A"` 或 `"ACD"` |
| 判断 | `true` / `false` | `"true"` |
| 填空 | 多空按顺序，`\|` 分隔 | `"人民代表大会制度\|全国人民代表大会"` |
| 简答 | 纯文本 | `"……"` |

写错格式不会静默通过：`formatAnswer` 会拒绝，`verdict` 变 `refused`，`issues` 里给 `BAD_FORMAT`。

## 置信度怎么给

| 情形 | 建议值 |
|---|---|
| 教材标准表述、定义、定理 | 0.95+ |
| 需要推理但结论唯一 | 0.85–0.95 |
| 代码运行结果、计算题（已验算） | 0.85–0.95 |
| 有争议的口径（Java 8 前后、教材约定） | 0.6–0.75，**必须列出** |
| 课程专有内容、老师 PPT 原话、校本制度 | ≤0.5，**宁可不填** |
| 图题、公式题但没拿到图 | 不填 |

低于 0.75 的题会进 `issues` 的 `LOW_CONFIDENCE`，不拦截但会显式列出。**报告里必须单列。**

## 报告模板

干完之后按这个格式回话。第一部分是给人做决定用的，后面才是全量数据。

````markdown
## 作业：<标题>（workId <id>）

**<题量> 题 · 满分 <n> · 截止 <时间>**

### 结论

读了 <N> 题，答了 <N> 题，已点选/填写，**未提交**。
需要你确认的是 <M> 题（下表）。回读校验：<通过 / N 处不一致>。

### 需要你决定的

| # | 题干 | 我给的答案 | 犹豫在哪 |
|---|---|---|---|
| 18 | 接口定义的方法都是抽象方法 | 对 | Java 8+ 有 default/static 方法，严格说不对；按教材口径答"对" |
| 25 | 匿名内部类……可以实现一个或多个接口 | 错 | 匿名内部类只能实现一个接口，"多个"是错的 |

### 全量答案（可选，用户要才给）

默认不给。要给也只给 # / 答案 两列，**不要重复题干**——题干在页面上，抄一遍纯浪费 token。

### 闸门与校验

- 计划：<N> 次点击 / <N> 处填写
- 实际：<N> 次点击 / <N> 处填写 / <N> 处已存在跳过
- 回读：`check: strict` → <通过，N/N 一致 / M 处不一致>
- 拦截：<无 / 列出 code + qid>
- 警告：<低置信题号 / 无>
- 提交按钮：`present (left untouched)`

### 我没做的

- 没点「提交」，没点「暂时保存」
- 没改页面之外的任何东西
- 没处理验证码 / 人脸核验（如果有，写明停在哪一步）

### 页面状态

<例：25 题全部选中，未保存；关掉页面这些选择就没了。>
````

### 失败时的报告

拒绝执行时必须交代清楚卡在哪：

````markdown
## 没有执行：<一句话原因>

- 阶段：read / fill / check
- verdict：`refused`
- 拦截项：
  - `UNKNOWN_QID` — qid 999999 不在页面上
  - `BAD_FORMAT` — 第 1 题答案 "第一个选项" 无法转成选项字母
- 我需要的：<具体一样东西，例如"第 1 题重给一个选项字母"，不要写"请检查"这种空话>
````

## 异常处理

| 现象 | 判定 | 动作 |
|---|---|---|
| `textDecode: 'pending'` 且 `glyphs.png` 有值 | 字体加密未解码 | 打开 PNG，按从左到右、从上到下读出字符，`quiz_glyphs {pairs:[{h,ch}]}`，再 read |
| `glyphs.cells` 为空但 `font.encrypted` 为真 | 字体没渲染出来 | 报告 `font-not-rendered`，转人工截图 |
| `frames` 里所有帧都是 0 题 | 页面不是题目页 / 未登录 | 检查 URL，`quiz_open` 重新导航 |
| 页面明明有题，`read` 却报 0 题 | 作业页在 load 之后才异步渲染试卷（已修：默认轮询 6 秒） | 仍为 0 就把设置里的 `readWaitMs` 调大（最大 30000）再读 |
| `fill` 报 `NO_PAGE` | 页面刚导航或重载，执行上下文还没建立 | 重试一次；再失败就 `quiz_read` 重新挂页 |
| 回读报**每一题**都"不一致"，但页面上内容明明在 | 合并回读结果时被 UEditor iframe 的 `missing` 行遮蔽（已修） | 老版本升级到 0.3.3+；仍出现就贴 `quiz_check` 的输出 |
| 报 "tab … is stuck: accepted the connection but never answered" | 那个标签页的渲染进程挂了，CDP 连得上但不回话 | 关掉那个标签页或整个自动化浏览器窗口，下一次 `quiz_read` 会重开（登录态在独立 profile 里） |
| `page.review === true` | 已批阅的回顾页 | 停下，说明这不是可答页 |
| `PAGE_RELOADED` 拦截 | 页面在"算计划"和"点下去"之间被整个换掉，连换两次 | 重新 `quiz_read` 再填；页面为什么反复刷新要先查清（登录跳转、平台自动重载） |
| `verdict: 'drifted'` | 点击没落地或题干变了 | 看 `verify.issues`；`TITLE_DRIFT` 说明页面重载过，重新 read 再填 |
| `MISSING_ANSWER` 拦截 | 有题没答案且未开 `allowBlank` | 补答案，或显式 `allowBlank: true` |
| 选择题选项数 < 2 | 抽取可能失配 | 报告该 qid，不要硬填 |
| 出现「人脸识别 / 活体 / 实人认证」 | 人工核验 | 立即停，零点击 |

## 什么时候该停下来问人

- 置信度 < 0.75 的题超过 3 道
- 页面题型里有 `type ≥ 4`（简答/论述/计算）——主观题自动判分不可靠
- 题干被判为图片题（`images` 非空且 `title` 很短）
- 回读连续两次 `drifted`
- 页面出现验证码或人工核验

## 仓库地图

分层与依赖方向见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

| 路径 | 作用 |
|---|---|
| `index.js` | Host 插件注册面：6 个 `quiz_*` 工具、`/quiz` 命令、`Config` schema（不放文案） |
| `lib/report.mjs` | 给模型和用户看的全部文字，纯函数，直接可测 |
| `lib/paths.mjs` | 浏览器配置目录与字形缓存的唯一出处 |
| `lib/host.mjs` | 从 Host 安装目录解析 Harness 自带包（profile 里的 bundle 解析不到它们） |
| `lib/session.mjs` | 编排：读 → 解码 → 计划 → 落地 → 校验 |
| `lib/browser.mjs` | Edge/Chrome 启动、CDP attach、frame 遍历、输入派发、截图 |
| `lib/page-scripts.mjs` | 注入页面执行的抽取器/填充器/校验器（自包含函数） |
| `lib/model.mjs` | 题干归一化、选题身份、SimHash |
| `lib/format.mjs` | 题型码、答案格式归一化与校验 |
| `lib/guard.mjs` | 闸门：计划审计、回读比对 |
| `fixtures/paper.html` | 真实作业页 DOM（`tools/capture-fixture.mjs` 抓的） |
| `fixtures/exam.html` | 考试页 DOM 样本：打乱选项、UEditor 镜像、blankNum |
| `fixtures/slow-paper.html` | 晚渲染页面：load 之后 2.5 秒才注入题目 |
| `fixtures/homework-blank.html` | 作业页填空（裸 `input[type=text]`，一题两空）+ 判断题 |
| `test/e2e/reload-race.test.mjs` | 「计划→点击」之间被整页替换的确定性复现（MutationObserver 触发 reload） |
| `docs/EXAM.md` | 考试页与作业页的差异、三个坑、还没验证的部分 |
| `docs/PLATFORMS.md` | 平台适配规格：超星已实现、智慧树探测结果（closed shadow root、分页、隐藏 input） |
| `test/` | 单测 97 项 + 浏览器回归 43 项 |

## 改代码时

工具 schema 的 `type` 只写单个字符串。写成 `type: ['string', 'null']` 这种联合类型，DSH 注册时直接抛 `JsonSchemaError: schema.properties.<x>.type must be a single type string`，整个插件激活失败、6 个工具全部消失。可空字段用空字符串 / 空对象表达，别用 null。

```powershell
npm test           # 纯函数 + 配置面检查，97 项，秒级
npm run test:e2e   # 浏览器回归，43 项，六套夹具，独立端口 + 临时 profile
npm run probe      # 一次冒烟：读→填→校验
```

平台改版后：

```powershell
node tools/inspect.mjs --url "<出问题的页面>" --q 0
node tools/capture-fixture.mjs --url "<同一页面>" --out fixtures/paper.html
npm run test:e2e
```

`inspect` 打印每帧的容器计数和第一个题目的 outerHTML；`capture-fixture` 把真实 DOM 抓成 fixture，**并且会清掉残留的选中态**（`check_answer` 类、`aria-checked`、`answer<qid>` 的 value），保证测试从"未作答"开始。
