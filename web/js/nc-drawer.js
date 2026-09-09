// 节点画布 · 右侧抽屉：提示词预设 + 资产库（标签页 + 搜索 + 类型筛选，可折叠，状态跨启动记忆）。
// 顶层 NC_PRESET_GROUP_ORDER 依赖 nc-nodes.js 的 NC_LIB_GROUPS，注入顺序必须在其后。
// ---------- 右侧抽屉：提示词预设 + 资产库（标签页 + 搜索 + 类型筛选，可折叠，状态跨启动记忆） ----------
// UI 状态持久化到 settings.json 的 cv 键值袋（CV_STATE，util.js；由 loadPlatform 载入、
// main.js 初始化末段经 ncApplyUiState 应用）。不用 localStorage：http 源端口随机不跨启动持久，
// SetHtml 回退路径访问即抛 SecurityError
const ncStore = {
  getItem: k => (k in CV_STATE ? CV_STATE[k] : null),
  setItem: (k, v) => cvStateSet(k, v),
};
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
  t.textContent = open ? "▶" : "◀ 队列·预设·资产";
  t.title = open ? "收起面板" : "展开队列 / 预设 / 资产库";
  ncStore.setItem("cvDrOpen", open ? "1" : "0");
}

function ncDrawerSetTab(tab) {
  ncDrTab = tab;
  ncStore.setItem("cvDrTab", tab);
  $("cvDrTabQueue").classList.toggle("on", tab === "queue");
  $("cvDrTabPreset").classList.toggle("on", tab === "preset");
  $("cvDrTabAsset").classList.toggle("on", tab === "asset");
  $("cvDrKind").style.display = tab === "asset" ? "" : "none";
  $("cvDrSearch").style.display = tab === "queue" ? "none" : "";   // 队列页不用搜索框
  $("cvDrAdd").style.display = tab === "preset" ? "" : "none";     // 新建预设按钮只在预设标签页出现
  ncRenderDrawer();
}

// 抽屉底部提示按标签页切换
const NC_DR_HINTS = {
  queue: "任务完成自动写入历史记录；API 节点连了「输出视频」节点时结果会直接显示在节点上",
  preset: "点击加到视口中心 · 拖上画布定点放置；节点右键可「存为预设」",
  asset: "点击插入参考并生成节点 · 拖上画布定点放置；资产在「资产库」标签页管理",
};

function ncRenderDrawer() {
  const list = $("cvDrList");
  if (!list) return;
  const hint = document.querySelector(".cv-dr-hint");
  if (hint) hint.textContent = NC_DR_HINTS[ncDrTab] || "";
  list.innerHTML = "";
  if (ncDrTab === "queue") { ncRenderDrawerQueue(list); return; }
  const q = ($("cvDrSearch").value || "").trim().toLowerCase();
  if (ncDrTab === "preset") ncRenderDrawerPresets(list, q);
  else ncRenderDrawerAssets(list, q);
}

// ---------- 队列标签页：任务快照的紧凑列表（数据源是 gen.js 的 TASKS，onTasks 推送时经 ncQueueTick 刷新） ----------
// 角标：有排队/运行中的任务时在标签上显示数量
function ncQueueTick(tasks) {
  const active = tasks.filter(t => t.status === "QUEUED" || t.status === "RUNNING").length;
  $("cvDrTabQueue").textContent = active ? `队列(${active})` : "队列";
  if (ncDrTab === "queue" && !$("cvDrawer").classList.contains("hidden")) ncRenderDrawer();
}

