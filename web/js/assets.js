// 资产库模块：可复用参考文件（图片/音频/视频）的集中管理 + 生成页/模块页"从资产库导入"选择弹层
// 文件本体由 Go 侧存到 assets/ 目录（内容哈希命名去重），前端经本地静态服务 ASSETS_BASE 取回

let ASSETS = [];
let ASSETS_BASE = "";   // 由 gen.js loadPlatform 从 goGetCatalog 的 assets_base 写入

const ASSET_KIND_NAMES = { img: "图片", aud: "音频", vid: "视频" };
const assetUrl = a => ASSETS_BASE + encodeURIComponent(a.file);
// 缩略图（Go 侧按需生成并缓存）：网格/弹层列表用它，点开放大仍走原图
const assetThumbUrl = a => ASSETS_BASE + "thumb/" + encodeURIComponent(a.file);

// 列表缩略图统一懒加载 + 异步解码，避免几十张原图同时解码卡住滚动
function assetThumbImg(a) {
  const img = document.createElement("img");
  img.src = assetThumbUrl(a);
  img.loading = "lazy";
  img.decoding = "async";
  img.alt = "";
  return img;
}

function assetStatus(text, cls) { const el = $("assetStatus"); el.textContent = text; el.className = cls || ""; }

async function loadAssets() {
  try { ASSETS = JSON.parse(await window.goGetAssets()) || []; } catch (e) { ASSETS = []; }
  renderAssets();
}

// ---------- 资产库标签页 ----------
const ASSET_PAGE = 12;  // 每批渲染的卡片数（与历史记录一致的流式加载：滚近底部再渲染下一批）
let assetList = [];     // 当前过滤结果
let assetShown = 0;     // 已渲染条数
const assetSel = new Set();   // 已勾选资产 id（跨过滤/重渲染保留）

function renderAssets() {
  const grid = $("assetsGrid");
  grid.innerHTML = "";
  grid._cards = [];
  // 清掉已删除资产的残留勾选
  for (const id of [...assetSel]) if (!ASSETS.some(a => a.id === id)) assetSel.delete(id);
  const kw = ($("assetFilter").value || "").trim().toLowerCase();
  const kind = $("assetKindFilter").value;
  assetList = ASSETS.filter(a =>
    (!kind || a.kind === kind) &&
    (!kw || a.name.toLowerCase().includes(kw)));
  assetShown = 0;
  if (!assetList.length) {
    grid.innerHTML = '<div class="hist-empty">暂无资产，点击"添加文件"或直接拖文件到上方区域</div>';
    updateAssetSelUI();
    return;
  }
  loadMoreAssets();
  updateAssetSelUI();
}

// 全选/取消全选：作用于当前过滤结果的全部资产（含尚未流式渲染出来的）
function assetToggleSelectAll(on) {
  assetList.forEach(a => on ? assetSel.add(a.id) : assetSel.delete(a.id));
  ($("assetsGrid")._cards || []).forEach(c => {
    const cb = c.querySelector(".card-sel");
    if (cb) cb.checked = on;
    c.classList.toggle("sel", on);
  });
  updateAssetSelUI();
}

// 刷新选择计数、删除按钮可用态、全选框的选中/半选态
function updateAssetSelUI() {
  const n = assetSel.size;
  $("assetSelCount").textContent = n ? `已选 ${n} 项` : "";
  $("assetBatchDelBtn").disabled = !n;
  const all = assetList.length > 0 && assetList.every(a => assetSel.has(a.id));
  const cb = $("assetSelAll");
  cb.checked = all;
  cb.indeterminate = !all && assetList.some(a => assetSel.has(a.id));
}

// 批量删除所选资产：一次确认，逐个删除（Go 侧负责在无引用时清理文件本体）
async function deleteSelectedAssets() {
  const ids = ASSETS.filter(a => assetSel.has(a.id)).map(a => a.id);
  if (!ids.length) { assetStatus("没有选中的资产"); return; }
  if (!(await dlgConfirm(`删除所选 ${ids.length} 个资产？（文件本体在没有其它资产引用时一并删除）`, { title: "批量删除", danger: true }))) return;
  let ok = 0;
  for (const id of ids) {
    const err = await window.goDeleteAsset(id);
    if (!err) ok++;
  }
  assetSel.clear();
  assetStatus(`已删除 ${ok} 个资产` + (ok < ids.length ? `，失败 ${ids.length - ok} 个` : ""), ok < ids.length ? "error" : "ok");
  loadAssets();
}

