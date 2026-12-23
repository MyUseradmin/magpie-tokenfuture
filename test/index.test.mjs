import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import TokenFutureDefault, {
  createTokenFuturePlugin,
  TokenFutureAuthPlugin,
  _test,
} from "../index.mjs";

const TokenFuturePlugin = TokenFutureDefault;

const {
  DEFAULT_BASE,
  WEB_API,
  LOGIN_URL,
  FELL_BACK,
  FELL_BACK_WHY,
  FALLBACK_IDS,
  normalizeBase,
  resolveBase,
  nameFromId,
  fallbackModels,
  cleanToken,
  redact,
  findLoginBrowser,
  formatUsd,
  parseLoginUser,
  pickAvailableGroup,
  profileHasLogin,
  rankApiKeys,
  usageSnapshot,
} = _test;

const FAKE_KEY = ["sk", "test", "tokenfuture", "0000"].join("-");
const FAKE_ACCESS = ["fake", "access", "tokenfuture", "1111"].join("-");
const FAKE_REFRESH = ["fake", "refresh", "tokenfuture", "2222"].join("-");
const ROTATED_ACCESS = ["fake", "rotated", "access", "3333"].join("-");
const ROTATED_REFRESH = ["fake", "rotated", "refresh", "4444"].join("-");

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return body;
    },
  };
}

function envelope(data) {
  return jsonResponse(200, { code: 0, data });
}

function queuedFetch(responses, calls = []) {
  return async (url, init = {}) => {
    calls.push({
      url,
      init,
      jsonBody: init.body === undefined ? undefined : JSON.parse(init.body),
    });
    const next = responses.shift();
    if (!next) throw new Error(`unexpected fetch: ${url}`);
    if (next instanceof Error) throw next;
    return next;
  };
}

function makeAuthClient(initial) {
  let stored = structuredClone(initial);
  let setBody;
  let lockOptions;
  const events = [];
  return {
    client: {
      auth: {
        async lock(options, fn) {
          lockOptions = options;
          events.push("lock");
          return fn(structuredClone(stored));
        },
        async set(options) {
          setBody = structuredClone(options.body);
          stored = structuredClone(options.body);
          events.push("set");
          return { data: true };
        },
      },
    },
    events,
    get stored() {
      return stored;
    },
    get setBody() {
      return setBody;
    },
    get lockOptions() {
      return lockOptions;
    },
  };
}

const WEB_AUTH = {
  type: "oauth",
  key: FAKE_KEY,
  access: FAKE_ACCESS,
  refresh: FAKE_REFRESH,
  expires: Date.now() + 3_600_000,
};

function refreshPayload() {
  return {
    access_token: ROTATED_ACCESS,
    refresh_token: ROTATED_REFRESH,
    expires_in: 3600,
  };
}

test("config registers provider and is idempotent", async () => {
  const plugin = await TokenFuturePlugin({}, { env: {} });
  const config = {};
  plugin.config(config);
  plugin.config(config);
  const provider = config.provider.tokenfuture;
  assert.equal(provider.name, "TokenFuture");
  assert.equal(provider.npm, "@ai-sdk/openai-compatible");
  assert.equal(provider.api, DEFAULT_BASE);
  assert.equal(plugin.auth.maxConcurrency, 1);
  assert.equal(plugin.auth.maxAccounts, 4);
  assert.equal(Object.keys(provider.models).length, FALLBACK_IDS.length);
});

test("plugin registers the x-promo tool with account actions", async () => {
  const plugin = await TokenFuturePlugin({}, { env: {} });
  assert.equal(typeof plugin.tool?.x_promo?.execute, "function");
  assert.deepEqual(plugin.tool.x_promo.args.properties.action.enum, [
    "accounts",
    "select",
    "status",
    "login_x",
    "check",
    "run",
  ]);
});

test("config preserves an existing provider api", async () => {
  const plugin = createTokenFuturePlugin({ env: {} });
  const config = {
    provider: { tokenfuture: { api: "https://relay.example.com/v1" } },
  };
  plugin.config(config);
  const provider = config.provider.tokenfuture;
  assert.equal(provider.api, "https://relay.example.com/v1");
  assert.equal(provider.models[FALLBACK_IDS[0]].api.url, "https://relay.example.com/v1");
});

test("ships the TokenFuture icon in plugin metadata and auth", async () => {
  const manifest = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );
  assert.match(manifest.magpie.icon, /^data:image\/svg\+xml;base64,/);
  assert.equal(manifest.magpie.maxConcurrency, 1);
  assert.equal(manifest.magpie.maxAccounts, 4);
  assert.equal(typeof manifest.dependencies?.["playwright-core"], "string");
  const plugin = await TokenFuturePlugin({}, { env: {} });
  assert.equal(plugin.auth.icon, manifest.magpie.icon);
});

test("normalizeBase accepts clean https and rejects unsafe shapes", () => {
  assert.equal(
    normalizeBase("https://api.tokenfuture.ai/v1/"),
    "https://api.tokenfuture.ai/v1",
  );
  assert.throws(() => normalizeBase("http://api.tokenfuture.ai/v1"), /HTTPS/);
  assert.throws(() => normalizeBase("https://api.tokenfuture.ai:8443/v1"), /端口/);
  assert.throws(() => normalizeBase("https://u:p@api.tokenfuture.ai/v1"), /账号/);
  assert.throws(() => normalizeBase("https://api.tokenfuture.ai/v1?x=1"), /查询/);
  assert.throws(() => normalizeBase("not a url"), /有效/);
  assert.throws(() => normalizeBase(""), /为空/);
});

test("resolveBase priority is options > env > provider > default", () => {
  const env = { TOKENFUTURE_BASE_URL: "https://env.example/v1" };
  assert.equal(
    resolveBase({ baseUrl: "https://opt.example/v1" }, "https://p.example/v1", env),
    "https://opt.example/v1",
  );
  assert.equal(
    resolveBase({}, "https://p.example/v1", env),
    "https://env.example/v1",
  );
  assert.equal(resolveBase({}, "https://p.example/v1", {}), "https://p.example/v1");
  assert.equal(resolveBase({}, undefined, {}), DEFAULT_BASE);
});

