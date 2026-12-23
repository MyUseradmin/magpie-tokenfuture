import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  X_PROMO_ACTIONS,
  REPLY_BOX_SELECTOR,
  _test as xPromoInternals,
  automationBrowserArgs,
  createXPromoAutomation,
  createXPromoTool,
  findXBrowser,
  loadTokenFutureAccounts,
  nextXPromoRunAt,
  replyComposeUrl,
  resolveXPromoPaths,
  startXPromoPanelServer,
  summarizeAccounts,
  usernameDigest,
} from "../src/x-promo.mjs";
import { createTokenFuturePlugin } from "../index.mjs";

function withTempDir(fn) {
  const directory = mkdtempSync(join(tmpdir(), "tokenfuture-x-promo-test-"));
  return Promise.resolve()
    .then(() => fn(directory))
    .finally(() => rmSync(directory, { recursive: true, force: true }));
}

function fixture(directory) {
  const paths = resolveXPromoPaths({
    magpieDir: join(directory, "magpie"),
    dataDir: join(directory, "data"),
    tmpDir: join(directory, "tmp"),
  });
  mkdirSync(paths.configRoot, { recursive: true });
  mkdirSync(paths.dataRoot, { recursive: true });
  writeFileSync(
    paths.authFile,
    JSON.stringify({
      tokenfuture: {
        type: "oauth",
        access: "token-main",
        refresh: "refresh-main",
        uid: 9781,
        accountId: "tf-aaaa1111",
      },
      "tokenfuture#second": {
        type: "oauth",
        access: "token-second",
        refresh: "refresh-second",
        uid: 10075,
        accountId: "tf-bbbb2222",
      },
      other: {
        type: "oauth",
        access: "other-token",
        uid: 1,
      },
    }),
  );
  return paths;
}

