// 公共工具模块：DOM 快捷方式、状态栏、转义、提示词框、提示音、媒体元素、瀑布流布局
// 被 gen/prompts/history/settings 各模块共用；注入顺序在它们之前。

const $ = id => document.getElementById(id);
const statusEl = $("status"), btn = $("btn");
const promptEl = $("prompt");

function setStatus(text, cls) {
  statusEl.textContent = text; statusEl.className = cls || "";
  // 画布页底部是消息框：带时间戳逐条追加（新消息滚到底部，最多保留 60 条）
  const cs = $("cvStatus");
  if (cs) {
    const t = new Date();
    const ts = [t.getHours(), t.getMinutes(), t.getSeconds()].map(x => String(x).padStart(2, "0")).join(":");
    const line = document.createElement("div");
    line.className = "cv-log-line" + (cls ? " " + cls : "");
    line.textContent = `${ts}  ${text}`;
    cs.appendChild(line);
    while (cs.children.length > 60) cs.removeChild(cs.firstChild);
    cs.scrollTop = cs.scrollHeight;
  }
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// goErr 统一剥离 Go 绑定返回的错误串 "!" 前缀（约定：空串=成功/取消，"!"开头=错误，其余=成功提示）
const goErr = r => (typeof r === "string" && r.startsWith("!")) ? r.slice(1) : r;

// 画布 UI 状态键值袋（settings.json 的 cv 字段，由 gen.js loadPlatform 随 settings 载入）。
// localStorage 不可用：http 源端口随机不跨启动持久，SetHtml 回退路径访问即抛错（见 gen.js 注释约定）
let CV_STATE = {};
let cvStateTimer = 0;
function cvStateSet(k, v) {
  CV_STATE[k] = String(v);
  clearTimeout(cvStateTimer);
  cvStateTimer = setTimeout(() => {
    if (window.goSaveSettings) window.goSaveSettings(JSON.stringify({ cv: CV_STATE }));
  }, 400);
}

// stopMedia 移除媒体元素前先行停止：被移除的 <video>/<audio> 不会自动暂停，GC 前仍在解码/发声
function stopMedia(root) {
  (root.querySelectorAll ? [...root.querySelectorAll("video,audio")] : []).forEach(m => {
    try { m.pause(); m.removeAttribute("src"); m.load(); } catch (e) {}
  });
}

// ---------- 提示词框高度自适应 + 字数统计 ----------
function autoGrow(el) {
  el.style.height = "auto";
  el.style.height = el.scrollHeight + "px";
}

function updatePromptCount() {
  $("promptCount").textContent = `共 ${promptEl.value.length} 字`;
}

// 提示词框统一写入口：赋值 + 自适应高度 + 字数统计（各模块回填提示词共用）
function setPrompt(v) { promptEl.value = v; autoGrow(promptEl); updatePromptCount(); }

// ---------- 完成提示音（WebAudio，无外部音频文件） ----------
// AudioContext 需用户交互后才能创建，首次点击页面时初始化
let audioCtx = null;
function ensureAudio() {
  if (!audioCtx) {
    try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return; }
  }
  if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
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

function fileName(p) { return String(p ?? "").split(/[\\/]/).pop(); }

// 文件引用 → 编码后的文件名（供拼 FILE_BASE 前缀）；容忍 null/undefined 与全路径
function mediaUrl(p) { return encodeURIComponent(fileName(p)); }

// ---------- 放大预览（参考图 / 参考视频 / 生成结果共用 #previewMask 遮罩） ----------
// 图片：滚轮缩放（以光标为锚点）、按住拖动平移、双击在 适应/1:1 间切换、← → 切张
//      拖入图片文件或把下方缩略图拖到预览上 → 替换当前参考图（gen.js 落库）
// 视频：另建 VPlayer 实例，与上传区的小播放器互不干扰；不做缩放
// 结果浏览（pvOpenList）：生成结果/历史记录的图片只读放大，隐藏替换、禁止拖入
const PV = { kind: "img", idx: -1, scale: 1, fit: 1, tx: 0, ty: 0, drag: null, moved: false,
             items: null, viewOnly: false };
const pvList = () => PV.items || (PV.kind === "vid" ? videos : images);
const pvOpen = (kind, idx) => {
  PV.kind = kind; PV.idx = idx; PV.items = null; PV.viewOnly = false;
  pvReset();
  pvRender();
  $("previewMask").classList.remove("hidden");
};
// 只读结果浏览：items 为 {name, dataUrl} 图片列表（视频走播放器自身全屏，不进这里）
function pvOpenList(items, idx) {
  PV.items = items;
  PV.viewOnly = true;
  PV.kind = "img";
  PV.idx = idx;
  pvReset();
  pvRender();
  $("previewMask").classList.remove("hidden");
}
function pvClose() {
  $("previewBox").querySelectorAll(".vpl").forEach(p => p.destroy && p.destroy());
  $("previewMask").classList.add("hidden");
  const box = $("previewBox");
  stopMedia(box);                 // 先停掉正在播放的视频/音频
  box.innerHTML = "";             // 再销毁播放器
  PV.drag = null;
  PV.items = null;
  PV.viewOnly = false;
}
const pvHidden = () => $("previewMask").classList.contains("hidden");

function pvRender() {
  const list = pvList(), item = list[PV.idx];
  if (!item) { pvClose(); return; }
  const box = $("previewBox");
  box.querySelectorAll(".vpl").forEach(p => p.destroy && p.destroy()); // 释放旧播放器解码资源
  box.innerHTML = "";
  PV.fit = 1;
  if (PV.kind === "vid") {
    box.appendChild(VPlayer.create(item.dataUrl));
  } else {
    const img = document.createElement("img");
    img.src = item.dataUrl;
    img.draggable = false;
    img.ondblclick = e => { e.preventDefault(); Math.abs(PV.scale - 1) < 0.01 ? pvOne() : pvFit(); };
    img.onload = pvMeasure;
    box.appendChild(img);
  }
  const multi = list.length > 1;
  $("pvName").textContent = item.name || "";
  $("pvName").title = item.name || "";
  // 结果浏览模式始终显示 当前/总数；参考图在固定位置模式下显示槽位号（图N）
  $("pvIdx").textContent = PV.viewOnly ? `${PV.idx + 1} / ${list.length}`
    : PV.kind === "vid" ? "视频"
    : ($("fixPos").checked ? `图${item.slot || PV.idx + 1}` : `${PV.idx + 1} / ${list.length}`);
  $("pvPrev").disabled = !multi; $("pvNext").disabled = !multi;
  // 结果浏览模式：只读，隐藏"替换…"，不提示拖入替换
  $("pvReplace").style.display = PV.viewOnly ? "none" : "";
  if (!PV.viewOnly) {
    $("pvDropKind").textContent = PV.kind === "vid" ? "参考视频" : "参考图";
    $("pvReplace").title = PV.kind === "vid" ? "选择文件替换当前参考视频" : "选择文件替换当前参考图";
  }
  // 视频不做缩放，隐藏相关控件
  ["pvFit", "pvOne", "pvZoom"].forEach(id => $(id).style.display = PV.kind === "vid" ? "none" : "");
  pvApply();
  // 图片尺寸就绪后的精确测量交给 img.onload → pvMeasure，这里不做冗余调用
}

// 适应态下图片被 max-width/max-height 压缩的比例，用于换算出真实显示百分比
function pvMeasure() {
  const img = $("previewBox").querySelector("img");
  if (!img || !img.naturalWidth) return;
  PV.fit = img.clientWidth / img.naturalWidth || 1;
  pvApply();
}

function pvApply() {
  $("previewBox").style.transform = `translate(${PV.tx}px, ${PV.ty}px) scale(${PV.scale})`;
  $("pvZoom").textContent = Math.round(PV.scale * PV.fit * 100) + "%";
}

// 以 (mx,my)（相对舞台中心的坐标）为锚点缩放到 newScale
function pvZoomAt(newScale, mx, my) {
  const s2 = Math.min(20, Math.max(0.1, newScale)), k = s2 / PV.scale;
  PV.tx = mx - k * (mx - PV.tx);
  PV.ty = my - k * (my - PV.ty);
  PV.scale = s2;
  pvApply();
}
// 回到适应态（替换/切张时用，不依赖 pvApply 以免预览未打开时报错）
function pvReset() { PV.scale = 1; PV.tx = 0; PV.ty = 0; PV.moved = false; }
function pvFit() { pvReset(); pvApply(); }
// 1:1 需要真实的适应比例，图片尚未加载完成（naturalWidth 为 0）时忽略
function pvOne() {
  const img = $("previewBox").querySelector("img");
  if (!img || !img.naturalWidth) return;
  pvZoomAt(1 / PV.fit, 0, 0);
}
function pvStep(d) {
  const n = pvList().length;
  if (n < 2) return;
  PV.idx = (PV.idx + d + n) % n;
  pvReset();
  pvRender();
}

// ---- 交互：滚轮缩放 / 拖动平移 / 点击空白关闭 ----
const stage = $("previewStage");
stage.addEventListener("wheel", e => {
  if (PV.kind !== "img" || pvHidden()) return;
  e.preventDefault();
  const r = stage.getBoundingClientRect();
  pvZoomAt(PV.scale * Math.exp(-e.deltaY * 0.0015),
    e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2));
}, { passive: false });

