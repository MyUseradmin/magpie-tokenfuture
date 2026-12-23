import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import net from "node:net";
import { homedir as getHomeDir, platform as getPlatform, tmpdir } from "node:os";
import { join, resolve } from "node:path";

export { startXPromoPanelServer } from "./x-promo-panel-server.mjs";

const TOKENFUTURE_API = "https://tokenfuture.si/api/v1";
const DEFAULT_PROXY_URL = "http://127.0.0.1:7890";
const X_HOME_URL = "https://x.com/home";
const HANDLED_STATUSES = new Set(["commented", "already-present", "sent-unconfirmed"]);

export const X_PROMO_ACTIONS = Object.freeze([
  "accounts",
  "select",
  "status",
  "login_x",
  "check",
  "run",
]);

export const REPLY_BOX_SELECTOR = [
  'textarea[aria-label="Post your reply"]',
  'textarea[placeholder="Post your reply"]',
  'textarea[aria-label="发表您的回复"]',
  'textarea[placeholder="发表您的回复"]',
  '[data-testid="tweetTextarea_0"][contenteditable="true"]',
  '[data-testid="tweetTextarea_0"] [contenteditable="true"]',
  'div[contenteditable="true"][role="textbox"]',
  '[role="textbox"][contenteditable="true"]',
].join(", ");

