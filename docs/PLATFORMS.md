# 平台适配

一份流程，多个平台表面。超星（学习通）已完整实现；智慧树（知到）完成现场探测，适配器待实现。

## 共用什么、分开什么

```
lib/
  session.mjs      读 → 计划 → 落地 → 校验 → 停在提交前      （与平台无关）
  guard.mjs        闸门与回读比对                              （与平台无关）
  format.mjs       题型码与答案格式                              （与平台无关）
  report.mjs       给人和模型看的文字                            （与平台无关）
  browser.mjs      CDP：启动、attach、frame 遍历、输入、截图、**穿透 shadow DOM**
  platforms/       每个平台一个适配器：怎么在一份 DOM 里认出题目、怎么写进去
    chaoxing.mjs   已实现
    zhihuishu.mjs  待实现（本文件即规格）
```

适配器只能影响"读 DOM / 写 DOM"这两件事。谁都不许复制流程——上一版的教训：`optionNodes` 曾在两处各写一份，改考试页要改两个文件，漏一处就是"读到选项但填不进去"。

## 超星（学习通）

| 表面 | 页面 | 要点 |
|---|---|---|
| 作业 | `mooc-ans/mooc2/work/dowork` | 一次渲染全部题目；选项 `div.answerBg[qid][qtype]`；填空 `input[name="answerEditor<qid><n>"]`；简答 UEditor（`textarea[name="answer<qid>"]` 是镜像，必须 `setContent + sync`） |
| 考试 | `exam-ans/mooc2/exam/preview` | 选项 `div.answerBg` 无 qid/qtype，**答案键在 `span.num_option[data]`，显示字母是打乱的**；题型 `input[name="type<qid>"]`；空数 `blankNum<qid>` |

细节见 [EXAM.md](EXAM.md)。

## 智慧树（知到）——现场探测结果

以 `第一章单元测试`（5 题 / 25 分）实测，URL 形如
`https://onlineexamh5new.zhihuishu.com/stuExamWeb.html#/webExamList/dohomework/<...>/<...>/<...>/1000006043/6729/0`。

| 事实 | 证据 | 对适配器的要求 |
|---|---|---|
| **一次只渲染一题**，靠「上一题 / 下一题」翻页 | 页面底部按钮 | `read` / `fill` 必须**走分页**：逐题读取，逐题作答 |
| **答案在点「下一题」时保存**（页面原文：答题后请点【下一题】保存答案） | 页面提示 | 翻页 = 平台自己的保存动作；**永远不点「提交作业」「暂存作业」** |
| 选项明文可读：`《菊与刀》`、`《文明的冲突》` | `.node_detail` 的 `textContent` | 选项按文本比对，不按字母 |
| 选项顺序随机（页面提示"以选项内容为准"） | 说明栏 | 与超星考试页同策：答案键优先 |
| 答案存在隐藏 input：`input[type=radio][value=<选项id>]` / `checkbox` | DOM dump | 回读读 `input:checked`，不是 CSS 类 |
| **题干在 closed shadow root 里**，页面脚本读不到 | `document.querySelector('.subject_describe').textContent` 只有 1 个空格；`el.shadowRoot === null`；CDP `DOM.getDocument({pierce:true})` 能看到 | **用 CDP 穿透读题干**，不要截图、不要 OCR |
| 该题干是明文（0 个 PUA 字符） | 穿透后的 `textContent` 53 字 | 暂时不需要字体解码；若遇到 `dynamic-fonts` 的 PUA 文本，复用现有字形指纹管线 |

穿透读取的实现要点（已验证）：`DOM.getDocument({depth:-1, pierce:true})` 拿到树，找到 `.subject_describe` 下带 `shadowRoots` 的 `div`，对 shadow 里每个子节点 `DOM.getOuterHTML` / `Runtime.callFunctionOn(textContent)`。

### 已知未做

- 分页行走与「下一题」后的等待（保存是异步请求）
- 题型映射：`【单选题】/【多选题】/【判断题】/【填空题】` → 现有 type 码
- 判断题与填空题在这套 UI 上的选项/输入形态（本次卷子全是单选）
- 交卷按钮识别：`提交作业` 必须在报告里报"存在但未触碰"

## 智慧树单选：一个还没解开的坑（2026-12-05 实测）

同一份卷子里，**多选能自动化、单选不能**：

| | 多选 | 单选 |
|---|---|---|
| 选项输入 | `input[type=checkbox]` | `input[type=radio]`（`display:none`） |
| 真实鼠标点击后 | `input.checked = true`，行图标变成 `39942f89…` | 只有行图标变成 `134c9fe7…`（截图里就是蓝点），`input.checked` 仍为 `false` |
| 点「下一题」后刷新 | **答案保住**（`39942f89…` 仍在） | 答案丢失，回到 `e7778644…` |
| 试过并失败的做法 | — | 点圆圈 / 点字母 / 点文字 / 点 `.label` 自身、完整 `mouseMoved→Pressed→Released` 序列、直接置 `radio.checked` + 派发 `change`/`input` |

已确认点击事件真的到达页面（`e.isTrusted === true`，目标元素为 `IMG.flagChecked` / `DIV.label`），且标签页在前台（`Page.bringToFront`）。所以问题在平台自己的提交时机或读取字段，不在点击是否送达。

下一步候选：抓 `下一题` 触发的保存请求（Network 面板）看它传的字段；或找出持有答案的 Vue 组件（生产构建里 `__vueParentComponent` 不可见）。在解开之前，**单选答案只能由人点一下**，或在插件里对该平台标成"不可自动作答"。

### 保存接口也堵死了"补一个请求"这条路

点「下一题」实际发出的请求：

```
POST https://studentexam-api.zhihuishu.com/studentExam/gateway/t/v1/answer/saveStudentAnswer
secretStr=hi7cPP8CbeHM2IP7SkqAXFzpy%2FTIIoiq...   ← 整个 body 就这一个加密字段
```

密文密钥在页面 bundle 里，外部无法伪造请求。也就是说：**答案能否被平台接受，取决于它自己点击处理器写进模型的值**，插件只能把页面状态做对，然后靠平台的保存动作带走。

真正能走通的下一条路：用 `Page.addScriptToEvaluateOnNewDocument` 在页面加载前挂探针，抓它点击处理器写入的字段名与加密函数入参，再按同一形状写值。这条留到实现适配器时做。


## 新增一个平台要做什么

1. `lib/platforms/<name>.mjs`：导出 `detect(url, document)`、`extract()`、`planFill()`、`verify()` 四个注入页面的函数（自包含，走 `toString()` 注入）。
2. 注册进 `PAGE_FUNCTIONS`，加 `page.surface = '<name>'`。
3. 用 `tools/capture-fixture.mjs` 抓一份真实 DOM 成 fixture（**清掉选中态**），写 e2e。
4. 在 README 的平台表里加一行，在 `AGENTS.md` 的异常处理表里补该平台特有的坑。