stage.addEventListener("mousedown", e => {
  if (e.button !== 0 || PV.kind !== "img" || pvHidden()) return;
  PV.drag = { x: e.clientX, y: e.clientY, tx: PV.tx, ty: PV.ty };
  PV.moved = false;
  stage.classList.add("grabbing");
});
window.addEventListener("mousemove", e => {
  if (!PV.drag) return;
  const dx = e.clientX - PV.drag.x, dy = e.clientY - PV.drag.y;
  if (Math.abs(dx) + Math.abs(dy) > 3) PV.moved = true;
  PV.tx = PV.drag.tx + dx; PV.ty = PV.drag.ty + dy;
  pvApply();
});
window.addEventListener("mouseup", () => { PV.drag = null; stage.classList.remove("grabbing"); });
stage.addEventListener("mouseenter", () => { if (PV.kind === "img") stage.classList.add("grab"); });
stage.addEventListener("mouseleave", () => stage.classList.remove("grab"));

$("previewMask").addEventListener("click", e => {
  if (PV.moved) return;                            // 拖动平移不算关闭
  if (e.target.closest("#pvBar") || e.target.closest("#previewBox")) return;
  pvClose();
});
window.addEventListener("keydown", e => {
  if (pvHidden()) return;
  if (e.key === "Escape") pvClose();
  else if (e.key === "ArrowLeft") pvStep(-1);
  else if (e.key === "ArrowRight") pvStep(1);
  else if (e.key === "0") pvFit();
  else if (e.key === "1") pvOne();
});