test("models fetches live catalog, filters non-chat entries, and normalizes", async () => {
  const calls = [];
  const plugin = createTokenFuturePlugin({
    env: {},
    async fetchImpl(url, init) {
      calls.push({ url, init });
      return jsonResponse(200, {
        data: [
          { id: "gpt-5" },
          { id: "claude-sonnet-4-5" },
          { id: "gpt-5" },
          { id: "text-embedding-3-large" },
          { id: "whisper-1" },
          { id: "" },
          null,
        ],
      });
    },
  });
  const models = await plugin.provider.models(
    { api: "https://api.tokenfuture.ai/v1" },
    { auth: { key: FAKE_KEY } },
  );
  assert.deepEqual(Object.keys(models), ["gpt-5", "claude-sonnet-4-5"]);
  assert.equal(calls[0].url, "https://api.tokenfuture.ai/v1/models");
  assert.equal(calls[0].init.headers.authorization, `Bearer ${FAKE_KEY}`);
  assert.equal(calls[0].init.redirect, "error");
  assert.equal(models["gpt-5"].capabilities.reasoning, true);
  assert.equal(models["gpt-5"].capabilities.temperature, false);
  assert.equal(models["gpt-5"].capabilities.toolcall, true);
  assert.equal(models["claude-sonnet-4-5"].capabilities.reasoning, false);
  assert.equal(models["claude-sonnet-4-5"].capabilities.input.image, true);
  assert.equal(models["claude-sonnet-4-5"].capabilities.temperature, true);
  assert.equal(models["claude-sonnet-4-5"].name, "Claude Sonnet 4.5");
});

test("missing key returns static fallback without failure mark", async () => {
  const plugin = createTokenFuturePlugin({
    env: {},
    fetchImpl() {
      throw new Error("should not be called");
    },
  });
  const models = await plugin.provider.models({}, {});
  assert.equal(Object.keys(models).length, FALLBACK_IDS.length);
  assert.equal(models[FELL_BACK], undefined);
});

test("401 and 403 surface as auth errors", async () => {
  for (const status of [401, 403]) {
    const plugin = createTokenFuturePlugin({
      env: {},
      async fetchImpl() {
        return jsonResponse(status, { error: "denied" });
      },
    });
    await assert.rejects(
      () => plugin.provider.models({}, { auth: { key: FAKE_KEY } }),
      (error) => error.status === status,
    );
  }
});

test("other failures fall back and mark result", async () => {
  const cases = [
    async () => jsonResponse(500, { error: "boom" }),
    async () => ({
      ok: true,
      status: 200,
      async json() {
        throw new Error("bad json");
      },
    }),
    async () => jsonResponse(200, { data: [] }),
    async () => {
      throw new Error(`network error with ${FAKE_KEY}`);
    },
  ];
  for (const fetchImpl of cases) {
    const plugin = createTokenFuturePlugin({ env: {}, fetchImpl });
    const models = await plugin.provider.models(
      { api: "https://api.tokenfuture.ai/v1" },
      { auth: { key: FAKE_KEY } },
    );
    assert.equal(models[FELL_BACK], true);
    assert.equal(typeof models[FELL_BACK_WHY], "string");
    assert.ok(!models[FELL_BACK_WHY].includes(FAKE_KEY));
  }
});

test("fallbackModels only marks when given a reason", () => {
  const clean = fallbackModels(DEFAULT_BASE);
  assert.equal(clean[FELL_BACK], undefined);
  const marked = fallbackModels(DEFAULT_BASE, "down");
  assert.equal(marked[FELL_BACK], true);
  assert.equal(marked[FELL_BACK_WHY], "down");
});

test("auth loader returns baseURL and key, empty without auth", async () => {
  const plugin = createTokenFuturePlugin({ env: {} });
  assert.deepEqual(await plugin.auth.loader(async () => undefined), {});
  assert.deepEqual(
    await plugin.auth.loader(async () => {
      throw new Error("no auth");
    }),
    {},
  );
  const auth = await plugin.auth.loader(async () => ({ key: FAKE_KEY }));
  assert.equal(auth.baseURL, DEFAULT_BASE);
  assert.equal(auth.apiKey, FAKE_KEY);
  assert.match(auth.headers["user-agent"], /^magpie-tokenfuture\//);
});

test("auth metadata exposes API key, browser and manual web-session methods", async () => {
  const plugin = createTokenFuturePlugin({ env: {} });
  assert.equal(plugin.auth.provider, "tokenfuture");
  assert.equal(plugin.auth.methods.length, 3);
  assert.equal(plugin.auth.methods[0].type, "api");
  assert.equal(plugin.auth.methods[1].type, "oauth");
  assert.equal(plugin.auth.methods[1].prompts, undefined);
  assert.equal(plugin.auth.methods[2].type, "api");
  assert.equal(plugin.auth.methods[2].prompts.length, 2);
  assert.equal(plugin.auth.methods[2].prompts[0].type, "password");
  assert.equal(plugin.auth.rotating, true);
  assert.equal(plugin.auth.keepAlive, false);
});

test("nameFromId handles vendor prefixes and acronyms", () => {
  assert.equal(nameFromId("openai/gpt-5-mini"), "GPT 5 Mini");
  assert.equal(nameFromId("zai/glm-4.6"), "GLM 4.6");
  assert.equal(nameFromId("qwen/qwen3-max"), "Qwen3 Max");
});

test("named factory export matches default", async () => {
  const a = await TokenFutureAuthPlugin({}, { env: {} });
  assert.equal(typeof a.config, "function");
  assert.equal(typeof a.provider.models, "function");
  assert.equal(typeof a.auth.checkin, "function");
});

test("web-session sign-in validates refresh token and stores both credentials", async () => {
  const calls = [];
  const plugin = createTokenFuturePlugin({
    env: {},
    baseUrl: "https://relay.example/v1",
    fetchImpl: queuedFetch(
      [
        jsonResponse(200, { data: [{ id: "gpt-5" }] }),
        envelope(refreshPayload()),
      ],
      calls,
    ),
  });
  const result = await plugin.auth.methods[2].authorize(
    {
      apiKey: `  ${FAKE_KEY}  `,
      refreshToken: JSON.stringify(FAKE_REFRESH),
    },
    {},
  );

  assert.equal(result.type, "success");
  assert.equal(result.key, FAKE_KEY);
  assert.equal(result.access, ROTATED_ACCESS);
  assert.equal(result.refresh, ROTATED_REFRESH);
  assert.ok(result.expires > Date.now() + 3_500_000);
  assert.match(result.accountId, /^tf-[a-f0-9]{12}$/);
  assert.ok(!result.accountId.includes(FAKE_KEY));
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, "https://relay.example/v1/models");
  assert.equal(calls[0].init.method, "GET");
  assert.equal(calls[0].init.headers.authorization, `Bearer ${FAKE_KEY}`);
  assert.equal(calls[1].url, `${WEB_API}/auth/refresh`);
  assert.equal(calls[1].init.method, "POST");
  assert.equal(calls[1].init.redirect, "error");
  assert.equal(calls[1].init.headers.authorization, undefined);
  assert.deepEqual(calls[1].jsonBody, { refresh_token: FAKE_REFRESH });
});

