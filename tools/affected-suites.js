#!/usr/bin/env node
'use strict';
/* affected-suites.js — which tools/check-all.sh stages cover the files you changed, and (--run) run them.
 *
 *   node tools/affected-suites.js                      the files changed since this branch began (committed, staged,
 *                                                      not yet added, and new files git does not ignore)
 *   node tools/affected-suites.js --base <rev>         the files changed since <rev> (git diff --name-only <rev>)
 *   node tools/affected-suites.js build/app/26d-tap.js ...   these files (functions: their change since the base)
 *   ... --run                                          and run those stages through check-all's own runner, four at
 *                                                      a time, with its canary: check-all.sh --keep-going on a copy
 *                                                      of it holding only these stages
 *   ... --names                                        stage names only, one a line
 *   ... --allow-empty                                  accept that no stage covers the change, or that a changed function of build/
 *                                                      is named by no stage that runs code (otherwise NOT CHECKED, exit 3)
 *
 * A stage covers a changed file when:
 *   - the stage runs that file, or a tests/ module the stage's file requires (at any depth: tests/harness.js and so on);
 *   - the stage's file names the changed file (its name with the extension, or a require of it);
 *   - the stage's file names a function the change touched: for a .js file under build/, every function whose body or
 *     definition holds a changed line, before or after the change (the base's copy and the working tree's);
 *   - or a fixed rule says so: anything under build/ or Web/ is checked by the joined sources, the shipped files and
 *     smoke; build/wallet by the wallet's type check, build/app by the app's; build/markup.html and build/app by the
 *     render snapshots and render parity; a Swift file by FoxyTests (simulator), and by the native Swift tests when
 *     tools/nativetests/Package.swift names it or it is in a folder the package compiles.
 * Generated files (Web/foxy-wallet.js, build/foxy-app.js, Web/index.html, build/foxy-render.js, the snapshots and the
 * part READMEs) are matched through their sources, not by name: almost every suite names foxy-wallet.js.
 *
 * Before a builder reports done: `node tools/affected-suites.js --base <the commit the branch began at> --run`, and
 * every stage it lists passes (BRIEF-COMMON.md). It never replaces the full check-all the working session runs.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const CHECK_ALL = path.join(ROOT, 'tools', 'check-all.sh');

const git = (args, opts = {}) => execFileSync('git', args, Object.assign({ cwd: ROOT, encoding: 'utf8', maxBuffer: 256 << 20, stdio: ['ignore', 'pipe', 'ignore'] }, opts));
const tryGit = (args) => { try { return git(args); } catch (e) { return null; } };
const read = (rel) => { try { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); } catch (e) { return null; } };

/* ---- the stages of check-all.sh -------------------------------------------------------------------------------- */
/* every `check "NAME" LINES COMMAND...` between the runner and the end of the run, the mint-codes loop expanded */
function stagesOf(text) {
  const body = text.slice(text.indexOf('# ---- the stages:'), text.indexOf('# ---- the end of the run ----'));
  const lines = body.split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const loop = /^\s*for (\w+) in ([^;]+); do\s*$/.exec(lines[i]);
    if (loop) {
      let j = i + 1;
      const inner = [];
      while (j < lines.length && !/^\s*done\s*$/.test(lines[j])) inner.push(lines[j++]);
      for (const v of loop[2].trim().split(/\s+/)) {
        for (const l of inner) add(l.split('$' + loop[1]).join(v));
      }
      i = j;
      continue;
    }
    add(lines[i]);
  }
  function add(line) {
    const m = /^\s*check "([^"]+)"\s+(\d+)\s+(.+?)\s*$/.exec(line);
    if (!m) return;
    const cmd = m[3];
    const files = cmd.split(/\s+/).filter((t) => /^(tests|tools)\/[\w./-]+\.(js|py|sh)$/.test(t));
    // the type checks: their configuration and declarations
    if (/-p tests\/types\/tsconfig\.app\.json/.test(cmd)) files.push('tests/types/tsconfig.app.json', 'tests/types/app.d.ts');
    else if (/-p tests\/types( |$)/.test(cmd)) files.push('tests/types/tsconfig.json', 'tests/types/globals.d.ts');
    // the card runner starts its suites by name (tests/<suite>.js), so each part's suites are its files too
    if (/tests\/flashcard-3\d-runs\.js\b/.test(cmd)) {
      const card = cardList();
      const part = /FOXY_RUNS_PART=(\d+)\/(\d+)/.exec(cmd);
      const names = part ? (card.parts(Number(part[2]))[Number(part[1]) - 1] || []) : card.RUN;
      names.forEach((n) => files.push('tests/' + n + '.js'));
    }
    out.push({ name: m[1], lines: Number(m[2]), cmd, files, line: line.trim() });
  }
  return out;
}

