# magpie-tokenfuture

Magpie 的 TokenFuture 供应商插件。假设上游提供 OpenAI 兼容的 `GET /v1/models` 与 `POST /v1/chat/completions`。

## 结构

- `index.mjs`：唯一入口，注册 `config`、`auth`、`provider.models`，含模型归一化与目录拉取。
- `src/x-promo.mjs`：内置 X 评论福利工具，负责 TokenFuture 账号选择、专用 Edge/Chromium 登录、活动检测、评论与状态保存。
- `test/index.test.mjs`：`node --test` 契约测试，只用假 fetch，不发起真实请求。
- `test/x-promo.test.mjs`：X 评论工具的账号摘要、选择持久化、Edge 优先与状态脱敏测试。
- `package.json`：插件元数据与 `magpie` 清单。

## 约定

- 不写死真实 API Key；测试夹具只用明显假值。
- 动态模型目录失败时回退静态列表并打 `magpie.fellBack` 标记；401/403 必须向上抛出。
- API 地址只接受 HTTPS、无端口、无 userinfo；默认常量与 `options.baseUrl`、`TOKENFUTURE_BASE_URL` 优先级为 options > env > 默认。
- X 评论必须由用户显式选择 TokenFuture 账号；状态文件不保存明文用户名或 Token；X 使用 Magpie 配置目录下的独立 Edge/Chromium 配置，默认优先 Microsoft Edge。
- TokenFuture 账号卡片通过 `auth.usage.actions` 暴露 X 评论按钮：未选中时显示“设为 X 评论账号”，选中后展开“已选为 X 评论账号 / 登录 X 账号 / 检查 X 活动 / 立即参与 X 评论”，由 `auth.action` 执行。
- 插件在 Magpie 宿主中默认启动 X 评论每日任务：每天本地时间 `15:30` 检查；没有新活动时在 `16:30`、`17:30` 各补查一次，最多 3 次；当天已处理或已评论则立即停止补查。Magpie 在当天首轮后启动时约 30 秒后补跑。`xPromoAuto=false` 可关闭，`xPromoAt` 可改首轮时间。自动任务与手动按钮共用同一工具和状态。
- `magpie.panels` 在 TokenFuture 供应商编辑器内嵌 `panel/x-promo.html`，通过 `magpie.page.service` 的本地 `127.0.0.1:3477` 服务调用同一个 X 评论工具；面板提供账号选择、登录 X、检查、立即评论和自动任务状态。
- X 评论相关中间文件默认使用系统临时目录，可由 `xPromoTmpDir` 覆盖；浏览器登录配置不得进入 Git。
- 新逻辑先补测试；交付前跑 `node --check index.mjs` 与 `node --test`。
