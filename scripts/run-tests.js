#!/usr/bin/env node
"use strict";

/**
 * 测试统一入口：读取 scripts/tests.json（测试脚本的唯一声明处），
 * package.json 不再逐条登记 test:*。
 *
 * 用法：
 *   node scripts/run-tests.js              跑全部测试
 *   node scripts/run-tests.js --list       列出全部测试（名称 + 文件 + 描述）
 *   node scripts/run-tests.js a b c        只跑指定测试（短名，如 cover-compat）
 *   node scripts/run-tests.js --fail-fast  任一失败立即中止（默认跑完再汇总）
 */

const { spawnSync } = require("child_process");
const path = require("path");
const { SKIP_CODE } = require("./lib/testBrowser");

const manifest = require("./tests.json");
const tests = manifest.tests;
const byName = new Map(tests.map((t) => [t.name, t]));

const args = process.argv.slice(2);
const failFast = args.includes("--fail-fast");

if (args.includes("--list")) {
  for (const t of tests) {
    console.log(
      `${t.name.padEnd(36)} ${t.file}${t.description ? `  — ${t.description}` : ""}`
    );
  }
  process.exit(0);
}

const names = args.filter((a) => !a.startsWith("--"));
let selected = tests;
if (names.length > 0) {
  selected = [];
  for (const n of names) {
    const t = byName.get(n) || byName.get(n.replace(/^test[:-]/, ""));
    if (!t) {
      console.error(`未知测试: ${n}（--list 查看全部）`);
      process.exit(2);
    }
    selected.push(t);
  }
}

const failures = [];
const skipped = [];
for (const t of selected) {
  console.log(`\n===== ${t.name} (${t.file}) =====`);
  const r = spawnSync(process.execPath, [path.join(__dirname, path.basename(t.file))], {
    stdio: "inherit",
    env: process.env,
  });
  // 退出码 77 = 缺可选依赖/本机环境（浏览器、抓包凭证）主动跳过，不算失败
  if (r.status === SKIP_CODE) {
    skipped.push(t.name);
    console.log(`--- 跳过：${t.name}（缺少可选依赖或本机环境，非失败）`);
    continue;
  }
  if (r.status !== 0) {
    failures.push(t.name);
    if (failFast) break;
  }
}

const passed = selected.length - failures.length - skipped.length;
console.log(
  `\n===== 汇总：${passed}/${selected.length} 通过${
    skipped.length > 0 ? `，${skipped.length} 跳过` : ""
  } =====`
);
if (skipped.length > 0) console.log(`跳过: ${skipped.join(", ")}`);
if (failures.length > 0) {
  console.error(`失败: ${failures.join(", ")}`);
  process.exit(1);
}