export function replyComposeUrl(tweetId) {
  return `https://x.com/compose/post?in_reply_to=${encodeURIComponent(String(tweetId ?? "").trim())}`;
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

export function resolveXPromoPaths({
  magpieDir,
  dataDir,
  tmpDir,
  env = {},
  homeDirectory = getHomeDir(),
} = {}) {
  const configRoot = resolve(
    magpieDir || env.MAGPIE_CONFIG_DIR || join(homeDirectory, ".config", "magpie"),
  );
  const dataRoot = resolve(
    dataDir ||
      env.X_PROMO_DATA_DIR ||
      join(configRoot, "plugin-data", "tokenfuture-x-promo"),
  );
  const tmpRoot = resolve(tmpDir || env.X_PROMO_TMP || tmpdir());
  return {
    configRoot,
    authFile: join(configRoot, "plugin-auth.json"),
    dataRoot,
    stateFile: join(dataRoot, "x-promo.json"),
    profileDir: join(dataRoot, "x-profile"),
    tmpRoot,
  };
}

export function usernameDigest(username) {
  return createHash("sha256").update(String(username)).digest("hex").slice(0, 24);
}

export function loadTokenFutureAccounts(source) {
  let auth;
  try {
    auth = typeof source === "string" ? JSON.parse(readFileSync(source, "utf8")) : source;
  } catch {
    return [];
  }
  if (!auth || typeof auth !== "object" || Array.isArray(auth)) return [];
  return Object.entries(auth)
    .filter(
      ([key, value]) =>
        key.startsWith("tokenfuture") &&
        value &&
        value.type === "oauth" &&
        typeof value.access === "string" &&
        value.access.trim(),
    )
    .map(([key, value]) => ({
      key,
      access: value.access,
      refresh: value.refresh,
      uid: value.uid,
      accountId: value.accountId,
    }));
}

async function fetchTokenFutureIdentity(account, fetchImpl) {
  const response = await fetchImpl(`${TOKENFUTURE_API}/auth/me`, {
    headers: { authorization: `Bearer ${account.access}`, accept: "application/json" },
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body = await response.json();
  const data = body?.data ?? body;
  const username = String(data?.username ?? data?.identity?.username ?? "").trim();
  if (!username) throw new Error("账号未返回平台用户名");
  const balance = Number(data?.balance ?? data?.gifted_available ?? 0);
  return {
    ...account,
    uid: data?.id ?? account.uid,
    username,
    balance: Number.isFinite(balance) ? balance : 0,
  };
}

async function discoverTokenFutureAccounts(paths, fetchImpl) {
  const stored = loadTokenFutureAccounts(paths.authFile);
  if (!stored.length) throw new Error("未找到 TokenFuture 登录态，请先在 Magpie 登录 TokenFuture");
  const results = await Promise.allSettled(
    stored.map((account) => fetchTokenFutureIdentity(account, fetchImpl)),
  );
  const usable = results.filter((item) => item.status === "fulfilled").map((item) => item.value);
  if (!usable.length) {
    throw new Error("TokenFuture 登录态已失效，请在 Magpie 中重新登录 TokenFuture");
  }
  return usable;
}

function accountTail(account) {
  const raw = String(account.accountId ?? account.uid ?? "").replace(/[^a-z0-9]/gi, "");
  return raw.slice(-4) || "----";
}

export function summarizeAccounts(accounts, selectedId) {
  const ranked = [...accounts].sort(
    (left, right) => Number(right.balance || 0) - Number(left.balance || 0),
  );
  const topBalance = ranked.length ? Number(ranked[0].balance || 0) : null;
  const selected = ranked.some((account) => String(account.uid) === String(selectedId))
    ? String(selectedId)
    : null;
  return {
    selected,
    accounts: ranked.map((account) => ({
      id: String(account.uid),
      balance: Number(account.balance || 0),
      label: `余额 $${Number(account.balance || 0).toFixed(2)} · 尾号 ${accountTail(account)}`,
      recommended: Number(account.balance || 0) === topBalance,
      selected: String(account.uid) === String(selected),
    })),
  };
}

export function findXBrowser({
  override,
  env = process.env,
  platform = getPlatform(),
  homeDirectory = getHomeDir(),
  fileExists = existsSync,
} = {}) {
  const preferred = String(
    override || env.X_PROMO_BROWSER || env.TOKENFUTURE_X_BROWSER || "",
  ).trim();
  if (preferred) return fileExists(preferred) ? preferred : "";
  if (platform === "win32") {
    const roots = [
      env["ProgramFiles(x86)"],
      env.ProgramFiles,
      env.LOCALAPPDATA,
      join(homeDirectory, "AppData", "Local"),
    ].filter(Boolean);
    const browsers = [
      ["Microsoft", "Edge", "Application", "msedge.exe"],
      ["Google", "Chrome", "Application", "chrome.exe"],
      ["BraveSoftware", "Brave-Browser", "Application", "brave.exe"],
      ["Chromium", "Application", "chrome.exe"],
    ];
    for (const browser of browsers) {
      for (const root of roots) {
        const candidate = join(String(root), ...browser);
        if (fileExists(candidate)) return candidate;
      }
    }
    return "";
  }
  if (platform === "darwin") {
    for (const candidate of [
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
    ]) {
      if (fileExists(candidate)) return candidate;
    }
    return "";
  }
  for (const name of [
    "microsoft-edge",
    "microsoft-edge-stable",
    "google-chrome",
    "google-chrome-stable",
    "chromium",
    "chromium-browser",
    "brave-browser",
  ]) {
    try {
      const found = execFileSync("which", [name], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
      if (found) return found;
    } catch {}
  }
  return "";
}

function emptyState() {
  return { version: 1, selectedAccountId: null, tweets: {} };
}

function readXPromoState(paths) {
  try {
    const parsed = JSON.parse(readFileSync(paths.stateFile, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return emptyState();
    return {
      version: 1,
      selectedAccountId:
        parsed.selectedAccountId == null ? null : String(parsed.selectedAccountId),
      tweets:
        parsed.tweets && typeof parsed.tweets === "object" && !Array.isArray(parsed.tweets)
          ? parsed.tweets
          : {},
    };
  } catch {
    return emptyState();
  }
}

export function xPromoSelectedAccountId(paths) {
  return readXPromoState(paths).selectedAccountId;
}

function writeXPromoState(paths, state) {
  mkdirSync(paths.dataRoot, { recursive: true });
  writeFileSync(paths.stateFile, `${JSON.stringify(state, null, 2)}\n`, "utf8");
}

function findLatestXPromo(announcements) {
  const candidates = [];
  for (const item of announcements) {
    const text = `${item?.title ?? ""}\n${item?.content ?? ""}`;
    const match = text.match(
      /https?:\/\/(?:x|twitter)\.com\/[A-Za-z0-9_]+\/status\/(\d+)/i,
    );
    if (!match || !/评论|用户名|福利|额度/.test(text)) continue;
    candidates.push({
      tweetId: match[1],
      tweetUrl: match[0],
      title: item.title ?? "",
      createdAt: item.created_at ?? "",
    });
  }
  candidates.sort((left, right) => (Date.parse(right.createdAt) || 0) - (Date.parse(left.createdAt) || 0));
  return candidates[0] ?? null;
}

async function fetchAnnouncements(access, fetchImpl) {
  let lastError = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetchImpl(`${TOKENFUTURE_API}/announcements`, {
        headers: { authorization: `Bearer ${access}`, accept: "application/json" },
        signal: AbortSignal.timeout(20000),
      });
      if (response.ok) {
        const body = await response.json();
        const data = body?.data ?? body;
        return Array.isArray(data) ? data : [];
      }
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error?.message || String(error);
    }
  }
  throw new Error(`读取 TokenFuture 公告失败（${lastError}）`);
}

function normalizeProxy(raw) {
  if (raw == null) return null;
  const text = String(raw).trim();
  if (!text || /^(?:off|none|direct)$/i.test(text)) return null;
  const value = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`;
  try {
    const url = new URL(value);
    if (!/^(?:https?|socks5h?):$/i.test(url.protocol)) throw new Error("unsupported");
  } catch {
    throw new Error(`代理地址无效：${text}`);
  }
  return value.replace(/\/+$/, "");
}

function portOpen(host, port, timeoutMs = 800) {
  return new Promise((done) => {
    const socket = net.connect({ host, port });
    const finish = (value) => {
      socket.destroy();
      done(value);
    };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}

function stopProcessTree(pid, platform) {
  if (!pid) return;
  try {
    if (platform === "win32") {
      execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
    } else {
      process.kill(pid, "SIGTERM");
    }
  } catch {}
}

async function ensureProxy(settings) {
  if (settings.proxy !== undefined) {
    return { proxy: normalizeProxy(settings.proxy), startedPid: 0 };
  }
  if (await portOpen("127.0.0.1", 7890)) {
    return { proxy: DEFAULT_PROXY_URL, startedPid: 0 };
  }
  if (!settings.proxyProgram || !existsSync(settings.proxyProgram)) {
    return { proxy: null, startedPid: 0 };
  }
  const child = spawn(settings.proxyProgram, [], {
    detached: true,
    stdio: "ignore",
    windowsHide: settings.platform === "win32",
  });
  child.unref();
  for (let attempt = 0; attempt < 80; attempt++) {
    if (await portOpen("127.0.0.1", 7890)) {
      return { proxy: DEFAULT_PROXY_URL, startedPid: child.pid };
    }
    await sleep(500);
  }
  stopProcessTree(child.pid, settings.platform);
  throw new Error("代理客户端启动后端口 7890 仍未就绪");
}

async function detectOpenProxy(raw) {
  if (raw !== undefined) return normalizeProxy(raw);
  return (await portOpen("127.0.0.1", 7890)) ? DEFAULT_PROXY_URL : null;
}

async function checkXReachable(proxy, platform) {
  const curl = platform === "win32" ? "curl.exe" : "curl";
  const output = platform === "win32" ? "NUL" : "/dev/null";
  const args = ["-s", "-o", output, "-w", "%{http_code}", "--max-time", "30"];
  if (proxy) args.push("-x", proxy);
  args.push("https://x.com/");
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const code = execFileSync(curl, args, { encoding: "utf8" }).trim();
      if (/^[23]\d\d$/.test(code)) return true;
    } catch {}
    await sleep(1500);
  }
  return false;
}

function resolveXProfileForAutomation(paths) {
  if (!existsSync(paths.profileDir)) {
    throw new Error("还没有 X 登录配置，请先运行 action=login_x 登录 X");
  }
  if (!existsSync(join(paths.profileDir, "Default", "Network", "Cookies"))) {
    throw new Error("专用 Edge 配置里没有 X 登录 Cookie，请先运行 action=login_x");
  }
  return paths.profileDir;
}

async function launchXLogin({
  browserPath,
  profileDir,
  proxy,
  platform,
}) {
  if (!browserPath) {
    throw new Error("未找到 Microsoft Edge 或其他 Chromium 浏览器");
  }
  if (!existsSync(browserPath)) {
    throw new Error(`浏览器不存在：${browserPath}`);
  }
  mkdirSync(profileDir, { recursive: true });
  const args = [
    `--user-data-dir=${profileDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--new-window",
  ];
  if (proxy) args.push(`--proxy-server=${proxy}`);
  args.push(X_HOME_URL);
  const child = spawn(browserPath, args, {
    detached: true,
    stdio: "ignore",
    windowsHide: false,
  });
  child.unref();
  return { opened: true, browserPath, profileDir, platform };
}

function findFreePort() {
  return new Promise((resolvePort, reject) => {
    const server = net.createServer();
    server.unref();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close((error) => {
        if (error) reject(error);
        else if (!port) reject(new Error("无法分配 X 自动化浏览器端口"));
        else resolvePort(port);
      });
    });
  });
}

export function automationBrowserArgs(profile, url, proxy, port) {
  const args = [
    `--user-data-dir=${profile}`,
    "--disable-gpu",
    `--remote-debugging-port=${port}`,
    "--remote-allow-origins=*",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--disable-sync",
    "--disable-background-networking",
    "--disable-blink-features=AutomationControlled",
    "--window-size=1280,900",
    "--window-position=-32000,-32000",
  ];
  if (proxy) args.push(`--proxy-server=${proxy}`);
  args.push(url);
  return args;
}

const PLAYWRIGHT_AUTOMATION_ARGS = Object.freeze([
  "--disable-blink-features=AutomationControlled",
]);

export function playwrightHeadlessUserAgent(version, platform = process.platform) {
  const browserVersion = String(version ?? "").trim().replace(/^Chrome\//i, "");
  if (!browserVersion) throw new Error("无法读取浏览器版本");
  if (platform === "win32") {
    return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${browserVersion} Safari/537.36`;
  }
  if (platform === "darwin") {
    return `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${browserVersion} Safari/537.36`;
  }
  return `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${browserVersion} Safari/537.36`;
}

export function playwrightBrowserOptions(browserPath, proxy, userAgent) {
  const options = {
    headless: true,
    executablePath: browserPath,
    viewport: { width: 1280, height: 900 },
    userAgent,
    args: [...PLAYWRIGHT_AUTOMATION_ARGS],
  };
  if (proxy) options.proxy = { server: proxy };
  return options;
}

export async function loadPlaywrightChromium(
  importModule = (specifier) => import(specifier),
) {
  try {
    const module = await importModule("playwright-core");
    return module?.chromium ?? module?.default?.chromium ?? null;
  } catch {
    return null;
  }
}

export function createPlaywrightCdp(page, context, timeoutMs = 15000) {
  const defaultTimeout = Number.isFinite(timeoutMs) ? timeoutMs : 15000;
  return {
    playwright: true,
    page,
    context,
    async send(method, params = {}, options = {}) {
      if (method === "Page.enable") return {};
      if (method === "Runtime.evaluate") {
        const value = await page.evaluate(params.expression);
        return { result: { value } };
      }
      if (method === "Page.navigate") {
        await page.goto(String(params.url ?? ""), {
          waitUntil: "commit",
          timeout: Math.max(1000, Number(options?.callTimeoutMs) || defaultTimeout),
        });
        return {};
      }
      if (method === "Page.reload") {
        await page.reload({
          waitUntil: "commit",
          timeout: Math.max(1000, Number(options?.callTimeoutMs) || defaultTimeout),
        });
        return {};
      }
      if (method === "Input.insertText") {
        await page.keyboard.insertText(String(params.text ?? ""));
        return {};
      }
      throw new Error(`Playwright 适配器不支持 CDP 方法：${method}`);
    },
    async close() {
      await context.close().catch(() => {});
    },
  };
}

async function launchPlaywrightBrowser(url, profile, browserPath, proxy) {
  if (!browserPath || !existsSync(browserPath)) return null;
  const chromium = await loadPlaywrightChromium();
  if (!chromium) return null;
  const proxyOption = proxy ? { proxy: { server: proxy } } : {};
  let probe = null;
  let context = null;
  try {
    probe = await chromium.launch({
      executablePath: browserPath,
      headless: true,
      args: [...PLAYWRIGHT_AUTOMATION_ARGS],
      ...proxyOption,
    });
    const userAgent = playwrightHeadlessUserAgent(probe.version(), process.platform);
    await probe.close();
    probe = null;
    context = await chromium.launchPersistentContext(
      profile,
      playwrightBrowserOptions(browserPath, proxy, userAgent),
    );
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto(url, { waitUntil: "commit", timeout: 30000 });
    const blocked = await page
      .evaluate(() =>
        /chrome-error:\/\/|HTTP ERROR 40[13]|拒绝访问 x\.com|This site can.t be reached|无法访问此网站/.test(
          `${location.href}\n${document.body?.innerText ?? ""}`,
        ),
      )
      .catch(() => false);
    if (blocked) throw new Error("Playwright 页面被 X 拦截");
    return createPlaywrightCdp(page, context, 15000);
  } catch {
    await probe?.close().catch(() => {});
    await context?.close().catch(() => {});
    return null;
  }
}

async function launchAutomationBrowser(url, profile, settings, proxy) {
  if (!settings.browserPath) {
    throw new Error("未找到 Microsoft Edge 或其他 Chromium 浏览器");
  }
  if (!existsSync(settings.browserPath)) {
    throw new Error(`浏览器不存在：${settings.browserPath}`);
  }
  const port = await findFreePort();
  const args = automationBrowserArgs(profile, url, proxy, port);
  const child = spawn(settings.browserPath, args, {
    detached: true,
    stdio: "ignore",
    windowsHide: settings.platform === "win32",
  });
  child.unref();
  const deadline = Date.now() + 30000;
  let ready = false;
  while (Date.now() < deadline && !ready) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`, {
        signal: AbortSignal.timeout(1000),
      });
      ready = response.ok;
    } catch {}
    if (!ready) await sleep(200);
  }
  if (!ready) {
    stopProcessTree(child.pid, settings.platform);
    throw new Error("浏览器调试端口未就绪，请先关闭专用 X 窗口后重试");
  }
  return { child, port, profile };
}

async function openCdp(wsUrl, { timeoutMs = 8000 } = {}) {
  const socket = new WebSocket(wsUrl);
  await new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error("CDP 连接超时")), timeoutMs);
    socket.addEventListener(
      "open",
      () => {
        clearTimeout(timer);
        done();
      },
      { once: true },
    );
    socket.addEventListener(
      "error",
      () => {
        clearTimeout(timer);
        fail(new Error("CDP 连接失败"));
      },
      { once: true },
    );
  });
  let nextId = 0;
  const pending = new Map();
  socket.addEventListener("message", (event) => {
    let message;
    try {
      message = JSON.parse(String(event.data));
    } catch {
      return;
    }
    const entry = pending.get(message?.id);
    if (!entry) return;
    pending.delete(message.id);
    if (message.error) entry.reject(new Error(String(message.error.message || "CDP 错误")));
    else entry.resolve(message.result);
  });
  socket.addEventListener("close", () => {
    for (const entry of pending.values()) entry.reject(new Error("CDP 连接已关闭"));
    pending.clear();
  });
  return {
    send(method, params = {}, { callTimeoutMs = 8000 } = {}) {
      return new Promise((done, fail) => {
        const id = ++nextId;
        const timer = setTimeout(() => {
          pending.delete(id);
          fail(new Error(`CDP 超时：${method}`));
        }, callTimeoutMs);
        pending.set(id, {
          resolve: (value) => {
            clearTimeout(timer);
            done(value);
          },
          reject: (error) => {
            clearTimeout(timer);
            fail(error);
          },
        });
        try {
          socket.send(JSON.stringify({ id, method, params }));
        } catch (error) {
          clearTimeout(timer);
          pending.delete(id);
          fail(error);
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

async function findXPage(port) {
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const list = await (
        await fetch(`http://127.0.0.1:${port}/json/list`, {
          signal: AbortSignal.timeout(3000),
        })
      ).json();
      const pages = Array.isArray(list)
        ? list.filter((page) => page?.type === "page" && page?.webSocketDebuggerUrl)
        : [];
      const target =
        pages.find((page) => /x\.com|twitter\.com/i.test(String(page.url))) ?? pages[0];
      if (target) return target;
    } catch {}
    await sleep(150);
  }
  return null;
}

async function evaluate(cdp, expression) {
  const result = await cdp.send(
    "Runtime.evaluate",
    { expression, returnByValue: true, awaitPromise: true },
    { callTimeoutMs: 10000 },
  );
  if (result?.exceptionDetails) {
    throw new Error(result.exceptionDetails.text || "页面脚本执行失败");
  }
  return result?.result?.value;
}

async function waitForTweet(cdp, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    let state = null;
    try {
      state = JSON.parse(
        await evaluate(
          cdp,
          `JSON.stringify({
            href: location.href,
            ready: document.readyState,
            textLen: document.body ? document.body.innerText.length : 0,
            hasTweet: Boolean(document.querySelector('article')),
            hasReplyBox: Boolean(document.querySelector(${JSON.stringify(REPLY_BOX_SELECTOR)})),
            hasLoginWall: Boolean(document.querySelector('input[name="text"], input[autocomplete="username"]')) || /\\/i\\/flow\\/login|\\/login/i.test(location.href),
            hasNetworkError: /chrome-error:\\/\\/|ERR_[A-Z_]+|This site can.t be reached|无法访问此网站/.test(location.href + "\\n" + (document.body ? document.body.innerText : ""))
          })`,
        ),
      );
    } catch {}
    if (state) {
      if (state.hasNetworkError) throw new Error("X 页面加载失败，请检查代理或网络");
      if (state.hasLoginWall && !state.hasTweet) {
        throw new Error("X 尚未登录，请先运行 action=login_x 登录 X");
      }
      if (state.hasTweet && state.textLen > 200) return state;
    }
    await sleep(1000);
  }
  throw new Error("等待 X 帖子加载超时");
}

async function loadTweetPage(cdp, url) {
  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      if (attempt > 1) {
        await cdp.send("Page.navigate", { url }, { callTimeoutMs: 10000 }).catch(() => {});
        await sleep(1500);
      }
      return await waitForTweet(cdp, attempt === 1 ? 45000 : 35000);
    } catch (error) {
      lastError = error;
      if (String(error?.message || "").includes("登录")) throw error;
      await sleep(2000);
    }
  }
  throw lastError ?? new Error("加载 X 活动帖失败");
}

