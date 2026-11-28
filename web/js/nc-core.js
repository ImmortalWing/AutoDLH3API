// 节点画布 · 基础设施层：所有节点共用的"舞台"，不含任何具体节点的业务逻辑。
// 画布状态（NC/NC_LIST）与节点增删、视口 pan/zoom、LeaferJS 连线绘制、节点渲染分发
// （ncNodeEl 按 NC_TYPES 分流到各 body 构建函数）、节点拖动、拖线交互与合法性（ncAccepts）、
// 框选、页内生命周期（Leafer 惰性初始化 / 切页刷新）。
// 文件划分与注入顺序见 web.go jsOrder；跨文件是全局函数直调（都发生在运行时，顺序宽松），
// 唯一硬约束：nc-nodes 的顶层常量（NC_TYPES/NC_LIB_GROUPS）被 nc-drawer 顶层求值引用，须先注入。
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
    ["param", "refimg", "refaud", "refvid"],
    ["output", "api"],
  ];
  cols.forEach((types, ci) => {
    let y = 40;
    types.forEach(t => NC.nodes.filter(n => n.type === t).forEach(n => { n.x = 40 + ci * 300; n.y = y; y += 210; }));
  });
  ncRender();
  ncChanged();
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
    if (fromNode) ncWireStart(e, fromNode, l);   // 复用原始 pointerdown 事件接着拖（携带着被断开的线）
  };
  const up = () => {
    box.removeEventListener("pointermove", move);
    box.removeEventListener("pointerup", up);
    box.removeEventListener("pointercancel", up);
    // 未拖动 = 单击选中，保持高亮
  };
  box.addEventListener("pointermove", move);
  box.addEventListener("pointerup", up);
  box.addEventListener("pointercancel", up);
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
  const d = el("div", "nc-node " + (NC_TYPE_GROUP[n.type] || "") + (t.merger ? " nc-merger" : "") + (t.output ? " nc-output" : "") + (t.api ? " nc-api" : ""));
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
  else if (t.outvid) ncBuildOutVidBody(d, n);
  else if (t.media) ncBuildMediaBody(d, n, t);
  else ncBuildSourceBody(d, n, t);

  // 输入端口：带 accept 的节点（人物/主体定义/输出视频）左侧输入点
  if (t.accept) {
    const p = el("span", "nc-port nc-in");
    p.dataset.port = "in";
    p.title = `输入：${t.accept.map(k => NC_PORT_NAMES[k]).join("、")}节点`;
    p.addEventListener("pointerdown", e => ncWireDetach(e, n, "in"));
    d.appendChild(p);
  }
  // 输出端口：源节点/合并器/API 节点在右侧；输出节点无
  if (!t.output) {
    const p = el("span", "nc-port nc-out");
    p.title = t.merger ? "输出：连到「输出」节点" : `输出 → ${NC_PORT_NAMES[t.port]}`;
    p.addEventListener("pointerdown", e => ncWireStart(e, n, null));
    d.appendChild(p);
  }
  return d;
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
      head.removeEventListener("pointercancel", up);
      ncChanged();
    };
    head.addEventListener("pointermove", move);
    head.addEventListener("pointerup", up);
    head.addEventListener("pointercancel", up);   // 系统级取消也要收尾，否则卡在 dragging 态
  });
}

// ---------- 连线交互 ----------
const ncKindOf = n => NC_TYPES[n.type].merger ? "out" : NC_TYPES[n.type].port;

