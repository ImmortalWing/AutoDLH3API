// 主模块：标签页切换 + 初始化入口（最后注入，此时全部模块已就绪）

// ---------- 标签页 ----------
function showTab(t) {
  // 画布页整页 flex 撑满视口（底部无空档），其它页恢复自然滚动流
  document.body.classList.toggle("cv-mode", t === "cv");
  $("tabGen").classList.toggle("active", t === "gen");
  $("tabPrompts").classList.toggle("active", t === "prompts");
  $("tabCv").classList.toggle("active", t === "cv");
  $("tabAssets").classList.toggle("active", t === "assets");
  $("tabHist").classList.toggle("active", t === "hist");
  $("tabSet").classList.toggle("active", t === "set");
  $("genPanel").classList.toggle("hidden", t !== "gen");
  $("promptsPanel").classList.toggle("hidden", t !== "prompts");
  $("cvPanel").classList.toggle("hidden", t !== "cv");
  $("assetsPanel").classList.toggle("hidden", t !== "assets");
  $("historyPanel").classList.toggle("hidden", t !== "hist");
  $("settingsPanel").classList.toggle("hidden", t !== "set");
  if (t === "prompts") loadPromptLib();
  if (t === "assets") loadAssets();
  if (t === "cv") ncOnShow();   // 惰性初始化 Leafer、刷新参考文件绑定下拉并重绘连线
  if (t === "hist") loadHistory();
  if (t === "set") loadConfigPanel();
}

// ---------- 回到顶部 + 历史记录/资产库滚近底部自动加载下一批 ----------
window.addEventListener("scroll", () => {
  $("toTop").classList.toggle("show", window.scrollY > 400);
  if (window.innerHeight + window.scrollY < document.body.scrollHeight - 400) return;
  if (!$("historyPanel").classList.contains("hidden")) loadMoreHistory();
  if (!$("assetsPanel").classList.contains("hidden")) loadMoreAssets();
});
$("toTop").onclick = () => window.scrollTo({ top: 0, behavior: "smooth" });

// ---------- 初始化 ----------
// 记住窗口大小：resize 防抖 800ms 后通知 Go 端（它自己用 Win32 量窗口，单位与恢复时一致），写进 settings.json
let winSizeTimer = 0;
window.addEventListener("resize", () => {
  clearTimeout(winSizeTimer);
  winSizeTimer = setTimeout(() => { if (window.goSaveWindowSize) window.goSaveWindowSize(""); }, 800);
});

window.addEventListener("DOMContentLoaded", async () => {
  // 初始化链路任一步失败（配置缺失、平台列表为空等）都要落到状态栏，避免静默瘫痪
  try {
    await initPlatforms();
    if (window.ncApplyUiState) ncApplyUiState();   // 设置已载入（含 cv 袋），应用画布 UI 记忆状态
    loadPresets();
  } catch (e) {
    setStatus("初始化失败: " + (e && e.message || e), "error");
  }
});
