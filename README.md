# magpie-tokenfuture

Magpie 的 TokenFuture 供应商插件（OpenAI Chat Completions 兼容）。

## 能做什么

- 用 API Key 接入对话：动态读取 `GET {baseUrl}/models`，失败时回退内置模型；流式输出和工具调用由 Magpie 的 `@ai-sdk/openai-compatible` 通道处理。
- 浏览器弹窗登录：在独立登录窗口登录 TokenFuture，自动导入网页会话，并自动选择或创建可用 API Key。
- 余额展示：优先用 API Key 读取 `GET {baseUrl}/usage` 的 `balance`；没有 API Key 或该接口不可用时，用网页会话读取 `GET /api/v1/auth/me` 的余额，在资源看板显示为「账户余额 $x.xx」。
- X 评论福利工具：列出已登录的 TokenFuture 账号，由用户显式选择参与账号；使用 Magpie 配置目录下的专用 Edge/Chromium 配置登录一次 X，然后检查或评论最新活动并避免重复。
- `401/403` 直接暴露为登录失效，不伪装成模型回退；签到遇到验证码不会绕过。

## 安装

```powershell
magpie plugin add github:MyUseradmin/magpie-tokenfuture
```

可以通过 API Key 使用基础对话；也可以直接使用浏览器登录，插件会自动导入网页会话并选择或创建 API Key，无需手动填写。

## API Key 自动创建

使用「TokenFuture 网页登录（自动签到）」时，插件会自动准备模型调用所需的 API Key，不需要手动填写：

- 已有可用分组的 Key：自动复用；
- 只有未分组 Key：自动分配到可用分组，优先公益分组；
- 没有任何 Key：自动创建一个名为 `Magpie` 的 Key 并绑定分组；
- 没有可用分组：直接报错，不创建 0 模型的占位账号。

## 自动签到

TokenFuture 的签到接口只接受网页登录态，不接受 API Key。推荐直接使用浏览器登录：

1. 在 Magpie → Providers → TokenFuture 选择「TokenFuture 网页登录（自动签到）」。
2. 插件会打开一个独立的 Chrome / Edge 登录窗口（按普通浏览器启动、不开放调试端口，人机验证可正常通过）；在窗口里登录 `https://tokenfuture.si`（邮箱密码、验证码或第三方登录都可以）。
3. 登录完成后窗口会自动关闭（没自动关时手动关闭即可）。插件随后以无头方式读取登录态并刷新网页会话，再按以下顺序准备可用于模型的 API Key：优先复用已分组且最近使用过的 Key；只有未分组的 Key 时自动把它分配到可用分组（优先公益分组）；没有任何 Key 时创建一个带分组的 `Magpie` Key。账户没有可用分组时会直接报错，不会添加一个 0 模型的占位账号。
4. 在 Settings → Usage → Plugins → TokenFuture 打开 **Daily check-in** 开关，再按一次 **Check in now** 验证。

登录窗口使用临时独立浏览器配置（默认系统临时目录，可用 `xPromoTmpDir` 指定），不会读取或影响日常浏览器里的 TokenFuture 登录态；登录成功或取消后窗口会自动关闭、临时配置自动清理。

## X 评论福利工具

插件提供 Magpie 工具 `magpie-tokenfuture_x_promo`，并自带后台自动评论，不需要单独复制 `x-promo` 脚本，也不需要系统计划任务。

自动评论优先使用随插件依赖安装的 `playwright-core` headless 模式，复用现有专用 Edge/Chrome 配置；如果依赖不可用或启动失败，则回退到离屏普通 Edge/Chromium。用户无需全局安装 Playwright CLI。

### 首次设置

1. 打开 TokenFuture 供应商编辑器，滚动到底部的 **X 评论福利** 面板。
2. 在面板里选择参与评论的 TokenFuture 账号。
3. 点 **登录 X 账号**，在打开的专用 Edge 窗口里登录自己的 X 账号，登录完成后关闭窗口。

4. 之后无需操作。插件在 Magpie 运行期间：
   - 每天本地时间 `15:30` 读取 TokenFuture 公告；
   - 若还没出现新活动，会在 `16:30`、`17:30` 各补查一次，之后停止到次日；
   - 如果当天已经评论或已处理过活动，后续补查会直接停止；
   - 如果 Magpie 当天 `15:30` 后才启动，会在启动约 30 秒后补跑一次；
   - 发现新的 X 评论福利帖且当前 TokenFuture 用户名尚未评论时，自动评论并验证；
   - 已处理的活动不会重复评论；没有新活动时不会启动浏览器。