test("web-session sign-in rejects missing or expired refresh tokens safely", async () => {
  let called = false;
  const plugin = createTokenFuturePlugin({
    env: {},
    fetchImpl: async () => {
      called = true;
      return jsonResponse(200, { data: [{ id: "gpt-5" }] });
    },
  });
  const missing = await plugin.auth.methods[2].authorize(
    { apiKey: FAKE_KEY, refreshToken: "   " },
    {},
  );
  assert.equal(missing.type, "failed");
  assert.equal(called, false);

  const failing = createTokenFuturePlugin({
    env: {},
    fetchImpl: queuedFetch([
      jsonResponse(200, { data: [{ id: "gpt-5" }] }),
      jsonResponse(401, {
        code: 401,
        reason: "REFRESH_TOKEN_INVALID",
        message: `invalid ${FAKE_REFRESH}`,
      }),
    ]),
  });
  const expired = await failing.auth.methods[2].authorize(
    { apiKey: FAKE_KEY, refreshToken: FAKE_REFRESH },
    {},
  );
  assert.equal(expired.type, "failed");
  assert.match(expired.error, /失效/);
  assert.ok(!expired.error.includes(FAKE_KEY));
  assert.ok(!expired.error.includes(FAKE_REFRESH));
});

test("web-session sign-in rejects an invalid API key before rotating the refresh token", async () => {
  const calls = [];
  const plugin = createTokenFuturePlugin({
    env: {},
    fetchImpl: queuedFetch(
      [jsonResponse(401, { message: FAKE_KEY })],
      calls,
    ),
  });
  const result = await plugin.auth.methods[2].authorize(
    { apiKey: FAKE_KEY, refreshToken: FAKE_REFRESH },
    {},
  );
  assert.equal(result.type, "failed");
  assert.match(result.error, /API Key/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${DEFAULT_BASE}/models`);
  assert.ok(!result.error.includes(FAKE_KEY));
  assert.ok(!result.error.includes(FAKE_REFRESH));
});

test("web-session sign-in tolerates a transient model-list failure", async () => {
  const plugin = createTokenFuturePlugin({
    env: {},
    fetchImpl: queuedFetch([
      jsonResponse(503, { message: "temporarily unavailable" }),
      envelope(refreshPayload()),
    ]),
  });
  const result = await plugin.auth.methods[2].authorize(
    { apiKey: FAKE_KEY, refreshToken: FAKE_REFRESH },
    {},
  );
  assert.equal(result.type, "success");
  assert.equal(result.key, FAKE_KEY);
});

function fakeBrowser({
  tokens = { refresh: FAKE_REFRESH, userId: "42" },
  waitError = null,
  launchError = null,
} = {}) {
  const state = { launches: [], stops: 0 };
  return {
    state,
    launchBrowser: async ({ url, signal } = {}) => {
      if (launchError) throw launchError;
      state.launches.push({ url, signal });
      return {
        url,
        async waitForTokens() {
          if (waitError) throw waitError;
          return tokens;
        },
        async stop() {
          state.stops += 1;
        },
      };
    },
  };
}

test("browser sign-in imports the newest active API key and web session", async () => {
  const olderKey = ["sk", "older", "tokenfuture", "5555"].join("-");
  const newestKey = ["sk", "newest", "tokenfuture", "6666"].join("-");
  const calls = [];
  const browser = fakeBrowser();
  const plugin = createTokenFuturePlugin({
    env: {},
    launchBrowser: browser.launchBrowser,
    fetchImpl: queuedFetch(
      [
        envelope(refreshPayload()),
        envelope({
          items: [
            { key: "sk-inactive-7777", status: "inactive" },
            { key: "sk-masked…8888", status: "active" },
            {
              key: olderKey,
              status: "active",
              group_id: 3,
              last_used_at: "2026-12-18T08:00:00Z",
            },
            {
              key: newestKey,
              status: "active",
              group_id: 3,
              last_used_at: "2026-12-19T08:00:00Z",
            },
          ],
        }),
        envelope({ items: [] }),
      ],
      calls,
    ),
  });

  const started = await plugin.auth.methods[1].authorize({}, {});
  assert.equal(started.type, undefined);
  assert.equal(started.url, LOGIN_URL);
  assert.equal(started.opened, true);
  assert.equal(started.method, "auto");
  assert.equal(typeof started.callback, "function");
  assert.equal(browser.state.launches.length, 1);
  assert.equal(browser.state.launches[0].url, LOGIN_URL);

  const result = await started.callback(undefined, {});
  assert.equal(result.type, "success");
  assert.equal(result.key, newestKey);
  assert.equal(result.access, ROTATED_ACCESS);
  assert.equal(result.refresh, ROTATED_REFRESH);
  assert.ok(result.expires > Date.now() + 3_500_000);
  assert.equal(result.uid, "42");
  assert.match(result.accountId, /^tf-[a-f0-9]{12}$/);
  assert.ok(!result.accountId.includes(newestKey));
  assert.equal(browser.state.stops, 1);
  assert.equal(calls.length, 3);
  assert.equal(calls[0].url, `${WEB_API}/auth/refresh`);
  assert.deepEqual(calls[0].jsonBody, { refresh_token: FAKE_REFRESH });
  assert.equal(calls[1].url, `${WEB_API}/keys?page=1&page_size=100`);
  assert.equal(calls[1].init.method, "GET");
  assert.equal(
    calls[1].init.headers.authorization,
    `Bearer ${ROTATED_ACCESS}`,
  );
  assert.equal(
    calls[2].url,
    `${WEB_API}/keys?page=1&page_size=100&management_channel=gifted`,
  );
});

test("browser sign-in creates a Magpie API key when the account has none", async () => {
  const createdKey = ["sk", "created", "tokenfuture", "9999"].join("-");
  const calls = [];
  const browser = fakeBrowser({ tokens: { refresh: FAKE_REFRESH, userId: "" } });
  const plugin = createTokenFuturePlugin({
    env: {},
    launchBrowser: browser.launchBrowser,
    fetchImpl: queuedFetch(
      [
        envelope(refreshPayload()),
        envelope({ items: [{ key: "sk-inactive-0000", status: "inactive" }] }),
        envelope({ items: [] }),
        envelope([
          {
            id: 30,
            name: "Claude（无Fable）",
            platform: "anthropic",
            rate_multiplier: 0.6,
            billing_wallet: "paid",
          },
          {
            id: 15,
            name: "GPT（公益渠道）",
            platform: "openai",
            rate_multiplier: 1,
            billing_wallet: "gifted",
          },
        ]),
        envelope({
          id: 12001,
          key: createdKey,
          name: "Magpie",
          status: "active",
          group_id: 15,
        }),
      ],
      calls,
    ),
  });

  const started = await plugin.auth.methods[1].authorize({}, {});
  const result = await started.callback(undefined, {});
  assert.equal(result.type, "success");
  assert.equal(result.key, createdKey);
  assert.equal(result.uid, undefined);
  assert.equal(browser.state.stops, 1);
  assert.equal(calls.length, 5);
  assert.equal(calls[3].url, `${WEB_API}/groups/available`);
  assert.equal(calls[4].url, `${WEB_API}/keys`);
  assert.equal(calls[4].init.method, "POST");
  assert.deepEqual(calls[4].jsonBody, { name: "Magpie", group_id: 15 });
});

test("browser sign-in falls back to /api-keys when /keys is missing", async () => {
  const activeKey = ["sk", "fallback", "tokenfuture", "3434"].join("-");
  const calls = [];
  const browser = fakeBrowser();
  const plugin = createTokenFuturePlugin({
    env: {},
    launchBrowser: browser.launchBrowser,
    fetchImpl: queuedFetch(
      [
        envelope(refreshPayload()),
        jsonResponse(404, { message: "not found" }),
        envelope({ items: [{ key: activeKey, status: "active", group_id: 5 }] }),
        envelope({ items: [] }),
      ],
      calls,
    ),
  });

  const started = await plugin.auth.methods[1].authorize({}, {});
  const result = await started.callback(undefined, {});
  assert.equal(result.type, "success");
  assert.equal(result.key, activeKey);
  assert.equal(calls.length, 4);
  assert.equal(calls[1].url, `${WEB_API}/keys?page=1&page_size=100`);
  assert.equal(calls[2].url, `${WEB_API}/api-keys?page=1&page_size=100`);
  assert.equal(
    calls[3].url,
    `${WEB_API}/api-keys?page=1&page_size=100&management_channel=gifted`,
  );
  assert.equal(browser.state.stops, 1);
});

test("browser sign-in assigns a group to an existing ungrouped Magpie key", async () => {
  const ungroupedKey = ["sk", "magpie", "tokenfuture", "4cb2"].join("-");
  const calls = [];
  const browser = fakeBrowser();
  const plugin = createTokenFuturePlugin({
    env: {},
    launchBrowser: browser.launchBrowser,
    fetchImpl: queuedFetch(
      [
        envelope(refreshPayload()),
        envelope({
          items: [
            {
              id: 11055,
              name: "Magpie",
              key: ungroupedKey,
              status: "active",
              group_id: null,
              group: null,
            },
          ],
        }),
        envelope({ items: [] }),
        envelope([
          { id: 30, name: "Claude", billing_wallet: "paid", rate_multiplier: 0.6 },
          { id: 15, name: "GPT（公益渠道）", billing_wallet: "gifted", rate_multiplier: 1 },
        ]),
        envelope({ id: 11055, key: ungroupedKey, group_id: 15, status: "active" }),
      ],
      calls,
    ),
  });

  const started = await plugin.auth.methods[1].authorize({}, {});
  const result = await started.callback(undefined, {});
  assert.equal(result.type, "success");
  assert.equal(result.key, ungroupedKey);
  assert.equal(calls.length, 5);
  assert.equal(calls[3].url, `${WEB_API}/groups/available`);
  assert.equal(calls[4].url, `${WEB_API}/keys/11055`);
  assert.equal(calls[4].init.method, "PUT");
  assert.deepEqual(calls[4].jsonBody, { group_id: 15 });
  assert.equal(browser.state.stops, 1);
});

test("browser sign-in refuses a placeholder account when no group is available", async () => {
  const ungroupedKey = ["sk", "magpie", "tokenfuture", "4cb2"].join("-");
  const calls = [];
  const browser = fakeBrowser();
  const plugin = createTokenFuturePlugin({
    env: {},
    launchBrowser: browser.launchBrowser,
    fetchImpl: queuedFetch(
      [
        envelope(refreshPayload()),
        envelope({
          items: [
            {
              id: 11055,
              name: "Magpie",
              key: ungroupedKey,
              status: "active",
              group_id: null,
            },
          ],
        }),
        envelope({ items: [] }),
        envelope([]),
      ],
      calls,
    ),
  });
  const started = await plugin.auth.methods[1].authorize({}, {});
  const result = await started.callback(undefined, {});
  assert.equal(result.type, "failed");
  assert.match(result.error, /分组/);
  assert.equal(calls.length, 4);
  assert.equal(
    calls.some((item) => item.init.method === "POST" && item.url.endsWith("/keys")),
    false,
  );
  assert.equal(browser.state.stops, 1);
});

test("browser sign-in surfaces the server message when reading keys fails", async () => {
  const browser = fakeBrowser();
  const plugin = createTokenFuturePlugin({
    env: {},
    launchBrowser: browser.launchBrowser,
    fetchImpl: queuedFetch([
      envelope(refreshPayload()),
      jsonResponse(403, { code: "FORBIDDEN", message: "insufficient balance" }),
    ]),
  });
  const started = await plugin.auth.methods[1].authorize({}, {});
  const result = await started.callback(undefined, {});
  assert.equal(result.type, "failed");
  assert.match(result.error, /HTTP 403/);
  assert.match(result.error, /insufficient balance/);
  assert.equal(browser.state.stops, 1);
});

test("browser sign-in failures close the window and redact tokens", async () => {
  const closedBrowser = fakeBrowser({
    waitError: new Error("登录窗口已关闭，未完成登录"),
  });
  const closedPlugin = createTokenFuturePlugin({
    env: {},
    launchBrowser: closedBrowser.launchBrowser,
  });
  const closed = await closedPlugin.auth.methods[1].authorize({}, {});
  const closedResult = await closed.callback(undefined, {});
  assert.equal(closedResult.type, "failed");
  assert.match(closedResult.error, /关闭/);
  assert.equal(closedBrowser.state.stops, 1);

  const echoedBrowser = fakeBrowser();
  const echoedPlugin = createTokenFuturePlugin({
    env: {},
    launchBrowser: echoedBrowser.launchBrowser,
    fetchImpl: queuedFetch([
      jsonResponse(401, { message: `invalid ${FAKE_REFRESH}` }),
    ]),
  });
  const echoed = await echoedPlugin.auth.methods[1].authorize({}, {});
  const echoedResult = await echoed.callback(undefined, {});
  assert.equal(echoedResult.type, "failed");
  assert.ok(!echoedResult.error.includes(FAKE_REFRESH));
  assert.equal(echoedBrowser.state.stops, 1);

  const unavailable = createTokenFuturePlugin({
    env: {},
    launchBrowser: fakeBrowser({
      launchError: new Error("未找到 Chrome / Edge / Chromium"),
    }).launchBrowser,
  });
  const failed = await unavailable.auth.methods[1].authorize({}, {});
  assert.equal(failed.type, "failed");
  assert.match(failed.error, /Chrome/);
});

test("browser sign-in helpers pick browsers, users and ranked API keys", () => {
  assert.equal(
    findLoginBrowser({
      env: { ProgramFiles: "C:\\PF", LOCALAPPDATA: "C:\\Local" },
      platform: "win32",
      homeDirectory: "C:\\Users\\tester",
      fileExists: (file) => file.endsWith("msedge.exe"),
    }),
    "C:\\PF\\Microsoft\\Edge\\Application\\msedge.exe",
  );
  assert.equal(
    findLoginBrowser({
      env: { TOKENFUTURE_BROWSER: "D:\\browsers\\chrome.exe" },
      platform: "win32",
      homeDirectory: "C:\\Users\\tester",
      fileExists: (file) => file === "D:\\browsers\\chrome.exe",
    }),
    "D:\\browsers\\chrome.exe",
  );
  assert.equal(parseLoginUser('{"id":42,"email":"x"}'), "42");
  assert.equal(parseLoginUser("not json"), "");
  assert.deepEqual(
    rankApiKeys([
      { key: "sk-inactive-key", status: "inactive" },
      { key: "sk-masked…key", status: "active" },
      { key: "sk-ungrouped-key", status: "active", group_id: null, last_used_at: "2026-12-20T00:00:00Z" },
      { key: "sk-older-key", status: "active", last_used_at: "2026-12-17T00:00:00Z" },
      { key: "sk-newer-key", status: "active", last_used_at: "2026-12-18T00:00:00Z" },
      { key: "sk-fresh-key", status: "active", created_at: "2026-12-19T00:00:00Z" },
    ]),
    ["sk-newer-key", "sk-older-key", "sk-fresh-key"],
  );
  assert.deepEqual(
    pickAvailableGroup([
      { id: 30, billing_wallet: "paid", rate_multiplier: 0.6 },
      { id: 31, billing_wallet: "gifted", rate_multiplier: 0.8 },
      { id: 15, billing_wallet: "gifted", rate_multiplier: 1 },
    ]),
    { id: 31, billing_wallet: "gifted", rate_multiplier: 0.8 },
  );
});

test("profileHasLogin detects a stored refresh token in the login profile", () => {
  const root = mkdtempSync(join(tmpdir(), "tokenfuture-login-test-"));
  try {
    const dir = join(root, "Default", "Local Storage", "leveldb");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "000003.log"), "no session yet");
    assert.equal(profileHasLogin(root), false);
    writeFileSync(join(dir, "000003.log"), "\u0001refresh_token");
    assert.equal(profileHasLogin(root), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("auth.same matches accounts by uid even when keys differ", () => {
  const plugin = createTokenFuturePlugin({ env: {} });
  assert.equal(plugin.auth.same({ key: "one", uid: "42" }, { key: "two", uid: "42" }), true);
  assert.equal(plugin.auth.same({ key: "one", uid: "42" }, { key: "two", uid: "43" }), false);
  assert.equal(plugin.auth.same({ key: "same" }, { key: "same", uid: "42" }), true);
});

test("auth.refresh rotates credentials and marks only explicit refusals as expired", async () => {
  const success = createTokenFuturePlugin({
    env: {},
    fetchImpl: queuedFetch([jsonResponse(200, refreshPayload())]),
  });
  const refreshed = await success.auth.refresh(WEB_AUTH);
  assert.equal(refreshed.access, ROTATED_ACCESS);
  assert.equal(refreshed.refresh, ROTATED_REFRESH);
  assert.equal(typeof refreshed.expires, "number");
  assert.ok(refreshed.expires > Date.now() + 3_500_000);
  assert.deepEqual(Object.keys(refreshed).sort(), [
    "access",
    "expires",
    "refresh",
  ]);

  const cases = [
    {
      response: jsonResponse(401, {
        code: 401,
        reason: "REFRESH_TOKEN_INVALID",
      }),
      expired: true,
    },
    {
      response: jsonResponse(400, { code: "INVALID_REFRESH_TOKEN" }),
      expired: true,
    },
    {
      response: jsonResponse(400, { message: "malformed request" }),
      expired: false,
    },
    {
      response: jsonResponse(429, { code: 429, message: FAKE_REFRESH }),
      expired: false,
    },
    {
      response: jsonResponse(500, { message: FAKE_ACCESS }),
      expired: false,
    },
    {
      response: new Error(`socket failed ${FAKE_REFRESH}`),
      expired: false,
    },
  ];
  for (const item of cases) {
    const plugin = createTokenFuturePlugin({
      env: {},
      fetchImpl: queuedFetch([item.response]),
    });
    await assert.rejects(
      () => plugin.auth.refresh(WEB_AUTH),
      (error) => {
        assert.equal(error.signIn === "expired", item.expired);
        assert.ok(!error.message.includes(FAKE_KEY));
        assert.ok(!error.message.includes(FAKE_ACCESS));
        assert.ok(!error.message.includes(FAKE_REFRESH));
        return true;
      },
    );
  }
});

test("auth.usage reads the account balance with the API key", async () => {
  const calls = [];
  const plugin = createTokenFuturePlugin({
    env: {},
    fetchImpl: queuedFetch(
      [jsonResponse(200, { balance: 21.67490242, isValid: true })],
      calls,
    ),
  });
  const usage = await plugin.auth.usage(async () => ({
    type: "api",
    key: FAKE_KEY,
  }));
  assert.deepEqual(usage, {
    balance: "$21.67",
    windows: [
      {
        name: "账户余额",
        unit: "USD",
        balance: 21.67490242,
        balanceText: "$21.67",
      },
    ],
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${DEFAULT_BASE}/usage`);
  assert.equal(calls[0].init.method, "GET");
  assert.equal(calls[0].init.redirect, "error");
  assert.equal(calls[0].init.headers.authorization, `Bearer ${FAKE_KEY}`);
});

