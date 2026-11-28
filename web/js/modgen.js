// 模块化生成页：按 MiniMax H3 提示词结构（minimaxh3.studio/zh/guide/minimax-h3）
// 分模块撰写——主体定义 / 创作目标 / 保留分析 / 细节描述 / 镜头动作 / 声音与配乐 / 其他附加；
// 每个模块的内容可单独保存预设（modpresets.json），一键按官方结构组装回填生成页提示词。

// 模块定义：ph 为占位示例，hint 为悬停说明（写作要点取自官方指南）
const MODS = [
  { key: "subject_definitions", label: "主体定义", en: "subject_definitions",
    hint: "声明每个参考素材控制什么，一个素材只负责一件事（身份/产品/动作/镜头/声音），写明必须保留的具体属性",
    ph: "<Subject 1> is the actor shown in <Picture 1>; preserve her face, hairstyle and outfit.\n<Subject 2> is the product in <Picture 2>; preserve its geometry, material, color and logo.\n<Video 1> is the camera-path and pacing reference." },
  { key: "summary", label: "创作目标", en: "summary",
    hint: "一句话说明用这些素材表达什么",
    ph: "[reference generation] <Subject 1> introduces <Subject 2> and demonstrates how to use it." },
  { key: "retention_analysis", label: "保留分析", en: "retention_analysis",
    hint: "明确哪些属性必须完全保留（fully_preserved）、哪些只作弱参考（weak_reference）；用正向语言写保持条件（如 fixed camera、closed lips）",
    ph: "<Subject 1> (appears in [Shot 1]): fully_preserved - face, hairstyle, outfit\n<Subject 2>: fully_preserved - geometry, material, color, logo\n<Video 1> (camera and pacing structure): weak_reference - follow its path and pacing only" },
  { key: "detailed_description", label: "细节描述", en: "detailed_description",
    hint: "先一句风格，再按 [Shot 1] {初始构图}. {主体动作}. 展开；动作量匹配时长，短视频只安排一个事件",
    ph: "Cinematic product film, soft studio lighting.\n[Shot 1] <Subject 1> picks up <Subject 2> and rotates it slowly toward the camera." },
  { key: "camera_action", label: "镜头动作", en: "camera action",
    hint: "运镜三要素：类型＋幅度＋速度（如 tracking shot + medium amplitude + slow speed）；组装时并入细节描述末尾",
    ph: "tracking shot + medium amplitude + slow speed" },
  { key: "soundscape", label: "声音与配乐", en: "overall_soundscape / non_diegetic_music",
    hint: "先画内声音（环境声＋物理音效，对白写 (S1) says <d>[语言] 原句</d>），再观众可听配乐（乐器编制＋速度＋动态，无则 N/A）；保留两段结构头，组装时原样并入",
    ph: "overall_soundscape:\nquiet studio room tone; soft click of the product\nnon_diegetic_music:\nwarm synth pad, 80 BPM, gentle swell" },
  { key: "other", label: "其他附加内容", en: "",
    hint: "自由内容（画面文字、风格约束、编辑要求等），组装时原样附加到末尾",
    ph: "" }
];

let MODPRESETS = [];

const modTaId = k => "modTa_" + k;
const modTabsId = k => "modTabs_" + k;
const modNameId = k => "modName_" + k;
const modLabelOf = k => (MODS.find(m => m.key === k) || {}).label || k;
const modPresetsOf = key => MODPRESETS.filter(p => p.module === key);

async function loadModPresets() {
  try { MODPRESETS = JSON.parse(await window.goGetModPresets()) || []; } catch (e) { MODPRESETS = []; }
  MODS.forEach(m => renderModTabs(m.key));
}

// 右侧预设标签列表：点标签载入内容，"更新"用当前内容覆盖该预设，"×"删除（与生成页预设一致）
function renderModTabs(key) {
  const box = $(modTabsId(key));
  if (!box) return;
  box.innerHTML = "";
  const list = modPresetsOf(key);
  if (!list.length) {
    box.innerHTML = '<div class="mod-empty">暂无预设</div>';
    return;
  }
  const curName = $(modNameId(key)).value.trim();
  list.forEach(p => {
    const d = el("div", "mod-tab" + (p.name === curName ? " sel" : ""));
    d.title = (p.content || "").slice(0, 200);
    d.appendChild(el("span", "mname", p.name));
    d.appendChild(el("span", "tupd", "更新")).title = "用当前内容覆盖此预设";
    d.appendChild(el("span", "tdel", "×")).title = "删除预设";
    d.querySelector(".mname").onclick = () => {
      MOD_BOX[key].setValue(p.content || "");
      $(modNameId(key)).value = p.name;
      renderModTabs(key);
      setStatus(`已载入「${modLabelOf(key)}」预设：${p.name}`, "ok");
    };
    d.querySelector(".tupd").onclick = e => { e.stopPropagation(); modUpdatePreset(key, p.name); };
    d.querySelector(".tdel").onclick = e => { e.stopPropagation(); modDeletePreset(key, p.name); };
    box.appendChild(d);
  });
}

// 各模块的提示词文本框组件实例（key → createPromptBox 返回值）
const MOD_BOX = {};

