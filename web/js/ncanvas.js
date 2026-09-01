// 节点画布页（LeaferJS 无限画布）：提示词可视化编排。
// 素材/结构节点（人物/服装/场景/主体定义/保留分析/创作目标/分镜/声音/附加）从右侧输出端口拖线，
// 汇入「H3提示词合并器」的类型化输入端口（subject/summary/retention/detail/sound/other），
// 合并器 → 「输出」节点实时组装最终提示词并可直接提交生成，或 → 「AutoDL API」节点用节点自带的
// 工作流/时长/分辨率/Seed 参数直接提交。带输入口的聚合节点（人物/主体定义）实时显示输入链整合结果。
// 连线交互：单击选中高亮（Delete 删除），按住拖到空白处松开=断开，拖到其他合法端口=改接，右键=断开。
// 渲染分层：LeaferJS 负责连线（矢量，缩放不糊），DOM 负责节点卡片（文本编辑不用重造）；
// 两层共用同一份 pan/zoom（Leafer 内容组 set transform，DOM 层 CSS transform）。
// 画布整体持久化到 canvas.json（goGetCanvas/goSaveCanvas，自由 JSON）。

// ---------- 节点类型 ----------
// port = 该节点输出连线的"类型"；accept = 该节点左侧输入端口接受的连线类型（链式聚合）。
// 层级：人物特征/服装/姿势 ─(charpart)→ 人物 ─(character)→ 主体定义 ─(subject)→ 合并器
const NC_PORTS = ["subject", "summary", "retention", "detail", "sound", "other"];
const NC_PORT_NAMES = { subject: "主体定义", summary: "创作目标", retention: "保留分析", detail: "细节描述", sound: "声音配乐", other: "附加内容",
  charpart: "人物", character: "主体定义", out: "输出" };
// 合并器各输入端口接受的连线类型（subject 口放宽：允许人物/部件节点跳过主体定义直连）
const NC_MERGER_ACCEPT = {
  subject: ["subject", "character", "charpart"], summary: ["summary"], retention: ["retention"],
  detail: ["detail"], sound: ["sound"], other: ["other"],
};
const NC_TYPES = {
  traits:    { label: "人物特征", port: "charpart", ph: "发型/发色、妆容、体态、配饰…（正面描述，否定式约束无效）" },
  outfit:    { label: "服装", port: "charpart", ph: "服装：款式、颜色、材质与必须保持不变的部分。" },
  pose:      { label: "姿势", port: "charpart", ph: "姿势：站姿/坐姿/手势/视线方向…" },
  character: { label: "人物", port: "character", ref: "img", accept: ["charpart"],
               ph: "身份声明：<Subject 1> 是 <Picture 1> 中的人物……（特征/服装/姿势节点从左侧输入口连入）" },
  scene:     { label: "场景", port: "detail", ph: "环境与光线：地点、时间、背景元素、灯光方向与色调。" },
  subject:   { label: "主体定义", port: "subject", accept: ["character", "charpart"],
               ph: "<Subject 1> is the actor …; preserve her face, hairstyle and outfit.（人物节点从左侧输入口连入）" },
  retention: { label: "保留分析", port: "retention", ph: "<Subject 1> (appears in [Shot 1]): fully_preserved - face, hairstyle, outfit" },
  summary:   { label: "创作目标", port: "summary", ph: "[reference generation] <Subject 1> introduces …" },
  shots:     { label: "分镜", port: "detail", ph: "手写分镜：\n[Shot 1] {初始构图}. {主体动作}. Camera: tracking shot + medium amplitude + slow speed." },
  sound:     { label: "声音与配乐", port: "sound", ph: "overall_soundscape:\n…\nnon_diegetic_music:\n…" },
  other:     { label: "附加内容", port: "other", ph: "自由内容（画面文字、风格约束、编辑要求等）。" },
  merger:    { label: "H3提示词合并器", merger: true },
  output:    { label: "输出", output: true },
  api:       { label: "AutoDL API", api: true },
};

// 多画布：NC_LIST 为全部画布，NC 始终指向当前画布的 data（切换即换引用，内容天然实时保存）
let NC_LIST = [];
let ncActiveId = "";
let NC = { pan: { x: 0, y: 0 }, zoom: 1, nodes: [], links: [] };
// node: {id, seq, type, x, y, text, ref}   link: {id, from, to, port}（port 是 to 节点的输入端口；数组顺序=同端口拼接顺序）
let ncSeq = 0;
const ncSel = new Set();          // 多选的节点对象（会话内）
let ncLinkSel = null;             // 选中的连线（单击选中高亮；拖到空白处松开=断开）
let ncLf = null, ncLinkGroup = null, ncWirePath = null;   // Leafer 实例 / 连线组 / 拖拽中的临时连线
let ncSaveTimer = 0;
const NC_NODE_W = 250;

const ncAccent = () => (getComputedStyle(document.body).getPropertyValue("--accent") || "#4f8cff").trim() || "#4f8cff";
const ncTypeOf = id => (NC.nodes.find(n => n.id === id) || {}).type;
const ncNode = id => NC.nodes.find(n => n.id === id);

// ---------- 视口变换：DOM 层与 Leafer 连线组同步 ----------
function ncApplyView() {
  $("ncWorld").style.transform = `translate(${NC.pan.x}px, ${NC.pan.y}px) scale(${NC.zoom})`;
  if (ncLinkGroup) ncLinkGroup.set({ x: NC.pan.x, y: NC.pan.y, scaleX: NC.zoom, scaleY: NC.zoom });
  const pct = $("ncZoomPct");
  if (pct) pct.textContent = Math.round(NC.zoom * 100) + "%";
}
function ncToWorld(clientX, clientY) {
  const r = $("ncBox").getBoundingClientRect();
  return { x: (clientX - r.left - NC.pan.x) / NC.zoom, y: (clientY - r.top - NC.pan.y) / NC.zoom };
}

// 缩放控制：菜单栏 ± 按钮与视图菜单共用，以画布中心为锚点
function ncZoomStep(dir) {
  const r = $("ncBox").getBoundingClientRect();
  const cx = r.width / 2, cy = r.height / 2;
  const nz = Math.min(1.75, Math.max(0.35, NC.zoom * (dir > 0 ? 1.25 : 1 / 1.25)));
  NC.pan = { x: cx - (cx - NC.pan.x) * (nz / NC.zoom), y: cy - (cy - NC.pan.y) * (nz / NC.zoom) };
  NC.zoom = nz;
  ncApplyView();
  ncChanged();
}

function ncZoomReset() {
  NC.pan = { x: 0, y: 0 };
  NC.zoom = 1;
  ncApplyView();
  ncChanged();
}

// 适配内容：全部节点收进视口
function ncFitView() {
  if (!NC.nodes.length) { ncZoomReset(); return; }
  const r = $("ncBox").getBoundingClientRect();
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  NC.nodes.forEach(n => {
    const w = n._el ? n._el.offsetWidth : NC_NODE_W, h = n._el ? n._el.offsetHeight : 140;
    x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y);
    x1 = Math.max(x1, n.x + w); y1 = Math.max(y1, n.y + h);
  });
  const pad = 60;
  const nz = Math.min(1.5, Math.max(0.2, Math.min(r.width / (x1 - x0 + pad * 2), r.height / (y1 - y0 + pad * 2))));
  NC.zoom = nz;
  NC.pan = { x: (r.width - (x1 - x0) * nz) / 2 - x0 * nz, y: (r.height - (y1 - y0) * nz) / 2 - y0 * nz };
  ncApplyView();
  ncChanged();
}

