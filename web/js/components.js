// 可复用 UI 组件工厂：元素/按钮、提示词文本框（标签 + 自适应高度 + 可选字数统计）、弹层、卡片按钮行
// 被各页面模块共用；程序化构建 DOM 时用这些工厂代替手写 createElement 样板

// ---------- 基础元素 / 按钮 ----------
function el(tag, cls = "", text = "") {
  const d = document.createElement(tag);
  if (cls) d.className = cls;
  if (text) d.textContent = text;
  return d;
}

// 按钮工厂：cls 常用 "add-btn"（虚线边工具条按钮）/ "hist-del"（卡片底部文字按钮）
function mkBtn(text, onclick, cls = "add-btn", title = "") {
  const b = document.createElement("button");
  b.className = cls;
  b.textContent = text;
  if (title) b.title = title;
  b.onclick = onclick;
  return b;
}

// 卡片底部按钮行（提示词库 / 历史记录卡片共用）
function cardFoot() { return el("div", "card-foot"); }

// ---------- 提示词文本框组件 ----------
// 结构：可选标签 + 高度自适应 textarea + 可选字数统计（共 N 字）。
// createPromptBox 新建整个组件（模块生成页等程序化构建处）；
// bindPromptBox 把静态 HTML 里已有的同构元素包装成同一接口（生成页主提示词框）。
// 两者返回相同接口：{ root, ta, getValue, setValue, setLabel }
function wirePromptBox(ta, countEl, labelEl, fill) {
  const grow = () => {
    ta.style.height = "auto";
    let h = ta.scrollHeight;
    // fill 模式：容器（如等高卡片）有更多空间时撑满它
    if (fill) h = Math.max(h, ta.parentElement.clientHeight);
    ta.style.height = h + "px";
  };
  const updateCount = () => { if (countEl) countEl.textContent = `共 ${ta.value.length} 字`; };
  ta.addEventListener("input", () => { grow(); updateCount(); });
  window.addEventListener("resize", grow);
  // fill 模式：容器被外部拉伸（如网格同行等高）时重新量高
  if (fill && window.ResizeObserver) new ResizeObserver(grow).observe(ta.parentElement);
  const api = {
    root: ta.parentElement,  // 包装层（bind 时即页面上的静态容器）
    ta,
    getValue: () => ta.value,
    setValue(v) { ta.value = v; grow(); updateCount(); },
    setLabel(t) { if (labelEl) labelEl.textContent = t; }
  };
  // 首次布局后量高（新建的节点尚未插入 DOM 时量不到）
  queueMicrotask(() => { grow(); updateCount(); });
  return api;
}

// opts: { label, value, placeholder, minHeight, counter, onInput, fill }
// fill=true 时文本框始终撑满容器剩余高度（同行卡片等高时不留白），内容超出仍自适应增高
function createPromptBox(opts = {}) {
  const root = el("div");
  let labelEl = null;
  if (opts.label) {
    labelEl = el("label", "", opts.label);
    root.appendChild(labelEl);
  }
  const ta = document.createElement("textarea");
  ta.placeholder = opts.placeholder || "";
  ta.value = opts.value || "";
  if (opts.minHeight) ta.style.minHeight = opts.minHeight;
  root.appendChild(ta);
  let countEl = null;
  if (opts.counter) {
    countEl = el("div", "field-count");
    root.appendChild(countEl);
  }
  if (opts.onInput) ta.addEventListener("input", () => opts.onInput(ta.value));
  const api = wirePromptBox(ta, countEl, labelEl, opts.fill);
  api.root = root;
  return api;
}

function bindPromptBox(taId, countId, labelId) {
  return wirePromptBox($(taId), countId ? $(countId) : null, labelId ? $(labelId) : null, false);
}

// ---------- 弹层 ----------
// 点击遮罩空白处关闭（点击 .modal 内容不关）；返回 open/close 快捷方式
function wireModal(maskId, onClose) {
  const mask = $(maskId);
  mask.addEventListener("click", e => { if (e.target === mask) onClose(); });
  return {
    open() { mask.classList.remove("hidden"); },
    close() { onClose(); }
  };
}

