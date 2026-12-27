"use strict";

const byId = id => document.getElementById(id);
let handle;

async function refresh() {
  handle = await Directory.get();
  byId("path").textContent = handle ? handle.name : "下载 / " + Capture.folder;
  byId("reset").hidden = !handle;
  byId("authorize").hidden = !handle || await Directory.writable(handle);
}

function bind(id, action) {
  byId(id).addEventListener("click", async () => {
    byId("error").hidden = true;
    byId("status").textContent = "";
    try {
      await action();
      await refresh();
      byId("status").textContent = "已保存设置，可以关闭此页。";
    } catch (error) {
      if (error.name === "AbortError") return;
      byId("error").hidden = false;
      byId("error").textContent = "无法写入，请允许访问或选择其他文件夹。";
    }
  });
}

bind("choose", async () => {
  const selected = await window.showDirectoryPicker({ id: "screenshots", mode: "readwrite" });
  if (!await Directory.writable(selected)) throw new Error("未获得写入权限");
  await Directory.set(selected);
});
bind("reset", Directory.reset);
bind("authorize", async () => {
  if (await handle.requestPermission({ mode: "readwrite" }) !== "granted") throw new Error("未获得写入权限");
});
refresh().catch(() => {
  byId("error").hidden = false;
  byId("error").textContent = "读取文件夹失败，请重新选择。";
});
