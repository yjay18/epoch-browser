// Fast Node-only documentation gate; every failure-rule test mutates only an in-memory fixture.
'use strict';
const assert = require('node:assert/strict');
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
    ['ARCHITECTURE.md', '# Decisions\n## 1. Start\n## 75. Integration\n## 75. Polish\n'],
    ['../AGENTS.md', 'Commit as the configured identity with plain messages.\nAsk before pushing.\n'],
    ['../CLAUDE.md', '@AGENTS.md\n'], ['a.js', '// Responsibility A.\n'],
    ['package.json', JSON.stringify({ scripts: { check: 'node a.js', 'docs:generate': 'node generate.js' } })],
    ['docs/catalog.json', JSON.stringify(c)],
    ['docs/index.md', '# Router\n[Catalog](catalog.json)\n[One](areas/one.md)\n[Two][second]\n[second]: areas/two.md\n[History](decisions/index.md)\n'],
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
  fails('double owner', (f, c) => c.areas.two.files.push('a.js'), 'Multiple area entries: a.js');
  fails('duplicate same owner', (f, c) => c.areas.one.files.push('a.js'), 'Multiple area entries: a.js');
  fails('deleted entry', f => f.delete('a.js'), 'Missing catalog file: a.js');
  fails('entry outside coverage', (f, c) => { f.set('vendor/x.js', ''); c.areas.one.files.push('vendor/x.js'); }, 'outside source coverage');
  fails('section sign citation in code', f => f.set('a.js', '// ' + '§' + '999'), 'unresolved decision');
  fails('legacy citation in code', f => f.set('a.js', '// ARCHITECTURE.md ' + '999'), 'unresolved decision');
  fails('legacy section list', f => f.set('a.js', '// ARCHITECTURE.md (sections 1, ' + '999)'), 'unresolved decision');
  fails('citation in docs', f => f.set('docs/index.md', f.get('docs/index.md') + '§' + '999'), 'unresolved decision');
  fails('orphan doc', f => f.set('docs/orphan.md', '# Orphan\n'), 'Unreachable doc');
  fails('missing file link', f => f.set('docs/index.md', '[Gone](gone.md)'), 'broken link');
  fails('missing anchor', f => f.set('docs/index.md', '[Gone](areas/one.md#absent)'), 'broken anchor');
  fails('missing reference link', f => f.set('docs/index.md', '[Gone][absent]'), 'missing-reference');
  fails('trailing blank instruction lines', f => f.set('../AGENTS.md', f.get('../AGENTS.md') + '\n'.repeat(81)), 'exceeds 80');
  fails('instruction length', f => f.set('../AGENTS.md', f.get('../AGENTS.md') + '\nx'.repeat(81)), 'exceeds 80');
  fails('commit attribution rule', f => f.set('../AGENTS.md', 'Ask before pushing.'), 'commit attribution and push rules');
  fails('push rule', f => f.set('../AGENTS.md', 'Commit as the configured identity with plain messages.'), 'commit attribution and push rules');
  fails('Claude routing', f => f.set('../CLAUDE.md', '@AGENTS.md\nExtra'), 'exactly @AGENTS.md');
  fails('nonexistent shorthand script', f => f.set('docs/index.md', 'npm start'), 'unknown npm script start');
  fails('nonexistent npm script', f => f.set('docs/index.md', 'npm run absent'), 'unknown npm script absent');
  fails('generated index drift', f => f.set('docs/decisions/index.md', '# Stale'), 'Generated docs stale');
  fails('generated file block drift', f => f.set('docs/areas/one.md', f.get('docs/areas/one.md').replace('Responsibility A.', 'Stale')), 'Generated docs stale');
  fails('header edit', f => f.set('a.js', '// New responsibility'), 'Generated docs stale');
  fails('missing block markers', f => f.set('docs/areas/one.md', '# No block'), 'generated file block');
  fails('missing section classification', (f, c) => delete c.sections[1], 'Missing decision metadata');
  fails('unknown override target', (f, c) => c.sections[1].edges = [{ kind: 'overrides', target: '999' }], 'Invalid decision edge');
  const { f, c } = fixture();
  f.set('vendor/unowned.js', '// Ignored'); f.set('a.js', '// §75 §75-integration §75-polish §1.2\n');
  const projected = new Map([...f, ...D.generate(f, c)]);
  assert.deepEqual(D.validate(projected, c), [], 'excluded vendor and legacy ambiguous citations stay valid');
  const index = projected.get('docs/decisions/index.md');
  assert.match(index, /amends \[§75-integration\]/); assert.match(index, /amended by \[§75-polish\]/);
  assert.deepEqual([...D.generate(projected, c)], [...D.generate(projected, c)], 'generation is deterministic');
  assert.equal(D.header('const x = 1;', 'a.js', 'Catalog summary.'), 'Catalog summary.');
  assert.equal(D.header('/* First responsibility. */\nconst x = 1;', 'a.js'), 'First responsibility.');
  assert.equal(D.header('<!-- Markup responsibility. -->\n<html>', 'a.html'), 'Markup responsibility.');
  assert.deepEqual(D.headings('# Same\n# Same\n').map(h => h.anchor), ['same', 'same-1']);
  return n;
}
try {
  const n = selftest(), files = D.readProject(), catalog = JSON.parse(files.get('docs/catalog.json'));
  const errors = D.validate(files, catalog);
  if (errors.length) {
    console.error(errors.join('\n') + '\nRun: cd app && npm run docs:generate'); process.exitCode = 1;
  } else console.log(`docs-drift ok (${n} in-memory failure tests)`);
} catch (e) {
  console.error(e.stack + '\nRun: cd app && npm run docs:generate'); process.exitCode = 1;
}