function ncRenderDrawerQueue(list) {
  const tasks = TASKS || [];
  if (!tasks.length) {
    list.appendChild(el("div", "cv-dr-empty", "队列为空——点画布右下角「▶ 生成」或节点上的「生成」提交任务"));
    return;
  }
  [...tasks].reverse().forEach(t => {   // 最新在上
    const [label, color] = TASK_STATUS[t.status] || [esc(t.status), "var(--text-dim)"];
    const d = el("div", "cv-dr-item cv-q-item");
    const sub = [t.elapsed ? t.elapsed + "s" : "", t.cost > 0 ? `预估 ¥${t.cost.toFixed(2)}` : "",
      t.status === "RUNNING" && t.remote_status ? t.remote_status : "",
      t.status === "SUCCESS" && (t.files || []).length ? `${t.files.length} 个文件` : ""].filter(Boolean).join(" · ");
    d.innerHTML =
      `<div class="cv-q-top"><span class="cv-q-id">#${esc(t.id.replace(/^q/, ""))}</span>` +
      `<span class="cv-q-wf" title="${esc(t.wf_name)}">${esc(t.wf_name)}</span>` +
      `<span class="cv-q-badge" style="color:${color};border-color:${color}">${label}</span></div>` +
      (sub ? `<div class="cv-q-sub">${esc(sub)}</div>` : "") +
      (t.error ? `<div class="cv-q-err">${esc(t.error)}</div>` : "");
    // 成功且有图片结果：点击放大浏览
    if (t.status === "SUCCESS" && FILE_BASE) {
      const imgs = (t.files || []).filter(Boolean).map(f => fileName(f))
        .filter(nm => /\.(png|jpg|jpeg|webp)$/i.test(nm))
        .map(nm => ({ name: nm, dataUrl: FILE_BASE + encodeURIComponent(nm) }));
      if (imgs.length) {
        d.style.cursor = "zoom-in";
        d.title = "点击查看图片结果";
        d.onclick = () => pvOpenList(imgs, 0);
      }
    }
    const ops = el("div", "cv-q-ops");
    if (t.status === "FAILED" || t.status === "CANCELED") {
      ops.appendChild(mkBtn("重试", async ev => {
        ev.stopPropagation();
        const err = await window.goRetryTask(t.id);
        if (err) setStatus(goErr(err), "error");
      }, "hist-del"));
    }
    ops.appendChild(mkBtn("删除", async ev => {
      ev.stopPropagation();
      if (t.status === "QUEUED" || t.status === "RUNNING") {
        let msg = `任务 #${t.id.replace(/^q/, "")} 未完成，确定要删除吗？`;
        if (t.status === "RUNNING") msg += "\n（已提交到服务端的任务无法中断，删除后仍会在后台完成并写入历史）";
        if (!(await dlgConfirm(msg, { title: "删除任务", danger: true }))) return;
      }
      const err = await window.goDeleteTask(t.id);
      if (err) setStatus(goErr(err), "error");
    }, "hist-del"));
    d.appendChild(ops);
    list.appendChild(d);
  });
}

// 预设列表：按节点类型分组存放（组顺序同左侧节点库；组头点击折叠/展开并记忆，搜索时强制全部展开）；
// 预设项点击加到视口中心，拖上画布定点，右键编辑/删除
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
      { label: "编辑预设…", fn: () => ncOpenPresetEditor(p) },
      "-",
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

// ---------- 预设编辑弹层：改名称/内容；改名时保存新条目后删除旧条目（Save 按 模块+名称 覆盖） ----------
// 可承载文本预设的节点类型：枢纽（合并器/输出/输出视频）、API、参数与媒体节点不收文本预设
const NC_PRESET_TYPES = Object.keys(NC_TYPES).filter(t => {
  const c = NC_TYPES[t];
  return !c.merger && !c.output && !c.api && !c.outvid && !c.media && t !== "param";
});

let ncPresetEditOld = null;   // null = 新建模式
// p 为 null 时打开新建模式：多一个"分组（节点类型）"下拉，保存时按所选分组新建条目
function ncOpenPresetEditor(p) {
  ncPresetEditOld = p;
  const isNew = !p;
  $("ncPresetEditTitle").textContent = isNew ? "新建预设" : "编辑预设";
  const typeSel = $("ncPresetEditType");
  $("ncPresetEditTypeLabel").style.display = isNew ? "" : "none";
  typeSel.style.display = isNew ? "" : "none";
  if (isNew && !typeSel.options.length) {
    NC_PRESET_TYPES.forEach(t => {
      const o = document.createElement("option");
      o.value = t; o.textContent = NC_TYPES[t].label;
      typeSel.appendChild(o);
    });
  }
  $("ncPresetEditName").value = p ? p.name : "";
  $("ncPresetEditContent").value = p ? p.content : "";
  $("ncPresetEditMask").classList.remove("hidden");
  $("ncPresetEditName").focus();
}
function ncClosePresetEditor() { $("ncPresetEditMask").classList.add("hidden"); }
async function ncSavePresetEdit() {
  const old = ncPresetEditOld;
  const isNew = !old;
  const module = isNew ? $("ncPresetEditType").value : old.module;
  const name = ($("ncPresetEditName").value || "").trim();
  const content = $("ncPresetEditContent").value;
  if (!name) { setStatus("预设名称不能为空", "error"); return; }
  if (!content.trim()) { setStatus("预设内容不能为空", "error"); return; }
  if (isNew || name !== old.name) {
    const dup = NC_PRESETS.some(x => x.module === module && x.name === name);
    if (dup && !(await dlgConfirm(`「${NC_MOD_LABEL(module)}」分组下已有预设「${name}」，保存将覆盖它，继续吗？`, { title: "覆盖确认", danger: true }))) return;
  }
  const err = await window.goSaveModPreset(JSON.stringify({ module, name, content }));
  if (err) { setStatus("保存失败: " + err, "error"); return; }
  if (!isNew && name !== old.name) await window.goDeleteModPreset(old.module, old.name);
  ncClosePresetEditor();
  ncLoadDock();
  setStatus(isNew ? `已新建预设：${name}` : name !== old.name ? `已重命名预设：${old.name} → ${name}` : `已更新预设：${name}`, "ok");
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
    meta.appendChild(el("div", "cv-pmod", ASSET_KIND_NAMES[a.kind] || a.kind || ""));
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
  const n = ncAddNode(type, pos.x, pos.y, p.content);
  ncRender();
  ncChanged();
  ncAutoLink(n);   // 附近有兼容输入口（如合并器对应分组端口）时自动接线
  setStatus(`已生成「${NC_TYPES[type].label}」节点：${p.name}`, "ok");
}