// 渲染下一批卡片；内容不足一屏时继续补，保证能触发滚动加载
function loadMoreAssets() {
  if (assetShown >= assetList.length) return;
  const grid = $("assetsGrid");
  // 图片资产收集为放大浏览列表（只读模式，索引对应当前过滤结果内的图片序号）
  const imgItems = assetList.filter(a => a.kind === "img").map(a => ({ name: a.name, dataUrl: assetUrl(a) }));
  assetList.slice(assetShown, assetShown + ASSET_PAGE).forEach(a => grid._cards.push(buildAssetCard(a, imgItems)));
  assetShown = grid._cards.length;
  masonryLayout(grid);
  if (document.body.scrollHeight < window.innerHeight + 200) loadMoreAssets();
}

function buildAssetCard(a, imgItems) {
    const grid = $("assetsGrid");
    const card = document.createElement("div");
    card.className = "hist-card";

    // 左上角勾选框（批量选择用）；不挡图片的点击放大
    const selBox = document.createElement("input");
    selBox.type = "checkbox";
    selBox.className = "card-sel";
    selBox.checked = assetSel.has(a.id);
    selBox.title = "选择";
    selBox.onclick = e => e.stopPropagation();
    selBox.onchange = () => {
      selBox.checked ? assetSel.add(a.id) : assetSel.delete(a.id);
      card.classList.toggle("sel", selBox.checked);
      updateAssetSelUI();
    };
    card.classList.toggle("sel", selBox.checked);
    card.appendChild(selBox);

    const media = document.createElement("div");
    media.className = "hist-media";
    if (a.kind === "img") {
      // 资产库页面用原图（不用缩略图），流式分批渲染控制并发解码压力
      const img = document.createElement("img");
      img.src = assetUrl(a);
      img.decoding = "async";
      img.alt = "";
      img.style.cursor = "zoom-in";
      img.onclick = () => pvOpenList(imgItems, imgItems.findIndex(x => x.dataUrl === assetUrl(a)));
      // 入库时记录了宽高：按真实比例预留媒体框（覆盖默认 4/3 与加载后的竖图翻转），
      // 卡片高度从建卡起就确定，图片加载不再触发整格重排——滚动条因此不再跳
      if (a.w > 0 && a.h > 0) media.style.aspectRatio = `${a.w} / ${a.h}`;
      media.appendChild(img);
      watchMasonryMedia(media, grid);
    } else if (a.kind === "vid") {
      media.appendChild(VPlayer.create(assetUrl(a)));
      watchMasonryMedia(media, grid);
    } else {
      const au = document.createElement("audio");
      au.controls = true;
      au.src = assetUrl(a);
      media.appendChild(au);
    }
    card.appendChild(media);

    const body = document.createElement("div");
    body.className = "hist-body";
    body.innerHTML =
      `<div class="wfname">${esc(a.name)}<span class="akind">${esc(ASSET_KIND_NAMES[a.kind] || a.kind)}</span></div>` +
      `<div class="meta">${esc(a.created_at || "")}</div>`;
    card.appendChild(body);

    const foot = cardFoot();
    foot.appendChild(mkBtn("用作参考", () => insertAssetToRefs(a), "hist-del"));
    foot.appendChild(mkBtn("重命名", async () => {
      const name = await dlgPrompt("新的资产名称：", { title: "重命名资产", value: a.name });
      if (name === null) return;
      if (!name.trim()) { assetStatus("名称不能为空", "error"); return; }
      const err = await window.goRenameAsset(a.id, name.trim());
      if (err) { assetStatus(err, "error"); return; }
      assetStatus(`已重命名为：${name.trim()}`, "ok");
      loadAssets();
    }, "hist-del"));
    foot.appendChild(mkBtn("删除", async () => {
      if (!(await dlgConfirm(`删除资产"${a.name}"？（文件本体在没有其它资产引用时一并删除）`, { danger: true }))) return;
      const err = await window.goDeleteAsset(a.id);
      if (err) { assetStatus(err, "error"); return; }
      assetStatus(`已删除资产：${a.name}`, "ok");
      loadAssets();
    }, "hist-del"));
    card.appendChild(foot);
    return card;
}

// ---------- 添加文件进资产库（按钮选文件 / 拖放；选择弹层内上传后自动选中插入） ----------
let assetUploadThenInsert = false;   // 从选择弹层上传时，入库成功后直接插入参考文件

function pickAssetFiles(fromPicker) {
  assetUploadThenInsert = !!fromPicker;
  $("fileAsset").click();
}

$("fileAsset").addEventListener("change", e => {
  addAssetFiles(e.target.files);
  e.target.value = "";
});

