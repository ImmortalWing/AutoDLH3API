// 节点画布 · 节点定义层：类型注册表 + 提示词组装 + 各节点卡片 body 构建。
// NC_TYPES 是唯一的类型注册点（label/输出端口类型/accept/占位文本）：普通文本节点加一行即可，
// 素材/结构类共用 ncBuildSourceBody；带专属业务逻辑的 API 节点单独在 nc-node-api.js。
// ncUpdateOutputs 是输出刷新总入口：聚合节点整合预览、输出/API 节点提示词实时预览与参数连线覆盖。
// ---------- 节点类型 ----------
// port = 该节点输出连线的"类型"；accept = 该节点左侧输入端口接受的连线类型（链式聚合）。
// 层级：人物特征/服装/姿势 ─(charpart)→ 人物 ─(character)→ 主体定义 ─(subject)→ 合并器
const NC_PORTS = ["subject", "summary", "retention", "detail", "shots", "sound", "other"];
const NC_PORT_NAMES = { subject: "主体定义", summary: "创作目标", retention: "保留分析", detail: "细节描述", shots: "分镜", sound: "声音配乐", other: "附加内容",
  charpart: "人物", character: "主体定义", out: "输出", param: "参数值", img: "参考图", aud: "参考音频", vid: "参考视频", vidout: "生成视频" };
// 合并器各输入端口接受的连线类型（subject 口放宽：允许人物/部件节点跳过主体定义直连）
const NC_MERGER_ACCEPT = {
  subject: ["subject", "character", "charpart"], summary: ["summary"], retention: ["retention"],
  detail: ["detail"], shots: ["shots"], sound: ["sound"], other: ["other"],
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
  shots:     { label: "分镜", port: "shots", ph: "手写分镜：\n[Shot 1] {初始构图}. {主体动作}. Camera: tracking shot + medium amplitude + slow speed." },
  sound:     { label: "声音与配乐", port: "sound", ph: "overall_soundscape:\n…\nnon_diegetic_music:\n…" },
  other:     { label: "附加内容", port: "other", ph: "自由内容（画面文字、风格约束、编辑要求等）。" },
  merger:    { label: "H3提示词合并器", merger: true },
  output:    { label: "输出", output: true },
  outvid:    { label: "输出视频", outvid: true, accept: ["vidout"] },   // 显示连入的 API 节点最近一次生成的视频
  api:       { label: "AutoDL API", api: true, port: "vidout" },   // port=vidout：输出口连「输出视频」节点
  param:     { label: "参数", port: "param", ph: "参数值：时长填数字（秒）、分辨率如 1080p（连到 API 节点的时长/分辨率输入口，连线值覆盖节点本地控件）" },
  // 媒体输入节点：绑定生成页参考列表里的一项（media = 列表种类），连到 API 节点的 图/音/视 输入口；
  // API 节点某类口有连线时只提交连入的媒体（按连线顺序），没连则沿用生成页整份参考列表
  refimg:    { label: "参考图", port: "img", media: "img" },
  refaud:    { label: "参考音频", port: "aud", media: "aud" },
  refvid:    { label: "参考视频", port: "vid", media: "vid" },
};

// ---------- 节点库分组（渲染在主入口 ncRenderLib） ----------
const NC_LIB_GROUPS = [
  ["素材", ["traits", "outfit", "pose", "character", "scene"]],
  ["结构", ["subject", "retention", "summary", "shots", "sound", "other"]],
  ["参考", ["refimg", "refaud", "refvid"]],
  ["参数", ["param"]],
  ["枢纽", ["merger", "output", "outvid", "api"]],
];

// 节点类型 → 分组样式类（节点卡片左侧色条，与节点库分组一一对应）
const NC_GROUP_CLS = ["g-src", "g-struct", "g-ref", "g-param", "g-hub"];
const NC_TYPE_GROUP = {};
NC_LIB_GROUPS.forEach(([, types], gi) => types.forEach(t => NC_TYPE_GROUP[t] = NC_GROUP_CLS[gi]));

