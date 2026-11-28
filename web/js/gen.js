// 生成页模块：平台/工作流/表单/参考文件/拖放/自动匹配/提交/任务队列/预设

let CATALOG = [], DEFAULTS = {};
let PLATFORM = "";
let FILE_BASE = "";
let PROMPTS_BASE = "";
let PRESETS_BASE = "";
let selectedId = null;
let images = [];  // {name, dataUrl}
let audios = [];  // {name, dataUrl}
let videos = [];  // {name, dataUrl}

// 单次提交最多拆成几个任务（SenseNova 一次请求只出 1 张，count>1 按张数入队）
const MAX_GEN = 9;

const KIND_NAMES = { text: "文生视频", firstlast: "首尾帧", multi: "多图", multiaudio: "多图多音频", lipsync: "对口型", tts: "语音合成", vidref: "动作迁移", imgtext: "文生图", imgedit: "图生图" };

const wf = () => CATALOG.find(w => w.id === selectedId);

// ---------- 提示词框事件（autoGrow/updatePromptCount 在 util.js） ----------
promptEl.addEventListener("input", () => { autoGrow(promptEl); updatePromptCount(); });
// Ctrl+Enter 直接提交；e.repeat 拦长按自动重复，btn.disabled 拦提交中连按（否则会重复计费提交）
promptEl.addEventListener("keydown", e => {
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !e.repeat && !btn.disabled) { e.preventDefault(); submit(); }
});
window.addEventListener("resize", () => autoGrow(promptEl));

// ---------- 平台 ----------
async function initPlatforms() {
  const d = JSON.parse(await window.goGetPlatforms());
  if (d.error) { setStatus("配置错误: " + d.error, "error"); btn.disabled = true; return false; }
  const sel = $("platform");
  sel.innerHTML = "";
  d.platforms.forEach(p => {
    const o = document.createElement("option");
    o.value = p.id; o.textContent = p.name;
    sel.appendChild(o);
  });
  if (!d.platforms.length) { setStatus("没有可用平台", "error"); btn.disabled = true; return false; }
  sel.value = d.default || d.platforms[0].id;
  await loadPlatform(sel.value);
  return true;
}

async function onPlatformChange() { await loadPlatform($("platform").value); }

let settingsReady = false;

async function loadPlatform(pid) {
  const d = JSON.parse(await window.goGetCatalog(pid));
  if ($("platform").value !== pid) return; // 用户已切换平台：丢弃过期响应，避免旧目录覆盖新选择
  PLATFORM = pid;
  if (d.error) { setStatus(d.error, "error"); return; }
  CATALOG = d.workflows || []; DEFAULTS = d;
  if (!CATALOG.length) { setStatus("该平台没有可用工作流", "error"); return; }
  FILE_BASE = d.file_base || "";
  PROMPTS_BASE = d.prompts_base || "";
  PRESETS_BASE = d.presets_base || "";
  ASSETS_BASE = d.assets_base || "";
  ncOutVidRefreshAll();   // FILE_BASE 就绪后刷新输出视频节点（画布恢复可能早于本函数执行）
  if (images.length || audios.length || videos.length) setStatus("已切换平台，参考文件已清空（各平台工作流不通用）");
  images = []; audios = []; videos = [];
  const st = d.settings || {};
  CV_STATE = st.cv || {};   // 画布 UI 状态键值袋（抽屉/节点库开合等），ncStore 的持久化后端
  // 工作流：优先恢复上次使用的
  const defWf = st.workflow_id && CATALOG.some(w => w.id === st.workflow_id) ? st.workflow_id
    : (CATALOG.some(w => w.id === d.default_wf) ? d.default_wf : CATALOG[0].id);
  selectWorkflow(defWf);
  // 恢复上次的提示词 / 时长 / 分辨率
  if (st.prompt) setPrompt(st.prompt);
  else if (d.params && d.params.prompt) setPrompt(d.params.prompt);
  const w = wf();
  if (st.duration && w && w.kind !== "tts") {
    $("duration").value = Math.min(Math.max(st.duration, w.dur_min), w.dur_max);
  }
  if (st.resolution && [...$("resolution").options].some(o => o.value === st.resolution)) {
    $("resolution").value = st.resolution;
  }
  // 三个开关：watermark 默认关（无水印），润色与自修正默认开。
  // Go 侧未保存过时返回 null，这里按「空 → 默认值」处理
  $("watermark").checked = st.watermark === true;
  $("promptExtend").checked = st.prompt_extend !== false;
  $("selfCorrection").checked = st.self_correction !== false;
  $("genCount").value = Math.min(Math.max(st.gen_count || 1, 1), MAX_GEN);
  $("fixPos").checked = !!st.fix_pos;
  settingsReady = true;
  applyTheme(st.theme);
  if (!d.has_token) setStatus("该平台未配置 Token，请在 config.json 的 platforms 中填写", "error");
}

// 设置记忆：变更时自动保存到 settings.json
function saveSettings() {
  if (!settingsReady || !selectedId) return;
  window.goSaveSettings(JSON.stringify({
    platform: PLATFORM,
    workflow_id: selectedId,
    prompt: $("prompt").value,
    duration: +$("duration").value || 0,
    resolution: $("resolution").value,
    watermark: $("watermark").checked,
    prompt_extend: $("promptExtend").checked,
    self_correction: $("selfCorrection").checked,
    gen_count: +$("genCount").value || 1,
    fix_pos: $("fixPos").checked,
    theme: THEME
  }));
}
["prompt", "duration", "resolution", "watermark", "promptExtend", "selfCorrection", "genCount"].forEach(
  id => $(id).addEventListener("change", saveSettings)
);
// 提示词只在 change（失焦）时保存；关窗前补一次，避免输入中直接关窗丢失
window.addEventListener("beforeunload", saveSettings);
// 开关切换：以当前显示顺序为准重排槽位，避免编号与实际顺序脱节；开启后删除会留空位
$("fixPos").addEventListener("change", () => {
  renumberSlots();
  saveSettings();
  renderFiles();
  const on = $("fixPos").checked;
  setStatus(on
    ? "固定位置已开启：参考图按 图1、图2… 锁定，删除后原位置留空，可点空位补图"
    : "固定位置已关闭：可拖动缩略图调整顺序", "ok");
});

// ---------- 工作流列表 ----------
// 生成页与模块页各有一份列表（.js-wflist），选中状态共用
function renderList() {
  document.querySelectorAll(".js-wflist").forEach(el => {
    el.innerHTML = "";
    CATALOG.forEach((w, i) => {
      const d = document.createElement("div");
      d.className = "wf-item" + (w.id === selectedId ? " sel" : "");
      d.innerHTML = `<span><span class="idx">${i + 1}.</span> ${esc(w.name)}</span><span class="kind">${KIND_NAMES[w.kind] || ""}</span>`;
      d.onclick = () => selectWorkflow(w.id);
      el.appendChild(d);
    });
  });
}

