// 提示词库模块：列表/搜索/编辑弹层/效果图上传/从预设导入/从历史记录导入

let PLIB = [];
let editingId = "", editingImage = "", editingMediaFile = "";

const newPromptId = () => "u" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

function plibStatus(text, cls) { const el = $("plibStatus"); el.textContent = text; el.className = cls || ""; }
function plibEditMsg(text) { $("plibEditMsg").textContent = text || ""; }

async function loadPromptLib() {
  try { PLIB = JSON.parse(await window.goGetPrompts()) || []; } catch (e) { PLIB = []; }
  renderPromptLib();
}

function renderPromptLib() {
  const grid = $("plibGrid");
  grid.querySelectorAll(".vpl").forEach(p => p.destroy && p.destroy()); // 释放旧卡片中的视频解码资源
  grid.innerHTML = "";
  grid._cards = [];
  const kw = ($("plibFilter").value || "").trim().toLowerCase();
  const list = PLIB.filter(e => !kw || e.name.toLowerCase().includes(kw) || (e.content || "").toLowerCase().includes(kw));
  if (!list.length) {
    grid.innerHTML = '<div class="hist-empty">暂无提示词，点击"新建"，或从预设 / 历史记录导入</div>';
    return;
  }
  list.forEach(e => {
    const card = document.createElement("div");
    card.className = "hist-card";

    const media = document.createElement("div");
    media.className = "hist-media";
    if (e.image && PROMPTS_BASE) {
      media.appendChild(makeMediaEl(PROMPTS_BASE + encodeURIComponent(e.image)));
      watchMasonryMedia(media, grid);
    } else if (e.media_file && FILE_BASE) {
      media.appendChild(makeMediaEl(FILE_BASE + encodeURIComponent(e.media_file)));
      watchMasonryMedia(media, grid);
    } else {
      media.innerHTML = '<div class="fail" style="color:var(--text-faint)">无预览</div>';
    }
    card.appendChild(media);

    const body = document.createElement("div");
    body.className = "hist-body";
    body.innerHTML =
      `<div class="wfname">${esc(e.name)}</div>` +
      (e.content ? `<div class="hprompt" title="${esc(e.content)}">${esc(e.content)}</div>` : "") +
      `<div class="meta">${esc(e.created_at || "")}</div>`;
    card.appendChild(body);

    const foot = cardFoot();

    foot.appendChild(mkBtn("使用", () => usePrompt(e), "hist-del"));
    foot.appendChild(mkBtn("编辑", () => openPromptEditor(e.id), "hist-del"));
    foot.appendChild(mkBtn("删除", async () => {
      if (!(await dlgConfirm(`删除提示词"${e.name}"？`, { danger: true }))) return;
      const err = await window.goDeletePrompt(e.id);
      if (err) { plibStatus("删除失败: " + goErr(err), "error"); return; }
      loadPromptLib();
    }, "hist-del"));

    card.appendChild(foot);
    grid._cards.push(card);
  });
  masonryLayout(grid);
}

// 一键回填到生成页
function usePrompt(e) {
  setPrompt(e.content || "");
  saveSettings();
  showTab("gen");
  setStatus(`已填入提示词：${e.name}`, "ok");
}

// ---------- 提示词编辑弹层 ----------
function openPromptEditor(id) {
  const e = PLIB.find(x => x.id === id);
  editingId = id || newPromptId();
  editingImage = e ? e.image || "" : "";
  editingMediaFile = e ? e.media_file || "" : "";
  $("plibName").value = e ? e.name : "";
  $("plibContent").value = e ? e.content : "";
  plibEditMsg("");
  renderPlibImgPreview();
  $("plibEditorMask").classList.remove("hidden");
}

function closePromptEditor() { $("plibEditorMask").classList.add("hidden"); }

const plibEditor = wireModal("plibEditorMask", closePromptEditor);
const plibPresetMask = wireModal("plibPresetMask", () => $("plibPresetMask").classList.add("hidden"));

function renderPlibImgPreview() {
  const el = $("plibImgPreview");
  el.querySelectorAll(".vpl").forEach(p => p.destroy && p.destroy()); // 释放旧预览中的视频解码资源
  el.innerHTML = "";
  if (editingImage && PROMPTS_BASE) {
    const img = document.createElement("img");
    img.src = PROMPTS_BASE + encodeURIComponent(editingImage) + "?t=" + Date.now();
    el.appendChild(img);
  } else if (editingMediaFile && FILE_BASE) {
    el.appendChild(makeMediaEl(FILE_BASE + encodeURIComponent(editingMediaFile)));
  } else {
    el.innerHTML = '<div class="none">暂无效果图</div>';
  }
}

async function pickPromptImage() {
  const r = await window.goPickPromptImage(editingId);
  if (!r) return;
  if (r.startsWith("!")) { plibEditMsg("上传失败: " + r.slice(1)); return; }
  editingImage = r;
  plibEditMsg("");
  renderPlibImgPreview();
}