async function hasComment(cdp, username) {
  const needle = String(username ?? "").replace(/\s+/g, "");
  if (!needle) return false;
  for (let attempt = 0; attempt < 15; attempt++) {
    const raw = await evaluate(
      cdp,
      `JSON.stringify(Array.from(document.querySelectorAll("article")).some((article) =>
        String(article.innerText || "").replace(/\\s+/g, "").includes(${JSON.stringify(needle)}),
      ))`,
    );
    try {
      if (JSON.parse(raw) === true) return true;
    } catch {}
    await evaluate(cdp, "window.scrollBy(0, 1200)");
    await sleep(1000);
  }
  return false;
}

async function openReplyComposer(cdp, tweetId) {
  if (
    JSON.parse(
      await evaluate(
        cdp,
        `Boolean(document.querySelector(${JSON.stringify(REPLY_BOX_SELECTOR)}))`,
      ),
    )
  ) {
    return;
  }
  await cdp.send(
    "Page.navigate",
    { url: replyComposeUrl(tweetId) },
    { callTimeoutMs: 10000 },
  );

  for (let attempt = 0; attempt < 20; attempt++) {
    await sleep(500);
    const state = JSON.parse(
      await evaluate(
        cdp,
        `JSON.stringify({
          box: Boolean(document.querySelector(${JSON.stringify(REPLY_BOX_SELECTOR)})),
          ready: document.readyState === "complete"
        })`,
      ),
    );
    if (state.box && state.ready) {
      await sleep(1500);
      return;
    }
  }
  throw new Error("X 回复页未出现输入框，请确认 X 登录有效且该帖允许回复");
}

