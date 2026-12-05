# dsh-quiz · 网课答题填充（学习通 / 智慧树）

[![test](https://github.com/QwQBiG/dsh-quiz/actions/workflows/test.yml/badge.svg)](https://github.com/QwQBiG/dsh-quiz/actions/workflows/test.yml)

**中文** ｜ [English](README.en.md)

打开一页网课作业／考试／章节小测，读完全部题目，把答案点好、填好，**停在「提交」前面**让你自己决定交不交。

DSH 插件。答题用的是你正在对话的模型，不需要另外配 API key；读数是真读数，点击是真点击，回读比对的是页面自己的状态。

| 平台 | 状态 |
|---|---|
| 超星 / 学习通（作业页、考试页） | 完整支持，真实卷子跑过（27 题考试 + 4 题简答作业） |
| 智慧树 / 知到（章节小测、作业） | 已支持：读题（题型/选项/当前答案）、逐题翻页作答并在「下一题」时保存、回读核对；**题干**目前靠页面穿透，部分卷子读不到（见 [docs/PLATFORMS.md](docs/PLATFORMS.md)） |

一份流程、多个平台表面：读 → 计划 → 落地 → 校验 → 停在提交前只有一份实现，平台差异只出现在"怎么认题目、怎么写进去"这一层。

---

## 它做什么

| | |
|---|---|
| **读** | 一页 25 题一次读完：题干、选项、每题现在选的是什么、一道题几个空 |
| **答** | 用当前会话的模型答，不需要额外 key |
| **填** | 真的点、真的输入，不是改网页假装 |
| **查** | 填完自己回读；对不上就指出是哪一题、期望什么、页面是什么 |

## 它不做什么

- **不点「提交」，不点「暂时保存」。** 插件里根本没有这两个按钮的代码路径，它们只以 `present (left untouched)` 的形式出现在返回值里。
- **不绕过验证码、不做人脸/活体核验。** 遇到就停，报告停在一步。
- **不替你决定有争议的答案。** 拿不准的题单独列出来，把两种口径都写给你。
- 不代刷课、不刷观看时长、不改成绩。

## 三步上手

1. **装**：见下面「安装」。
2. **读**：让模型调 `quiz_read`。第一次会自动开一个浏览器窗口，在里面登录一次学习通，之后登录态一直留着。
3. **填**：让模型调 `quiz_fill`。逐题点选项、填文字，然后回读确认。

没有别的步骤。所有配置都有默认值，不配也能用。

日常就一句话：

> 打开这张卷子把题都做了，不要提交：`<url>`

## 安装

**① GitHub Release（现在就能装）**——下载 [0.3.5 的 tgz](https://github.com/QwQBiG/dsh-quiz/releases/tag/0.3.5)，然后：

```
plugin_manager
  action: install_bundle
  target: file:<你下载的完整路径>\dsh-quiz-0.3.5.tgz
```

**② npm**——包名 `dsh-quiz`，首版发布后会出现在这里：

```
plugin_manager
  action: install_bundle
  target: dsh-quiz@0.3.5
```

**③ 插件市场**——DSH Go 市场收录之后，在市场里搜「学习通」或 `chaoxing` 即可。

**④ 本地目录**——改代码时用：

```
plugin_manager
  action: install_bundle
  target: link:D:\Projects\MyDsh\dsh-quiz
```

装完立即生效：六个 `chaoxing_*` 工具和 `/chaoxing` 命令。改了插件源码要 `set_bundle` 关一次再开一次才重载。

### 装不上时

| 报错 | 真正的原因 | 处理 |
|---|---|---|
| `EPERM ... rename '...dsh-quiz_tmp_...' -> '...dsh-quiz'` | 旧的安装条目还占着这个目录，常见于从本地 link 换成 npm / 市场安装 | 删掉 `<profile>\node_modules\dsh-quiz` 再重试。提示里的"修权限"是误导 |
| 找不到 `pnpm.mjs` | 发行版把 `resources/runtime/primary-runtime/dependencies` 清空了 | 见下面折叠段 |
| 装完工具没出现 | 插件装了但没启用，或本会话没重载 | `set_bundle` 关一次再开一次；仍没有就 `plugin_manager list_plugins` 看有没有 `dsh-quiz` |

<details>
<summary>如果 <code>install_bundle</code> 报 pnpm 缺失</summary>

有些发行版把 `resources/runtime/primary-runtime/dependencies` 清空了，`install_bundle` 会因为找不到 `pnpm.mjs` 失败。这时手工 link（等价于 pnpm 的 `link:` 依赖）：

```powershell
$p = "$env:USERPROFILE\.dsh\profiles\desktop"   # 换成你的 profile
Copy-Item "$p\package.json" "$p\package.json.bak"
# package.json 加两处：
#   dependencies: "dsh-quiz": "link:D:/Projects/MyDsh/dsh-quiz"
#   dsh.profile.bundles 末尾追加 "dsh-quiz"
New-Item -ItemType Junction -Path "$p\node_modules\dsh-quiz" `
  -Target "D:\Projects\MyDsh\dsh-quiz"
```

重启 DSH 生效。卸载就删掉联接和 `package.json` 里那两处。

</details>

## 工具

只记两个就够：**`quiz_read` 读题，`quiz_fill` 落地**。其余是排查用的可选步骤。

| 工具 | 作用 |
|---|---|
| `quiz_read` | 读全页题目（题干、选项、当前已选、qid）。第一次调用会自动把浏览器拉起来 |
| `quiz_fill` | 逐题点选项/填文字 + 回读确认。**不点提交**，也不点暂时保存 |
| `quiz_status` | 可选：浏览器/页面/登录状态 |
| `quiz_open` | 可选：换页面，或第一次扫码登录 |
| `quiz_glyphs` | 可选：字体加密时回来填「字形 → 字符」 |
| `quiz_check` | 可选：独立回读，报每题有没有答案 |

`/chaoxing` 命令是不经过模型的自查入口：

```
/quiz                 浏览器在不在、当前页、登录态、开着几个标签
/quiz open <url>       导航过去，并告诉你登没登录
/quiz read             读一次，报题量和题型分布
/quiz check            每题有没有答案
/quiz stop             断开调试连接（浏览器窗口保留，登录态保留）
```

## 两遍：第一遍快，第二遍准（可选）

**第一遍不求证**——一次答完，低置信度的题只在结果里标一行，不额外花时间。

想更稳就做第二遍，只针对那几题：自己去查依据（搜规范、写几行代码让编译器验证、翻课程材料都行），查完只对这几题再调一次：

```
quiz_fill { answers: [ {qid: "…", answer: "…", confidence: 0.95} ],
                allowBlank: true, check: "readback" }
```

其他题一次都不点；`strict` 在这里会拒绝（它要求整页都有答案）。查不出结果就保留第一遍的答案，把分歧写清楚。

## 大题与填空

- **填空（短、纯文本）**：直接填，包括 `-13/64`、`2πr²` 这类能打出来的表达式。
- **简答 / 论述 / 编程 / 物理大题**：不在页面上打字。正文放在对话里，配上手写方案（见下）。
- 判不准就按大题处理——先给人看。

手写这步不在插件里做：本仓库没有生图能力。正文拿去 ChatGPT / Gemini / Claude 里用 [handwrite-page](https://github.com/QwQBiG/skills/blob/main/skills/handwrite-page/SKILL.md) 生成手写页，或者自己誊写。

## 三条硬规矩

1. **闸门在点击之前跑完**：qid 不在页面上、答案格式非法、题型不符 → 整批拒绝，**0 次点击**。
2. **字体只要有字形没识别出来，就返回原文 + sprite 图片，不做半解码**。半解码的文本会让模型照着乱码答。
3. **多选题先读当前值，只点差集**，不会把已选项取消掉。

## 设置

全部参数都在 **设置 → 插件 → dsh-quiz** 的表单里，改完即生效（脚本改动才要重新加载插件）。

| 参数 | 默认 | 作用 |
|---|---|---|
| `edgePort` | `9411` | 调试端口。插件自己起的浏览器用它 |
| `browser` | `auto` | `auto` 先找 Edge 再找 Chrome；`edge` / `chrome` 只认那一个 |
| `browserExe` | 空 | 写死可执行文件路径，优先于 `browser` |
| `edgeExe` | 空 | 旧字段，等价 `browserExe`，保留兼容 |
| `userDataDir` | 空 | 浏览器配置目录；留空时 Edge 用 `~/.dsh/chaoxing/browser`，Chrome 用 `browser-chrome` |
| `headless` | `false` | 无头模式。首次登录必须关掉，否则看不到窗口 |
| `attachTimeoutMs` | `15000` | 连 DevTools 的等待上限。超时报错而不是卡死 |
| `decodeGlyphs` | `true` | 自动解析字体加密的乱码文字并导出字形图 |
| `downloadImages` | `true` | 把题干里的图片/公式下载到本地，read 返回本地路径；关掉只给原始 URL |
| `useVerdictCache` | `true` | 复用之前决定过的答案，命中时明确标注 |
| `readWaitMs` | `6000` | 读题时等页面把题目渲染出来的上限（毫秒）。有些作业页导航完成后才异步填试卷 |
| `dataDir` | 空 | 字形缓存和字形图目录，留空用 `~/.dsh/chaoxing` |
| `checkMode` | `readback` | 默认校验强度：`none` / `readback` / `strict` |
| `minConfidence` | `0.75` | 低于这个置信度的题只报警告，不拦截 |
| `allowBlank` | `false` | 允许有题没答案也照样填 |
| `clickDelayMs` | `60` | 两次点击的间隔，页面卡就调大 |
| `settleMs` | `350` | 填完到回读之间的等待 |
| `maxQuestions` | `200` | 单页题目上限，超过直接拒绝 |

单次调用还能覆盖：`quiz_read {includeGlyphs}`、`quiz_fill {check, allowBlank, minConfidence, dryRun}`。

### 用哪个浏览器

| 值 | 行为 | 配置目录 |
|---|---|---|
| `auto`（默认） | 先找 Edge，找不到再找 Chrome | `~/.dsh/chaoxing/browser` |
| `edge` | 只用 Edge，找不到就报错，不会偷偷换成 Chrome | `~/.dsh/chaoxing/browser` |
| `chrome` | 只用 Chrome，找不到就报错 | `~/.dsh/chaoxing/browser-chrome` |

Chrome 用独立目录，**登录态和 Edge 分开**：切到 Chrome 要单独扫码一次，切回 Edge 原来的登录还在。

一个端口只能被一个浏览器占。配置写 `chrome` 但端口已被 Edge 占着时，`quiz_status` 第一行会写明，避免以为在用 Chrome 其实在点 Edge。

也可以直接写 `cordis.patch.yml`：

```yaml
- id: chaoxing
  config:
    checkMode: strict
    minConfidence: 0.8
    browser: chrome
```

## 登录态

登录态存在浏览器配置目录里（`~/.dsh/chaoxing/browser`，Chrome 是 `browser-chrome`）。三种掉法，表现不一样：

| 现象 | 原因 | 怎么办 |
|---|---|---|
| `quiz_read` 说「这个浏览器还没登录学习通」，当前页是 `passport2.chaoxing.com/...` | 会话过期，或那个浏览器窗口被关过 | 在那个窗口里扫码一次，然后直接再读一次 |
| `quiz_status` 报 `login-page`，但窗口里看起来已经登录 | 页面还在跳转链上就被读了 | 等页面停稳再看；`quiz_open` 会等 URL 稳定才返回 |
| Edge 里登录着，切到 Chrome 又要登录 | 两个浏览器各用一份配置目录 | 设计如此。换回 Edge 原来的登录还在；只想登一次就把 `browser` 固定成那个浏览器 |

**别关那个浏览器窗口。** 关掉之后非持久化的会话 cookie 会丢，下次要重扫。`headless: true` 首次登录时看不到窗口，也会卡在这一步。

## 原理（可以不看）

- **题目藏在三层 iframe 里**（`studentstudy → knowledge/cards → work/index.html → doHomeWorkNew`），其中一层跨域。插件遍历所有执行上下文，每帧跑同一个抽取器，按 `qid` 合并去重。
- **字体反爬**（`font-cxsecret`）：DOM 里是假字符，靠内嵌字体渲染成正确字形。插件把字形渲到 canvas、算形状签名、查本地缓存；未命中的拼成一张 sprite PNG 交给模型读一次，读完按签名永久缓存。不维护两万字对照表，越用越准。
- **回读比的是页面自己的状态**，不是「我刚才点过了」：看选中类、hidden 输入框的值、多选集合排序后是否一致。

分层与依赖方向见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

维护者发布流程见 [docs/RELEASE.md](docs/RELEASE.md)。

## 依赖与平台

| | |
|---|---|
| DSH | 桌面版（Electron），宿主提供 `tools` / `commands` 服务 |
| 浏览器 | Windows 上 Edge 或 Chrome；macOS 走 `/Applications/*.app`；Linux 走 `/usr/bin`、`/snap/bin` |
| Node | **22.13+**（用到全局 `WebSocket`） |
| 其它 | 运行时零依赖：不装 npm 包、不装 Python 包 |

macOS / Linux 的浏览器路径已有测试覆盖，但没在真机上跑过完整流程，见 [issues](https://github.com/QwQBiG/dsh-quiz/issues)。

## 开发

```powershell
npm test          # 纯函数 + 配置面 + 分层守卫，96 项，不需要浏览器
npm run test:e2e  # 浏览器回归，43 项，起本地 fixture，独立端口 + 临时 profile
npm run probe     # 手工跑一遍 读→填→校验，打 JSON 报告
```

`fixtures/quiz.html` 复刻了四种题型的真实 DOM 结构与 `addChoice` / `addMultipleChoice` 行为；`fixtures/fonts.html` 复刻了 `style#cxSecretStyle` + `font-cxsecret` 的字体加载方式。两个都是合成样本，不含任何平台内容。

平台改版后：

```powershell
node tools/inspect.mjs --url "<出问题的页面>" --q 0
node tools/capture-fixture.mjs --url "<同一页面>" --out fixtures/paper.html
npm run test:e2e
```

## 已知限制

- 选择器跟平台改版：学习通有三代页面（`mooc2-ans` / `mooc-ans` / 老 `mycourse`），换版后抽取器可能要跟着修。`quiz_read` 的 `frames` 字段会告诉你是哪一帧读到的。
- 图片题、公式题：题干里的图片会下载到 `~/.dsh/chaoxing/images/`（按 URL 内容寻址，重复读不重复下），`quiz_read` 返回本地路径；下载失败的那几张保留原始 URL，报告里会标出来。
- **考试页已支持**（`exam-ans/.../exam/preview`）：选项按人打乱，答案按 `span.num_option[data]` 的键解析；填空与简答走 UEditor，换行和代码缩进会保留。细节与坑见 [docs/EXAM.md](docs/EXAM.md)。
- 考试页点选即保存（每题的自动提交），所以**点之前先算好**；交卷按钮同样不碰。
- 主观题（简答/论述）：能填，但真实页面里的富文本编辑器（`contenteditable`）没有端到端验证过，只在 fixture 上验过 `input`/`textarea`。
- 题型码覆盖 0–7：0 单选 / 1 多选 / 2 填空 / 3 判断 / 4 简答 / 5 名词解释 / 6 论述 / 7 计算。5–7 一律按长答案处理（格式校验按文本，按项目规则不往页面里打字）。
- 桌面客户端（`cxstudy.exe`）里打开的节点不支持，只支持网页版。
- 登录态存在浏览器配置目录里，掉登录就重扫一次。

## 免责声明

自用工具，只在你自己的账号、你有权处理的课程上用。填错的答案进了成绩通常撤不回来——每次提交前都自己看一眼。

## License

Apache License 2.0 —— 见 [LICENSE](LICENSE) 与 [NOTICE](NOTICE)