function clearPromptImage() {
  editingImage = "";
  renderPlibImgPreview();
}

async function savePromptEntry() {
  const name = $("plibName").value.trim();
  if (!name) { plibEditMsg("请输入名称"); return; }
  const err = await window.goSavePrompt(JSON.stringify({
    id: editingId,
    name,
    content: $("plibContent").value,
    image: editingImage,
    media_file: editingMediaFile
  }));
  if (err) { plibEditMsg("保存失败: " + goErr(err)); return; }
  closePromptEditor();
  plibStatus(`已保存提示词：${name}`, "ok");
  loadPromptLib();
}

// ---------- 从预设导入 ----------
function showPresetPicker() {
  const el = $("plibPresetList");
  el.innerHTML = "";
  const withPrompt = PRESETS.filter(p => (p.prompt || "").trim());
  if (!withPrompt.length) {
    el.innerHTML = '<div class="hist-empty">没有包含提示词的预设</div>';
  }
  withPrompt.forEach(p => {
    const d = document.createElement("div");
    d.className = "preset-item";
    d.innerHTML =
      `<div style="min-width:0"><div class="pname">${esc(p.name)}</div>` +
      `<div class="pmeta">${esc((p.prompt || "").slice(0, 40))}</div></div>` +
      `<span class="psave">导入</span>`;
    d.title = p.prompt || "";
    d.querySelector(".psave").onclick = () => importFromPresets(p.name);
    el.appendChild(d);
  });
  $("plibPresetMask").classList.remove("hidden");
}

async function importFromPresets(name) {
  const r = await window.goImportPresetPrompts(name || "");
  $("plibPresetMask").classList.add("hidden");
  if (r.startsWith("!")) { plibStatus(r.slice(1), "error"); return; }
  plibStatus(r, "ok");
  loadPromptLib();
}

// ---------- 生成页"插入提示词"速选弹层：点一条插入到提示词框光标处 ----------
async function showQuickPrompts() {
  await loadPromptLib();   // 弹层直接用最新数据（PLIB 顺带刷新，回提示词页也不用再拉）
  $("plibQuickFilter").value = "";
  renderQuickPrompts();
  $("plibQuickMask").classList.remove("hidden");
}

function renderQuickPrompts() {
  const el = $("plibQuickList");
  el.innerHTML = "";
  const kw = ($("plibQuickFilter").value || "").trim().toLowerCase();
  const list = PLIB.filter(e => (e.content || "").trim())
    .filter(e => !kw || e.name.toLowerCase().includes(kw) || e.content.toLowerCase().includes(kw));
  if (!list.length) {
    el.innerHTML = '<div class="hist-empty">提示词库为空——先到「提示词」标签页新建或导入</div>';
    return;
  }
  list.forEach(e => {
    const d = document.createElement("div");
    d.className = "preset-item";
    d.innerHTML =
      `<div style="min-width:0"><div class="pname">${esc(e.name)}</div>` +
      `<div class="pmeta">${esc((e.content || "").slice(0, 60))}</div></div>` +
      `<span class="psave">插入</span>`;
    d.title = e.content || "";
    d.onclick = () => insertPromptAtCursor(e);
    el.appendChild(d);
  });
}

// 插入到提示词框光标处（无光标则追加到末尾），前后自动补换行避免与既有文字粘连
function insertPromptAtCursor(e) {
  const content = (e.content || "").trim();
  if (!content) return;
  const ta = promptEl;
  const cur = ta.value;
  const s = ta.selectionStart ?? cur.length, t = ta.selectionEnd ?? cur.length;
  const pre = cur.slice(0, s), post = cur.slice(t);
  const ins = (pre && !pre.endsWith("\n") ? "\n" : "") + content + (post && !post.startsWith("\n") ? "\n" : "");
  ta.setRangeText(ins, s, t, "end");
  setPrompt(ta.value);   // 统一走自适应高度 + 字数统计
  saveSettings();
  $("plibQuickMask").classList.add("hidden");
  showTab("gen");
  ta.focus();
  setStatus(`已插入提示词：${e.name}`, "ok");
}

// 历史记录 → 提示词库：内容取历史 prompt，预览取第一个生成结果文件
async function saveHistoryAsPrompt(e) {
  const okFile = (e.files || []).find(f => f);
  const err = await window.goSavePrompt(JSON.stringify({
    id: newPromptId(),
    name: (e.prompt || "").trim().slice(0, 20) || "未命名",
    content: e.prompt || "",
    image: "",
    media_file: okFile ? fileName(okFile) : ""
  }));
  if (err) { await dlgAlert("保存失败: " + err); return; }
  showTab("prompts");
  plibStatus("已从历史记录导入提示词", "ok");
}