// 资产库面板的拖放区
(function wireAssetDrop() {
  const zone = $("assetDrop");
  ["dragenter", "dragover"].forEach(ev => zone.addEventListener(ev, e => { e.preventDefault(); zone.classList.add("over"); }));
  ["dragleave", "drop"].forEach(ev => zone.addEventListener(ev, e => { e.preventDefault(); zone.classList.remove("over"); }));
  zone.addEventListener("drop", e => { assetUploadThenInsert = false; addAssetFiles(e.dataTransfer.files); });
})();

// 上传进度同时写到资产库标签页与选择弹层的状态行（两处同内容，谁开着谁显示）
function assetUploadStatus(text, cls) {
  assetStatus(text, cls);
  const el = $("apStatus");
  if (el) { el.textContent = text; el.className = "ap-status" + (cls ? " " + cls : ""); }
}

let assetUploading = false;   // 上传期间忽略重复触发，避免并发入库交错

// 逐个读取文件并入库；mime 决定类型（image→图片 / audio→音频 / video→视频），全程显示进度
async function addAssetFiles(files) {
  if (assetUploading) { assetUploadStatus("正在上传中，请稍候…"); return; }
  files = [...files];
  if (!files.length) return;
  assetUploading = true;
  let ok = 0, fail = 0;
  const addedNames = [];   // 本次成功入库的文件名（弹层上传后自动勾选用）
  const total = files.length;
  try {
    for (let i = 0; i < total; i++) {
      const f = files[i];
      const tag = total > 1 ? `(${i + 1}/${total}) ` : "";
      const mime = sniffMime(f);
      const kind = mime.startsWith("image/") ? "img" : mime.startsWith("audio/") ? "aud" : mime.startsWith("video/") ? "vid" : "";
      if (!kind) { fail++; assetUploadStatus(`${tag}不支持的类型: ${f.name}（${mime || "未知"}）`, "error"); continue; }
      try {
        assetUploadStatus(`${tag}读取中… ${f.name}`);
        const dataUrl = await new Promise((res, rej) => {
          const r = new FileReader();
          r.onload = ev => res(ev.target.result);
          r.onerror = () => rej(r.error || new Error("读取失败"));
          r.onprogress = ev => {
            if (ev.lengthComputable && ev.total)
              assetUploadStatus(`${tag}读取中 ${Math.floor(ev.loaded / ev.total * 100)}%… ${f.name}`);
          };
          r.readAsDataURL(f);
        });
        assetUploadStatus(`${tag}入库中… ${f.name}`);
        const err = await window.goSaveAsset(JSON.stringify({ name: f.name, data_url: dataUrl }));
        if (err) { fail++; assetUploadStatus(`${tag}入库失败: ${f.name}：${err}`, "error"); continue; }
        ok++;
        addedNames.push(f.name);
        assetUploadStatus(`${tag}已入库: ${f.name}`, "ok");
      } catch (e) {
        fail++;
        assetUploadStatus(`${tag}读取文件失败: ${f.name}`, "error");
      }
    }
  } finally {
    assetUploading = false;
  }
  if (!ok) return;
  await loadAssets();
  renderAssetPicker();
  // 从选择弹层上传：把本次入库且类型匹配当前筛选的资产自动勾选，用户确认后点"插入所选"
  if (assetUploadThenInsert && addedNames.length) {
    assetUploadThenInsert = false;
    const pickKind = $("assetPickerKind").value;
    ASSETS.filter(a => a.kind === pickKind && addedNames.includes(a.name))
      .forEach(a => pickerSel.add(a.id));
    renderAssetPicker();
    assetUploadStatus(`已入库 ${ok} 个文件并勾选，点"插入所选"加入参考`, "ok");
    return;
  }
  assetUploadStatus(fail ? `已入库 ${ok} 个文件，失败 ${fail} 个` : `已入库 ${ok} 个文件`, fail ? "error" : "ok");
}

// ---------- 从资产库选择参考文件弹层（生成页/模块页"资产库"按钮） ----------
const assetPicker = wireModal("assetPickerMask", closeAssetPicker);
const pickerSel = new Set();   // 弹层内勾选的资产 id，点"插入所选"统一插入

function openAssetPicker(kind) {
  if (kind) $("assetPickerKind").value = kind;
  $("assetPickerTitle").textContent = `从资产库选择${ASSET_KIND_NAMES[$("assetPickerKind").value]}（勾选后点"插入所选"）`;
  $("assetPickerFilter").value = "";
  pickerSel.clear();
  loadAssets().then(renderAssetPicker);
  assetPicker.open();
}

function closeAssetPicker() {
  $("assetPickerMask").classList.add("hidden");
  // 弹层里插入的参考文件进了生成页列表：画布上媒体/人物节点的绑定下拉需要刷新（函数由节点画布模块定义）
  if (window.ncRefreshRefBindings) ncRefreshRefBindings();
}

