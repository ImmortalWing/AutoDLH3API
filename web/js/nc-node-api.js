// 节点画布 · AutoDL API 节点：画布中唯一有专属业务逻辑的"厚节点"，单独成文件。
// 合并器 → API 节点：节点自带工作流/时长/分辨率/Seed 参数，生成按钮直接提交到 AutoDL，
// 不依赖生成页表单；参考图/音频/视频默认沿用生成页的参考列表，连入媒体节点时只提交连入项。
// 节点参数持久化在 n.cfg = {wf, dur, res, seed}；时长/分辨率口可连「参数」节点，连线值覆盖本地控件。
// AutoDL API 节点各自连入的合并器（与输出节点互不影响）
function ncApiMerger(n) {
  const l = NC.links.find(l => l.to === n.id && l.port === "out");
  const src = l && ncNode(l.from);
  return src && NC_TYPES[src.type].merger ? src : null;
}

// ---------- AutoDL API 节点 ----------
// 合并器 → API 节点：节点自带工作流/时长/分辨率/Seed 参数，生成按钮直接提交到 AutoDL，
// 不依赖生成页表单；参考图/音频/视频默认沿用生成页的参考列表，连入媒体节点时只提交连入项。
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

  // 工作流 / 时长 / 分辨率 / Seed（按工作流 kind 显隐，与生成页表单同一套规则）；
  // 时长/分辨率行带参数输入口：连入参数节点后连线值覆盖本地控件（控件禁用并实时回显连线值）
  const wfRow = el("div", "nc-field");
  wfRow.appendChild(el("span", "nc-flabel", "工作流"));
  const wfSel = document.createElement("select");
  wfRow.appendChild(wfSel);
  d.appendChild(wfRow);

  const durRow = el("div", "nc-field");
  const durPort = el("span", "nc-port nc-in");
  durPort.dataset.port = "dur";
  durPort.title = "输入：参数节点（时长，秒；连线后覆盖下方数值）";
  durPort.addEventListener("pointerdown", e => ncWireDetach(e, n, "dur"));
  durRow.appendChild(durPort);
  const durLabel = el("span", "nc-flabel", "时长（秒）");
  durRow.appendChild(durLabel);
  const durInp = document.createElement("input");
  durInp.type = "number";
  durRow.appendChild(durInp);
  d.appendChild(durRow);

  const resRow = el("div", "nc-field");
  const resPort = el("span", "nc-port nc-in");
  resPort.dataset.port = "res";
  resPort.title = "输入：参数节点（分辨率，如 1080p；连线后覆盖下方下拉框）";
  resPort.addEventListener("pointerdown", e => ncWireDetach(e, n, "res"));
  resRow.appendChild(resPort);
  resRow.appendChild(el("span", "nc-flabel", "分辨率"));
  const resSel = document.createElement("select");
  resRow.appendChild(resSel);
  d.appendChild(resRow);

  const seedRow = el("div", "nc-field");
  const seedPort = el("span", "nc-port nc-in");
  seedPort.dataset.port = "seed";
  seedPort.title = "输入：参数节点（整数；连线后覆盖下方输入框）";
  seedPort.addEventListener("pointerdown", e => ncWireDetach(e, n, "seed"));
  seedRow.appendChild(seedPort);
  seedRow.appendChild(el("span", "nc-flabel", "Seed"));
  const seedInp = document.createElement("input");
  seedInp.type = "text";
  seedInp.placeholder = "留空 = 随机";
  seedInp.value = n.cfg.seed || "";
  seedRow.appendChild(seedInp);
  d.appendChild(seedRow);
  [wfSel, durInp, resSel, seedInp].forEach(x => x.addEventListener("pointerdown", e => e.stopPropagation()));

  // 参考媒体输入口：图/音/视各一行，每口可连多个媒体节点（顺序=连线顺序）；
  // 某类连了线就只提交连入项，没连的类沿用生成页参考列表
  n._mediaInfo = {};
  ["img", "aud", "vid"].forEach(k => {
    const row = el("div", "nc-field");
    const p = el("span", "nc-port nc-in");
    p.dataset.port = k;
    p.title = `输入：${NC_PORT_NAMES[k]}节点（可连多个；连线后本类只提交连入项）`;
    p.addEventListener("pointerdown", e => ncWireDetach(e, n, k));
    row.appendChild(p);
    row.appendChild(el("span", "nc-flabel", NC_PORT_NAMES[k]));
    const info = el("span", "nc-media-info empty", "（未连线 → 用生成页参考列表）");
    row.appendChild(info);
    n._mediaInfo[k] = info;
    d.appendChild(row);
  });

  const applyWf = () => {
    const w = (NC_API_CAT || []).find(x => x.id === wfSel.value);
    if (!w) return;
    const noDurRes = w.kind === "tts" || w.kind === "vidref";
    durRow.style.display = noDurRes ? "none" : "";
    resRow.style.display = noDurRes ? "none" : "";
    seedRow.style.display = (w.kind === "vidref" || w.kind === "multi" || w.kind === "multiaudio") ? "" : "none";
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
  seedInp.addEventListener("input", () => { n.cfg.seed = seedInp.value.trim(); ncTextChanged(); });

  // 提示词预览（合并器 → 本节点的 out 口，端口对齐预览区）
  const prevWrap = el("div", "nc-prevwrap");
  const inP = el("span", "nc-port nc-in");
  inP.dataset.port = "out";
  inP.title = "输入：来自合并器";
  inP.addEventListener("pointerdown", e => ncWireDetach(e, n, "out"));
  prevWrap.appendChild(inP);
  prevWrap.appendChild(el("div", "nc-prev empty", "（从合并器右侧输出连入）"));
  d.appendChild(prevWrap);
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
  n._applyWf = applyWf;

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
    ncUpdateOutputs();   // 目录填充会重置时长/分辨率控件，连线状态需重新覆盖
    if (!NC_API_TOKEN) {
      warn.textContent = "未配置 AutoDL Token（config.json → platforms.autodl.token）";
      warn.style.display = "";
    }
  });
}

