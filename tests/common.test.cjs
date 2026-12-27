const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const Capture = vm.runInNewContext(read("common.js") + "\nCapture");
const Directory = vm.runInNewContext(read("directory.js") + "\nDirectory");

test("播放时间按毫秒进位，分 P 标记留在文件名中", () => {
  assert.equal(Capture.timecode(3599.9999), "01-00-00-000");
  assert.equal(Capture.timecode(Infinity), "00-00-00-000");
  assert.equal(Capture.timecode(-1), "00-00-00-000");
  assert.equal(Capture.filename({ title: "测试", time: 1.234, part: "4" }), "测试_P4_00-00-01-234.png");
  assert.equal(Capture.filename({ title: "直播", live: true }, new Date(2026,3,7,5,4,3,2)),
    "直播_2026-04-07_05-04-03-002.png");
});

test("标题不能引入路径，换行、保留设备名和超长标题安全处理", () => {
  for (const title of ["../X\\..\\test:C", "...", "CON.txt", "NUL.png", "\n?", "🟠".repeat(100)]) {
    const name = Capture.filename({ title, part: "../../" });
    assert.doesNotMatch(name, /[\\/:*?"<>|\n]|^\.|^CON\.|^NUL\./i);
    assert.ok(name.length < 110);
    assert.ok(name.isWellFormed());
  }
});

test("快捷键忽略输入、组合输入、长按、其他修饰键和禁用状态", () => {
  const hit = { code: "KeyX", shiftKey: true, composedPath: () => [] };
  assert.ok(Capture.matchesKey(hit, "KeyX"));
  assert.ok(!Capture.matchesKey(hit, "off"));
  for (const property of ["isComposing", "repeat", "ctrlKey", "altKey", "metaKey", "defaultPrevented"]) {
    assert.ok(!Capture.matchesKey({ ...hit, [property]: true }, "KeyX"));
  }
  assert.ok(!Capture.matchesKey({ ...hit, composedPath: () => [{ isContentEditable: true }] }, "KeyX"));
  assert.equal(Capture.settings({ shortcut: "KeyA", subtitles: "true" }).shortcut, "KeyX");
  assert.equal(Capture.settings({ subtitles: "true" }).subtitles, false);
});

test("自选目录重名时保留原文件，只有流关闭成功才完成", async () => {
  const names = new Set(["photo.png", "photo (1).png"]);
  let finished = false;
  const folder = {
    async getFileHandle(name, options) {
      if (names.has(name)) return {};
      if (!options?.create) throw { name: "NotFoundError" };
      names.add(name);
      return { createWritable: async () => ({ write: async () => {}, close: async () => { finished = true; } }) };
    },
  };
  assert.equal(await Directory.write(folder, "photo.png", "data"), "photo (2).png");
  assert.equal(names.size, 3);
  assert.ok(finished);
});