// ---------- 持久化（多画布格式 v2；旧版单画布自动迁移为"画布 1"） ----------
function ncSerialize() {
  return JSON.stringify({ v: 2, active: ncActiveId, canvases: NC_LIST.map(e => ({ id: e.id, name: e.name, data: e.data })) });
}

function ncChanged() {
  ncUpdateOutputs();
  ncDrawLinks();
  clearTimeout(ncSaveTimer);
  ncSaveTimer = setTimeout(() => {
    window.goSaveCanvas(ncSerialize());
  }, 400);
}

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
  ncRender();
  ncRenderTabs();
  ncChanged();
}

// ---------- 节点增删 ----------
function ncAddNode(type, x, y, text) {
  const n = { id: "n" + Date.now().toString(36) + (++ncSeq), seq: ncSeq, type, x, y, text: text || "", ref: 0 };
  NC.nodes.push(n);
  return n;
}

function ncDelNode(n) {
  NC.links = NC.links.filter(l => l.from !== n.id && l.to !== n.id);
  NC.nodes = NC.nodes.filter(x => x !== n);
  ncSel.delete(n);
  if (ncLinkSel && (ncLinkSel.from === n.id || ncLinkSel.to === n.id)) ncLinkSel = null;
}

function ncLinkId() { return "l" + Date.now().toString(36) + (++ncSeq); }

function ncStarter(silent) {
  // 基础套装（链式聚合）：人物特征/服装/姿势 → 人物 → 主体定义 → 合并器.subject；
  // 保留分析/创作目标/场景直连合并器；合并器 → 输出
  const m = ncAddNode("merger", 900, 300);
  const o = ncAddNode("output", 1280, 280);
  NC.links.push({ id: ncLinkId(), from: m.id, to: o.id, port: "out" });
  const c = ncAddNode("character", 330, 220);
  const s = ncAddNode("subject", 620, 220);
  NC.links.push({ id: ncLinkId(), from: c.id, to: s.id, port: "in" });
  NC.links.push({ id: ncLinkId(), from: s.id, to: m.id, port: "subject" });
  [["traits", 40, 40], ["outfit", 40, 230], ["pose", 40, 420]].forEach(([t, x, y]) => {
    const n = ncAddNode(t, x, y);
    NC.links.push({ id: ncLinkId(), from: n.id, to: c.id, port: "in" });
  });
  [["retention", 620, 440], ["summary", 620, 650], ["scene", 620, 860]].forEach(([t, x, y]) => {
    const n = ncAddNode(t, x, y);
    NC.links.push({ id: ncLinkId(), from: n.id, to: m.id, port: NC_TYPES[t].port });
  });
  ncRender();
  ncChanged();
  if (!silent) setStatus("已生成一套基础节点：特征/服装/姿势 → 人物 → 主体定义 → 合并器 → 输出", "ok");
}

async function ncClear() {
  if (!NC.nodes.length) return;
  if (!(await dlgConfirm("清空整张画布？（节点与连线全部删除）", { danger: true }))) return;
  NC.nodes = [];
  NC.links = [];
  ncSel.clear();
  ncRender();
  ncChanged();
  setStatus("已清空画布", "ok");
}

// 整理布局：按聚合层级分列——部件 → 人物 → 结构节点 → 合并器 → 输出/API
function ncAutoLayout() {
  const cols = [
    ["traits", "outfit", "pose"],
    ["character"],
    ["subject", "retention", "summary", "scene", "shots", "sound", "other"],
    ["merger"],
    ["output", "api"],
  ];
  cols.forEach((types, ci) => {
    let y = 40;
    types.forEach(t => NC.nodes.filter(n => n.type === t).forEach(n => { n.x = 40 + ci * 300; n.y = y; y += 210; }));
  });
  ncRender();
  ncChanged();
}

// ---------- 组装（供输出节点复用） ----------
// 节点文本：带输入端口的节点（人物/主体定义）沿输入链递归合成——自己的文本在前，输入节点的文本在后；
// 兼容旧版人物节点的 fields 结构化字段
function ncNodeText(n, seen) {
  seen = seen || new Set();
  if (seen.has(n.id)) return "";   // 环/菱形重复访问：去重，不再重复拼接
  const t = NC_TYPES[n.type];
  const own = [];
  if (t.fields && n.fields) {   // 旧版人物节点遗留的结构化字段
    t.fields.forEach(([k, label]) => {
      const v = (n.fields[k] || "").trim();
      if (v) own.push(`${label}：${v}`);
    });
  }
  if ((n.text || "").trim()) own.push(n.text.trim());
  if (!t.accept) return own.join("\n");   // 叶子节点不进 seen：被多个聚合节点共享时各拼一份
  seen.add(n.id);
  const inTexts = NC.links.filter(l => l.to === n.id && l.port === "in")
    .map(l => ncNode(l.from)).filter(Boolean)
    .map(x => ncNodeText(x, seen)).filter(Boolean);
  return [...own, ...inTexts].filter(Boolean).join("\n");
}
// 目标合并器：连到输出节点的那个；没有则取第一个合并器
function ncMerger() {
  const out = NC.nodes.find(n => n.type === "output");
  if (out) {
    const l = NC.links.find(l => l.to === out.id && l.port === "out");
    if (l) return ncNode(l.from);
  }
  return NC.nodes.find(n => n.type === "merger");
}

// AutoDL API 节点各自连入的合并器（与输出节点互不影响）
function ncApiMerger(n) {
  const l = NC.links.find(l => l.to === n.id && l.port === "out");
  const src = l && ncNode(l.from);
  return src && NC_TYPES[src.type].merger ? src : null;
}

// 合并器某输入端口下、按连线顺序拼接的非空文本
function ncPortText(port, m) {
  m = m || ncMerger();
  if (!m) return "";
  return NC.links.filter(l => l.to === m.id && l.port === port)
    .map(l => ncNode(l.from))
    .filter(Boolean)
    .map(n => ncNodeText(n))   // 不能直接 .map(ncNodeText)：map 会把下标当 seen 参数传入
    .map(t => t.trim()).filter(Boolean).join("\n");
}

function ncBuildPrompt(m) {
  const pt = p => ncPortText(p, m);
  const blocks = [];
  const subj = pt("subject");
  if (subj) blocks.push("subject_definitions:\n" + subj);
  const sm = pt("summary");
  if (sm) blocks.push("summary:\n" + sm);
  const rt = pt("retention");
  if (rt) blocks.push("retention_analysis:\n" + rt);
  const dt = pt("detail");
  if (dt) blocks.push("detailed_description:\n" + dt);
  const snd = pt("sound");
  if (snd) blocks.push(snd);
  const other = pt("other");
  if (other) blocks.push(other);
  return blocks.join("\n\n");
}

