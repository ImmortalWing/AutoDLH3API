// 历史记录模块：瀑布流卡片渲染（分批懒加载）/ 搜索筛选 / 回填参数到生成页 / 打开输出目录

const HIST_PAGE = 12;  // 每批渲染的卡片数
let histEntries = [];  // 全量记录
let histList = [];     // 过滤后的当前视图（histFilter 搜索词）
let histShown = 0;     // 已渲染条数
let histTotalCost = 0; // 累计消费（元）

const HIST_STATUS_KW = { SUCCESS: "成功", FAILED: "失败" };

// 搜索词匹配：提示词 / 工作流名 / 状态（中文关键词也能命中状态）
function histMatch(e, kw) {
  if (!kw) return true;
  return (e.prompt || "").toLowerCase().includes(kw)
    || (e.wf_name || "").toLowerCase().includes(kw)
    || (e.status || "").toLowerCase().includes(kw)
    || (HIST_STATUS_KW[e.status] || "").includes(kw);
}

async function loadHistory() {
  try { histEntries = JSON.parse(await window.goGetHistory()) || []; } catch (e) { histEntries = []; }
  histTotalCost = histEntries.reduce((s, e) => s + (e.cost || 0), 0);
  $("histTotal").textContent = `累计消费 ¥${histTotalCost.toFixed(2)}`;
  $("histGrid").querySelectorAll(".vpl").forEach(p => p.destroy && p.destroy()); // 释放旧记录中的视频解码资源
  renderHistoryFilter();
}

// 按搜索词重建当前视图（加载与输入搜索词共用）
function renderHistoryFilter() {
  const grid = $("histGrid");
  const kw = ($("histFilter").value || "").trim().toLowerCase();
  histList = histEntries.filter(e => histMatch(e, kw));
  grid.innerHTML = "";
  grid._cards = [];
  histShown = 0;
  if (!histList.length) {
    grid.innerHTML = `<div class="hist-empty">${histEntries.length ? "没有匹配的记录" : "暂无生成记录"}</div>`;
    return;
  }
  loadMoreHistory();
}

// 渲染下一批卡片；内容不足一屏时继续补，保证能触发滚动加载
function loadMoreHistory() {
  if (histShown >= histList.length) return;
  const grid = $("histGrid");
  histList.slice(histShown, histShown + HIST_PAGE).forEach(e => grid._cards.push(buildHistCard(e)));
  histShown = grid._cards.length;
  masonryLayout(grid);
  if (document.body.scrollHeight < window.innerHeight + 200) loadMoreHistory();
}

