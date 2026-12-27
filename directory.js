"use strict";

// 文件夹句柄只能保存在扩展自己的 IndexedDB，不发送给网页。
const Directory = (() => {
  function access(mode, action) {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open("capture-settings", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("locations");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction("locations", mode);
        const operation = action(tx.objectStore("locations"));
        tx.oncomplete = () => resolve(operation.result);
        tx.onabort = () => reject(tx.error);
        db.close();
      };
    });
  }

  const get = () => access("readonly", store => store.get("folder"));
  const reset = () => access("readwrite", store => store.delete("folder"));
  const set = handle => access("readwrite", store => store.put(handle, "folder"));
  const writable = async handle => await handle.queryPermission({ mode: "readwrite" }) === "granted";

  async function write(handle, name, blob) {
    // 后台按顺序保存，连按截图键或多个标签页同时截图时也不覆盖。
    for (let n = 0; n < 1000; n++) {
      const candidate = n ? name.slice(0, -4) + " (" + n + ").png" : name;
      try {
        await handle.getFileHandle(candidate);
      } catch (error) {
        if (error.name === "TypeMismatchError") continue;
        if (error.name !== "NotFoundError") throw error;
        const file = await handle.getFileHandle(candidate, { create: true });
        const stream = await file.createWritable();
        try {
          await stream.write(blob);
          await stream.close();
        } catch (error) {
          await stream.abort().catch(() => {});
          throw error;
        }
        return candidate;
      }
    }
    throw new Error("重名文件过多");
  }

  return { get, reset, set, writable, write };
})();