// 目标节点的某输入端口是否接受该类型连线
function ncAccepts(node, portName, kind) {
  if (node.type === "output") return portName === "out" && kind === "out";
  if (node.type === "api") {
    if (portName === "out") return kind === "out";            // 提示词：只能来自合并器
    if (portName === "dur" || portName === "res" || portName === "seed") return kind === "param";   // 时长/分辨率/seed：来自参数节点
    return portName === kind && (kind === "img" || kind === "aud" || kind === "vid");   // 媒体口：来自对应媒体节点，可多条
  }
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

// 磁吸：光标 radiusPx（屏幕像素，按缩放换算成世界距离）内最近的兼容输入端口。
// 拖线不必精确压在端口圆点上，靠近即吸；隐藏行（如 tts 工作流的时长/分辨率）里的端口跳过。
function ncSnapPort(clientX, clientY, kind, excludeId, radiusPx) {
  const r = radiusPx / NC.zoom;
  const wp = ncToWorld(clientX, clientY);
  let best = null, bestD = r;
  NC.nodes.forEach(n => {
    if (n.id === excludeId || !n._el) return;
    n._el.querySelectorAll(".nc-port.nc-in").forEach(p => {
      if (!p.offsetParent || !ncAccepts(n, p.dataset.port, kind)) return;
      const pos = ncPortWorld(n, p);
      if (!pos) return;
      const d = Math.hypot(pos.x - wp.x, pos.y - wp.y);
      if (d < bestD) { bestD = d; best = { node: n, port: p.dataset.port }; }
    });
  });
  return best;
}

// 磁吸预览：给即将吸附的端口加高亮（一次只标一个；直接传端口元素，输入/输出口通用）
let ncMagnetEl = null;
function ncMarkMagnet(el) {
  if (el === ncMagnetEl) return;
  if (ncMagnetEl) ncMagnetEl.classList.remove("nc-magnet");
  ncMagnetEl = el;
  if (ncMagnetEl) ncMagnetEl.classList.add("nc-magnet");
}

// 单值输入口（提示词/时长/分辨率/seed）：同口只保留一条连线
const NC_SINGLE_PORTS = ["out", "dur", "res", "seed"];

// 从输出端口开始拖线（连线类型由来源节点决定）；carried 是重拖时已先从画布断开的原连线
//（拖到空白松开=删除它；pointercancel 系统级取消=把它接回去，避免误丢线）
function ncWireStart(e, fromNode, carried) {
  if (e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  const kind = ncKindOf(fromNode);
  ncMarkHot(kind, true);
  const a = ncOutPortPos(fromNode.id);
  const box = $("ncBox");
  box.setPointerCapture(e.pointerId);
  const cleanup = () => {
    box.removeEventListener("pointermove", move);
    box.removeEventListener("pointerup", up);
    box.removeEventListener("pointercancel", cancel);
    ncMarkHot(kind, false);
    ncMarkMagnet(null);
    if (ncWirePath) { ncWirePath.remove(); ncWirePath = null; }
  };
  const cancel = () => {
    cleanup();
    if (carried) { NC.links.push(carried); ncRender(); ncChanged(); }   // 恢复原连线
  };
  const move = ev => {
    if (!ncLinkGroup) return;
    if (ncWirePath) { ncWirePath.remove(); ncWirePath = null; }
    const b = ncToWorld(ev.clientX, ev.clientY);
    ncWirePath = new LeaferUI.Path({ path: ncBezier(a, b), stroke: ncAccent(), strokeWidth: 2, dashPattern: [6, 4] });
    ncLinkGroup.add(ncWirePath);
    const t = ncSnapPort(ev.clientX, ev.clientY, kind, fromNode.id, 32);
    ncMarkMagnet(t && t.node._el ? t.node._el.querySelector(`.nc-in[data-port="${t.port}"]`) : null);   // 磁吸预览
  };
  const up = ev => {
    cleanup();
    // 先试磁吸（半径内最近兼容端口）；没吸上再退回精确命中（光标正下方必须正好是端口）
    let target = ncSnapPort(ev.clientX, ev.clientY, kind, fromNode.id, 32);
    if (!target) {
      const t = document.elementFromPoint(ev.clientX, ev.clientY);
      const portEl = t && t.closest && t.closest(".nc-port.nc-in");
      const dropNodeEl = portEl && portEl.closest(".nc-node");
      const dropNode = dropNodeEl && NC.nodes.find(x => x._el === dropNodeEl);
      if (dropNode && portEl) target = { node: dropNode, port: portEl.dataset.port };
    }
    if (target && target.node.id !== fromNode.id && ncAccepts(target.node, target.port, kind)) {
      // 输出/API 节点的单值输入口只保留一条（提示词/时长/分辨率/seed 各一）；API 的媒体口与合并器、聚合节点的输入端口可多条（顺序=数组顺序）
      if (NC_SINGLE_PORTS.includes(target.port))
        NC.links = NC.links.filter(l => !(l.to === target.node.id && l.port === target.port));
      NC.links.push({ id: ncLinkId(), from: fromNode.id, to: target.node.id, port: target.port });
      ncRender();
      ncChanged();
    } else if (carried) {
      ncRender();   // 携带的线没落上合法端口 = 删除，重绘即可
      ncChanged();
    }
  };
  box.addEventListener("pointermove", move);
  box.addEventListener("pointerup", up);
  box.addEventListener("pointercancel", cancel);
}

// 从已占用的输入端口拖出：断开最近一条连线并携带着它的来源线重新落点（落空=删除，pointercancel=恢复）；
// 端口空着时 = 反向拖线：从输入口出发找来源输出端口
function ncWireDetach(e, toNode, port) {
  if (e.button !== 0) return;
  const l = [...NC.links].reverse().find(l => l.to === toNode.id && l.port === port);
  if (!l) { ncWireReverse(e, toNode, port); return; }
  e.preventDefault();
  e.stopPropagation();
  NC.links = NC.links.filter(x => x !== l);
  const fromNode = ncNode(l.from);
  if (fromNode) ncWireStart(e, fromNode, l);
}

// 反向拖线的目标端口高亮：能连到 (toNode, port) 的输出端口点亮，其余淡出
function ncMarkHotOut(toNode, port, on) {
  document.querySelectorAll(".nc-port.nc-out").forEach(p => {
    const nodeEl = p.closest(".nc-node");
    const node = nodeEl && NC.nodes.find(x => x._el === nodeEl);
    const match = node && node.id !== toNode.id && ncAccepts(toNode, port, ncKindOf(node));
    p.classList.toggle("nc-hot", on && !!match);
    p.classList.toggle("nc-cold", on && !match);
  });
}

// 反向拖线的磁吸：半径 radiusPx（屏幕像素）内最近、且能连到 (toNode, port) 的输出端口
function ncSnapOutPort(clientX, clientY, toNode, port, radiusPx) {
  const r = radiusPx / NC.zoom;
  const wp = ncToWorld(clientX, clientY);
  let best = null, bestD = r;
  NC.nodes.forEach(n => {
    if (n.id === toNode.id || !n._el) return;
    if (!ncAccepts(toNode, port, ncKindOf(n))) return;
    const p = n._el.querySelector(".nc-out");
    if (!p) return;
    const pos = ncPortWorld(n, p);
    if (!pos) return;
    const d = Math.hypot(pos.x - wp.x, pos.y - wp.y);
    if (d < bestD) { bestD = d; best = n; }
  });
  return best;
}

// 从空输入端口反向拖线：光标端到来源输出端口（落空=无事发生，不删任何线）
function ncWireReverse(e, toNode, port) {
  if (e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  ncMarkHotOut(toNode, port, true);
  const b = ncInPortPos(toNode.id, port);
  const box = $("ncBox");
  box.setPointerCapture(e.pointerId);
  const cleanup = () => {
    box.removeEventListener("pointermove", move);
    box.removeEventListener("pointerup", up);
    box.removeEventListener("pointercancel", cancel);
    ncMarkHotOut(toNode, port, false);
    ncMarkMagnet(null);
    if (ncWirePath) { ncWirePath.remove(); ncWirePath = null; }
  };
  const cancel = () => cleanup();
  const move = ev => {
    if (!ncLinkGroup || !b) return;
    if (ncWirePath) { ncWirePath.remove(); ncWirePath = null; }
    const a = ncToWorld(ev.clientX, ev.clientY);
    ncWirePath = new LeaferUI.Path({ path: ncBezier(a, b), stroke: ncAccent(), strokeWidth: 2, dashPattern: [6, 4] });
    ncLinkGroup.add(ncWirePath);
    const t = ncSnapOutPort(ev.clientX, ev.clientY, toNode, port, 32);
    ncMarkMagnet(t && t._el ? t._el.querySelector(".nc-out") : null);   // 磁吸预览
  };
  const up = ev => {
    cleanup();
    // 先试磁吸；没吸上再退回精确命中（光标正下方正好是输出口）
    let from = ncSnapOutPort(ev.clientX, ev.clientY, toNode, port, 32);
    if (!from) {
      const t = document.elementFromPoint(ev.clientX, ev.clientY);
      const portEl = t && t.closest && t.closest(".nc-port.nc-out");
      const nodeEl = portEl && portEl.closest(".nc-node");
      const n = nodeEl && NC.nodes.find(x => x._el === nodeEl);
      if (n && ncAccepts(toNode, port, ncKindOf(n))) from = n;
    }
    if (!from) return;
    if (NC_SINGLE_PORTS.includes(port))
      NC.links = NC.links.filter(l => !(l.to === toNode.id && l.port === port));
    NC.links.push({ id: ncLinkId(), from: from.id, to: toNode.id, port });
    ncRender();
    ncChanged();
  };
  box.addEventListener("pointermove", move);
  box.addEventListener("pointerup", up);
  box.addEventListener("pointercancel", cancel);
}

// 新节点落成后自动接线：半径 280（世界单位）内找最近的兼容空闲输入端口，把本节点的输出连过去；
// 没接上就当普通新节点，不打扰。返回是否接上了线
function ncAutoLink(n) {
  const t = NC_TYPES[n.type];
  if (!t || t.output) return false;   // 输出类节点没有输出口
  const kind = ncKindOf(n);
  const a = ncOutPortPos(n.id);
  if (!a) return false;
  let best = null, bestD = 280;
  NC.nodes.forEach(m => {
    if (m === n || !m._el) return;
    m._el.querySelectorAll(".nc-port.nc-in").forEach(p => {
      if (!p.offsetParent || !ncAccepts(m, p.dataset.port, kind)) return;
      const port = p.dataset.port;
      if (NC_SINGLE_PORTS.includes(port) && NC.links.some(l => l.to === m.id && l.port === port)) return;
      const pos = ncPortWorld(m, p);
      if (!pos) return;
      const d = Math.hypot(pos.x - a.x, pos.y - a.y);
      if (d < bestD) { bestD = d; best = { node: m, port }; }
    });
  });
  if (!best) return false;
  NC.links.push({ id: ncLinkId(), from: n.id, to: best.node.id, port: best.port });
  ncRender();
  ncChanged();
  setStatus(`已自动连线 →「${NC_TYPES[best.node.type].label}」`, "ok");
  return true;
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
    box.removeEventListener("pointercancel", cancel);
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
  // 系统级取消：只收尾（移除框选框与监听器），不做选择
  const cancel = () => {
    box.removeEventListener("pointermove", move);
    box.removeEventListener("pointerup", up);
    box.removeEventListener("pointercancel", cancel);
    rb.remove();
  };
  box.addEventListener("pointermove", move);
  box.addEventListener("pointerup", up);
  box.addEventListener("pointercancel", cancel);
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
