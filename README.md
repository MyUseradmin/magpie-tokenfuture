# magpie-tokenfuture

Magpie 的 TokenFuture 供应商插件（OpenAI Chat Completions 兼容）。

## 能做什么

- 一条 API Key 接入 TokenFuture。
- 动态读取 `GET {baseUrl}/models`，失败时回退内置常用模型列表。
- 流式输出、工具调用由 Magpie 的 `@ai-sdk/openai-compatible` 通道处理。
- `401/403` 直接暴露为登录失效，不伪装成模型回退。

## 前提

TokenFuture 必须提供 OpenAI 兼容接口：

- `GET {baseUrl}/models`（可选，失败会自动回退）
- `POST {baseUrl}/chat/completions`
- 认证头 `Authorization: Bearer <key>`

默认地址是 `https://tokenfuture.si/v1`。如果你的 TokenFuture 站点地址不同，需要改成实际地址，否则填 Key 也不会通。

## 安装

```powershell
magpie plugin add D:\Codex\magpie-tokenfuture
```

然后在 Magpie → Providers → TokenFuture 里粘贴 API Key。命令行：

```powershell
magpie plugin login tokenfuture
```

## 修改 API 地址

三种方式，优先级从高到低：

1. 插件 Options：`{ "baseUrl": "https://你的域名/v1" }`
2. 环境变量：`TOKENFUTURE_BASE_URL=https://你的域名/v1`
3. `providers.json` 里的 `provider.tokenfuture.api`

地址必须是 HTTPS、不带自定义端口、不带账号信息和查询参数。

## 说明

- 模型能力（推理、视觉、temperature）按模型 id 推断；上游未上报的上下文上限与价格保持 0，不做猜测。
- 没有额度接口，因此不显示额度卡片。
- 测试：`npm test`；语法检查：`npm run check`。