/* the card runner's list and its parts (tests/flashcard-30-runs.js), read, not run */
let cardCache = null;
function cardList() {
  if (!cardCache) {
    try { cardCache = require(path.join(ROOT, 'tests', 'flashcard-30-runs.js')); } catch (e) { cardCache = { RUN: [], parts: () => [] }; }
  }
  return cardCache;
}

/* the tests/ modules a file requires, at any depth (./harness, ./page-store, ...) */
const reqCache = new Map();
function requiresOf(rel, seen = new Set()) {
  if (seen.has(rel)) return seen;
  seen.add(rel);
  const text = read(rel);
  if (!text || !rel.endsWith('.js')) return seen;
  const re = /require\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g;
  let m;
  while ((m = re.exec(text))) {
    let to = path.posix.normalize(path.posix.join(path.posix.dirname(rel), m[1]));
    if (!/\.(js|json)$/.test(to)) to += '.js';
    if (fs.existsSync(path.join(ROOT, to))) requiresOf(to, seen);
  }
  return seen;
}
function depsOf(rel) {
  if (!reqCache.has(rel)) reqCache.set(rel, requiresOf(rel));
  return reqCache.get(rel);
}

/* ---- the change -------------------------------------------------------------------------------------------------- */
/* Where the branch began: the oldest entry of its reflog (the commit `git worktree add -b` or `git checkout -b` made it at), when
 * that is still an ancestor of HEAD and not HEAD itself. A reflog expired, or a reset or rebase past that entry, fails those checks,
 * and the base is then HEAD's merge base with b30/final (the integrated tip) or main, and the output says so. */
function defaultBase() {
  const isAncestor = (a, b) => { try { execFileSync('git', ['merge-base', '--is-ancestor', a, b], { cwd: ROOT, stdio: 'ignore' }); return true; } catch (e) { return false; } };
  const head = (tryGit(['rev-parse', 'HEAD']) || '').trim();
  const cands = [];
  const branch = tryGit(['symbolic-ref', '--quiet', '--short', 'HEAD']);
  if (branch) {
    const log = tryGit(['reflog', 'show', '--format=%H', 'refs/heads/' + branch.trim()]);
    const all = log ? log.trim().split('\n').filter(Boolean) : [];
    const first = all[all.length - 1];
    if (first && first !== head && isAncestor(first, 'HEAD')) cands.push([first, 'where this branch began (its reflog)']);
  }
  for (const ref of ['b30/final', 'main']) {
    const mb = (tryGit(['merge-base', 'HEAD', ref]) || '').trim();
    if (mb && mb !== head) cands.push([mb, 'its merge base with ' + ref]);
  }
  if (!cands.length) return { base: 'HEAD', why: 'nothing older found: only what is not committed' };
  // the branch's own start where it can be read; otherwise the merge base, said loudly, since it may hold others' changes too
  return { base: cands[0][0], why: cands[0][1] + (cands[0][1].startsWith('its merge base') ? '; this branch\'s reflog could not say where it began, give --base' : '') };
}

const GENERATED = [/^Web\/foxy-wallet\.js$/, /^build\/foxy-app\.js$/, /^build\/foxy-render\.js$/, /^Web\/index\.html$/,
  /^tests\/snapshots\//, /^build\/.*README\.md$/, /^build\/wallet\/zz-build-stamp\.js$/];
const generated = (f) => GENERATED.some((re) => re.test(f));

const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'typeof', 'await', 'async', 'new',
  'constructor', 'else', 'with', 'super', 'then', 'resolve', 'reject', 'get', 'set', 'static']);