// ---------- 输出节点刷新（不重排 DOM，只更新文本，避免输入被打断） ----------
function ncUpdateOutputs() {
  // 聚合节点（人物/主体定义）：实时显示 自身文本 + 左侧输入链 的整合结果
  NC.nodes.forEach(n => {
    if (!n._integPrev) return;
    const t = ncNodeText(n).trim();
    n._integPrev.textContent = t || "（从左侧输入口连入后，在此整合显示）";
    n._integPrev.classList.toggle("empty", !t);
  });
  // AutoDL API 节点：预览各自连入的合并器组装出的提示词
  NC.nodes.filter(n => n.type === "api").forEach(n => {
    if (!n._el) return;
    const m = ncApiMerger(n);
    const text = m ? ncBuildPrompt(m) : "";
    const prev = n._el.querySelector(".nc-prev");
    prev.textContent = m ? (text || "（合并器各端口还没有内容）") : "（从合并器右侧输出连入）";
    prev.classList.toggle("empty", !text);
    n._el.querySelector(".nc-count").textContent = `共 ${text.length} 字`;
    n._go.disabled = !m;
    n._text = text;
  });
  const text = ncBuildPrompt();
  NC.nodes.filter(n => n.type === "output").forEach(n => {
    if (!n._el) return;
    const prev = n._el.querySelector(".nc-prev");
    prev.textContent = text || "（合并器各端口还没有内容）";
    prev.classList.toggle("empty", !text);
    n._el.querySelector(".nc-count").textContent = `共 ${text.length} 字`;
    const warn = n._el.querySelector(".nc-warn");
    const m = ncMerger();
    const w = !m ? "画布上没有合并器节点" : (!NC.links.some(l => l.to === n.id && l.port === "out") ? "合并器尚未连到本输出节点" : "");
    warn.textContent = w;
    warn.style.display = w ? "" : "none";
    n._go.disabled = !text;
    n._text = text;
  });
}

// ---------- 连线绘制（LeaferJS，矢量缩放不糊） ----------
function ncDrawLinks() {
  if (!ncLinkGroup) return;
  ncLinkGroup.clear();
  ncWirePath = null;
  const c = ncAccent();
  const warn = (getComputedStyle(document.body).getPropertyValue("--warn") || "").trim() || "#e6a23c";
  NC.links.forEach(l => {
    const a = ncOutPortPos(l.from), b = ncInPortPos(l.to, l.port);
    if (!a || !b) return;
    const sel = l === ncLinkSel;   // 选中的连线加粗变色
    ncLinkGroup.add(new LeaferUI.Path({ path: ncBezier(a, b), stroke: sel ? warn : c, strokeWidth: sel ? 3.5 : 2, endArrow: "angle" }));
  });
}

function ncBezier(a, b) {
  const dx = Math.max(40, Math.abs(b.x - a.x) / 2);
  return `M ${a.x} ${a.y} C ${a.x + dx} ${a.y}, ${b.x - dx} ${b.y}, ${b.x} ${b.y}`;
}

// 点到贝塞尔连线的最近距离（采样成折线逐段量）
function ncBezierDist(a, b, x, y) {
  const dx = Math.max(40, Math.abs(b.x - a.x) / 2);
  const c1x = a.x + dx, c2x = b.x - dx;
  let px = a.x, py = a.y, min = Infinity;
  for (let i = 1; i <= 30; i++) {
    const t = i / 30, mt = 1 - t;
    const qx = mt*mt*mt*a.x + 3*mt*mt*t*c1x + 3*mt*t*t*c2x + t*t*t*b.x;
    const qy = mt*mt*mt*a.y + 3*mt*mt*t*a.y + 3*mt*t*t*b.y + t*t*t*b.y;
    const sx = qx - px, sy = qy - py;
    const len2 = sx*sx + sy*sy;
    let u = len2 ? ((x - px)*sx + (y - py)*sy) / len2 : 0;
    u = Math.max(0, Math.min(1, u));
    const d = Math.hypot(px + u*sx - x, py + u*sy - y);
    if (d < min) min = d;
    px = qx; py = qy;
  }
  return min;
}

// 世界坐标命中哪条连线（容差换算成世界单位，缩放手感一致）
function ncHitLink(wx, wy) {
  let best = null, bestD = 7 / NC.zoom;
  NC.links.forEach(l => {
    const a = ncOutPortPos(l.from), b = ncInPortPos(l.to, l.port);
    if (!a || !b) return;
    const d = ncBezierDist(a, b, wx, wy);
    if (d < bestD) { bestD = d; best = l; }
  });
  return best;
}

// 按住连线：先选中高亮；拖动超过阈值则断开原线、携带来源端重新拖线（落空=取消连接）
function ncWireGrab(e, l) {
  e.preventDefault();
  ncSel.clear();
  ncLinkSel = l;
  ncRefreshSel();
  ncDrawLinks();
  const box = $("ncBox");
  box.setPointerCapture(e.pointerId);
  const sx = e.clientX, sy = e.clientY;
  let moved = false;
  const move = ev => {
    if (moved || Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) <= 4) return;
    moved = true;
    NC.links = NC.links.filter(x => x !== l);
    ncLinkSel = null;
    const fromNode = ncNode(l.from);
    ncRender();
    ncChanged();
    if (fromNode) ncWireStart(e, fromNode, true);   // 复用原始 pointerdown 事件接着拖
  };
  const up = () => {
    box.removeEventListener("pointermove", move);
    box.removeEventListener("pointerup", up);
    // 未拖动 = 单击选中，保持高亮
  };
  box.addEventListener("pointermove", move);
  box.addEventListener("pointerup", up);
}

// 端口世界坐标：沿 offsetParent 链量到节点，再加节点位置
function ncPortWorld(n, portEl) {
  const ne = n._el;
  if (!ne || !portEl) return null;
  let x = 0, y = 0, el = portEl;
  while (el && el !== ne) { x += el.offsetLeft; y += el.offsetTop; el = el.offsetParent; }
  return { x: n.x + x + portEl.offsetWidth / 2, y: n.y + y + portEl.offsetHeight / 2 };
}
function ncOutPortPos(nodeId) {
  const n = ncNode(nodeId);
  if (!n || !n._el) return null;
  return ncPortWorld(n, n._el.querySelector(".nc-out"));
}
function ncInPortPos(nodeId, port) {
  const n = ncNode(nodeId);
  if (!n || !n._el) return null;
  const sel = n.type === "output" ? ".nc-in" : `.nc-in[data-port="${port}"]`;
  return ncPortWorld(n, n._el.querySelector(sel));
}

// ---------- 渲染 ----------
function ncRender() {
  const world = $("ncWorld");
  world.querySelectorAll(".nc-node").forEach(el => el.remove());
  NC.nodes.forEach(n => { n._el = null; });
  NC.nodes.forEach(n => world.appendChild(ncNodeEl(n)));
  ncApplyView();
  ncRefreshSel();
  ncUpdateOutputs();
  ncDrawLinks();
}

function ncRefreshSel() {
  NC.nodes.forEach(n => n._el && n._el.classList.toggle("selected", ncSel.has(n)));
}