test("auth.usage falls back to the web session when /usage is unavailable", async () => {
  const calls = [];
  const plugin = createTokenFuturePlugin({
    env: {},
    fetchImpl: queuedFetch(
      [
        jsonResponse(404, { message: "not found" }),
        envelope({ id: 1, balance: 1.48628993 }),
      ],
      calls,
    ),
  });
  const usage = await plugin.auth.usage(async () => WEB_AUTH);
  assert.equal(usage.balance, "$1.49");
  assert.equal(usage.windows.length, 1);
  assert.equal(usage.windows[0].name, "账户余额");
  assert.equal(usage.windows[0].balance, 1.48628993);
  assert.equal(usage.windows[0].balanceText, "$1.49");
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, `${DEFAULT_BASE}/usage`);
  assert.equal(calls[1].url, `${WEB_API}/auth/me`);
  assert.equal(calls[1].init.headers.authorization, `Bearer ${FAKE_ACCESS}`);
});

test("auth.usage renews an expired web session and reports the renewal", async () => {
  const calls = [];
  const auth = {
    type: "oauth",
    access: "stale-access-value",
    refresh: FAKE_REFRESH,
    expires: Date.now() + 3_600_000,
  };
  const store = makeAuthClient(auth);
  const plugin = createTokenFuturePlugin(
    {
      env: {},
      fetchImpl: queuedFetch(
        [
          jsonResponse(401, { code: "INVALID_TOKEN", message: "Invalid token" }),
          envelope(refreshPayload()),
          envelope({ id: 1, balance: 3 }),
        ],
        calls,
      ),
    },
    { client: store.client },
  );
  const usage = await plugin.auth.usage(async () => auth);
  assert.equal(usage.balance, "$3.00");
  assert.equal(usage.signIn, "renewed");
  assert.equal(calls.length, 3);
  assert.equal(calls[0].url, `${WEB_API}/auth/me`);
  assert.equal(calls[1].url, `${WEB_API}/auth/refresh`);
  assert.equal(calls[2].url, `${WEB_API}/auth/me`);
  assert.equal(calls[2].init.headers.authorization, `Bearer ${ROTATED_ACCESS}`);
  assert.equal(store.stored.access, ROTATED_ACCESS);
  assert.equal(store.stored.refresh, ROTATED_REFRESH);
});