function fakeFetch() {
  return async (url, options = {}) => {
    const auth = String(options.headers?.authorization || "");
    if (String(url).endsWith("/auth/me")) {
      const second = auth.includes("token-second");
      return new Response(
        JSON.stringify({
          code: 0,
          data: {
            id: second ? 10075 : 9781,
            username: second ? "user-private-second" : "user-private-main",
            balance: second ? 3.25 : 24.5,
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (String(url).endsWith("/announcements")) {
      return new Response(
        JSON.stringify({
          code: 0,
          data: [
            {
              title: "评论区留下平台用户名领取免费额度",
              content: "https://x.com/example/status/123456789",
              created_at: "2026-12-21T14:00:00+08:00",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (String(url).endsWith("/usage")) {
      return new Response(
        JSON.stringify({ balance: 24.5, isValid: true, daily_usage: [] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    throw new Error(`unexpected fetch: ${url}`);
  };
}

test("tokenfuture auth records are filtered without exposing other providers", () => {
  const accounts = loadTokenFutureAccounts({
    tokenfuture: { type: "oauth", access: "one", uid: 1 },
    "tokenfuture#b": { type: "api", access: "two", uid: 2 },
    other: { type: "oauth", access: "three", uid: 3 },
  });
  assert.equal(accounts.length, 1);
  assert.equal(accounts[0].uid, 1);
});

test("x-promo paths stay inside the supplied Magpie and data directories", () => {
  const paths = resolveXPromoPaths({
    magpieDir: "D:\\friend\\.config\\magpie",
    dataDir: "D:\\friend\\.config\\magpie\\plugin-data\\tokenfuture-x-promo",
    tmpDir: "D:\\friend\\.tmp",
  });
  assert.equal(paths.authFile, "D:\\friend\\.config\\magpie\\plugin-auth.json");
  assert.equal(paths.stateFile, "D:\\friend\\.config\\magpie\\plugin-data\\tokenfuture-x-promo\\x-promo.json");
  assert.equal(paths.profileDir, "D:\\friend\\.config\\magpie\\plugin-data\\tokenfuture-x-promo\\x-profile");
  assert.equal(paths.tmpRoot, "D:\\friend\\.tmp");
});

test("account summaries recommend the highest balance without exposing full usernames", () => {
  const summary = summarizeAccounts(
    [
      { uid: 1, accountId: "tf-aaaa1111", username: "user-private-one", balance: 2 },
      { uid: 2, accountId: "tf-bbbb2222", username: "user-private-two", balance: 25 },
    ],
    "1",
  );
  const text = JSON.stringify(summary);
  assert.equal(summary.accounts[0].recommended, true);
  assert.equal(summary.accounts[0].id, "2");
  assert.equal(summary.selected, "1");
  assert.equal(text.includes("user-private"), false);
});

test("Windows X browser discovery prefers Microsoft Edge", () => {
  const found = findXBrowser({
    env: {
      ProgramFiles: "C:\\PF",
      "ProgramFiles(x86)": "C:\\PF86",
      LOCALAPPDATA: "C:\\Local",
    },
    platform: "win32",
    homeDirectory: "C:\\Users\\friend",
    fileExists: () => true,
  });
  assert.match(found, /msedge\.exe$/i);
});

test("reply composer selector covers the Chinese contenteditable X UI", () => {
  assert.match(REPLY_BOX_SELECTOR, /contenteditable="true"/);
  assert.match(REPLY_BOX_SELECTOR, /发表您的回复/);
  assert.match(REPLY_BOX_SELECTOR, /tweetTextarea_0/);
});

test("reply composer URL targets the current tweet", () => {
  assert.equal(
    replyComposeUrl("2135257737327964313"),
    "https://x.com/compose/post?in_reply_to=2135257737327964313",
  );
});

test("automation browser uses a headed offscreen dedicated profile", () => {
  const args = automationBrowserArgs(
    "D:\\profile",
    "https://x.com/example/status/1",
    "http://127.0.0.1:7890",
    9333,
  );
  assert.ok(args.includes("--user-data-dir=D:\\profile"));
  assert.ok(args.includes("--remote-debugging-port=9333"));
  assert.ok(args.includes("--window-position=-32000,-32000"));
  assert.ok(args.includes("--disable-blink-features=AutomationControlled"));
  assert.equal(args.includes("--headless=new"), false);
  assert.equal(args.some((value) => value.startsWith("--user-agent=")), false);
});

test("Playwright headless uses a real browser UA, installed browser and proxy", () => {
  const userAgent = xPromoInternals.playwrightHeadlessUserAgent(
    "159.0.4402.78",
    "win32",
  );
  assert.equal(
    userAgent,
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.4402.78 Safari/537.36",
  );
  assert.doesNotMatch(userAgent, /Headless/);

  const options = xPromoInternals.playwrightBrowserOptions(
    "D:\\Edge\\msedge.exe",
    "http://127.0.0.1:7890",
    userAgent,
  );
  assert.equal(options.headless, true);
  assert.equal(options.executablePath, "D:\\Edge\\msedge.exe");
  assert.deepEqual(options.proxy, { server: "http://127.0.0.1:7890" });
  assert.ok(options.args.includes("--disable-blink-features=AutomationControlled"));
  assert.equal(options.userAgent, userAgent);
});

test("Playwright CDP adapter maps evaluation, navigation and text input", async () => {
  const calls = [];
  const page = {
    async evaluate(expression) {
      calls.push(["evaluate", expression]);
      return "ok";
    },
    async goto(url, options) {
      calls.push(["goto", url, options.waitUntil]);
    },
    async reload(options) {
      calls.push(["reload", options.waitUntil]);
    },
    keyboard: {
      async insertText(text) {
        calls.push(["insertText", text]);
      },
    },
  };
  const context = {
    async close() {
      calls.push(["close"]);
    },
  };
  const cdp = xPromoInternals.createPlaywrightCdp(page, context, 5000);
  const result = await cdp.send("Runtime.evaluate", {
    expression: "1 + 1",
    returnByValue: true,
  });
  await cdp.send("Page.navigate", { url: "https://x.com/home" });
  await cdp.send("Page.reload");
  await cdp.send("Input.insertText", { text: "reply" });
  await cdp.close();

  assert.equal(result.result.value, "ok");
  assert.deepEqual(calls, [
    ["evaluate", "1 + 1"],
    ["goto", "https://x.com/home", "commit"],
    ["reload", "commit"],
    ["insertText", "reply"],
    ["close"],
  ]);
});

test("Playwright loader returns null when playwright-core is unavailable", async () => {
  const missing = await xPromoInternals.loadPlaywrightChromium(async () => {
    throw new Error("missing");
  });
  assert.equal(missing, null);
  const fakeChromium = { launchPersistentContext() {} };
  const found = await xPromoInternals.loadPlaywrightChromium(async () => ({
    chromium: fakeChromium,
  }));
  assert.equal(found, fakeChromium);
});

test("x-promo tool requires explicit account selection and persists it", async () => {
  await withTempDir(async (directory) => {
    const paths = fixture(directory);
    const tool = createXPromoTool({
      paths,
      fetchImpl: fakeFetch(),
      platform: "win32",
      env: {},
      homeDirectory: directory,
      launchLogin: async () => ({ opened: true }),
    });
    assert.deepEqual(tool.args.properties.action.enum, X_PROMO_ACTIONS);
    const accounts = await tool.execute({ action: "accounts" });
    assert.equal(accounts.selected, null);
    assert.equal(accounts.accounts[0].id, "9781");
    const selected = await tool.execute({ action: "select", account: "10075" });
    assert.equal(selected.selected, "10075");
    const state = JSON.parse(readFileSync(paths.stateFile, "utf8"));
    assert.equal(state.selectedAccountId, "10075");
  });
});

test("check skips an activity already handled by the selected TokenFuture account", async () => {
  await withTempDir(async (directory) => {
    const paths = fixture(directory);
    mkdirSync(paths.dataRoot, { recursive: true });
    writeFileSync(
      paths.stateFile,
      JSON.stringify({
        selectedAccountId: "9781",
        tweets: {
          123456789: {
            9781: {
              usernameHash: usernameDigest("user-private-main"),
              status: "already-present",
              at: "2026-12-21T06:00:00.000Z",
              url: "https://x.com/example/status/123456789",
            },
          },
        },
      }),
    );
    const tool = createXPromoTool({
      paths,
      fetchImpl: fakeFetch(),
      platform: "win32",
      env: {},
      homeDirectory: directory,
      launchLogin: async () => ({ opened: true }),
    });
    const result = await tool.execute({ action: "check" });
    assert.equal(result.outcome, "skipped");
    assert.equal(result.accountId, "9781");
    assert.equal(result.tweetId, "123456789");
  });
});

test("login_x launches with the persistent dedicated profile", async () => {
  await withTempDir(async (directory) => {
    const paths = fixture(directory);
    let launched = null;
    const tool = createXPromoTool({
      paths,
      fetchImpl: fakeFetch(),
      platform: "win32",
      env: {},
      homeDirectory: directory,
      browserPath: "C:\\Edge\\msedge.exe",
      launchLogin: async (args) => {
        launched = args;
        return { opened: true };
      },
    });
    const result = await tool.execute({ action: "login_x" });
    assert.equal(result.opened, true);
    assert.equal(launched.browserPath, "C:\\Edge\\msedge.exe");
    assert.equal(launched.profileDir, paths.profileDir);
  });
});

test("background automation skips until an account and X profile are ready", async () => {
  await withTempDir(async (directory) => {
    const paths = fixture(directory);
    let calls = 0;
    const automation = createXPromoAutomation({
      paths,
      tool: {
        execute: async () => {
          calls += 1;
          return { outcome: "commented" };
        },
      },
    });
    const noAccount = await automation.runOnce();
    assert.equal(noAccount.outcome, "ignored");
    assert.equal(noAccount.reason, "no-account");
    assert.equal(calls, 0);
    mkdirSync(paths.dataRoot, { recursive: true });
    writeFileSync(
      paths.stateFile,
      JSON.stringify({ selectedAccountId: "9781", tweets: {} }),
    );
    const noProfile = await automation.runOnce();
    assert.equal(noProfile.outcome, "ignored");
    assert.equal(noProfile.reason, "x-not-signed-in");
    assert.equal(calls, 0);
    mkdirSync(paths.profileDir, { recursive: true });
    const ran = await automation.runOnce();
    assert.equal(ran.outcome, "commented");
    assert.equal(calls, 1);
    assert.equal(automation.status().lastOutcome, "commented");
  });
});

test("background automation can be disabled and records command failures", async () => {
  await withTempDir(async (directory) => {
    const paths = fixture(directory);
    mkdirSync(paths.dataRoot, { recursive: true });
    mkdirSync(paths.profileDir, { recursive: true });
    writeFileSync(
      paths.stateFile,
      JSON.stringify({ selectedAccountId: "9781", tweets: {} }),
    );
    const disabled = createXPromoAutomation({
      paths,
      enabled: false,
      tool: { execute: async () => ({ outcome: "commented" }) },
    });
    assert.equal((await disabled.runOnce()).reason, "disabled");

    const failed = createXPromoAutomation({
      paths,
      tool: {
        execute: async () => {
          throw new Error("X 登录已失效");
        },
      },
    });
    const result = await failed.runOnce();
    assert.equal(result.outcome, "error");
    assert.match(failed.status().lastError, /X 登录已失效/);
  });
});

test("daily X promo schedule resolves the next 15:30 run", () => {
  const before = nextXPromoRunAt(
    "15:30",
    new Date(2026, 11, 21, 15, 0, 0),
  );
  assert.equal(before.getDate(), 21);
  assert.equal(before.getHours(), 15);
  assert.equal(before.getMinutes(), 30);
  const after = nextXPromoRunAt(
    "15:30",
    new Date(2026, 11, 21, 15, 31, 0),
  );
  assert.equal(after.getDate(), 22);
  assert.equal(after.getHours(), 15);
  assert.equal(after.getMinutes(), 30);
});

test("background automation uses one daily timer instead of interval polling", async () => {
  await withTempDir(async (directory) => {
    const paths = fixture(directory);
    let timeoutCalls = 0;
    let intervalCalls = 0;
    let scheduledDelay = null;
    const automation = createXPromoAutomation({
      paths,
      tool: { execute: async () => ({ outcome: "skipped" }) },
      scheduleAt: "15:30",
      now: () => new Date(2026, 11, 21, 15, 0, 0),
      setTimeoutImpl: (_callback, delay) => {
        timeoutCalls += 1;
        scheduledDelay = delay;
        return { unref() {} };
      },
      setIntervalImpl: () => {
        intervalCalls += 1;
        return { unref() {} };
      },
      clearTimeoutImpl: () => {},
      clearIntervalImpl: () => {},
    });
    automation.start();
    assert.equal(timeoutCalls, 1);
    assert.equal(intervalCalls, 0);
    assert.equal(scheduledDelay, 30 * 60 * 1000);
    assert.equal(new Date(automation.status().nextRunAt).getMinutes(), 30);
    automation.stop();
  });
});

test("no activity at 15:30 retries at 16:30 and 17:30, then waits for tomorrow", async () => {
  await withTempDir(async (directory) => {
    const paths = fixture(directory);
    mkdirSync(paths.dataRoot, { recursive: true });
    mkdirSync(paths.profileDir, { recursive: true });
    writeFileSync(
      paths.stateFile,
      JSON.stringify({ selectedAccountId: "9781", tweets: {} }),
    );
    let current = new Date(2026, 11, 21, 15, 29, 0);
    let callback = null;
    const delays = [];
    let calls = 0;
    const automation = createXPromoAutomation({
      paths,
      tool: {
        execute: async () => {
          calls += 1;
          return { outcome: "none" };
        },
      },
      scheduleAt: "15:30",
      now: () => new Date(current),
      setTimeoutImpl: (run, delay) => {
        delays.push(delay);
        callback = run;
        return { unref() {} };
      },
      clearTimeoutImpl: () => {},
    });
    automation.start();
    assert.equal(delays[0], 60 * 1000);
    current = new Date(2026, 11, 21, 15, 30, 0);
    callback();
    await new Promise((done) => setTimeout(done, 20));
    assert.equal(calls, 1);
    assert.equal(delays[1], 60 * 60 * 1000);
    current = new Date(2026, 11, 21, 16, 30, 0);
    callback();
    await new Promise((done) => setTimeout(done, 20));
    assert.equal(calls, 2);
    assert.equal(delays[2], 60 * 60 * 1000);
    current = new Date(2026, 11, 21, 17, 30, 0);
    callback();
    await new Promise((done) => setTimeout(done, 20));
    assert.equal(calls, 3);
    assert.equal(delays[3], 22 * 60 * 60 * 1000);
    automation.stop();
  });
});

test("today's already-handled promo stops retries, but an old handled promo allows them", async () => {
  for (const [createdAt, expectedDelay] of [
    ["2026-12-21T14:00:00+08:00", 24 * 60 * 60 * 1000],
    ["2026-12-20T14:00:00+08:00", 60 * 60 * 1000],
  ]) {
    await withTempDir(async (directory) => {
      const paths = fixture(directory);
      mkdirSync(paths.dataRoot, { recursive: true });
      mkdirSync(paths.profileDir, { recursive: true });
      writeFileSync(
        paths.stateFile,
        JSON.stringify({ selectedAccountId: "9781", tweets: {} }),
      );
      let current = new Date(2026, 11, 21, 15, 29, 0);
      const delays = [];
      let callback = null;
      const automation = createXPromoAutomation({
        paths,
        tool: {
          execute: async () => ({
            outcome: "skipped",
            promoCreatedAt: createdAt,
          }),
        },
        scheduleAt: "15:30",
        now: () => new Date(current),
        setTimeoutImpl: (run, delay) => {
          delays.push(delay);
          callback = run;
          return { unref() {} };
        },
        clearTimeoutImpl: () => {},
      });
      automation.start();
      current = new Date(2026, 11, 21, 15, 30, 0);
      callback();
      await new Promise((done) => setTimeout(done, 20));
      assert.equal(delays[1], expectedDelay);
      automation.stop();
    });
  }
});

test("provider panel service exposes status and gated actions on localhost", async () => {
  const calls = [];
  const server = await startXPromoPanelServer({
    port: 0,
    tool: {
      execute: async (args) => {
        calls.push(args);
        if (args.action === "status") {
          return {
            selectedAccountId: "9781",
            accounts: {
              selected: "9781",
              accounts: [{ id: "9781", balance: 24.5, label: "余额 $24.50", selected: true }],
            },
            auto: { enabled: true, scheduleAt: "15:30" },
          };
        }
        return { selected: String(args.account || "") };
      },
    },
  });
  try {
    const base = `http://127.0.0.1:${server.port}`;
    const app = await fetch(`${base}/`);
    assert.equal(app.status, 200);
    assert.match(app.headers.get("content-type") || "", /^text\/html/i);
    assert.match(app.headers.get("content-security-policy") || "", /connect-src/);
    assert.match(await app.text(), /x-promo\.js/);
    const script = await fetch(`${base}/x-promo.js`);
    assert.equal(script.status, 200);
    assert.match(script.headers.get("content-type") || "", /javascript/i);
    const style = await fetch(`${base}/x-promo.css`);
    assert.equal(style.status, 200);
    assert.match(style.headers.get("content-type") || "", /text\/css/i);
    const status = await fetch(`${base}/status`);
    assert.equal(status.status, 200);
    assert.equal((await status.json()).selectedAccountId, "9781");
    const selected = await fetch(`${base}/action`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "null" },
      body: JSON.stringify({ action: "select", account: "9781" }),
    });
    assert.equal(selected.status, 200);
    assert.deepEqual(calls[1], { action: "select", account: "9781" });
    const rejected = await fetch(`${base}/action`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example" },
      body: JSON.stringify({ action: "run" }),
    });
    assert.equal(rejected.status, 403);
  } finally {
    await server.close();
  }
});

test("plugin manifest embeds the panel in the provider editor", () => {
  const manifest = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );
  assert.equal(manifest.magpie.panels?.[0]?.slot, "provider");
  assert.equal(manifest.magpie.panels?.[0]?.file, "panel/x-promo.html");
  assert.equal(manifest.magpie.page?.service?.port, 3477);
  const bootstrap = readFileSync(
    new URL("../panel/bootstrap.js", import.meta.url),
    "utf8",
  );
  const shell = readFileSync(
    new URL("../panel/x-promo.html", import.meta.url),
    "utf8",
  );
  assert.match(shell, /bootstrap\.js/);
  assert.doesNotMatch(shell, /type="module"/);
  assert.match(bootstrap, /location\.replace/);
});

test("account cards expose a selectable X promo action that persists the choice", async () => {
  await withTempDir(async (directory) => {
    const paths = fixture(directory);
    const auth = {
      type: "oauth",
      key: "sk-test",
      access: "token-main",
      refresh: "refresh-main",
      uid: 9781,
      accountId: "tf-aaaa1111",
    };
    const plugin = createTokenFuturePlugin(
      {
        magpieConfigDir: paths.configRoot,
        xPromoDataDir: paths.dataRoot,
        xPromoTmpDir: paths.tmpRoot,
        env: {},
        fetchImpl: fakeFetch(),
        xPromoLaunchLogin: async () => ({ opened: true }),
      },
      {},
    );
    assert.equal(typeof plugin.auth.action, "function");
    const before = await plugin.auth.usage(async () => auth);
    assert.deepEqual(before.actions.map((action) => action.id), ["x-promo-select"]);
    assert.equal(before.actions[0].id, "x-promo-select");
    assert.equal(before.actions[0].label, "设为 X 评论账号");
    const result = await plugin.auth.action(async () => auth, {}, {
      id: "x-promo-select",
    });
    assert.match(result.message, /已设为 X 评论账号/);
    const state = JSON.parse(readFileSync(paths.stateFile, "utf8"));
    assert.equal(state.selectedAccountId, "9781");
    const after = await plugin.auth.usage(async () => auth);
    assert.deepEqual(after.actions.map((action) => action.id), [
      "x-promo-select",
      "x-promo-login",
      "x-promo-check",
      "x-promo-run",
    ]);
    assert.equal(after.actions[0].label, "已选为 X 评论账号");
    assert.match(after.actions[3].confirm, /发表评论/);
    const login = await plugin.auth.action(async () => auth, {}, {
      id: "x-promo-login",
    });
    assert.match(login.message, /Edge/);
  });
});