function togglePickerSel(a, item, on) {
  on ? pickerSel.add(a.id) : pickerSel.delete(a.id);
  item.classList.toggle("sel", on);
  const cb = item.querySelector(".card-sel");
  if (cb) cb.checked = on;
  updatePickerSelUI();
}

function updatePickerSelUI() {
  const n = pickerSel.size;
  const btn = $("apInsertBtn");
  btn.disabled = !n;
  btn.textContent = n ? `插入所选 (${n})` : "插入所选";
}

function renderAssetPicker() {
  if ($("assetPickerMask").classList.contains("hidden")) return;
  const grid = $("assetPickerGrid");
  grid.innerHTML = "";
  // 清掉已删除资产的残留勾选
  for (const id of [...pickerSel]) if (!ASSETS.some(a => a.id === id)) pickerSel.delete(id);
  const kind = $("assetPickerKind").value;
  const kw = ($("assetPickerFilter").value || "").trim().toLowerCase();
  $("assetPickerTitle").textContent = `从资产库选择${ASSET_KIND_NAMES[kind]}（勾选后点"插入所选"）`;
  const list = ASSETS.filter(a => a.kind === kind && (!kw || a.name.toLowerCase().includes(kw)));
  if (!list.length) {
    grid.innerHTML = '<div class="ap-empty">该类型下暂无资产，可点右上角"上传新文件"，或到资产库标签页批量添加</div>';
    updatePickerSelUI();
    return;
  }
  list.forEach(a => {
    const d = document.createElement("div");
    d.className = "ap-item";
    d.classList.toggle("sel", pickerSel.has(a.id));
    // 左上角勾选框；点卡片任意处也能切换勾选
    const sel = document.createElement("input");
    sel.type = "checkbox";
    sel.className = "card-sel";
    sel.checked = pickerSel.has(a.id);
    sel.title = "选择";
    sel.onclick = e => e.stopPropagation();
    sel.onchange = () => togglePickerSel(a, d, sel.checked);
    d.appendChild(sel);
    const thumb = el("div", "ap-thumb");
    if (a.kind === "img") {
      thumb.appendChild(assetThumbImg(a));
    } else {
      thumb.textContent = a.kind === "vid" ? "🎬" : "🎵";
    }
    d.appendChild(thumb);
    const nm = el("div", "ap-name", a.name);
    nm.title = a.name;
    d.appendChild(nm);
    d.onclick = () => togglePickerSel(a, d, !pickerSel.has(a.id));
    grid.appendChild(d);
  });
  updatePickerSelUI();
}

// 批量插入所选资产为参考文件：逐个取回 data_url 复用提交链路，全部完成后关闭弹层
async function insertSelectedAssets() {
  const list = ASSETS.filter(a => pickerSel.has(a.id));
  if (!list.length) return;
  let ok = 0;
  const fails = [];
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    assetUploadStatus(`(${i + 1}/${list.length}) 读取中… ${a.name}`);
    try {
      let dataUrl = await urlToDataURL(assetUrl(a));
      if (a.mime && dataUrl.startsWith("data:")) dataUrl = dataUrl.replace(/^data:[^;]+/, "data:" + a.mime);
      const err = addRef(a.kind, { name: a.name, dataUrl });
      if (err) { fails.push(`${a.name}：${err}`); continue; }
      ok++;
    } catch (e) {
      fails.push(`${a.name}：${e && e.message ? e.message : "网络错误"}`);
    }
  }
  if (fails.length) {
    setStatus(`已插入 ${ok} 个参考文件，失败 ${fails.length} 个：${fails.join("；")}`, "error");
  } else {
    setStatus(`已从资产库插入 ${ok} 个参考文件`, "ok");
  }
  if (ok) closeAssetPicker();
}

// 把资产取回为 data_url 后插入生成页/模块页共用的参考文件列表（两处渲染同源，自动同步）
async function insertAssetToRefs(a) {
  let dataUrl;
  try {
    dataUrl = await urlToDataURL(assetUrl(a));
  } catch (e) {
    setStatus(`资产读取失败: ${a.name}（${e && e.message ? e.message : "网络错误"}）`, "error");
    return;
  }
  if (a.mime && dataUrl.startsWith("data:")) dataUrl = dataUrl.replace(/^data:[^;]+/, "data:" + a.mime);
  const err = addRef(a.kind, { name: a.name, dataUrl });
  if (err) { setStatus(err, "error"); return; }
  closeAssetPicker();
  setStatus(`已从资产库插入参考${ASSET_KIND_NAMES[a.kind]}：${a.name}`, "ok");
}
