import { createHash } from "node:crypto";

const PROVIDER = "tokenfuture";
const PROVIDER_NAME = "TokenFuture";
const DEFAULT_BASE = "https://tokenfuture.si/v1";
const WEBSITE = "https://tokenfuture.si";
const WEB_API = "https://tokenfuture.si/api/v1";
const SDK = "@ai-sdk/openai-compatible";
const VERSION = "0.2.0";
const FELL_BACK = Symbol.for("magpie.fellBack");
const FELL_BACK_WHY = Symbol.for("magpie.fellBackWhy");
const CATALOG_TIMEOUT_MS = 15_000;
const WEB_TIMEOUT_MS = 15_000;
const MAX_MODELS = 500;

const FALLBACK_IDS = Object.freeze([
  "gpt-6-luna",
  "gpt-6.1-terra",
  "gpt-6.3-astra",
  "claude-fable-5-2",
  "claude-mythos-5-2",
  "claude-fable-5-1",
  "claude-fable-5",
  "claude-opus-4-5-20251101",
  "claude-opus-4-6",
  "claude-opus-4-7",
  "claude-opus-4-8",
  "claude-opus-5-5",
  "claude-opus-5",
  "claude-sonnet-5-5",
  "claude-sonnet-5",
  "claude-sonnet-4-6",
  "claude-sonnet-4-5-20250929",
  "claude-haiku-4-5-20251001",
  "claude-haiku-5-5",
]);

const NON_CHAT_MODEL =
  /(?:embed|embedding|tts|whisper|transcribe|rerank|moderation|dall-?e|imagen|sora|veo|flux|stable-diffusion|image-gen|audio)/i;

function nameFromId(id) {
  const base = String(id)
    .split("/")
    .pop()
    .replace(/-(\d+)-(\d+)(?=-|$)/g, "-$1.$2");
  return base
    .split(/[-_]/)
    .filter(Boolean)
    .map((part) => {
      if (/^gpt$/i.test(part)) return "GPT";
      if (/^glm$/i.test(part)) return "GLM";
      if (/^qwen/i.test(part)) return part.replace(/^qwen/i, "Qwen");
      if (/^vl$/i.test(part)) return "VL";
      return /^[a-z]/.test(part) ? part[0].toUpperCase() + part.slice(1) : part;
    })
    .join(" ");
}

function modelTraits(id) {
  const key = String(id).toLowerCase();
  const reasoning =
    /(?:^|[/\-_.])(?:o[134](?:-|$)|gpt-5|gpt-6|r1|qwq)|reason|thinking/.test(key);
  const vision =
    /(?:gpt-4o|gpt-4\.1|gpt-5|gpt-6|claude|gemini|vision|qwen[^/]*vl|glm[^/]*v|omni|grok[^/]*(?:vision|4))/.test(
      key,
    );
  const temperature = !/(?:^|[/\-_.])(?:o[134](?:-|$)|gpt-5(?:-|$)|gpt-6(?:-|$))/.test(
    key,
  );
  return { reasoning, vision, temperature };
}

function modelEntry(id, base) {
  const traits = modelTraits(id);
  return {
    id,
    name: nameFromId(id),
    api: { id, url: base, npm: SDK },
    status: "active",
    cost: { input: 0, output: 0, cache: { read: 0, write: 0 } },
    limit: { context: 0, output: 0 },
    modalities: {
      input: traits.vision ? ["text", "image"] : ["text"],
      output: ["text"],
    },
    capabilities: {
      temperature: traits.temperature,
      reasoning: traits.reasoning,
      toolcall: true,
      attachment: traits.vision,
      input: {
        text: true,
        image: traits.vision,
        audio: false,
        video: false,
        pdf: false,
      },
      output: { text: true, image: false, audio: false, video: false, pdf: false },
    },
  };
}

function normalizeBase(raw) {
  const input = String(raw ?? "").trim().replace(/\/+$/, "");
  if (!input) throw new Error("TokenFuture API 地址为空");
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new Error("TokenFuture API 地址不是有效的 URL");
  }
  if (url.protocol !== "https:") {
    throw new Error("TokenFuture API 地址必须使用 HTTPS");
  }
  if (url.port) throw new Error("TokenFuture API 地址不能指定自定义端口");
  if (url.username || url.password) {
    throw new Error("TokenFuture API 地址不能包含账号信息");
  }
  if (url.search || url.hash) {
    throw new Error("TokenFuture API 地址不能包含查询参数或锚点");
  }
  return input;
}