$("pvClose").onclick = pvClose;
$("pvPrev").onclick = () => pvStep(-1);
$("pvNext").onclick = () => pvStep(1);
$("pvFit").onclick = pvFit;
$("pvOne").onclick = pvOne;
$("pvReplace").onclick = () => {
  const inp = $("fileReplace");
  inp.accept = PV.kind === "vid" ? "video/mp4,video/webm" : "image/jpeg,image/png,image/webp";
  inp.value = "";
  inp.click();
};

// ---- 拖入替换：外部文件（Files）或下方缩略图（自定义类型 x-h3ref） ----
// 拖到页面其它区域时阻止默认行为，避免浏览器直接打开文件
["dragover", "drop"].forEach(ev => window.addEventListener(ev, e => e.preventDefault()));

const pvCanDrop = e => {
  const t = e.dataTransfer && [...(e.dataTransfer.types || [])];
  return !!t && (t.includes("Files") || t.includes("application/x-h3ref"));
};
let pvDropTimer = 0;
$("previewMask").addEventListener("dragover", e => {
  if (PV.viewOnly || !pvCanDrop(e) || pvHidden()) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "copy";
  $("previewMask").classList.add("dropping");
  clearTimeout(pvDropTimer);
  pvDropTimer = setTimeout(() => $("previewMask").classList.remove("dropping"), 200);
});
$("previewMask").addEventListener("drop", e => {
  if (PV.viewOnly || pvHidden()) return;
  e.preventDefault();
  e.stopPropagation();
  clearTimeout(pvDropTimer);
  $("previewMask").classList.remove("dropping");
  const dt = e.dataTransfer;
  const ref = dt.getData("application/x-h3ref");   // 来自缩略图："img:3" / "vid:0"
  if (ref) {
    const [k, i] = ref.split(":");
    if (k !== PV.kind) setStatus("类型不匹配，无法替换", "error");
    else replaceRefWith(PV.kind, PV.idx, +i);
    return;
  }
  const files = [...(dt.files || [])];
  if (!files.length) return;
  const pickOne = PV.kind === "vid"
    ? files.find(f => ACCEPT_VID.includes(sniffMime(f)))
    : files.find(f => ACCEPT_IMG.includes(sniffMime(f)));
  if (!pickOne) { setStatus(PV.kind === "vid" ? "请拖入 MP4/WebM 视频" : "请拖入 JPG/PNG/WEBP 图片", "error"); return; }
  replaceRefFile(PV.kind, PV.idx, pickOne);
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
  masonryResizeTimer = setTimeout(() => { masonryLayout($("histGrid")); masonryLayout($("plibGrid")); masonryLayout($("assetsGrid")); }, 120);
});