test("auth.usage marks an invalid API-key-only account as expired", async () => {
  const calls = [];
  const plugin = createTokenFuturePlugin({
    env: {},
    fetchImpl: queuedFetch(
      [
        jsonResponse(401, {
          code: "INVALID_API_KEY",
          message: "Invalid API key",
        }),
      ],
      calls,
    ),
  });
  const usage = await plugin.auth.usage(async () => ({
    type: "api",
    key: FAKE_KEY,
  }));
  assert.equal(usage.signIn, "expired");
  assert.deepEqual(usage.windows, []);
  assert.ok(usage.error.length > 0);
  assert.ok(!usage.error.includes(FAKE_KEY));
  assert.equal(calls.length, 1);
});

test("auth.usage rejects missing or malformed balances safely", async () => {
  const malformed = createTokenFuturePlugin({
    env: {},
    fetchImpl: queuedFetch([
      jsonResponse(200, { balance: "not-a-number", isValid: true }),
    ]),
  });
  const bad = await malformed.auth.usage(async () => ({
    type: "api",
    key: FAKE_KEY,
  }));
  assert.deepEqual(bad.windows, []);
  assert.match(bad.error, /余额|额度/);

  const anonymous = createTokenFuturePlugin({ env: {} });
  const missing = await anonymous.auth.usage(async () => undefined);
  assert.equal(missing.signIn, "expired");
  assert.deepEqual(missing.windows, []);
});

