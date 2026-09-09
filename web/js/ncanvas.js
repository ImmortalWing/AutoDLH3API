// 节点画布 · 主入口：持久化、多画布、菜单栏、节点库渲染、画布导出/导入、右键菜单与初始化。
// 页面按角色分文件（注入顺序见 web.go jsOrder）：nc-core 基础设施 / nc-nodes 节点定义 /
// nc-node-api API 节点 / nc-drawer 右侧抽屉 / 本文件编排入口。
// 编排模型：素材/结构节点（人物/服装/场景/主体定义/保留分析/创作目标/分镜/声音/附加）从右侧输出
// 端口拖线，汇入「H3提示词合并器」的类型化输入端口（subject/summary/retention/detail/shots/sound/other），
// 合并器 → 「输出」节点实时组装最终提示词并可直接提交生成，或 → 「AutoDL API」节点提交生成；
// API 节点的时长/分辨率口另可连「参数」节点，连线值覆盖本地控件；API 节点 → 「输出视频」节点，
// 任务完成后结果视频自动显示在后者。
// 连线交互：单击选中高亮（Delete 删除），按住拖到空白处松开=断开，拖到其他合法端口=改接，右键=断开。
// 渲染分层：LeaferJS 负责连线（矢量，缩放不糊），DOM 负责节点卡片（文本编辑不用重造）；
// 两层共用同一份 pan/zoom（Leafer 内容组 set transform，DOM 层 CSS transform）。
// 画布整体持久化到 canvas.json（goGetCanvas/goSaveCanvas，自由 JSON）。
// ---------- 持久化（多画布格式 v2；旧版单画布自动迁移为"画布 1"） ----------
function ncSerialize() {
  return JSON.stringify({ v: 2, active: ncActiveId, canvases: NC_LIST.map(e => ({ id: e.id, name: e.name, data: e.data })) });
}

function ncChanged() {
  ncUpdateOutputs();
  ncDrawLinks();
  ncRecordHistory();
  clearTimeout(ncSaveTimer);
  ncSaveTimer = setTimeout(() => {
    window.goSaveCanvas(ncSerialize()).catch(() => {});
  }, 400);
}

// 文本输入专用入口：按键级高频变更时，重算输出/重绘连线做 120ms 防抖合并
//（写盘仍走 400ms 防抖；节点文本已同步进 n.text，防抖只影响预览刷新时机）
let ncUiTimer = 0;
function ncTextChanged() {
  clearTimeout(ncUiTimer);
  ncUiTimer = setTimeout(() => { ncUpdateOutputs(); ncDrawLinks(); }, 120);
  ncRecordHistory();
  clearTimeout(ncSaveTimer);
  ncSaveTimer = setTimeout(() => {
    window.goSaveCanvas(ncSerialize()).catch(() => {});
  }, 400);
}

// ---------- 撤销/重做：整画布快照栈（防抖 500ms 合并连续输入/拖动），上限 50 步 ----------
// 只覆盖当前画布，切换画布时重置基线（ncHistoryReset）
let ncUndoStack = [], ncRedoStack = [], ncLastSnap = "", ncHistTimer = 0;
const NC_HIST_MAX = 50;
const ncSnapshot = () => JSON.stringify(NC);