function selectWorkflow(id) {
  selectedId = id;
  renderList();
  renderForm();
  $("autoInfo").textContent = "";
  saveSettings();
}

// ---------- 表单按工作流类型显隐 ----------
function renderForm() {
  const w = wf(); if (!w) return;
  const k = w.kind;

  $("promptBox").classList.toggle("hidden", k === "lipsync" || k === "vidref");
  $("promptLabel").textContent = k === "tts" ? "合成文本" : "提示词";

  const noDurRes = k === "tts" || k === "vidref";
  const isImage = k === "imgtext" || k === "imgedit";
  $("durBox").classList.toggle("hidden", noDurRes || isImage);
  $("resBox").classList.toggle("hidden", noDurRes);
  $("optBox").classList.toggle("hidden", !isImage);
  $("seedBox").classList.toggle("hidden", !(k === "vidref" || k === "multi" || k === "multiaudio"));
  $("vidBox").classList.toggle("hidden", k !== "vidref");
  $("durLabel").textContent = w.dur_label || "时长（秒）";
  // 图生图选 auto 时按主图自动适配尺寸，提示一下
  $("resHint").textContent = isImage
    ? (k === "imgedit" ? "选「自动」时按主图尺寸自动适配" : "尺寸需为 32 的倍数，范围 512–4096")
    : "";
  $("genCountHint").textContent = isImage ? "SenseNova 单次请求只出 1 张，>1 按张数拆成多个任务" : "";

  if (!noDurRes) {
    const dur = $("duration");
    dur.min = w.dur_min; dur.max = w.dur_max;
    if (+dur.value < w.dur_min || +dur.value > w.dur_max) dur.value = w.dur_def;
    const sel = $("resolution"), prev = sel.value;
    sel.innerHTML = "";
    w.resolutions.forEach(r => {
      const o = document.createElement("option");
      o.value = r;
      // 有比例/档位标注时显示成 "2048×2048（1:1 · 2K）"，没有就只显示尺寸
      const tag = (w.res_labels || {})[r];
      o.textContent = tag ? `${r.replace("x", "×")}（${tag}）` : r;
      sel.appendChild(o);
    });
    sel.value = w.resolutions.includes(prev) ? prev : w.def_res;
  }

  renderFiles();
}

function renderFormCounts(w) {
  const imgTxt = `参考图片（${images.length}/9）` +
    (w.max_images === 0 ? "，当前工作流不使用" : w.min_images ? `，至少${w.min_images}张` : "");
  const audTxt = `参考音频（${audios.length}/3）` +
    (w.max_audio === 0 ? "，当前工作流不使用" : w.min_audio ? `，至少${w.min_audio}段` : "");
  const vidTxt = `参考视频（${videos.length}/1）` +
    (w.min_video ? `，至少${w.min_video}个` : "");
  document.querySelectorAll(".js-img-label").forEach(l => l.textContent = imgTxt);
  document.querySelectorAll(".js-aud-label").forEach(l => l.textContent = audTxt);
  document.querySelectorAll(".js-vid-label").forEach(l => l.textContent = vidTxt);
}

// ---------- 文件 ----------
const ACCEPT_IMG = ["image/jpeg", "image/png", "image/webp"];
// audio/x-m4a、audio/x-wav 是 Chromium 对 .m4a/.wav 的非标准报法，提交前统一归一化
const ACCEPT_AUD = ["audio/mpeg", "audio/wav", "audio/x-wav", "audio/mp4", "audio/x-m4a", "audio/flac"];
const ACCEPT_VID = ["video/mp4", "video/webm"];
const MAX_IMG = 9, MAX_AUD = 3, MAX_VID = 1;

// 文件选择框有时给空 MIME，按扩展名兜底识别
const EXT_MIME = {
  m4a: "audio/x-m4a", m4b: "audio/x-m4a", mp3: "audio/mpeg", wav: "audio/wav", flac: "audio/flac",
  mp4: "video/mp4", webm: "video/webm",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp"
};
function sniffMime(f) {
  if (f.type) return f.type;
  const ext = (f.name.split(".").pop() || "").toLowerCase();
  return EXT_MIME[ext] || "";
}
// 归一化成后端 checkMIME 接受的标准类型
function normAudMime(m) {
  if (m === "audio/x-m4a" || m === "audio/m4a") return "audio/mp4";
  if (m === "audio/x-wav" || m === "audio/wave") return "audio/wav";
  return m;
}

function pick(kind) { $(kind === "img" ? "fileImg" : kind === "vid" ? "fileVid" : "fileAud").click(); }

$("fileImg").addEventListener("change", e => addFiles(e.target, "img"));
$("fileAud").addEventListener("change", e => addFiles(e.target, "aud"));
$("fileVid").addEventListener("change", e => addFiles(e.target, "vid"));

function addFiles(input, kind) {
  const list = kind === "img" ? images : kind === "vid" ? videos : audios;
  const max = kind === "img" ? MAX_IMG : kind === "vid" ? MAX_VID : MAX_AUD;
  const accept = kind === "img" ? ACCEPT_IMG : kind === "vid" ? ACCEPT_VID : ACCEPT_AUD;
  for (const f of input.files) {
    if (list.length >= max) { setStatus(`最多 ${max} 个文件`, "error"); break; }
    const rawMime = sniffMime(f);
    // 参考音频位置的 MP4/WebM 是视频内容，需先抽取音轨（见 loadOne），单独放行
    const isVidAsAud = kind === "aud" && (rawMime === "video/mp4" || rawMime === "video/webm");
    let mime = kind === "aud" ? normAudMime(rawMime) : rawMime;
    if (!isVidAsAud && !accept.includes(mime)) { setStatus(`不支持的类型: ${f.name}（${rawMime || "未知"}）`, "error"); continue; }
    loadOne(f, kind, list, mime, isVidAsAud);
  }
  input.value = "";
}

function loadOne(f, kind, list, mime, isVidAsAud) {
  const push = url => {
    if (!isVidAsAud && mime !== f.type) url = url.replace(/^data:[^;]+/, "data:" + mime);
    const entry = { name: f.name, dataUrl: url };
    if (kind === "img") entry.slot = takeImgSlot(); // 固定位置模式的槽位号
    list.push(entry);
    if (kind === "vid") measureVidDur(entry);
    renderFiles();
  };
  const fail = e => {
    console.error(e);
    setStatus(`读取文件失败: ${f.name}（${(e && e.message) || e}）`, "error");
  };
  if (isVidAsAud) {
    // 只改 MIME 标签服务端解不出音频（RequestParameterIsWrong），真正抽出音轨转 WAV 再提交
    videoToWavDataUrl(f).then(push).catch(fail);
  } else {
    const r = new FileReader();
    r.onload = ev => push(ev.target.result);
    r.onerror = () => fail(r.error);
    r.readAsDataURL(f);
  }
}

