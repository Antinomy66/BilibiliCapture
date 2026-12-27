"use strict";

// 只合成播放器的文字层，不读取整个标签页，也不把控制栏、评论和缩略图截进去。
const paintLayers = (() => {
  const comments = [
    ".bili-danmaku-x-dm", ".b-danmaku", ".bili-danmaku", ".bpx-player-row-dm",
    ".web-player-danmaku .danmaku-item", ".danmaku-item-container .danmaku-item",
    ".bpx-player-dm-wrap canvas", ".bpx-player-dm canvas", "canvas.bilibili-player-video-danmaku",
    ".bili-danmaku-x-dm-rotate canvas",
  ].join(",");
  const captions = [
    ".bili-subtitle-x-subtitle-panel-major-group", ".bili-subtitle-x-subtitle-panel-minor-group",
    ".bpx-player-subtitle-panel-text", ".bilibili-player-video-subtitle .subtitle-item",
    ".bili-subtitle-x-subtitle-panel-text",
  ].join(",");

  function visibility(node, root) {
    let opacity = 1;
    for (let parent = node; parent && parent !== root; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      if (style.visibility !== "visible" || style.display === "none") return 0;
      opacity *= Number(style.opacity);
    }
    return opacity;
  }

  // 通过真实行框定位，兼容换行字幕、双语、移动中的弹幕及 CSS 缩放。
  function paintText(ctx, text, root, subtitle) {
    if (!text.data.trim()) return;
    const parent = text.parentElement;
    const opacity = visibility(parent, root);
    if (!opacity) return;
    const range = document.createRange();
    range.selectNodeContents(text);
    const bounds = range.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const css = getComputedStyle(parent);
    const scale = parent.offsetHeight ? parent.getBoundingClientRect().height / parent.offsetHeight : 1;
    const size = parseFloat(css.fontSize) * scale;
    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.font = [css.fontStyle, css.fontWeight, size + "px", css.fontFamily].join(" ");
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.lineWidth = Math.max(1.5, size * 0.095);
    ctx.strokeStyle = "rgba(0,0,0,.8)";
    function draw(line, rect) {
      const y = rect.top + rect.height / 2;
      if (subtitle && css.backgroundColor !== "rgba(0, 0, 0, 0)") {
        ctx.fillStyle = css.backgroundColor;
        ctx.fillRect(rect.left - 3, rect.top, rect.width + 6, rect.height);
      }
      ctx.fillStyle = css.color;
      ctx.strokeText(line, rect.left, y, rect.width);
      ctx.fillText(line, rect.left, y, rect.width);
    }
    if (range.getClientRects().length <= 1) {
      draw(text.data, bounds);
    } else {
      let offset = 0;
      for (const char of text.data) {
        range.setStart(text, offset);
        offset += char.length;
        range.setEnd(text, offset);
        const box = range.getBoundingClientRect();
        if (box.width) draw(char, box);
      }
    }
    ctx.restore();
  }

  function drawGroup(ctx, root, selector, subtitle) {
    const seen = new Set();
    for (const el of root.querySelectorAll(selector)) {
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      if (el instanceof HTMLCanvasElement) {
        if (el.width && el.height && visibility(el, root)) ctx.drawImage(el, rect.x, rect.y, rect.width, rect.height);
        continue;
      }
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        if (seen.has(walker.currentNode)) continue;
        seen.add(walker.currentNode);
        paintText(ctx, walker.currentNode, root, subtitle);
      }
    }
  }

  return function paintLayers(ctx, video, root, options) {
    if (!root || (!options.subtitles && !options.danmaku)) return;
    const box = video.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const { width, height } = ctx.canvas;
    const fit = getComputedStyle(video).objectFit;
    let x = box.width / width;
    let y = box.height / height;
    if (fit !== "fill") x = y = fit === "cover" ? Math.max(x, y) : Math.min(x, y);
    const left = box.x + (box.width - width * x) / 2;
    const top = box.y + (box.height - height * y) / 2;
    ctx.save();
    ctx.scale(1 / x, 1 / y);
    ctx.translate(-left, -top);
    if (options.danmaku) drawGroup(ctx, root, comments, false);
    if (options.subtitles) drawGroup(ctx, root, captions, true);
    ctx.restore();
  };
})();