async function fillReply(cdp, text) {
  let focused = "none";
  for (let attempt = 0; attempt < 30 && focused === "none"; attempt++) {
    focused = await evaluate(
      cdp,
      `(() => {
        const box = document.querySelector(${JSON.stringify(REPLY_BOX_SELECTOR)});
        if (!box) return "none";
        box.scrollIntoView({ block: "center" });
        box.focus();
        if (box.tagName === "TEXTAREA" || box.tagName === "INPUT") {
          const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
          setter.call(box, "");
        } else {
          const range = document.createRange();
          range.selectNodeContents(box);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          document.execCommand("delete");
        }
        box.dispatchEvent(new Event("input", { bubbles: true }));
        return "ok";
      })()`,
    );
    if (focused === "none") await sleep(500);
  }
  if (focused === "none") throw new Error("未找到 X 回复输入框");
  await cdp.send("Input.insertText", { text }, { callTimeoutMs: 5000 }).catch(() => {});
  let inserted = false;
  try {
    const actual = JSON.parse(
      await evaluate(
        cdp,
        `JSON.stringify((() => {
          const box = document.querySelector(${JSON.stringify(REPLY_BOX_SELECTOR)});
          if (!box) return "";
          const value = box.tagName === "TEXTAREA" || box.tagName === "INPUT"
            ? box.value
            : (box.innerText || box.textContent || "");
          return String(value).replace(/\\s+/g, " ").trim();
        })())`,
      ),
    );
    inserted = actual === String(text).replace(/\s+/g, " ").trim();
  } catch {}
  if (!inserted) {
    await evaluate(
      cdp,
      `(() => {
        const box = document.querySelector(${JSON.stringify(REPLY_BOX_SELECTOR)});
        if (!box) return false;
        box.focus();
        if (box.tagName === "TEXTAREA" || box.tagName === "INPUT") {
          const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
          setter.call(box, ${JSON.stringify(text)});
          box.dispatchEvent(new Event("input", { bubbles: true }));
        } else {
          const range = document.createRange();
          range.selectNodeContents(box);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          let ok = false;
          try { ok = document.execCommand("insertText", false, ${JSON.stringify(text)}); } catch {}
          if (!ok || !(box.innerText || box.textContent || "").includes(${JSON.stringify(text)})) {
            box.textContent = ${JSON.stringify(text)};
            box.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: ${JSON.stringify(text)} }));
          }
        }
        return true;
      })()`,
    );
  }
  await sleep(1500);
}

