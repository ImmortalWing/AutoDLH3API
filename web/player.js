// 自绘视频播放器模块（替代浏览器原生 controls），独立于主界面代码。
// 由 main.go 经 //go:embed 注入 ui.html 的 <!--PLAYER_JS--> 占位处。
// 对外只暴露 window.VPlayer.create(src) → 返回播放器 DOM 元素。
// CSS 颜色引用 ui.html 定义的主题变量（var(--accent) 等）。
(function () {
  const CSS = `
  .vpl { position: relative; display: inline-block; overflow: hidden; border-radius: 6px; line-height: 0; }
  .vpl video { display: block; max-width: 100%; max-height: inherit; background: #000; }
  .vpl-bar {
    position: absolute; left: 0; right: 0; bottom: 0; line-height: normal;
    display: flex; align-items: center; gap: 6px; padding: 10px 8px 5px;
    background: linear-gradient(transparent, rgba(0,0,0,.78));
    opacity: 0; transition: opacity .2s; user-select: none;
  }
  .vpl:hover .vpl-bar, .vpl.paused .vpl-bar, .vpl:fullscreen .vpl-bar { opacity: 1; }
  .vpl-bar button {
    background: none; border: none; color: #fff; cursor: pointer;
    font-size: 13px; padding: 1px 4px; font-family: inherit; white-space: nowrap; flex-shrink: 0;
  }
  .vpl-bar button:hover { color: var(--accent-hover); }
  .vpl-bar .vpl-time { color: #ddd; font-size: 10.5px; white-space: nowrap; flex-shrink: 0; }
  .vpl-bar .vpl-vol {
    width: 52px; flex-shrink: 0; accent-color: var(--accent);
    height: 14px; cursor: pointer; padding: 0; border: none; background: transparent;
  }
  .hist-card .vpl-vol { display: none; }
  /* 自绘进度条：横向在底部栏；竖屏视频改为竖向贴在视频右侧 */
  .vpl-seek { position: relative; flex: 1; min-width: 40px; height: 18px; cursor: pointer; }
  .vpl-seek .track { position: absolute; left: 0; right: 0; top: 50%; transform: translateY(-50%); height: 6px; background: rgba(255,255,255,.3); border-radius: 3px; }
  .vpl-seek .fill { width: 0; height: 100%; background: var(--accent); border-radius: 3px; }
  .vpl-seek .knob { position: absolute; top: 50%; left: 0; width: 14px; height: 14px; border-radius: 50%; background: var(--accent); transform: translate(-50%,-50%); }
  .vpl-vseek { position: absolute; right: 8px; top: 12%; bottom: 12%; width: 18px; cursor: pointer; display: none; z-index: 2; }
  .vpl-vseek .track { position: absolute; top: 0; bottom: 0; left: 50%; transform: translateX(-50%); width: 6px; background: rgba(255,255,255,.3); border-radius: 3px; }
  .vpl-vseek .fill { position: absolute; bottom: 0; left: 0; width: 100%; height: 0; background: var(--accent); border-radius: 3px; }
  .vpl-vseek .knob { position: absolute; left: 50%; bottom: 0; width: 14px; height: 14px; border-radius: 50%; background: var(--accent); transform: translate(-50%,50%); }
  .vpl.portrait .vpl-vseek { display: block; }
  .vpl.portrait .vpl-seek { display: none; }
  .vpl:fullscreen { background: #000; display: flex; align-items: center; justify-content: center; }
  .vpl:fullscreen video { max-height: 100vh; }
  `;
  const style = document.createElement("style");
  style.textContent = CSS;
  document.head.appendChild(style);

  function fmtTime(s) {
    if (!isFinite(s)) return "00:00";
    s = Math.max(0, Math.floor(s));
    return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  }

  // 自绘进度条：vertical=true 竖向（从底部往上填充），拖动/点击回调 onSeek(0~1)
  function makeSeek(vertical, onSeek) {
    const el = document.createElement("div");
    el.className = vertical ? "vpl-vseek" : "vpl-seek";
    el.innerHTML = `<div class="track"><div class="fill"></div></div><div class="knob"></div>`;
    const fill = el.querySelector(".fill"), knob = el.querySelector(".knob");
    let dragging = false;
    const frac = e => {
      const r = el.getBoundingClientRect();
      if (vertical) return Math.min(1, Math.max(0, (r.bottom - e.clientY) / r.height));
      return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    };
    el.addEventListener("pointerdown", e => {
      dragging = true;
      el.setPointerCapture(e.pointerId);
      onSeek(frac(e));
      e.preventDefault();
    });
    el.addEventListener("pointermove", e => { if (dragging) onSeek(frac(e)); });
    el.addEventListener("pointerup", () => { dragging = false; });
    el.addEventListener("pointercancel", () => { dragging = false; });
    return {
      el,
      set(f) {
        const pct = Math.min(1, Math.max(0, f)) * 100 + "%";
        if (vertical) { fill.style.height = pct; knob.style.bottom = pct; }
        else { fill.style.width = pct; knob.style.left = pct; }
      }
    };
  }

  // create 创建一个播放器元素：播完即停（不循环）；竖屏视频进度条竖向在右侧
  function create(src) {
    const box = document.createElement("div");
    box.className = "vpl paused";
    const v = document.createElement("video");
    v.preload = "metadata"; v.src = src;
    const bar = document.createElement("div");
    bar.className = "vpl-bar";
    bar.innerHTML =
      `<button class="vpl-play" title="播放/暂停">▶</button>` +
      `<span class="vpl-time">00:00 / 00:00</span>` +
      `<button class="vpl-rate" title="倍速">1x</button>` +
      `<input type="range" class="vpl-vol" min="0" max="100" value="100" title="音量">` +
      `<button class="vpl-fs" title="全屏">⛶</button>`;
    const playBtn = bar.querySelector(".vpl-play");
    const timeEl = bar.querySelector(".vpl-time");
    const rateBtn = bar.querySelector(".vpl-rate");
    const vol = bar.querySelector(".vpl-vol");

    const onSeek = f => { if (v.duration) v.currentTime = f * v.duration; };
    const hSeek = makeSeek(false, onSeek);
    const vSeek = makeSeek(true, onSeek);
    bar.insertBefore(hSeek.el, timeEl);
    box.appendChild(v);
    box.appendChild(vSeek.el);
    box.appendChild(bar);

    const toggle = () => { if (v.paused) v.play().catch(() => {}); else v.pause(); };
    playBtn.onclick = toggle;
    v.addEventListener("click", toggle);
    v.addEventListener("play", () => { box.classList.remove("paused"); playBtn.textContent = "⏸"; });
    v.addEventListener("pause", () => { box.classList.add("paused"); playBtn.textContent = "▶"; });
    // 竖屏视频：进度条竖向显示在右侧
    v.addEventListener("loadedmetadata", () => {
      box.classList.toggle("portrait", v.videoHeight > v.videoWidth);
      showTime();
    });

    const showTime = () => { timeEl.textContent = `${fmtTime(v.currentTime)} / ${fmtTime(v.duration)}`; };
    v.addEventListener("timeupdate", () => {
      const f = v.duration ? v.currentTime / v.duration : 0;
      hSeek.set(f); vSeek.set(f);
      showTime();
    });

    const RATES = [1, 1.5, 2];
    rateBtn.onclick = () => {
      const i = (RATES.indexOf(v.playbackRate) + 1) % RATES.length;
      v.playbackRate = RATES[i];
      rateBtn.textContent = RATES[i] + "x";
    };
    vol.addEventListener("input", () => { v.volume = vol.value / 100; v.muted = +vol.value === 0; });
    bar.querySelector(".vpl-fs").onclick = () => {
      if (document.fullscreenElement) document.exitFullscreen();
      else if (box.requestFullscreen) box.requestFullscreen();
    };
    // 解码失败：显示提示并禁用控制，避免一直停在 loading 状态
    v.addEventListener("error", () => {
      timeEl.textContent = "无法播放该视频";
      playBtn.disabled = true;
      rateBtn.disabled = true;
      vol.disabled = true;
      if (typeof setStatus === "function") setStatus("无法播放该视频", "error");
    });
    return Object.assign(box, {
      // 释放解码资源：暂停并清空 src，随后从 DOM 移除；调用方在销毁/切页处调用
      destroy() {
        v.pause();
        v.removeAttribute("src");
        v.load();
        box.remove();
      }
    });
  }

  window.VPlayer = { create };
})();
