"use strict";

const byId = id => document.getElementById(id);

function showError(text) {
  byId("error").textContent = text;
  byId("error").hidden = false;
}

function summarize() {
  byId("summary").textContent = byId("subtitles").checked || byId("danmaku").checked
    ? "叠加播放器中已显示的文字，样式可能略有不同。"
    : "仅保存视频原帧，保留当前清晰度。";
}

async function init() {
  const values = Capture.settings(await chrome.storage.local.get(Capture.defaults));
  for (const [key, value] of Object.entries(values)) {
    const input = byId(key);
    const field = input.type === "checkbox" ? "checked" : "value";
    input[field] = value;
    input.disabled = false;
    input.addEventListener("change", async () => {
      summarize();
      try {
        await chrome.storage.local.set({ [key]: input[field] });
        values[key] = input[field];
      } catch {
        input[field] = values[key];
        summarize();
        showError("设置未保存，请重试");
      }
    });
  }
  summarize();
  const handle = await Directory.get();
  byId("path").textContent = handle ? handle.name : "下载 / " + Capture.folder;
  byId("path").title = byId("path").textContent;
  if (handle && !await Directory.writable(handle)) showError("请点击「更改」重新授权文件夹");
}

// 在独立扩展页选择文件夹，避免系统对话框导致工具栏弹窗失焦关闭。
byId("change").addEventListener("click", () => chrome.tabs.create({ url: chrome.runtime.getURL("folder.html") }));
init().catch(() => showError("读取设置失败，请重新打开扩展"));