async function clickReply(cdp) {
  let result = {};
  for (let attempt = 0; attempt < 10; attempt++) {
    const raw = await evaluate(
      cdp,
      `(() => {
        const candidates = Array.from(document.querySelectorAll('[role="button"], button')).filter((element) => {
          const label = element.getAttribute('aria-label') || '';
          if (/Replies/i.test(label)) return false;
          const text = (element.innerText || '').replace(/\\s+/g, ' ').trim();
          return /^(?:Reply|回复|Post|发布)(?:\\s+(?:Reply|回复|Post|发布))?$/i.test(text);
        });
        const enabled = candidates.find((element) => element.getAttribute('aria-disabled') !== 'true' && !element.disabled);
        if (enabled) {
          enabled.click();
          return JSON.stringify({ ok: true, via: 'click' });
        }
        return JSON.stringify({ ok: false, count: candidates.length });
      })()`,
    );
    result = JSON.parse(raw || "{}");
    if (result.ok) break;
    await sleep(500);
  }
  if (!result.ok) throw new Error("未找到可点击的 Reply 按钮");
  await sleep(3000);
  return { ok: true, via: result.via };
}

async function replyBoxCleared(cdp) {
  try {
    const raw = await evaluate(
      cdp,
      `JSON.stringify((() => {
        const box = document.querySelector(${JSON.stringify(REPLY_BOX_SELECTOR)});
        if (!box) return null;
        return box.tagName === "TEXTAREA" || box.tagName === "INPUT"
          ? box.value
          : String(box.innerText || box.textContent || "").trim();
      })())`,
    );
    const value = JSON.parse(raw);
    return value === "" || value === null;
  } catch {
    return false;
  }
}

