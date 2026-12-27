"use strict";
importScripts("common.js", "directory.js");

const failure = message => ({ ok: false, message });

// 下载开始并不代表文件已写入。先订阅后查询，覆盖下载极快的情况。
function waitForDownload(id) {
  return new Promise(resolve => {
    function finish(result) {
      clearTimeout(timeout);
      chrome.downloads.onChanged.removeListener(changed);
      resolve(result);
    }
    function check(state) {
      if (state === "complete") finish({ ok: true });
      if (state === "interrupted") finish(failure("下载中断，请查看 Edge 下载记录"));
    }
    function changed(delta) {
      if (delta.id === id) check(delta.state?.current);
    }
    const timeout = setTimeout(() => finish(failure("请在 Edge 下载记录中确认保存结果")), 25000);
    chrome.downloads.onChanged.addListener(changed);
    chrome.downloads.search({ id }).then(([item]) => check(item?.state)).catch(() => {
      finish(failure("无法确认下载结果，请查看 Edge 下载记录"));
    });
  });
}

let writeQueue = Promise.resolve();

async function save(message) {
  const { data, meta } = message;
  if (typeof data !== "string" || !data.startsWith("data:image/png;base64,iVBORw0KGgo") || !meta) {
    return failure("截图数据无效");
  }
  const name = Capture.filename(meta);
  const handle = await Directory.get();
  if (!handle) {
    const id = await chrome.downloads.download({
      url: data, filename: Capture.folder + "/" + name, conflictAction: "uniquify", saveAs: false,
    });
    return waitForDownload(id);
  }
  // 不因文件夹失效而悄悄改变保存位置。
  const pending = writeQueue.then(async () => {
    if (!await Directory.writable(handle)) return failure("请在扩展设置中重新授权保存文件夹");
    const blob = await (await fetch(data)).blob();
    await Directory.write(handle, name, blob);
    return { ok: true };
  });
  writeQueue = pending.catch(() => {});
  return pending;
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.type !== "capture:save" || sender.id !== chrome.runtime.id || !sender.tab ||
      !/^https:\/\/(?:[\w-]+\.)*bilibili\.com\//i.test(sender.url || "")) return;
  save(message).then(respond).catch(error => {
    const reason = {
      NotAllowedError: "请在扩展设置中重新授权保存文件夹",
      NotFoundError: "找不到保存文件夹，请在扩展设置中重新选择",
      QuotaExceededError: "空间不足，无法保存截图",
    }[error.name];
    respond(failure(reason || "保存失败，请检查文件夹权限和磁盘空间"));
  });
  return true;
});