function resolveBase(options = {}, providerApi, env = process.env) {
  const raw =
    options?.baseUrl ?? env?.TOKENFUTURE_BASE_URL ?? providerApi ?? DEFAULT_BASE;
  return normalizeBase(raw);
}

function fallbackModels(base, reason) {
  const models = Object.fromEntries(
    FALLBACK_IDS.map((id) => [id, modelEntry(id, base)]),
  );
  if (reason) {
    models[FELL_BACK] = true;
    models[FELL_BACK_WHY] = reason;
  }
  return models;
}

function redact(text, ...secrets) {
  let value = String(text ?? "");
  for (const secret of secrets.flat()) {
    if (typeof secret === "string" && secret) {
      value = value.split(secret).join("[redacted]");
    }
  }
  return value
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[redacted]")
    .replace(
      /(["']?(?:access_token|refresh_token|api_key|apikey|authorization)["']?\s*[:=]\s*["']?)[^"'\s,}]+/gi,
      "$1[redacted]",
    );
}

function cleanToken(value) {
  const trimmed = String(value ?? "").trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed === "string") return parsed.trim();
    } catch {}
  }
  return trimmed;
}

function cleanMessage(value, fallback) {
  const text = String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return (text || fallback).slice(0, 300);
}

function fingerprint(value) {
  return createHash("sha256").update(String(value)).digest("hex").slice(0, 12);
}

function requestSignal(signal) {
  const timeout = AbortSignal.timeout(WEB_TIMEOUT_MS);
  return signal && typeof AbortSignal.any === "function"
    ? AbortSignal.any([signal, timeout])
    : signal ?? timeout;
}