function ncNodeEl(n) {
  const t = NC_TYPES[n.type];
  const d = el("div", "nc-node" + (t.merger ? " nc-merger" : "") + (t.output ? " nc-output" : "") + (t.api ? " nc-api" : ""));
  n._el = d;
  d.style.left = n.x + "px";
  d.style.top = n.y + "px";

  // 标题栏（拖拽手柄）
  const head = el("div", "nc-head");
  head.title = "按住拖动节点";
  head.appendChild(el("span", "nc-title", `${n.seq} · ${t.label}`));
  head.appendChild(mkBtn("×", () => { ncDelNode(n); ncRender(); ncChanged(); }, "hist-del nc-mv"));
  ncWireNodeDrag(head, d, n);
  d.appendChild(head);

  if (t.merger) ncBuildMergerBody(d, n);
  else if (t.output) ncBuildOutputBody(d, n);
  else if (t.api) ncBuildApiBody(d, n);
  else ncBuildSourceBody(d, n, t);

  // 输入端口：带 accept 的节点（人物/主体定义）左侧输入点，接受链式聚合连线
  if (t.accept) {
    const p = el("span", "nc-port nc-in");
    p.dataset.port = "in";
    p.title = `输入：${t.accept.map(k => NC_PORT_NAMES[k]).join("、")}节点`;
    p.addEventListener("pointerdown", e => ncWireDetach(e, n, "in"));
    d.appendChild(p);
  }
  // 输出端口：源节点与合并器在右侧；输出/API 节点无
  if (!t.output && !t.api) {
    const p = el("span", "nc-port nc-out");
    p.title = t.merger ? "输出：连到「输出」节点" : `输出 → ${NC_PORT_NAMES[t.port]}`;
    p.addEventListener("pointerdown", e => ncWireStart(e, n, null));
    d.appendChild(p);
  }
  return d;
}

// 源节点：可选参考图绑定 + 内容输入（人物 = 结构化三字段；其余 = 自动增高文本区）
function ncBuildSourceBody(d, n, t) {
  if (t.ref === "img") {
    const row = el("div", "nc-ref");
    const sel = document.createElement("select");
    row.appendChild(el("span", "", "参考图"));
    row.appendChild(sel);
    const thumb = document.createElement("img");
    thumb.style.display = "none";
    row.appendChild(thumb);
    const fillSel = () => {
      const fix = $("fixPos") && $("fixPos").checked;
      sel.innerHTML = '<option value="">不绑定</option>';
      images.forEach((f, i) => {
        const no = fix && f.slot ? f.slot : i + 1;
        const op = document.createElement("option");
        op.value = no;
        op.textContent = `图${no} · ${f.name}`;
        sel.appendChild(op);
      });
      sel.value = n.ref || "";
      const img = images.find((f, i) => (fix && f.slot ? f.slot : i + 1) === +sel.value);
      thumb.style.display = img ? "" : "none";
      if (img) thumb.src = img.dataUrl;
    };
    sel.addEventListener("change", () => { n.ref = +sel.value || 0; fillSel(); ncChanged(); });
    n._fillRef = fillSel;
    fillSel();
    d.appendChild(row);
  }
  if (t.fields) {
    if (!n.fields) n.fields = {};
    t.fields.forEach(([k, label, ph]) => {
      const row = el("div", "nc-field");
      row.appendChild(el("span", "nc-flabel", label));
      const inp = document.createElement("input");
      inp.type = "text";
      inp.value = n.fields[k] || "";
      inp.placeholder = ph || "";
      inp.addEventListener("input", () => { n.fields[k] = inp.value; ncChanged(); });
      inp.addEventListener("pointerdown", e => e.stopPropagation());
      row.appendChild(inp);
      d.appendChild(row);
    });
    return;
  }
  const ta = document.createElement("textarea");
  ta.placeholder = t.ph || "";
  ta.value = n.text;
  const grow = () => { ta.style.height = "auto"; ta.style.height = ta.scrollHeight + "px"; };
  ta.addEventListener("input", () => { n.text = ta.value; grow(); ncChanged(); });
  ta.addEventListener("pointerdown", e => e.stopPropagation());
  d.appendChild(ta);
  n._ta = ta;
  n._grow = grow;   // 面板隐藏时量不到高度，切回标签页时重新量
  queueMicrotask(grow);
  // 聚合节点（人物/主体定义）：整合预览区，只读显示 自身 + 左侧输入链 的合成文本
  if (t.accept) {
    const box = el("div", "nc-integ");
    box.appendChild(el("div", "nc-integ-label", "整合结果（自身 + 输入链，只读）"));
    const prev = el("div", "nc-prev nc-integ-prev empty", "（从左侧输入口连入后，在此整合显示）");
    box.appendChild(prev);
    d.appendChild(box);
    n._integPrev = prev;
  }
}

// 合并器：六个类型化输入端口行，行内 chips 显示已连来源（← 调序 / × 断开）
function ncBuildMergerBody(d, n) {
  NC_PORTS.forEach(port => {
    const row = el("div", "nc-mrow");
    const p = el("span", "nc-port nc-in");
    p.dataset.port = port;
    p.title = `输入：${NC_PORT_NAMES[port]}`;
    p.addEventListener("pointerdown", e => ncWireDetach(e, n, port));
    row.appendChild(p);
    row.appendChild(el("span", "nc-pname", NC_PORT_NAMES[port]));
    const chips = el("div", "nc-chips");
    NC.links.forEach(l => {
      if (l.to !== n.id || l.port !== port) return;
      const src = ncNode(l.from);
      if (!src) return;
      const chip = el("span", "nc-chip");
      chip.appendChild(el("span", "", `${src.seq}·${NC_TYPES[src.type].label}`));
      const mv = el("i", "", "←");
      mv.title = "拼接顺序前移";
      mv.onclick = () => {
        const samePort = NC.links.filter(x => x.to === n.id && x.port === port);
        const i = samePort.indexOf(l);
        if (i <= 0) return;
        const gi = NC.links.indexOf(l), gj = NC.links.indexOf(samePort[i - 1]);
        [NC.links[gi], NC.links[gj]] = [NC.links[gj], NC.links[gi]];
        ncRender(); ncChanged();
      };
      const del = el("b", "", "×");
      del.title = "断开";
      del.onclick = () => { NC.links = NC.links.filter(x => x !== l); ncRender(); ncChanged(); };
      chip.appendChild(mv);
      chip.appendChild(del);
      chips.appendChild(chip);
    });
    row.appendChild(chips);
    d.appendChild(row);
  });
}

// 输出节点：预览 + 字数 + 复制/生成
function ncBuildOutputBody(d, n) {
  const inP = el("span", "nc-port nc-in");
  inP.dataset.port = "out";
  inP.title = "输入：来自合并器";
  inP.addEventListener("pointerdown", e => ncWireDetach(e, n, "out"));
  d.appendChild(inP);
  d.appendChild(el("div", "nc-prev empty", "（合并器各端口还没有内容）"));
  const warn = el("div", "nc-warn");
  warn.style.display = "none";
  d.appendChild(warn);
  const foot = el("div", "nc-ofoot");
  foot.appendChild(el("span", "nc-count", "共 0 字"));
  foot.appendChild(mkBtn("复制", async () => {
    if (!n._text) return;
    try { await navigator.clipboard.writeText(n._text); setStatus("已复制最终提示词", "ok"); }
    catch (e) { setStatus("复制失败: " + e.message, "error"); }
  }, "hist-del"));
  const go = mkBtn("生成", () => { if (n._text) submit(n._text, go); }, "hist-del");
  go.style.color = "var(--ok)";
  foot.appendChild(go);
  n._go = go;
  d.appendChild(foot);
}