async function cleanupAutomationBrowser(session, platform) {
  if (!session) return;
  stopProcessTree(session.child.pid, platform);
  await sleep(400);
}

async function runPromoAction({ paths, settings, action, args }) {
  const state = readXPromoState(paths);
  const accounts = await discoverTokenFutureAccounts(paths, settings.fetchImpl);
  const selectedId = state.selectedAccountId;
  if (!selectedId) {
    throw new Error("请先运行 action=accounts，再用 action=select 选择参与评论的 TokenFuture 账号");
  }
  const account = accounts.find((item) => String(item.uid) === selectedId);
  if (!account) {
    throw new Error("已选中的 TokenFuture 账号已退出登录，请重新选择");
  }
  const announcements = await fetchAnnouncements(account.access, settings.fetchImpl);
  const promo = findLatestXPromo(announcements);
  if (!promo) return { action, outcome: "none", message: "没有找到 X 评论送额度活动公告" };
  const digest = usernameDigest(account.username);
  const accountId = String(account.uid);
  const prior = state.tweets?.[promo.tweetId]?.[accountId];
  if (
    !args.force &&
    prior &&
    prior.usernameHash === digest &&
    HANDLED_STATUSES.has(prior.status)
  ) {
    return {
      action,
      outcome: "skipped",
      accountId,
      tweetId: promo.tweetId,
      tweetUrl: promo.tweetUrl,
      promoCreatedAt: promo.createdAt,
      status: prior.status,
      at: prior.at,
    };
  }

  const browserPath =
    settings.browserPath ||
    findXBrowser({
      env: settings.env,
      platform: settings.platform,
      homeDirectory: settings.homeDirectory,
    });
  let proxyInfo = { proxy: null, startedPid: 0 };
  let browserSession = null;
  let cdp = null;
  try {
    proxyInfo = await ensureProxy(settings);
    if (proxyInfo.proxy && !(await checkXReachable(proxyInfo.proxy, settings.platform))) {
      throw new Error("无法通过当前代理访问 x.com，请检查代理配置");
    }
    const profile = resolveXProfileForAutomation(paths);
    cdp = await launchPlaywrightBrowser(promo.tweetUrl, profile, browserPath, proxyInfo.proxy);
    if (!cdp) {
      browserSession = await launchAutomationBrowser(
        promo.tweetUrl,
        profile,
        { ...settings, browserPath },
        proxyInfo.proxy,
      );
      const target = await findXPage(browserSession.port);
      if (!target) throw new Error("未找到 X 页面");
      cdp = await openCdp(target.webSocketDebuggerUrl);
    }
    await cdp.send("Page.enable", {}, { callTimeoutMs: 5000 }).catch(() => {});
    await loadTweetPage(cdp, promo.tweetUrl);

    if (await hasComment(cdp, account.username)) {
      if (action === "run") {
        state.tweets[promo.tweetId] ??= {};
        state.tweets[promo.tweetId][accountId] = {
          usernameHash: digest,
          status: "already-present",
          at: new Date().toISOString(),
          url: promo.tweetUrl,
        };
        writeXPromoState(paths, state);
      }
      return {
        action,
        outcome: "already-present",
        accountId,
        tweetId: promo.tweetId,
        tweetUrl: promo.tweetUrl,
        promoCreatedAt: promo.createdAt,
      };
    }
    if (action === "check") {
      return {
        action,
        outcome: "would-comment",
        accountId,
        tweetId: promo.tweetId,
        tweetUrl: promo.tweetUrl,
        promoCreatedAt: promo.createdAt,
      };
    }

    await openReplyComposer(cdp, promo.tweetId);
    await fillReply(cdp, account.username);
    const click = await clickReply(cdp);
    let cleared = false;
    for (let attempt = 0; attempt < 12; attempt++) {
      if (await replyBoxCleared(cdp)) {
        cleared = true;
        break;
      }
      await sleep(1000);
    }
    await sleep(1500);
    let verified = false;
    try {
      await cdp.send(
        "Page.navigate",
        { url: promo.tweetUrl },
        { callTimeoutMs: 8000 },
      );
      await sleep(3000);
      await waitForTweet(cdp, 30000);
      verified = await hasComment(cdp, account.username);
    } catch {}
    const status = cleared ? "commented" : "sent-unconfirmed";
    state.tweets[promo.tweetId] ??= {};
    state.tweets[promo.tweetId][accountId] = {
      usernameHash: digest,
      status,
      verified,
      at: new Date().toISOString(),
      url: promo.tweetUrl,
    };
    writeXPromoState(paths, state);
    return {
      action,
      outcome: status,
      verified,
      via: click.via,
      accountId,
      tweetId: promo.tweetId,
      tweetUrl: promo.tweetUrl,
      promoCreatedAt: promo.createdAt,
    };
  } finally {
    try {
      await cdp?.close();
    } catch {}
    await cleanupAutomationBrowser(browserSession, settings.platform);
    stopProcessTree(proxyInfo.startedPid, settings.platform);
  }
}

const AUTOMATION_REGISTRY = Symbol.for("magpie-tokenfuture.x-promo-automation");

function parseScheduleAt(scheduleAt) {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(scheduleAt ?? "15:30").trim());
  if (!match) throw new Error(`X 评论每日时间无效：${String(scheduleAt ?? "")}`);
  return { hours: Number(match[1]), minutes: Number(match[2]) };
}

