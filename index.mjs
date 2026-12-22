import { createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";

import {
  createXPromoTool,
  resolveXPromoPaths,
  startXPromoAutomation,
  stopXPromoAutomation,
  xPromoSelectedAccountId,
} from "./src/x-promo.mjs";
import { startXPromoPanelServer } from "./src/x-promo-panel-server.mjs";

const PROVIDER = "tokenfuture";
const PROVIDER_NAME = "TokenFuture";
const DEFAULT_BASE = "https://tokenfuture.si/v1";
const WEBSITE = "https://tokenfuture.si";
const WEB_API = "https://tokenfuture.si/api/v1";
const LOGIN_URL = `${WEBSITE}/login`;
const SDK = "@ai-sdk/openai-compatible";
const VERSION = "0.7.5";
const ICON =
  "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA1MTIgNTEyIiByb2xlPSJpbWciIGFyaWEtbGFiZWxsZWRieT0idGl0bGUgZGVzYyI+CiAgPHRpdGxlIGlkPSJ0aXRsZSI+U3ViMkFQSTwvdGl0bGU+CiAgPGRlc2MgaWQ9ImRlc2MiPkFuIGludGVybG9ja2luZyBTIHN5bWJvbCByZXByZXNlbnRpbmcgc3Vic2NyaXB0aW9uIHJvdXRpbmcgaW50byBBUElzLjwvZGVzYz4KICA8ZGVmcz4KICAgIDxsaW5lYXJHcmFkaWVudCBpZD0iczJhLWJnIiB4MT0iNzIiIHkxPSI0NCIgeDI9IjQ0MiIgeTI9IjQ3OCIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiPgogICAgICA8c3RvcCBzdG9wLWNvbG9yPSIjMTQyQjU2Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iLjUyIiBzdG9wLWNvbG9yPSIjMEExQTM5Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iMSIgc3RvcC1jb2xvcj0iIzA2MTEyNyIvPgogICAgPC9saW5lYXJHcmFkaWVudD4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0iczJhLWFtYmllbnQiIGN4PSIwIiBjeT0iMCIgcj0iMSIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiIGdyYWRpZW50VHJhbnNmb3JtPSJ0cmFuc2xhdGUoMTY4IDkyKSByb3RhdGUoNTEpIHNjYWxlKDM0MiAzODIpIj4KICAgICAgPHN0b3Agc3RvcC1jb2xvcj0iIzNFNjhCMCIgc3RvcC1vcGFjaXR5PSIuMjgiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxIiBzdG9wLWNvbG9yPSIjM0U2OEIwIiBzdG9wLW9wYWNpdHk9IjAiLz4KICAgIDwvcmFkaWFsR3JhZGllbnQ+CiAgICA8bGluZWFyR3JhZGllbnQgaWQ9InMyYS1icmFuZCIgeDE9IjQiIHkxPSI0IiB4Mj0iMjAiIHkyPSIyMCIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiPgogICAgICA8c3RvcCBzdG9wLWNvbG9yPSIjNzlGNEJEIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iLjQ4IiBzdG9wLWNvbG9yPSIjMzlEOUU3Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iMSIgc3RvcC1jb2xvcj0iIzM4NzVGNiIvPgogICAgPC9saW5lYXJHcmFkaWVudD4KICAgIDxmaWx0ZXIgaWQ9InMyYS1zaGFkb3ciIHg9Ii0yNSUiIHk9Ii0yNSUiIHdpZHRoPSIxNTAlIiBoZWlnaHQ9IjE2NSUiIGNvbG9yLWludGVycG9sYXRpb24tZmlsdGVycz0ic1JHQiI+CiAgICAgIDxmZURyb3BTaGFkb3cgZHg9IjAiIGR5PSIuNTUiIHN0ZERldmlhdGlvbj0iLjY1IiBmbG9vZC1jb2xvcj0iIzAyMDgxNyIgZmxvb2Qtb3BhY2l0eT0iLjM0Ii8+CiAgICA8L2ZpbHRlcj4KICA8L2RlZnM+CgogIDxyZWN0IHg9IjE2IiB5PSIxNiIgd2lkdGg9IjQ4MCIgaGVpZ2h0PSI0ODAiIHJ4PSIxMjAiIGZpbGw9InVybCgjczJhLWJnKSIvPgogIDxyZWN0IHg9IjE2IiB5PSIxNiIgd2lkdGg9IjQ4MCIgaGVpZ2h0PSI0ODAiIHJ4PSIxMjAiIGZpbGw9InVybCgjczJhLWFtYmllbnQpIi8+CiAgPHJlY3QgeD0iMTYuNzUiIHk9IjE2Ljc1IiB3aWR0aD0iNDc4LjUiIGhlaWdodD0iNDc4LjUiIHJ4PSIxMTkuMjUiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI0E1QkZGRiIgc3Ryb2tlLW9wYWNpdHk9Ii4xNiIgc3Ryb2tlLXdpZHRoPSIxLjUiLz4KCiAgPGcgdHJhbnNmb3JtPSJ0cmFuc2xhdGUoNTIgNTIpIHNjYWxlKDE3KSIgZmlsbD0ibm9uZSIgc3Ryb2tlPSJ1cmwoI3MyYS1icmFuZCkiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIgc3Ryb2tlLXdpZHRoPSIyLjciIGZpbHRlcj0idXJsKCNzMmEtc2hhZG93KSI+CiAgICA8cGF0aCBkPSJtMTkuMjUgNy42NS0yLjU1LTMuMmExLjMzIDEuMzMgMCAwIDAtMS4wMy0uNUg4LjU4Yy0uMzQgMC0uNjcuMTMtLjkxLjM3TDQuMTUgNy42NWMtLjkzLjg4LS42IDEuNTIuNjUgMi4zbDkuNTUgNS45NyIvPgogICAgPHBhdGggZD0ibTQuNzUgMTYuMzUgMi41NSAzLjJjLjI1LjMxLjYzLjUgMS4wMy41aDcuMDljLjM0IDAgLjY3LS4xMy45MS0uMzdsMy41Mi0zLjMzYy45My0uODguNi0xLjUyLS42NS0yLjNMOS42NSA4LjA4Ii8+CiAgPC9nPgo8L3N2Zz4K";
const FELL_BACK = Symbol.for("magpie.fellBack");
const FELL_BACK_WHY = Symbol.for("magpie.fellBackWhy");
const CATALOG_TIMEOUT_MS = 15_000;
const WEB_TIMEOUT_MS = 15_000;
const MAX_MODELS = 500;
const LOGIN_WAIT_MS = 300_000;
const LOGIN_POLL_MS = 500;

const WINDOWS_BROWSER_PATHS = Object.freeze([
  ["Google", "Chrome", "Application", "chrome.exe"],
  ["Google", "Chrome SxS", "Application", "chrome.exe"],
  ["Microsoft", "Edge", "Application", "msedge.exe"],
  ["Chromium", "Application", "chrome.exe"],
  ["BraveSoftware", "Brave-Browser", "Application", "brave.exe"],
]);

const MAC_BROWSERS = Object.freeze([
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
]);

const LINUX_BROWSERS = Object.freeze([
  "google-chrome",
  "google-chrome-stable",
  "chromium",
  "chromium-browser",
  "microsoft-edge",
  "microsoft-edge-stable",
  "brave-browser",
]);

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

function failureDetail(payload) {
  const tag = safeTag(payload);
  const raw =
    typeof payload?.message === "string"
      ? payload.message
      : typeof payload?.error?.message === "string"
        ? payload.error.message
        : "";
  const why = cleanMessage(raw, "");
  const parts = [];
  if (tag) parts.push(tag);
  if (why && why.toLowerCase() !== tag.toLowerCase()) parts.push(why);
  return parts.join("，");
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
  } catch (error) {
    if (signal?.aborted) {
      throw Object.assign(new Error("登录已取消"), { name: "AbortError" });
    }
    throw new Error(redact(`无法连接 TokenFuture ${operation}服务`, secrets));
  }

  const payload = await readJson(response);
  if (!response.ok) {
    const detail = failureDetail(payload);
    const error = new Error(
      redact(
        `TokenFuture ${operation}失败（HTTP ${response.status}${detail ? `，${detail}` : ""}）`,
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
    const detail = failureDetail(payload);
    const error = new Error(
      redact(
        `TokenFuture ${operation}失败${detail ? `（${detail}）` : ""}`,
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

function findLoginBrowser({
  env = process.env,
  platform = process.platform,
  homeDirectory = homedir(),
  fileExists = existsSync,
} = {}) {
  const override = String(env.TOKENFUTURE_BROWSER || env.MAGPIE_BROWSER || "").trim();
  if (override) return fileExists(override) ? override : "";
  if (platform === "win32") {
    const roots = [
      env.ProgramFiles,
      env["ProgramFiles(x86)"],
      env.LOCALAPPDATA,
      join(homeDirectory, "AppData", "Local"),
    ].filter(Boolean);
    for (const root of roots) {
      for (const parts of WINDOWS_BROWSER_PATHS) {
        const file = join(String(root), ...parts);
        if (fileExists(file)) return file;
      }
    }
    return "";
  }
  if (platform === "darwin") {
    for (const file of MAC_BROWSERS) if (fileExists(file)) return file;
    return "";
  }
  for (const name of LINUX_BROWSERS) {
    try {
      const found = execFileSync("which", [name], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
      if (found) return found;
    } catch {}
  }
  for (const file of [
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/microsoft-edge",
    "/usr/bin/brave-browser",
  ]) {
    if (fileExists(file)) return file;
  }
  return "";
}

function loginProfileRoot(
  env = process.env,
  platform = process.platform,
  dirExists = existsSync,
) {
  const configured = String(env.TOKENFUTURE_LOGIN_PROFILE_DIR || "").trim();
  if (configured) return configured;
  if (platform === "win32" && dirExists("D:\\Codex\\.tmp")) {
    return "D:\\Codex\\.tmp";
  }
  return tmpdir();
}

function parseLoginUser(raw) {
  try {
    const user = JSON.parse(String(raw ?? ""));
    const id = user?.id ?? user?.user_id;
    return id === undefined || id === null || String(id).trim() === ""
      ? ""
      : String(id).trim();
  } catch {
    return "";
  }
}

async function openLoginCdp(
  webSocketUrl,
  { timeoutMs = 5_000, WebSocketImpl = globalThis.WebSocket, onEvent } = {},
) {
  if (typeof WebSocketImpl !== "function") {
    throw new Error("当前运行时缺少 WebSocket，无法连接登录窗口");
  }
  const socket = new WebSocketImpl(webSocketUrl);
  await new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const timer = setTimeout(
      () => finish(reject, new Error("登录窗口连接超时")),
      timeoutMs,
    );
    socket.addEventListener("open", () => finish(resolve), { once: true });
    socket.addEventListener(
      "error",
      () => finish(reject, new Error("登录窗口连接失败")),
      { once: true },
    );
  });
  let nextId = 0;
  const pending = new Map();
  socket.addEventListener("message", (event) => {
    let message = null;
    try {
      message = JSON.parse(String(event.data));
    } catch {
      return;
    }
    if (message?.method) {
      try {
        onEvent?.(message.method, message.params ?? {});
      } catch {}
      return;
    }
    const entry = message?.id ? pending.get(message.id) : null;
    if (!entry) return;
    pending.delete(message.id);
    if (message.error) {
      entry.reject(new Error(String(message.error.message || "登录窗口调试接口错误")));
    } else {
      entry.resolve(message.result);
    }
  });
  socket.addEventListener("close", () => {
    for (const entry of pending.values()) {
      entry.reject(new Error("登录窗口已关闭"));
    }
    pending.clear();
  });
  return {
    send(method, params = {}, { callTimeoutMs = 5_000 } = {}) {
      return new Promise((resolve, reject) => {
        const id = ++nextId;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error("登录窗口响应超时"));
        }, callTimeoutMs);
        pending.set(id, {
          resolve: (value) => {
            clearTimeout(timer);
            resolve(value);
          },
          reject: (error) => {
            clearTimeout(timer);
            reject(error);
          },
        });
        try {
          socket.send(JSON.stringify({ id, method, params }));
        } catch (error) {
          clearTimeout(timer);
          pending.delete(id);
          reject(error);
        }
      });
    },
    close() {
      try {
        socket.close();
      } catch {}
    },
  };
}

async function cdpPageTarget(port) {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
    signal: AbortSignal.timeout(3_000),
  });
  if (!response.ok) throw new Error(`浏览器调试端口返回 HTTP ${response.status}`);
  const pages = await response.json();
  const targets = Array.isArray(pages)
    ? pages.filter((page) => page?.type === "page" && page?.webSocketDebuggerUrl)
    : [];
  return (
    targets.find(
      (page) => !String(page.url ?? "").startsWith("devtools://"),
    ) ??
    targets[0] ??
    null
  );
}