// 页面只构建一次；预设列表变化时只刷新各模块的标签列表
function renderModPage() {
  const list = $("modList");
  list.innerHTML = "";
  MODS.forEach((m, i) => {
    const card = el("div", "mod-card");
    const head = el("div", "mod-head");
    head.appendChild(el("span", "mtitle", `${i + 1}. ${m.label}`)).title = m.hint;
    if (m.en) head.appendChild(el("span", "men", m.en));
    head.appendChild(el("span", "mhint", "?")).title = m.hint;
    card.appendChild(head);

    const box = createPromptBox({ placeholder: m.ph });  // 默认高度由 .mod-card textarea 的 min-height 控制
    box.ta.id = modTaId(m.key);
    box.root.style.cssText = "flex:1;min-width:0";
    MOD_BOX[m.key] = box;

    const side = el("div", "mod-side");
    const saveRow = el("div", "mod-save");
    const name = document.createElement("input");
    name.id = modNameId(m.key);
    name.placeholder = "预设名称";
    saveRow.appendChild(name);
    saveRow.appendChild(mkBtn("保存", () => saveModPreset(m.key)));
    side.appendChild(saveRow);
    const tabs = el("div", "mod-tabs");
    tabs.id = modTabsId(m.key);
    side.appendChild(tabs);

    const body = el("div", "mod-body");
    body.appendChild(box.root);
    body.appendChild(side);
    card.appendChild(body);
    list.appendChild(card);
    renderModTabs(m.key);
  });
}

// ---------- 每个模块单独保存 / 覆盖 / 删除预设（按 模块名+预设名 唯一，同名覆盖） ----------
async function saveModPreset(key) {
  const nameEl = $(modNameId(key));
  const name = nameEl.value.trim();
  if (!name) { setStatus("请输入预设名称", "error"); return; }
  const content = $(modTaId(key)).value;
  if (!content.trim()) { setStatus(`「${modLabelOf(key)}」内容为空，无需保存`, "error"); return; }
  const err = await window.goSaveModPreset(JSON.stringify({ module: key, name, content }));
  if (err) { setStatus("保存失败: " + err, "error"); return; }
  setStatus(`已保存「${modLabelOf(key)}」预设：${name}`, "ok");
  await loadModPresets();
  nameEl.focus();
}

// 标签上的"更新"：用当前内容覆盖该预设（名称不变）
async function modUpdatePreset(key, name) {
  const content = $(modTaId(key)).value;
  if (!content.trim()) { setStatus(`「${modLabelOf(key)}」内容为空，无法覆盖`, "error"); return; }
  const err = await window.goSaveModPreset(JSON.stringify({ module: key, name, content }));
  if (err) { setStatus("保存失败: " + err, "error"); return; }
  setStatus(`已用当前内容覆盖「${modLabelOf(key)}」预设：${name}`, "ok");
  loadModPresets();
}

async function modDeletePreset(key, name) {
  if (!(await dlgConfirm(`删除「${modLabelOf(key)}」预设"${name}"？`, { danger: true }))) return;
  const err = await window.goDeleteModPreset(key, name);
  if (err) { setStatus(err, "error"); return; }
  if ($(modNameId(key)).value.trim() === name) $(modNameId(key)).value = "";
  setStatus(`已删除「${modLabelOf(key)}」预设：${name}`, "ok");
  loadModPresets();
}

// ---------- 组装：按官方结构串联各模块，回填生成页提示词 ----------
// subject_definitions/summary/retention_analysis 加结构头；镜头动作并入细节描述末尾（Camera: …）；
// 声音与配乐自带结构头原样并入；其他附加内容追加在最后
function modText(k) { return $(modTaId(k)).value.trim(); }

function buildModPrompt() {
  const blocks = [];
  ["subject_definitions", "summary", "retention_analysis"].forEach(k => {
    const t = modText(k);
    if (t) blocks.push(k + ":\n" + t);
  });
  const detail = modText("detailed_description"), cam = modText("camera_action");
  if (detail || cam) {
    blocks.push("detailed_description:\n" + (cam ? (detail ? detail + "\n" : "") + "Camera: " + cam : detail));
  }
  const snd = modText("soundscape");
  if (snd) blocks.push(snd);
  const other = modText("other");
  if (other) blocks.push(other);
  return blocks.join("\n\n");
}

async function assembleModPrompt() {
  const text = buildModPrompt();
  if (!text) { setStatus("各模块都是空的，先写点内容", "error"); return; }
  // 覆盖前确认：避免用户手写的自定义提示词被模块内容静默冲掉
  if ($("prompt").value.trim() && !(await dlgConfirm("将用模块内容覆盖当前提示词，继续？"))) return;
  setPrompt(text);
  saveSettings();
  showTab("gen");
  setStatus("已按模块组装提示词", "ok");
}

async function clearModModules() {
  if (!(await dlgConfirm("清空全部模块内容？（已保存的预设不受影响）", { danger: true }))) return;
  MODS.forEach(m => MOD_BOX[m.key].setValue(""));
  setStatus("已清空全部模块", "ok");
}

window.addEventListener("DOMContentLoaded", () => {
  renderModPage();
  loadModPresets();
});