async function readJson(response) {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

function safeTag(body) {
  for (const value of [body?.reason, body?.code, body?.error?.code, body?.error?.reason]) {
    if (
      (typeof value === "string" || typeof value === "number") &&
      /^[A-Za-z0-9_.:-]{1,64}$/.test(String(value))
    ) {
      return String(value);
    }
  }
  return "";
}

function attachFailure(error, body) {
  if (body && typeof body === "object" && "code" in body) error.code = body.code;
  if (typeof body?.reason === "string") error.reason = body.reason;
  return error;
}

async function webRequest({
  path,
  method,
  access,
  body,
  operation,
  fetchImpl,
  secrets = [],
  signal,
}) {
  const headers = {
    accept: "application/json",
    "user-agent": `magpie-tokenfuture/${VERSION}`,
  };
  if (access) headers.authorization = `Bearer ${access}`;
  if (body !== undefined) headers["content-type"] = "application/json";

  let response;
  try {
    response = await fetchImpl(`${WEB_API}${path}`, {
      method,
      redirect: "error",
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: requestSignal(signal),
    });
  } catch {
    throw new Error(redact(`无法连接 TokenFuture ${operation}服务`, secrets));
  }

  const payload = await readJson(response);
  if (!response.ok) {
    const tag = safeTag(payload);
    const error = new Error(
      redact(
        `TokenFuture ${operation}失败（HTTP ${response.status}${tag ? `，${tag}` : ""}）`,
        secrets,
      ),
    );
    error.status = response.status;
    throw attachFailure(error, payload);
  }

  if (
    payload &&
    typeof payload === "object" &&
    Object.prototype.hasOwnProperty.call(payload, "code")
  ) {
    if (payload.code === 0 || payload.code === "0") return payload.data;
    const tag = safeTag(payload);
    const error = new Error(
      redact(
        `TokenFuture ${operation}失败${tag ? `（${tag}）` : ""}`,
        secrets,
      ),
    );
    error.status = Number.isInteger(payload.code) ? payload.code : 0;
    throw attachFailure(error, payload);
  }
  return payload;
}

function isInvalidAccess(error) {
  if (error?.status === 401) return true;
  return [error?.code, error?.reason].some((value) =>
    /^(?:401|INVALID_TOKEN|UNAUTHORIZED|TOKEN_EXPIRED|ACCESS_TOKEN_EXPIRED)$/i.test(
      String(value ?? ""),
    ),
  );
}

function isExpiredRefresh(error) {
  if (error?.status === 401) return true;
  return [error?.code, error?.reason].some((value) =>
    /^(?:401|REFRESH_TOKEN_INVALID|INVALID_REFRESH_TOKEN|INVALID_TOKEN|INVALID_GRANT|SESSION_EXPIRED|EXPIRED_TOKEN)$/i.test(
      String(value ?? ""),
    ),
  );
}

async function refreshWebSession(
  refreshToken,
  { fetchImpl, signal, secrets = [] },
) {
  const token = cleanToken(refreshToken);
  if (!token) {
    throw Object.assign(
      new Error("TokenFuture 网页会话缺少 refresh_token，请重新登录 TokenFuture"),
      { signIn: "expired" },
    );
  }

  let data;
  try {
    data = await webRequest({
      path: "/auth/refresh",
      method: "POST",
      body: { refresh_token: token },
      operation: "刷新网页登录",
      fetchImpl,
      secrets: [...secrets, token],
      signal,
    });
  } catch (error) {
    if (isExpiredRefresh(error)) {
      throw Object.assign(
        new Error("TokenFuture 网页登录已失效，请在 Magpie 中重新登录 TokenFuture"),
        {
          status: error.status,
          code: error.code,
          reason: error.reason,
          signIn: "expired",
        },
      );
    }
    throw error;
  }

  const access =
    typeof data?.access_token === "string" ? data.access_token.trim() : "";
  const refresh =
    typeof data?.refresh_token === "string" && data.refresh_token.trim()
      ? data.refresh_token.trim()
      : token;
  const seconds = Number(data?.expires_in);
  if (!access || !Number.isFinite(seconds) || seconds <= 0) {
    throw new Error("TokenFuture 刷新网页登录返回了无效响应");
  }
  return {
    access,
    refresh,
    expires: Date.now() + Math.ceil(seconds * 1000),
  };
}

function numberOrUndefined(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : undefined;
}

function checkedInStreak(status) {
  const completed = numberOrUndefined(status?.completed_streak_days);
  if (completed !== undefined) return Math.round(completed);
  const day = numberOrUndefined(status?.streak_day);
  return day === undefined ? undefined : Math.round(day);
}

function claimedStreak(status, claim) {
  const fromClaim = numberOrUndefined(
    claim?.record?.streak_day ?? claim?.record?.completed_streak_days,
  );
  if (fromClaim !== undefined) return Math.round(fromClaim);
  const completed = numberOrUndefined(status?.completed_streak_days);
  if (completed !== undefined) return Math.round(completed + 1);
  const day = numberOrUndefined(status?.streak_day);
  return day === undefined ? undefined : Math.round(Math.max(1, day));
}

function nextCheckinUntil(serverDate) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(serverDate ?? ""))) return undefined;
  const start = Date.parse(`${serverDate}T00:00:00+08:00`);
  return Number.isFinite(start)
    ? new Date(start + 86_400_000).toISOString()
    : undefined;
}

function addOptional(result, values) {
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) result[key] = value;
  }
  return result;
}

async function fetchCatalog({ base, key, signal, fetchImpl = fetch }) {
  const response = await fetchImpl(`${base}/models`, {
    method: "GET",
    redirect: "error",
    headers: {
      accept: "application/json",
      authorization: `Bearer ${key}`,
      "user-agent": `magpie-tokenfuture/${VERSION}`,
    },
    signal: signal ?? AbortSignal.timeout(CATALOG_TIMEOUT_MS),
  });
  if (!response.ok) {
    const error = new Error(
      `TokenFuture /models 返回 HTTP ${response.status}`,
    );
    error.status = response.status;
    throw error;
  }
  let body;
  try {
    body = await response.json();
  } catch {
    throw new Error("TokenFuture /models 返回了无效 JSON");
  }
  const ids = Array.isArray(body?.data)
    ? body.data
        .map((item) => (typeof item === "string" ? item : item?.id))
        .filter((id) => typeof id === "string" && id.trim())
        .map((id) => id.trim())
    : [];
  const chatIds = [...new Set(ids)]
    .filter((id) => !NON_CHAT_MODEL.test(id))
    .slice(0, MAX_MODELS);
  if (chatIds.length === 0) {
    throw new Error("TokenFuture /models 没有返回可用对话模型");
  }
  return chatIds;
}

