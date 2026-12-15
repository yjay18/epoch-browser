// Clean-room check (ARCHITECTURE.md 33.4): how much of Epoch's scriptlet code also appears in a reference JS file, by token
// n-gram overlap, per function pair. Works on any JS file; it only reads the files it is given (no network).
//   node test/similarity.js <reference.js> [ours.js = preload-page.js, whose scriptlets part holds them] [--n 5] [--top 15]
//   node test/similarity.js --selftest
// For each of our functions (and the reference's) it takes the token 5-grams twice: raw tokens, and with every identifier,
// string and number replaced by a placeholder (so renaming does not hide a copy). `ours` is the share of our function's
// n-grams found in the reference function, `jac` the Jaccard index; pairs sort by the larger of raw `ours` and normalized `jac`.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const KEYWORDS = new Set(('break case catch class const continue debugger default delete do else export extends finally for function if import in '
  + 'instanceof let new of return static super switch this throw try typeof var void while with yield async await null true false undefined').split(' '));

/** JS source -> tokens {t: text, k: 'id'|'kw'|'num'|'str'|'re'|'p', line}. Comments dropped; templates and regexes as one token. */
function tokenize(src) {
  const out = [];
  let i = 0, line = 1;
  const push = (t, k) => { out.push({ t, k, line }); };
  const regexOk = () => { const p = out[out.length - 1]; return !p || (p.k === 'p' && !/^[)\]}]$/.test(p.t)) || (p.k === 'kw' && !/^(this|super|null|true|false|undefined)$/.test(p.t)); };
  while (i < src.length) {
    const c = src[i];
    if (c === '\n') { line++; i++; continue; }
    if (/\s/.test(c)) { i++; continue; }
    if (src.startsWith('//', i)) { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (src.startsWith('/*', i)) { const e = src.indexOf('*/', i + 2), end = e < 0 ? src.length : e + 2; line += (src.slice(i, end).match(/\n/g) || []).length; i = end; continue; }
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1, depth = 0;
      while (j < src.length) {
        const d = src[j];
        if (d === '\\') { j += 2; continue; }
        if (c === '`' && d === '$' && src[j + 1] === '{') { depth++; j += 2; continue; }
        if (c === '`' && depth && d === '}') { depth--; j++; continue; }
        if (d === c && !depth) break;
        if (d === '\n' && c !== '`') break;
        j++;
      }
      const s = src.slice(i, j + 1); line += (s.match(/\n/g) || []).length; push(s, 'str'); i = j + 1; continue;
    }
    if (c === '/' && regexOk()) {
      let j = i + 1, cls = false;
      while (j < src.length && src[j] !== '\n') { const d = src[j]; if (d === '\\') { j += 2; continue; } if (d === '[') cls = true; else if (d === ']') cls = false; else if (d === '/' && !cls) break; j++; }
      if (src[j] === '/') { j++; while (/[a-z]/i.test(src[j] || '')) j++; push(src.slice(i, j), 're'); i = j; continue; }
    }
    const id = /^[A-Za-z_$À-￿][\w$À-￿]*/.exec(src.slice(i, i + 200));
    if (id) { push(id[0], KEYWORDS.has(id[0]) ? 'kw' : 'id'); i += id[0].length; continue; }
    const num = /^(0[xob][\da-f_]+|\d[\d_]*\.?\d*(e[+-]?\d+)?n?|\.\d+)/i.exec(src.slice(i, i + 50));
    if (num) { push(num[0], 'num'); i += num[0].length; continue; }
    const p = /^(>>>=|\.\.\.|===|!==|\*\*=|<<=|>>=|>>>|\?\?=|&&=|\|\|=|=>|==|!=|<=|>=|&&|\|\||\?\?|\?\.|\+\+|--|\+=|-=|\*=|\/=|%=|&=|\|=|\^=|<<|>>|\*\*|[{}()[\];,<>+\-*/%&|^!~?:=.@#])/.exec(src.slice(i, i + 4));
    push(p ? p[0] : c, 'p'); i += p ? p[0].length : 1;
  }
  return out;
}

/** Every function body in the tokens (declarations, expressions, methods, arrows with a block): {name, line, tokens}. */
function functions(tokens) {
  const close = new Map(), stack = [];
  tokens.forEach((x, i) => { if (x.t === '{' || x.t === '(' || x.t === '[') stack.push(i); else if (x.t === '}' || x.t === ')' || x.t === ']') { const o = stack.pop(); if (o !== undefined) close.set(o, i); } });
  const out = [];
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].t !== '{' || !close.has(i)) continue;
    const prev = tokens[i - 1];
    let name = null, start = i;
    if (prev && prev.t === '=>') { // arrow: name from `name = (…) =>` or `name: (…) =>`
      let j = i - 2;
      if (tokens[j] && tokens[j].t === ')') { const o = [...close].find(([, c]) => c === j); j = o ? o[0] - 1 : j - 1; } else j--;
      if (tokens[j] && tokens[j].t === 'async') j--;
      if (tokens[j] && /^(=|:)$/.test(tokens[j].t) && tokens[j - 1]) name = tokens[j - 1].t;
      start = j + 1;
    } else if (prev && prev.t === ')') { // function f(…) {, f(…) { (a method), but not if / for / while / switch / catch
      const o = [...close].find(([, c]) => c === i - 1);
      if (!o) continue;
      const before = tokens[o[0] - 1], b2 = tokens[o[0] - 2];
      if (!before) continue;
      if (before.t === 'function') name = '(anonymous)';
      else if (before.k === 'id' && b2 && b2.t === 'function') name = before.t;
      else if (before.k === 'id' && !/^(if|for|while|switch|catch|with)$/.test(before.t)) name = before.t;
      else continue;
      start = o[0] - 1;
    } else continue;
    out.push({ name: name || '(anonymous)', line: tokens[start] ? tokens[start].line : tokens[i].line, tokens: tokens.slice(start, close.get(i) + 1) });
  }
  return out;
}

