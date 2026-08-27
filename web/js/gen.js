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

const KIND_NAMES = { text: "文生视频", firstlast: "首尾帧", multi: "多图", multiaudio: "多图多音频", lipsync: "对口型", tts: "语音合成", vidref: "动作迁移" };

const wf = () => CATALOG.find(w => w.id === selectedId);

// ---------- 提示词框事件（autoGrow/updatePromptCount 在 util.js） ----------
promptEl.addEventListener("input", () => { autoGrow(promptEl); updatePromptCount(); });
// Ctrl+Enter 直接提交
promptEl.addEventListener("keydown", e => {
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); submit(); }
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
  sel.value = d.default || d.platforms[0].id;
  await loadPlatform(sel.value);
  return true;
}

async function onPlatformChange() { await loadPlatform($("platform").value); }

let settingsReady = false;

async function loadPlatform(pid) {
  PLATFORM = pid;
  const d = JSON.parse(await window.goGetCatalog(pid));
  if (d.error) { setStatus(d.error, "error"); return; }
  CATALOG = d.workflows; DEFAULTS = d;
  FILE_BASE = d.file_base || "";
  PROMPTS_BASE = d.prompts_base || "";
  PRESETS_BASE = d.presets_base || "";
  images = []; audios = []; videos = [];
  const st = d.settings || {};
  // 工作流：优先恢复上次使用的
  const defWf = st.workflow_id && CATALOG.some(w => w.id === st.workflow_id) ? st.workflow_id
    : (CATALOG.some(w => w.id === d.default_wf) ? d.default_wf : CATALOG[0].id);
  selectWorkflow(defWf);
  // 恢复上次的提示词 / 时长 / 分辨率
  if (st.prompt) $("prompt").value = st.prompt;
  else if (d.params && d.params.prompt) $("prompt").value = d.params.prompt;
  autoGrow($("prompt"));
  updatePromptCount();
  const w = wf();
  if (st.duration && w && w.kind !== "tts") {
    $("duration").value = Math.min(Math.max(st.duration, w.dur_min), w.dur_max);
  }
  if (st.resolution && [...$("resolution").options].some(o => o.value === st.resolution)) {
    $("resolution").value = st.resolution;
  }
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
    theme: THEME
  }));
}
["prompt", "duration", "resolution"].forEach(id => $(id).addEventListener("change", saveSettings));

// ---------- 工作流列表 ----------
function renderList() {
  const el = $("wflist");
  el.innerHTML = "";
  CATALOG.forEach(w => {
    const d = document.createElement("div");
    d.className = "wf-item" + (w.id === selectedId ? " sel" : "");
    d.innerHTML = `<span>${w.name}</span><span class="kind">${KIND_NAMES[w.kind] || ""}</span>`;
    d.onclick = () => selectWorkflow(w.id);
    el.appendChild(d);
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
  $("durBox").classList.toggle("hidden", noDurRes);
  $("resBox").classList.toggle("hidden", noDurRes);
  $("seedBox").classList.toggle("hidden", k !== "vidref");
  $("vidBox").classList.toggle("hidden", k !== "vidref");
  $("durLabel").textContent = w.dur_label || "时长（秒）";

  if (!noDurRes) {
    const dur = $("duration");
    dur.min = w.dur_min; dur.max = w.dur_max;
    if (+dur.value < w.dur_min || +dur.value > w.dur_max) dur.value = w.dur_def;
    const sel = $("resolution"), prev = sel.value;
    sel.innerHTML = "";
    w.resolutions.forEach(r => {
      const o = document.createElement("option");
      o.value = o.textContent = r;
      sel.appendChild(o);
    });
    sel.value = w.resolutions.includes(prev) ? prev : w.def_res;
  }

  renderFiles();
}

function renderFormCounts(w) {
  $("imgLabel").textContent = `参考图片（${images.length}/9）` +
    (w.max_images === 0 ? "，当前工作流不使用" : w.min_images ? `，至少${w.min_images}张` : "");
  $("audLabel").textContent = `参考音频（${audios.length}/3）` +
    (w.max_audio === 0 ? "，当前工作流不使用" : w.min_audio ? `，至少${w.min_audio}段` : "");
  $("vidLabel").textContent = `参考视频（${videos.length}/1）` +
    (w.min_video ? `，至少${w.min_video}个` : "");
}

// ---------- 文件 ----------
const ACCEPT_IMG = ["image/jpeg", "image/png", "image/webp"];
const ACCEPT_AUD = ["audio/mpeg", "audio/wav", "audio/mp4", "audio/flac"];
const ACCEPT_VID = ["video/mp4", "video/webm"];
const MAX_IMG = 9, MAX_AUD = 3, MAX_VID = 1;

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
    let mime = f.type;
    if (kind === "aud" && mime === "video/mp4") mime = "audio/mp4"; // MP4 视频按音频处理
    if (!accept.includes(mime)) { setStatus(`不支持的类型: ${f.name}（${f.type || "未知"}）`, "error"); continue; }
    const r = new FileReader();
    r.onload = ev => {
      let url = ev.target.result;
      if (mime !== f.type) url = url.replace(/^data:[^;]+/, "data:" + mime);
      const entry = { name: f.name, dataUrl: url };
      list.push(entry);
      if (kind === "vid") measureVidDur(entry);
      renderFiles();
    };
    r.readAsDataURL(f);
  }
  input.value = "";
}