// 把防抖窗口内的待记变更立即落栈（撤销/重做前必须先 flush，否则基线错位）
function ncFlushHistory() {
  if (!ncHistTimer) return;
  clearTimeout(ncHistTimer);
  ncHistTimer = 0;
  const s = ncSnapshot();
  if (s === ncLastSnap) return;
  if (ncLastSnap) {
    ncUndoStack.push(ncLastSnap);
    if (ncUndoStack.length > NC_HIST_MAX) ncUndoStack.shift();
  }
  ncRedoStack = [];   // 任何新变更都使重做栈失效
  ncLastSnap = s;
}
function ncRecordHistory() {
  clearTimeout(ncHistTimer);
  ncHistTimer = setTimeout(ncFlushHistory, 500);
}
// 恢复/新建/切换画布后重置：当前内容成为撤销基线，两栈清空
function ncHistoryReset() {
  clearTimeout(ncHistTimer);
  ncHistTimer = 0;
  ncUndoStack = [];
  ncRedoStack = [];
  ncLastSnap = ncSnapshot();
}
// 恢复快照：原地替换 NC 各字段（NC_LIST 里存的是同一对象引用，不能整体换对象）；
// ncChanged 会重算/重绘/写盘，且因快照等于 ncLastSnap 不会再入栈
function ncRestoreSnap(s) {
  const d = JSON.parse(s);
  NC.pan = d.pan; NC.zoom = d.zoom; NC.nodes = d.nodes; NC.links = d.links;
  ncSel.clear();
  ncLinkSel = null;
  ncRender();
  ncChanged();
}
function ncUndo() {
  ncFlushHistory();
  if (!ncUndoStack.length) { setStatus("没有可撤销的操作"); return; }
  ncRedoStack.push(ncSnapshot());
  ncLastSnap = ncUndoStack.pop();
  ncRestoreSnap(ncLastSnap);
  setStatus(`已撤销（还可撤销 ${ncUndoStack.length} 步）`);
}
function ncRedo() {
  ncFlushHistory();
  if (!ncRedoStack.length) { setStatus("没有可重做的操作"); return; }
  ncUndoStack.push(ncSnapshot());
  ncLastSnap = ncRedoStack.pop();
  ncRestoreSnap(ncLastSnap);
  setStatus("已重做");
}

// 复制所选节点（Ctrl+D）：原位错开 28px，选区内部的连线一起复制
function ncDuplicateSel() {
  if (!ncSel.size) { setStatus("先框选或点选要复制的节点"); return; }
  const idMap = new Map();
  const copies = [...ncSel].map(n => {
    const c = ncAddNode(n.type, n.x + 28, n.y + 28, n.text);
    c.ref = n.ref;
    c.refh = n.refh || "";
    if (n.cfg) c.cfg = JSON.parse(JSON.stringify(n.cfg));
    idMap.set(n.id, c.id);
    return c;
  });
  NC.links.filter(l => idMap.has(l.from) && idMap.has(l.to))
    .forEach(l => NC.links.push({ id: ncLinkId(), from: idMap.get(l.from), to: idMap.get(l.to), port: l.port }));
  ncSel.clear();
  copies.forEach(c => ncSel.add(c));
  ncRender();
  ncChanged();
  setStatus(`已复制 ${copies.length} 个节点`, "ok");
}

// 关窗前把还在防抖窗口内的修改立即落盘（beforeunload 里绑定调用不保证完成，尽力而为）
window.addEventListener("beforeunload", () => {
  clearTimeout(ncSaveTimer);
  if (window.goSaveCanvas) window.goSaveCanvas(ncSerialize()).catch(() => {});
});

// 规范化外部数据（启动恢复 / 导入文件共用）；结构不合法返回 null
function ncNormalize(d) {
  if (!d || !Array.isArray(d.nodes)) return null;
  const nodes = d.nodes.filter(n => NC_TYPES[n.type])
    .map(n => {
      let text = n.text || "";
      if (n.fields && typeof n.fields === "object") {   // 旧版人物节点的结构化字段并入文本
        const names = { traits: "人物特征", outfit: "服装", pose: "姿势" };
        const legacy = Object.entries(n.fields).map(([k, v]) => (v || "").trim() && `${names[k] || k}：${v.trim()}`).filter(Boolean).join("\n");
        if (legacy) text = text ? legacy + "\n" + text : legacy;
      }
      return { id: n.id, seq: n.seq || 0, type: n.type, x: +n.x || 0, y: +n.y || 0, text, ref: n.ref || 0,
        refh: typeof n.refh === "string" ? n.refh : "",   // 参考文件的内容哈希绑定（旧数据无此字段，靠 n.ref 序号回落）
        cfg: n.cfg && typeof n.cfg === "object" ? n.cfg : undefined };   // API 节点的参数（wf/dur/res/seed）
    });
  const has = id => nodes.some(n => n.id === id);
  return {
    pan: d.pan && isFinite(d.pan.x) && isFinite(d.pan.y) ? { x: +d.pan.x, y: +d.pan.y } : { x: 0, y: 0 },
    zoom: isFinite(d.zoom) ? Math.min(1.75, Math.max(0.35, +d.zoom || 1)) : 1,
    nodes,
    links: (d.links || []).filter(l => has(l.from) && has(l.to)).map(l => ({ id: l.id || ncLinkId(), from: l.from, to: l.to, port: l.port })),
  };
}

