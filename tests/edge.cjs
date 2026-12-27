// 在临时配置中侧载本地扩展。模拟站点只用本地生成的图像，无需登录或联网。
const { chromium } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const assert = require("node:assert/strict");

const fixture = `<!doctype html>
<style>
  body { margin:0; background:#111; color:white; }
  .bpx-player-video-area { position:relative; width:960px; height:540px; }
  video { width:100%; height:100%; object-fit:contain; }
  .bpx-player-control-bottom {
    position:absolute; inset:auto 0 0; height:44px; display:flex;
    justify-content:space-between; align-items:center; padding:0 20px;
  }
  .bpx-player-control-bottom-right { display:flex; gap:25px; }
  .bili-danmaku-x-dm { position:absolute; top:36px; left:80px; font:32px sans-serif; color:red; }
  .bili-subtitle-x-subtitle-panel-text { position:absolute; bottom:80px; left:90px; font:28px sans-serif; }
</style>
<h1 class="video-title">示例/标题</h1>
<div class="bpx-player-video-area">
  <video muted autoplay playsinline></video>
  <div class="bili-danmaku-x-dm">ABCDE</div>
  <span class="bili-subtitle-x-subtitle-panel-text">字幕 ABC</span>
  <div class="bpx-player-control-bottom">
    <div class="bpx-player-control-bottom-left">播放</div>
    <div class="bpx-player-control-bottom-center"><input></div>
    <div class="bpx-player-control-bottom-right">
      <div class="bpx-player-ctrl-quality">1080P 高清</div>
      <div>倍速</div>
    </div>
  </div>
</div>
<script>
  const source = document.createElement("canvas");
  source.width = 1280;
  source.height = 720;
  const video = document.querySelector("video");
  video.srcObject = source.captureStream(10);
  const ctx = source.getContext("2d");
  setInterval(() => {
    ctx.fillStyle = "#1264b0";
    ctx.fillRect(0, 0, source.width, source.height);
  }, 100);
  window.beforeInjection = document.querySelector(".bpx-player-ctrl-quality").getBoundingClientRect().x;
</script>`;

async function launch() {
  const extension = path.resolve(__dirname, "..");
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "bc-edge-"));
  const downloads = path.join(profile, "images");
  fs.mkdirSync(downloads);
  fs.mkdirSync(path.join(profile, "Default"));
  fs.writeFileSync(path.join(profile, "Default", "Preferences"), JSON.stringify({
    download: { default_directory: downloads, prompt_for_download: false },
  }));
  const context = await chromium.launchPersistentContext(profile, {
    channel: "msedge", headless: true,
    viewport: { width: 1400, height: 960 },
    args: ["--disable-extensions-except=" + extension, "--load-extension=" + extension,
      "--mute-audio", "--disable-background-networking", "--no-first-run"],
  });
  // Playwright 默认接管下载并把文件名改为 GUID。保留 Edge 自己的文件命名规则。
  const session = await context.newCDPSession(context.pages()[0]);
  await session.send("Browser.setDownloadBehavior", { behavior: "default" });
  const close = async () => {
    await context.close();
    if (path.dirname(profile) === path.resolve(os.tmpdir()) && path.basename(profile).startsWith("bc-edge-")) {
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  };
  return { context, downloads, close };
}