// 本 API 节点某类媒体口连入的参考列表项（按连线顺序）；没连线返回 null（= 沿用生成页整份列表）
function ncApiLinkedMedia(n, kind) {
  const entries = NC.links.filter(l => l.to === n.id && l.port === kind)
    .map(l => ncNode(l.from))
    .filter(x => x && NC_TYPES[x.type].media === kind)
    .map(ncMediaEntry).filter(Boolean);
  return entries.length ? entries : null;
}

async function ncApiSubmit(n) {
  const w = (NC_API_CAT || []).find(x => x.id === n.cfg.wf);
  if (!w) { setStatus("AutoDL 工作流目录未加载，请稍候再试", "error"); return; }
  const text = (n._text || "").trim();
  if (!text && w.kind !== "lipsync" && w.kind !== "vidref" && !(await dlgConfirm("提示词为空，仍要提交吗？"))) return;
  let seed = null;
  if (w.kind === "vidref" || w.kind === "multi" || w.kind === "multiaudio") {
    // 连线值优先于本地输入框（ncUpdateOutputs 里连线时已禁用本地框并回显连线值）
    const seedLink = NC.links.find(l => l.to === n.id && l.port === "seed");
    const s = (seedLink ? (ncNodeText(ncNode(seedLink.from)) || "") : (n._seedInp.value || "")).trim();
    if (s !== "") {
      seed = Number(s);
      if (!Number.isInteger(seed)) { setStatus("Seed 必须是整数", "error"); return; }
    }
  }
  const duration = ncApiDuration(n, w);
  if (duration === null) return;   // 连线时长非法（已在 ncApiDuration 里提示）
  // 参考图：有连线时按连线项提交；"固定位置"开启时仍按槽位号占位（空位补空串），与生成页 refImageUrls 同一语义
  const imgEntries = ncApiLinkedMedia(n, "img");
  let imgUrls;
  if (!imgEntries) imgUrls = refImageUrls();
  else if ($("fixPos") && $("fixPos").checked) {
    const bySlot = new Map(imgEntries.map(f => [f.slot || 0, f.dataUrl]));
    const maxSlot = Math.max(0, ...imgEntries.map(f => f.slot || 0));
    imgUrls = [];
    for (let s = 1; s <= maxSlot; s++) imgUrls.push(bySlot.get(s) || "");
  } else imgUrls = imgEntries.map(f => f.dataUrl);
  const audEntries = ncApiLinkedMedia(n, "aud");
  const vidEntries = ncApiLinkedMedia(n, "vid");
  const payload = {
    platform: "autodl",
    workflow_id: w.id,
    prompt: text,
    duration,
    resolution: n._resSel.value || w.def_res || "",
    images: imgUrls,
    audios: (audEntries || audios).map(f => f.dataUrl),
    videos: (vidEntries || videos).map(f => f.dataUrl),
    seed,
    src: n.id   // 来源标记：任务快照原样回传，完成后据此找到本节点并更新输出视频节点
  };
  const ok = await submitPayload(payload, n._go);
  if (ok) {
    // 连入的输出视频节点进入等待态（运行时标记，不持久化）
    ncApiOutVids(n).forEach(o => { o._pending = true; o.cfg && (o.cfg.error = ""); ncOutVidRender(o); });
  }
}