const ncCanvasId = () => "cv" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const ncEmptyCanvas = () => ({ pan: { x: 0, y: 0 }, zoom: 1, nodes: [], links: [] });
const ncActiveEntry = () => NC_LIST.find(e => e.id === ncActiveId);

async function ncRestore() {
  try {
    const raw = await window.goGetCanvas();
    if (!raw) return false;
    const d = JSON.parse(raw);
    if (d && d.v === 2 && Array.isArray(d.canvases) && d.canvases.length) {
      NC_LIST = d.canvases.map(e => ({ id: e.id || ncCanvasId(), name: e.name || "画布", data: ncNormalize(e.data) || ncEmptyCanvas() }));
      ncActiveId = NC_LIST.some(e => e.id === d.active) ? d.active : NC_LIST[0].id;
      NC = ncActiveEntry().data;
      ncSeq = NC_LIST.reduce((m, e) => Math.max(m, e.data.nodes.reduce((mm, n) => Math.max(mm, n.seq || 0), 0)), 0);
      return true;
    }
    // 旧版单画布格式：迁移为多画布的"画布 1"
    const norm = ncNormalize(d);
    if (!norm) return false;
    NC_LIST = [{ id: ncCanvasId(), name: "画布 1", data: norm }];
    ncActiveId = NC_LIST[0].id;
    NC = norm;
    ncSeq = norm.nodes.reduce((m, n) => Math.max(m, n.seq || 0), 0);
    return norm.nodes.length > 0;
  } catch (e) { return false; }
}

// ---------- 多画布切换（菜单栏标签） ----------
function ncRenderTabs() {
  const box = $("cvTabs");
  box.innerHTML = "";
  NC_LIST.forEach(e => {
    const t = el("span", "cv-tab" + (e.id === ncActiveId ? " on" : ""), e.name);
    t.title = "单击切换 · 双击重命名 · 右键更多";
    t.onclick = () => ncSwitchCanvas(e.id);
    t.ondblclick = async ev => {
      ev.stopPropagation();
      const name = await dlgPrompt("画布名称：", { title: "重命名画布", value: e.name });
      if (name === null || !name.trim()) return;
      e.name = name.trim();
      ncRenderTabs();
      ncChanged();
    };
    t.oncontextmenu = ev => {
      ev.preventDefault();
      ctxMenu(ev.clientX, ev.clientY, [
        { label: "重命名", fn: () => t.ondblclick(ev) },
        { label: "复制画布", fn: () => {
          const c = { id: ncCanvasId(), name: e.name + " 副本", data: JSON.parse(JSON.stringify(e.data)) };
          NC_LIST.splice(NC_LIST.indexOf(e) + 1, 0, c);
          ncRenderTabs();
          ncChanged();
        } },
        "-",
        { label: "删除画布", disabled: NC_LIST.length <= 1, danger: true, fn: async () => {
          if (!(await dlgConfirm(`删除画布"${e.name}"？（节点与连线一并删除）`, { danger: true }))) return;
          NC_LIST = NC_LIST.filter(x => x !== e);
          if (ncActiveId === e.id) { ncActiveId = NC_LIST[0].id; NC = ncActiveEntry().data; ncSel.clear(); ncRender(); }
          ncRenderTabs();
          ncChanged();
        } },
      ]);
    };
    box.appendChild(t);
  });
  const add = el("span", "cv-tab cv-tab-add", "＋");
  add.title = "新建画布";
  add.onclick = () => {
    const e = { id: ncCanvasId(), name: `画布 ${NC_LIST.length + 1}`, data: ncEmptyCanvas() };
    NC_LIST.push(e);
    ncSwitchCanvas(e.id);
    setStatus(`已新建「${e.name}」，可从 编辑 → 追加基础套装 开始`, "ok");
  };
  box.appendChild(add);
}