// 用 AudioContext 解码视频文件里的音轨，重编码为 16bit PCM WAV 的 data URI
async function videoToWavDataUrl(file) {
  const buf = await file.arrayBuffer();
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  let audio;
  try {
    audio = await ctx.decodeAudioData(buf);
  } catch (e) {
    throw new Error("无法从该文件解码出音频轨");
  } finally {
    ctx.close();
  }
  const nch = Math.min(audio.numberOfChannels, 2), sr = audio.sampleRate, len = audio.length;
  const size = 44 + len * nch * 2;
  const ab = new ArrayBuffer(size), dv = new DataView(ab);
  const ws = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  ws(0, "RIFF"); dv.setUint32(4, size - 8, true); ws(8, "WAVE");
  ws(12, "fmt "); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true);
  dv.setUint16(22, nch, true); dv.setUint32(24, sr, true);
  dv.setUint32(28, sr * nch * 2, true); dv.setUint16(32, nch * 2, true); dv.setUint16(34, 16, true);
  ws(36, "data"); dv.setUint32(40, len * nch * 2, true);
  const chans = [];
  for (let c = 0; c < nch; c++) chans.push(audio.getChannelData(c));
  let o = 44;
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < nch; c++) {
      const v = Math.max(-1, Math.min(1, chans[c][i]));
      dv.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      o += 2;
    }
  }
  const u8 = new Uint8Array(ab);
  let bin = "";
  for (let i = 0; i < u8.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  }
  return "data:audio/wav;base64," + btoa(bin);
}

// 读取参考视频时长（秒），动作迁移按生成视频秒数计费，时长 ≈ 参考视频时长
function measureVidDur(entry) {
  const v = document.createElement("video");
  v.preload = "metadata";
  v.onloadedmetadata = () => { entry.dur = Math.round(v.duration); renderFiles(); };
  v.onerror = () => { entry.dur = 0; renderFiles(); setStatus(`参考视频无法解析: ${entry.name || "未知文件"}`, "error"); };
  v.onerror = () => { entry.dur = 0; renderFiles(); };  // 读不出时置 0，提交时能拦下提示
  v.src = entry.dataUrl;
}

// 供资产库等外部来源直接把文件插入参考列表；返回错误串，空串表示成功
function addRef(kind, item) {
  const list = kind === "img" ? images : kind === "vid" ? videos : audios;
  const max = kind === "img" ? MAX_IMG : kind === "vid" ? MAX_VID : MAX_AUD;
  if (list.length >= max) return `参考${kind === "img" ? "图片" : kind === "vid" ? "视频" : "音频"}最多 ${max} 个`;
  const entry = { name: item.name, dataUrl: item.dataUrl };
  if (kind === "img") entry.slot = takeImgSlot();
  list.push(entry);
  if (kind === "vid") measureVidDur(entry);
  renderFiles();
  return "";
}

// 拖放区：自动识别图片 / 音频 / 视频（vidref 工作流下 MP4/WebM 归入参考视频，否则 MP4 仍按音频）
// 生成页与模块页各有一个拖放区，逻辑复用
function handleFileDrop(e) {
  const imgFiles = [], audFiles = [], vidFiles = [];
  const isVidRef = wf() && wf().kind === "vidref";
  for (const f of e.dataTransfer.files) {
    const mime = sniffMime(f);
    if (ACCEPT_IMG.includes(mime)) imgFiles.push(f);
    else if (isVidRef && ACCEPT_VID.includes(mime)) vidFiles.push(f);
    else if (ACCEPT_AUD.includes(normAudMime(mime)) || mime === "video/mp4" || mime === "video/webm") audFiles.push(f);
    else setStatus(`无法识别: ${f.name}（${mime || "未知类型"}）`, "error");
  }
  if (imgFiles.length) addFiles({ files: imgFiles, value: "" }, "img");
  if (audFiles.length) addFiles({ files: audFiles, value: "" }, "aud");
  if (vidFiles.length) addFiles({ files: vidFiles, value: "" }, "vid");
}
function wireDropZone(zone) {
  ["dragenter", "dragover"].forEach(ev => zone.addEventListener(ev, e => { e.preventDefault(); zone.classList.add("over"); }));
  ["dragleave", "drop"].forEach(ev => zone.addEventListener(ev, e => { e.preventDefault(); zone.classList.remove("over"); }));
  zone.addEventListener("drop", handleFileDrop);
}
wireDropZone($("dropZone"));

// Ctrl+V 直接粘贴剪贴板里的文件为参考（截图→参考图最顺手）；
// 只在生成页生效，剪贴板同时有文字时文字优先（粘贴到输入框不受影响）
window.addEventListener("paste", e => {
  if ($("genPanel").classList.contains("hidden")) return;
  const files = [...(e.clipboardData && e.clipboardData.files || [])];
  if (!files.length) return;
  const inText = e.target && /INPUT|TEXTAREA/.test(e.target.tagName);
  const hasText = (e.clipboardData.getData("text/plain") || "").length > 0;
  if (inText && hasText) return;
  e.preventDefault();
  handleFileDrop({ dataTransfer: { files } });
});


// 固定位置：返回当前未被占用的最小槽位号（从 1 开始），删除腾出的槽位优先复用
function nextImgSlot() {
  const used = new Set(images.map(f => f.slot));
  let n = 1;
  while (used.has(n)) n++;
  return n;
}

// 按当前顺序重排槽位号（关闭固定 / 切换开关 / 非固定模式下调序或删除后调用）
function renumberSlots() { images.forEach((f, i) => f.slot = i + 1); }

// 槽位号缺失或重复时补齐（加载预设等外部数据后调用，保留原有的空位布局）
function normalizeSlots() {
  const used = new Set();
  images.forEach(f => {
    if (f.slot && !used.has(f.slot)) used.add(f.slot);
    else f.slot = 0;              // 0 / 重复 → 待重新分配
  });
  images.forEach(f => { if (!f.slot) f.slot = nextImgSlot(); });
}

// 固定位置模式下点击空位补图：记下目标槽位，下一次选文件即占用它
let pendingSlot = 0;
function takeImgSlot() {
  const s = pendingSlot;
  pendingSlot = 0;
  return s && !images.some(f => f.slot === s) ? s : nextImgSlot();
}
$("fileImg").addEventListener("cancel", () => { pendingSlot = 0; });

function delFile(kind, i) {
  (kind === "img" ? images : kind === "vid" ? videos : audios).splice(i, 1);
  // 固定位置模式下删除保留空槽位（其余图编号不变），否则按新顺序连续重排
  if (kind === "img" && !$("fixPos").checked) renumberSlots();
  renderFiles();
}