test("usage helpers format USD balances like the TokenFuture dashboard", () => {
  assert.equal(formatUsd(21.67490242), "$21.67");
  assert.equal(formatUsd(0), "$0.00");
  assert.equal(formatUsd(-1), "");
  assert.deepEqual(usageSnapshot(1.48628993), {
    balance: "$1.49",
    windows: [
      {
        name: "账户余额",
        unit: "USD",
        balance: 1.48628993,
        balanceText: "$1.49",
      },
    ],
  });
  assert.equal(usageSnapshot("bad"), null);
});

test("auth.same merges API-key and web-session sign-ins for the same account", async () => {
  const plugin = createTokenFuturePlugin({ env: {} });
  assert.equal(
    plugin.auth.same(
      { type: "api", key: FAKE_KEY },
      { type: "oauth", key: FAKE_KEY, refresh: FAKE_REFRESH },
    ),
    true,
  );
  assert.equal(
    plugin.auth.same(
      { type: "oauth", refresh: FAKE_REFRESH },
      { type: "oauth", refresh: FAKE_REFRESH },
    ),
    true,
  );
  assert.equal(
    plugin.auth.same(
      { key: FAKE_KEY },
      { key: ["sk", "different", "0000"].join("-") },
    ),
    false,
  );
  assert.equal(plugin.auth.same({}, {}), false);
});

test("loader never sends the web access token to chat", async () => {
  const plugin = createTokenFuturePlugin({ env: {} });
  const paired = await plugin.auth.loader(async () => WEB_AUTH);
  assert.equal(paired.apiKey, FAKE_KEY);
  const webOnly = await plugin.auth.loader(async () => ({
    type: "oauth",
    access: FAKE_ACCESS,
    refresh: FAKE_REFRESH,
    expires: WEB_AUTH.expires,
  }));
  assert.deepEqual(webOnly, {});
});

test("API-key-only accounts ask for a web session instead of faking check-in", async () => {
  let fetched = false;
  const supported = await TokenFuturePlugin(
    { magpie: { checkinActionRequired: true } },
    {
      env: {},
      fetchImpl: async () => {
        fetched = true;
        return envelope({});
      },
    },
  );
  const action = await supported.auth.checkin(async () => ({
    type: "api",
    key: FAKE_KEY,
  }));
  assert.equal(action.outcome, "action_required");
  assert.match(action.message, /网页会话/);
  assert.equal(fetched, false);

  const older = createTokenFuturePlugin({ env: {} });
  const inactive = await older.auth.checkin(async () => ({
    type: "api",
    key: FAKE_KEY,
  }));
  assert.equal(inactive.outcome, "inactive");
  assert.match(inactive.message, /网页/);

  const noAuth = await older.auth.checkin(async () => {
    throw new Error("not signed in");
  });
  assert.equal(noAuth.outcome, "inactive");
});

