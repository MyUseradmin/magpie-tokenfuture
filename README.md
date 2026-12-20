# magpie-tokenfuture

Magpie 的 TokenFuture 供应商插件（OpenAI Chat Completions 兼容）。

## 能做什么

- 用 API Key 接入对话：动态读取 `GET {baseUrl}/models`，失败时回退内置模型；流式输出和工具调用由 Magpie 的 `@ai-sdk/openai-compatible` 通道处理。
- 可选接入 TokenFuture 网页登录态，由 Magpie 自动刷新并执行每日签到。
- `401/403` 直接暴露为登录失效，不伪装成模型回退；签到遇到验证码不会绕过。

## 安装

```powershell
magpie plugin add D:\Codex\magpie-tokenfuture
```

基础对话只填 API Key 即可。需要自动签到时，使用下面的网页会话登录方式。

## 自动签到

TokenFuture 的签到接口只接受网页登录态，不接受 API Key。插件提供单独的“TokenFuture 网页会话（自动签到）”登录方式，同时保存：

- API Key：继续用于 `/v1` 对话和模型目录。
- 网页 `refresh_token`：只用于刷新网页会话和签到，不会作为对话凭据发送。

### 获取网页 `refresh_token`

TokenFuture 刷新令牌会轮换。添加账号时插件会先验证 API Key，再立即刷新一次以验证网页令牌；旧 `refresh_token` 会随之轮换并失效。请务必使用**无痕窗口或独立浏览器配置**登录，避免和日常浏览器共用同一个会话；否则原浏览器会话之后可能无法刷新。

1. 在无痕窗口登录 `https://tokenfuture.si`。
2. 打开浏览器开发者工具 → Application（应用）→ Local Storage → `https://tokenfuture.si`。
3. 复制 `refresh_token` 的值。
4. 回到 Magpie → Providers → TokenFuture，新增或重新登录账号，选择“TokenFuture 网页会话（自动签到）”，分别填写 API Key 和 `refresh_token`。
5. 打开 Settings → Usage → Plugins → TokenFuture 的 **Daily check-in**，再按一次 **Check in now** 验证。

不要把 `refresh_token` 粘贴到聊天窗口、Issue 或日志中。每日签到开关由 Magpie 提供，默认关闭。

## 登录方式差异

- **TokenFuture API Key**：只用于对话和模型列表；点击签到时插件会提示补充网页会话，不会伪造签到时或失败。
- **TokenFuture 网页会话（自动签到）**：同时保存 API Key 与网页会话，支持自动刷新、手动“Check in now”和 Magpie 每日自动签到。

插件会自动保存刷新后的 `access_token` 与轮换后的 `refresh_token`。登录被撤销或刷新令牌过期时，Magpie 会将会话标为失效，需要在插件中重新登录。网页会话固定请求 `https://tokenfuture.si/api/v1`，不会跟随自定义 `baseUrl` 发往第三方中继。

## 修改对话 API 地址

三种方式，优先级从高到低：

1. 插件 Options：`{ "baseUrl": "https://你的域名/v1" }`
2. 环境变量：`TOKENFUTURE_BASE_URL=https://你的域名/v1`
3. `providers.json` 里的 `provider.tokenfuture.api`

地址必须是 HTTPS、不带自定义端口、不带账号信息和查询参数。该配置只影响对话与模型列表，不影响固定的签到接口。

## 说明

- 模型能力（推理、视觉、temperature）按模型 id 推断；上游未上报的上下文上限与价格保持 0，不做猜测。
- 没有额度接口，因此不显示额度卡片。
- 测试：`npm test`；语法检查：`npm run check`。