function ncSwitchCanvas(id) {
  if (id === ncActiveId) return;
  const e = NC_LIST.find(x => x.id === id);
  if (!e) return;
  ncActiveId = id;
  NC = e.data;
  ncSel.clear();
  ncLinkSel = null;
  ncHistoryReset();   // 撤销栈只覆盖当前画布：切换即换基线，避免把别的画布的旧快照恢复进来
  ncRender();
  ncRenderTabs();
  ncChanged();
}

// ---------- 顶部菜单栏（复用 ctxMenu 下拉） ----------
function cvMenuFile(e) {
  const r = e.currentTarget.getBoundingClientRect();
  ctxMenu(r.left, r.bottom + 4, [
    { label: "导出画布…", fn: ncExport },
    { label: "导入画布…", fn: ncImport },
    "-",
    { label: "清空画布", danger: true, fn: ncClear },
  ]);
}
function cvMenuEdit(e) {
  const r = e.currentTarget.getBoundingClientRect();
  ctxMenu(r.left, r.bottom + 4, [
    { label: "撤销 (Ctrl+Z)", disabled: !ncUndoStack.length, fn: ncUndo },
    { label: "重做 (Ctrl+Y)", disabled: !ncRedoStack.length, fn: ncRedo },
    { label: "复制所选节点 (Ctrl+D)", disabled: !ncSel.size, fn: ncDuplicateSel },
    "-",
    { label: "追加基础套装（一套已连线的常用节点）", fn: () => ncStarter(false) },
    { label: "整理布局", disabled: !NC.nodes.length, fn: ncAutoLayout },
    "-",
    { label: "删除所选节点", disabled: !ncSel.size, danger: true, fn: () => { [...ncSel].forEach(ncDelNode); ncSel.clear(); ncRender(); ncChanged(); } },
  ]);
}
function cvMenuView(e) {
  const r = e.currentTarget.getBoundingClientRect();
  ctxMenu(r.left, r.bottom + 4, [
    { label: "放大", fn: () => ncZoomStep(1) },
    { label: "缩小", fn: () => ncZoomStep(-1) },
    { label: "100% 回原点", fn: ncZoomReset },
    { label: "适配内容", disabled: !NC.nodes.length, fn: ncFitView },
  ]);
}

// ---------- 画布导出/导入（走 Go 侧系统文件对话框，约定 空串=取消 / "!"开头=错误） ----------
async function ncExport() {
  const r = await window.goExportCanvas(JSON.stringify(NC));
  if (!r) return;
  setStatus(r.startsWith("!") ? "导出失败: " + r.slice(1) : r, r.startsWith("!") ? "error" : "ok");
}

async function ncImport() {
  const r = await window.goImportCanvas();
  if (!r) return;
  if (r.startsWith("!")) { setStatus("导入失败: " + r.slice(1), "error"); return; }
  try {
    const norm = ncNormalize(JSON.parse(r));
    if (!norm) throw new Error("缺少 nodes");
    if (NC.nodes.length && !(await dlgConfirm("导入将替换当前画布内容，确定？", { danger: true }))) return;
    NC = norm;
    ncActiveEntry().data = norm;
    ncSeq = NC_LIST.reduce((m, e) => Math.max(m, e.data.nodes.reduce((mm, n) => Math.max(mm, n.seq || 0), 0)), 0);
    ncSel.clear();
    ncRender();
    ncChanged();
    ncFitView();
    setStatus("画布已导入", "ok");
  } catch (e) {
    setStatus("导入失败: 文件不是有效的画布数据", "error");
  }
}

