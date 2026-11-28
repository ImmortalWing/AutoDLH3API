// 设置页模块：主题切换（含按时间自动）+ 配置面板

// ---------- 主题（存入 settings.json；未手动设置时按时间自动：8:00-24:00 深色，0:00-8:00 浅色） ----------
let THEME = ""; // 手动设置值："dark"/"light"；空串=按时间自动
const autoTheme = () => { const h = new Date().getHours(); return (h >= 8 && h < 24) ? "dark" : "light"; };
function applyTheme(t) {
  THEME = (t === "light" || t === "dark") ? t : "";
  document.body.dataset.theme = THEME || autoTheme();
  const b = $("themeToggle");
  if (b) b.textContent = `当前：${document.body.dataset.theme === "light" ? "浅色" : "深色"}${THEME ? "" : "（按时间自动）"}，点击切换`;
}
function toggleTheme() {
  applyTheme(document.body.dataset.theme === "light" ? "dark" : "light");
  saveSettings();
}

// ---------- 设置面板 ----------
function setStatusSet(text, cls) { const el = $("setStatus"); el.textContent = text; el.className = cls || ""; }

async function loadConfigPanel() {
  try {
    // Token 按生成页当前选中的平台读写（goGetConfig 兼容不传参的旧调用）
    const d = JSON.parse(await window.goGetConfig(PLATFORM));
    $("setToken").value = d.token || "";
    $("setConcurrency").value = d.concurrency || 2;
    $("setTimeout").value = d.timeout_sec || 3600;
    $("setOutDir").value = d.out_dir || "";
    const opt = $("platform").selectedOptions[0];
    $("setTokenLabel").textContent = `Token（${opt ? opt.textContent : "当前平台"}）`;
  } catch (e) { setStatusSet("读取配置失败: " + e, "error"); }
}

function toggleToken() {
  const el = $("setToken");
  const show = el.type === "password";
  el.type = show ? "text" : "password";
  $("setTokenToggle").textContent = show ? "隐藏" : "显示";
}

async function saveConfig() {
  const conc = +$("setConcurrency").value;
  const to = +$("setTimeout").value;
  if (!Number.isInteger(conc) || conc < 1 || conc > 16) { setStatusSet("并发数须为 1–16 的整数", "error"); return; }
  if (!Number.isInteger(to) || to < 60) { setStatusSet("超时须为 ≥ 60 的整数（秒）", "error"); return; }
  const err = await window.goSaveConfig(JSON.stringify({
    platform: PLATFORM,
    token: $("setToken").value.trim(),
    concurrency: conc,
    timeout_sec: to
  }));
  if (err) { setStatusSet("保存失败: " + goErr(err), "error"); return; }
  setStatusSet("已保存：Token、超时与并发数均已立即生效", "ok");
}
