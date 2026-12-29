#!/usr/bin/env node
"use strict";

/**
 * 浏览器类测试「内置化」体检：找出还在依赖「本机装 Chrome」的测试脚本。
 *
 * 用法：
 *   node audit-test-browser-usage.js <项目根>          # 文本报告，有 BAD 退 1
 *   node audit-test-browser-usage.js <项目根> --json
 *
 * 判定口径（避免误报，先分类再判）：
 *   1) 脚本用 electron / spawn('electron') 跑自己的窗口 → OK_ELECTRON，不需要外部 Chrome
 *   2) 脚本 require puppeteer-core / puppeteer / playwright，或出现 executablePath →
 *        OK            已 require 公共模块（testBrowser）且有 skip 分支
 *        BAD_TOP_REQUIRE 顶部直接 require("playwright")（可选包，缺包整条崩）
 *        BAD_HARDCODE  写死 chrome.exe / .app 绝对路径
 *        BAD_NO_RESOLVE 依赖浏览器却没有统一解析，只能靠本机装 Chrome
 *   3) 其余文件（只在注释/文案里出现"chrome"）忽略
 */

const fs = require("fs");
const path = require("path");

const args = process.argv.slice(2);
const root = path.resolve(args.find((a) => !a.startsWith("--")) || ".");
const asJson = args.includes("--json");

const TEST_DIRS = ["scripts", "test", "tests", "e2e"];
const SKIP_FILES = new Set([
  "run-tests.js",
  "setup-test-browsers.js",
  "testBrowser.js",
  "audit-test-browser-usage.js", // 审自己的脚本会把自身的标签/示例字符串算成命中
]);

const STRONG = /require\(\s*["'](puppeteer-core|puppeteer|playwright)["']\s*\)|executablePath\s*[:=]/;
const ELECTRON_USE = /require\(\s*["']electron["']\s*\)|["']electron["']\s*[,)]|spawn\(\s*["']electron|ELECTRON_RUN_AS_NODE/;
const RESOLVE_HINTS = /require\(\s*["'][^"']*testBrowser["']\s*\)|resolveChromePath\s*\(/;
const SKIP_HINTS = /\bskip\(\s*["'`]|SKIP_CODE|exit\(\s*77\s*\)/;
const TOP_REQUIRE = /^\s*(?:const|let|var)\s+[^=\n]*=\s*require\(\s*["'](playwright|puppeteer)["']\s*\)/m;
const HARDCODE = /["'][A-Za-z]:[\\/][^"']*(chrome\.exe|msedge\.exe)["']|["']\/Applications\/(Google Chrome|Chromium)\.app/;

function walk(dir, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (_) {
    return out;
  }
  for (const e of entries) {
    if (e.name === "node_modules" || e.name === ".git" || e.name === ".cache") continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (e.isFile() && /\.(js|mjs|cjs|ts)$/.test(e.name)) out.push(full);
  }
  return out;
}

const files = [];
for (const d of TEST_DIRS) {
  const abs = path.join(root, d);
  if (fs.existsSync(abs)) walk(abs, files);
}

const results = [];
for (const file of files) {
  const base = path.basename(file);
  if (SKIP_FILES.has(base) || base.includes("testBrowser")) continue;
  const src = fs.readFileSync(file, "utf8");
  if (!STRONG.test(src)) continue;

  let code;
  if (ELECTRON_USE.test(src)) code = "OK_ELECTRON";
  else if (TOP_REQUIRE.test(src)) code = "BAD_TOP_REQUIRE";
  else if (HARDCODE.test(src)) code = "BAD_HARDCODE";
  else if (!RESOLVE_HINTS.test(src)) code = "BAD_NO_RESOLVE";
  else if (!SKIP_HINTS.test(src)) code = "BAD_NO_SKIP";
  else code = "OK";

  results.push({ file: path.relative(root, file).replace(/\\/g, "/"), code });
}

const bad = results.filter((r) => r.code.startsWith("BAD"));
const ok = results.filter((r) => r.code.startsWith("OK"));

if (asJson) {
  console.log(JSON.stringify({ scanned: files.length, matched: results.length, bad, ok, results }, null, 2));
} else {
  console.log(`扫描 ${files.length} 个脚本，命中 ${results.length} 个「用到浏览器」的文件`);
  for (const r of results.sort((a, b) => a.code.localeCompare(b.code))) {
    console.log(`  ${r.code.padEnd(16)} ${r.file}`);
  }
  console.log(`\n结论：OK=${ok.length}，BAD=${bad.length}`);
  if (bad.length) console.log("处理：按 electron-test-browser-bundled 的「逐脚本改造套路」接入 resolveChromePath + skip（缺环境退 77）。");
}

process.exit(bad.length ? 1 : 0);