const DEF = [
  /^\s*(?:export\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(/,
  /^\s*(?:static\s+)?(?:async\s+)?\*?([A-Za-z_$][\w$]*)\s*\([^()]*(?:\([^()]*\)[^()]*)*\)\s*\{/,
  /^\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/,
  /^\s*(?:[A-Za-z_$][\w$]*\.)+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/,
  /^\s*([A-Za-z_$][\w$]*)\s*:\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*=>)/,
];
function defName(line) {
  for (const re of DEF) {
    const m = re.exec(line);
    if (m && !KEYWORDS.has(m[1])) return m[1];
  }
  return null;
}
const indent = (l) => /^\s*/.exec(l)[0].length;
/* the innermost named function each changed line is in (or defines), and a distinctive key a changed line sets
 * (`_onNameAgain: '...'`, `cardWriteMost: 3`: a key with a capital or a leading _ and six letters or more) */
/* a closure's holder: `goIn` (a `const goIn = (u2) => ...` inside fcAmountNext) → fcAmountNext, the named function around it, as far
 * out as there is one (re-review R6: no test can name a closure, so it is covered through the method that holds it) */
const HOLDER = new Map();
function enclosing(lines, at) {
  const names = new Set();
  // the named functions around line `from` at less indent than `ind`, innermost first
  const around = (from, ind) => {
    const got = [];
    for (let k = from - 1; k >= 0; k--) {
      const l = lines[k];
      if (!l.trim() || indent(l) >= ind) continue;
      const n = defName(l);
      if (n) got.push(n);
      ind = indent(l); // an enclosing block: only what encloses it can be
    }
    return got;
  };
  const hold = (n, outer) => { if (outer.length) { const h = outer[outer.length - 1]; if (h !== n) { HOLDER.set(n, h); names.add(h); } } };
  for (const i of at) {
    const here = lines[i];
    if (here === undefined || !here.trim()) continue;
    const own = defName(here);
    if (own) { names.add(own); hold(own, around(i, indent(here))); continue; }
    const key = /^\s*['"]?([A-Za-z_$][\w$]*)['"]?\s*:/.exec(here);
    if (key && key[1].length >= 6 && /^_|[A-Z]/.test(key[1])) names.add(key[1]);
    const chain = around(i, indent(here));
    if (chain.length) { names.add(chain[0]); hold(chain[0], chain.slice(1)); }
  }
  return names;
}
/* the functions a change to a .js file under build/ touched, on both sides of the change */
function changedFunctions(file, base) {
  if (!/^build\/.*\.js$/.test(file) || generated(file)) return [];
  const diff = tryGit(['diff', '-U0', base, '--', file]) || '';
  const now = (read(file) || '').split('\n');
  const was = (tryGit(['show', base + ':' + file]) || '').split('\n');
  const added = [], removed = [];
  let a = 0, b = 0;
  for (const l of diff.split('\n')) {
    const h = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(l);
    if (h) { a = Number(h[1]); b = Number(h[3]); continue; }
    if (l.startsWith('+++') || l.startsWith('---')) continue;
    if (l.startsWith('-')) removed.push(a++ - 1);
    else if (l.startsWith('+')) added.push(b++ - 1);
  }
  // a file git does not know yet: every line of it
  if (!diff && tryGit(['cat-file', '-e', base + ':' + file]) === null && now.length > 1) now.forEach((_, i) => added.push(i));
  return namesFromChange(file, now, was, added, removed);
}
/* the names a change touched: `added` lines of `now`, `removed` lines of `was` (0-based) */
function namesFromChange(file, now, was, added, removed) {
  const names = new Set([...enclosing(now, added), ...enclosing(was, removed)]);
  /* a changed line in no function (a constant, a table, a setting at the top of the file): the names it sets, and every
   * function in this part of the build (build/wallet or build/app, which are joined into one scope) that uses them */
  const set = new Set();
  for (const [lines, at] of [[now, added], [was, removed]]) {
    for (const i of at) {
      const l = lines[i];
      // (a comment line sets nothing)
      if (l === undefined || !l.trim() || /^\s*(\/\/|\/\*|\*)/.test(l) || enclosing(lines, [i]).size) continue;
      const re = /(?:^|[\s,;({])(?:var|let|const)?\s*([A-Za-z_$][\w$]*)\s*=(?![=>])/g;
      let m, any = false;
      while ((m = re.exec(l))) if (m[1].length >= 4 && !KEYWORDS.has(m[1])) { set.add(m[1]); any = true; }
      /* a row inside a table that spans lines (`dleq: '1a',` inside `var CARD_INS = { ... }`): the table's own name, from the line
       * above it that starts the statement holding it (re-review N5) */
      if (!any) {
        let ind = indent(l);
        for (let k = i - 1; k >= 0; k--) {
          const u = lines[k];
          if (!u.trim() || indent(u) >= ind) continue;
          const st = /^\s*(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=|^\s*([A-Za-z_$][\w$.]*)\s*=(?![=>])/.exec(u);
          if (st) { const nm = (st[1] || st[2]).split('.').pop(); if (nm.length >= 4 && !KEYWORDS.has(nm)) set.add(nm); break; }
          ind = indent(u);
        }
      }
    }
  }
  if (set.size) {
    const dir = path.posix.dirname(file);
    let parts = [];
    try { parts = fs.readdirSync(path.join(ROOT, dir)).filter((f) => f.endsWith('.js')).map((f) => dir + '/' + f); } catch (e) {}
    for (const c of set) {
      names.add(c);
      const use = new RegExp('(^|[^\\w$])' + c.replace(/\$/g, '\\$') + '([^\\w$]|$)');
      for (const f of parts) {
        const lines = (read(f) || '').split('\n');
        const at = [];
        lines.forEach((l, i) => { if (use.test(l)) at.push(i); });
        for (const n of enclosing(lines, at)) names.add(n);
      }
    }
  }
  return [...names].filter((n) => n.length >= 4).sort();
}

function changedFiles(base) {
  const d = tryGit(['diff', '--name-only', base]);
  if (d === null) throw new Error('git diff ' + base + ' failed: is ' + base + ' a commit here?');
  const untracked = tryGit(['ls-files', '--others', '--exclude-standard']) || '';
  return [...new Set((d + '\n' + untracked).split('\n').map((s) => s.trim()).filter(Boolean))].sort();
}

/* ---- the map ----------------------------------------------------------------------------------------------------- */
/* the stages that check build/ as a whole (that it joins, ships, packs, type-checks and renders): they run no function of it, so
 * they never count as a test of a changed function (re-review N4) */
/* what every money call of the wallet runs through (newWallet's guard, the records it reads, a view's routing): a change to one of
 * these is a change to every suite that loads the wallet (re-review R6), whatever names its tests do or do not say */
const CORE = new Set(['newWallet', 'moneyGuarded', 'recordOpen', 'recordIsOpen', 'mintOpen', 'noRecord', 'MONEY_CALLS', 'MINT_CALLS',
  'RECORD_HOLD_MOST_MS', 'baseOf', 'openList', 'live', 'recordsOn', 'watchReserved', 'watchLockedOutputs', 'outputsRecorder', 'swapGuard', 'onLabel']);
const loadsWallet = (st) => st.files.some((f) => depsOf(f).has('tests/harness.js') || /foxy-wallet\.js|Web\/index\.html/.test(read(f) || ''));
const GENERAL = ['joined sources', 'shipped files', 'smoke', 'types', 'app types', 'render parity', 'render snapshots', 'type-check finds'];
function affected(files, base, stages, fnsFor) {
  const why = new Map(); // stage name -> Set of reasons
  const say = (st, r) => { if (!why.has(st.name)) why.set(st.name, new Set()); why.get(st.name).add(r); };
  const byName = (n) => stages.filter((s) => s.name === n);
  const fnsOf = {};
  // a changed .js file of build/ with a function (or table) no behavioural stage names: { file: [names] } ('' where none was found)
  const untested = {};
  const pkg = read('tools/nativetests/Package.swift') || '';
  for (const file of files) {
    // fixed rules
    const rule = (names, r) => names.forEach((n) => byName(n).forEach((st) => say(st, r)));
    if (/^(build|Web)\//.test(file)) rule(['joined sources', 'shipped files', 'smoke'], 'build/ and Web/ files: the joins, the shipped files, smoke');
    if (/^build\/wallet\//.test(file)) rule(['types'], "the wallet's type check");
    if (/^build\/app\//.test(file)) rule(['app types', 'render parity', 'render snapshots'], "the app's type check and its screens");
    if (/^build\/(markup\.html|shell\/)/.test(file)) rule(['render parity', 'render snapshots'], 'the screens');
    if (/^tools\/check-all\.sh$/.test(file)) rule(['the runner itself'], 'the runner');
    const base_ = path.posix.basename(file);
    const noExt = base_.replace(/\.[^.]+$/, '');
    if (/\.swift$/.test(file)) {
      if (/^(Foxy|FoxyTests)\//.test(file)) rule(['FoxyTests (simulator)'], 'a Swift file of the app');
      if (pkg.includes('"' + base_ + '"') || /^(Foxy\/Keychain|tools\/nativetests)\//.test(file) || (/^FoxyTests\//.test(file) && pkg.includes(noExt))) {
        rule(['native Swift tests'], 'a Swift file the native package compiles');
      }
    }
    if (generated(file)) continue;
    const fns = (fnsFor && fnsFor[file]) || changedFunctions(file, base);
    if (fns.length) fnsOf[file] = fns;
    const tested = new Set();
    const fnRes = fns.map((n) => [n, new RegExp('(^|[^\\w$])' + n.replace(/\$/g, '\\$') + '([^\\w$]|$)')]);
    for (const st of stages) {
      for (const f of st.files) {
        if (f === file) say(st, 'runs ' + file);
        else if (depsOf(f).has(file)) say(st, 'requires ' + file);
        const text = read(f) || '';
        if (text.includes(base_) || new RegExp('require\\([\'"][./]*(?:[\\w-]+/)*' + noExt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[\'"]\\)').test(text)) {
          if (f !== file) say(st, f + ' names ' + base_);
        }
        for (const [n, re] of fnRes) if (re.test(text)) { say(st, f + ' names ' + n + '()'); if (!GENERAL.includes(st.name)) tested.add(n); }
      }
    }
    // a change to the wallet's core: every suite that loads the wallet
    const core = fns.filter((n) => CORE.has(n));
    if (core.length && /^build\/wallet\//.test(file)) stages.filter(loadsWallet).forEach((st) => say(st, 'every suite that loads the wallet: ' + core.join(', ') + ' runs under every money call'));
    if (/^build\/.*\.js$/.test(file)) {
      const left = fns.filter((n) => !tested.has(n) && !(HOLDER.has(n) && tested.has(HOLDER.get(n))) && !CORE.has(n));
      if (!fns.length) untested[file] = [''];
      else if (left.length) untested[file] = left;
    }
  }
  return { why, fnsOf, untested };
}

/* ---- run --------------------------------------------------------------------------------------------------------- */
/* a copy of check-all.sh with its runner, its canary and its end, and only these stages between, run --keep-going */
function runStages(chosen, text) {
  const head = text.slice(0, text.indexOf('# ---- the stages:'));
  const nativeAt = text.indexOf('native_tests() {');
  const lines = [];
  for (const st of chosen) {
    if (st.name === 'native Swift tests') {
      lines.push('check "native Swift tests" 1 swift test --package-path tools/nativetests');
    } else if (st.name === 'FoxyTests (simulator)') {
      lines.push('if [ -n "${FOXY_SIM_UDID:-}" ]; then', '  check "FoxyTests (simulator)" 4 env FOXY_ONLY="${FOXY_CHECK_CLASSES:-}" sh tools/unit-tests.sh',
        'else', "  skip \"FoxyTests (simulator)\" 'FOXY_SIM_UDID not set, FoxyTests not run'", 'fi');
    } else {
      lines.push(st.line);
    }
  }
  if (nativeAt < 0) throw new Error('check-all.sh has no native_tests stage to stand in for');
  const tail = text.slice(text.indexOf('# ---- the end of the run ----'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'foxy-affected-'));
  const script = path.join(dir, 'check-affected.sh');
  fs.writeFileSync(script, head + '# ---- the stages: the affected ones (tools/affected-suites.js) ----\n' + lines.join('\n') + '\n' + tail);
  const r = spawnSync('sh', [script, '--keep-going'], { cwd: ROOT, stdio: 'inherit', env: Object.assign({}, process.env, { FOXY_CHECK_ROOT: ROOT, FOXY_AFFECTED_RUN: '1' }) });
  fs.unlinkSync(script);
  fs.rmdirSync(dir);
  return r.status === null ? 1 : r.status;
}

/* ---- main -------------------------------------------------------------------------------------------------------- */
function main(argv) {
  let base = null, run = false, names = false, allowEmpty = false;
  const given = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--base') base = argv[++i];
    else if (a.startsWith('--base=')) base = a.slice(7);
    else if (a === '--run') run = true;
    else if (a === '--names') names = true;
    else if (a === '--allow-empty') allowEmpty = true;
    else if (a === '-h' || a === '--help') { console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(2, 28).join('\n')); return 0; }
    else if (a.startsWith('-')) { console.error('affected-suites: unknown option ' + a); return 2; }
    else given.push(a.replace(/^\.\//, ''));
  }
  let baseWhy = '--base';
  if (!base) { const d = defaultBase(); base = d.base; baseWhy = d.why; }
  const text = fs.readFileSync(CHECK_ALL, 'utf8');
  const stages = stagesOf(text);
  if (stages.length < 50) { console.error('affected-suites: read only ' + stages.length + ' stages from tools/check-all.sh; its markers moved?'); return 2; }
  const files = given.length ? given : changedFiles(base);
  // (FOXY_AFFECTED_FNS, JSON { file: [names] }: the changed names given rather than read from git, for tests/affected-suites.js)
  let fnsFor = null;
  try { fnsFor = process.env.FOXY_AFFECTED_FNS ? JSON.parse(process.env.FOXY_AFFECTED_FNS) : null; } catch (e) { fnsFor = null; }
  const { why, fnsOf, untested } = affected(files, base, stages, fnsFor);
  const chosen = stages.filter((s) => why.has(s.name));
  if (names) { chosen.forEach((s) => console.log(s.name)); }
  else {
    console.log('changed since ' + base.slice(0, 12) + ' (' + baseWhy + '): ' + files.length + ' file(s)');
    for (const f of files) console.log('  ' + f + (generated(f) ? '  (generated: read through its sources)' : '') + (fnsOf[f] ? '  functions: ' + fnsOf[f].join(', ') : ''));
    console.log('\n' + chosen.length + ' of ' + stages.length + ' check-all stage(s) cover them:');
    for (const s of chosen) {
      const r = [...why.get(s.name)];
      console.log('  ' + s.name + '  [' + s.cmd + ']\n      ' + r.slice(0, 4).join('; ') + (r.length > 4 ? '; and ' + (r.length - 4) + ' more' : ''));
    }
  }
  // a changed function of build/ that no behavioural stage names: the general checks do not run it (re-review N4)
  const gaps = Object.keys(untested);
  if (gaps.length && !allowEmpty) {
    console.log('\nNOT CHECKED: no stage that runs code names these changed parts of build/ (the joins, smoke, types and renders do not run them):');
    for (const f of gaps) console.log('  ' + f + ': ' + (untested[f][0] === '' ? '(no function or table found for the change)' : untested[f].join(', ')));
    console.log('Add a test that runs them, or give --allow-empty to accept this.');
    return 3;
  }
  // nothing covers the change: never read as a pass (the canary's lesson: "0 failures" having run nothing)
  if (!chosen.length && !allowEmpty) {
    console.log('\nNOT CHECKED: no check-all stage covers ' + (files.length ? 'these files' : 'anything: no file changed since ' + base.slice(0, 12)) + '. Run the suites you know cover them, or give --allow-empty to accept this.');
    return 3;
  }
  if (!run) return 0;
  // a stage --run starts that runs --run again would never end (tests/affected-suites.js names files it runs)
  if (process.env.FOXY_AFFECTED_RUN === '1') { console.error('affected-suites: --run inside --run refused'); return 2; }
  if (!chosen.length) { console.log('\nnothing to run: no stage covers these files (--allow-empty)'); return 0; }
  /* a suite that cannot run twice at once (tests/test-lock.js) waits here for a copy running elsewhere: said before the run, so a
   * long wait is not read as a stall */
  try {
    require(path.join(ROOT, 'tests', 'test-lock.js')).heldLocks().forEach((h) => {
      console.log('note: ' + h.name + ' is running elsewhere on this Mac (pid ' + h.pid + '): its stage waits for that copy to end');
    });
  } catch (e) { /* no lock module in this tree: nothing waits */ }
  console.log('\nrunning the ' + chosen.length + ' stage(s), and the canary, through check-all --keep-going');
  return runStages(chosen, text);
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { stagesOf, enclosing, defName, changedFunctions, namesFromChange, affected, depsOf };
