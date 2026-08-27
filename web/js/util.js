// 公共工具模块：DOM 快捷方式、状态栏、转义、提示词框、提示音、媒体元素、瀑布流布局
// 被 gen/prompts/history/settings 各模块共用；注入顺序在它们之前。

const $ = id => document.getElementById(id);
const statusEl = $("status"), btn = $("btn");
const promptEl = $("prompt");

function setStatus(text, cls) { statusEl.textContent = text; statusEl.className = cls || ""; }

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// ---------- 提示词框高度自适应 + 字数统计 ----------
function autoGrow(el) {
  el.style.height = "auto";
  el.style.height = el.scrollHeight + "px";
}

function updatePromptCount() {
  $("promptCount").textContent = `共 ${promptEl.value.length} 字`;
}

// ---------- 完成提示音（WebAudio，无外部音频文件） ----------
// AudioContext 需用户交互后才能创建，首次点击页面时初始化
let audioCtx = null;
function ensureAudio() {
  if (!audioCtx) {
    try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return; }
  }
  if (audioCtx.state === "suspended") audioCtx.resume();
}
window.addEventListener("pointerdown", ensureAudio);
function beep(freq) {
  if (!audioCtx) return;
  try {
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = "sine";
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.08, audioCtx.currentTime);
    o.connect(g); g.connect(audioCtx.destination);
    o.start();
    o.stop(audioCtx.currentTime + 0.15);
  } catch (e) {}
}

// ---------- 媒体元素：视频走独立模块 player.js 的 window.VPlayer ----------
function makeMediaEl(src) {
  let el;
  if (/\.(mp4|webm|mov)(\?|$)/i.test(src)) {
    return VPlayer.create(src);
  } else if (/\.(wav|mp3|flac|m4a)(\?|$)/i.test(src)) {
    el = document.createElement("audio");
    el.controls = true;
  } else {
    el = document.createElement("img");
  }
  el.src = src;
  return el;
}

function fileName(p) { return p.split(/[\\/]/).pop(); }

// ---------- 点击放大预览（参考图 / 参考视频共用 #previewMask 遮罩） ----------
// 视频另建一个 VPlayer 实例，与上传区的小播放器互不干扰
function openPreview(dataUrl, isVideo) {
  const box = $("previewBox");
  box.innerHTML = "";
  const el = isVideo ? VPlayer.create(dataUrl) : document.createElement("img");
  if (!isVideo) el.src = dataUrl;
  box.appendChild(el);
  $("previewMask").classList.remove("hidden");
}

$("previewMask").addEventListener("click", () => {
  $("previewMask").classList.add("hidden");
  $("previewBox").innerHTML = "";  // 销毁播放器，停止视频解码
});

// ---------- 瀑布流布局：按卡片顺序分配到当前最短的列，保证从左到右、从上到下 ----------
// 用法：渲染方把卡片按顺序存入 grid._cards，然后调 masonryLayout(grid)
function masonryLayout(grid) {
  const cards = grid._cards || [];
  if (!cards.length || !grid.clientWidth) return; // 空列表或面板隐藏时保持现状
  const gap = 12, minColW = 300;
  const n = Math.max(1, Math.min(cards.length, Math.floor((grid.clientWidth + gap) / (minColW + gap))));
  const cols = [], hs = [];
  grid.textContent = "";
  for (let i = 0; i < n; i++) {
    const c = document.createElement("div");
    c.className = "hist-col";
    grid.appendChild(c); cols.push(c); hs.push(0);
  }
  cards.forEach(card => {
    let k = 0;
    for (let i = 1; i < n; i++) if (hs[i] < hs[k]) k = i;
    cols[k].appendChild(card);
    hs[k] += card.offsetHeight + gap;
  });
}

// 媒体加载完成后按实际方向补标竖向框并重新分栏（历史视频渲染时已按分辨率预设 .m-portrait，不会走到这里跳动）
// 防抖：大量媒体同时加载完成时合并为一次重排
function masonryLayoutSoon(grid) {
  clearTimeout(grid._mlTimer);
  grid._mlTimer = setTimeout(() => masonryLayout(grid), 100);
}
function watchMasonryMedia(mediaBox, grid) {
  const v = mediaBox.querySelector("video");
  if (v) v.addEventListener("loadedmetadata", () => masonryLayoutSoon(grid), { once: true });
  const img = mediaBox.querySelector("img");
  if (img) img.addEventListener("load", () => {
    mediaBox.classList.toggle("m-portrait", img.naturalHeight > img.naturalWidth);
    masonryLayoutSoon(grid);
  }, { once: true });
}

let masonryResizeTimer = 0;
window.addEventListener("resize", () => {
  clearTimeout(masonryResizeTimer);
  masonryResizeTimer = setTimeout(() => { masonryLayout($("histGrid")); masonryLayout($("plibGrid")); }, 120);
});
