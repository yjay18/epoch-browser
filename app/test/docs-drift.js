// Node-only docs regressions: in-memory mutations and disposable Git/symlink fixtures, never Electron.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { spawnSync } = require('node:child_process');
const D = require('../bin/generate-docs');
function fixture() {
  const c = {
    sourceRoots: ['.'], sourceExtensions: ['.js'], sourceFiles: ['package.json'],
    exclusions: [{ pattern: 'docs/**', reason: 'Docs' }, { pattern: 'vendor/**', reason: 'Vendor' }],
    areas: { one: { files: ['a.js', 'package.json'] }, two: { files: [] } },
    sections: { 1: { summary: 'Start', areas: ['one'] }, '75-integration': { summary: 'Integration', areas: ['one'] },
      '75-polish': { summary: 'Polish', areas: ['two'], edges: [{ kind: 'amends', target: '75-integration' }] } }
  };
  const f = new Map([
    ['ARCHITECTURE.md', '# Decisions\n## 1. Start\n### 1.2 Real subsection\n**1.2.3 Explicit identifier.**\n## 75. Wave 4 integration fixes and response guards\n## 75. Wave 4 screenshot polish\n'],
    ['../AGENTS.md', D.HARD_RULES.join('\n') + '\n'],
    ['../CLAUDE.md', '@AGENTS.md\n'], ['a.js', '// Responsibility A.\n'],
    ['package.json', JSON.stringify({ scripts: { check: 'node a.js', 'docs:generate': 'node generate.js' } })],
    ['docs/catalog.json', JSON.stringify(c)],
    ['docs/index.md', '# Router\n[Contract](../../AGENTS.md)\n[Catalog](catalog.json)\n[One](areas/one.md)\n[Two][second]\n[second]: areas/two.md\n[History](decisions/index.md)\n'],
    ...['workflow', 'testing', 'using-epoch', 'areas/ghost-viewer', 'areas/internal-pages-docs', 'areas/chat-agent'].map(f => [`docs/${f}.md`, '# Policy\n']),
    ...['one', 'two'].map(a => [`docs/areas/${a}.md`, `# ${a}\n\n${D.START}\n${D.END}\n`])
  ]);
  return { f: new Map([...f, ...D.generate(f, c)]), c };
}
function selftest() {
  const base = fixture(); assert.deepEqual(D.validate(base.f, base.c), []);
  let n = 0;
  function fails(label, change, expected) {
    const { f, c } = fixture(); change(f, c);
    assert.ok(D.validate(f, c).some(e => e.includes(expected)), label + ' must fail with ' + expected); n++;
  }
  fails('unclassified file', f => f.set('new.js', '// New'), 'Unclassified source: new.js');
  fails('new runtime skill instructions', (f, c) => {
    f.set('plugin-starters/skill-browsing/instructions.md', '# Original\n');
    c.areas.two.files.push('plugin-starters/skill-browsing/instructions.md', 'plugin-starters/skill-browsing/epoch-plugin.json');
    c.sourceFiles.push('plugin-starters/skill-browsing/epoch-plugin.json');
    f.set('plugin-starters/skill-browsing/guide.md', '# New runtime instructions\n');
    f.set('plugin-starters/skill-browsing/epoch-plugin.json', JSON.stringify({ entries: { skill: { instructions: 'guide.md' } } }));
  }, 'Unclassified source: plugin-starters/skill-browsing/guide.md');
  fails('double owner', (f, c) => c.areas.two.files.push('a.js'), 'Multiple area entries: a.js');
  fails('duplicate same owner', (f, c) => c.areas.one.files.push('a.js'), 'Multiple area entries: a.js');
  fails('deleted entry', f => f.delete('a.js'), 'Missing catalog file: a.js');
  fails('entry outside coverage', (f, c) => { f.set('vendor/x.js', ''); c.areas.one.files.push('vendor/x.js'); }, 'outside source coverage');
  fails('section sign citation in code', f => f.set('a.js', '// ' + '§' + '999'), 'unresolved decision');
  fails('legacy citation in code', f => f.set('a.js', '// ARCHITECTURE.md ' + '999'), 'unresolved decision');
  fails('legacy section list', f => f.set('a.js', '// ARCHITECTURE.md (sections 1, ' + '999)'), 'unresolved decision');
  fails('citation in docs', f => f.set('docs/index.md', f.get('docs/index.md') + '§' + '999'), 'unresolved decision');
  fails('nonexistent subsection', f => f.set('a.js', '// §' + '1.999'), 'unresolved decision');
  fails('nonexistent nested subsection', f => f.set('a.js', '// ARCHITECTURE.md ' + '1.2.999'), 'unresolved decision');
  fails('fenced subsection identifier', f => { f.set('ARCHITECTURE.md', f.get('ARCHITECTURE.md') + '\n```md\n### 1.999 Example\n**1.998 Example.**\n```\n'); f.set('a.js', '// §' + '1.998'); }, 'unresolved decision');
  fails('duplicate decision', f => f.set('ARCHITECTURE.md', f.get('ARCHITECTURE.md') + '\n## 1. Unrelated\n'), 'decision key: 1');
  fails('third legacy 75', f => f.set('ARCHITECTURE.md', f.get('ARCHITECTURE.md') + '\n## 75. Unrelated\n'), 'decision key: 75');
  fails('a new section out of order', f => f.set('ARCHITECTURE.md', f.get('ARCHITECTURE.md') + '\n## 181. Later\n## 180. Earlier\n'), 'append new sections at the end'); // §177
  fails('repeated legacy 75', f => f.set('ARCHITECTURE.md', f.get('ARCHITECTURE.md') + '\n## 75. Wave 4 screenshot polish\n'), 'decision key: 75-polish');
  fails('orphan doc', f => f.set('docs/orphan.md', '# Orphan\n'), 'Unreachable doc');
  fails('missing file link', f => f.set('docs/index.md', '[Gone](gone.md)'), 'broken link');
  fails('missing anchor', f => f.set('docs/index.md', '[Gone](areas/one.md#absent)'), 'broken anchor');
  for (const fence of ['```', '~~~~']) {
    fails('fenced heading ' + fence, f => f.set('docs/index.md', `${fence}sh\n# Example only\n${fence}\n[Policy](#example-only)`), 'broken anchor');
    fails('fenced HTML anchor ' + fence, f => f.set('docs/index.md', `${fence}html\n<a id="example-only"></a>\n${fence}\n[Policy](#example-only)`), 'broken anchor');
    fails('fenced links cannot reach docs ' + fence, f => {
      f.set('docs/orphan.md', '# Orphan\n');
      f.set('docs/index.md', f.get('docs/index.md') + `\n${fence}md\n[Orphan](orphan.md)\n${fence}\n`);
    }, 'Unreachable doc: docs/orphan.md');
  }
  fails('inline code cannot reach docs', f => {
    f.set('docs/orphan.md', '# Orphan\n');
    f.set('docs/index.md', f.get('docs/index.md') + '\n`[Orphan](orphan.md)`\n');
  }, 'Unreachable doc: docs/orphan.md');
  fails('missing reference link', f => f.set('docs/index.md', '[Gone][absent]'), 'missing-reference');
  fails('trailing blank instruction lines', f => f.set('../AGENTS.md', f.get('../AGENTS.md') + '\n'.repeat(81)), 'exceeds 80');
  fails('instruction length', f => f.set('../AGENTS.md', f.get('../AGENTS.md') + '\nx'.repeat(81)), 'exceeds 80');
  for (const rule of D.HARD_RULES) fails('deleted root rule: ' + rule, f => f.set('../AGENTS.md', f.get('../AGENTS.md').replace(rule + '\n', '')), 'must retain rule: ' + rule);
  fails('fenced root rules', f => f.set('../AGENTS.md', '```md\n' + f.get('../AGENTS.md') + '```\n'), 'must retain rule');
  fails('Claude routing', f => f.set('../CLAUDE.md', '@AGENTS.md\nExtra'), 'exactly @AGENTS.md');
  fails('nonexistent shorthand script', f => f.set('docs/index.md', 'npm start'), 'unknown npm script start');
  fails('nonexistent npm script', f => f.set('docs/index.md', 'npm run absent'), 'unknown npm script absent');
  fails('nonexistent Node file', f => f.set('docs/index.md', '`node test/absent.js`'), 'missing Node command file test/absent.js');
  fails('nonexistent quoted Node file', f => f.set('docs/index.md', 'node --test "./test/absent.js"'), 'missing Node command file ./test/absent.js');
  fails('generated index drift', f => f.set('docs/decisions/index.md', '# Stale'), 'Generated docs stale');
  fails('generated file block drift', f => f.set('docs/areas/one.md', f.get('docs/areas/one.md').replace('Responsibility A.', 'Stale')), 'Generated docs stale');
  fails('header edit', f => f.set('a.js', '// New responsibility'), 'Generated docs stale');
  fails('missing block markers', f => f.set('docs/areas/one.md', '# No block'), 'generated file block');
  fails('missing section classification', (f, c) => delete c.sections[1], 'Missing decision metadata');
  fails('unknown override target', (f, c) => c.sections[1].edges = [{ kind: 'overrides', target: '999' }], 'Invalid decision edge');
  const { f, c } = fixture();
  f.set('vendor/unowned.js', '// Ignored'); f.set('a.js', '// §75 §75-integration §75-polish ' + '§' + '1.2 ' + '§' + '1.2.3\n');
  f.set('docs/index.md', f.get('docs/index.md') + '\n`node ./a.js`\nnode --test "a.js"\nnode app/a.js\nnode /absolute/example.js\n');
  const projected = new Map([...f, ...D.generate(f, c)]);
  assert.deepEqual(D.validate(projected, c), [], 'excluded vendor and legacy ambiguous citations stay valid');
  const index = projected.get('docs/decisions/index.md');
  assert.match(index, /amends \[§75-integration\]/); assert.match(index, /amended by \[§75-polish\]/);
  assert.deepEqual([...D.generate(projected, c)], [...D.generate(projected, c)], 'generation is deterministic');
  assert.equal(D.header('const x = 1;', 'a.js', 'Catalog summary.'), 'Catalog summary.');
  assert.equal(D.header('/* First responsibility. */\nconst x = 1;', 'a.js'), 'First responsibility.');
  assert.equal(D.header('<!-- Markup responsibility. -->\n<html>', 'a.html'), 'Markup responsibility.');
  assert.equal(D.header('// First responsibility. Area: tests. Contract: x\nconst x = 1;', 'a.js'), 'First responsibility.');
  for (const summary of ['// See [architecture](ARCHITECTURE.md)', '// See <a href="ARCHITECTURE.md">architecture</a> & `code` | *text*']) {
    const { f, c } = fixture(); f.set('a.js', summary + '\n');
    const output = new Map([...f, ...D.generate(f, c)]);
    assert.deepEqual(D.validate(output, c), [], 'copied source summaries must remain plain text');
    assert.deepEqual(D.links(output.get('docs/areas/one.md')), ['../../a.js', '../../package.json']);
    assert.ok(output.get('docs/areas/one.md').includes(summary.includes('<a') ? '&#60;a href=&#34;' : '&#91;architecture&#93;'));
  }
  for (const code of [
    '```md\n[Example](./my-notes.md)\n[ref]: missing.md\n<a href="missing.md">HTML</a>\n```',
    '~~~~md\n[Example][absent]\n~~~~',
    '`[Example](./my-notes.md)`',
    '``[Example](./my-notes.md) ` [Example][absent]``',
    '`multiline\n[Example](./my-notes.md)\ncode`'
  ]) {
    const { f, c } = fixture();
    f.set('docs/using-epoch.md', '# Examples\n' + code + '\n');
    assert.deepEqual(D.validate(f, c), [], 'code examples do not create links');
    assert.deepEqual(D.links(code + '\n[Real](real.md)'), ['real.md'], 'real links beside code stay visible');
  }
  assert.deepEqual(D.links('`unmatched [Real](real.md)'), ['real.md'], 'unmatched backticks are text');
  assert.deepEqual(D.headings('# Same\n# Same\n').map(h => h.anchor), ['same', 'same-1']);
  assert.deepEqual(D.headings('```sh\n# Same\n```\n# Same\n').map(h => h.anchor), ['same']);
  assert.deepEqual(D.headings('~~~~md\n# Hidden\n~~~\n# Still hidden\n~~~~\n# Visible').map(h => h.anchor), ['visible']);
  assert.throws(() => D.generate(new Map([...f, ['ARCHITECTURE.md', f.get('ARCHITECTURE.md') + '\n## 1. Reused\n']]), c), /decision key: 1/);
  return n;
}
function diskTests() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-docs-test-')), app = path.join(root, 'app');
  const external = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-docs-external-'));
  const { f, c } = fixture();
  const write = (file, text) => { const target = path.join(app, file); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, text); };
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) delete env[key];
  const run = (cmd, args) => spawnSync(cmd, args, { cwd: root, env, encoding: 'utf8' });
  const git = (...args) => { const r = run('git', args); assert.equal(r.status, 0, r.stderr); };
  let n = 0;
  const hook = () => { n++; return run('/bin/sh', ['.githooks/pre-commit']); };
  try {
    c.areas.one.files.push('bin/generate-docs.js');
    f.set('bin/generate-docs.js', fs.readFileSync(path.join(__dirname, '../bin/generate-docs.js'), 'utf8'));
    f.set('docs/catalog.json', JSON.stringify(c));
    for (const [file, text] of new Map([...f, ...D.generate(f, c)])) write(file, text);
    write('../.githooks/pre-commit', fs.readFileSync(path.join(__dirname, '../../.githooks/pre-commit'), 'utf8'));
    c.exclusions.push({ pattern: 'node_modules/**', scan: false });
    write('docs/catalog.json', JSON.stringify(c));
    fs.symlinkSync('/nonexistent-docs-dependencies', path.join(app, 'node_modules'));
    assert.doesNotThrow(() => D.readProject(app), 'explicit dependency link is skipped');
    n++;
    fs.mkdirSync(path.join(app, 'pages'));
    fs.symlinkSync('../a.js', path.join(app, 'pages/unclassified-link.js'));
    assert.throws(() => D.readProject(app), /Unsupported source symlink: pages\/unclassified-link.js/);
    n++;
    fs.unlinkSync(path.join(app, 'pages/unclassified-link.js'));
    fs.symlinkSync('pages', path.join(app, 'linked-pages'));
    assert.throws(() => D.readProject(app), /Unsupported source symlink: linked-pages/);
    n++;
    fs.unlinkSync(path.join(app, 'linked-pages'));
    fs.unlinkSync(path.join(app, 'node_modules'));
    git('init', '-q'); git('add', '--all');
    let r = hook(); assert.equal(r.status, 0, r.stdout + r.stderr);
    for (const name of ['AGENTS.md', 'CLAUDE.md']) {
      const target = path.join(root, name), outside = path.join(external, name);
      fs.writeFileSync(outside, f.get('../' + name));
      fs.unlinkSync(target); fs.mkdirSync(target);
      assert.throws(() => D.readProject(app), /Unsupported root instruction file/, 'directories must be rejected'); n++;
      fs.rmdirSync(target); fs.symlinkSync(path.join(external, 'missing'), target);
      assert.throws(() => D.readProject(app), /Unsupported root instruction file/, 'dangling links must be rejected'); n++;
      fs.unlinkSync(target); fs.symlinkSync(outside, target);
      git('add', name);
      // Repair only the working copy: the staged external link must still fail.
      fs.unlinkSync(target); fs.writeFileSync(target, f.get('../' + name));
      r = hook(); assert.notEqual(r.status, 0, 'staged external instruction symlink must fail: ' + name);
      assert.match(r.stderr, /Unsupported root instruction file/);
      git('add', name);
    }
    git('config', 'core.autocrlf', 'true');
    const checkout = path.join(external, 'crlf');
    git('checkout-index', '--all', '--prefix=' + checkout + '/');
    assert.equal(fs.readFileSync(path.join(checkout, 'CLAUDE.md'), 'utf8'), '@AGENTS.md\r\n');
    assert.match(fs.readFileSync(path.join(checkout, 'app/docs/decisions/index.md'), 'utf8'), /\r\n/);
    r = hook(); assert.equal(r.status, 0, 'CRLF checkout must validate without attributes: ' + r.stdout + r.stderr);
    write('../.gitattributes', fs.readFileSync(path.join(__dirname, '../../.gitattributes'), 'utf8'));
    git('add', '.gitattributes');
    const lfCheckout = path.join(external, 'lf');
    git('checkout-index', '--all', '--prefix=' + lfCheckout + '/');
    for (const file of ['AGENTS.md', 'CLAUDE.md', 'app/ARCHITECTURE.md', 'app/docs/decisions/index.md', 'app/docs/catalog.json']) {
      assert.ok(!fs.readFileSync(path.join(lfCheckout, file), 'utf8').includes('\r'), 'attributes enforce LF: ' + file);
    }
    r = run('git', ['check-attr', 'eol', '--', 'app/plugin-starters/skill-browsing/guide.md', 'app/build/RELEASING.md']);
    assert.equal(r.status, 0); assert.equal(r.stdout.trim().split('\n').filter(line => line.endsWith(': eol: lf')).length, 2); n++;
    r = hook(); assert.equal(r.status, 0, 'LF attributes must validate with autocrlf: ' + r.stdout + r.stderr);
    write('a.js', '// Staged new responsibility.\n'); git('add', 'app/a.js');
    let files = D.readProject(app);
    for (const [file, text] of D.generate(files, c)) write(file, text);
    r = hook(); assert.notEqual(r.status, 0, 'unstaged generated repair must not satisfy hook');
    assert.match(r.stderr, /Generated docs stale/);
    git('add', 'app/docs');
    write('docs/areas/one.md', '# Unstaged broken docs\n');
    r = hook(); assert.equal(r.status, 0, 'unstaged broken docs must not override a valid index: ' + r.stdout + r.stderr);
    // Metadata in the index, rather than its repaired working copy, must also be validated.
    const broken = structuredClone(c); delete broken.sections[1];
    write('docs/catalog.json', JSON.stringify(broken)); git('add', 'app/docs/catalog.json');
    write('docs/catalog.json', JSON.stringify(c));
    r = hook(); assert.notEqual(r.status, 0); assert.match(r.stderr, /Missing decision metadata/);
    git('add', 'app/docs/catalog.json');
    git('rm', '--cached', 'app/a.js');
    r = hook(); assert.notEqual(r.status, 0); assert.match(r.stderr, /Missing catalog file: a.js/);
    return n;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(external, { recursive: true, force: true });
  }
}
try {
  const n = selftest(), disk = diskTests(), files = D.readProject(), catalog = JSON.parse(files.get('docs/catalog.json'));
  const errors = D.validate(files, catalog);
  if (errors.length) {
    console.error(errors.join('\n') + '\nRun: cd app && npm run docs:generate'); process.exitCode = 1;
  } else console.log(`docs-drift ok (${n} in-memory failure tests; ${disk} disposable Git/symlink checks)`);
} catch (e) {
  console.error(e.stack + '\nRun: cd app && npm run docs:generate'); process.exitCode = 1;
}