// ---------- AutoDL API 节点 ----------
// 合并器 → API 节点：节点自带工作流/时长/分辨率/Seed 参数，生成按钮直接提交到 AutoDL，
// 不依赖生成页表单；参考图/音频/视频沿用生成页的参考列表（人物节点绑定的参考图也在其中）。
// 节点参数持久化在 n.cfg = {wf, dur, res, seed}
let NC_API_CAT = null, NC_API_TOKEN = true;
async function ncApiCatalog() {
  if (NC_API_CAT) return NC_API_CAT;
  NC_API_CAT = [];
  try {
    const d = JSON.parse(await window.goGetCatalog("autodl"));
    if (d.error) { setStatus("AutoDL 工作流目录加载失败: " + d.error, "error"); return NC_API_CAT; }
    NC_API_CAT = d.workflows || [];
    NC_API_TOKEN = !!d.has_token;
  } catch (e) {
    setStatus("AutoDL 工作流目录加载失败: " + e, "error");
  }
  return NC_API_CAT;
}

function ncBuildApiBody(d, n) {
  if (!n.cfg) n.cfg = {};
  const inP = el("span", "nc-port nc-in");
  inP.dataset.port = "out";
  inP.title = "输入：来自合并器";
  inP.addEventListener("pointerdown", e => ncWireDetach(e, n, "out"));
  d.appendChild(inP);

  // 工作流 / 时长 / 分辨率 / Seed（按工作流 kind 显隐，与生成页表单同一套规则）
  const wfRow = el("div", "nc-field");
  wfRow.appendChild(el("span", "nc-flabel", "工作流"));
  const wfSel = document.createElement("select");
  wfRow.appendChild(wfSel);
  d.appendChild(wfRow);

  const durRow = el("div", "nc-field");
  const durLabel = el("span", "nc-flabel", "时长（秒）");
  durRow.appendChild(durLabel);
  const durInp = document.createElement("input");
  durInp.type = "number";
  durRow.appendChild(durInp);
  d.appendChild(durRow);

  const resRow = el("div", "nc-field");
  resRow.appendChild(el("span", "nc-flabel", "分辨率"));
  const resSel = document.createElement("select");
  resRow.appendChild(resSel);
  d.appendChild(resRow);

  const seedRow = el("div", "nc-field");
  seedRow.appendChild(el("span", "nc-flabel", "Seed"));
  const seedInp = document.createElement("input");
  seedInp.type = "text";
  seedInp.placeholder = "留空 = 随机";
  seedInp.value = n.cfg.seed || "";
  seedRow.appendChild(seedInp);
  d.appendChild(seedRow);
  [wfSel, durInp, resSel, seedInp].forEach(x => x.addEventListener("pointerdown", e => e.stopPropagation()));

  const applyWf = () => {
    const w = (NC_API_CAT || []).find(x => x.id === wfSel.value);
    if (!w) return;
    const noDurRes = w.kind === "tts" || w.kind === "vidref";
    durRow.style.display = noDurRes ? "none" : "";
    resRow.style.display = noDurRes ? "none" : "";
    seedRow.style.display = (w.kind === "vidref" || w.kind === "multi") ? "" : "none";
    durLabel.textContent = w.dur_label || "时长（秒）";
    durInp.min = w.dur_min;
    durInp.max = w.dur_max;
    durInp.value = (n.cfg.dur >= w.dur_min && n.cfg.dur <= w.dur_max) ? n.cfg.dur : w.dur_def;
    const prevRes = resSel.value;
    resSel.innerHTML = "";
    (w.resolutions || []).forEach(r => {
      const o = document.createElement("option");
      o.value = o.textContent = r;
      resSel.appendChild(o);
    });
    resSel.value = (w.resolutions || []).includes(n.cfg.res) ? n.cfg.res
      : ((w.resolutions || []).includes(prevRes) ? prevRes : w.def_res);
  };
  wfSel.addEventListener("change", () => { n.cfg.wf = wfSel.value; applyWf(); ncChanged(); });
  durInp.addEventListener("change", () => { n.cfg.dur = +durInp.value || 0; ncChanged(); });
  resSel.addEventListener("change", () => { n.cfg.res = resSel.value; ncChanged(); });
  seedInp.addEventListener("input", () => { n.cfg.seed = seedInp.value.trim(); ncChanged(); });

  d.appendChild(el("div", "nc-prev empty", "（从合并器右侧输出连入）"));
  const warn = el("div", "nc-warn");
  warn.style.display = "none";
  d.appendChild(warn);
  const foot = el("div", "nc-ofoot");
  foot.appendChild(el("span", "nc-count", "共 0 字"));
  const go = mkBtn("生成", () => ncApiSubmit(n), "hist-del");
  go.style.color = "var(--ok)";
  foot.appendChild(go);
  d.appendChild(foot);
  n._go = go;
  n._durInp = durInp;
  n._resSel = resSel;
  n._seedInp = seedInp;

  // 工作流目录异步填充（节点渲染是同步的，目录取回后补选项并恢复上次的 cfg）
  ncApiCatalog().then(cat => {
    if (!n._el || !wfSel.isConnected) return;
    wfSel.innerHTML = "";
    cat.forEach(w => {
      const o = document.createElement("option");
      o.value = w.id;
      o.textContent = w.name;
      wfSel.appendChild(o);
    });
    wfSel.value = n.cfg.wf && cat.some(w => w.id === n.cfg.wf) ? n.cfg.wf : (cat[0] ? cat[0].id : "");
    n.cfg.wf = wfSel.value;
    applyWf();
    if (!NC_API_TOKEN) {
      warn.textContent = "未配置 AutoDL Token（config.json → platforms.autodl.token）";
      warn.style.display = "";
    }
  });
}

async function ncApiSubmit(n) {
  const w = (NC_API_CAT || []).find(x => x.id === n.cfg.wf);
  if (!w) { setStatus("AutoDL 工作流目录未加载，请稍候再试", "error"); return; }
  const text = (n._text || "").trim();
  if (!text && w.kind !== "lipsync" && w.kind !== "vidref" && !(await dlgConfirm("提示词为空，仍要提交吗？"))) return;
  let seed = null;
  if (w.kind === "vidref" || w.kind === "multi") {
    const s = (n._seedInp.value || "").trim();
    if (s !== "") {
      seed = Number(s);
      if (!Number.isInteger(seed)) { setStatus("Seed 必须是整数", "error"); return; }
    }
  }
  const payload = {
    platform: "autodl",
    workflow_id: w.id,
    prompt: text,
    duration: w.kind === "vidref" ? Math.round((videos[0] && videos[0].dur) || 0) : (+n._durInp.value || w.dur_def),
    resolution: n._resSel.value,
    images: refImageUrls(),
    audios: audios.map(f => f.dataUrl),
    videos: videos.map(f => f.dataUrl),
    seed
  };
  submitPayload(payload, n._go);
}

