#!/usr/bin/env node
"use strict";

/**
 * Gitee 组织/仓库改名后的地址三维清扫：本地 remote + 代码内链接 + 文档豁免。
 *
 * 用法：
 *   node gitee-url-sweep.js --old WangZhe168 --new hhxdn51888                      # 默认扫 + 只报 remote（dry-run）
 *   node gitee-url-sweep.js --old a --new b --roots <根1>,<根2> --dry              # 指定多个扫描根
 *   node gitee-url-sweep.js --old a --new b --apply                                # 改 remote 并逐仓 ls-remote 回验
 *   node gitee-url-sweep.js --old a --new b --apply --code                         # 连代码里硬编码的地址一起改
 *   node gitee-url-sweep.js ... --apply --code --include-docs                      # 连 docs/ 历史记录一起改（慎用）
 *
 * 注：--roots 省略时默认当前目录；在项目根直接跑即可。
 *
 * 规则：
 *   - 前缀一律按 `gitee.com/<old>/` 匹配（带结尾斜杠），避免 WangZhe168 误伤 WangZhe168_admin；
 *   - 默认只改 remote；--code 才改文件；docs 默认豁免（历史台账保留原值）；
 *   - --apply 之后逐个仓库 ls-remote 回验，失败会明确报出来，不会假装成功。
 *
 * 退出码：0 无残留 / 全部修好；1 改完仍有残留或回验失败；2 参数问题。
 */

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const argv = process.argv.slice(2);
const flag = (name, fallback = "") => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};
const has = (name) => argv.includes(`--${name}`);

const OLD = flag("old");
const NEW = flag("new");
const ROOTS_ARG = flag("roots");
const ROOTS = ROOTS_ARG
  ? ROOTS_ARG
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  : [process.cwd()];
const APPLY = has("apply");
const CODE = has("code");
const INCLUDE_DOCS = has("include-docs");
const MAX_DEPTH = Number(flag("depth", "4"));

if (!OLD || !NEW) {
  console.error("用法：node gitee-url-sweep.js --old <旧路径> --new <新路径> [--roots <根1>,<根2>] [--apply] [--code] [--include-docs]");
  process.exit(2);
}
if (OLD === NEW) {
  console.error("--old 与 --new 相同，没有意义");
  process.exit(2);
}

/** 匹配串：gitee.com/<old>/ 或 gitee.com/<old>（结尾处） */
const NEEDLE = `gitee.com/${OLD}/`;
const NEEDLE_TAIL = new RegExp(`gitee\\.com/${OLD.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`);

const CODE_EXT = /\.(js|mjs|cjs|ts|tsx|vue|json|ya?ml|sh|ps1|psm1|py|toml|ini|conf|env|md)$/i;
const DOC_HINT = /(^|[\\/])(docs?|documentation|changelog|CHANGELOG|待开发任务清单|改动台账)[^\\/]*$/i;

function sh(cwd, cmd, args) {
  return execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function findGitDirs(root, depth = 0, out = []) {
  if (depth > MAX_DEPTH) return out;
  let entries;
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch (_) {
    return out;
  }
  if (entries.some((e) => e.isDirectory() && e.name === ".git")) {
    out.push(root);
    return out; // 仓库内不再往下找嵌套仓库
  }
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    if (e.name === "node_modules" || e.name === ".cache" || e.name === ".git") continue;
    findGitDirs(path.join(root, e.name), depth + 1, out);
  }
  return out;
}

function show(p) {
  for (const root of ROOTS) {
    const abs = path.resolve(root);
    if (p.startsWith(abs)) return path.basename(abs) + '/' + path.relative(abs, p).split(path.sep).join('/');
  }
  return p;
}

const remoteHits = [];
const codeHits = [];
const docSkipped = [];
const repos = [];