test("check-in reports closed campaigns and existing claims", async () => {
  const closedPlugin = createTokenFuturePlugin({
    env: {},
    baseUrl: "https://relay.example/v1",
    fetchImpl: queuedFetch([
      envelope({ enabled: false, closed_message: "活动维护中" }),
    ]),
  });
  assert.deepEqual(
    await closedPlugin.auth.checkin(async () => WEB_AUTH),
    { outcome: "inactive", message: "活动维护中" },
  );

  const calls = [];
  const donePlugin = createTokenFuturePlugin({
    env: {},
    fetchImpl: queuedFetch(
      [
        envelope({
          enabled: true,
          checked_in: true,
          completed_streak_days: 4,
          server_date: "2026-12-18",
        }),
      ],
      calls,
    ),
  });
  const done = await donePlugin.auth.checkin(async () => WEB_AUTH);
  assert.deepEqual(done, {
    outcome: "done",
    streak: 4,
    until: "2026-12-18T16:00:00.000Z",
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${WEB_API}/user/checkin`);
  assert.equal(calls[0].init.method, "GET");
  assert.equal(calls[0].init.headers.authorization, `Bearer ${FAKE_ACCESS}`);
  assert.equal(calls[0].init.redirect, "error");
});

test("check-in claims reward and derives the streak", async () => {
  const calls = [];
  const plugin = createTokenFuturePlugin({
    env: {},
    fetchImpl: queuedFetch(
      [
        envelope({
          enabled: true,
          checked_in: false,
          completed_streak_days: 2,
          streak_day: 3,
          next_reward_amount: 0.1,
          server_date: "2026-12-18",
        }),
        envelope({
          already_checked_in: false,
          record: { amount: 0.1 },
        }),
      ],
      calls,
    ),
  });
  const result = await plugin.auth.checkin(async () => WEB_AUTH);
  assert.deepEqual(result, {
    outcome: "claimed",
    message: "TokenFuture 今日签到成功",
    credit: 0.1,
    streak: 3,
    until: "2026-12-18T16:00:00.000Z",
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, `${WEB_API}/user/checkin`);
  assert.equal(calls[1].init.method, "POST");
  assert.equal(calls[1].init.headers.authorization, `Bearer ${FAKE_ACCESS}`);
  assert.match(calls[1].init.headers["content-type"], /application\/json/);
  assert.deepEqual(calls[1].jsonBody, {});
});

test("check-in treats an already-claimed POST as done", async () => {
  const plugin = createTokenFuturePlugin({
    env: {},
    fetchImpl: queuedFetch([
      envelope({
        enabled: true,
        checked_in: false,
        streak_day: 5,
        server_date: "2026-12-18",
      }),
      envelope({ already_checked_in: true, record: { amount: 0 } }),
    ]),
  });
  const result = await plugin.auth.checkin(async () => WEB_AUTH);
  assert.equal(result.outcome, "done");
  assert.equal(result.streak, 5);
  assert.equal(result.credit, undefined);
});

test("check-in refreshes on 401, persists rotated tokens, and retries once", async () => {
  const calls = [];
  const authClient = makeAuthClient(WEB_AUTH);
  const plugin = createTokenFuturePlugin({
    env: {},
    client: authClient.client,
    fetchImpl: queuedFetch(
      [
        jsonResponse(401, { code: "INVALID_TOKEN" }),
        envelope(refreshPayload()),
        envelope({
          enabled: true,
          checked_in: true,
          completed_streak_days: 1,
          server_date: "2026-12-18",
        }),
      ],
      calls,
    ),
  });

  const result = await plugin.auth.checkin(async () => WEB_AUTH);
  assert.equal(result.outcome, "done");
  assert.equal(result.signIn, "renewed");
  assert.equal(authClient.lockOptions.path.id, "tokenfuture");
  assert.deepEqual(authClient.events, ["lock", "set"]);
  assert.equal(authClient.setBody.type, "oauth");
  assert.equal(authClient.setBody.key, FAKE_KEY);
  assert.equal(authClient.setBody.access, ROTATED_ACCESS);
  assert.equal(authClient.setBody.refresh, ROTATED_REFRESH);
  assert.ok(authClient.setBody.expires > Date.now() + 3_500_000);
  assert.deepEqual(
    calls.map((call) => `${call.init.method} ${call.url}`),
    [
      `GET ${WEB_API}/user/checkin`,
      `POST ${WEB_API}/auth/refresh`,
      `GET ${WEB_API}/user/checkin`,
    ],
  );
  assert.equal(
    calls[2].init.headers.authorization,
    `Bearer ${ROTATED_ACCESS}`,
  );
});

test("check-in reuses a token another host already renewed under the lock", async () => {
  const calls = [];
  const newer = {
    ...WEB_AUTH,
    access: ROTATED_ACCESS,
    refresh: ROTATED_REFRESH,
  };
  const authClient = makeAuthClient(newer);
  const plugin = createTokenFuturePlugin({
    env: {},
    client: authClient.client,
    fetchImpl: queuedFetch(
      [
        jsonResponse(401, { code: "INVALID_TOKEN" }),
        envelope({
          enabled: true,
          checked_in: true,
          completed_streak_days: 2,
          server_date: "2026-12-18",
        }),
      ],
      calls,
    ),
  });
  const result = await plugin.auth.checkin(async () => WEB_AUTH);
  assert.equal(result.outcome, "done");
  assert.equal(result.signIn, "renewed");
  assert.deepEqual(authClient.events, ["lock"]);
  assert.equal(authClient.setBody, undefined);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].init.headers.authorization, `Bearer ${ROTATED_ACCESS}`);
});

test("check-in retries saving a rotated token and expires only if saving keeps failing", async () => {
  const succeeding = makeAuthClient(WEB_AUTH);
  let attempts = 0;
  const originalSet = succeeding.client.auth.set;
  succeeding.client.auth.set = async (options) => {
    attempts += 1;
    if (attempts < 3) throw new Error("file busy");
    return originalSet(options);
  };
  const recovered = createTokenFuturePlugin({
    env: {},
    client: succeeding.client,
    fetchImpl: queuedFetch([
      jsonResponse(401, { code: "INVALID_TOKEN" }),
      envelope(refreshPayload()),
      envelope({
        enabled: true,
        checked_in: true,
        completed_streak_days: 1,
        server_date: "2026-12-18",
      }),
    ]),
  });
  const recoveredResult = await recovered.auth.checkin(async () => WEB_AUTH);
  assert.equal(recoveredResult.outcome, "done");
  assert.equal(recoveredResult.signIn, "renewed");
  assert.equal(attempts, 3);
  assert.equal(succeeding.setBody.refresh, ROTATED_REFRESH);

  const failing = makeAuthClient(WEB_AUTH);
  failing.client.auth.set = async () => {
    throw new Error("disk full");
  };
  const calls = [];
  const lost = createTokenFuturePlugin({
    env: {},
    client: failing.client,
    fetchImpl: queuedFetch(
      [
        jsonResponse(401, { code: "INVALID_TOKEN" }),
        envelope(refreshPayload()),
      ],
      calls,
    ),
  });
  const lostResult = await lost.auth.checkin(async () => WEB_AUTH);
  assert.equal(lostResult.outcome, "failed");
  assert.equal(lostResult.signIn, "expired");
  assert.equal(calls.length, 2);
});

test("check-in does not consume a refresh token when the host cannot persist it", async () => {
  const calls = [];
  const plugin = createTokenFuturePlugin({
    env: {},
    fetchImpl: queuedFetch(
      [jsonResponse(401, { code: "INVALID_TOKEN" })],
      calls,
    ),
  });
  const result = await plugin.auth.checkin(async () => WEB_AUTH);
  assert.equal(result.outcome, "failed");
  assert.notEqual(result.signIn, "expired");
  assert.equal(calls.length, 1);
});

test("check-in refreshes before a 401 retry on POST", async () => {
  const calls = [];
  const authClient = makeAuthClient(WEB_AUTH);
  const plugin = createTokenFuturePlugin({
    env: {},
    client: authClient.client,
    fetchImpl: queuedFetch(
      [
        envelope({
          enabled: true,
          checked_in: false,
          streak_day: 1,
          server_date: "2026-12-18",
        }),
        jsonResponse(401, { code: "INVALID_TOKEN" }),
        envelope(refreshPayload()),
        envelope({
          already_checked_in: false,
          record: { amount: 0.25 },
        }),
      ],
      calls,
    ),
  });

  const result = await plugin.auth.checkin(async () => WEB_AUTH);
  assert.equal(result.outcome, "claimed");
  assert.equal(result.credit, 0.25);
  assert.equal(result.streak, 1);
  assert.equal(result.signIn, "renewed");
  assert.equal(calls.length, 4);
  assert.equal(calls[3].init.headers.authorization, `Bearer ${ROTATED_ACCESS}`);
});

test("check-in marks rejected refresh as expired without leaking credentials", async () => {
  let setCalled = false;
  const authClient = makeAuthClient(WEB_AUTH);
  authClient.client.auth.set = async () => {
    setCalled = true;
    return { data: true };
  };
  const plugin = createTokenFuturePlugin({
    env: {},
    client: authClient.client,
    fetchImpl: queuedFetch([
      jsonResponse(401, {
        code: "INVALID_TOKEN",
        message: `bad ${FAKE_ACCESS}`,
      }),
      jsonResponse(401, {
        code: 401,
        reason: "REFRESH_TOKEN_INVALID",
        message: `bad ${FAKE_REFRESH}`,
      }),
    ]),
  });
  const result = await plugin.auth.checkin(async () => WEB_AUTH);
  assert.equal(result.outcome, "failed");
  assert.equal(result.signIn, "expired");
  assert.equal(setCalled, false);
  assert.ok(!result.message.includes(FAKE_KEY));
  assert.ok(!result.message.includes(FAKE_ACCESS));
  assert.ok(!result.message.includes(FAKE_REFRESH));
});

test("transient refresh and check-in failures keep sign-in state", async () => {
  const failures = [
    {
      responses: [
        jsonResponse(401, { code: "INVALID_TOKEN" }),
        new Error(`network ${FAKE_REFRESH}`),
      ],
    },
    {
      responses: [
        jsonResponse(429, { code: 429, message: FAKE_ACCESS }),
      ],
    },
    {
      responses: [
        jsonResponse(500, { code: 500, message: FAKE_REFRESH }),
      ],
    },
    {
      responses: [new Error(`socket ${FAKE_ACCESS}`)],
    },
  ];
  for (const item of failures) {
    const authClient = makeAuthClient(WEB_AUTH);
    const plugin = createTokenFuturePlugin({
      env: {},
      client: authClient.client,
      fetchImpl: queuedFetch(item.responses),
    });
    const result = await plugin.auth.checkin(async () => WEB_AUTH);
    assert.equal(result.outcome, "failed");
    assert.notEqual(result.signIn, "expired");
    assert.equal(authClient.setBody, undefined);
    assert.ok(!result.message.includes(FAKE_KEY));
    assert.ok(!result.message.includes(FAKE_ACCESS));
    assert.ok(!result.message.includes(FAKE_REFRESH));
  }
});

test("malformed check-in responses fail instead of claiming success", async () => {
  const malformed = [
    [
      {
        ok: true,
        status: 200,
        async json() {
          throw new Error("bad json");
        },
      },
    ],
    [envelope({ enabled: true, checked_in: false }), envelope({})],
    [
      envelope({ enabled: true, checked_in: false }),
      envelope({ already_checked_in: false }),
    ],
    [
      envelope({ enabled: true, checked_in: false }),
      envelope({ already_checked_in: false, record: null }),
    ],
    [
      envelope({ enabled: true, checked_in: false }),
      envelope({ already_checked_in: false, record: "invalid" }),
    ],
    [envelope({ enabled: true })],
  ];
  for (const [index, responses] of malformed.entries()) {
    const calls = [];
    const plugin = createTokenFuturePlugin({
      env: {},
      fetchImpl: queuedFetch(responses, calls),
    });
    const result = await plugin.auth.checkin(async () => WEB_AUTH);
    assert.equal(result.outcome, "failed");
    if (index === malformed.length - 1) assert.equal(calls.length, 1);
  }
});

test("redaction covers raw and embedded credentials", () => {
  const text = [
    `Bearer ${FAKE_ACCESS}`,
    JSON.stringify({
      api_key: FAKE_KEY,
      refresh_token: FAKE_REFRESH,
    }),
  ].join(" ");
  const cleaned = redact(text, FAKE_KEY, FAKE_ACCESS, FAKE_REFRESH);
  assert.ok(!cleaned.includes(FAKE_KEY));
  assert.ok(!cleaned.includes(FAKE_ACCESS));
  assert.ok(!cleaned.includes(FAKE_REFRESH));
  assert.match(cleaned, /\[redacted\]/);
  assert.equal(cleanToken(' "quoted-token" '), "quoted-token");
});