const norm = x => x.k === 'id' ? 'I' : x.k === 'str' ? 'S' : x.k === 'num' ? 'N' : x.k === 're' ? 'R' : x.t;
const grams = (toks, n, f) => { const s = new Set(); for (let i = 0; i + n <= toks.length; i++) s.add(toks.slice(i, i + n).map(f).join('\u0001')); return s; };
const overlap = (a, b) => { let k = 0; for (const g of a) if (b.has(g)) k++; return { ours: a.size ? k / a.size : 0, jac: a.size + b.size - k ? k / (a.size + b.size - k) : 0 }; };

/** Compare two sources: the top function pairs by normalized overlap, and whole-file overlap. */
function compare(oursSrc, refSrc, { n = 5, top = 15, minTokens = 25 } = {}) {
  const ours = functions(tokenize(oursSrc)).filter(f => f.tokens.length >= minTokens);
  const ref = functions(tokenize(refSrc)).filter(f => f.tokens.length >= minTokens);
  const prep = f => ({ ...f, raw: grams(f.tokens, n, x => x.t), nrm: grams(f.tokens, n, norm) });
  const O = ours.map(prep), R = ref.map(prep), pairs = [];
  for (const a of O) for (const b of R) {
    const r = overlap(a.raw, b.raw), m = overlap(a.nrm, b.nrm);
    if (m.ours > 0) pairs.push({ ours: `${a.name}:${a.line}`, ref: `${b.name}:${b.line}`, tokens: [a.tokens.length, b.tokens.length], raw: r.ours, rawJac: r.jac, norm: m.ours, normJac: m.jac });
  }
  const score = p => Math.max(p.raw, p.normJac); // a verbatim copy (raw) or a renamed one of similar size (normJac)
  pairs.sort((x, y) => score(y) - score(x) || y.norm - x.norm);
  const all = s => tokenize(s);
  const file = { raw: overlap(grams(all(oursSrc), n, x => x.t), grams(all(refSrc), n, x => x.t)).ours, norm: overlap(grams(all(oursSrc), n, norm), grams(all(refSrc), n, norm)).ours };
  return { functions: [O.length, R.length], file, pairs: pairs.slice(0, top) };
}

module.exports = { tokenize, functions, compare };

if (require.main === module) {
  const argv = process.argv.slice(2), opt = k => { const i = argv.indexOf(k); return i >= 0 ? Number(argv.splice(i, 2)[1]) : undefined; };
  if (argv.includes('--selftest')) {
    const assert = require('node:assert'), me = fs.readFileSync(path.join(__dirname, '..', 'preload-page.js'), 'utf8');
    const t = tokenize('const a = /x\\/[/]y/g.test(`b${c}`) // z\n/* w */ x(1.5e3, "q")');
    assert.deepStrictEqual(t.map(x => x.k), ['kw', 'id', 'p', 're', 'p', 'id', 'p', 'str', 'p', 'id', 'p', 'num', 'p', 'str', 'p']);
    const fns = functions(tokenize('function f(a) { if (a) { return 1; } }\nconst g = (x) => { return x; };\nconst o = { m(y) { return y; } };')).map(f => f.name);
    assert.deepStrictEqual(fns, ['f', 'g', 'm'], fns.join());
    const self = compare(me, me);
    assert.ok(self.file.raw === 1 && self.pairs.length && self.pairs[0].raw === 1, 'a file matches itself');
    const renamed = me.replace(/\bK\b/g, 'Kit').replace(/\bsetConstant\b/g, 'setC');
    assert.ok(compare(me, renamed, { top: Infinity }).pairs.some(p => p.ours.startsWith('setConstant') && p.ref.startsWith('setC') && p.norm === 1), 'renaming does not hide a copy');
    const other = compare(me, 'function unrelated(a, b) { const out = []; for (const x of a) out.push(x * b); return out.reverse().join("-"); }', { minTokens: 10 });
    assert.ok(other.pairs.every(p => p.raw < 0.1 && p.norm < 0.5), JSON.stringify(other.pairs[0]));
    console.log('similarity self-check ok');
  } else {
    const n = opt('--n') || 5, top = opt('--top') || 15, [ref, mine = path.join(__dirname, '..', 'preload-page.js')] = argv;
    if (!ref) { console.error('usage: node test/similarity.js <reference.js> [ours.js] [--n 5] [--top 15]'); process.exit(2); }
    const src = fs.readFileSync(mine, 'utf8'), cut = src.indexOf('\nif (require.main === module)'); // our self-check is not shipped code
    const r = compare(cut > 0 ? src.slice(0, cut) : src, fs.readFileSync(ref, 'utf8'), { n, top });
    const pct = x => (x * 100).toFixed(1).padStart(5) + '%';
    console.log(`${path.basename(mine)} (${r.functions[0]} functions) vs ${path.basename(ref)} (${r.functions[1]} functions), ${n}-grams`);
    console.log(`whole file: ${pct(r.file.raw)} of our raw n-grams, ${pct(r.file.norm)} normalized`);
    console.log('   raw  norm  normJac  ours -> reference (tokens)');
    for (const p of r.pairs) console.log(`${pct(p.raw)} ${pct(p.norm)} ${pct(p.normJac)}  ${p.ours} -> ${p.ref} (${p.tokens.join('/')})`);
  }
}
