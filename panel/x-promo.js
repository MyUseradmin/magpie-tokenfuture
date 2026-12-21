const root = document.getElementById("promo-root");
const summary = document.getElementById("promo-summary");
const accounts = document.getElementById("promo-accounts");
const refreshButton = document.getElementById("promo-refresh");
const loginButton = document.getElementById("promo-login");
const checkButton = document.getElementById("promo-check");
const runButton = document.getElementById("promo-run");
const confirmBox = document.getElementById("promo-confirm");
const confirmRunButton = document.getElementById("promo-confirm-run");
const confirmCancelButton = document.getElementById("promo-confirm-cancel");
const statusLine = document.getElementById("promo-status");
const errorLine = document.getElementById("promo-error");

const state = {
  base: "",
  status: null,
  busy: false,
};

function reportSize() {
  if (window.parent === window) return;
  const height = Math.ceil(document.documentElement.getBoundingClientRect().height);
  window.parent.postMessage(
    { magpie: 1, method: "size", params: { height } },
    "*",
  );
}

function setError(message) {
  if (!message) {
    errorLine.hidden = true;
    errorLine.textContent = "";
    return;
  }
  errorLine.hidden = false;
  errorLine.textContent = message;
}

function setStatus(message) {
  statusLine.textContent = message || "";
}

function updateButtons() {
  const selected = Boolean(state.status?.accounts?.selected);
  const busy = state.busy;
  refreshButton.disabled = busy;
  loginButton.disabled = busy;
  checkButton.disabled = busy || !selected;
  runButton.disabled = busy || !selected;
  confirmRunButton.disabled = busy;
  confirmCancelButton.disabled = busy;
  for (const button of accounts.querySelectorAll("button")) {
    button.disabled = busy;
  }
}

function resultMessage(action, result) {
  if (action === "login_x") return "已打开专用 Edge，请登录 X 后关闭窗口";
  if (action === "select") {
    const chosen = result?.accounts?.find((account) => account.selected);
    return chosen ? `已选择：${chosen.label}` : "已选择参与评论账号";
  }
  const outcomes = {
    none: "没有找到 X 评论福利公告",
    skipped: "该活动已处理过，跳过",
    "already-present": "帖子下已有该用户名的评论，跳过",
    "would-comment": "今日有新活动，尚未评论",
    commented: result?.verified
      ? "评论已发送，并在页面确认到用户名"
      : "评论已发送，暂未在页面直接确认",
    "sent-unconfirmed": "已点击回复，但输入框未清空，可能未发送成功",
  };
  return outcomes[result?.outcome] || "操作已完成";
}

function renderStatus(status) {
  state.status = status;
  const selected = status?.accounts?.accounts?.find((account) => account.selected);
  const auto = status?.auto;
  const summaryParts = [];
  summaryParts.push(selected ? `已选：${selected.label}` : "尚未选择参与账号");
  if (auto?.enabled === false) summaryParts.push("自动评论已关闭");
  else if (auto?.scheduleAt) {
    summaryParts.push(
      `每天 ${auto.scheduleTimes?.join(" / ") || auto.scheduleAt} 自动检查`,
    );
  }
  summaryParts.push(status?.xProfileReady ? "X 登录配置已就绪" : "X 尚未登录");
  summary.textContent = summaryParts.join(" · ");

  accounts.replaceChildren();
  for (const account of status?.accounts?.accounts || []) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = account.selected ? "account selected" : "account";
    button.setAttribute("aria-pressed", String(Boolean(account.selected)));
    const label = document.createElement("span");
    label.textContent = account.label;
    const stateLabel = document.createElement("span");
    stateLabel.className = "account-state";
    stateLabel.textContent = account.selected
      ? "已选择"
      : account.recommended
        ? "推荐"
        : "选择";
    button.append(label, stateLabel);
    button.addEventListener("click", () => {
      void doAction({ action: "select", account: account.id });
    });
    accounts.append(button);
  }
  if (!accounts.children.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "没有可用的 TokenFuture 登录账号";
    accounts.append(empty);
  }
  if (!status?.busy && !state.busy) confirmBox.hidden = true;
  updateButtons();
  reportSize();
}

async function api(path, options = {}) {
  const response = await fetch(`${state.base}${path}`, options);
  let body = null;
  try {
    body = await response.json();
  } catch {}
  if (!response.ok) {
    throw new Error(body?.error || `请求失败（HTTP ${response.status}）`);
  }
  return body;
}

async function loadStatus() {
  const status = await api("/status");
  renderStatus(status);
  return status;
}

async function connect() {
  let lastError = null;
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      await api("/health");
      return;
    } catch (error) {
      lastError = error;
      await new Promise((done) => setTimeout(done, 250));
    }
  }
  throw lastError || new Error("X 评论服务未启动");
}

async function doAction(payload) {
  if (state.busy) return;
  state.busy = true;
  setError("");
  setStatus(payload.action === "run" ? "正在发送评论 ..." : "正在处理 ...");
  confirmBox.hidden = true;
  updateButtons();
  try {
    const result = await api("/action", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    await loadStatus();
    setStatus(resultMessage(payload.action, result));
  } catch (error) {
    setError(error?.message || String(error));
    setStatus("");
    await loadStatus().catch(() => {});
  } finally {
    state.busy = false;
    updateButtons();
    reportSize();
  }
}

async function boot() {
  const params = new URLSearchParams(window.location.search);
  const theme = params.get("theme");
  if (theme === "dark" || theme === "light") {
    document.documentElement.dataset.theme = theme;
  }
  root.classList.toggle("embedded", params.get("panel") === "1");
  root.hidden = false;
  state.base = new URL(".", window.location.href).href.replace(/\/+$/, "");

  refreshButton.addEventListener("click", () => {
    if (state.busy) return;
    setError("");
    setStatus("正在刷新 ...");
    loadStatus()
      .then(() => setStatus(""))
      .catch((error) => setError(error?.message || String(error)));
  });
  loginButton.addEventListener("click", () => {
    void doAction({ action: "login_x" });
  });
  checkButton.addEventListener("click", () => {
    void doAction({ action: "check" });
  });
  runButton.addEventListener("click", () => {
    setError("");
    confirmBox.hidden = false;
    confirmRunButton.focus();
  });
  confirmCancelButton.addEventListener("click", () => {
    confirmBox.hidden = true;
    statusLine.textContent = "";
  });
  confirmRunButton.addEventListener("click", () => {
    void doAction({ action: "run" });
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && !state.busy) {
      void loadStatus().catch((error) => setError(error?.message || String(error)));
    }
  });
  window.addEventListener("resize", reportSize);
  if (typeof ResizeObserver === "function") {
    new ResizeObserver(reportSize).observe(document.documentElement);
  }

  try {
    await connect();
    await loadStatus();
  } catch (error) {
    setError(error?.message || String(error));
    summary.textContent = "X 评论服务不可用";
    updateButtons();
    reportSize();
  }
}

void boot();
