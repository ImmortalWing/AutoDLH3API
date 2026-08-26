// 历史记录模块：瀑布流卡片渲染（分批懒加载）/ 回填参数到生成页 / 打开输出目录

const HIST_PAGE = 12;  // 每批渲染的卡片数
let histEntries = [];  // 全量记录
let histShown = 0;     // 已渲染条数

async function loadHistory() {
  const grid = $("histGrid");
  try { histEntries = JSON.parse(await window.goGetHistory()) || []; } catch (e) { histEntries = []; }
  const total = histEntries.reduce((s, e) => s + (e.cost || 0), 0);
  $("histTotal").textContent = `累计消费 ¥${total.toFixed(2)}`;
  grid.innerHTML = "";
  grid._cards = [];
  histShown = 0;
  if (!histEntries.length) {
    grid.innerHTML = '<div class="hist-empty">暂无生成记录</div>';
    return;
  }
  loadMoreHistory();
}

// 渲染下一批卡片；内容不足一屏时继续补，保证能触发滚动加载
function loadMoreHistory() {
  if (histShown >= histEntries.length) return;
  const grid = $("histGrid");
  histEntries.slice(histShown, histShown + HIST_PAGE).forEach(e => grid._cards.push(buildHistCard(e)));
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
    media.appendChild(makeMediaEl(FILE_BASE + encodeURIComponent(fileName(okFile))));
    watchMasonryMedia(media, $("histGrid"));
  } else {
    media.innerHTML = `<div class="fail">${e.status === "SUCCESS" ? "无文件" : "生成失败"}</div>`;
  }
  card.appendChild(media);

  const body = document.createElement("div");
  body.className = "hist-body";
  const meta = [(typeof e.cost === "number" ? "¥" + e.cost.toFixed(2) : ""), e.resolution, e.duration ? e.duration + "s" : "", e.images ? e.images + "图" : "", e.audios ? e.audios + "音频" : "", e.created_at].filter(Boolean).join(" · ");
  body.innerHTML =
    `<div class="wfname">${esc(e.wf_name)}<span style="color:var(--text-faint);font-weight:400">（${esc(e.platform)}）</span></div>` +
    (e.prompt ? `<div class="hprompt" title="${esc(e.prompt)}">${esc(e.prompt)}</div>` : "") +
    `<div class="meta">${esc(meta)}</div>` +
    (e.files || []).map(f => `<div class="hfile">${esc(f)}</div>`).join("");
  card.appendChild(body);

  const foot = document.createElement("div");
  foot.style.cssText = "align-self:flex-end;display:flex;gap:12px";

  if ((e.prompt || "").trim()) {
    const savep = document.createElement("button");
    savep.className = "hist-del";
    savep.textContent = "存为提示词";
    savep.onclick = () => saveHistoryAsPrompt(e);
    foot.appendChild(savep);
  }

  const again = document.createElement("button");
  again.className = "hist-del";
  again.textContent = "再次生成";
  again.onclick = () => refillFromHistory(e);
  foot.appendChild(again);

  const del = document.createElement("button");
  del.className = "hist-del";
  del.textContent = "删除记录";
  del.onclick = async () => {
    await window.goDeleteHistory(e.task_id);
    loadHistory();
  };
  foot.appendChild(del);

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
  $("prompt").value = e.prompt || "";
  autoGrow($("prompt"));
  updatePromptCount();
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