// ---------- 替换参考文件（放大预览中拖入文件 / 拖入缩略图，或点"替换…"选文件） ----------
// 保持原槽位号不变，替换后重绘缩略图并刷新预览内容
function replaceRefFile(kind, idx, file) {
  const list = kind === "vid" ? videos : images;
  if (!list[idx]) return;
  pvReset();
  const r = new FileReader();
  r.onload = ev => {
    const item = { name: file.name, dataUrl: ev.target.result };
    if (kind === "img") item.slot = list[idx].slot || nextImgSlot();
    list[idx] = item;
    if (kind === "vid") measureVidDur(item);
    renderFiles();
    if (!pvHidden()) pvRender();
    setStatus(`已替换参考${kind === "vid" ? "视频" : "图"}：${file.name}`, "ok");
  };
  r.onerror = () => setStatus(`读取文件失败: ${file.name}`, "error");
  r.readAsDataURL(file);
}

// 用另一个参考文件的副本覆盖指定位置（拖缩略图到放大预览上）
function replaceRefWith(kind, idx, srcIdx) {
  const list = kind === "vid" ? videos : images;
  const src = list[srcIdx];
  if (!list[idx] || !src || srcIdx === idx) return;
  pvReset();
  const item = { name: src.name, dataUrl: src.dataUrl };
  if (kind === "img") item.slot = list[idx].slot || nextImgSlot();
  list[idx] = item;
  if (kind === "vid") measureVidDur(item);
  renderFiles();
  if (!pvHidden()) pvRender();
  setStatus(`已替换参考${kind === "vid" ? "视频" : "图"}：${src.name}`, "ok");
}

// 预览工具条"替换…"按钮：按当前预览类型弹出文件选择
$("fileReplace").addEventListener("change", e => {
  const f = e.target.files[0];
  if (f) replaceRefFile(PV.kind, PV.idx, f);
  e.target.value = "";
});

// 拖放事件里是否带有外部文件（区别于缩略图之间的 x-h3ref 调序拖动）
const hasFileDrag = e => {
  const t = e.dataTransfer && [...(e.dataTransfer.types || [])];
  return !!t && t.includes("Files");
};

// 拖文件到单个参考图缩略图上：用第一个合法图片覆盖该位置
function dropReplaceImg(idx, files) {
  const f = [...(files || [])].find(f => ACCEPT_IMG.includes(sniffMime(f)));
  if (!f) { setStatus("请拖入 JPG/PNG/WEBP 图片", "error"); return; }
  replaceRefFile("img", idx, f);
}

// 固定位置模式下拖文件到空槽位上：读取后占用该槽位
function fillSlotWithFile(s, file) {
  const r = new FileReader();
  r.onload = ev => {
    images.push({ name: file.name, dataUrl: ev.target.result, slot: s });
    renderFiles();
    setStatus(`已补充 图${s}：${file.name}`, "ok");
  };
  r.onerror = () => setStatus(`读取文件失败: ${file.name}`, "error");
  r.readAsDataURL(file);
}

// 单张参考图缩略图；dispIdx 是界面上的显示序号（固定模式下即槽位号）
function makeImgThumb(i, dispIdx, fixPos, drag) {
  const w = wf(), f = images[i];
  const d = document.createElement("div");
  d.className = "thumb" + (fixPos ? " locked" : "");
  let tag = "";
  if (w && w.kind === "firstlast") tag = dispIdx === 1 ? "首帧" : "尾帧";
  // 固定位置开启时显示固定槽位号（删除中间的图后其余编号不变）；关闭时按当前顺序编号
  const pos = fixPos ? (f.slot || dispIdx) : dispIdx;
  d.innerHTML = `<div class="pos">${pos}</div><img src="${esc(f.dataUrl)}">${tag ? `<div class="tag">${tag}</div>` : ""}<div class="del" onclick="delFile('img',${i})">×</div>`;
  d.querySelector("img").onclick = () => pvOpen("img", i);
  // 固定位置模式下位置锁定、不可拖动（替换为拖文件到预览上，或用预览工具条的"替换…"）
  d.draggable = !fixPos;
  d.ondragstart = e => {
    drag.idx = i;
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("application/x-h3ref", "img:" + i);
  };
  d.ondragover = e => {
    if (hasFileDrag(e)) {               // 外部文件：任何模式都接受，松开即覆盖该图
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      d.classList.add("drag-over");
      return;
    }
    if (fixPos) return;                 // 位置锁定：不接受调序放置，也就无法换位
    e.preventDefault();
    if (drag.idx >= 0 && drag.idx !== i) d.classList.add("drag-over");
  };
  d.ondragleave = () => d.classList.remove("drag-over");
  d.ondrop = e => {
    if (hasFileDrag(e)) {
      e.preventDefault();
      e.stopPropagation();
      d.classList.remove("drag-over");
      dropReplaceImg(i, e.dataTransfer.files);
      return;
    }
    e.preventDefault();
    d.classList.remove("drag-over");
    if (fixPos || drag.idx < 0 || drag.idx === i) return;
    const [moved] = images.splice(drag.idx, 1);
    images.splice(i, 0, moved);
    renumberSlots();
    renderFiles();
  };
  d.ondragend = () => { drag.idx = -1; };
  return d;
}

