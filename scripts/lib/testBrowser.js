/**
 * 测试用「内置浏览器」发现与跳过约定。
 *
 * 目标：测试环境自带浏览器，不依赖开发机是否装了 Chrome，也不依赖网络是否可达。
 * 查找顺序：
 *   1. 显式环境变量（BJH_TEST_CHROME 等）
 *   2. 项目内置 Chrome for Testing：.cache/browsers/<任意>/chrome.exe
 *   3. Playwright 自带 chromium（node_modules/.local-browsers 或 %LOCALAPPDATA%\ms-playwright）
 *   4. 系统安装的 Chrome / Edge
 * 全都找不到才打印 SKIP（退出码 77，不计失败）。
 *
 * 内置浏览器由 `yarn test:browsers`（scripts/setup-test-browsers.js）下载到 .cache/browsers。
 */

"use strict";

const fs = require("fs");
const path = require("path");

/** 跳过（非失败）约定的退出码：run-tests 汇总时计入「跳过」，不计失败 */
const SKIP_CODE = 77;

const REPO_ROOT = path.resolve(__dirname, "..", "..");
const BUNDLED_ROOT = path.join(REPO_ROOT, ".cache", "browsers");

const EXE_NAMES =
  process.platform === "win32"
    ? ["chrome.exe", "msedge.exe"]
    : process.platform === "darwin"
    ? ["Google Chrome", "Chromium", "chrome"]
    : ["chrome", "chromium", "google-chrome", "chromium-browser"];

/** 递归找可执行文件，限制深度避免扫爆 node_modules */
function findExecutable(root, exeNames, maxDepth = 3, depth = 0) {
  if (depth > maxDepth) return "";
  let entries;
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch (_) {
    return "";
  }
  for (const entry of entries) {
    const full = path.join(root, entry.name);
    if (entry.isFile() && exeNames.includes(entry.name)) return full;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const found = findExecutable(path.join(root, entry.name), exeNames, maxDepth, depth + 1);
    if (found) return found;
  }
  return "";
}

/** 项目内置的 Chrome for Testing（.cache/browsers） */
function resolveBundledChrome() {
  return findExecutable(BUNDLED_ROOT, EXE_NAMES);
}

/** Playwright 自带的 chromium（可能装在 node_modules 或用户缓存目录） */
function resolvePlaywrightChromium() {
  const roots = [
    path.join(REPO_ROOT, "node_modules", "playwright-core", ".local-browsers"),
    path.join(REPO_ROOT, "node_modules", "playwright", ".local-browsers"),
    process.env.PLAYWRIGHT_BROWSERS_PATH || "",
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "ms-playwright") : "",
    process.env.HOME ? path.join(process.env.HOME, ".cache", "ms-playwright") : "",
  ].filter(Boolean);
  for (const root of roots) {
    const found = findExecutable(root, EXE_NAMES, 4);
    if (found) return found;
  }
  return "";
}

function windowsSystemCandidates() {
  const roots = [
    process.env["ProgramFiles"],
    process.env["ProgramFiles(x86)"],
    process.env["LOCALAPPDATA"],
  ].filter(Boolean);
  const products = [
    ["Google", "Chrome", "Application", "chrome.exe"],
    ["Microsoft", "Edge", "Application", "msedge.exe"],
  ];
  const out = [];
  for (const root of roots) {
    for (const product of products) out.push(path.join(root, ...product));
  }
  return out;
}

function darwinSystemCandidates() {
  return [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  ];
}

function linuxSystemCandidates() {
  return [
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/snap/bin/chromium",
  ];
}

function systemCandidates() {
  if (process.platform === "win32") return windowsSystemCandidates();
  if (process.platform === "darwin") return darwinSystemCandidates();
  return linuxSystemCandidates();
}

/**
 * 解析可用的 Chromium 系浏览器可执行文件。
 * @param {string[]} [envNames] 优先读取的环境变量名（如 BJH_TEST_CHROME）
 * @param {{ preferBundled?: boolean }} [options] preferBundled=false 时先看系统浏览器
 * @returns {string} 可执行文件绝对路径，找不到返回空串
 */
function resolveChromePath(envNames = [], options = {}) {
  for (const name of envNames) {
    const value = process.env[name];
    if (value && fs.existsSync(value)) return value;
  }
  const system = () => {
    for (const candidate of systemCandidates()) {
      if (fs.existsSync(candidate)) return candidate;
    }
    return "";
  };
  if (options.preferBundled === false) return system() || resolveBundledChrome();
  return resolveBundledChrome() || resolvePlaywrightChromium() || system();
}

/** 可选外部工具 playwright：没装返回 null，不抛错 */
function resolvePlaywright() {
  try {
    return require("playwright");
  } catch (_) {
    return null;
  }
}

/** 打印 SKIP 原因并以跳过码退出（不计失败） */
function skip(reason) {
  console.log(`SKIP: ${reason}`);
  process.exit(SKIP_CODE);
}

module.exports = {
  SKIP_CODE,
  BUNDLED_ROOT,
  resolveChromePath,
  resolveBundledChrome,
  resolvePlaywright,
  resolvePlaywrightChromium,
  skip,
};
