# 考试页（exam surface）

作业页（`mooc-ans/work/dowork`）和考试页（`exam-ans/.../exam/preview`）是两套 DOM。插件两套都支持，
但坑不一样，这份文档记的是**现场踩出来的**东西，不是推测。

## 一眼分辨

| | 作业页 | 考试页 |
|---|---|---|
| 题型码 | `input[name="answertype<qid>"]` 或 `.TiMu[data]` | `input[name="type<qid>"]`（`typeName<qid>` 是中文标签） |
| 选项容器 | `div.answerBg[qid][qtype]` | `div.answerBg`，**没有 qid/qtype 属性** |
| 选项字母 | `span.num_option` 的文本就是字母 | 文本是**显示位置**，真答案键在 `span.num_option[data]` |
| 选项顺序 | 固定 | **每个学生随机打乱** |
| 填空 | `input[type=text]` | UEditor：可见区在 iframe，`textarea[name="answerEditor<qid><n>"]` 只是镜像 |
| 简答 | `textarea` / `contenteditable` | UEditor，`textarea[name="answer<qid>"]` |
| 空数 | 数输入框 | `input[name="blankNum<qid>"]`，值形如 `"1,"` |
| 保存 | 手动 | 每题点选后**立即提交到服务器**（`saveSingleSelect` → `submitForm`） |

## 三个必须记住的坑

### 1. 选项是打乱的，答案要按 `data` 走

```html
<div class="clearfix answerBg" onclick="saveSingleSelect(this,'884579734')">
  <span data="B" class="saveSingleSelect choice884579734 num_option fl">A</span>
  <div class="fl answer_p"><p>输出null。</p></div>
</div>
```

屏幕上写着 **A**，它的答案键是 **B**。把显示字母当答案填进去，等于随机错。插件里
`optionOf()` 一律取 `data`，`display` 只用来给人看；回读也比 `input[name="answer<qid>"]` 的值（键）。

### 2. 填空/简答是 UEditor，不是 textarea

`textarea[name="answerEditor<qid>1"]` 是 `display:none` 的镜像。直接往它打字，字进不去。
必须走编辑器：

```js
UE.getEditor('answerEditor8845797491').setContent('<p>30 30 -10</p>')
editor.sync()   // 把内容写回镜像 textarea，表单才拿得到
```

插件里是 `pageSetField()`：能拿到 UE 实例就走 `setContent + sync`，拿不到再退回"聚焦 + 输入"。

### 3. HTML 会吃掉缩进、也会把引号变实体

- 代码题的缩进是前导空格，HTML 渲染时会被折叠 → 写入时把前导空格换成 `&nbsp;`，一行一个 `<p>`。
- 编辑器保存时会把 `"` 存成 `&quot;`、`<` 存成 `&lt;` → 回读比对前必须解码实体、再去标签、再折叠空白。

实测同一道编程题写入后镜像里的内容是：

```
<p>public class PrimeTest {</p><p>&nbsp;&nbsp;&nbsp;&nbsp;public static void main(String[] args) {</p>…
```

## 操作顺序（考试页）

1. `chaoxing_read <url>` —— 认题。考试页会显示「27 题（单选 20 / 填空 5 / 简答 2）」。
2. 代码题**先用编译器跑**（本机 JDK：`D:\Projects\MyAPK\.toolchains\jdk\jdk-17.0.20+8`，
   可用 `where /R "C:\Program Files" javac.exe` 之类再找一次；PowerShell 里 JVM 参数要写成
   `'-Dfile.encoding=UTF-8'`，否则会被拆成 `.encoding=UTF-8` 报 ClassNotFound）。
3. `chaoxing_fill { answers, allowBlank: true, check: 'readback' }` —— 只填你算出来的；
   考试页点选即保存，所以**不要 dryRun 之后又手改页面**。
4. `chaoxing_check` —— 确认每题都有答案。
5. **不要交卷。** 插件没有交卷代码路径，`submitButton` 只报告按钮存在。

## 已验证的事实（2026-12-04 期中测试）

- 27 题：单选 20 / 填空 5 / 简答 2，一次读完，题干、选项、答案键全部正确
- 5 道填空的答案全部用 JDK 编译运行核对过：`30 30 -10` / `27` / `1 21 21` / `5` / `早,上,好`
- 两道编程题编译通过、行为符合题意（素数判定对 7/97 输出"是素数"，9/1 输出"不是素数"）
- 值得记住的一道坑题：**`else` 没有花括号只绑定紧邻一条语句**，其后独立的 `z='好';` 会无条件执行
  → 输出 `早,上,好`，不是 `早,上,甜`

## 还没覆盖的

- 多选（type 1）与判断（type 3）在考试页上的形态：本次考试没有这两种题，`div.answerBg` 的
  `data` 是否仍是答案键、多选是否也用同一套点击逻辑，需要下一次真实考试确认（见 issue #2）。
- 考试页的自动保存节流：连续快速点选是否会丢答案，没有专门压测。