同一面板也提供 **检查 X 活动** 和 **立即参与 X 评论** 按钮。插件另外提供 Magpie 工具、独立页面和 Usage 卡片按钮，均使用同一套选择与状态。

也可以使用命令完成同一套操作：

```powershell
magpie tool magpie-tokenfuture_x_promo --action accounts
magpie tool magpie-tokenfuture_x_promo --action select --account <账号id>
```

手动登录、检查和执行：

```powershell
magpie tool magpie-tokenfuture_x_promo --action login_x
magpie tool magpie-tokenfuture_x_promo --action status
magpie tool magpie-tokenfuture_x_promo --action check   # 只检查，不发送
magpie tool magpie-tokenfuture_x_promo --action run     # 需要时发送评论
```

默认优先使用 **Microsoft Edge**，找不到时再尝试 Chrome / Brave / Chromium。登录配置保存在 Magpie 配置目录的 `plugin-data/tokenfuture-x-promo/x-profile`，不会读取朋友日常浏览器的 Cookie。手动“立即参与 X 评论”会先弹出确认框。

参与评论的是第 1 步选中的 **TokenFuture 账号的平台用户名**；X 发布身份是第 2 步登录到专用配置里的 X 账号。状态只保存用户名的不可逆摘要，不保存明文用户名。

可在插件 Options 中配置：

```json
{
  "xPromoBrowser": "",
  "xPromoProxy": "",
  "xPromoProxyProgram": "",
  "xPromoTmpDir": "",
  "xPromoAuto": true,
  "xPromoAt": "15:30",
  "xPromoPanelPort": 3477
}
```

`xPromoAuto` 默认开启，`xPromoAt` 默认 `15:30`；设为 `false` 可关闭后台自动评论。每天最多检查 3 次，不做高频轮询。`xPromoProxy` 留空时优先复用本机已开放的 `127.0.0.1:7890`，否则让浏览器使用系统网络设置；`xPromoProxyProgram` 用于运行评论时自动启动代理客户端。X 登录失效会自动停止本次评论并写日志，重新点一次 **登录 X 账号** 即可恢复。插件自动评论需要 Magpie 处于运行状态；若整天未运行，会在下次启动时补跑。

### 手动方式（备用）

没有 Chrome / Edge / Chromium，或者弹窗登录不可用时，可以选择「TokenFuture 网页会话（手动粘贴 refresh_token）」：

1. 在无痕窗口登录 `https://tokenfuture.si`。
2. 打开浏览器开发者工具 → Application（应用）→ Local Storage → `https://tokenfuture.si`。
3. 复制 `refresh_token` 的值。
4. 在 Magpie 中选择「TokenFuture 网页会话（手动粘贴 refresh_token）」，填写 API Key 和 `refresh_token`。

`refresh_token` 会轮换，不要把它粘贴到聊天窗口、Issue 或日志中；手动方式请使用无痕窗口或独立浏览器配置，避免和日常浏览器共用同一个会话。

## 登录方式差异

- **TokenFuture API Key**：只用于对话和模型列表；点击签到时插件会提示补充网页会话，不会伪造签到成功或失败。
- **TokenFuture 网页登录（自动签到）**：打开独立登录窗口，自动导入网页会话并选择或创建 API Key，支持自动刷新、手动“Check in now”和 Magpie 每日自动签到。
- **TokenFuture 网页会话（手动粘贴 refresh_token）**：同一能力的备用入口，适合无法启动浏览器的环境。

插件会自动保存刷新后的 `access_token` 与轮换后的 `refresh_token`。登录被撤销或刷新令牌过期时，Magpie 会将会话标为失效，需要在插件中重新登录。网页会话固定请求 `https://tokenfuture.si/api/v1`，不会跟随自定义 `baseUrl` 发往第三方中继。

## 修改对话 API 地址

三种方式，优先级从高到低：

1. 插件 Options：`{ "baseUrl": "https://你的域名/v1" }`
2. 环境变量：`TOKENFUTURE_BASE_URL=https://你的域名/v1`
3. `providers.json` 里的 `provider.tokenfuture.api`

地址必须是 HTTPS、不带自定义端口、不带账号信息和查询参数。该配置只影响对话、模型列表和 API Key 的余额查询；签到和网页会话余额固定请求 `https://tokenfuture.si/api/v1`。

## 说明

- 模型能力（推理、视觉、temperature）按模型 id 推断；上游未上报的上下文上限与价格保持 0，不做猜测。
- 余额来自账户的 `balance` 字段，按网站相同的 `$x.xx` 格式显示；未返回有效余额时显示读取错误，不猜测数字。
- 测试：`npm test`；语法检查：`npm run check`。