async function test() {
  const { context, downloads, close } = await launch();
  const folder = path.join(downloads, "BilibiliCapture");
  const files = () => fs.existsSync(folder) ? fs.readdirSync(folder).filter(f => f.endsWith(".png")) : [];
  try {
    context.setDefaultTimeout(8000);
    await context.route("**/*", route => {
      if (route.request().url().startsWith("chrome-extension://")) return route.continue();
      if (route.request().url().startsWith("https://www.bilibili.com/video/")) {
        return route.fulfill({ contentType: "text/html; charset=utf-8", body: fixture });
      }
      return route.abort();
    });
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
    const page = await context.newPage();
    await page.goto("https://www.bilibili.com/video/BVfixture?p=2");
    await page.waitForFunction(() => document.querySelector("video").readyState >= 2);
    const camera = page.locator(".bc-capture");
    await camera.waitFor();
    const captureButton = camera.getByRole("button", { name: "截图" });
    const tip = camera.locator('[role="tooltip"]');
    assert.equal(await captureButton.textContent(), "");
    assert.equal(await captureButton.locator("svg").count(), 1);
    assert.equal(await camera.getAttribute("title"), null);
    assert.equal(await captureButton.getAttribute("title"), null);
    assert.equal(await tip.isVisible(), false);
    await camera.hover();
    await tip.waitFor({ state: "visible" });
    assert.equal(await tip.textContent(), "截图 (Shift + X)");
    assert.equal(await captureButton.getAttribute("aria-keyshortcuts"), "Shift+X");
    const tipBox = await tip.boundingBox();
    const cameraBox = await camera.boundingBox();
    assert.ok(tipBox.y + tipBox.height < cameraBox.y);
    assert.ok(Math.abs(tipBox.x + tipBox.width / 2 - cameraBox.x - cameraBox.width / 2) < 1);
    await page.mouse.move(20, 20);
    await tip.waitFor({ state: "hidden" });
    const x = await page.locator(".bpx-player-ctrl-quality").evaluate(el => el.getBoundingClientRect().x);
    assert.equal(x, await page.evaluate(() => window.beforeInjection));
    async function checkInline() {
      await page.waitForFunction(() => {
        const host = document.querySelector(".bc-capture");
        return host?.nextElementSibling?.matches(".bpx-player-ctrl-quality:not([hidden]),.text-only");
      });
      assert.equal(await camera.count(), 1);
      const result = await camera.evaluate(host => {
        const quality = host.nextElementSibling.getBoundingClientRect();
        const rect = host.getBoundingClientRect();
        const input = document.querySelector("input").getBoundingClientRect();
        const mid = quality.y + quality.height / 2;
        return {
          sameRow: rect.top <= mid && rect.bottom >= mid,
          beforeQuality: rect.right <= quality.left && quality.left - rect.right < 36,
          clearsInput: rect.left >= input.right,
          clickable: document.elementFromPoint(rect.x + rect.width / 2, mid) === host,
        };
      });
      assert.deepEqual(result, {sameRow:true, beforeQuality:true, clearsInput:true, clickable:true});
    }
    await checkInline();
    // 模拟全屏时输入框紧贴清晰度的情况，绝不能遮挡原控件。
    const center = page.locator(".bpx-player-control-bottom-center");
    await center.evaluate(el => el.style.flex = "1");
    await page.locator("input").evaluate(el => el.style.width = "99%");
    await checkInline();
    assert.equal(await page.locator(".bpx-player-ctrl-quality").evaluate(el => el.getBoundingClientRect().x), x);

    const read = async count => {
      const limit = Date.now() + 6000;
      while (files().length < count && Date.now() < limit) await page.waitForTimeout(100);
      assert.equal(files().length, count, "PNG in " + folder);
      const file = files().map(f => path.join(folder, f)).sort((a,b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
      const png = fs.readFileSync(file);
      assert.equal(png.readUInt32BE(16), 1280);
      assert.equal(png.readUInt32BE(20), 720);
      assert.match(path.basename(file), /^示例_标题_P2_/);
      return page.evaluate(async base64 => {
        const image = new Image();
        image.src = "data:image/png;base64," + base64;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = 1280;
        canvas.height = 720;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(image, 0, 0);
        const data = ctx.getImageData(0, 0, 1280, 720).data;
        let red = 0, white = 0;
        for (let i = 0; i < data.length; i+=4) {
          if (data[i] > 200 && data[i+1] < 80) red++;
          if (data[i] > 210 && data[i+1] > 210) white++;
        }
        return [red > 20, white > 20];
      }, png.toString("base64"));
    };

    await camera.click();
    await page.locator("#bc-feedback").waitFor();
    assert.deepEqual(await read(1), [false, false]);
    await center.evaluate(el => el.style.removeProperty("flex"));
    await checkInline();
    // 部分页面同时保留不可见的旧控件，以及只有文字的新清晰度入口。
    await page.locator(".bpx-player-ctrl-quality").evaluate(el => {
      const old = el.cloneNode(true);
      old.hidden = true;
      el.before(old);
      el.className = "text-only";
    });
    await checkInline();
    await camera.click({ trial: true });
    assert.equal(await camera.count(), 1);
    assert.equal(await page.locator("video").evaluate(v => v.paused), false);
    await page.locator("input").focus();
    await page.keyboard.press("Shift+x");
    await page.waitForTimeout(300);
    assert.equal(files().length, 1);
    await page.locator("input").evaluate(el => el.blur());
    await page.locator("video").evaluate(v => v.pause());
    await page.keyboard.press("Shift+x");
    assert.deepEqual(await read(2), [false, false]);
    assert.equal(await page.locator("video").evaluate(v => v.paused), true);

    const popup = await context.newPage();
    await popup.goto(new URL("popup.html", worker.url()).href);
    await popup.locator("#danmaku").check();
    await popup.locator("#shortcut").selectOption("off");
    await page.waitForFunction(() => document.querySelector(".bc-capture").shadowRoot
      .querySelector('[role="tooltip"]').textContent === "截图");
    assert.equal(await captureButton.getAttribute("aria-keyshortcuts"), null);
    await popup.locator("#shortcut").selectOption("KeyV");
    await page.bringToFront();
    await camera.hover();
    await tip.waitFor({ state: "visible" });
    assert.equal(await tip.textContent(), "截图 (Shift + V)");
    await page.mouse.move(20, 20);
    await tip.waitFor({ state: "hidden" });
    await page.keyboard.press("Shift+x");
    await page.waitForTimeout(250);
    assert.equal(files().length, 2);
    await page.keyboard.press("Shift+v");
    assert.deepEqual(await read(3), [true, false]);
    await popup.locator("#subtitles").check();
    await page.bringToFront();
    await page.waitForTimeout(150);
    await page.evaluate(() => {
      const bar = document.querySelector(".bpx-player-control-bottom");
      const clone = bar.cloneNode(true);
      bar.replaceWith(clone);
    });
    await camera.waitFor();
    await checkInline();
    await camera.click();
    assert.deepEqual(await read(4), [true, true]);
    await popup.locator("#danmaku").uncheck();
    await page.bringToFront();
    await page.waitForTimeout(150);
    await page.keyboard.press("Shift+v");
    assert.deepEqual(await read(5), [false, true]);

    // 用临时配置的源私有文件系统验证自定义目录句柄、重复保存和恢复默认。
    await popup.evaluate(async () => {
      const folder = await navigator.storage.getDirectory();
      await Directory.set(folder);
    });
    for (let i=0;i<2;i++) {
      await page.keyboard.press("Shift+v");
      await popup.waitForFunction(async n => {
        const names = [];
        for await (const [name, entry] of (await Directory.get()).entries()) {
          if ((await entry.getFile()).size) names.push(name);
        }
        return names.length === n;
      }, i+1);
    }
    assert.equal(files().length, 5);
    await popup.goto(new URL("folder.html", worker.url()).href);
    await popup.locator("#reset").click();
    await popup.locator("#status").waitFor();
    assert.equal(await popup.evaluate(() => Directory.get()), undefined);

    // 细节丰富的 4K 画面，防止小尺寸纯色样例掩盖大图传输或下载问题。
    await page.bringToFront();
    await page.evaluate(async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 3840;
      canvas.height = 2160;
      const ctx = canvas.getContext("2d");
      const frame = ctx.createImageData(canvas.width, canvas.height);
      for (let i = 0; i < frame.data.length; i += 4) {
        const pixel = i / 4;
        frame.data[i] = (pixel * 41) % 256;
        frame.data[i + 1] = (pixel * 13) % 253;
        frame.data[i + 2] = Math.floor(Math.random() * 256);
        frame.data[i + 3] = 255;
      }
      const v = document.querySelector("video");
      v.srcObject = canvas.captureStream(1);
      ctx.putImageData(frame, 0, 0);
      await v.play();
    });
    await page.waitForFunction(() => document.querySelector("video").videoWidth === 3840);
    const previous = new Set(files());
    await camera.click();
    const timeout = Date.now() + 15000;
    while (files().length === previous.size && Date.now() < timeout) await page.waitForTimeout(150);
    const name = files().find(f => !previous.has(f));
    assert.ok(name, "missing 4K PNG");
    const png = fs.readFileSync(path.join(folder, name));
    assert.equal(png.readUInt32BE(16), 3840);
    assert.equal(png.readUInt32BE(20), 2160);
    console.log("PASS: layout, PNG pixels, playback, typing, shortcuts, layers, player replacement, folders, 4K (" + png.length + " bytes).");
  } finally {
    await close();
  }
}

module.exports = { launch };
if (require.main === module) test().catch(error => { console.error(error); process.exitCode = 1; });