// 读取参考视频时长（秒），动作迁移按生成视频秒数计费，时长 ≈ 参考视频时长
function measureVidDur(entry) {
  const v = document.createElement("video");
  v.preload = "metadata";
  v.onloadedmetadata = () => { entry.dur = Math.round(v.duration); renderFiles(); };
  v.src = entry.dataUrl;
}

// 拖放区：自动识别图片 / 音频 / 视频（vidref 工作流下 MP4/WebM 归入参考视频，否则 MP4 仍按音频）
const dz = $("dropZone");
["dragenter", "dragover"].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.add("over"); }));
["dragleave", "drop"].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.remove("over"); }));
dz.addEventListener("drop", e => {
  const imgFiles = [], audFiles = [], vidFiles = [];
  const isVidRef = wf() && wf().kind === "vidref";
  for (const f of e.dataTransfer.files) {
    if (ACCEPT_IMG.includes(f.type)) imgFiles.push(f);
    else if (isVidRef && ACCEPT_VID.includes(f.type)) vidFiles.push(f);
    else if (ACCEPT_AUD.includes(f.type) || f.type === "video/mp4") audFiles.push(f);
    else setStatus(`无法识别: ${f.name}（${f.type || "未知类型"}）`, "error");
  }
  if (imgFiles.length) addFiles({ files: imgFiles, value: "" }, "img");
  if (audFiles.length) addFiles({ files: audFiles, value: "" }, "aud");
  if (vidFiles.length) addFiles({ files: vidFiles, value: "" }, "vid");
});

function delFile(kind, i) {
  (kind === "img" ? images : kind === "vid" ? videos : audios).splice(i, 1);
  renderFiles();
}

