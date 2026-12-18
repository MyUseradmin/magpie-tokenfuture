const PROVIDER = "tokenfuture";
const PROVIDER_NAME = "TokenFuture";
const DEFAULT_BASE = "https://tokenfuture.si/v1";
const WEBSITE = "https://tokenfuture.si";
const SDK = "@ai-sdk/openai-compatible";
const VERSION = "0.1.0";
const FELL_BACK = Symbol.for("magpie.fellBack");
const FELL_BACK_WHY = Symbol.for("magpie.fellBackWhy");
const CATALOG_TIMEOUT_MS = 15_000;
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

function redact(text, key) {
  const value = String(text ?? "");
  return key ? value.split(key).join("[redacted]") : value;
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

export function createTokenFuturePlugin(options = {}) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const env = options.env ?? process.env;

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
      methods: [
        {
          type: "api",
          label: "TokenFuture API Key",
          labels: { zh: "TokenFuture API Key" },
          placeholder: "粘贴 TokenFuture API Key（sk-...）",
        },
      ],
      async loader(getAuth) {
        const auth = await getAuth().catch(() => undefined);
        if (!auth?.key) return {};
        return {
          baseURL: resolveBase(options, undefined, env),
          apiKey: auth.key,
          headers: { "user-agent": `magpie-tokenfuture/${VERSION}` },
        };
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
  createTokenFuturePlugin(options);

export default async function TokenFuturePlugin(ctx = {}, options = {}) {
  return createTokenFuturePlugin(options);
}

export const _test = {
  DEFAULT_BASE,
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
};
