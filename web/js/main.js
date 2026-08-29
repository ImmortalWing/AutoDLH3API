// 主模块：标签页切换 + 初始化入口（最后注入，此时全部模块已就绪）

// ---------- 标签页 ----------
function showTab(t) {
  $("tabGen").classList.toggle("active", t === "gen");
  $("tabPrompts").classList.toggle("active", t === "prompts");
  $("tabMod").classList.toggle("active", t === "mod");
  $("tabHist").classList.toggle("active", t === "hist");
  $("tabSet").classList.toggle("active", t === "set");
  $("genPanel").classList.toggle("hidden", t !== "gen");
  $("promptsPanel").classList.toggle("hidden", t !== "prompts");
  $("modPanel").classList.toggle("hidden", t !== "mod");
  $("historyPanel").classList.toggle("hidden", t !== "hist");
  $("settingsPanel").classList.toggle("hidden", t !== "set");
  if (t === "prompts") loadPromptLib();
  if (t === "hist") loadHistory();
  if (t === "set") loadConfigPanel();
}

// ---------- 回到顶部 + 历史记录滚近底部自动加载下一批 ----------
window.addEventListener("scroll", () => {
  $("toTop").classList.toggle("show", window.scrollY > 400);
  if (!$("historyPanel").classList.contains("hidden") &&
      window.innerHeight + window.scrollY >= document.body.scrollHeight - 400) {
    loadMoreHistory();
  }
});
$("toTop").onclick = () => window.scrollTo({ top: 0, behavior: "smooth" });

// ---------- 初始化 ----------
window.addEventListener("DOMContentLoaded", async () => {
  await initPlatforms();
  loadPresets();
});
