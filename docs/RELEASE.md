# 发布

给维护者看的。三道门：npm → 市场 → 自检。

## 0. 前置

- npm 登录：`npm whoami` 能返回用户名
- `package.json` 的 `version` 是**要发的那个精确版本**，市场只接受精确版本
- 许可证是 OSI 认可的（本仓库：`Apache-2.0`）

### 首版与后续，走两条不同的路

| | 首版（包还不存在） | 之后每一版 |
|---|---|---|
| 方式 | 手工 `npm publish`，需要过 2FA | 打 tag，CI 用 OIDC 发布 |
| 验证码 | 要（TOTP 或恢复码），或临时关掉「写操作要 2FA」 | **不要**，也不需要 npm token |
| 为什么 | npm 不允许给不存在的包配 trusted publisher | 已经配好 trusted publisher |

**账号只有 WebAuthn 安全钥匙、没有 TOTP 时**（本仓库作者的情况）：CLI 的 `--otp=` 拿不到码，只能
在浏览器里做一次——要么临时取消「Require two-factor authentication for write actions」，要么用
`Manage Recovery Codes` 生成一个恢复码当 `--otp` 用。

> **别用恢复码去发布。** npm 对"使用恢复码"这个动作有 **72 小时安全冻结**：期间不能发布、不能建
> token、不能改账号设置，到期自动解除。冻结期内反复重试没有意义。
> 出处：[npm Docs](https://docs.npmjs.com/recovering-your-2fa-enabled-account/)、
> [GitHub Changelog](https://github.blog/changelog/2026-09-09-npm-extends-recovery-code-security-holds-to-all-accounts/)
>
> 可行的替代：在浏览器里生成一个**带 Bypass 2FA 的 granular token**（安全钥匙确认），写进本机
> `~/.npmrc`，再用它发布——不触发冻结，也不需要 TOTP。

`.github/workflows/publish.yml` 在包还不存在时会直接报错退出，所以 trusted publisher 配好之前
不要推 `v*` tag，否则只会多一条红色的运行记录。

首版发成功后的一次性配置：npmjs.com → 包 → Settings → Publishing access → Add trusted publisher，
填 GitHub 仓库 `QwQBiG/dsh-chaoxing`、workflow `publish.yml`。之后 `.github/workflows/publish.yml`
接管，`v*` tag 一推就发，带 provenance 证明。

## 1. 发 npm

```powershell
npm whoami                                  # 必须先能返回用户名
npm test                                    # 76 项，秒级
npm pack --dry-run                          # 看一眼内容：12 个文件，不该有 fixtures/
npm publish --access public                 # 非 scoped 包不需要 --access，写上无害
npm view dsh-chaoxing@0.3.1 dist.tarball    # 确认能查到，市场会去下这个 tarball
```

发布后这两条应该都对：

```powershell
npm view dsh-chaoxing version               # 0.3.1
npm view dsh-chaoxing license               # Apache-2.0
```

## 2. 上市场

市场：DSH Go 插件市场，仓库 `ccch1mneyyy/dsh-go-market`。
规则摘要：**一个 PR 只加/改一个条目**，条目里写精确版本，不写 `tier`、风险、完整性或审核结论。

条目文件路径：`plugins/dsh-chaoxing.json`（非 scoped 包用 `<包名>.json`）

```json
{
  "name": "dsh-chaoxing",
  "version": "0.3.1",
  "title": {
    "zh": "学习通答题填充",
    "en": "Chaoxing answer filler"
  },
  "summary": {
    "zh": "读完一页学习通作业，答好、点好、填好，停在提交按钮前面",
    "en": "Reads a whole Chaoxing assignment, answers it, fills it, then stops before Submit"
  },
  "category": "productivity",
  "screenshots": [],
  "homepage": "https://github.com/QwQBiG/dsh-chaoxing"
}
```

`category` 只能是 `tools` / `media` / `productivity` / `communication` / `other`；这里选 `productivity`（学习/作业场景），如果市场方倾向 `tools` 就改一个词。

```powershell
gh repo fork ccch1mneyyy/dsh-go-market --clone
# 在 fork 里：新增 plugins/dsh-chaoxing.json，内容如上
git checkout -b add/dsh-chaoxing
git add plugins/dsh-chaoxing.json
git commit -m "add dsh-chaoxing 0.3.1"
git push -u origin add/dsh-chaoxing
gh pr create --repo ccch1mneyyy/dsh-go-market --base main --head <你的账号>:add/dsh-chaoxing \
  --title "add dsh-chaoxing 0.3.1" --body "Chaoxing (Xuexitong) assignment filler for DSH. $npm 包 dsh-chaoxing@0.3.1，Apache-2.0。"
```

市场的自动检查会：重新下载 npm tarball、核对 SHA-512、读包内真实 `package.json` 与 bundle patch、查 npm 公告。**不会执行包内脚本**。全部通过后自动合并，无需人工审批。

会挡住的：版本不存在、许可不在 SPDX OSI 清单、包体积 > 50 MiB、包身份 / SHA-512 / bundle patch 不一致、格式 1 无效、上了 high/critical 公告、提交了 `tier`、必需的网络查询失败。

只标记不挡的：安装生命周期脚本或原生二进制（high）、子进程 / 文件写入 / 大型压缩源码（medium）、网络调用（low）。本插件会被标出「子进程」和「文件写入」——它要起浏览器、写字形缓存，这是事实，不是误报。

## 3. 发完自检

```powershell
# 从 npm 装一遍（不是 link），确认能起来
plugin_manager
  action: install_bundle
  target: dsh-chaoxing@0.3.1
```

然后 `chaoxing_status` 有返回、`/chaoxing` 能列状态。切回开发链接见 README 的安装段。

## 版本号

- 修 bug、改文案：`patch`
- 加功能、加设置项：`minor`
- 破坏兼容（改工具参数、改答案格式）：`major`

市场里同一个文件只留最新版本号，**不追加历史版本**。