// ---------- 左侧节点库：点击添加到视口中心，或拖上画布落点添加 ----------

// 节点库折叠开关：收起时左侧只剩细条按钮（与右侧抽屉交互一致，状态记忆到 settings.json 的 cv 袋）
function ncLibSetOpen(open) {
  $("cvLib").classList.toggle("hidden", !open);
  const t = $("cvLibToggle");
  t.textContent = open ? "◀" : "节点库 ▶";
  t.title = open ? "收起节点库（折叠到左侧）" : "展开节点库";
  ncStore.setItem("cvLibOpen", open ? "1" : "0");
}

function ncRenderLib() {
  const lib = $("cvLib");
  lib.innerHTML = "";
  lib.appendChild(el("div", "cv-lib-title", "节点库"));
  NC_LIB_GROUPS.forEach(([gname, types]) => {
    lib.appendChild(el("div", "cv-lib-group", gname));
    types.forEach(t => {
      const cfg = NC_TYPES[t];
      const item = el("div", "cv-lib-item");
      item.appendChild(el("span", "cv-lib-port"));
      item.appendChild(el("span", "", cfg.label));
      item.appendChild(el("span", "cv-lib-sub", cfg.port && !cfg.api ? NC_PORT_NAMES[cfg.port] : (t === "merger" ? "枢纽" : t === "api" ? "API" : "输出")));
      item.title = cfg.ph ? cfg.ph.split("\n")[0] : cfg.label;
      item.draggable = true;
      item.addEventListener("dragstart", e => e.dataTransfer.setData("text/plain", t));
      item.onclick = () => {
        // 点击：加到当前视口中心，逐次错开；附近有兼容输入口时自动接线（落成即接入管线）
        const r = $("ncBox").getBoundingClientRect();
        const p = ncToWorld(r.left + r.width / 2, r.top + r.height / 2);
        const off = (NC.nodes.length % 5) * 24;
        const n = ncAddNode(t, p.x - NC_NODE_W / 2 + off, p.y - 20 + off);
        ncRender();
        ncChanged();
        ncAutoLink(n);
      };
      lib.appendChild(item);
    });
  });
  lib.appendChild(el("div", "cv-lib-hint", "点击加到视口中心；拖上画布放到指定位置；双击空白或右键也可添加。单击连线选中（Delete/双击断开），空输入口可反向拖线；Ctrl+Z 撤销 · Ctrl+D 复制所选"));
}

// ---------- 右键菜单 / 双击加节点 ----------
function ncAddMenu(x, y) {
  const p = ncToWorld(x, y);
  const items = Object.keys(NC_TYPES).map(t => ({
    label: "＋ " + NC_TYPES[t].label,
    fn: () => {
      const n = ncAddNode(t, p.x - NC_NODE_W / 2, p.y - 20);
      ncRender(); ncChanged();
      ncAutoLink(n);   // 附近有兼容输入口时自动接线
    }
  }));
  items.push("-");
  items.push({ label: "整理布局", disabled: !NC.nodes.length, fn: ncAutoLayout });
  items.push({ label: "视图复位（100% 回原点）", fn: () => { NC.pan = { x: 0, y: 0 }; NC.zoom = 1; ncApplyView(); ncChanged(); } });
  ctxMenu(x, y, items);
}

