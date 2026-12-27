(() => {
  "use strict";

  const PLAYER = [
    ".bpx-player-video-area", ".bilibili-player-video-area", ".live-player-ctnr", ".web-player-module-area",
    ".bpx-player-container", ".bilibili-player", ".bili-video-player", "#bilibili-player", "#bilibiliPlayer",
  ].join(",");
  const BAR = ".bpx-player-control-bottom,.bilibili-player-video-control-bottom,.web-player-controller-wrap";
  const QUALITY = [
    ".bpx-player-ctrl-quality", ".bilibili-player-video-btn-quality", "[data-name=quality]",
    "[aria-label^=清晰度]", "[title=清晰度]", ".quality-wrap", ".quality-switch", "[class*=quality-selector]",
  ].join(",");
  const RIGHT = ".bpx-player-control-bottom-right,.bilibili-player-video-control-bottom-right,.control-area .right-area";
  const FULL = ".bpx-player-ctrl-full,.bilibili-player-video-btn-fullscreen,[aria-label=全屏]";
  const STRUCTURE = [BAR, QUALITY, RIGHT, FULL, "video", ".bc-capture"].join(",");
  const buttons = new Map();
  let preferences = Capture.defaults;
  let activePreview;
  let previewTimer;
  let pending = 0;
  let lastShot = 0;

  function updateSettings(raw) {
    preferences = Capture.settings(raw);
    const key = Capture.shortcutLabel(preferences.shortcut);
    for (const { button, tip } of buttons.values()) {
      const text = key ? "截图 (" + key + ")" : "截图";
      if (tip.textContent !== text) tip.textContent = text;
      if (key) button.setAttribute("aria-keyshortcuts", key.replaceAll(" ", ""));
      else button.removeAttribute("aria-keyshortcuts");
    }
  }
  chrome.storage.local.get(Capture.defaults).then(updateSettings);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local") chrome.storage.local.get(Capture.defaults).then(updateSettings);
  });

  function getVideo(scope) {
    let best = null;
    let highest = 0;
    for (const video of scope.querySelectorAll("video")) {
      const rect = video.getBoundingClientRect();
      const w = Math.min(innerWidth, rect.right) - Math.max(0, rect.left);
      const h = Math.min(innerHeight, rect.bottom) - Math.max(0, rect.top);
      if (w < 20 || h < 20 || !video.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      // 动态和列表页可能有多个同时出现的播放器，优先当前可见且在播放的主画面。
      let score = w * h * (video.paused || video.ended ? 1 : 2);
      if (video.closest(PLAYER)) score *= 2;
      if (document.fullscreenElement?.contains(video)) score *= 10;
      if (score > highest) {
        highest = score;
        best = video;
      }
    }
    return best;
  }

  function feedback(target, message, thumb) {
    clearTimeout(previewTimer);
    activePreview?.remove();
    const host = document.createElement("div");
    host.id = "bc-feedback";
    host.setAttribute("role", thumb ? "status" : "alert");
    const root = target.closest(PLAYER);
    const parent = root && getComputedStyle(root).position !== "static" ? root : null;
    host.style.cssText = "all:initial;pointer-events:none;position:" + (parent ? "absolute" : "fixed") +
      ";z-index:2147483646;right:16px;bottom:72px;max-width:calc(100% - 32px)";
    const shadow = host.attachShadow({ mode: "closed" });
    const box = document.createElement("div");
    box.style.cssText = "display:grid;justify-items:center;gap:5px;padding:8px 10px;border-radius:10px;" +
      "background:rgba(14,20,28,.92);color:white;font:13px/1.5 'Microsoft YaHei',sans-serif;" +
      "box-shadow:0 3px 14px #0004;border:1px solid #ffffff24;overflow-wrap:anywhere";
    if (thumb) {
      thumb.style.cssText = "border-radius:5px;max-width:100%;height:auto;display:block";
      box.append(thumb);
    }
    box.append(message);
    shadow.append(box);
    (parent || document.fullscreenElement || document.body).append(host);
    activePreview = host;
    previewTimer = setTimeout(() => host.remove(), thumb ? 1700 : 3300);
  }

  function metadata(video) {
    const heading = document.querySelector("h1.video-title, .video-info-title h1, .room-title");
    const title = heading?.getAttribute("title") || heading?.textContent?.trim() ||
      document.title.replace(/\s*[_-]\s*(哔哩哔哩|bilibili).*$/i, "");
    const url = new URL(location.href);
    return {
      title: title || url.searchParams.get("bvid") || "Bilibili",
      part: url.searchParams.get("p"),
      time: video.currentTime,
      live: location.hostname === "live.bilibili.com" || video.duration === Infinity,
    };
  }

  function pngData(canvas) {
    return new Promise((resolve, reject) => {
      canvas.toBlob(blob => {
        canvas.width = 0;
        if (!blob) return reject(new Error("PNG 编码失败"));
        if (blob.size > 47 * 1024 * 1024) return reject(new Error("原图过大，超出浏览器消息限制"));
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("无法读取截图"));
        reader.onload = () => resolve(reader.result);
        reader.readAsDataURL(blob);
      }, "image/png");
    });
  }

  async function capture(video) {
    if (video.readyState < 2 || !video.videoWidth || !video.videoHeight || video.seeking) {
      feedback(video, "请等待视频画面加载完成");
      return;
    }
    if (video.mediaKeys) {
      feedback(video, "受保护的视频无法截图");
      return;
    }
    if (pending >= 3) {
      feedback(video, "正在保存截图，请稍后再试");
      return;
    }
    const id = ++lastShot;
    pending++;
    try {
      // 在任何异步操作开始前同时固定播放时间、视频像素和可选图层。
      const meta = metadata(video);
      const canvas = document.createElement("canvas");
      const { videoWidth: width, videoHeight: height } = video;
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d", { alpha: false });
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      paintLayers(ctx, video, video.closest(PLAYER) || video.parentElement, preferences);

      const thumb = document.createElement("canvas");
      const scale = Math.min(184 / canvas.width, 110 / canvas.height, 1);
      thumb.width = Math.max(1, Math.round(canvas.width * scale));
      thumb.height = Math.max(1, Math.round(canvas.height * scale));
      thumb.getContext("2d").drawImage(canvas, 0, 0, thumb.width, thumb.height);
      const data = await pngData(canvas);
      const result = await chrome.runtime.sendMessage({ type: "capture:save", meta, data });
      if (!result?.ok) {
        feedback(video, result?.message || "无法确认截图结果");
      } else if (id === lastShot && video.isConnected) {
        feedback(video, "已保存 · " + width + " × " + height, thumb);
      }
    } catch (error) {
      const reason = error.name === "SecurityError" ? "此视频限制读取画面，无法截图" :
        /^(PNG|原图过大|无法读取截图)/.test(error.message) ? error.message : "截图失败，请刷新页面后重试";
      feedback(video, reason);
    } finally {
      pending--;
    }
  }

  function findQuality(bar) {
    const right = bar.querySelector(RIGHT) || bar;
    const visible = el => el.offsetWidth && el.offsetHeight;
    const candidates = [...bar.querySelectorAll(QUALITY)];
    const anchor = candidates.find(visible) ||
      [...right.children].find(el => visible(el) &&
        /^(?:自动|高清|超清|蓝光|\d{3,4}P|[48]K|HDR|杜比)/i.test(el.textContent.trim()));
    if (!anchor) return null;
    // 清晰度标记有时在按钮内部，始终插到整个按钮前面。
    return anchor.closest(".bpx-player-ctrl-quality,.bilibili-player-video-btn-quality,button,[role=button]") || anchor;
  }

  function createButton(bar, quality) {
    const host = document.createElement("div");
    host.className = "bc-capture";
    host.style.cssText = "all:initial;display:inline-block;flex:none;vertical-align:middle;position:relative;" +
      "pointer-events:auto;visibility:inherit;z-index:2;margin:0 6px 0 4px;font-family:inherit";
    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = `
      button {
        display: block; width: 100%; height: 100%; padding: 0; border: 0;
        background: transparent; cursor: pointer; color: white;
      }
      svg {
        position: absolute; top: var(--icon-top); left: 0; width: 100%; height: var(--icon-size);
        pointer-events: none; fill: rgba(255,255,255,.9); transition: fill .15s ease-in-out;
      }
      button:is(:hover, :focus-visible) svg { fill: white; }
      button:focus-visible { outline: 2px solid white; outline-offset: -2px; border-radius: 2px; }
      [role=tooltip] {
        position: absolute; left: 50%; bottom: calc(100% + var(--tip-gap)); pointer-events: none;
        padding: 6px 8px; border-radius: 2px; white-space: nowrap;
        color: white; background: black; font-size: 12px; line-height: 18px;
        opacity: 0; visibility: hidden; transform: translate(-50%, 6px);
        transition: opacity .15s, transform .15s, visibility 0s .15s;
      }
      button:is(:hover, :focus-visible) + [role=tooltip] {
        visibility: visible; opacity: 1; transform: translate(-50%, 0);
        transition-delay: .3s;
      }
      button:focus-visible + [role=tooltip] { transition-delay: 0s; }
      @media (prefers-reduced-motion: reduce) {
        svg, [role=tooltip] { transition: none; }
      }
    `;
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("aria-label", "截图");
    button.setAttribute("aria-describedby", "capture-tip");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const path = document.createElementNS(svg.namespaceURI, "path");
    svg.setAttribute("viewBox", "-1 -1 26 26");
    svg.setAttribute("aria-hidden", "true");
    path.setAttribute("fill-rule", "evenodd");
    path.setAttribute("d", "M9 3.5h6l2 3h3A2.5 2.5 0 0 1 22.5 9v9A2.5 2.5 0 0 1 20 20.5H4A2.5 2.5 0 0 1 1.5 18V9A2.5 2.5 0 0 1 4 6.5h3zm3 5a4.8 4.8 0 1 0 0 9.6 4.8 4.8 0 0 0 0-9.6zm0 2a2.8 2.8 0 1 1 0 5.6 2.8 2.8 0 0 1 0-5.6z");
    svg.append(path);
    button.append(svg);
    const tip = document.createElement("span");
    tip.id = "capture-tip";
    tip.setAttribute("role", "tooltip");
    shadow.append(style, button, tip);
    for (const event of ["pointerdown", "mousedown", "mouseup", "dblclick"]) {
      host.addEventListener(event, e => e.stopPropagation());
    }
    button.addEventListener("click", event => {
      event.stopPropagation();
      if (!event.isTrusted) return;
      const player = bar.closest(PLAYER) || document;
      const video = getVideo(player);
      if (video) capture(video);
      else feedback(bar, "尚未找到可截图的视频画面");
    });
    quality.before(host);

    // 跟随原生全屏键的点击区域和图标尺寸。全屏时，图标下方有额外留白。
    function align() {
      const full = bar.querySelector(FULL);
      const rect = full?.getBoundingClientRect();
      const icon = full?.querySelector("svg")?.getBoundingClientRect();
      const large = (rect?.height || bar.offsetHeight) >= 40;
      const size = icon?.height || (large ? 28 : 22);
      host.style.width = (rect?.width || (large ? 54 : 36)) + "px";
      host.style.height = (rect?.height || size) + "px";
      host.style.setProperty("--icon-size", size + "px");
      host.style.setProperty("--icon-top", (icon?.height ? icon.top - rect.top : 0) + "px");
      host.style.setProperty("--tip-gap", large ? "28px" : "19px");
    }
    const resize = new ResizeObserver(align);
    resize.observe(quality);
    resize.observe(bar);
    return { host, button, tip, quality, resize, align };
  }

  function refreshButtons() {
    scheduled = false;
    for (const [bar, instance] of buttons) {
      if (!bar.isConnected || !bar.contains(instance.host) || findQuality(bar) !== instance.quality) {
        instance.resize.disconnect();
        instance.host.remove();
        buttons.delete(bar);
      }
    }
    for (const bar of document.querySelectorAll(BAR)) {
      const quality = findQuality(bar);
      if (!quality) continue;
      if (!buttons.has(bar)) {
        // 克隆的旧控制栏可能带有失去事件和 Shadow DOM 的宿主。
        bar.querySelectorAll(".bc-capture").forEach(el => el.remove());
        buttons.set(bar, createButton(bar, quality));
      }
      const { host, align } = buttons.get(bar);
      if (quality.previousElementSibling !== host) quality.before(host);
      align();
    }
    updateSettings(preferences);
  }

  let scheduled = false;
  function scheduleRefresh() {
    if (!scheduled) {
      scheduled = true;
      requestAnimationFrame(refreshButtons);
    }
  }
  const affectsPlayer = node => node.nodeType === 1 &&
    (node.matches(STRUCTURE) || (node.childElementCount && node.querySelector(STRUCTURE)));
  const observer = new MutationObserver(records => {
    if (scheduled) return;
    for (const record of records) {
      if ([...record.addedNodes, ...record.removedNodes].some(affectsPlayer)) {
        scheduleRefresh();
        break;
      }
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  // 有些播放器初始化时整行 display:none，首次唤出时再检查可见的清晰度按钮。
  document.addEventListener("pointerover", event => {
    const bar = event.target.closest?.(BAR);
    if (bar && !bar.contains(event.relatedTarget)) scheduleRefresh();
  }, true);
  window.addEventListener("resize", scheduleRefresh);
  document.addEventListener("fullscreenchange", scheduleRefresh);
  document.addEventListener("loadedmetadata", scheduleRefresh, true);
  window.addEventListener("keydown", event => {
    if (!event.isTrusted || document.hidden || !Capture.matchesKey(event, preferences.shortcut)) return;
    const video = getVideo(document);
    if (!video) return;
    event.preventDefault();
    event.stopPropagation();
    capture(video);
  }, true);
  scheduleRefresh();
})();