for (const root of ROOTS) {
  for (const repo of findGitDirs(path.resolve(root))) {
    repos.push(repo);

    // 1) remote
    let remotes = [];
    try {
      remotes = sh(repo, "git", ["remote"]).split(/\r?\n/).filter(Boolean);
    } catch (_) {}
    for (const r of remotes) {
      let url = "";
      try {
        url = sh(repo, "git", ["remote", "get-url", r]);
      } catch (_) {}
      if (url.includes(NEEDLE) || NEEDLE_TAIL.test(url)) {
        remoteHits.push({ repo, remote: r, from: url, to: url.split(NEEDLE).join(`gitee.com/${NEW}/`) });
      }
    }

    // 2) 代码（只扫 git 已跟踪文件，天然尊重 .gitignore）
    if (!CODE) continue;
    let tracked = "";
    try {
      tracked = sh(repo, "git", ["ls-files"]);
    } catch (_) {}
    for (const rel of tracked.split(/\r?\n/).filter(Boolean)) {
      if (!CODE_EXT.test(rel)) continue;
      const abs = path.join(repo, rel);
      let text;
      try {
        text = fs.readFileSync(abs, "utf8");
      } catch (_) {
        continue;
      }
      if (!text.includes(NEEDLE)) continue;
      const isDoc = DOC_HINT.test(rel) || /\.md$/i.test(rel);
      if (isDoc && !INCLUDE_DOCS) {
        docSkipped.push({ repo, file: rel });
        continue;
      }
      const lines = text.split(/\r?\n/);
      const hits = [];
      lines.forEach((line, i) => {
        if (line.includes(NEEDLE)) hits.push({ line: i + 1, text: line.trim().slice(0, 160) });
      });
      codeHits.push({ repo, file: rel, abs, hits, next: text.split(NEEDLE).join(`gitee.com/${NEW}/`) });
    }
  }
}

// 报告
console.log(`扫描根：${ROOTS.join(" , ")}（找到 ${repos.length} 个 git 仓库）`);
for (const h of remoteHits) {
  console.log(`[remote] ${show(h.repo)} (${h.remote})`);
  console.log(`         ${h.from}\n      →  ${h.to}`);
}
for (const h of codeHits) {
  console.log(`[code]   ${show(path.join(h.repo, h.file))}`);
  for (const c of h.hits) console.log(`          L${c.line}: ${c.text}`);
}
for (const d of docSkipped) {
  console.log(`[skip]   ${show(path.join(d.repo, d.file))}（文档/历史记录，--include-docs 才改）`);
}
console.log(`\n汇总：remote ${remoteHits.length} 处，代码 ${codeHits.length} 个文件，文档豁免 ${docSkipped.length} 个文件`);

if (!APPLY) {
  console.log("\n（dry-run）加 --apply 改 remote，再加 --code 改文件。");
  process.exit(0);
}

// 执行
let changedRemote = 0;
let changedFiles = 0;
for (const h of remoteHits) {
  sh(h.repo, "git", ["remote", "set-url", h.remote, h.to]);
  changedRemote++;
}
for (const h of codeHits) {
  fs.writeFileSync(h.abs, h.next, "utf8");
  changedFiles++;
}
console.log(`\n已改：remote ${changedRemote} 处，文件 ${changedFiles} 个`);

// 回验
let bad = 0;
for (const repo of repos) {
  const rel = show(repo);
  try {
    const out = sh(repo, "git", ["ls-remote", "origin", "HEAD"]);
    console.log(`  OK   ${rel}  ${out.split(/\s+/)[0]}`);
  } catch (err) {
    bad++;
    const msg = String(err.stderr || err.message).split(/\r?\n/).filter(Boolean).slice(-1)[0] || "未知错误";
    console.log(`  FAIL ${rel}  ${msg}`);
  }
}

const residual = [];
for (const repo of repos) {
  let urls = "";
  try {
    urls = sh(repo, "git", ["remote", "-v"]);
  } catch (_) {}
  if (urls.includes(NEEDLE)) residual.push(`${show(repo)} 的 remote 仍含旧前缀`);
}
if (residual.length) {
  console.log("\n仍有残留：");
  for (const r of residual) console.log(`  - ${r}`);
}

process.exit(bad || residual.length ? 1 : 0);
