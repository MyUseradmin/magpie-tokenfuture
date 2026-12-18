import test from "node:test";
import assert from "node:assert/strict";

import TokenFutureDefault, {
  createTokenFuturePlugin,
  TokenFutureAuthPlugin,
  _test,
} from "../index.mjs";

const TokenFuturePlugin = TokenFutureDefault;

const {
  DEFAULT_BASE,
  FELL_BACK,
  FELL_BACK_WHY,
  FALLBACK_IDS,
  normalizeBase,
  resolveBase,
  nameFromId,
  fallbackModels,
} = _test;

const FAKE_KEY = ["sk", "test", "tokenfuture", "0000"].join("-");

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return body;
    },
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
  assert.equal(Object.keys(provider.models).length, FALLBACK_IDS.length);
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

test("auth metadata exposes one api method", async () => {
  const plugin = createTokenFuturePlugin({ env: {} });
  assert.equal(plugin.auth.provider, "tokenfuture");
  assert.equal(plugin.auth.methods.length, 1);
  assert.equal(plugin.auth.methods[0].type, "api");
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
});