// ---------- 通用对话框：alert / confirm / prompt 的应用内实现（Promise 风格） ----------
// 单例遮罩，z-index 高于页面弹层与预览遮罩（可叠加在其上），外观复用 .modal 样式。
// 返回值与原生对齐：dlgConfirm → 确定 true / 取消·Esc·点空白 false；
// dlgPrompt → 确定 返回输入内容 / 取消·Esc·点空白 返回 null
let _dlg = null;
function getDlg() {
  if (_dlg) return _dlg;
  const mask = el("div", "modal-mask dlg-mask hidden");
  const box = el("div", "modal dlg");
  const title = el("div", "dlg-title");
  const msg = el("div", "dlg-msg");
  const input = document.createElement("input");
  input.className = "dlg-input";
  const foot = el("div", "mfoot");
  const ok = document.createElement("button");
  ok.className = "go";
  ok.onclick = () => _dlg.finishOk();
  const cancel = mkBtn("取消", () => _dlg.finishCancel());
  foot.appendChild(cancel);
  foot.appendChild(ok);
  box.appendChild(title);
  box.appendChild(msg);
  box.appendChild(input);
  box.appendChild(foot);
  mask.appendChild(box);
  document.body.appendChild(mask);

  let resolveCur = null, inputMode = false;
  const finish = v => {
    if (!resolveCur) return;
    mask.classList.add("hidden");
    const r = resolveCur;
    resolveCur = null;
    r(v);
  };
  mask.addEventListener("click", e => { if (e.target === mask) finish(inputMode ? null : false); });
  document.addEventListener("keydown", e => {
    if (!resolveCur) return;
    if (e.key === "Enter") { e.preventDefault(); finish(inputMode ? input.value : true); }
    else if (e.key === "Escape") { e.preventDefault(); finish(inputMode ? null : false); }
  });
  _dlg = {
    finishOk: () => finish(inputMode ? input.value : true),
    finishCancel: () => finish(inputMode ? null : false),
    open(o) {
      return new Promise(res => {
        resolveCur = res;
        inputMode = !!o.input;
        title.textContent = o.title || "";
        title.style.display = o.title ? "" : "none";
        msg.textContent = o.msg || "";
        input.style.display = inputMode ? "" : "none";
        if (inputMode) { input.value = o.input.value || ""; input.placeholder = o.input.placeholder || ""; }
        ok.textContent = o.okText || "确定";
        ok.classList.toggle("danger", !!o.danger);
        cancel.style.display = o.noCancel ? "none" : "";
        cancel.textContent = o.cancelText || "取消";
        mask.classList.remove("hidden");
        setTimeout(() => { if (inputMode) { input.focus(); input.select(); } else ok.focus(); }, 0);
      });
    }
  };
  return _dlg;
}

function dlgOpen(o) { return getDlg().open(o); }
// 提示框：只有确定按钮，返回 Promise<void>
function dlgAlert(msg, title = "提示") { return dlgOpen({ title, msg, noCancel: true }); }
// 确认框：opts.danger 为真时确定按钮红色（删除类操作）；opts.okText/cancelText 可定制
function dlgConfirm(msg, opts = {}) {
  return dlgOpen({ title: opts.title || "确认", msg, danger: opts.danger, okText: opts.okText, cancelText: opts.cancelText });
}
// 输入框：opts.value/placeholder 预填，确定返回输入串、取消返回 null
function dlgPrompt(msg, opts = {}) {
  return dlgOpen({ title: opts.title || "输入", msg, input: { value: opts.value || "", placeholder: opts.placeholder || "" }, okText: opts.okText });
}

// ---------- 悬停提示气泡 ----------
// 原生 title 提示在 WebView2 里延迟明显且样式不可控，改用自绘气泡：
// 给任意元素加 dataset.tip = "文字"，悬停立即在元素下方显示，移开/滚动即隐藏
let _tip = null;
function initHoverTip() {
  if (_tip) return _tip;
  const t = el("div", "app-tip hidden");
  document.body.appendChild(t);
  const hide = () => t.classList.add("hidden");
  document.addEventListener("mouseover", e => {
    const src = e.target.closest && e.target.closest("[data-tip]");
    if (!src) { hide(); return; }
    t.textContent = src.dataset.tip;
    t.classList.remove("hidden");
    const r = src.getBoundingClientRect(), w = t.getBoundingClientRect();
    const left = Math.max(8, Math.min(r.left, window.innerWidth - w.width - 12));
    let top = r.bottom + 8;
    if (top + w.height > window.innerHeight - 8) top = r.top - w.height - 8;  // 下方放不下改上方
    t.style.left = left + "px";
    t.style.top = Math.max(8, top) + "px";
  });
  document.addEventListener("scroll", hide, true);
  window.addEventListener("blur", hide);
  _tip = { hide };
  return _tip;
}
window.addEventListener("DOMContentLoaded", initHoverTip);

// ---------- 自绘右键菜单：ctxMenu(x, y, items)，item 为 {label, danger, disabled, fn}，"-" 表示分隔线 ----------
// 点任意处/滚动/窗口失焦即关闭；自动防出屏
function ctxMenu(x, y, items) {
  ctxClose();
  const m = el("div", "ctx-menu");
  items.forEach(it => {
    if (it === "-") { m.appendChild(el("div", "ctx-sep")); return; }
    const d = el("div", "ctx-item" + (it.danger ? " danger" : ""), it.label);
    if (it.disabled) d.classList.add("disabled");
    else d.onclick = () => { ctxClose(); it.fn(); };
    m.appendChild(d);
  });
  document.body.appendChild(m);
  const r = m.getBoundingClientRect();
  m.style.left = Math.max(4, Math.min(x, window.innerWidth - r.width - 8)) + "px";
  m.style.top = Math.max(4, Math.min(y, window.innerHeight - r.height - 8)) + "px";
  setTimeout(() => {
    document.addEventListener("pointerdown", ctxAway, true);
    window.addEventListener("blur", ctxClose);
  });
}
function ctxAway(e) { if (!e.target.closest(".ctx-menu")) ctxClose(); }
function ctxClose() {
  document.querySelectorAll(".ctx-menu").forEach(n => n.remove());
  document.removeEventListener("pointerdown", ctxAway, true);
  window.removeEventListener("blur", ctxClose);
}
window.addEventListener("scroll", ctxClose, true);
