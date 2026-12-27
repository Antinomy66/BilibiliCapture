"use strict";

// 在内容脚本、扩展页和 service worker 中共享。所有输入在保存前重新校验。
const Capture = (() => {
  const defaults = { shortcut: "KeyX", subtitles: false, danmaku: false };
  const folder = "BilibiliCapture";

  function settings(raw) {
    return {
      shortcut: ["KeyX", "KeyV", "KeyZ", "off"].includes(raw.shortcut) ? raw.shortcut : defaults.shortcut,
      subtitles: raw.subtitles === true,
      danmaku: raw.danmaku === true,
    };
  }

  function shortcutLabel(key) {
    return key === "off" ? "" : "Shift + " + key.slice(-1);
  }

  function matchesKey(event, shortcut) {
    return shortcut !== "off" && event.code === shortcut && event.shiftKey &&
      !event.ctrlKey && !event.metaKey && !event.altKey && !event.isComposing &&
      !event.repeat && !event.defaultPrevented &&
      !event.composedPath().some(el => el.isContentEditable ||
        el.matches?.("input, textarea, select, [role=textbox], [role=searchbox], [role=combobox]"));
  }

  const pad = (n, length = 2) => String(n).padStart(length, "0");

  function timecode(seconds) {
    const ms = Number.isFinite(seconds) ? Math.max(0, Math.round(seconds * 1000)) : 0;
    return [pad(Math.floor(ms / 3600000)), pad(Math.floor(ms / 60000) % 60),
      pad(Math.floor(ms / 1000) % 60), pad(ms % 1000, 3)].join("-");
  }

  function filename({ title, part, time, live }, now = new Date()) {
    // 给路径、分 P、时间戳和重名序号留出空间，避免截断代理对。
    const clean = String(title || "").normalize("NFC")
      .replace(/[<>:"/\\|?*\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]+/g, "_")
      .replace(/\s+/g, " ").replace(/^[ .]+/, "").slice(0, 80)
      .replace(/[\ud800-\udbff]$/, "").replace(/[ .]+$/, "") || "Bilibili";
    const prefix = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(clean) ? "_" : "";
    const episode = /^[1-9]\d{0,5}$/.test(String(part)) ? "_P" + part : "";
    const moment = live ? [now.getFullYear(), pad(now.getMonth()+1), pad(now.getDate())].join("-") +
      "_" + [pad(now.getHours()), pad(now.getMinutes()), pad(now.getSeconds()), pad(now.getMilliseconds(), 3)].join("-")
      : timecode(time);
    return prefix + clean + episode + "_" + moment + ".png";
  }

  return { defaults, folder, settings, shortcutLabel, matchesKey, filename, timecode };
})();
