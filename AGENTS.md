# magpie-tokenfuture

Magpie 的 TokenFuture 供应商插件。假设上游提供 OpenAI 兼容的 `GET /v1/models` 与 `POST /v1/chat/completions`。

## 结构

- `index.mjs`：唯一入口，注册 `config`、`auth`、`provider.models`，含模型归一化与目录拉取。
- `test/index.test.mjs`：`node --test` 契约测试，只用假 fetch，不发起真实请求。
- `package.json`：插件元数据与 `magpie` 清单。

## 约定

- 不写死真实 API Key；测试夹具只用明显假值。
- 动态模型目录失败时回退静态列表并打 `magpie.fellBack` 标记；401/403 必须向上抛出。
- API 地址只接受 HTTPS、无端口、无 userinfo；默认常量与 `options.baseUrl`、`TOKENFUTURE_BASE_URL` 优先级为 options > env > 默认。
- 新逻辑先补测试；交付前跑 `node --check index.mjs` 与 `node --test`。
