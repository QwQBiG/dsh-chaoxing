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

## 智慧树：怎么读是清楚的，"存住没有"是未知的（2026-12-05 实测，含一次错误结论的纠正）

**先说纠正。** 我一度写下"多选能自动化、单选不能"，依据是行图标在 `e7778644…` 和 `39942f89…` 之间变化。这条结论**是错的**：这两个文件是 **radio 的空圈 / checkbox 的空圈**——题型不同而已，跟"答没答"无关。拿它判断状态，方向正好反了。

能确认的事实：

| 事实 | 依据 |
|---|---|
| 5 题题干在 closed shadow root 里，穿透可读、明文 | CDP `DOM.getDocument({pierce:true})`，0 个 PUA 字符 |
| 选项文本在普通 DOM 里，可读；每次刷新**顺序都会变** | `.node_detail` 的 textContent |
| 每点一次选项，`img.flagChecked` 变成 `134c9fe7…`（单选的高亮态） | 点击前后对比 |
| 单选点击后 `input[type=radio].checked` 仍是 `false`；多选点击后 `input[type=checkbox].checked` 变 `true` | 逐次读 `checked` |
| 点「下一题」会发保存请求，返回 `rt.status=1` | `POST …/answer/saveStudentAnswer` 的响应 |
| 刷新后**五题都不显示任何选中**（单选多选一样） | 重新加载后逐题读图标与 `checked` |
| 无法在不提交的前提下确认服务端到底存了什么 | `doHomework` 里 `result` 全为 null；`hasAnswer` 返回 `rt: 0` |

**所以正确的说法是**：保存接口每次都回成功，但页面上没有任何回读证据能证明答案被带上；之前那条"多选已保存"是我误读图标得出的，不成立。在半解码式的猜里打转没有意义——**实现适配器前必须先拿到一个可信回读**。

### 刷新不是回读手段（2026-12-05 第二次实测）

换一份卷子（希腊文明 5 题：2 单选 + 3 多选）重做一遍，结论补一条：

- 作答当时可以逐题验证：多选点完 `input.checked === true`；单选点完图标从 `e7778644…` 变 `134c9fe7…`（`radio.checked` 按设计保持 false，不能拿它判断）
- **刷新之后五题全部为空**，连多选也不回来 —— 说明这套 UI 根本不把已存答案渲染回来，**"刷新看还在不在"不是有效的回读**，不能据此判断保存失败
- 也就是说：保存是否成功，只有平台自己知道；插件能保证的是"页面状态正确"，剩下交给「下一题 / 提交」这两个平台动作

因此适配器的验证策略定为：**在点击之后、离开该题之前判定**（多选读 `input.checked`，单选读图标），不依赖刷新。

### 可信回读的候选（下一步按顺序试）

1. `Page.addScriptToEvaluateOnNewDocument` 在页面加载前挂钩 `window.fetch`/`XMLHttpRequest`，把保存请求**解密前的明文**记下来（密钥在 bundle 里，但运行时就在页面上），从而知道 `saveStudentAnswer` 的实际入参形状。
2. 在同一个钩子里记录 `doHomework` 的响应，看服务端是否回传 `answerList` 一类的字段（当前 `result` 恒为 null，说明读接口不是这里）。
3. 实在拿不到，就在该平台把"选择题自动作答"标为不可用，只做读题 + 给出答案，人点。

### 保存接口长什么样（已抓）

```
POST https://studentexam-api.zhihuishu.com/studentExam/gateway/t/v1/answer/saveStudentAnswer
secretStr=hi7cPP8CbeHM2IP7SkqAXFzpy%2FTIIoiq...   ← 整个 body 就这一个加密字段
```

密文密钥在页面 bundle 里，外部无法伪造请求。想弄清它接受什么，只能在页面里挂钩子（`Page.addScriptToEvaluateOnNewDocument` 包住 `fetch`/`XMLHttpRequest`），把加密**之前**的明文参数记下来。这条是实现适配器的前置条件，不解决就不做自动作答。


## 新增一个平台要做什么

1. `lib/platforms/<name>.mjs`：导出 `detect(url, document)`、`extract()`、`planFill()`、`verify()` 四个注入页面的函数（自包含，走 `toString()` 注入）。
2. 注册进 `PAGE_FUNCTIONS`，加 `page.surface = '<name>'`。
3. 用 `tools/capture-fixture.mjs` 抓一份真实 DOM 成 fixture（**清掉选中态**），写 e2e。
4. 在 README 的平台表里加一行，在 `AGENTS.md` 的异常处理表里补该平台特有的坑。