// ---------- 节点拖动（适配缩放；多选整组移动） ----------
function ncWireNodeDrag(head, nodeEl, n) {
  head.addEventListener("pointerdown", e => {
    if (e.target.closest("input,button,select,textarea") || e.button !== 0) return;
    e.preventDefault();
    if (!ncSel.has(n)) { ncSel.clear(); ncRefreshSel(); }
    const moving = ncSel.has(n) ? [...ncSel] : [n];
    const origins = new Map(moving.map(t => [t, { x: t.x, y: t.y }]));
    nodeEl.classList.add("dragging");
    head.setPointerCapture(e.pointerId);
    const sx = e.clientX, sy = e.clientY;
    const move = ev => {
      const dx = (ev.clientX - sx) / NC.zoom, dy = (ev.clientY - sy) / NC.zoom;
      moving.forEach(t => {
        const o = origins.get(t);
        t.x = o.x + dx;
        t.y = o.y + dy;
        if (t._el) { t._el.style.left = t.x + "px"; t._el.style.top = t.y + "px"; }
      });
      ncDrawLinks();
    };
    const up = () => {
      nodeEl.classList.remove("dragging");
      head.removeEventListener("pointermove", move);
      head.removeEventListener("pointerup", up);
      ncChanged();
    };
    head.addEventListener("pointermove", move);
    head.addEventListener("pointerup", up);
  });
}

// ---------- 连线交互 ----------
const ncKindOf = n => NC_TYPES[n.type].merger ? "out" : NC_TYPES[n.type].port;

// 目标节点的某输入端口是否接受该类型连线
function ncAccepts(node, portName, kind) {
  if (node.type === "output" || node.type === "api") return portName === "out" && kind === "out";
  if (node.type === "merger") return (NC_MERGER_ACCEPT[portName] || []).includes(kind);
  const acc = NC_TYPES[node.type].accept;
  return portName === "in" && !!acc && acc.includes(kind);
}

// 拖线中的合法输入端口高亮（kind = 连线类型）
function ncMarkHot(kind, on) {
  document.querySelectorAll(".nc-port.nc-in").forEach(p => {
    const nodeEl = p.closest(".nc-node");
    const node = nodeEl && NC.nodes.find(x => x._el === nodeEl);
    const match = node && ncAccepts(node, p.dataset.port, kind);
    p.classList.toggle("nc-hot", on && !!match);
    p.classList.toggle("nc-cold", on && !match);
  });
}

// 从输出端口开始拖线（连线类型由来源节点决定）
function ncWireStart(e, fromNode, carried) {
  if (e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  const kind = ncKindOf(fromNode);
  ncMarkHot(kind, true);
  const a = ncOutPortPos(fromNode.id);
  const box = $("ncBox");
  box.setPointerCapture(e.pointerId);
  const move = ev => {
    if (!ncLinkGroup) return;
    if (ncWirePath) { ncWirePath.remove(); ncWirePath = null; }
    const b = ncToWorld(ev.clientX, ev.clientY);
    ncWirePath = new LeaferUI.Path({ path: ncBezier(a, b), stroke: ncAccent(), strokeWidth: 2, dashPattern: [6, 4] });
    ncLinkGroup.add(ncWirePath);
  };
  const up = ev => {
    box.removeEventListener("pointermove", move);
    box.removeEventListener("pointerup", up);
    ncMarkHot(kind, false);
    if (ncWirePath) { ncWirePath.remove(); ncWirePath = null; }
    const t = document.elementFromPoint(ev.clientX, ev.clientY);
    const portEl = t && t.closest && t.closest(".nc-port.nc-in");
    const dropNodeEl = portEl && portEl.closest(".nc-node");
    const dropNode = dropNodeEl && NC.nodes.find(x => x._el === dropNodeEl);
    if (dropNode && dropNode.id !== fromNode.id && ncAccepts(dropNode, portEl.dataset.port, kind)) {
      // 输出/API 节点的 out 输入只保留一条；合并器与聚合节点的输入端口可多条（顺序=数组顺序）
      if (dropNode.type === "output" || dropNode.type === "api") NC.links = NC.links.filter(l => !(l.to === dropNode.id && l.port === "out"));
      NC.links.push({ id: ncLinkId(), from: fromNode.id, to: dropNode.id, port: portEl.dataset.port });
      ncRender();
      ncChanged();
    } else if (carried) {
      ncRender();   // 携带的线没落上合法端口 = 删除，重绘即可
      ncChanged();
    }
  };
  box.addEventListener("pointermove", move);
  box.addEventListener("pointerup", up);
}

// 从已占用的输入端口拖出：断开最近一条连线并携带着它的来源线重新落点（落空=删除）
function ncWireDetach(e, toNode, port) {
  if (e.button !== 0) return;
  const l = [...NC.links].reverse().find(l => l.to === toNode.id && l.port === port);
  if (!l) return;
  e.preventDefault();
  e.stopPropagation();
  NC.links = NC.links.filter(x => x !== l);
  const fromNode = ncNode(l.from);
  if (fromNode) ncWireStart(e, fromNode, true);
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
const NC_LIB_GROUPS = [
  ["素材", ["traits", "outfit", "pose", "character", "scene"]],
  ["结构", ["subject", "retention", "summary", "shots", "sound", "other"]],
  ["枢纽", ["merger", "output", "api"]],
];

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
      item.appendChild(el("span", "cv-lib-sub", cfg.port ? NC_PORT_NAMES[cfg.port] : (t === "merger" ? "枢纽" : t === "api" ? "API" : "输出")));
      item.title = cfg.ph ? cfg.ph.split("\n")[0] : cfg.label;
      item.draggable = true;
      item.addEventListener("dragstart", e => e.dataTransfer.setData("text/plain", t));
      item.onclick = () => {
        // 点击：加到当前视口中心，逐次错开
        const r = $("ncBox").getBoundingClientRect();
        const p = ncToWorld(r.left + r.width / 2, r.top + r.height / 2);
        const off = (NC.nodes.length % 5) * 24;
        ncAddNode(t, p.x - NC_NODE_W / 2 + off, p.y - 20 + off);
        ncRender();
        ncChanged();
      };
      lib.appendChild(item);
    });
  });
  lib.appendChild(el("div", "cv-lib-hint", "点击加到视口中心；拖上画布放到指定位置；双击空白或右键也可添加。单击连线选中高亮，按住拖到空白处松开即断开"));
}

// ---------- 右侧抽屉：提示词预设 + 资产库（标签页 + 搜索 + 类型筛选，可折叠，状态尽量记忆） ----------
// WebView2 里 UI 主路径走本地回环 HTTP（真实源，localStorage 可用但端口随机、不跨启动持久），
// SetHtml 回退路径是不透明源（访问 localStorage 直接抛 SecurityError，顶层抛错=整个模块报废），
// 因此先探测一次，不可用时降级为会话内内存态
const ncStore = (() => {
  try { localStorage.getItem("cvDrProbe"); return localStorage; } catch (e) {
    const m = {};
    return { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); } };
  }
})();
// 预设 module → 节点类型（旧的模块预设键映射到对应节点；新存的直接用节点类型作 module）
const NC_MOD2NODE = {
  subject_definitions: "subject", retention_analysis: "retention", summary: "summary",
  detailed_description: "shots", camera_action: "shots", soundscape: "sound", other: "other",
  var_character: "character", var_hairstyle: "character", var_outfit: "outfit", var_scene: "scene",
};
const ncNodeTypeOfMod = m => NC_MOD2NODE[m] || (NC_TYPES[m] && !NC_TYPES[m].merger && !NC_TYPES[m].output ? m : "");
// module 键的显示名（节点类型名直接复用 NC_TYPES）
const NC_MOD_LABEL = m => (NC_TYPES[ncNodeTypeOfMod(m)] || {}).label || m;