function renderFiles() {
  const w = wf();
  const il = $("imgList"); il.innerHTML = "";
  images.forEach((f, i) => {
    const d = document.createElement("div");
    d.className = "thumb";
    let tag = "";
    if (w && w.kind === "firstlast") tag = i === 0 ? "首帧" : "尾帧";
    d.innerHTML = `<img src="${esc(f.dataUrl)}">${tag ? `<div class="tag">${tag}</div>` : ""}<div class="del" onclick="delFile('img',${i})">×</div>`;
    d.querySelector("img").onclick = () => openPreview(f.dataUrl, false);
    il.appendChild(d);
  });
  const al = $("audList"); al.innerHTML = "";
  audios.forEach((f, i) => {
    const d = document.createElement("div");
    d.className = "chip";
    d.innerHTML = `<span>🎵 ${esc(f.name)}</span><div class="del" onclick="delFile('aud',${i})">×</div>`;
    al.appendChild(d);
  });
  const vl = $("vidList"); vl.innerHTML = "";
  videos.forEach((f, i) => {
    const d = document.createElement("div");
    d.className = "vprev";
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
    zoom.onclick = () => openPreview(f.dataUrl, true);
    d.appendChild(zoom);
    vl.appendChild(d);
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
  if (!target) return;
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

// ---------- 提交 ----------
async function submit() {
  const w = wf(); if (!w) { setStatus("请选择工作流", "error"); return; }
  saveSettings();
  const seedStr = $("seed").value.trim();
  let seed = null;
  if (w.kind === "vidref" && seedStr !== "") {
    seed = Number(seedStr);
    if (!Number.isInteger(seed)) { setStatus("Seed 必须是整数", "error"); return; }
  }
  const payload = {
    platform: PLATFORM,
    workflow_id: w.id,
    prompt: $("prompt").value.trim(),
    duration: w.kind === "vidref" ? Math.round((videos[0] && videos[0].dur) || 0) : (+$("duration").value || w.dur_def),
    resolution: $("resolution").value,
    images: images.map(f => f.dataUrl),
    audios: audios.map(f => f.dataUrl),
    videos: videos.map(f => f.dataUrl),
    seed
  };
  if (!payload.prompt && w.kind !== "lipsync" && w.kind !== "vidref" && !confirm("提示词为空，仍要提交吗？")) return;
  btn.disabled = true;
  setStatus("提交中...");
  try {
    const err = await window.goSubmit(JSON.stringify(payload));
    if (err) setStatus(err, "error");
  } catch (e) {
    setStatus("调用失败: " + e, "error");
  }
  btn.disabled = false;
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

window.onTasks = tasks => {
  tasks = tasks || [];
  renderTasks(tasks);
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
      if (t.status === "SUCCESS") setStatus(`${t.id} 完成，已保存 ${(t.files || []).length} 个文件`, "ok");
      else setStatus(`${t.id} 失败: ${t.error}`, "error");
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
        if (!confirm(msg)) return;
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
  });
}

// 点击已完成任务：在下方预览区展示结果（复用历史记录的本地文件预览方式）
function previewTask(t) {
  const pv = $("preview");
  pv.innerHTML = "";
  (t.files || []).forEach(f => {
    if (FILE_BASE) pv.appendChild(makeMediaEl(FILE_BASE + encodeURIComponent(fileName(f))));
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
  const r = JSON.parse(await window.goClearAllTasks());
  let msg = `已清除 ${r.removed} 个任务`;
  if (r.running > 0) msg += `，${r.running} 个运行中的任务保留`;
  setStatus(msg, "ok");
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
  PRESETS.filter(p => !kw || p.name.toLowerCase().includes(kw) || (p.prompt || "").toLowerCase().includes(kw))
    .forEach(p => {
    const d = document.createElement("div");
    d.className = "preset-item";
    d.innerHTML =
      `<div style="min-width:0"><div class="pname">${esc(p.name)}</div>` +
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
    images: images.map(f => ({ name: f.name, data_url: f.dataUrl })),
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
      out.push({ name: f.name, dataUrl: url });
    } catch (e) {
      setStatus(`参考文件加载失败，已跳过: ${f.name}`, "error");
    }
  }
  return out;
}

async function applyPreset(p) {
  if (p.platform && p.platform !== PLATFORM) {
    $("platform").value = p.platform;
    await loadPlatform(p.platform);
  }
  if (CATALOG.some(x => x.id === p.workflow_id)) selectWorkflow(p.workflow_id);
  $("prompt").value = p.prompt || "";
  autoGrow($("prompt"));
  updatePromptCount();
  const w = wf();
  if (w && w.kind !== "tts" && p.duration) {
    $("duration").value = Math.min(Math.max(p.duration, w.dur_min), w.dur_max);
  }
  if (p.resolution && [...$("resolution").options].some(o => o.value === p.resolution)) {
    $("resolution").value = p.resolution;
  }
  images = await presetToFormList(p.images);
  audios = await presetToFormList(p.audios);
  videos = await presetToFormList(p.videos);
  $("presetName").value = p.name || "";
  renderFiles();
  saveSettings();
  showTab("gen");
  setStatus(`已加载预设：${p.name}`, "ok");
}