const LOGIN_READER_HTML = Buffer.from(
  '<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>',
).toString("base64");

async function readProfileLoginTokens(webSocketUrl) {
  let cdp = null;
  cdp = await openLoginCdp(webSocketUrl, {
    onEvent: (method, params) => {
      if (method !== "Fetch.requestPaused" || !params?.requestId) return;
      void cdp
        ?.send(
          "Fetch.fulfillRequest",
          {
            requestId: params.requestId,
            responseCode: 200,
            responseHeaders: [
              { name: "Content-Type", value: "text/html; charset=utf-8" },
              { name: "Cache-Control", value: "no-store" },
            ],
            body: LOGIN_READER_HTML,
          },
          { callTimeoutMs: 3_000 },
        )
        .catch(() => {});
    },
  });
  try {
    // 直接在本地返回一个同源空白页：不依赖网络、也不会执行站点脚本
    // 去刷新令牌，只用来读取 localStorage 里已保存的登录态。
    let intercepted = false;
    try {
      await cdp.send("Fetch.enable", {
        patterns: [{ urlPattern: "*", requestStage: "Request" }],
      });
      intercepted = true;
    } catch {}
    if (!intercepted) {
      await cdp.send("Network.enable", {}, { callTimeoutMs: 3_000 }).catch(() => {});
      await cdp
        .send(
          "Network.setBlockedURLs",
          { urls: ["*/assets/*"] },
          { callTimeoutMs: 3_000 },
        )
        .catch(() => {});
    }
    await cdp.send("Page.enable", {}, { callTimeoutMs: 3_000 }).catch(() => {});
    await cdp
      .send("Page.navigate", { url: LOGIN_URL }, { callTimeoutMs: 6_000 })
      .catch(() => {});
    const deadline = Date.now() + 8_000;
    while (Date.now() < deadline) {
      try {
        const result = await cdp.send(
          "Runtime.evaluate",
          {
            expression:
              '(() => { try { return JSON.stringify({ refresh: localStorage.getItem("refresh_token") || "", user: localStorage.getItem("auth_user") || "" }); } catch { return ""; } })()',
            returnByValue: true,
          },
          { callTimeoutMs: 3_000 },
        );
        const raw = result?.result?.value;
        if (typeof raw === "string" && raw) {
          let parsed;
          try {
            parsed = JSON.parse(raw);
          } catch {
            parsed = null;
          }
          const refresh = cleanToken(parsed?.refresh);
          if (refresh) {
            return { refresh, userId: parseLoginUser(parsed?.user) };
          }
        }
      } catch {}
      await pause(300);
    }
    return null;
  } finally {
    cdp.close();
  }
}