let NC_PRESETS = [], NC_ASSETS = [];
let ncDrTab = ncStore.getItem("cvDrTab") || "preset";
let ncDrKind = "";   // 资产类型筛选：""=全部

async function ncLoadDock() {
  try { NC_PRESETS = JSON.parse(await window.goGetModPresets()) || []; } catch (e) { NC_PRESETS = []; }
  try { NC_ASSETS = JSON.parse(await window.goGetAssets()) || []; } catch (e) { NC_ASSETS = []; }
  ncRenderDrawer();
}

function ncDrawerSetOpen(open) {
  $("cvDrawer").classList.toggle("hidden", !open);
  const t = $("cvDrawerToggle");
  t.textContent = open ? "▶" : "◀ 预设·资产";
  t.title = open ? "收起面板" : "展开预设 / 资产库";
  ncStore.setItem("cvDrOpen", open ? "1" : "0");
}

function ncDrawerSetTab(tab) {
  ncDrTab = tab;
  ncStore.setItem("cvDrTab", tab);
  $("cvDrTabPreset").classList.toggle("on", tab === "preset");
  $("cvDrTabAsset").classList.toggle("on", tab === "asset");
  $("cvDrKind").style.display = tab === "asset" ? "" : "none";
  ncRenderDrawer();
}

function ncRenderDrawer() {
  const list = $("cvDrList");
  if (!list) return;
  const q = ($("cvDrSearch").value || "").trim().toLowerCase();
  list.innerHTML = "";
  if (ncDrTab === "preset") ncRenderDrawerPresets(list, q);
  else ncRenderDrawerAssets(list, q);
}

// 预设列表：按节点类型分组存放（组顺序同左侧节点库；组头点击折叠/展开并记忆，搜索时强制全部展开）；
// 预设项点击加到视口中心，拖上画布定点，右键删除
const NC_PRESET_GROUP_ORDER = NC_LIB_GROUPS.flatMap(([, types]) => types);
function ncRenderDrawerPresets(list, q) {
  const presets = NC_PRESETS.filter(p => ncNodeTypeOfMod(p.module) && (p.content || "").trim())
    .filter(p => !q || p.name.toLowerCase().includes(q) || NC_MOD_LABEL(p.module).toLowerCase().includes(q) || p.content.toLowerCase().includes(q));
  if (!presets.length) {
    list.appendChild(el("div", "cv-dr-empty", q ? "没有匹配的预设" : "暂无预设——在节点上右键「存为预设」即可沉淀常用内容"));
    return;
  }
  const groups = new Map();
  presets.forEach(p => {
    const t = ncNodeTypeOfMod(p.module);
    if (!groups.has(t)) groups.set(t, []);
    groups.get(t).push(p);
  });
  [...groups.entries()]
    .sort((a, b) => {
      const ia = NC_PRESET_GROUP_ORDER.indexOf(a[0]), ib = NC_PRESET_GROUP_ORDER.indexOf(b[0]);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    })
    .forEach(([t, items]) => {
      const key = "cvDrGrp:" + t;
      const collapsed = !q && ncStore.getItem(key) === "0";
      const head = el("div", "cv-dr-grp");
      head.title = collapsed ? "展开该分组" : "折叠该分组";
      head.appendChild(el("span", "cv-dr-grp-arrow", collapsed ? "▸" : "▾"));
      head.appendChild(el("span", "cv-dr-grp-name", NC_TYPES[t].label));
      head.appendChild(el("span", "cv-dr-grp-n", String(items.length)));
      head.onclick = () => { ncStore.setItem(key, collapsed ? "1" : "0"); ncRenderDrawer(); };
      list.appendChild(head);
      if (!collapsed) items.forEach(p => list.appendChild(ncDrawerPresetEl(p)));
    });
}

// 单个预设条目（分组标题已标明类型，条目不重复带模块标签）
function ncDrawerPresetEl(p) {
  const d = el("div", "cv-dr-item");
  d.title = p.content;
  d.appendChild(el("div", "cv-pname", p.name));
  d.draggable = true;
  d.addEventListener("dragstart", e => e.dataTransfer.setData("text/plain", JSON.stringify({ nc: "preset", module: p.module, content: p.content })));
  d.onclick = () => ncSpawnPreset(p, null);
  d.oncontextmenu = e => {
    e.preventDefault();
    ctxMenu(e.clientX, e.clientY, [
      { label: "删除预设", danger: true, fn: async () => {
        const err = await window.goDeleteModPreset(p.module, p.name);
        if (err) { setStatus("删除失败: " + err, "error"); return; }
        ncLoadDock();
        setStatus(`已删除预设：${p.name}`, "ok");
      } },
    ]);
  };
  return d;
}

// 资产列表：缩略图 + 名称 + 类型；点击插入参考（图片另生成人物节点），拖上画布定点
function ncRenderDrawerAssets(list, q) {
  const assets = NC_ASSETS.filter(a => (!ncDrKind || a.kind === ncDrKind) && (!q || a.name.toLowerCase().includes(q)));
  if (!assets.length) {
    list.appendChild(el("div", "cv-dr-empty", (q || ncDrKind) ? "没有匹配的资产" : "资产库为空——到「资产库」标签页添加图片/音频/视频"));
    return;
  }
  assets.forEach(a => {
    const d = el("div", "cv-dr-item cv-dr-asset");
    d.title = a.name;
    const th = el("span", "cv-dr-thumb");
    if (a.kind === "img") {
      const img = document.createElement("img");
      img.src = assetThumbUrl(a);
      img.loading = "lazy";
      img.decoding = "async";
      img.alt = "";
      th.appendChild(img);
    } else {
      th.textContent = a.kind === "vid" ? "🎬" : "🎵";
    }
    d.appendChild(th);
    const meta = el("div", "cv-dr-ameta");
    meta.appendChild(el("div", "cv-dr-aname", a.name));
    meta.appendChild(el("div", "cv-pmod", ASSET_KIND_NAMES[a.kind] || a.kind));
    d.appendChild(meta);
    d.draggable = true;
    d.addEventListener("dragstart", e => e.dataTransfer.setData("text/plain", JSON.stringify({ nc: "asset", id: a.id })));
    d.onclick = () => ncDropAsset(a, null);
    list.appendChild(d);
  });
}

// 由预设生成节点：pos 为空时放视口中心
function ncSpawnPreset(p, pos) {
  const type = ncNodeTypeOfMod(p.module);
  if (!type) return;
  if (!pos) {
    const r = $("ncBox").getBoundingClientRect();
    const c = ncToWorld(r.left + r.width / 2, r.top + r.height / 2);
    const off = (NC.nodes.length % 5) * 24;
    pos = { x: c.x - NC_NODE_W / 2 + off, y: c.y - 20 + off };
  }
  ncAddNode(type, pos.x, pos.y, p.content);
  ncRender();
  ncChanged();
  setStatus(`已生成「${NC_TYPES[type].label}」节点：${p.name}`, "ok");
}