export function nextXPromoRunAt(scheduleAt = "15:30", now = new Date()) {
  const { hours, minutes } = parseScheduleAt(scheduleAt);
  const next = new Date(now);
  next.setHours(hours, minutes, 0, 0);
  if (next.getTime() <= now.getTime()) next.setDate(next.getDate() + 1);
  return next;
}

function scheduleSlotsForDay(day, scheduleAt) {
  const { hours, minutes } = parseScheduleAt(scheduleAt);
  const base = new Date(day);
  base.setHours(hours, minutes, 0, 0);
  const slots = [base];
  for (const offsetMinutes of [60, 120]) {
    const slot = new Date(base.getTime() + offsetMinutes * 60_000);
    if (
      slot.getFullYear() === base.getFullYear() &&
      slot.getMonth() === base.getMonth() &&
      slot.getDate() === base.getDate()
    ) {
      slots.push(slot);
    }
  }
  return slots;
}

function sameLocalDate(value, now) {
  const parsed = new Date(value);
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.getFullYear() === now.getFullYear() &&
    parsed.getMonth() === now.getMonth() &&
    parsed.getDate() === now.getDate()
  );
}

export function createXPromoAutomation(settings = {}) {
  const paths = settings.paths;
  if (!paths?.stateFile) throw new Error("X 评论自动执行缺少状态路径");
  const tool = settings.tool;
  if (typeof tool?.execute !== "function") {
    throw new Error("X 评论自动执行缺少工具");
  }
  const enabled = settings.enabled !== false;
  const scheduleAt = String(settings.scheduleAt ?? "15:30");
  parseScheduleAt(scheduleAt);
  const initialDelayMs = Math.max(0, Number(settings.initialDelayMs ?? 30_000));
  const nowFn = settings.now ?? (() => new Date());
  const logger = settings.logger ?? (() => {});
  const setTimeoutImpl = settings.setTimeoutImpl ?? setTimeout;
  const clearTimeoutImpl = settings.clearTimeoutImpl ?? clearTimeout;
  const statusState = {
    enabled,
    scheduleAt,
    scheduleTimes: scheduleSlotsForDay(new Date(2026, 0, 1), scheduleAt).map(
      (slot) =>
        `${String(slot.getHours()).padStart(2, "0")}:${String(slot.getMinutes()).padStart(2, "0")}`,
    ),
    startedAt: null,
    nextRunAt: null,
    lastCheckAt: null,
    lastOutcome: null,
    lastError: "",
  };
  let activeRun = null;
  let timer = null;
  let stopped = true;

  function scheduleTarget(target) {
    if (!enabled || stopped) return;
    const current = nowFn();
    statusState.nextRunAt = target.toISOString();
    const delay = Math.max(0, target.getTime() - current.getTime());
    const handle = setTimeoutImpl(() => {
      timer = null;
      void (async () => {
        const result = await runOnce();
        if (!stopped) scheduleAfterRun(result);
      })();
    }, delay);
    handle?.unref?.();
    timer = handle;
  }

  function shouldRetryToday(result) {
    if (!result) return true;
    if (result.outcome === "none") return true;
    if (result.outcome === "skipped") {
      return !sameLocalDate(result.promoCreatedAt, nowFn());
    }
    if (
      result.outcome === "ignored" &&
      ["no-account", "x-not-signed-in"].includes(result.reason)
    ) {
      return true;
    }
    return false;
  }

  function scheduleAfterRun(result) {
    const current = nowFn();
    let target = null;
    if (shouldRetryToday(result)) {
      target =
        scheduleSlotsForDay(current, scheduleAt).find(
          (slot) => slot.getTime() > current.getTime(),
        ) ?? null;
    }
    if (!target) {
      const tomorrow = new Date(current);
      tomorrow.setDate(tomorrow.getDate() + 1);
      tomorrow.setHours(0, 0, 0, 0);
      target = scheduleSlotsForDay(tomorrow, scheduleAt)[0];
    }
    scheduleTarget(target);
  }

  async function runOnce() {
    if (!enabled) {
      statusState.lastCheckAt = new Date().toISOString();
      statusState.lastOutcome = "disabled";
      return { outcome: "ignored", reason: "disabled" };
    }
    if (activeRun) return { outcome: "ignored", reason: "busy" };
    activeRun = (async () => {
      statusState.lastCheckAt = new Date().toISOString();
      try {
        const state = readXPromoState(paths);
        if (!state.selectedAccountId) {
          statusState.lastOutcome = "no-account";
          statusState.lastError = "";
          return { outcome: "ignored", reason: "no-account" };
        }
        if (!existsSync(paths.profileDir)) {
          statusState.lastOutcome = "x-not-signed-in";
          statusState.lastError = "";
          return { outcome: "ignored", reason: "x-not-signed-in" };
        }
        const result = await tool.execute({ action: "run" });
        statusState.lastOutcome = result?.outcome ?? "done";
        statusState.lastError = "";
        if (
          ["commented", "sent-unconfirmed", "already-present"].includes(
            statusState.lastOutcome,
          )
        ) {
          logger(`[x-promo] 自动评论：${statusState.lastOutcome}`);
        }
        return result ?? { outcome: "done" };
      } catch (error) {
        const message = error?.message || String(error);
        statusState.lastOutcome = "error";
        statusState.lastError = message;
        logger(`[x-promo] 自动评论失败：${message}`);
        return { outcome: "error", message };
      }
    })();
    try {
      return await activeRun;
    } finally {
      activeRun = null;
    }
  }

  const automation = {
    runOnce,
    start() {
      if (!enabled || !stopped) return automation;
      stopped = false;
      const current = nowFn();
      statusState.startedAt = current.toISOString();
      const firstToday = scheduleSlotsForDay(current, scheduleAt)[0];
      const target =
        current.getTime() < firstToday.getTime()
          ? firstToday
          : new Date(current.getTime() + initialDelayMs);
      scheduleTarget(target);
      return automation;
    },
    stop() {
      stopped = true;
      if (timer != null) {
        try {
          clearTimeoutImpl(timer);
        } catch {}
      }
      timer = null;
      statusState.nextRunAt = null;
      return automation;
    },
    status() {
      return {
        ...statusState,
        running: Boolean(activeRun),
        stopped,
      };
    },
  };
  return automation;
}