function profileHasLogin(profile) {
  const dir = join(profile, "Default", "Local Storage", "leveldb");
  let names = [];
  try {
    names = readdirSync(dir);
  } catch {
    return false;
  }
  const utf16Key = Buffer.from("refresh_token", "utf16le");
  for (const name of names) {
    if (!/\.(?:log|ldb)$/i.test(name)) continue;
    try {
      const data = readFileSync(join(dir, name));
      if (data.includes("refresh_token") || data.includes(utf16Key)) {
        return true;
      }
    } catch {}
  }
  return false;
}

function closeBrowserGracefully(child, platform) {
  if (!child || (child.exitCode !== null && child.exitCode !== undefined)) return;
  if (platform === "win32" && child.pid) {
    try {
      execFileSync("taskkill", ["/PID", String(child.pid)], { stdio: "ignore" });
      return;
    } catch {}
  }
  try {
    child.kill("SIGTERM");
  } catch {}
}

async function stopDebugBrowser(port, child, platform) {
  if (port) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`, {
        signal: AbortSignal.timeout(1_500),
      });
      if (response.ok) {
        const payload = await response.json();
        if (payload?.webSocketDebuggerUrl) {
          const cdp = await openLoginCdp(payload.webSocketDebuggerUrl, {
            timeoutMs: 2_000,
          });
          try {
            await cdp.send("Browser.close", {}, { callTimeoutMs: 1_500 });
          } catch {} finally {
            cdp.close();
          }
        }
      }
    } catch {}
  }
  await pause(200);
  if (child && (child.exitCode === null || child.exitCode === undefined)) {
    killBrowserTree(child, platform);
    await pause(200);
  }
}

async function readStoredLoginTokens({
  executable,
  profile,
  platform = process.platform,
  spawnProcess = spawn,
  signal,
}) {
  try {
    rmSync(join(profile, "DevToolsActivePort"), { force: true });
  } catch {}
  const args = [
    "--headless=new",
    "--disable-gpu",
    "--remote-debugging-port=0",
    "--remote-allow-origins=*",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-sync",
    "--disable-extensions",
    "--disable-background-networking",
    "about:blank",
  ];
  const child = spawnProcess(executable, args, {
    stdio: "ignore",
    windowsHide: true,
  });
  let spawnError = null;
  child?.on?.("error", (error) => {
    spawnError = error;
  });
  const controller = new AbortController();
  const forwardAbort = () => controller.abort(signal?.reason);
  if (signal?.aborted) controller.abort(signal.reason);
  else signal?.addEventListener?.("abort", forwardAbort, { once: true });
  let port = 0;
  try {
    port = await waitForDebugPort(profile, {
      signal: controller.signal,
      child,
      getSpawnError: () => spawnError,
    });
    const target = await cdpPageTarget(port);
    if (!target?.webSocketDebuggerUrl) return null;
    return await readProfileLoginTokens(target.webSocketDebuggerUrl);
  } finally {
    signal?.removeEventListener?.("abort", forwardAbort);
    await stopDebugBrowser(port, child, platform);
  }
}

function killBrowserTree(child, platform) {
  try {
    if (platform === "win32" && child?.pid) {
      execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
      });
      return;
    }
    child?.kill?.("SIGKILL");
  } catch {
    try {
      child?.kill?.();
    } catch {}
  }
}

async function removeLoginProfile(profile) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      rmSync(profile, { recursive: true, force: true });
      return;
    } catch {
      await pause(250);
    }
  }
}

async function waitForDebugPort(profile, { signal, child, getSpawnError }) {
  const portFile = join(profile, "DevToolsActivePort");
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new Error("登录已取消");
    const spawnError = getSpawnError();
    if (spawnError) {
      throw new Error(
        `登录窗口启动失败：${cleanMessage(spawnError?.message || spawnError, "未知错误")}`,
      );
    }
    if (child && child.exitCode !== undefined && child.exitCode !== null) {
      throw new Error("登录窗口提前关闭，未完成登录");
    }
    if (existsSync(portFile)) {
      try {
        const [portLine = ""] = readFileSync(portFile, "utf8").split(/\r?\n/);
        const port = Number(portLine);
        if (Number.isInteger(port) && port > 0) return port;
      } catch {}
    }
    await pause(120);
  }
  throw new Error("登录窗口没有正常启动");
}

async function launchLoginBrowser({
  url = LOGIN_URL,
  signal,
  platform = process.platform,
  env = process.env,
  homeDirectory = homedir(),
  spawnProcess = spawn,
} = {}) {
  const executable = findLoginBrowser({ env, platform, homeDirectory });
  if (!executable) {
    throw new Error(
      "未找到 Chrome / Edge / Chromium，请改用「TokenFuture 网页会话（手动粘贴 refresh_token）」方式",
    );
  }
  const root = loginProfileRoot(env, platform);
  mkdirSync(root, { recursive: true });
  const profile = mkdtempSync(join(root, "magpie-tokenfuture-login-"));
  // 登录窗口按普通浏览器启动：不带远程调试端口，避免触发人机验证自动失败。
  const args = [
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-sync",
    "--disable-extensions",
    "--disable-background-mode",
    "--new-window",
    url,
  ];
  const child = spawnProcess(executable, args, {
    stdio: "ignore",
    windowsHide: false,
  });
  let spawnError = null;
  child?.on?.("error", (error) => {
    spawnError = error;
  });

  let stopped = false;
  let loginSeen = false;
  let closing = false;
  let forced = false;
  let closeAt = 0;
  let phase = "login";
  const exited = () =>
    !child || (child.exitCode !== null && child.exitCode !== undefined);
  const onAbort = () => {
    void stop();
  };

  async function stop() {
    if (stopped) return;
    stopped = true;
    signal?.removeEventListener?.("abort", onAbort);
    if (!exited()) {
      killBrowserTree(child, platform);
      await pause(250);
    }
    if (phase !== "reading") await removeLoginProfile(profile);
  }

  if (signal?.aborted) void stop();
  else signal?.addEventListener?.("abort", onAbort, { once: true });

  async function waitForTokens({
    signal: waitSignal = signal,
    timeoutMs = LOGIN_WAIT_MS,
    intervalMs = LOGIN_POLL_MS,
  } = {}) {
    const deadline = Date.now() + timeoutMs;
    try {
      while (Date.now() < deadline) {
        if (spawnError) {
          throw new Error(
            `登录窗口启动失败：${cleanMessage(spawnError?.message || spawnError, "未知错误")}`,
          );
        }
        if (stopped || waitSignal?.aborted) throw new Error("登录已取消");
        if (!loginSeen && profileHasLogin(profile)) {
          loginSeen = true;
          closing = true;
          closeAt = Date.now();
          closeBrowserGracefully(child, platform);
        }
        if (exited()) break;
        if (closing && !forced && Date.now() - closeAt > 4_000) {
          forced = true;
          killBrowserTree(child, platform);
        }
        await pause(intervalMs);
      }
      if (!exited()) throw new Error("等待 TokenFuture 登录超时，请重试");
      if (stopped || waitSignal?.aborted) throw new Error("登录已取消");
      await pause(500);
      phase = "reading";
      let tokens = null;
      let lastError = null;
      for (let attempt = 0; attempt < 2 && !tokens; attempt += 1) {
        if (attempt) await pause(800);
        try {
          tokens = await readStoredLoginTokens({
            executable,
            profile,
            platform,
            spawnProcess,
            signal: waitSignal,
          });
        } catch (error) {
          if (waitSignal?.aborted) throw error;
          lastError = error;
        }
      }
      if (!tokens) {
        if (lastError) throw lastError;
        throw new Error(
          "登录窗口已关闭，但没有检测到 TokenFuture 登录状态；请重新打开并完成登录",
        );
      }
      return tokens;
    } finally {
      stopped = true;
      phase = "done";
      signal?.removeEventListener?.("abort", onAbort);
      if (!exited()) {
        killBrowserTree(child, platform);
        await pause(200);
      }
      await removeLoginProfile(profile);
    }
  }

  return { url, profile, stop, waitForTokens };
}

function keyItems(items) {
  return (Array.isArray(items) ? items : [])
    .filter((item) => item && typeof item === "object")
    .map((item) => ({
      ...item,
      key: cleanToken(
        typeof item.key === "string"
          ? item.key
          : typeof item.api_key === "string"
            ? item.api_key
            : "",
      ),
    }))
    .filter(
      (item) =>
        item.key.length >= 8 &&
        !/[*…]/.test(item.key) &&
        (!item.status || String(item.status).toLowerCase() === "active"),
    );
}

function hasAssignedGroup(item) {
  if (item.group_id !== undefined) {
    const id = Number(item.group_id);
    return Number.isFinite(id) && id > 0;
  }
  if (item.group !== undefined) return Boolean(item.group);
  return true;
}

function isUngroupedKey(item) {
  if (item.group_id !== undefined) {
    const id = Number(item.group_id);
    return !(Number.isFinite(id) && id > 0);
  }
  if (item.group !== undefined) return !item.group;
  return false;
}

function newestFirst(a, b) {
  const used =
    (Date.parse(b.last_used_at ?? "") || 0) -
    (Date.parse(a.last_used_at ?? "") || 0);
  if (used !== 0) return used;
  return (
    (Date.parse(b.created_at ?? "") || 0) -
    (Date.parse(a.created_at ?? "") || 0)
  );
}

function rankApiKeys(items) {
  return keyItems(items)
    .filter(hasAssignedGroup)
    .sort(newestFirst)
    .map((item) => item.key);
}

function pickUngroupedKey(items) {
  return (
    keyItems(items)
      .filter(
        (item) =>
          isUngroupedKey(item) &&
          item.id !== undefined &&
          item.id !== null &&
          String(item.id).trim() !== "",
      )
      .sort(newestFirst)[0] ?? null
  );
}

function extractList(value) {
  if (Array.isArray(value)) return value;
  for (const field of ["items", "list", "keys", "data"]) {
    if (Array.isArray(value?.[field])) return value[field];
  }
  return [];
}

function pickAvailableGroup(groups) {
  const ranked = extractList(groups)
    .filter(
      (group) =>
        group &&
        group.id !== undefined &&
        group.id !== null &&
        String(group.id).trim() !== "",
    )
    .map((group, index) => ({ group, index }))
    .sort((a, b) => {
      const aGift =
        String(a.group.billing_wallet ?? "").toLowerCase() === "gifted" ? 0 : 1;
      const bGift =
        String(b.group.billing_wallet ?? "").toLowerCase() === "gifted" ? 0 : 1;
      if (aGift !== bGift) return aGift - bGift;
      const aRate = Number(a.group.rate_multiplier);
      const bRate = Number(b.group.rate_multiplier);
      const av =
        Number.isFinite(aRate) && aRate >= 0 ? aRate : Number.POSITIVE_INFINITY;
      const bv =
        Number.isFinite(bRate) && bRate >= 0 ? bRate : Number.POSITIVE_INFINITY;
      if (av !== bv) return av - bv;
      return a.index - b.index;
    });
  return ranked[0]?.group ?? null;
}

async function callWithWebSession(session, call, { fetchImpl, signal }) {
  try {
    return { value: await call(session), session };
  } catch (error) {
    if (!isInvalidAccess(error)) throw error;
    const next = await refreshWebSession(session.refresh, {
      fetchImpl,
      signal,
    });
    return { value: await call(next), session: next };
  }
}

async function callUserKeys(call, paths, method, body) {
  let lastError = null;
  for (const path of paths) {
    try {
      return { value: await call(path, method, body), path };
    } catch (error) {
      lastError = error;
      if (error?.status !== 404) throw error;
    }
  }
  throw lastError ?? new Error("TokenFuture 没有可用的 API Key 接口");
}

async function acquireApiKey({ session, fetchImpl, signal }) {
  let current = session;
  const call = (path, method, body) =>
    callWithWebSession(
      current,
      (active) =>
        webRequest({
          path,
          method,
          ...(body !== undefined ? { body } : {}),
          access: active.access,
          operation:
            method === "POST"
              ? "创建 API Key"
              : method === "PUT"
                ? "分配 API Key 分组"
                : "读取 API Key",
          fetchImpl,
          secrets: [current.refresh, active.access, active.refresh].filter(
            Boolean,
          ),
          signal,
        }),
      { fetchImpl, signal },
    ).then((result) => {
      current = result.session;
      return result.value;
    });

  const listed = await callUserKeys(
    call,
    ["/keys?page=1&page_size=100", "/api-keys?page=1&page_size=100"],
    "GET",
  );
  const [primary, fallback] = listed.path.startsWith("/api-keys")
    ? ["/api-keys", "/keys"]
    : ["/keys", "/api-keys"];

  let items = extractList(listed.value);
  try {
    const gifted = await call(
      `${primary}?page=1&page_size=100&management_channel=gifted`,
      "GET",
    );
    items = [...items, ...extractList(gifted)];
  } catch {}

  const seen = new Set();
  items = items.filter((item) => {
    const id = item?.id ?? item?.key ?? item?.api_key;
    if (id === undefined || id === null) return true;
    const tag = String(id);
    if (seen.has(tag)) return false;
    seen.add(tag);
    return true;
  });

  const existing = rankApiKeys(items)[0];
  if (existing) return { key: existing, session: current };

  const groupsResult = await callUserKeys(
    call,
    ["/groups/available", "/groups"],
    "GET",
  );
  const group = pickAvailableGroup(groupsResult.value);
  if (!group) {
    throw new Error(
      "登录成功，但 TokenFuture 账户没有可用的 API 分组，无法创建可用于模型的 API Key；请先在 TokenFuture 网站配置分组后再试",
    );
  }

  const ungrouped = pickUngroupedKey(items);
  if (ungrouped) {
    for (const base of [primary, fallback]) {
      try {
        const updated = await call(`${base}/${ungrouped.id}`, "PUT", {
          group_id: group.id,
        });
        const key = keyItems([updated])[0]?.key ?? ungrouped.key;
        return { key, session: current };
      } catch (error) {
        if (error?.status !== 404) break;
      }
    }
  }

  const created = await callUserKeys(
    call,
    [primary, fallback],
    "POST",
    { name: "Magpie", group_id: group.id },
  );
  const createdKey = keyItems([created.value])[0]?.key ?? "";
  if (!createdKey) {
    throw new Error(
      "登录成功，但自动创建 API Key 没有返回可用的 Key；请在 TokenFuture 网站创建一个带分组的 API Key 后再添加",
    );
  }
  return { key: createdKey, session: current };
}

const USD_FORMAT = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function formatUsd(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) return "";
  return `$${USD_FORMAT.format(amount)}`;
}

function usageSnapshot(balance, extra = {}) {
  const amount = Number(balance);
  if (!Number.isFinite(amount) || amount < 0) return null;
  const text = formatUsd(amount);
  return {
    balance: text,
    windows: [
      {
        name: "账户余额",
        unit: "USD",
        balance: amount,
        balanceText: text,
      },
    ],
    ...extra,
  };
}

async function fetchApiKeyUsage({ base, key, fetchImpl, signal }) {
  let response;
  try {
    response = await fetchImpl(`${base}/usage`, {
      method: "GET",
      redirect: "error",
      headers: {
        accept: "application/json",
        authorization: `Bearer ${key}`,
        "user-agent": `magpie-tokenfuture/${VERSION}`,
      },
      signal: requestSignal(signal),
    });
  } catch {
    if (signal?.aborted) {
      throw Object.assign(new Error("已取消"), { name: "AbortError" });
    }
    throw new Error(redact("无法连接 TokenFuture 额度服务", key));
  }
  const payload = await readJson(response);
  if (!response.ok) {
    const detail = failureDetail(payload);
    const error = new Error(
      redact(
        `TokenFuture /usage 返回 HTTP ${response.status}${detail ? `，${detail}` : ""}`,
        key,
      ),
    );
    error.status = response.status;
    throw attachFailure(error, payload);
  }
  if (payload && typeof payload === "object" && payload.isValid === false) {
    throw Object.assign(new Error("TokenFuture API Key 无效"), { status: 401 });
  }
  const snapshot =
    usageSnapshot(payload?.balance) ?? usageSnapshot(payload?.data?.balance);
  if (!snapshot) throw new Error("TokenFuture /usage 没有返回有效余额");
  return snapshot;
}

async function fetchWebUsage({ auth, client, fetchImpl, signal, secrets }) {
  const budget = { used: false, renewed: false };
  const result = await requestWithWebSession({
    path: "/auth/me",
    method: "GET",
    current: { ...auth },
    budget,
    client,
    fetchImpl,
    secrets,
    signal,
    operation: "读取额度",
  });
  const snapshot = usageSnapshot(result.data?.balance);
  if (!snapshot) throw new Error("TokenFuture /auth/me 没有返回有效余额");
  return { snapshot, renewed: budget.renewed };
}

async function readUsage({ auth, client, fetchImpl, options, env, signal }) {
  const hasWeb =
    (typeof auth?.refresh === "string" && auth.refresh.trim().length > 0) ||
    (typeof auth?.access === "string" && auth.access.trim().length > 0);
  const secrets = [auth?.key, auth?.access, auth?.refresh].filter(Boolean);
  let lastError = null;

  if (typeof auth?.key === "string" && auth.key.trim()) {
    try {
      const base = resolveBase(options, undefined, env);
      return await fetchApiKeyUsage({
        base,
        key: auth.key,
        fetchImpl,
        signal,
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      lastError = error;
      if (!hasWeb) throw error;
    }
  }

  if (hasWeb) {
    try {
      const web = await fetchWebUsage({
        auth,
        client,
        fetchImpl,
        signal,
        secrets,
      });
      return web.renewed
        ? { ...web.snapshot, signIn: "renewed" }
        : web.snapshot;
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError ?? new Error("TokenFuture 账号没有可用的额度凭据");
}

async function runUsage({
  auth,
  client,
  fetchImpl,
  options,
  env,
  signal,
}) {
  if (!auth) {
    return { error: "请先登录 TokenFuture", windows: [], signIn: "expired" };
  }
  const secrets = [auth.key, auth.access, auth.refresh].filter(Boolean);
  try {
    const snapshot = await readUsage({
      auth,
      client,
      fetchImpl,
      options,
      env,
      signal,
    });
    return snapshot;
  } catch (error) {
    if (signal?.aborted) throw error;
    const expired =
      error?.signIn === "expired" ||
      error?.status === 401 ||
      isInvalidAccess(error);
    const message = cleanMessage(
      redact(
        error?.message ||
          (expired
            ? "TokenFuture 登录已失效，请在 Magpie 中重新登录 TokenFuture"
            : "TokenFuture 额度读取失败"),
        ...secrets,
      ),
      expired
        ? "TokenFuture 登录已失效，请在 Magpie 中重新登录 TokenFuture"
        : "TokenFuture 额度读取失败",
    );
    return {
      error: message,
      windows: [],
      ...(expired ? { signIn: "expired" } : {}),
    };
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
  const launchBrowser = options.launchBrowser ?? launchLoginBrowser;
  const contextDirectory =
    typeof context.directory === "string" && isAbsolute(context.directory)
      ? context.directory
      : "";
  const magpieDirectory =
    options.magpieConfigDir ||
    contextDirectory ||
    env.MAGPIE_CONFIG_DIR ||
    join(homedir(), ".config", "magpie");
  const xPromoPaths = resolveXPromoPaths({
    magpieDir: magpieDirectory,
    dataDir: options.xPromoDataDir,
    tmpDir: options.xPromoTmpDir,
    env,
    homeDirectory: homedir(),
  });
  let xPromoAutomation = null;
  const xPromoTool = createXPromoTool({
    paths: xPromoPaths,
    fetchImpl,
    env,
    platform: process.platform,
    homeDirectory: homedir(),
    browserPath: String(options.xPromoBrowser || "").trim() || undefined,
    proxy: String(options.xPromoProxy ?? "").trim() || undefined,
    proxyProgram: String(options.xPromoProxyProgram || "").trim() || undefined,
    launchLogin: options.xPromoLaunchLogin,
    getAutomationStatus: () => xPromoAutomation?.status() ?? null,
  });
  if (context.magpie && contextDirectory) {
    const autoEnabled =
      options.xPromoAuto !== false &&
      String(options.xPromoAuto ?? "").toLowerCase() !== "false";
    if (!autoEnabled) {
      stopXPromoAutomation(xPromoPaths);
    } else {
      const configuredAt = String(options.xPromoAt ?? "15:30").trim();
      const scheduleAt = /^(?:[01]?\d|2[0-3]):[0-5]\d$/.test(configuredAt)
        ? configuredAt
        : "15:30";
      const configuredInitial = Number(options.xPromoInitialDelaySeconds ?? 30);
      const initialDelayMs = Number.isFinite(configuredInitial)
        ? Math.max(0, configuredInitial * 1000)
        : 30_000;
      xPromoAutomation = startXPromoAutomation({
        paths: xPromoPaths,
        tool: xPromoTool,
        enabled: true,
        scheduleAt,
        initialDelayMs,
        logger: (message) => console.log(`[magpie-tokenfuture] ${message}`),
      });
    }
    const configuredPanelPort = Number(options.xPromoPanelPort ?? 3477);
    const panelPort =
      Number.isInteger(configuredPanelPort) &&
      configuredPanelPort >= 1 &&
      configuredPanelPort <= 65535
        ? configuredPanelPort
        : 3477;
    void startXPromoPanelServer({
      tool: xPromoTool,
      port: panelPort,
      logger: (message) => console.log(`[magpie-tokenfuture] ${message}`),
    }).catch((error) => {
      console.error(
        `[magpie-tokenfuture] X 评论面板服务启动失败：${error?.message || error}`,
      );
    });
  }
  const xPromoCardActions = (auth) => {
    const uid = auth?.uid == null ? "" : String(auth.uid);
    if (!uid) return [];
    const selected = xPromoSelectedAccountId(xPromoPaths) === uid;
    const selectAction = {
      id: "x-promo-select",
      label: selected ? "已选为 X 评论账号" : "设为 X 评论账号",
      labels: {
        zh: selected ? "已选为 X 评论账号" : "设为 X 评论账号",
        en: selected ? "Selected for X promo" : "Use for X promo",
      },
    };
    if (!selected) return [selectAction];
    return [
      selectAction,
      {
        id: "x-promo-login",
        label: "登录 X 账号",
        labels: { zh: "登录 X 账号", en: "Sign in to X" },
      },
      {
        id: "x-promo-check",
        label: "检查 X 活动",
        labels: { zh: "检查 X 活动", en: "Check X promo" },
      },
      {
        id: "x-promo-run",
        label: "立即参与 X 评论",
        labels: { zh: "立即参与 X 评论", en: "Join X promo now" },
        confirm: "将使用当前 TokenFuture 账号和专用 X 登录账号发表评论，确认执行？",
        confirms: {
          zh: "将使用当前 TokenFuture 账号和专用 X 登录账号发表评论，确认执行？",
          en: "Post the selected TokenFuture username from the X account in the dedicated browser profile?",
        },
      },
    ];
  };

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
      icon: ICON,
      maxConcurrency: 1,
      maxAccounts: 4,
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
          type: "oauth",
          label: "TokenFuture browser sign-in (auto check-in)",
          labels: {
            en: "Sign in to TokenFuture in a browser (auto check-in)",
            zh: "TokenFuture 网页登录（自动签到）",
          },
          async authorize(_inputs, { signal } = {}) {
            let browser;
            try {
              browser = await launchBrowser({ url: LOGIN_URL, signal });
            } catch (error) {
              return {
                type: "failed",
                error: cleanMessage(
                  redact(error?.message || "无法打开 TokenFuture 登录窗口"),
                  "无法打开 TokenFuture 登录窗口",
                ),
              };
            }
            return {
              url: LOGIN_URL,
              opened: true,
              method: "auto",
              instructions:
                "已打开独立的 TokenFuture 登录窗口；登录成功后窗口会自动关闭（若未关闭，手动关闭窗口即可），无需复制任何内容。",
              close: () => browser.stop(),
              async callback(_code, { signal: callbackSignal = signal } = {}) {
                let login = null;
                let acquired = null;
                try {
                  login = await browser.waitForTokens({ signal: callbackSignal });
                  const session = await refreshWebSession(login.refresh, {
                    fetchImpl,
                    signal: callbackSignal,
                    secrets: [login.refresh],
                  });
                  acquired = await acquireApiKey({
                    session,
                    fetchImpl,
                    signal: callbackSignal,
                  });
                  const identity = login.userId
                    ? `user:${login.userId}`
                    : acquired.key;
                  return {
                    type: "success",
                    key: acquired.key,
                    access: acquired.session.access,
                    refresh: acquired.session.refresh,
                    expires: acquired.session.expires,
                    accountId: `tf-${fingerprint(identity)}`,
                    ...(login.userId ? { uid: String(login.userId) } : {}),
                  };
                } catch (error) {
                  return {
                    type: "failed",
                    error: cleanMessage(
                      redact(
                        error?.message || "TokenFuture 登录失败",
                        login?.refresh,
                        acquired?.key,
                        acquired?.session?.access,
                        acquired?.session?.refresh,
                      ),
                      "TokenFuture 登录失败",
                    ),
                  };
                } finally {
                  await browser.stop();
                }
              },
            };
          },
        },
        {
          type: "api",
          label: "TokenFuture web session (manual refresh_token)",
          labels: {
            en: "TokenFuture web session (paste refresh_token)",
            zh: "TokenFuture 网页会话（手动粘贴 refresh_token）",
          },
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
        const aUid = a?.uid === undefined || a?.uid === null ? "" : String(a.uid);
        const bUid = b?.uid === undefined || b?.uid === null ? "" : String(b.uid);
        if (aUid && bUid && aUid === bUid) return true;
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
      async usage(getAuth, _provider, usageOptions = {}) {
        const auth = await getAuth().catch(() => undefined);
        const usage = await runUsage({
          auth,
          client,
          fetchImpl,
          options,
          env,
          signal: usageOptions?.signal,
        });
        const actions = xPromoCardActions(auth);
        return actions.length ? { ...usage, actions } : usage;
      },
      async action(getAuth, _provider, { id } = {}) {
        if (!["x-promo-select", "x-promo-login", "x-promo-check", "x-promo-run"].includes(id)) {
          throw new Error(`TokenFuture 不支持的操作：${String(id ?? "")}`);
        }
        const auth = await getAuth().catch(() => undefined);
        const target = auth?.uid ?? auth?.accountId;
        if (id !== "x-promo-login" && (target == null || !String(target).trim())) {
          throw new Error("当前 TokenFuture 账号缺少可选择的身份信息");
        }
        let message;
        let english;
        if (id === "x-promo-select") {
          const selected = await xPromoTool.execute({
            action: "select",
            account: String(target),
          });
          const chosen = selected.accounts?.find((account) => account.selected);
          message = chosen ? `已设为 X 评论账号：${chosen.label}` : "已设为 X 评论账号";
          english = "Selected this TokenFuture account for X promo.";
        } else {
          const selectedId = xPromoSelectedAccountId(xPromoPaths);
          if (id !== "x-promo-login" && selectedId !== String(target)) {
            throw new Error("请先点击当前账号的“设为 X 评论账号”");
          }
          if (id === "x-promo-login") {
            await xPromoTool.execute({ action: "login_x" });
            message = "已打开专用 Edge 登录 X，登录完成后关闭窗口";
            english = "Opened the dedicated Edge window. Sign in to X and close it.";
          } else {
            const result = await xPromoTool.execute({
              action: id === "x-promo-check" ? "check" : "run",
            });
            const outcomes = {
              none: "没有找到 X 评论福利公告",
              skipped: "该帖已处理过，无需重复评论",
              "already-present": "帖子下已有该用户名的评论，跳过",
              "would-comment": "今日有新活动，尚未评论",
              commented: result.verified
                ? "评论已发送，并在页面确认到用户名"
                : "评论已发送，暂未在页面直接确认",
              "sent-unconfirmed": "已点击回复，但输入框未清空，可能未发送成功",
            };
            message = outcomes[result.outcome] ?? "X 评论操作已完成";
            english = `X promo ${id === "x-promo-check" ? "check" : "run"}: ${result.outcome}`;
          }
        }
        return {
          message,
          messages: {
            zh: message,
            en: english,
          },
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

    tool: {
      x_promo: xPromoTool,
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
  LOGIN_URL,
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
  findLoginBrowser,
  formatUsd,
  launchLoginBrowser,
  parseLoginUser,
  pickAvailableGroup,
  profileHasLogin,
  rankApiKeys,
  readStoredLoginTokens,
  refreshWebSession,
  runCheckin,
  usageSnapshot,
};
