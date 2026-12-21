import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PANEL_REGISTRY = Symbol.for("magpie-tokenfuture.x-promo-panel");
const ALLOWED_ACTIONS = new Set(["accounts", "select", "login_x", "check", "run"]);
const MAX_BODY_BYTES = 64 * 1024;
const PANEL_DIR = fileURLToPath(new URL("../panel/", import.meta.url));

function localHost(host) {
  return /^(?:127\.0\.0\.1|localhost):\d+$/i.test(String(host || ""));
}

function allowedOrigin(origin, port) {
  if (!origin) return true;
  if (origin === "null") return true;
  return [
    `http://127.0.0.1:${port}`,
    `http://localhost:${port}`,
  ].includes(origin);
}

function sendJson(response, status, body, origin) {
  const headers = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  };
  if (origin) {
    headers["access-control-allow-origin"] = origin;
    headers.vary = "Origin";
  }
  response.writeHead(status, headers);
  response.end(JSON.stringify(body));
}

function sendFile(response, name, contentType, headers = {}) {
  response.writeHead(200, {
    "content-type": contentType,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    ...headers,
  });
  response.end(readFileSync(`${PANEL_DIR}${name}`));
}

function appCsp(host) {
  const origin = `http://${host}`;
  return [
    "default-src 'none'",
    `script-src 'self' ${origin}`,
    `style-src 'self' ${origin} 'unsafe-inline'`,
    `connect-src 'self' ${origin} ws://${host}`,
    "img-src 'self' data:",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("请求过大"));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}

export async function startXPromoPanelServer({
  tool,
  port = 3477,
  logger = () => {},
} = {}) {
  if (typeof tool?.execute !== "function") {
    throw new Error("X 评论面板缺少工具");
  }
  const wantedPort = Number(port);
  if (!Number.isInteger(wantedPort) || wantedPort < 0 || wantedPort > 65535) {
    throw new Error(`X 评论面板端口无效：${port}`);
  }
  const registry = (globalThis[PANEL_REGISTRY] ??= new Map());
  const pendingRegistrySymbol = Symbol.for("magpie-tokenfuture.x-promo-panel-pending");
  const pendingRegistry = (globalThis[pendingRegistrySymbol] ??= new Map());
  if (wantedPort > 0 && pendingRegistry.has(wantedPort)) {
    return pendingRegistry.get(wantedPort);
  }
  const startPromise = (async () => {
  if (wantedPort > 0 && registry.has(wantedPort)) {
    try {
      await registry.get(wantedPort).close();
    } catch {}
    registry.delete(wantedPort);
  }

  const server = createServer(async (request, response) => {
    const address = server.address();
    const actualPort = typeof address === "object" && address ? address.port : wantedPort;
    const origin = request.headers.origin;
    if (!localHost(request.headers.host)) {
      sendJson(response, 403, { error: "只接受本机访问" }, "");
      return;
    }
    if (!allowedOrigin(origin, actualPort)) {
      sendJson(response, 403, { error: "拒绝跨站请求" }, "");
      return;
    }
    const corsOrigin = origin || "";
    if (request.method === "OPTIONS") {
      response.writeHead(204, {
        ...(corsOrigin ? { "access-control-allow-origin": corsOrigin } : {}),
        "access-control-allow-methods": "GET, POST, OPTIONS",
        "access-control-allow-headers": "content-type",
        "access-control-max-age": "600",
        vary: "Origin",
      });
      response.end();
      return;
    }
    const url = new URL(request.url || "/", `http://${request.headers.host}`);
    try {
      if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
        sendFile(response, "app.html", "text/html; charset=utf-8", {
          "content-security-policy": appCsp(request.headers.host),
        });
        return;
      }
      if (request.method === "GET" && url.pathname === "/x-promo.css") {
        sendFile(response, "x-promo.css", "text/css; charset=utf-8");
        return;
      }
      if (request.method === "GET" && url.pathname === "/x-promo.js") {
        sendFile(response, "x-promo.js", "text/javascript; charset=utf-8");
        return;
      }
      if (request.method === "GET" && url.pathname === "/status") {
        sendJson(response, 200, await tool.execute({ action: "status" }), corsOrigin);
        return;
      }
      if (request.method === "GET" && url.pathname === "/health") {
        sendJson(response, 200, { ok: true }, corsOrigin);
        return;
      }
      if (request.method === "POST" && url.pathname === "/action") {
        const raw = await readBody(request);
        const payload = JSON.parse(raw || "{}");
        const action = String(payload?.action || "");
        if (!ALLOWED_ACTIONS.has(action)) {
          sendJson(response, 400, { error: "不支持的操作" }, corsOrigin);
          return;
        }
        const args = { action };
        if (action === "select") {
          args.account = String(payload?.account || "").trim();
          if (!args.account) {
            sendJson(response, 400, { error: "select 需要 account" }, corsOrigin);
            return;
          }
        }
        sendJson(response, 200, await tool.execute(args), corsOrigin);
        return;
      }
      sendJson(response, 404, { error: "未找到接口" }, corsOrigin);
    } catch (error) {
      const message = error?.message || String(error);
      logger(`[x-promo] 面板接口失败：${message}`);
      sendJson(response, 500, { error: message }, corsOrigin);
    }
  });

  const listen = () =>
    new Promise((resolve, reject) => {
      const onError = (error) => {
        server.off("listening", onListening);
        reject(error);
      };
      const onListening = () => {
        server.off("error", onError);
        resolve();
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(wantedPort, "127.0.0.1");
    });

  let lastError;
  for (let attempt = 0; attempt < 600; attempt++) {
    try {
      await listen();
      lastError = null;
      break;
    } catch (error) {
      lastError = error;
      if (error?.code !== "EADDRINUSE") break;
      await new Promise((done) => setTimeout(done, 100));
    }
  }
  if (lastError) throw lastError;

  const actualPort = server.address().port;
  if (actualPort > 0) registry.set(actualPort, { close: () => close() });

  function close() {
    return new Promise((resolve) => {
      if (!server.listening) {
        resolve();
        return;
      }
      server.close(() => resolve());
    }).finally(() => {
      if (actualPort > 0) registry.delete(actualPort);
    });
  }

    return {
      port: actualPort,
      url: `http://127.0.0.1:${actualPort}`,
      close,
    };
  })();
  if (wantedPort > 0) pendingRegistry.set(wantedPort, startPromise);
  try {
    return await startPromise;
  } finally {
    if (wantedPort > 0) pendingRegistry.delete(wantedPort);
  }
}