// ---------- 组装（供输出节点复用） ----------
// 节点文本：带输入端口的节点（人物/主体定义）沿输入链递归合成——自己的文本在前，输入节点的文本在后；
// 兼容旧版人物节点的 fields 结构化字段。
// seen 记录本次组装中已拼接过的节点：传入共享 Set 时（整份提示词组装），同一节点经多条路径
// 汇入合并器（如人物同时直连合并器、又经主体定义汇入）只拼一次；单节点独立调用不传 seen，行为不变
function ncNodeText(n, seen) {
  seen = seen || new Set();
  if (seen.has(n.id)) return "";   // 环/菱形/多路径重复访问：去重，不再重复拼接
  seen.add(n.id);
  const t = NC_TYPES[n.type];
  const own = [];
  if (t.fields && n.fields) {   // 旧版人物节点遗留的结构化字段
    t.fields.forEach(([k, label]) => {
      const v = (n.fields[k] || "").trim();
      if (v) own.push(`${label}：${v}`);
    });
  }
  if ((n.text || "").trim()) own.push(n.text.trim());
  if (!t.accept) return own.join("\n");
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

// 合并器某输入端口下、按连线顺序拼接的非空文本；seen 由调用方共享时跨连线去重
function ncPortText(port, m, seen) {
  m = m || ncMerger();
  if (!m) return "";
  return NC.links.filter(l => l.to === m.id && l.port === port)
    .map(l => ncNode(l.from))
    .filter(Boolean)
    .map(n => ncNodeText(n, seen))   // 不能直接 .map(ncNodeText)：map 会把下标当 seen 参数传入
    .map(t => t.trim()).filter(Boolean).join("\n");
}

function ncBuildPrompt(m) {
  const seen = new Set();   // 整份提示词共享：同一节点经多条路径汇入合并器时不重复拼接
  const pt = p => ncPortText(p, m, seen);
  const blocks = [];
  const subj = pt("subject");
  if (subj) blocks.push("subject_definitions:\n" + subj);
  const sm = pt("summary");
  if (sm) blocks.push("summary:\n" + sm);
  const rt = pt("retention");
  if (rt) blocks.push("retention_analysis:\n" + rt);
  // 细节描述与分镜合并进同一 detailed_description 块（H3 格式要求 [Shot N] 列表在该块内），细节在前、分镜在后
  const dt = [pt("detail"), pt("shots")].filter(Boolean).join("\n\n");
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
  // AutoDL API 节点：预览各自连入的合并器组装出的提示词；
  // 时长/分辨率若连了参数节点，则禁用本地控件并实时回显连线值（连线优先）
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
    const durLink = NC.links.find(l => l.to === n.id && l.port === "dur");
    const resLink = NC.links.find(l => l.to === n.id && l.port === "res");
    const seedLink = NC.links.find(l => l.to === n.id && l.port === "seed");
    if (durLink || resLink || seedLink) {
      if (durLink) {
        const raw = (ncNodeText(ncNode(durLink.from)) || "").trim();
        const num = parseFloat(raw);
        n._durInp.disabled = true;
        n._durInp.value = isFinite(num) ? String(num) : "";
        n._durInp.title = `时长由参数节点连线控制：${raw || "（空）"}`;
      } else if (n._durInp.disabled) {   // 只有部分口连线时，没连的口恢复本地编辑
        n._durInp.disabled = false; n._durInp.title = "";
      }
      if (resLink) {
        const raw = (ncNodeText(ncNode(resLink.from)) || "").trim();
        if (!n._resSel.disabled || n._resSel.value !== raw || n._resSel.options.length !== 1) {
          n._resSel.innerHTML = "";
          const o = document.createElement("option");
          o.value = o.textContent = raw;
          n._resSel.appendChild(o);
          n._resSel.value = raw;
        }
        n._resSel.disabled = true;
        n._resSel.title = `分辨率由参数节点连线控制：${raw || "（空）"}`;
      } else if (n._resSel.disabled) {
        n._resSel.disabled = false; n._resSel.title = "";
        if (n._applyWf) n._applyWf();   // 恢复分辨率选项列表
      }
      if (seedLink) {
        const raw = (ncNodeText(ncNode(seedLink.from)) || "").trim();
        n._seedInp.disabled = true;
        if (n._seedInp.value !== raw) n._seedInp.value = raw;
        n._seedInp.title = `Seed 由参数节点连线控制：${raw || "（空）"}`;
      } else if (n._seedInp.disabled) {
        n._seedInp.disabled = false; n._seedInp.title = "";
        n._seedInp.value = n.cfg.seed || "";   // 恢复本地值（连线期间被回显覆盖）
      }
    } else if (n._durInp.disabled || n._resSel.disabled || n._seedInp.disabled) {
      n._durInp.disabled = false; n._durInp.title = "";
      n._resSel.disabled = false; n._resSel.title = "";
      n._seedInp.disabled = false; n._seedInp.title = "";
      n._seedInp.value = n.cfg.seed || "";
      if (n._applyWf) n._applyWf();   // 从连线回到本地控件：按工作流恢复选项与数值
    }
    // 媒体输入口：回显各类已连入的参考文件名（未连的类沿用生成页参考列表）
    ["img", "aud", "vid"].forEach(k => {
      const info = n._mediaInfo && n._mediaInfo[k];
      if (!info) return;
      const names = NC.links.filter(l => l.to === n.id && l.port === k)
        .map(l => ncNode(l.from)).filter(Boolean)
        .map(x => { const f = ncMediaEntry(x); return f ? f.name : "（未绑定）"; });
      info.textContent = names.length ? names.join("、") : "（未连线 → 用生成页参考列表）";
      info.classList.toggle("empty", !names.length);
    });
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
        op.value = refHash(f);   // 选项值是内容哈希：重排/删图后绑定不漂移
        op.textContent = `图${no} · ${f.name}`;
        sel.appendChild(op);
      });
      const img = ncResolveRef(images, n, "img");
      sel.value = img ? refHash(img) : "";
      thumb.style.display = img ? "" : "none";
      if (img) thumb.src = img.dataUrl;
    };
    sel.addEventListener("change", () => {
      const f = images.find(x => refHash(x) === sel.value);
      const fix = $("fixPos") && $("fixPos").checked;
      n.refh = f ? sel.value : "";   // 显式选"不绑定"才清除哈希绑定
      n.ref = f ? (fix && f.slot ? f.slot : images.indexOf(f) + 1) : 0;
      fillSel(); ncChanged();
    });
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
      inp.addEventListener("input", () => { n.fields[k] = inp.value; ncTextChanged(); });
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
  ta.addEventListener("input", () => { n.text = ta.value; grow(); ncTextChanged(); });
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
function ncBuildOutputBody(d, n) {  const inP = el("span", "nc-port nc-in");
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

// ---------- 输出视频节点 ----------
// 显示连入的 API 节点最近一次生成的视频：任务完成后由 ncApiTaskDone 把文件名写进 n.cfg
// （file/wf/task，随画布持久化），这里按 FILE_BASE 还原成可播放的媒体元素
function ncBuildOutVidBody(d, n) {
  if (!n.cfg) n.cfg = {};
  const wrap = el("div", "nc-ov");
  d.appendChild(wrap);
  n._ovWrap = wrap;
  ncOutVidRender(n);
}

// 按 n.cfg 渲染媒体区；FILE_BASE 未就绪（平台目录异步加载）或暂无结果时显示占位
function ncOutVidRender(n) {
  const wrap = n._ovWrap;
  if (!wrap) return;
  stopMedia(wrap);   // 重建前先停掉正在播放的视频，避免移除后仍在后台解码发声
  wrap.innerHTML = "";
  if (n.cfg.error) {
    wrap.appendChild(el("div", "nc-ov-empty err", "生成失败：" + n.cfg.error));
    return;
  }
  if (n.cfg.file && FILE_BASE) {
    const media = el("div", "nc-ov-media");
    media.appendChild(makeMediaEl(FILE_BASE + encodeURIComponent(n.cfg.file)));
    wrap.appendChild(media);
    wrap.appendChild(el("div", "nc-ov-cap", `${n.cfg.wf ? n.cfg.wf + " · " : ""}${n.cfg.task || ""}`)).title = n.cfg.file;
    return;
  }
  wrap.appendChild(el("div", "nc-ov-empty", n._pending ? "已提交，等待生成结果…" : "（暂无视频——连入 API 节点，提交生成后自动显示在这里）"));
}

// FILE_BASE 就绪/变化后刷新全部输出视频节点（启动时平台目录是异步加载的，恢复画布可能更早）
function ncOutVidRefreshAll() {
  NC.nodes.forEach(n => { if (n.type === "outvid") ncOutVidRender(n); });
}

// ---------- 媒体输入节点（参考图/音频/视频） ----------
// 节点本身不产生提示词文本，只携带"生成页参考列表中的一项"（n.ref = 编号，0=未绑定）；
// 连到 API 节点的 图/音/视 输入口后，提交时该类媒体只发连入项（按连线顺序），没连的类沿用生成页整份列表。
const NC_MEDIA_LIST = { img: () => images, aud: () => audios, vid: () => videos };
const NC_MEDIA_ACCEPT = { img: "image/*", aud: "audio/*", vid: "video/mp4,video/webm" };

// 编号 → 列表项：按内容哈希（n.refh）找回绑定——删图/重排/重启后重新加载同一文件都能找回；
// 哈希未命中（旧画布只有 n.ref 序号）时按旧规则回落，命中后顺手升级为哈希绑定。
// 注意：暂时找不到文件时不清除 n.refh（参考列表可能还没加载），只有用户显式选"不绑定"才清
function ncResolveRef(list, n, kind) {
  if (n.refh) {
    const f = list.find(x => refHash(x) === n.refh);
    if (f) return f;
  }
  if (!n.ref) return null;
  const fix = kind === "img" && $("fixPos") && $("fixPos").checked;
  const f = list.find((x, i) => (fix && x.slot ? x.slot : i + 1) === n.ref) || null;
  if (f) n.refh = refHash(f);
  return f;
}

function ncMediaEntry(n) {
  const kind = NC_TYPES[n.type].media;
  return ncResolveRef(NC_MEDIA_LIST[kind](), n, kind);
}

// 刷新所有媒体/人物节点的绑定下拉（参考列表在生成页变动、资产弹层插入后调用）
function ncRefreshRefBindings() {
  NC.nodes.forEach(n => { if (n._fillRef) n._fillRef(); });
}

function ncBuildMediaBody(d, n, t) {
  const kind = t.media;
  const kindName = NC_PORT_NAMES[kind];
  // 绑定行：下拉选择生成页参考列表中的一项 + 缩略预览
  const row = el("div", "nc-ref");
  const sel = document.createElement("select");
  row.appendChild(sel);
  d.appendChild(row);
  const prevRow = el("div", "nc-media-prev");
  d.appendChild(prevRow);
  const fillSel = () => {
    const list = NC_MEDIA_LIST[kind]();
    const fix = kind === "img" && $("fixPos") && $("fixPos").checked;
    sel.innerHTML = `<option value="">不绑定（共 ${list.length} 项可选）</option>`;
    list.forEach((f, i) => {
      const no = kind === "img" ? (fix && f.slot ? f.slot : i + 1) : i + 1;
      const op = document.createElement("option");
      op.value = refHash(f);   // 选项值是内容哈希：重排/删除后绑定不漂移
      op.textContent = `${kindName}${no} · ${f.name}`;
      sel.appendChild(op);
    });
    const f = ncResolveRef(list, n, kind);
    sel.value = f ? refHash(f) : "";
    prevRow.innerHTML = "";
    if (!f) { prevRow.appendChild(el("span", "nc-media-empty", (n.refh ? "绑定文件尚未加载——到生成页加载对应预设/参考后自动恢复" : "未绑定——从下方添加或选择参考" + kindName))); return; }
    if (kind === "img") {
      const img = document.createElement("img");
      img.src = f.dataUrl;
      prevRow.appendChild(img);
    } else if (kind === "vid") {
      const v = document.createElement("video");
      v.src = f.dataUrl;
      v.muted = true;
      v.preload = "metadata";
      v.title = f.name;
      prevRow.appendChild(v);
    } else {
      prevRow.appendChild(el("span", "nc-media-ico", "🎵"));
    }
    prevRow.appendChild(el("span", "nc-media-name", f.name + (f.dur ? `（${f.dur}秒）` : "")));
  };
  sel.addEventListener("change", () => {
    const list = NC_MEDIA_LIST[kind]();
    const f = list.find(x => refHash(x) === sel.value);
    const fix = kind === "img" && $("fixPos") && $("fixPos").checked;
    n.refh = f ? sel.value : "";   // 显式选"不绑定"才清除哈希绑定
    n.ref = f ? (fix && f.slot ? f.slot : list.indexOf(f) + 1) : 0;
    fillSel(); ncChanged();
  });
  sel.addEventListener("pointerdown", e => e.stopPropagation());
  n._fillRef = fillSel;
  fillSel();

  // 添加行：本地文件 / 资产库，新参考插入生成页列表后自动绑定到本节点
  const addRow = el("div", "nc-media-add");
  const fileInp = document.createElement("input");
  fileInp.type = "file";
  fileInp.accept = NC_MEDIA_ACCEPT[kind];
  fileInp.style.display = "none";
  fileInp.addEventListener("change", () => {
    const f = fileInp.files[0];
    fileInp.value = "";
    if (!f) return;
    const rd = new FileReader();
    rd.onload = () => {
      const err = addRef(kind, { name: f.name, dataUrl: rd.result });
      if (err) { setStatus(err, "error"); return; }
      const list = NC_MEDIA_LIST[kind]();
      const last = list[list.length - 1];
      const fix = kind === "img" && $("fixPos") && $("fixPos").checked;
      n.ref = fix && last.slot ? last.slot : list.length;
      n.refh = refHash(last);   // 哈希绑定：后续增删重排参考列表不影响本节点
      fillSel();
      ncChanged();
      setStatus(`已添加并绑定参考${kindName}：${f.name}`, "ok");
    };
    rd.onerror = () => setStatus("文件读取失败: " + f.name, "error");
    rd.readAsDataURL(f);
  });
  d.appendChild(fileInp);
  addRow.appendChild(mkBtn("＋ 本地文件", () => fileInp.click(), "hist-del"));
  // 资产库弹层插入是批量的：绑定最后一项由用户在下拉里确认，这里只负责打开并约好关闭后刷新
  addRow.appendChild(mkBtn("＋ 资产库", () => openAssetPicker(kind), "hist-del"));
  d.appendChild(addRow);
}