// 固定位置模式下被删除留下的空槽位：显示为占位块，点击可补图
function makeEmptySlot(s) {
  const d = document.createElement("div");
  d.className = "thumb empty";
  d.title = `图${s} 位置空缺，点击补一张图（关闭固定位置可重排）`;
  d.innerHTML = `<div class="pos">${s}</div><div class="ph">＋</div>`;
  d.onclick = () => { pendingSlot = s; $("fileImg").click(); };
  // 也可以直接把图片文件拖到空位上补图
  d.ondragover = e => {
    if (!hasFileDrag(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    d.classList.add("drag-over");
  };
  d.ondragleave = () => d.classList.remove("drag-over");
  d.ondrop = e => {
    e.preventDefault();
    e.stopPropagation();
    d.classList.remove("drag-over");
    const f = [...(e.dataTransfer.files || [])].find(f => ACCEPT_IMG.includes(sniffMime(f)));
    if (!f) { setStatus("请拖入 JPG/PNG/WEBP 图片", "error"); return; }
    fillSlotWithFile(s, f);
  };
  return d;
}

// 音频 chip / 视频缩略图的构建（生成页与模块页两处容器复用）
function makeAudChip(i) {
  const d = document.createElement("div");
  d.className = "chip";
  d.innerHTML = `<span>🎵 ${esc(audios[i].name)}</span><div class="del" onclick="delFile('aud',${i})">×</div>`;
  return d;
}

function makeVidPrev(i) {
  const f = videos[i];
  const d = document.createElement("div");
  d.className = "vprev";
  d.draggable = true;
  d.ondragstart = e => {
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("application/x-h3ref", "vid:" + i);
  };
  d.appendChild(window.VPlayer.create(f.dataUrl));
  const cap = document.createElement("div");
  cap.className = "cap";
  cap.title = f.name;
  cap.textContent = f.name + (f.dur ? `（${f.dur}s）` : "");
  d.appendChild(cap);
  const del = document.createElement("div");
  del.className = "del";
  del.textContent = "×";
  del.onclick = () => delFile("vid", i);
  d.appendChild(del);
  // 视频画面点击是播放/暂停，放大预览用左上角的 ⛶ 按钮
  const zoom = document.createElement("div");
  zoom.className = "zoom";
  zoom.textContent = "⛶";
  zoom.title = "放大预览";
  zoom.onclick = () => pvOpen("vid", i);
  d.appendChild(zoom);
  // 拖视频文件到缩略图上直接覆盖该参考视频
  d.ondragover = e => {
    if (!hasFileDrag(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    d.classList.add("drag-over");
  };
  d.ondragleave = () => d.classList.remove("drag-over");
  d.ondrop = e => {
    e.preventDefault();
    e.stopPropagation();
    d.classList.remove("drag-over");
    const f = [...(e.dataTransfer.files || [])].find(f => ACCEPT_VID.includes(sniffMime(f)));
    if (!f) { setStatus("请拖入 MP4/WebM 视频", "error"); return; }
    replaceRefFile("vid", i, f);
  };
  return d;
}

function renderFiles() {
  const w = wf();
  const fixPos = $("fixPos").checked;
  const drag = { idx: -1 };
  document.querySelectorAll(".js-img-list").forEach(il => {
    il.innerHTML = "";
    if (fixPos) {
      // 按槽位号从小到大渲染，中间被删掉的槽位留空占位
      const bySlot = new Map();
      images.forEach((f, i) => { if (f.slot && !bySlot.has(f.slot)) bySlot.set(f.slot, i); });
      const maxSlot = images.reduce((m, f) => Math.max(m, f.slot || 0), 0);
      for (let s = 1; s <= maxSlot; s++) {
        il.appendChild(bySlot.has(s) ? makeImgThumb(bySlot.get(s), s, fixPos, drag) : makeEmptySlot(s));
      }
    } else {
      images.forEach((f, i) => il.appendChild(makeImgThumb(i, i + 1, fixPos, drag)));
    }
  });
  const vl = $("vidList");
  vl.querySelectorAll(".vpl").forEach(p => p.destroy && p.destroy()); // 释放旧播放器解码资源
  vl.innerHTML = "";
  videos.forEach((f, i) => {
    const d = document.createElement("div");
    d.className = "vprev";
    d.draggable = true;
    d.ondragstart = e => {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("application/x-h3ref", "vid:" + i);
    };
    d.appendChild(window.VPlayer.create(f.dataUrl));
    const cap = document.createElement("div");
    cap.className = "cap";
    cap.title = f.name;
    cap.textContent = f.name + (f.dur ? `（${f.dur}s）` : "");
    d.appendChild(cap);
    const del = document.createElement("div");
    del.className = "del";
    del.textContent = "×";
    del.onclick = () => delFile("vid", i);
    d.appendChild(del);
    // 视频画面点击是播放/暂停，放大预览用左上角的 ⛶ 按钮
    const zoom = document.createElement("div");
    zoom.className = "zoom";
    zoom.textContent = "⛶";
    zoom.title = "放大预览";
    zoom.onclick = () => pvOpen("vid", i);
    d.appendChild(zoom);
    // 拖视频文件到缩略图上直接覆盖该参考视频
    d.ondragover = e => {
      if (!hasFileDrag(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      d.classList.add("drag-over");
    };
    d.ondragleave = () => d.classList.remove("drag-over");
    d.ondrop = e => {
      e.preventDefault();
      e.stopPropagation();
      d.classList.remove("drag-over");
      const f = [...(e.dataTransfer.files || [])].find(f => ACCEPT_VID.includes(sniffMime(f)));
      if (!f) { setStatus("请拖入 MP4/WebM 视频", "error"); return; }
      replaceRefFile("vid", i, f);
    };
    vl.appendChild(d);
  document.querySelectorAll(".js-aud-list").forEach(al => {
    al.innerHTML = "";
    audios.forEach((f, i) => al.appendChild(makeAudChip(i)));
  });
  document.querySelectorAll(".js-vid-list").forEach(vl => {
    stopMedia(vl);          // 先停掉正在播放的参考视频，避免移除后仍在后台解码发声
    vl.innerHTML = "";
    videos.forEach((f, i) => vl.appendChild(makeVidPrev(i)));
  });
  if (w) renderFormCounts(w);
}

// ---------- 自动匹配（点击按钮时匹配一次） ----------
function matchNow() {
  const w = wf();
  const nI = images.length, nA = audios.length;
  const dur = +$("duration").value || 5;
  let id;
  if (nA >= 1 && nI === 1) id = "minimax_h3_image_audio_to_video";
  else if (nA >= 1) id = dur > 10 ? "minimax_h3_image_audio_to_video_v2_15s" : "minimax_h3_image_audio_to_video_v2";
  else if (nI === 0) id = "minimax_h3_lightx2v_no_pic";
  else if (nI === 2) id = "minimax_h3_lightx2v";
  else id = dur > 10 ? "minimax_h3_lightx2v_v5_15s" : "minimax_h3_lightx2v_v5";
  const target = CATALOG.find(x => x.id === id);
  if (!target) {
    $("autoInfo").textContent = PLATFORM === "autodl" ? "" : "当前平台暂不支持自动匹配，请手动选择工作流";
    return;
  }
  if (w && (w.kind === "tts" || w.kind === "vidref")) {
    $("autoInfo").textContent = "语音合成 / 动作迁移为手动选择，不参与自动匹配";
    return;
  }
  if (id !== selectedId) {
    selectedId = id;
    renderList(); renderForm();
    saveSettings();
  }
  $("autoInfo").textContent = `→ ${target.name}`;
  setStatus(`已匹配：${target.name}`);
}

// ---------- 参考文件内容标识（画布节点按它绑定，删图/重排/重启后重新加载都能找回同一文件） ----------
// dataUrl 全文哈希对大视频太慢：采样 首/中/尾 各 1MB + 全长，FNV-1a；结果缓存在条目 _h 上
function refHash(f) {
  if (f._h) return f._h;
  const s = f.dataUrl || "", n = s.length, CH = 1 << 20;
  let h = 0x811c9dc5;
  const mix = str => { for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } };
  if (n <= CH * 3) mix(s);
  else { mix(s.slice(0, CH)); const m = (n - CH) >> 1; mix(s.slice(m, m + CH)); mix(s.slice(-CH)); }
  f._h = "h" + h.toString(36) + "." + n.toString(36);
  return f._h;
}

// ---------- 提交 ----------
// 固定位置开启时按槽位号发送，删除腾出的空位用空串占位（后端跳过空串但保留 ref_image_N 的下标）；
// 画布上的 AutoDL API 节点也复用这份参考图顺序
function refImageUrls() {
  if (!$("fixPos").checked) return images.map(f => f.dataUrl);
  const bySlot = new Map(images.map(f => [f.slot, f.dataUrl]));
  const maxSlot = Math.max(0, ...images.map(f => f.slot || 0));
  const out = [];
  for (let s = 1; s <= maxSlot; s++) out.push(bySlot.get(s) || "");
  return out;
}

// 已组装好 payload 的提交出口：生成页 submit() 与画布 API 节点共用；返回是否提交成功
async function submitPayload(payload, btnEl) {
  const goBtn = btnEl || btn;
  if (goBtn.disabled) return false;  // 提交中（或其它入口已在提交）直接拦截，防止重复计费提交
  goBtn.disabled = true;
  setStatus("提交中...");
  let ok = false;
  try {
    const err = await window.goSubmit(JSON.stringify(payload));
    if (err) setStatus(err, "error");
    else ok = true;
  } catch (e) {
    setStatus("调用失败: " + e, "error");
  }
  goBtn.disabled = false;
  return ok;
}

// promptOverride：模块生成页直接传入组装好的提示词提交；省略时用生成页提示词框。
// btnEl：要禁用的生成按钮（模块页传入自己的按钮）
async function submit(promptOverride, btnEl) {
  const w = wf(); if (!w) { setStatus("请选择工作流", "error"); return; }
  saveSettings();
  // 动作迁移按参考视频时长计费：元数据未读出（dur 为空/0）时提交会按 0 秒计，先拦下
  if (w.kind === "vidref" && !(videos[0] && videos[0].dur > 0)) {
    setStatus(videos[0] ? "视频时长读取中或读取失败，请稍候重试" : "请先添加参考视频", "error");
    return;
  }
  const promptText = (promptOverride !== undefined ? promptOverride : $("prompt").value).trim();
  const seedStr = $("seed").value.trim();
  let seed = null;
  if ((w.kind === "vidref" || w.kind === "multi" || w.kind === "multiaudio") && seedStr !== "") {
    seed = Number(seedStr);
    if (!Number.isInteger(seed)) { setStatus("Seed 必须是整数", "error"); return; }
  }
  if (w.kind === "vidref" && !(videos[0] && videos[0].dur)) {
    setStatus("参考视频缺失或时长未知，无法按秒计费", "error");
    return;
  }
  const payload = {
    platform: PLATFORM,
    workflow_id: w.id,
    prompt: promptText,
    duration: w.kind === "vidref" ? Math.round((videos[0] && videos[0].dur) || 0) : (+$("duration").value || w.dur_def),
    resolution: $("resolution").value,
    watermark: $("watermark").checked,
    prompt_extend: $("promptExtend").checked,
    self_correction: $("selfCorrection").checked,
    count: Math.min(Math.max(+$("genCount").value || 1, 1), MAX_GEN),
    images: refImageUrls(),
    audios: audios.map(f => f.dataUrl),
    videos: videos.map(f => f.dataUrl),
    seed
  };
  if (!promptText && w.kind !== "lipsync" && w.kind !== "vidref" && !(await dlgConfirm("提示词为空，仍要提交吗？"))) return;
  await submitPayload(payload, btnEl);
}

// ---- 任务队列（Go 侧推送完整快照） ----
const TASK_STATUS = {
  QUEUED:   ["排队中", "var(--warn)"],
  RUNNING:  ["运行中", "var(--accent)"],
  SUCCESS:  ["完成",   "var(--ok)"],
  FAILED:   ["失败",   "var(--err)"],
  CANCELED: ["已取消", "var(--text-faint)"]
};
let knownTaskIds = new Set();
let terminalSeen = new Set();
let TASKS = [];   // 最近一次队列快照（画布队列抽屉共用）

window.onTasks = tasks => {
  tasks = tasks || [];
  TASKS = tasks;
  renderTasks(tasks);
  if (window.ncQueueTick) ncQueueTick(tasks);   // 画布队列抽屉：刷新角标与列表
  const ids = new Set(tasks.map(t => t.id));
  for (const id of knownTaskIds) if (!ids.has(id)) knownTaskIds.delete(id);
  for (const id of terminalSeen) if (!ids.has(id)) terminalSeen.delete(id);
  for (const t of tasks) {
    if (!knownTaskIds.has(t.id)) {
      knownTaskIds.add(t.id);
      setStatus(`已加入队列 (${t.id})`);
    }
    if ((t.status === "SUCCESS" || t.status === "FAILED") && !terminalSeen.has(t.id)) {
      terminalSeen.add(t.id);
      beep(t.status === "SUCCESS" ? 880 : 220);
      if (t.status === "SUCCESS") {
        setStatus(`${t.id} 完成，已保存 ${(t.files || []).length} 个文件`, "ok");
        if ((t.files || []).length) previewTask(t);   // 完成即出结果预览，不用再点
      }
      else setStatus(`${t.id} 失败: ${t.error}`, "error");
      ncApiTaskDone(t);   // 画布 API 节点提交的任务：把结果更新到连着的输出视频节点（无 src 时内部直接返回）
      if (!$("historyPanel").classList.contains("hidden")) loadHistory();
    }
  }
};

function renderTasks(tasks) {
  const box = $("queueBox"), el = $("taskList");
  box.classList.toggle("hidden", tasks.length === 0);
  el.innerHTML = "";
  [...tasks].reverse().forEach(t => {
    const [label, color] = TASK_STATUS[t.status] || [t.status, "var(--text-dim)"];
    const d = document.createElement("div");
    d.className = "task-item";
    d.innerHTML =
      `<div class="trow"><span class="tseq">#${esc(t.id.replace(/^q/, ""))}</span><span class="tname">${esc(t.wf_name)}</span>` +
      `<span class="tbadge" style="color:${color};border-color:${color}">${label}</span>` +
      `<span class="ttime" title="提交时间">${esc((t.created_at || "").slice(5))}</span>` +
      (t.elapsed ? `<span class="telapsed">${t.elapsed}s</span>` : "") +
      (t.cost > 0 ? `<span class="tcost">预估 ¥${t.cost.toFixed(2)}</span>` : "") +
      (t.status === "RUNNING" && t.remote_status ? `<span class="telapsed">${esc(t.remote_status)}</span>` : "") +
      (t.status === "FAILED" || t.status === "CANCELED" ? `<button class="tcancel tretry">重试</button>` : "") +
      `<button class="tcancel">删除</button>` +
      `</div>` +
      (t.prompt ? `<div class="tprompt" title="${esc(t.prompt)}">${esc(t.prompt)}</div>` : "") +
      (t.error ? `<div class="terr">${esc(t.error)}</div>` : "");
    const rb = d.querySelector(".tretry");
    if (rb) rb.onclick = async e => {
      e.stopPropagation();
      const err = await window.goRetryTask(t.id);
      if (err) setStatus(err, "error");
      else setStatus(`已重新加入队列`, "ok");
    };
    const cb = d.querySelector(".tcancel:not(.tretry)");
    if (cb) cb.onclick = async e => {
      e.stopPropagation();
        if (t.status === "QUEUED" || t.status === "RUNNING") {
          let msg = `任务 #${t.id.replace(/^q/, "")} 未完成，确定要删除吗？`;
          if (t.status === "RUNNING") msg += "\n（已提交到服务端的任务无法中断，删除后仍会在后台完成并写入历史）";
          if (!(await dlgConfirm(msg, { title: "删除任务", danger: true }))) return;
        }
      const err = await window.goDeleteTask(t.id);
      if (err) setStatus(err, "error");
    };
    if (t.status === "SUCCESS" && (t.files || []).length) {
      d.classList.add("clickable");
      d.title = "点击预览结果";
      d.onclick = () => previewTask(t);
    }
    el.appendChild(d);
  // 生成页与模块页各有一份队列（.js-queue-box / .js-task-list），内容一致
  document.querySelectorAll(".js-queue-box").forEach(b => b.classList.toggle("hidden", tasks.length === 0));
  document.querySelectorAll(".js-task-list").forEach(el => {
    el.innerHTML = "";
    [...tasks].reverse().forEach(t => el.appendChild(makeTaskItem(t)));
  });
}

function makeTaskItem(t) {
  const [label, color] = TASK_STATUS[t.status] || [esc(t.status), "var(--text-dim)"];
  const d = document.createElement("div");
  d.className = "task-item";
  d.innerHTML =
    `<div class="trow"><span class="tseq">#${esc(t.id.replace(/^q/, ""))}</span><span class="tname">${esc(t.wf_name)}</span>` +
    `<span class="tbadge" style="color:${color};border-color:${color}">${label}</span>` +
    (t.elapsed ? `<span class="telapsed">${t.elapsed}s</span>` : "") +
    (t.cost > 0 ? `<span class="tcost">预估 ¥${t.cost.toFixed(2)}</span>` : "") +
    (t.status === "RUNNING" && t.remote_status ? `<span class="telapsed">${esc(t.remote_status)}</span>` : "") +
    (t.status === "FAILED" || t.status === "CANCELED" ? `<button class="tcancel tretry">重试</button>` : "") +
    `<button class="tcancel">删除</button>` +
    `</div>` +
    (t.prompt ? `<div class="tprompt" title="${esc(t.prompt)}">${esc(t.prompt)}</div>` : "") +
    (t.error ? `<div class="terr">${esc(t.error)}</div>` : "");
  const rb = d.querySelector(".tretry");
  if (rb) rb.onclick = async e => {
    e.stopPropagation();
    const err = await window.goRetryTask(t.id);
    if (err) setStatus(err, "error");
    else setStatus(`已重新加入队列`, "ok");
  };
  const cb = d.querySelector(".tcancel:not(.tretry)");
  if (cb) cb.onclick = async e => {
    e.stopPropagation();
    if (t.status === "QUEUED" || t.status === "RUNNING") {
      let msg = `任务 #${t.id.replace(/^q/, "")} 未完成，确定要删除吗？`;
      if (t.status === "RUNNING") msg += "\n（已提交到服务端的任务无法中断，删除后仍会在后台完成并写入历史）";
      if (!(await dlgConfirm(msg, { title: "删除任务", danger: true }))) return;
    }
    const err = await window.goDeleteTask(t.id);
    if (err) setStatus(err, "error");
  };
  if (t.status === "SUCCESS" && (t.files || []).length) {
    d.classList.add("clickable");
    d.title = "点击预览结果";
    d.onclick = () => previewTask(t);
  }
  return d;
}

// 点击已完成任务：在下方预览区展示结果；
// 图片点击可放大浏览（←/→ 在本次结果的图片间切换）
function previewTask(t) {
  const pv = $("preview");
  if (!pv) return;
  stopMedia(pv);
  pv.innerHTML = "";
  const imgs = [];
  (t.files || []).forEach(f => {
    if (!f) return; // 任务快照里可能出现空项，跳过避免 fileName 抛错
    // 静态服务把 /files/ 映射到输出目录本身，只能用文件名，
    // 传全路径会变成 /files/E:%5Cgithub%5C... 而 404
    const name = fileName(f);
    const src = FILE_BASE + encodeURIComponent(name);
    let zoomIdx = -1;
    if (FILE_BASE && /\.(png|jpg|jpeg|webp)$/i.test(name)) {
      zoomIdx = imgs.length;
      imgs.push({ name, dataUrl: src });
    }
    if (FILE_BASE) {
      const el = makeMediaEl(src);
    const name = fileName(f);   // t.files 存的是绝对路径，URL 只能取文件名部分
    let zoomIdx = -1;
    if (FILE_BASE && /\.(png|jpg|jpeg|webp)$/i.test(name)) {
      zoomIdx = imgs.length;
      imgs.push({ name, dataUrl: FILE_BASE + encodeURIComponent(name) });
    }
    if (FILE_BASE) {
      const el = makeMediaEl(FILE_BASE + encodeURIComponent(name));
      if (zoomIdx >= 0) {
        el.style.cursor = "zoom-in";
        el.onclick = () => pvOpenList(imgs, zoomIdx);
      }
      pv.appendChild(el);
    }
    const fd = document.createElement("div");
    fd.className = "file";
    fd.textContent = f;
    pv.appendChild(fd);
  });
  setStatus(`预览 ${t.id} 的生成结果`);
}

// 清除已结束的任务（成功/失败/取消）
async function clearFinishedTasks() {
  const n = await window.goClearFinishedTasks();
  setStatus(n > 0 ? `已清除 ${n} 个已结束任务` : "没有已结束的任务", "ok");
}

// 清空队列；运行中的任务无法中断会保留
async function clearAllTasks() {
  try {
    const r = JSON.parse(await window.goClearAllTasks());
    let msg = `已清除 ${r.removed} 个任务`;
    if (r.running > 0) msg += `，${r.running} 个运行中的任务保留`;
    setStatus(msg, "ok");
  } catch (e) {
    setStatus("清空队列失败: " + (e && e.message || e), "error");
  }
}

// ---------- 预设 ----------
let PRESETS = [];

async function loadPresets() {
  try { PRESETS = JSON.parse(await window.goGetPresets()) || []; } catch (e) { PRESETS = []; }
  renderPresets();
}

function renderPresets() {
  const el = $("presetList");
  el.innerHTML = "";
  const kw = ($("presetFilter").value || "").trim().toLowerCase();
  PRESETS.map((p, i) => ({ p, i }))
    .filter(({ p }) => !kw || p.name.toLowerCase().includes(kw) || (p.prompt || "").toLowerCase().includes(kw))
    .forEach(({ p, i }) => {
    const d = document.createElement("div");
    d.className = "preset-item";
    d.innerHTML =
      `<div style="min-width:0"><div class="pname"><span class="idx">${i + 1}.</span> ${esc(p.name)}</div>` +
      `<div class="pmeta">${(p.images || []).length}图 ${(p.audios || []).length}音频 ${(p.videos || []).length}视频 · ${esc(p.created_at || "")}</div></div>` +
      `<div style="display:flex;align-items:center;gap:8px;flex-shrink:0">` +
      `<span class="psave" title="用当前参数覆盖此预设">更新预设</span>` +
      `<span class="pdel" title="删除预设">×</span></div>`;
    d.title = p.prompt || "";
    d.onclick = () => applyPreset(p);
    d.querySelector(".psave").onclick = async e => {
      e.stopPropagation();
      overwritePreset(p.name);
    };
    d.querySelector(".pdel").onclick = async e => {
      e.stopPropagation();
      await window.goDeletePreset(p.name);
      loadPresets();
    };
    el.appendChild(d);
  });
}

function buildPresetPayload(name) {
  const w = wf();
  if (!w) return null;
  return {
    name,
    platform: PLATFORM,
    workflow_id: w.id,
    prompt: $("prompt").value,
    duration: +$("duration").value || w.dur_def,
    resolution: $("resolution").value,
    watermark: $("watermark").checked,
    prompt_extend: $("promptExtend").checked,
    self_correction: $("selfCorrection").checked,
    count: +$("genCount").value || 1,
    fix_pos: $("fixPos").checked,
    images: images.map(f => ({ name: f.name, data_url: f.dataUrl, slot: f.slot || 0 })),
    audios: audios.map(f => ({ name: f.name, data_url: f.dataUrl })),
    videos: videos.map(f => ({ name: f.name, data_url: f.dataUrl }))
  };
}

async function savePreset() {
  const name = $("presetName").value.trim();
  if (!name) { setStatus("请输入预设名称", "error"); return; }
  const payload = buildPresetPayload(name);
  if (!payload) { setStatus("请选择工作流", "error"); return; }
  const err = await window.goSavePreset(JSON.stringify(payload));
  if (err) { setStatus("保存预设失败: " + err, "error"); return; }
  $("presetName").value = "";
  setStatus(`预设已保存：${name}`, "ok");
  loadPresets();
}

// 列表项"更新预设"按钮：用当前参数覆盖保存该预设（名称不变）
async function overwritePreset(name) {
  const payload = buildPresetPayload(name);
  if (!payload) { setStatus("请选择工作流", "error"); return; }
  const err = await window.goSavePreset(JSON.stringify(payload));
  if (err) { setStatus("保存预设失败: " + err, "error"); return; }
  setStatus(`已用当前参数覆盖预设：${name}`, "ok");
  loadPresets();
}

// 导出/导入：Go 侧约定 空串=取消，"!"开头=错误，其余=成功提示
// 名称框里有匹配的预设时只导出该条，默认文件名用预设名
async function exportPresets() {
  const r = await window.goExportPresets($("presetName").value.trim());
  if (!r) return;
  if (r.startsWith("!")) { setStatus("导出失败: " + r.slice(1), "error"); return; }
  setStatus(r, "ok");
}

async function importPresets() {
  const r = await window.goImportPresets();
  if (!r) return;
  if (r.startsWith("!")) { setStatus("导入失败: " + r.slice(1), "error"); return; }
  setStatus(r, "ok");
  loadPresets();
}

// 预设的参考文件：新格式存的是 presets/ 目录内的文件名（f.file），
// 经本地静态服务取回并转回 data_url 以复用提交链路；兼容旧格式残留的 data_url
async function urlToDataURL(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error("HTTP " + r.status);
  const blob = await r.blob();
  return await new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(fr.result);
    fr.onerror = () => rej(fr.error || new Error("读取失败"));
    fr.readAsDataURL(blob);
  });
}

async function presetToFormList(list) {
  const out = [];
  for (const f of list || []) {
    try {
      let url;
      if (f.file && PRESETS_BASE) url = await urlToDataURL(PRESETS_BASE + encodeURIComponent(f.file));
      else url = f.data_url;
      if (f.mime && url.startsWith("data:")) url = url.replace(/^data:[^;]+/, "data:" + f.mime);
      out.push({ name: f.name, dataUrl: url, slot: f.slot || 0 });
    } catch (e) {
      setStatus(`参考文件加载失败，已跳过: ${f.name}`, "error");
    }
  }
  return out;
}

let presetToken = 0; // 预设加载令牌：只应用最后一次请求的结果，丢弃过期响应
async function applyPreset(p) {
  const token = ++presetToken;
  if (p.platform && p.platform !== PLATFORM) {
    $("platform").value = p.platform;
    await loadPlatform(p.platform);
    if (token !== presetToken || PLATFORM !== p.platform) return;
  }
  if (CATALOG.some(x => x.id === p.workflow_id)) selectWorkflow(p.workflow_id);
  setPrompt(p.prompt || "");
  const w = wf();
  if (w && w.kind !== "tts" && p.duration) {
    $("duration").value = Math.min(Math.max(p.duration, w.dur_min), w.dur_max);
  }
  if (p.resolution && [...$("resolution").options].some(o => o.value === p.resolution)) {
    $("resolution").value = p.resolution;
  }
  // 开关：预设没记录时保持当前设置（watermark 默认关，其余默认开）
  if (typeof p.watermark === "boolean") $("watermark").checked = p.watermark;
  $("promptExtend").checked = typeof p.prompt_extend === "boolean" ? p.prompt_extend : $("promptExtend").checked;
  $("selfCorrection").checked = typeof p.self_correction === "boolean" ? p.self_correction : $("selfCorrection").checked;
  if (p.count) $("genCount").value = Math.min(Math.max(p.count, 1), MAX_GEN);
  $("fixPos").checked = !!p.fix_pos;
  const imgs = await presetToFormList(p.images);
  if (token !== presetToken) return;
  images = imgs;
  // 旧预设没有记录槽位号（或槽位号重复），按顺序补齐，保留有效的空位布局
  normalizeSlots();
  const auds = await presetToFormList(p.audios);
  if (token !== presetToken) return;
  audios = auds;
  const vids = await presetToFormList(p.videos);
  if (token !== presetToken) return;
  videos = vids;
  $("presetName").value = p.name || "";
  renderFiles();
  saveSettings();
  showTab("gen");
  setStatus(`已加载预设：${p.name}`, "ok");
}
