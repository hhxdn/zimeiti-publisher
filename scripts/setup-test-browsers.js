#!/usr/bin/env node
"use strict";

/**
 * 把测试用的浏览器装进项目里（不依赖开发机是否装了 Chrome）。
 *
 * 产物：.cache/browsers/chrome-<平台>/chrome.exe（已在 .gitignore，不提交）
 * 来源：Chrome for Testing 官方清单，下载优先走 npmmirror 镜像，失败回落 Google。
 *
 * 用法：
 *   node scripts/setup-test-browsers.js            # 缺则下载，已就绪直接退出
 *   node scripts/setup-test-browsers.js --force    # 强制重新下载
 *   CHROME_VERSION=159.0.8154.112 node scripts/setup-test-browsers.js
 *
 * 说明：puppeteer-core 与 playwright 两套测试都复用这一个内置 Chromium，
 * 因此只需要装一次；playwright 通过 executablePath 指向它即可。
 */

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const REPO_ROOT = path.resolve(__dirname, "..");
const BROWSERS_ROOT = path.join(REPO_ROOT, ".cache", "browsers");
const DOWNLOAD_ROOT = path.join(REPO_ROOT, ".cache", "downloads");

const MIRROR_BASE = "https://cdn.npmmirror.com/binaries/chrome-for-testing";
const OFFICIAL_BASE = "https://storage.googleapis.com/chrome-for-testing-public";
const VERSIONS_URL =
  "https://googlechromelabs.github.io/chrome-for-testing/last-known-good-versions-with-downloads.json";

function platformKey() {
  if (process.platform === "win32") return process.arch === "ia32" ? "win32" : "win64";
  if (process.platform === "darwin") return process.arch === "arm64" ? "mac-arm64" : "mac-x64";
  return "linux64";
}

function exists(p) {
  try {
    return fs.existsSync(p);
  } catch (_) {
    return false;
  }
}

function bundledExe(version) {
  const dir = path.join(BROWSERS_ROOT, `chrome-${platformKey()}`);
  const names =
    process.platform === "win32"
      ? ["chrome.exe"]
      : process.platform === "darwin"
      ? [path.join("chrome-mac-arm64", "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing"),
         path.join("chrome-mac-x64", "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing"),
         "chrome"]
      : ["chrome", "chrome-linux64/chrome"];
  for (const name of names) {
    const full = path.join(dir, name);
    if (exists(full)) return full;
  }
  // 兼容解压后多一层目录的情况
  if (!exists(dir)) return "";
  for (const entry of fs.readdirSync(dir)) {
    const nested = path.join(dir, entry);
    if (!fs.statSync(nested).isDirectory()) continue;
    for (const name of names) {
      const full = path.join(nested, name);
      if (exists(full)) return full;
    }
  }
  return "";
}

function fetchJson(url) {
  const out = execFileSync("curl", ["-sSL", "--max-time", "30", url], { encoding: "utf8" });
  return JSON.parse(out);
}

function resolveVersion() {
  if (process.env.CHROME_VERSION) return process.env.CHROME_VERSION.trim();
  try {
    const data = fetchJson(VERSIONS_URL);
    return data.channels.Stable.version;
  } catch (err) {
    throw new Error(`读取 Chrome for Testing 版本清单失败：${err.message}`);
  }
}

function download(url, dest, maxTimeSec, retries) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  try {
    execFileSync(
      "curl",
      [
        "-L", "--retry", String(retries), "--retry-delay", "2", "--connect-timeout", "20",
        // 镜像偶发限速到几十 KB/s 或连上后一字节不动：低于 50KB/s 持续 60s 即判定失败
        "--speed-limit", "51200", "--speed-time", "60",
        // 注意 --max-time 是「每次重试」的时限，所以首轮镜像要把 retries 压到 0，
        // 否则 300s × (1+retries) 会让安装看起来像卡死
        "--max-time", String(maxTimeSec), "-o", dest, url,
      ],
      { stdio: "inherit" }
    );
  } catch (err) {
    if (exists(dest)) fs.rmSync(dest, { force: true });
    throw err;
  }
}

function extract(zipPath, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  if (process.platform === "win32") {
    execFileSync(
      "powershell",
      ["-NoProfile", "-Command", `Expand-Archive -LiteralPath '${zipPath}' -DestinationPath '${outDir}' -Force`],
      { stdio: "inherit" }
    );
  } else {
    execFileSync("unzip", ["-q", "-o", zipPath, "-d", outDir], { stdio: "inherit" });
  }
}

function main() {
  const force = process.argv.includes("--force");
  const platform = platformKey();

  if (!force) {
    const ready = bundledExe();
    if (ready) {
      console.log(`内置浏览器已就绪：${ready}`);
      return;
    }
  }

  const version = resolveVersion();
  const fileName = `chrome-${platform}.zip`;
  const targetDir = path.join(BROWSERS_ROOT, `chrome-${platform}`);
  const zipPath = path.join(DOWNLOAD_ROOT, `chrome-${platform}-${version}.zip`);

  console.log(`准备下载 Chrome for Testing ${version}（${platform}）…`);
  const mirrorUrl = `${MIRROR_BASE}/${version}/${platform}/${fileName}`;
  const officialUrl = `${OFFICIAL_BASE}/${version}/${platform}/${fileName}`;
  try {
    download(mirrorUrl, zipPath, 300, 0);
  } catch (err) {
    console.log(`镜像下载失败（${err.message.split("\n")[0]}），回退官方源…`);
    download(officialUrl, zipPath, 1800, 3);
  }

  if (exists(targetDir)) fs.rmSync(targetDir, { recursive: true, force: true });
  console.log(`解压到 ${targetDir} …`);
  extract(zipPath, BROWSERS_ROOT);
  fs.rmSync(zipPath, { force: true });

  const ready = bundledExe();
  if (!ready) throw new Error("解压后仍未找到浏览器可执行文件，请检查压缩包结构");
  console.log(`完成：${ready}`);
}

try {
  main();
} catch (err) {
  console.error(`内置浏览器安装失败：${err.message}`);
  process.exit(1);
}
