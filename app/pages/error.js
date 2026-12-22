// Error page script. Area: tabs-navigation. Contract: ../ARCHITECTURE.md 14.4. No preload, no IPC.
// Query params are untrusted (the failed URL comes from the web): textContent only; follow only http(s) URLs.
'use strict';
(() => {
  const platform = navigator.userAgentData?.platform === 'Windows' || /^Win/.test(navigator.platform) ? 'win32' : '';
  const shortcut = text => window.EpochShortcuts.display(text, platform);
  const hint = document.getElementById('hint');
  hint.textContent = shortcut(hint.textContent);
  const q = new URLSearchParams(location.search);
  const kind = ['offline', 'dns', 'cert', 'crash', 'failed', 'insecure', 'file'].includes(q.get('kind')) ? q.get('kind') : 'failed';
  const code = Number(q.get('code')) || 0;
  let url = null;
  try { url = new URL((q.get('url') || '').slice(0, 32768)); } catch {}
  const web = !!url && (url.protocol === 'http:' || url.protocol === 'https:');
  const host = web ? url.host : 'This page';
  let name = 'this file'; // kind=file: a local file that is gone (-6), or of a type no page shows
  try { if (url?.protocol === 'file:') name = decodeURIComponent(url.pathname.split('/').pop()) || name; } catch {}

  const NET = { '-2': 'FAILED', '-7': 'TIMED_OUT', '-100': 'CONNECTION_CLOSED', '-101': 'CONNECTION_RESET',
    '-102': 'CONNECTION_REFUSED', '-104': 'CONNECTION_FAILED', '-105': 'NAME_NOT_RESOLVED', '-106': 'INTERNET_DISCONNECTED',
    '-109': 'ADDRESS_UNREACHABLE', '-118': 'CONNECTION_TIMED_OUT', '-137': 'NAME_RESOLUTION_FAILED',
    '-200': 'CERT_COMMON_NAME_INVALID', '-201': 'CERT_DATE_INVALID', '-202': 'CERT_AUTHORITY_INVALID', '-207': 'CERT_INVALID',
    '-310': 'TOO_MANY_REDIRECTS', '-324': 'EMPTY_RESPONSE' };
  const mono = () => {
    const s = document.createElement('span');
    s.className = 'mono';
    s.textContent = NET[code] ? 'ERR_' + NET[code] : 'Error ' + code;
    return s;
  };
  const COPY = {
    offline: ["You're offline", ['Check your connection']],
    dns: [`Cannot find ${host}`, ['Check the address']],
    cert: ["This connection isn't private", [`${host}'s certificate can't be trusted (`, mono(), ')']],
    crash: ['This tab crashed', [shortcut('Reload to try again (⌘R)')]],
    failed: [`${host} didn't load`, [mono()]],
    file: code === -6 ? [`Cannot find ${name}`, ['It may have been moved or deleted']] : [`Cannot open ${name}`, ['Epoch cannot show this type of file']],
    insecure: ["This site doesn't support a secure connection", [host]] // 69: HTTPS-only's upgrade failed
  };
  const [what, where] = COPY[kind];
  document.title = what;
  document.getElementById('what').textContent = what;
  document.getElementById('where').append(...where); // strings become text nodes
  if (kind === 'crash') document.getElementById('hint').hidden = true; // the line above already says it

  // try again: only to an http(s) URL, and never for a certificate error (no "proceed anyway")
  const retry = document.getElementById('retry');
  if (kind === 'crash') retry.textContent = 'Reload';
  if (web && kind !== 'cert' && kind !== 'insecure') { retry.href = url.href; retry.hidden = false; }
  // 69: Continue and Back are links back to this page that main catches (token + a real click or key): no IPC here
  if (kind === 'insecure') {
    const action = (name, always) => location.href.split('?')[0] + '?action=' + name + '&token=' + encodeURIComponent(q.get('token') || '') + (always ? '&always=1' : '');
    const go = document.getElementById('insecureBack'), cont = document.getElementById('insecureContinue'), always = document.getElementById('insecureAlways');
    go.hidden = cont.hidden = always.parentElement.hidden = false;
    go.href = action('back');
    const sync = () => { cont.href = action('continue', always.checked); };
    always.addEventListener('change', sync); sync();
    document.getElementById('hint').hidden = true;
  }
  // tabs.js drops the blank entry of the failed URL right after this page commits (not for a crash), but the page's
  // history.length keeps counting it until the next load: on a fresh navigation, count one less
  const nav = performance.getEntriesByType('navigation')[0];
  const length = history.length - (kind !== 'crash' && (!nav || nav.type === 'navigate') ? 1 : 0);
  const back = document.getElementById('back');
  if (length >= 2 && kind !== 'insecure') { back.hidden = false; back.addEventListener('click', () => history.back()); }

  // a 9x9 dot-matrix glyph per kind: '#' lit, '*' accent, '.' a faint dot
  const G = {
    offline: ['.........', '..#####..', '.#.....#.', '#..###..#', '..#...#..', '.........', '....*....', '.........', '.........'],
    dns: ['...###...', '..#...#..', '......#..', '.....#...', '....#....', '....#....', '.........', '....*....', '.........'],
    cert: ['...###...', '..#...#..', '..#...#..', '.#######.', '.#######.', '.###*###.', '.###*###.', '.#######.', '.........'],
    crash: ['....#....', '....#....', '....#....', '....#....', '....#....', '.........', '....*....', '.........', '.........'],
    insecure: ['...###...', '..#...#..', '......#..', '.#######.', '.#######.', '.###*###.', '.###*###.', '.#######.', '.........'],
    file: ['.#####...', '.#...##..', '.#...###.', '.#.....#.', '.#..*..#.', '.#.....#.', '.#.....#.', '.#######.', '.........'],
    failed: ['#.......#', '.#.....#.', '..#...#..', '...#.#...', '....*....', '...#.#...', '..#...#..', '.#.....#.', '#.......#']
  };
  const svg = document.getElementById('glyph'), NS = 'http://www.w3.org/2000/svg';
  G[kind].forEach((row, y) => [...row].forEach((ch, x) => {
    const c = document.createElementNS(NS, 'circle');
    c.setAttribute('cx', String(x * 10 + 5));
    c.setAttribute('cy', String(y * 10 + 5));
    c.setAttribute('r', '2.6');
    if (ch !== '.') c.setAttribute('class', ch === '*' ? 'hot' : 'on');
    svg.append(c);
  }));
})();