function ncCtxMenu(e) {
  e.preventDefault();
  if (e.target.closest("#ncFabGo")) return;   // 悬浮按钮上右键不弹加节点菜单
  const nodeEl = e.target.closest(".nc-node");
  if (!nodeEl) {
    // 右键点在连线上：只给"断开连线"
    const wp = ncToWorld(e.clientX, e.clientY);
    const wl = ncHitLink(wp.x, wp.y);
    if (wl) {
      ctxMenu(e.clientX, e.clientY, [
        { label: "断开连线", danger: true, fn: () => {
          NC.links = NC.links.filter(x => x !== wl);
          if (ncLinkSel === wl) ncLinkSel = null;
          ncRender();
          ncChanged();
        } },
      ]);
      return;
    }
    ncAddMenu(e.clientX, e.clientY);
    return;
  }
  const n = NC.nodes.find(x => x._el === nodeEl);
  if (!n) return;
  const linked = NC.links.some(l => l.from === n.id || l.to === n.id);
  const isText = !NC_TYPES[n.type].merger && !NC_TYPES[n.type].output && !NC_TYPES[n.type].api;
  ctxMenu(e.clientX, e.clientY, [
    { label: "复制节点", fn: () => {
      const c = ncAddNode(n.type, n.x + 28, n.y + 28, n.text);
      c.ref = n.ref;
      if (n.fields) c.fields = { ...n.fields };
      if (n.cfg) c.cfg = { ...n.cfg };
      ncRender(); ncChanged();
    } },
    { label: "存为预设…", disabled: !isText || !ncNodeText(n).trim(), fn: async () => {
      const name = await dlgPrompt("预设名称：", { title: `存为「${NC_TYPES[n.type].label}」预设` });
      if (name === null) return;
      if (!name.trim()) { setStatus("预设名称不能为空", "error"); return; }
      const err = await window.goSaveModPreset(JSON.stringify({ module: n.type, name: name.trim(), content: ncNodeText(n) }));
      if (err) { setStatus("保存失败: " + err, "error"); return; }
      ncLoadDock();
      setStatus(`已存为预设：${name.trim()}（同名已覆盖）`, "ok");
    } },
    { label: "断开全部连线", disabled: !linked, fn: () => {
      NC.links = NC.links.filter(l => l.from !== n.id && l.to !== n.id);
      ncRender(); ncChanged();
    } },
    "-",
    { label: "删除节点", danger: true, fn: () => { ncDelNode(n); ncRender(); ncChanged(); } },
  ]);
}

// 应用记忆中的画布 UI 状态（节点库/抽屉开合、抽屉标签页）。设置随平台目录异步加载，
// 因此除本模块初始化时调用一次外，main.js 在 initPlatforms 完成后会再调一次以应用真实值
function ncApplyUiState() {
  ncLibSetOpen(ncStore.getItem("cvLibOpen") !== "0");
  ncDrawerSetTab(ncStore.getItem("cvDrTab") || "preset");
  ncDrawerSetOpen(ncStore.getItem("cvDrOpen") !== "0");
}

// 悬浮生成按钮：唯一的 API 节点直接提交；多个弹菜单选择；没有 API 节点则用「输出」节点走生成页当前工作流
function ncFabSubmit() {
  const apis = NC.nodes.filter(n => n.type === "api");
  if (apis.length === 1) { ncApiSubmit(apis[0]); return; }
  if (apis.length > 1) {
    const r = $("ncFabGo").getBoundingClientRect();
    ctxMenu(r.left, r.top - 8, apis.map(n => {
      const wfName = ((NC_API_CAT || []).find(w => n.cfg && w.id === n.cfg.wf) || {}).name || (n.cfg && n.cfg.wf) || "未选工作流";
      return { label: `节点 #${n.seq}（${wfName}）`, fn: () => ncApiSubmit(n) };
    }));
    return;
  }
  const out = NC.nodes.find(n => n.type === "output");
  if (out && (out._text || "").trim()) { submit(out._text); return; }
  setStatus("画布上没有可提交的节点——请连一个「输出」或「AutoDL API」节点", "error");
}

