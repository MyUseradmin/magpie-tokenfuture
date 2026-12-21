(async () => {
  await window.magpie.ready;
  const provider = window.magpie.context?.provider;
  if (provider?.id && provider.id !== "tokenfuture") {
    document.body.hidden = true;
    return;
  }
  const options = await window.magpie.options.get().catch(() => ({}));
  const configuredPort = Number(options?.xPromoPanelPort);
  const port =
    Number.isInteger(configuredPort) && configuredPort > 0 ? configuredPort : 3477;
  const base = String(
    window.magpie.service || `http://127.0.0.1:${port}`,
  ).replace(/\/+$/, "");
  const target = new URL(`${base}/`, window.location.href);
  if (provider?.id) target.searchParams.set("panel", "1");
  if (window.magpie.theme?.dark) target.searchParams.set("theme", "dark");
  else if (window.magpie.theme) target.searchParams.set("theme", "light");
  window.location.replace(target.href);
})().catch((error) => {
  document.body.textContent = `X 评论面板无法打开：${error?.message || error}`;
});