function buildHistCard(e) {
  const card = document.createElement("div");
  card.className = "hist-card";

  const media = document.createElement("div");
  media.className = "hist-media";
  // 按记录的分辨率预设竖向框，避免视频元数据加载后框高跳动（闪烁）
  if (/竖/.test(e.resolution || "")) media.classList.add("m-portrait");
  const okFile = (e.files || []).find(f => f);
  if (e.status === "SUCCESS" && okFile && FILE_BASE) {
    const el = makeMediaEl(FILE_BASE + encodeURIComponent(fileName(okFile)));
    // 图片点击放大浏览（可在该记录的多张结果间切换）；视频点击是播放/暂停，走播放器自身全屏
    const imgs = (e.files || []).filter(Boolean)
.map(f => ({ name: fileName(f), dataUrl: FILE_BASE + mediaUrl(f) }))
      .filter(f => /\.(png|jpg|jpeg|webp)$/i.test(f.name));
    if (imgs.length && el.tagName === "IMG") {
      el.style.cursor = "zoom-in";
      el.onclick = () => pvOpenList(imgs, Math.max(0, imgs.findIndex(f => f.name === fileName(okFile))));
    }
    media.appendChild(el);
    watchMasonryMedia(media, $("histGrid"));
  } else {
    media.innerHTML = `<div class="fail">${e.status === "SUCCESS" ? "无文件" : "生成失败"}</div>`;
  }
  card.appendChild(media);

  const body = document.createElement("div");
  body.className = "hist-body";
  const meta = [(e.cost > 0 ? "¥" + e.cost.toFixed(2) : ""), e.resolution, e.duration ? e.duration + "s" : "", e.images ? e.images + "图" : "", e.audios ? e.audios + "音频" : "", e.videos ? e.videos + "视频" : "", e.created_at].filter(Boolean).join(" · ");
  body.innerHTML =
    `<div class="wfname">${esc(e.wf_name)}<span style="color:var(--text-faint);font-weight:400">（${esc(e.platform)}）</span></div>` +
    (e.prompt ? `<div class="hprompt" title="${esc(e.prompt)}">${esc(e.prompt)}</div>` : "") +
    `<div class="meta">${esc(meta)}</div>` +
    (e.files || []).map(f => `<div class="hfile">${esc(f)}</div>`).join("");
  card.appendChild(body);

  const foot = cardFoot();

  if ((e.prompt || "").trim()) {
    foot.appendChild(mkBtn("存为提示词", () => saveHistoryAsPrompt(e), "hist-del"));
  }

  foot.appendChild(mkBtn("再次生成", () => refillFromHistory(e), "hist-del"));

  // 生成结果一键收进资产库（内容哈希去重，已收过的文件不会重复建条目）
  if (e.status === "SUCCESS" && (e.files || []).some(f => f)) {
    foot.appendChild(mkBtn("存为资产", async () => {
      const files = (e.files || []).filter(Boolean);
      let ok = 0;
      for (const f of files) {
        const err = await window.goSaveAssetFile(fileName(f));
        if (!err) ok++;
      }
      setStatus(ok === files.length ? `已存入资产库 ${ok} 个文件` : `入库 ${ok}/${files.length} 个（其余失败或不支持的类型）`,
        ok === files.length ? "ok" : "error");
    }, "hist-del"));
  }

  // 有生成文件时提供「打开目录」：定位到该条记录的文件在资源管理器中的位置
  if ((e.files || []).some(f => f)) {
    foot.appendChild(mkBtn("打开目录", async () => {
      const err = await window.goOpenHistoryDir(e.task_id);
      if (err) setStatus(goErr(err), "error");
    }, "hist-del"));
  }

  foot.appendChild(mkBtn("删除记录", async () => {
    if (!(await dlgConfirm(`确定删除记录「${e.wf_name}」吗？`, { title: "删除记录", danger: true }))) return;
    // 有生成文件时追问是否连文件一起删；取消 = 仅删记录，output 里的文件保留
    const delFiles = (e.files || []).some(f => f) &&
      (await dlgConfirm("是否同时删除对应的生成文件？\n确定 = 记录和文件一起删除\n取消 = 仅删除记录，文件保留", { title: "删除记录", danger: true }));
    const err = await window.goDeleteHistory(e.task_id, !!delFiles);
    if (err) { setStatus(goErr(err), "error"); return; }
    // 就地标记为已删除：不重新加载列表，避免瀑布流重新布局、滚动位置跳动。
    // histEntries 里保留该条，保证懒加载的下标对齐；下次 loadHistory 时才会真正消失
    card.classList.add("deleted");
    card.innerHTML = '<div class="hist-deleted">已删除</div>';
    histTotalCost -= e.cost || 0;
    $("histTotal").textContent = `累计消费 ¥${histTotalCost.toFixed(2)}`;
  }, "hist-del"));

  card.appendChild(foot);
  return card;
}

// 历史记录回填：平台一致且工作流存在时回填工作流，否则仅填参数
async function refillFromHistory(e) {
  let note = "";
  if (e.platform && e.platform !== PLATFORM) {
    note = "（记录来自其他平台，仅回填参数）";
  } else if (CATALOG.some(w => w.id === e.workflow_id)) {
    selectWorkflow(e.workflow_id);
  }
  setPrompt(e.prompt || "");
  const w = wf();
  if (w && w.kind !== "tts" && e.duration) {
    $("duration").value = Math.min(Math.max(e.duration, w.dur_min), w.dur_max);
  }
  if (e.resolution && [...$("resolution").options].some(o => o.value === e.resolution)) {
    $("resolution").value = e.resolution;
  }
  saveSettings();
  showTab("gen");
  setStatus(`已回填参数（参考文件需重新添加）${note}`, "ok");
}

async function openOutputDir() {
  const err = await window.goOpenOutputDir();
  if (err) setStatus(err, "error");
}

// 清空全部历史记录（只删记录，output 里的生成文件保留）
async function clearAllHistory() {
  if (!histEntries.length) { setStatus("历史记录本来就是空的"); return; }
  if (!(await dlgConfirm(`清空全部 ${histEntries.length} 条历史记录？\n（只删除记录，output 目录里的生成文件保留）`, { title: "清空历史记录", danger: true }))) return;
  const n = await window.goClearHistory();
  setStatus(`已清空 ${n} 条历史记录`, "ok");
  loadHistory();
}