function pause(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function validateApiKey({ base, key, fetchImpl, signal }) {
  try {
    await fetchCatalog({
      base,
      key,
      fetchImpl,
      signal: requestSignal(signal),
    });
  } catch (error) {
    if (error?.status === 401 || error?.status === 403) {
      throw new Error("TokenFuture API Key 无效或没有模型访问权限");
    }
  }
}

async function saveAuthRecord(client, record) {
  if (typeof client?.auth?.set !== "function") {
    throw new Error(
      "当前 Magpie 无法保存刷新后的 TokenFuture 登录状态，请升级 Magpie 后重试",
    );
  }
  for (const wait of [0, 50, 150]) {
    if (wait) await pause(wait);
    try {
      await client.auth.set({ path: { id: PROVIDER }, body: record });
      return;
    } catch {}
  }
  throw Object.assign(
    new Error("TokenFuture 刷新成功后保存登录状态失败，请重新登录 TokenFuture"),
    { signIn: "expired" },
  );
}

async function renewInScope({
  current,
  client,
  fetchImpl,
  signal,
  secrets,
}) {
  const rotate = async (stored) => {
    const base = stored && typeof stored === "object" ? stored : current;
    const currentExpires = Number(base?.expires);
    if (
      base?.access &&
      base.access !== current.access &&
      (!Number.isFinite(currentExpires) ||
        currentExpires > Date.now() + 30_000)
    ) {
      return { record: base };
    }

    if (typeof client?.auth?.set !== "function") {
      throw new Error(
        "当前 Magpie 无法保存刷新后的 TokenFuture 登录状态，请升级 Magpie 后重试",
      );
    }
    const next = await refreshWebSession(
      base?.refresh ?? current.refresh,
      {
        fetchImpl,
        signal,
        secrets: [...secrets, base?.refresh, base?.access],
      },
    );
    const record = { ...base, ...next, type: "oauth" };
    await saveAuthRecord(client, record);
    return { record };
  };

  if (typeof client?.auth?.lock === "function") {
    let ran = false;
    const result = await client.auth.lock(
      { path: { id: PROVIDER } },
      async (stored) => {
        ran = true;
        if (!stored || typeof stored !== "object") {
          throw Object.assign(
            new Error(
              "TokenFuture 登录状态已失效，请在 Magpie 中重新登录 TokenFuture",
            ),
            { signIn: "expired" },
          );
        }
        return rotate(stored);
      },
    );
    if (ran) return result;
  }
  return rotate(current);
}

async function requestWithWebSession({
  path,
  method,
  body,
  current,
  budget,
  client,
  fetchImpl,
  secrets,
  signal,
  operation,
}) {
  if (!current.access && !budget.used) {
    const renewed = await renewInScope({
      current,
      client,
      fetchImpl,
      signal,
      secrets,
    });
    current = renewed.record;
    budget.used = true;
    budget.renewed = true;
  }

  for (;;) {
    if (!current.access) {
      throw Object.assign(
        new Error(
          "TokenFuture 网页登录已失效，请在 Magpie 中重新登录 TokenFuture",
        ),
        { signIn: "expired" },
      );
    }
    try {
      const data = await webRequest({
        path,
        method,
        body,
        access: current.access,
        operation,
        fetchImpl,
        secrets: [...secrets, current.access, current.refresh],
        signal,
      });
      return { data, current };
    } catch (error) {
      if (!isInvalidAccess(error)) throw error;
      if (budget.used) {
        error.message =
          "TokenFuture 网页登录已失效，请在 Magpie 中重新登录 TokenFuture";
        error.signIn = "expired";
        throw error;
      }
      const renewed = await renewInScope({
        current,
        client,
        fetchImpl,
        signal,
        secrets,
      });
      current = renewed.record;
      budget.used = true;
      budget.renewed = true;
    }
  }
}

async function runCheckin({
  auth,
  client,
  magpie,
  fetchImpl,
}) {
  const hasWebSession =
    typeof auth?.refresh === "string" && auth.refresh.trim().length > 0;
  if (!hasWebSession) {
    if (magpie?.checkinActionRequired === true) {
      return {
        outcome: "action_required",
        message:
          "请添加 TokenFuture 网页会话（自动签到）并填写 API Key 与 refresh_token",
      };
    }
    return {
      outcome: "inactive",
      message: "TokenFuture 签到需要网页登录态，请在 TokenFuture 网页完成签到",
    };
  }

  const secrets = [auth?.key, auth?.access, auth?.refresh].filter(Boolean);
  const budget = { used: false, renewed: false };
  const finish = (result) => {
    if (!budget.renewed || result.signIn) return result;
    return { ...result, signIn: "renewed" };
  };

  try {
    const statusResult = await requestWithWebSession({
      path: "/user/checkin",
      method: "GET",
      current: { ...auth },
      budget,
      client,
      fetchImpl,
      secrets,
      operation: "读取签到状态",
    });
    const status = statusResult.data;
    if (!status || typeof status !== "object") {
      throw new Error("TokenFuture 签到状态响应无效");
    }
    if (status.enabled === false) {
      return finish({
        outcome: "inactive",
        message: cleanMessage(
          redact(status.closed_message, ...secrets),
          "TokenFuture 签到暂未开放",
        ),
      });
    }
    if (status.enabled !== true || typeof status.checked_in !== "boolean") {
      throw new Error("TokenFuture 签到状态响应无效");
    }
    const until = nextCheckinUntil(status.server_date);
    if (status.checked_in === true) {
      return finish(
        addOptional(
          { outcome: "done" },
          { streak: checkedInStreak(status), until },
        ),
      );
    }

    const claimResult = await requestWithWebSession({
      path: "/user/checkin",
      method: "POST",
      body: {},
      current: statusResult.current,
      budget,
      client,
      fetchImpl,
      secrets,
      operation: "签到",
    });
    const claim = claimResult.data;
    if (!claim || typeof claim !== "object") {
      throw new Error("TokenFuture 签到响应无效");
    }
    if (claim.already_checked_in === true) {
      return finish(
        addOptional(
          { outcome: "done" },
          { streak: checkedInStreak(status), until },
        ),
      );
    }
    if (
      claim.already_checked_in !== true &&
      (!claim.record ||
        typeof claim.record !== "object" ||
        Array.isArray(claim.record))
    ) {
      throw new Error("TokenFuture 签到响应无效");
    }
    return finish(
      addOptional(
        { outcome: "claimed", message: "TokenFuture 今日签到成功" },
        {
          credit: numberOrUndefined(claim.record?.amount),
          streak: claimedStreak(status, claim),
          until,
        },
      ),
    );
  } catch (error) {
    return finish({
      outcome: "failed",
      message: cleanMessage(
        redact(error?.message || "TokenFuture 签到失败", ...secrets),
        "TokenFuture 签到失败",
      ),
      ...(error?.signIn ? { signIn: error.signIn } : {}),
    });
  }
}

export function createTokenFuturePlugin(options = {}, context = {}) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const env = options.env ?? process.env;
  const client = context.client ?? options.client;
  const magpie = context.magpie ?? options.magpie;

  return {
    config(config) {
      config.provider ??= {};
      const provider = (config.provider[PROVIDER] ??= {});
      provider.name ??= PROVIDER_NAME;
      provider.npm ??= SDK;
      provider.api ??= resolveBase(options, undefined, env);
      provider.website ??= WEBSITE;
      const base = resolveBase(
        { baseUrl: options.baseUrl },
        provider.api,
        env,
      );
      if (!provider.models || Object.keys(provider.models).length === 0) {
        provider.models = fallbackModels(base);
      }
    },

    auth: {
      provider: PROVIDER,
      maxConcurrency: 4,
      rotating: true,
      keepAlive: false,
      methods: [
        {
          type: "api",
          label: "TokenFuture API Key",
          labels: { zh: "TokenFuture API Key" },
          placeholder: "粘贴 TokenFuture API Key（sk-...）",
        },
        {
          type: "api",
          label: "TokenFuture web session (auto check-in)",
          labels: { zh: "TokenFuture 网页会话（自动签到）" },
          prompts: [
            {
              type: "password",
              key: "apiKey",
              message: "TokenFuture API Key (for chat)",
              messages: { zh: "TokenFuture API Key（用于对话）" },
              placeholder: "sk-...",
            },
            {
              type: "password",
              key: "refreshToken",
              message: "TokenFuture web refresh_token (for daily check-in)",
              messages: {
                zh: "TokenFuture 网页 refresh_token（建议来自无痕会话）",
              },
              placeholder: "仅粘贴 refresh_token，不要粘贴到聊天窗口",
            },
          ],
          async authorize(inputs, { signal } = {}) {
            const apiKey = cleanToken(inputs?.apiKey);
            const refreshToken = cleanToken(inputs?.refreshToken);
            if (!apiKey || !refreshToken) {
              return {
                type: "failed",
                error: "请同时填写 TokenFuture API Key 和网页 refresh_token",
              };
            }
            try {
              const base = resolveBase(options, undefined, env);
              await validateApiKey({
                base,
                key: apiKey,
                fetchImpl,
                signal,
              });
              const session = await refreshWebSession(refreshToken, {
                fetchImpl,
                signal,
                secrets: [apiKey, refreshToken],
              });
              return {
                type: "success",
                key: apiKey,
                ...session,
                accountId: `tf-${fingerprint(apiKey)}`,
              };
            } catch (error) {
              return {
                type: "failed",
                error: cleanMessage(
                  redact(
                    error?.message || "TokenFuture 登录验证失败",
                    apiKey,
                    refreshToken,
                  ),
                  "TokenFuture 登录验证失败",
                ),
              };
            }
          },
        },
      ],
      same(a, b) {
        const aKey = typeof a?.key === "string" ? a.key : "";
        const bKey = typeof b?.key === "string" ? b.key : "";
        if (aKey && bKey && aKey === bKey) return true;
        const aRefresh = typeof a?.refresh === "string" ? a.refresh : "";
        const bRefresh = typeof b?.refresh === "string" ? b.refresh : "";
        return Boolean(aRefresh && bRefresh && aRefresh === bRefresh);
      },
      async refresh(auth) {
        return refreshWebSession(auth?.refresh, {
          fetchImpl,
          secrets: [auth?.key, auth?.access, auth?.refresh],
        });
      },
      async loader(getAuth) {
        const auth = await getAuth().catch(() => undefined);
        if (!auth?.key) return {};
        return {
          baseURL: resolveBase(options, undefined, env),
          apiKey: auth.key,
          headers: { "user-agent": `magpie-tokenfuture/${VERSION}` },
        };
      },
      async checkin(getAuth) {
        const auth = await getAuth().catch(() => undefined);
        return runCheckin({
          auth,
          client,
          magpie,
          fetchImpl,
        });
      },
    },

    provider: {
      id: PROVIDER,
      async models(provider, { auth, signal } = {}) {
        const base = resolveBase(options, provider?.api, env);
        const key = auth?.key;
        if (!key) return fallbackModels(base);
        try {
          const ids = await fetchCatalog({
            base,
            key,
            signal,
            fetchImpl,
          });
          return Object.fromEntries(ids.map((id) => [id, modelEntry(id, base)]));
        } catch (error) {
          if (error?.status === 401 || error?.status === 403) throw error;
          return fallbackModels(
            base,
            redact(error?.message ?? "TokenFuture /models 请求失败", key),
          );
        }
      },
    },
  };
}

export const TokenFutureAuthPlugin = async (_ctx = {}, options = {}) =>
  createTokenFuturePlugin(options, _ctx);

export default async function TokenFuturePlugin(ctx = {}, options = {}) {
  return createTokenFuturePlugin(options, ctx);
}

export const _test = {
  DEFAULT_BASE,
  WEB_API,
  FELL_BACK,
  FELL_BACK_WHY,
  FALLBACK_IDS,
  NON_CHAT_MODEL,
  nameFromId,
  modelTraits,
  modelEntry,
  normalizeBase,
  resolveBase,
  fetchCatalog,
  fallbackModels,
  cleanToken,
  redact,
  refreshWebSession,
  runCheckin,
};