export function startXPromoAutomation(settings = {}) {
  const automation = createXPromoAutomation(settings);
  const key = resolve(settings.paths.stateFile);
  const registry = (globalThis[AUTOMATION_REGISTRY] ??= new Map());
  registry.get(key)?.stop();
  registry.set(key, automation);
  return automation.start();
}

export function stopXPromoAutomation(paths) {
  if (!paths?.stateFile) return;
  const key = resolve(paths.stateFile);
  const registry = globalThis[AUTOMATION_REGISTRY];
  const automation = registry?.get(key);
  automation?.stop();
  registry?.delete(key);
}

export function createXPromoTool(settings = {}) {
  const env = settings.env ?? process.env;
  const platform = settings.platform ?? getPlatform();
  const homeDirectory = settings.homeDirectory ?? getHomeDir();
  const paths =
    settings.paths ??
    resolveXPromoPaths({
      magpieDir: settings.magpieDir,
      dataDir: settings.dataDir,
      tmpDir: settings.tmpDir,
      env,
      homeDirectory,
    });
  const resolvedSettings = {
    paths,
    env,
    platform,
    homeDirectory,
    fetchImpl: settings.fetchImpl ?? fetch,
    browserPath: settings.browserPath,
    proxy: settings.proxy,
    proxyProgram: settings.proxyProgram,
  };
  let busy = false;

  async function execute(args = {}) {
    const action = String(args.action || "");
    if (!X_PROMO_ACTIONS.includes(action)) {
      throw new Error(`未知 action：${action || "(空)"}`);
    }
    if (action === "accounts") {
      const state = readXPromoState(paths);
      const accounts = await discoverTokenFutureAccounts(paths, resolvedSettings.fetchImpl);
      return summarizeAccounts(accounts, state.selectedAccountId);
    }
    if (action === "select") {
      const target = String(args.account ?? "").trim();
      if (!target) throw new Error("select 需要 account 参数");
      const accounts = await discoverTokenFutureAccounts(paths, resolvedSettings.fetchImpl);
      const match = accounts.find(
        (account) =>
          String(account.uid) === target || String(account.accountId ?? "") === target,
      );
      if (!match) throw new Error(`未找到 TokenFuture 账号：${target}`);
      const state = readXPromoState(paths);
      state.selectedAccountId = String(match.uid);
      writeXPromoState(paths, state);
      return summarizeAccounts(accounts, state.selectedAccountId);
    }
    if (action === "status") {
      const state = readXPromoState(paths);
      let accounts = null;
      let error = null;
      try {
        accounts = summarizeAccounts(
          await discoverTokenFutureAccounts(paths, resolvedSettings.fetchImpl),
          state.selectedAccountId,
        );
      } catch (caught) {
        error = caught?.message || String(caught);
      }
      const selectedId = state.selectedAccountId;
      const last =
        selectedId && state.tweets
          ? Object.entries(state.tweets)
              .map(([tweetId, byAccount]) => ({
                tweetId,
                ...(byAccount?.[selectedId] ?? {}),
              }))
              .filter((entry) => entry.status)
              .slice(-10)
          : [];
      return {
        selectedAccountId: selectedId,
        accounts,
        accountsError: error,
        xProfileReady: existsSync(paths.profileDir),
        auto: settings.getAutomationStatus?.() ?? null,
        browser:
          settings.browserPath ||
          findXBrowser({ env, platform, homeDirectory }),
        last,
      };
    }
    if (action === "login_x") {
      const browserPath =
        settings.browserPath || findXBrowser({ env, platform, homeDirectory });
      const launchLogin = settings.launchLogin ?? launchXLogin;
      const proxy = await detectOpenProxy(settings.proxy);
      return launchLogin({
        browserPath,
        profileDir: paths.profileDir,
        proxy,
        platform,
      });
    }
    if (busy) throw new Error("X 评论工具正在运行，请等待当前任务完成");
    busy = true;
    try {
      return await runPromoAction({
        paths,
        settings: resolvedSettings,
        action,
        args,
      });
    } finally {
      busy = false;
    }
  }

  return {
    description:
      "TokenFuture X 评论福利工具。accounts 列出 TokenFuture 账号，select 选择参与评论的账号，login_x 打开专用 Edge 配置登录 X，status 查看状态，check 只检查，run 评论并避免重复。",
    args: {
      type: "object",
      properties: {
        action: { type: "string", enum: [...X_PROMO_ACTIONS] },
        account: {
          type: "string",
          description: "action=select 时，accounts 返回的账号 id",
        },
        force: {
          type: "boolean",
          description: "忽略已处理记录重新检查",
        },
      },
      required: ["action"],
      additionalProperties: false,
    },
    execute,
  };
}

export const _test = {
  createPlaywrightCdp,
  findLatestXPromo,
  launchPlaywrightBrowser,
  loadPlaywrightChromium,
  normalizeProxy,
  playwrightBrowserOptions,
  playwrightHeadlessUserAgent,
};