// 本 API 节点输出口连着的「输出视频」节点
function ncApiOutVids(n) {
  return NC.links.filter(l => l.from === n.id)
    .map(l => ncNode(l.to))
    .filter(x => x && x.type === "outvid");
}

// 任务结束推送（gen.js onTasks 转发）：按 src 找到提交来源的 API 节点，
// 把结果视频文件名写进其所连输出视频节点的 cfg（随画布持久化，重启后按 FILE_BASE 重新加载）。
// 生成页提交的任务没有 src，不经过这里
function ncApiTaskDone(t) {
  const api = t.src && NC.nodes.find(x => x.type === "api" && x.id === t.src);
  if (!api) return;
  const outs = ncApiOutVids(api);
  if (!outs.length) return;
  const vid = (t.files || []).find(f => /\.(mp4|webm|mov)$/i.test(f)) || (t.files || [])[0] || "";
  outs.forEach(o => {
    if (!o.cfg) o.cfg = {};
    o._pending = false;
    if (t.status === "SUCCESS" && vid) {
      o.cfg.file = fileName(vid);
      o.cfg.wf = t.wf_name || "";
      o.cfg.task = t.id;
      o.cfg.error = "";
    } else if (t.status === "FAILED") {
      o.cfg.error = t.error || "未知错误";
    }
    ncOutVidRender(o);
  });
  ncChanged();
  if (t.status === "SUCCESS" && vid) setStatus(`已更新输出视频节点：${fileName(vid)}`, "ok");
}

// 提交时长：vidref 取参考视频时长（优先本节点连入的参考视频节点）；连了参数节点用连线值（非正数报错）；否则用本地输入
function ncApiDuration(n, w) {
  if (w.kind === "vidref") {
    const linked = ncApiLinkedMedia(n, "vid");
    const v = (linked && linked[0]) || videos[0];
    const dur = Math.round((v && v.dur) || 0);
    // 动作迁移按参考视频时长计费：元数据未读出时按 0 秒提交是错误的，拦下提示
    if (dur <= 0) {
      setStatus(v ? "参考视频时长读取中或读取失败，请稍候重试" : "请先添加参考视频", "error");
      return null;
    }
    return dur;
  }
  const durLink = NC.links.find(l => l.to === n.id && l.port === "dur");
  if (durLink) {
    const num = parseFloat((ncNodeText(ncNode(durLink.from)) || "").trim());
    if (!isFinite(num) || num <= 0) { setStatus("时长参数节点内容不是有效数字（秒）", "error"); return null; }
    return Math.round(num);
  }
  return +n._durInp.value || w.dur_def;
}