// 图片资产：插入参考文件 + 生成绑定好的人物节点（pos 为空 = 视口中心）；音频/视频只插入参考
async function ncDropAsset(a, pos) {
  if (a.kind !== "img") { insertAssetToRefs(a); return; }
  let dataUrl;
  try { dataUrl = await urlToDataURL(assetUrl(a)); } catch (e) {
    setStatus(`资产读取失败: ${a.name}`, "error");
    return;
  }
  if (a.mime && dataUrl.startsWith("data:")) dataUrl = dataUrl.replace(/^data:[^;]+/, "data:" + a.mime);
  const err = addRef("img", { name: a.name, dataUrl });
  if (err) { setStatus(err, "error"); return; }
  const fix = $("fixPos") && $("fixPos").checked;
  const last = images[images.length - 1];
  if (!pos) {
    const r = $("ncBox").getBoundingClientRect();
    pos = ncToWorld(r.left + r.width / 2, r.top + r.height / 2);
  }
  const n = ncAddNode("character", pos.x - NC_NODE_W / 2, pos.y - 20, "");
  n.ref = fix && last.slot ? last.slot : images.length;
  ncRender();
  ncChanged();
  setStatus(`已插入参考图并生成「人物」节点：${a.name}`, "ok");
}

// ---------- 右键菜单 / 双击加节点 ----------
function ncAddMenu(x, y) {
  const p = ncToWorld(x, y);
  const items = Object.keys(NC_TYPES).map(t => ({
    label: "＋ " + NC_TYPES[t].label,
    fn: () => { ncAddNode(t, p.x - NC_NODE_W / 2, p.y - 20); ncRender(); ncChanged(); }
  }));
  items.push("-");
  items.push({ label: "整理布局", disabled: !NC.nodes.length, fn: ncAutoLayout });
  items.push({ label: "视图复位（100% 回原点）", fn: () => { NC.pan = { x: 0, y: 0 }; NC.zoom = 1; ncApplyView(); ncChanged(); } });
  ctxMenu(x, y, items);
}

function ncCtxMenu(e) {
  e.preventDefault();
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

// ---------- 框选 ----------
function ncRubberStart(e) {
  e.preventDefault();
  const box = $("ncBox");
  const br = box.getBoundingClientRect();
  const rb = el("div", "nc-rubber");
  box.appendChild(rb);
  const x0 = e.clientX - br.left, y0 = e.clientY - br.top;
  box.setPointerCapture(e.pointerId);
  const move = ev => {
    const x1 = ev.clientX - br.left, y1 = ev.clientY - br.top;
    rb.style.left = Math.min(x0, x1) + "px";
    rb.style.top = Math.min(y0, y1) + "px";
    rb.style.width = Math.abs(x1 - x0) + "px";
    rb.style.height = Math.abs(y1 - y0) + "px";
  };
  const up = () => {
    box.removeEventListener("pointermove", move);
    box.removeEventListener("pointerup", up);
    const rr = rb.getBoundingClientRect();
    rb.remove();
    if (rr.width > 4 || rr.height > 4) {
      NC.nodes.forEach(n => {
        if (!n._el) return;
        const cr = n._el.getBoundingClientRect();
        if (cr.left < rr.right && cr.right > rr.left && cr.top < rr.bottom && cr.bottom > rr.top) ncSel.add(n);
      });
      ncRefreshSel();
    }
  };
  box.addEventListener("pointermove", move);
  box.addEventListener("pointerup", up);
  move(e);
}

// ---------- 对外接口 ----------
// Leafer 在面板隐藏时初始化量不到尺寸，改为首次可见时惰性创建
function ncEnsureLf() {
  if (ncLf) return;
  ncLf = new LeaferUI.Leafer({ view: $("ncLf"), fill: "transparent" });
  ncLinkGroup = new LeaferUI.Group();
  ncLf.add(ncLinkGroup);
  ncApplyView();
  ncDrawLinks();
}

// 切到画布页时：惰性初始化 Leafer，刷新参考图绑定下拉、重新量文本框高度（隐藏时量不到）并重绘连线
function ncOnShow() {
  ncEnsureLf();
  NC.nodes.forEach(n => {
    if (n._fillRef) n._fillRef();
    if (n._grow) n._grow();
  });
  ncDrawLinks();
  ncLoadDock();   // 预设/资产可能在别页变动过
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
  // 右侧抽屉：开关 / 标签页 / 搜索 / 资产类型筛选
  $("cvDrawerToggle").onclick = () => ncDrawerSetOpen($("cvDrawer").classList.contains("hidden"));
  $("cvDrTabPreset").onclick = () => ncDrawerSetTab("preset");
  $("cvDrTabAsset").onclick = () => ncDrawerSetTab("asset");
  $("cvDrSearch").addEventListener("input", ncRenderDrawer);
  $("cvDrKind").querySelectorAll(".cv-dr-kind").forEach(k => k.onclick = () => {
    ncDrKind = k.dataset.kind;
    $("cvDrKind").querySelectorAll(".cv-dr-kind").forEach(x => x.classList.toggle("on", x === k));
    ncRenderDrawer();
  });
  ncDrawerSetTab(ncDrTab);
  ncDrawerSetOpen(ncStore.getItem("cvDrOpen") !== "0");
  ncLoadDock();
  if (!$("cvPanel").classList.contains("hidden")) ncEnsureLf();

  const box = $("ncBox");
  // 节点库/停靠区拖入：落点即世界坐标；JSON 载荷区分 预设/资产，纯文本是节点类型
  box.addEventListener("dragover", e => e.preventDefault());
  box.addEventListener("drop", e => {
    e.preventDefault();
    const raw = e.dataTransfer.getData("text/plain");
    if (!raw) return;
    const p = ncToWorld(e.clientX, e.clientY);
    let payload = null;
    try { payload = JSON.parse(raw); } catch (err) {}
    if (payload && payload.nc === "preset") { ncSpawnPreset(payload, p); return; }
    if (payload && payload.nc === "asset") {
      const a = NC_ASSETS.find(x => x.id === payload.id);
      if (a) ncDropAsset(a, p);
      return;
    }
    if (!NC_TYPES[raw]) return;
    ncAddNode(raw, p.x - NC_NODE_W / 2, p.y - 20);
    ncRender();
    ncChanged();
  });
  // 拖空白平移；Shift+拖框选；点在连线上则选中/拖动连线
  box.addEventListener("pointerdown", e => {
    if (e.button !== 0 || e.target.closest(".nc-node")) return;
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
      if (!moved) {
        ncSel.clear();
        if (ncLinkSel) { ncLinkSel = null; ncDrawLinks(); }
        ncRefreshSel();
      }
      else ncChanged();
    };
    box.addEventListener("pointermove", move);
    box.addEventListener("pointerup", up);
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
    if (e.target.closest(".nc-node")) return;
    ncAddMenu(e.clientX, e.clientY);
  });
  box.addEventListener("contextmenu", ncCtxMenu);
  // Delete 删除框选节点或选中的连线（焦点在输入框时不触发）
  document.addEventListener("keydown", e => {
    if (e.key !== "Delete") return;
    if ($("cvPanel").classList.contains("hidden")) return;
    if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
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
});