// 资产拖入画布：取回 data_url 后走统一的"参考文件 → 节点"生成（pos 为空 = 视口中心）
async function ncDropAsset(a, pos) {
  let dataUrl;
  try { dataUrl = await urlToDataURL(assetUrl(a)); } catch (e) {
    setStatus(`资产读取失败: ${a.name}`, "error");
    return;
  }
  if (a.mime && dataUrl.startsWith("data:")) dataUrl = dataUrl.replace(/^data:[^;]+/, "data:" + a.mime);
  ncAddRefNode(a.kind, a.name, dataUrl, pos);
}

// 本地文件直接拖入画布：读成 data_url 后按类型生成绑定好的节点（多文件落点逐次错开）
function ncDropFiles(files, pos) {
  [...files].forEach((f, i) => {
    const mime = sniffMime(f);
    const kind = mime.startsWith("image/") ? "img" : mime.startsWith("audio/") ? "aud" : mime.startsWith("video/") ? "vid" : "";
    if (!kind) { setStatus(`无法识别: ${f.name}（${mime || "未知类型"}）`, "error"); return; }
    const rd = new FileReader();
    rd.onload = () => ncAddRefNode(kind, f.name, rd.result, pos && { x: pos.x + i * 28, y: pos.y + i * 28 });
    rd.onerror = () => setStatus("文件读取失败: " + f.name, "error");
    rd.readAsDataURL(f);
  });
}

// 参考文件 → 画布节点（资产拖入与本地文件拖入共用）：插入生成页参考列表 + 生成绑定好的节点
//——图片→人物节点并绑定该图，音频/视频→对应参考媒体节点（pos 为空 = 视口中心）
function ncAddRefNode(kind, name, dataUrl, pos) {
  const err = addRef(kind, { name, dataUrl });
  if (err) { setStatus(err, "error"); return; }
  if (!pos) {
    const r = $("ncBox").getBoundingClientRect();
    pos = ncToWorld(r.left + r.width / 2, r.top + r.height / 2);
  }
  if (kind === "img") {
    const fix = $("fixPos") && $("fixPos").checked;
    const last = images[images.length - 1];
    const n = ncAddNode("character", pos.x - NC_NODE_W / 2, pos.y - 20, "");
    n.ref = fix && last.slot ? last.slot : images.length;
    n.refh = refHash(last);
    ncRender();
    ncChanged();
    ncAutoLink(n);   // 附近有兼容输入口（如主体定义）时自动接线
    setStatus(`已插入参考图并生成「人物」节点：${name}`, "ok");
    return;
  }
  const list = kind === "aud" ? audios : videos;
  const n = ncAddNode(kind === "aud" ? "refaud" : "refvid", pos.x - NC_NODE_W / 2, pos.y - 20, "");
  n.ref = list.length;
  n.refh = refHash(list[list.length - 1]);
  ncRender();
  ncChanged();
  ncAutoLink(n);
  setStatus(`已插入参考${ASSET_KIND_NAMES[kind]}并生成节点：${name}`, "ok");
}