// ---------- 初始化 ----------
window.addEventListener("DOMContentLoaded", async () => {
  await ncRestore();
  if (!NC_LIST.length) {   // 首次使用：建默认画布并自动摆一套基础节点
    NC_LIST = [{ id: ncCanvasId(), name: "画布 1", data: ncEmptyCanvas() }];
    ncActiveId = NC_LIST[0].id;
    NC = NC_LIST[0].data;
    ncStarter(true);
  }
  ncRender();
  ncRenderTabs();
  ncRenderLib();
  // 左侧节点库：向左折叠 / 展开（细条按钮常驻，状态记忆与右侧抽屉同一套）
  $("cvLibToggle").onclick = () => ncLibSetOpen($("cvLib").classList.contains("hidden"));
  // 右侧抽屉：开关 / 标签页 / 搜索 / 资产类型筛选
  $("cvDrawerToggle").onclick = () => ncDrawerSetOpen($("cvDrawer").classList.contains("hidden"));
  $("cvDrTabQueue").onclick = () => ncDrawerSetTab("queue");
  $("cvDrTabPreset").onclick = () => ncDrawerSetTab("preset");
  $("cvDrTabAsset").onclick = () => ncDrawerSetTab("asset");
  $("cvDrAdd").onclick = () => ncOpenPresetEditor(null);   // 新建提示词预设（选分组 + 填名称内容）
  $("cvDrSearch").addEventListener("input", ncRenderDrawer);
  $("cvDrKind").querySelectorAll(".cv-dr-kind").forEach(k => k.onclick = () => {
    ncDrKind = k.dataset.kind;
    $("cvDrKind").querySelectorAll(".cv-dr-kind").forEach(x => x.classList.toggle("on", x === k));
    ncRenderDrawer();
  });
  ncApplyUiState();
  ncLoadDock();
  if (!$("cvPanel").classList.contains("hidden")) ncEnsureLf();

  const box = $("ncBox");
  // 悬浮生成按钮：pointerdown 不透给画布（否则点它会触发平移），dblclick/contextmenu 也不弹加节点菜单
  const fab = $("ncFabGo");
  fab.onclick = ncFabSubmit;
  fab.addEventListener("pointerdown", e => e.stopPropagation());
  // 节点库/停靠区拖入：落点即世界坐标；JSON 载荷区分 预设/资产，纯文本是节点类型，文件则生成参考节点
  box.addEventListener("dragover", e => e.preventDefault());
  box.addEventListener("drop", e => {
    e.preventDefault();
    const p = ncToWorld(e.clientX, e.clientY);
    // 外部文件直接拖上画布：自动插入参考列表并生成绑定好的节点（图片→人物，音频/视频→参考媒体）
    const files = [...(e.dataTransfer.files || [])];
    if (files.length) { ncDropFiles(files, p); return; }
    const raw = e.dataTransfer.getData("text/plain");
    if (!raw) return;
    let payload = null;
    try { payload = JSON.parse(raw); } catch (err) {}
    if (payload && payload.nc === "preset") { ncSpawnPreset(payload, p); return; }
    if (payload && payload.nc === "asset") {
      const a = NC_ASSETS.find(x => x.id === payload.id);
      if (a) ncDropAsset(a, p);
      return;
    }
    if (!NC_TYPES[raw]) return;
    const n = ncAddNode(raw, p.x - NC_NODE_W / 2, p.y - 20);
    ncRender();
    ncChanged();
    ncAutoLink(n);   // 落点附近有兼容输入口时自动接线
  });
  // 拖空白平移；Shift+拖框选；点在连线上则选中/拖动连线
  box.addEventListener("pointerdown", e => {
    if (e.button !== 0 || e.target.closest(".nc-node") || e.target.closest("#ncFabGo")) return;
    if (e.shiftKey) { ncRubberStart(e); return; }
    const wp = ncToWorld(e.clientX, e.clientY);
    const wl = ncHitLink(wp.x, wp.y);
    if (wl) { ncWireGrab(e, wl); return; }
    e.preventDefault();
    box.classList.add("panning");
    box.setPointerCapture(e.pointerId);
    const sx = e.clientX, sy = e.clientY, ox = NC.pan.x, oy = NC.pan.y;
    let moved = false;
    const move = ev => {
      const dx = ev.clientX - sx, dy = ev.clientY - sy;
      if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
      NC.pan = { x: ox + dx, y: oy + dy };
      ncApplyView();
    };
    const up = () => {
      box.classList.remove("panning");
      box.removeEventListener("pointermove", move);
      box.removeEventListener("pointerup", up);
      box.removeEventListener("pointercancel", up);
      if (!moved) {
        ncSel.clear();
        if (ncLinkSel) { ncLinkSel = null; ncDrawLinks(); }
        ncRefreshSel();
      }
      else ncChanged();
    };
    box.addEventListener("pointermove", move);
    box.addEventListener("pointerup", up);
    box.addEventListener("pointercancel", up);   // 系统级取消（Alt+Tab 等）也要收尾，否则平移状态残留
  });
  // 悬停连线时显示 pointer 光标，提示可点选/拖动
  box.addEventListener("pointermove", e => {
    if (e.buttons || e.target.closest(".nc-node")) { box.style.cursor = ""; return; }
    const p = ncToWorld(e.clientX, e.clientY);
    box.style.cursor = ncHitLink(p.x, p.y) ? "pointer" : "";
  });
  // 滚轮以光标为锚点缩放
  box.addEventListener("wheel", e => {
    e.preventDefault();
    const r = box.getBoundingClientRect();
    const cx = e.clientX - r.left, cy = e.clientY - r.top;
    const nz = Math.min(1.75, Math.max(0.35, NC.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
    NC.pan = { x: cx - (cx - NC.pan.x) * (nz / NC.zoom), y: cy - (cy - NC.pan.y) * (nz / NC.zoom) };
    NC.zoom = nz;
    ncApplyView();
    ncChanged();
  }, { passive: false });
  box.addEventListener("dblclick", e => {
    if (e.target.closest(".nc-node") || e.target.closest("#ncFabGo")) return;
    // 双击连线 = 断开；双击空白 = 添加节点菜单
    const wp = ncToWorld(e.clientX, e.clientY);
    const wl = ncHitLink(wp.x, wp.y);
    if (wl) {
      NC.links = NC.links.filter(x => x !== wl);
      if (ncLinkSel === wl) ncLinkSel = null;
      ncRender();
      ncChanged();
      setStatus("已断开连线");
      return;
    }
    ncAddMenu(e.clientX, e.clientY);
  });
  box.addEventListener("contextmenu", ncCtxMenu);
  // Delete 删除框选节点或选中的连线；Ctrl+Z/Y 撤销重做；Ctrl+D 复制所选（焦点在输入框时不触发，让位原生编辑）
  document.addEventListener("keydown", e => {
    if ($("cvPanel").classList.contains("hidden")) return;
    if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
    const k = (e.key || "").toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === "z" && !e.shiftKey) { e.preventDefault(); ncUndo(); return; }
    if ((e.ctrlKey || e.metaKey) && (k === "y" || (k === "z" && e.shiftKey))) { e.preventDefault(); ncRedo(); return; }
    if ((e.ctrlKey || e.metaKey) && k === "d") { e.preventDefault(); ncDuplicateSel(); return; }
    if (e.key !== "Delete") return;
    if (ncSel.size) {
      [...ncSel].forEach(ncDelNode);
      ncSel.clear();
      ncRender();
      ncChanged();
    } else if (ncLinkSel) {
      NC.links = NC.links.filter(x => x !== ncLinkSel);
      ncLinkSel = null;
      ncRender();
      ncChanged();
    }
  });
  ncHistoryReset();   // 撤销基线 = 启动恢复后的初始内容
});
