// The full-window reader. Text and recording choices are fetched once on open.
// The audio frames carry only the playing line and clock, never a search result list.
(function (root) {
  'use strict';
  const get = id => document.getElementById(id);
  const time = seconds => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
  const label = (...parts) => parts.filter(Boolean).join(' · ');
  const element = (tag, text) => {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  };

  // Keep the text as written, including punctuation, case, combining marks and
  // direction. Only wrap ranges we can actually match to timed words.
  function typeset(node, line) {
    const text = line.text, spans = [];
    let cursor = 0;
    for (const word of line.words) {
      const match = /[\p{L}\p{N}][\p{L}\p{M}\p{N}\u200c\u200d]*(?:['’][\p{L}\p{M}\p{N}\u200c\u200d]+)*/u.exec(text.slice(cursor));
      if (!match) break;
      const start = cursor + match.index;
      // Word-timed CJK lyrics often have no spaces between successive words.
      const piece = match[0].startsWith(word.text) ? match[0].slice(0, word.text.length) : match[0];
      if (start > cursor) node.append(text.slice(cursor, start));
      const span = element('span', piece);
      node.append(span);
      spans.push(span);
      cursor = start + piece.length;
    }
    node.append(text.slice(cursor));
    return spans;
  }

  function paint(spans, line) {
    let last = -1;
    for (let i = 0; i < spans.length; i++) if (line.at >= line.words[i].at) last = i;
    if (last === spans.current) return;
    spans.current = last;
    spans.forEach((span, i) => {
      span.classList.toggle('sung', i <= last);
      span.classList.toggle('singing', i === last);
    });
  }

  function create(reveal, discardQueued) {
    const sheet = get('lyric-sheet'), open = get('open-lyrics'), title = get('song-title'), wave = get('song-wave');
    const read = get('sheet-read'), find = get('sheet-search'), form = get('lyric-form'), query = get('lyric-query');
    const clock = get('sheet-clock'), notice = get('sheet-notice'), results = get('lyric-results');
    const align = get('sheet-align'), reset = get('sheet-reset'), follow = get('sheet-follow'), lines = get('sheet-lines');
    const script = get('lyric-script'), file = get('lyric-file');
    const remember = get('sheet-remember'), detectedButton = get('sheet-detected');
    let starting = false, dismissedSearch = 0;
    const titleOnly = get('sheet-title-only');
    let live, song, revision, request = 0, pending = false, correcting = false, following = true, edited = false, searching = false;
    let activeRow, rows = [], marks = [], captionId, captionMarks, lastSecond, lastWave = 0;
    const call = (op, data) => root.epochViz.lyrics({ op, revision, ...data }).catch(() => null);
    const motion = () => document.body.classList.contains('calm') || matchMedia('(prefers-reduced-motion: reduce)').matches;
    const readable = data => data?.state === 'plain' || data?.state === 'synced';
    const note = text => { notice.hidden = !text; notice.textContent = text; };

    function close() {
      if (!sheet.open) return;
      request++;
      // Main drops an unused one-song search immediately. Its last audio
      // frame can still be on screen when the listener clicks Find again.
      if (song?.once && song.status === 'ready') dismissedSearch = song.revision;
      void call('close');
      starting = false;
      sheet.close();
      sheet.classList.remove('has-song');
      song = null;
      pending = correcting = searching = false;
      remember.hidden = true;
      revision = 0;
      query.value = file.value = '';
      get('sheet-title').textContent = get('sheet-artist').textContent = '';
      lines.replaceChildren();
      results.replaceChildren();
      rows = marks = [];
      activeRow = null;
      reveal();
    }

    function center(instant) {
      if (!activeRow || !following || correcting || read.hidden) return;
      const top = activeRow.offsetTop + activeRow.offsetHeight / 2 - lines.clientHeight * 0.43;
      lines.scrollTo({ top, behavior: instant || motion() ? 'instant' : 'smooth' });
    }
    function followSong(on) {
      following = on;
      follow.hidden = on || correcting || live?.mode !== 'synced';
      if (on) center(false);
    }
    function currentLine(line, instant) {
      const node = rows[line?.index];
      if (node !== activeRow) {
        if (activeRow) {
          activeRow.removeAttribute('aria-current');
          activeRow.textContent = activeRow.dataset.line;
        }
        activeRow = node;
        if (node) {
          node.setAttribute('aria-current', 'true');
          node.replaceChildren();
          marks = typeset(node, line);
          center(instant);
        }
      }
      if (node) paint(marks, line);
    }
    function setTiming(on) {
      correcting = on;
      remember.hidden = on || !song?.canSave;
      read.classList.toggle('correcting', on);
      align.textContent = on ? 'Cancel' : 'Set timing';
      align.setAttribute('aria-pressed', String(on));
      get('sheet-find').hidden = on;
      reset.hidden = on || !live?.adjusted;
      follow.hidden = on || following || live?.mode !== 'synced';
      lines.classList.toggle('seekable', !!song?.seekable && live?.mode === 'synced');
      note(on ? 'Choose the line you hear' : '');
    }
    function showLines() {
      ++request;
      searching = false;
      find.hidden = true;
      read.hidden = false;
      clock.hidden = !song.mediaDuration;
      lastSecond = -1;
      results.replaceChildren();
      lines.replaceChildren();
      rows = [];
      activeRow = null;
      const timed = song.status === 'synced' && song.mediaDuration > 0;
      align.hidden = !timed;
      following = true;
      setTiming(false);
      for (const [i, entry] of song.lines.entries()) {
        if (!entry.text.trim()) continue;
        const row = element(timed ? 'button' : 'p', entry.text);
        row.dir = 'auto';
        row.dataset.line = entry.text;
        if (timed) {
          row.tabIndex = -1;
          row.onclick = async () => {
            if (pending || (!correcting && (!song?.seekable || live?.mode !== 'synced'))) return;
            pending = true;
            const cue = correcting, mark = request;
            const ok = await call(cue ? 'align' : 'seek', { index: i });
            if (mark !== request) return;
            pending = false;
            if (!ok) return note(cue ? 'Couldn’t set timing' : 'This line isn’t in reach');
            setTiming(false);
            followSong(true);
          };
        }
        rows[i] = row;
        lines.append(row);
      }
      lines.classList.toggle('plain', !timed || live?.mode !== 'synced');
      lines.scrollTop = 0;
      lines.focus({ preventScroll: true });
      if (live?.revision === revision) currentLine(live.line, true);
    }
    function choices(data) {
      results.replaceChildren();
      // When the whole list shares the heading, give every row a useful
      // name. Never hide a different artist, song or unlabelled version.
      const byAlbum = data.items.length > 1 && song.track && song.artist &&
        data.items.every(x => x.track === song.track && x.artist === song.artist && x.album) &&
        new Set(data.items.map(x => x.album)).size === data.items.length;
      for (const [index, item] of data.items.entries()) {
        const row = element('button', '');
        const info = element('span', '');
        const title = element('b', byAlbum ? item.album : item.track);
        let detail = byAlbum ? item.artist : label(item.artist, item.album);
        if (byAlbum && item.duration > 0 && song.mediaDuration > 0) {
          const gap = Math.round(item.duration) - Math.round(song.mediaDuration);
          detail = gap === 0 ? 'Same length' : time(Math.abs(gap)) + (gap > 0 ? ' longer' : ' shorter');
        }
        const subtitle = element('small', detail);
        title.dir = subtitle.dir = 'auto';
        info.append(title, subtitle);
        row.title = label(item.track, item.artist, item.album);
        const timing = item.status === 'plain' ? 'Plain text' : item.timedWords ? 'Word sync' : 'Line sync';
        const kind = element('small', timing);
        kind.className = item.status === 'synced' ? 'synced' : '';
        const version = element('span', '');
        if (!song.local && song.lines.length && ['artist', 'track', 'album', 'duration', 'status', 'timedWords']
          .every(key => item[key] === song[key])) row.setAttribute('aria-current', 'true');
        version.append(element('time', item.duration ? time(Math.round(item.duration)) : '–'), kind);
        row.append(info, version);
        row.onclick = () => choose('choose', { id: data.id, index });
        results.append(row);
      }
      results.scrollTop = 0;
    }
    function showSearch() {
      ++request;
      pending = false;
      remember.hidden = true;
      read.hidden = clock.hidden = true;
      find.hidden = false;
      get('sheet-back').hidden = !song.lines.length;
      detectedButton.hidden = !song.manual || song.once;
      edited = false;
      query.value = [song.artist, song.track].filter(Boolean).join(' ').slice(0, 300);
      // A video channel is not always the performer. On a miss offer a
      // shorter query, but send it only when the listener asks.
      titleOnly.hidden = !['none', 'missing', 'uncertain', 'changed', 'ready'].includes(song.status) || !song.artist || !song.track || !!song.lines.length;
      note(({ uncertain: 'No confirmed recording', changed: 'Saved version changed in another window',
        missing: 'Saved recording unavailable', busy: 'LRCLIB is busy. Try again shortly.',
        unavailable: 'Can’t reach LRCLIB. Try again.' })[song.status] || '');
      results.replaceChildren();
      if (song.choices) choices(song.choices);
      query.focus();
      query.setSelectionRange(0, query.value.length, 'backward');
    }
    function showRecording() {
      remember.setAttribute('aria-pressed', String(!!song.remembered));
      const action = song.remembered ? 'Forget this version' : song.saved ? 'Replace saved version' : 'Remember this version on this device';
      remember.title = action;
      remember.setAttribute('aria-label', action);
      remember.querySelector('span').textContent = song.remembered ? 'Saved' : song.saved ? 'Replace' : 'Remember';
      detectedButton.textContent = song.saved ? 'Forget & use detected' : 'Use detected';
    }
    async function changeRecording(op) {
      if (!song || pending) return;
      pending = true;
      const mark = ++request;
      const data = await call(op);
      if (mark !== request) return;
      pending = false;
      if (data === true && op === 'detected') return close();
      if (!data?.ok && !data?.changed) return note(op === 'remember' ? 'Couldn’t save this version' : 'Couldn’t forget this version');
      Object.assign(song, data);
      showRecording();
      note(data.changed ? 'Saved version changed in another window' : song.remembered ? 'Version saved' : 'Version forgotten');
    }
    function load(data) {
      if (!data || !sheet.open) return close();
      pending = false;
      song = data;
      revision = data.revision;
      sheet.classList.toggle('has-song', !!song.lines.length);
      get('sheet-title').textContent = data.track || 'Find lyrics';
      get('sheet-artist').textContent = label(data.artist, data.local ? 'Local file' : data.album);
      showRecording();
      if (song.lines.length) showLines();
      else showSearch();
    }
    // A listener can open the sheet while detection is still in flight.
    // If they have already started a search, keep their query and its results.
    async function detected(mark) {
      const data = await call('read');
      if (mark !== request || !data || !sheet.open || data.revision !== revision) return;
      if (!edited) load(data);
      else if (data.lines.length) {
        song = data;
        showRecording();
        detectedButton.hidden = !song.manual || song.once;
        get('sheet-back').hidden = false;
      }
    }
    async function launch() {
      if (open.hidden || sheet.open) return;
      revision = live?.revision || 0;
      if (live?.once && revision <= dismissedSearch) revision = 0;
      const findOnce = !revision;
      starting = true;
      const mark = ++request;
      sheet.showModal();
      read.hidden = find.hidden = clock.hidden = true;
      note(findOnce ? 'Reading song details' : 'Finding lyrics');
      reveal();
      const data = await call(findOnce ? 'find' : 'open');
      if (mark !== request) {
        if (!sheet.open && data?.revision) void call('close', { revision: data.revision });
        return;
      }
      starting = false;
      if (data?.revision < live?.revision) return close();
      if (data && data.revision !== revision) discardQueued();
      load(data);
    }
    async function choose(op, data) {
      if (pending) return;
      pending = true;
      const mark = ++request;
      const result = await call(op, data);
      if (mark !== request) return;
      pending = false;
      if (result?.status === 'invalid') return note('Choose a valid .lrc or .txt file');
      load(result);
    }

    open.onclick = launch;
    get('sheet-close').onclick = close;
    sheet.oncancel = event => { event.preventDefault(); close(); };
    sheet.onclick = event => {
      if (event.target !== sheet) return;
      const r = sheet.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) close();
    };
    get('sheet-find').onclick = showSearch;
    get('sheet-back').onclick = () => { void call('cancel'); pending = false; showLines(); };
    detectedButton.onclick = () => changeRecording('detected');
    titleOnly.onclick = () => {
      if (titleOnly.hidden || !song?.track || pending) return;
      query.value = song.track.slice(0, 300);
      query.focus();
      form.requestSubmit();
    };
    remember.onclick = () => changeRecording(song.remembered ? 'forget' : 'remember');
    follow.onclick = () => followSong(true);
    align.onclick = () => setTiming(!correcting);
    reset.onclick = async () => {
      if (await call('reset')) { setTiming(false); followSong(true); }
    };
    lines.onwheel = () => followSong(false);
    lines.ontouchstart = () => followSong(false);
    lines.onpointerdown = event => { if (event.target === lines) followSong(false); };
    lines.onkeydown = event => {
      const visible = rows.filter(Boolean);
      const i = visible.indexOf(event.target === lines ? activeRow : event.target);
      const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
      if (step && song?.status === 'synced') {
        event.preventDefault();
        followSong(false);
        visible[Math.min(visible.length - 1, Math.max(0, i + step))]?.focus();
      } else if (['PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) followSong(false);
    };
    root.addEventListener('resize', () => { if (sheet.open) center(true); });
    query.oninput = () => {
      edited = true;
      titleOnly.hidden = true;
      if (pending) return;
      // Only a submitted search may put results under this text. Cancel once,
      // not on every keystroke. A late reply cannot restore the old rows.
      if (searching || results.childElementCount) {
        ++request;
        searching = false;
        results.replaceChildren();
        if (song) song.choices = null;
        void call('cancel');
      }
      note('');
    };
    form.onsubmit = async event => {
      event.preventDefault();
      const text = query.value.trim();
      if (!text || pending) return;
      titleOnly.hidden = true;
      edited = true;
      searching = true;
      const mark = ++request;
      results.replaceChildren();
      note('Searching LRCLIB…');
      const data = await call('search', { query: text });
      if (mark !== request) return;
      searching = false;
      if (data?.status === 'found') {
        note('');
        choices(data.choices);
      } else {
        titleOnly.hidden = data?.status !== 'none' || !!song.lines.length || !song.artist || !song.track ||
          text !== song.artist + ' ' + song.track;
        note(({ none: 'No matching lyrics', busy: 'LRCLIB is busy. Try again shortly.',
          invalid: 'Enter a song or artist' })[data?.status] || 'Can’t reach LRCLIB. Try again.');
      }
    };
    find.addEventListener('keydown', event => {
      if (event.isComposing) return;
      const row = event.target.closest('#lyric-results button');
      if (event.key === 'Enter' && row) { event.preventDefault(); row.click(); return; }
      if (!results.childElementCount || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      if (event.key === 'ArrowDown') (row ? row.nextElementSibling : results.firstElementChild)?.focus();
      else (row?.previousElementSibling || query).focus();
    });
    get('sheet-file').onclick = () => file.click();
    file.onchange = async () => {
      const selected = file.files[0], mark = request;
      file.value = '';
      if (!selected) return;
      if (!/\.(txt|lrc)$/i.test(selected.name) || selected.size > 256 * 1024) return note('Choose a .lrc or .txt file up to 256 KB');
      try {
        const text = await selected.text();
        if (mark === request) await choose('file', { text });
      } catch { if (mark === request) note('Couldn’t read this file'); }
    };

    // The original designs use Latin atlases, per-letter geometry or up to
    // sixteen word masks. Keep a single shaped line for scripts or long verses
    // those effects would otherwise reorder or cut off.
    function caption(line, design, reading) {
      const id = line?.text && !reading ? design + ':' + line.id : '';
      if (id !== captionId) {
        captionId = id;
        script.hidden = true;
        script.replaceChildren();
        if (id && (line.words.length > 16 || line.text.length > 72 || /[^\u0000-\u007f]/u.test(line.text.replace(/[‘’“”…—–]/g, '')) ||
            (design === 'glyph-rain' && /\d/.test(line.text)) || line.words.some(word => word.text.length > 14))) {
          script.dataset.design = design;
          script.classList.toggle('long', line.text.length > 72);
          captionMarks = typeset(script, line);
          script.hidden = false;
          script.scrollTop = 0;
        }
      }
      if (!script.hidden) {
        const before = captionMarks.current;
        paint(captionMarks, line);
        const word = captionMarks[captionMarks.current];
        if (word && before !== captionMarks.current && script.classList.contains('long')) {
          script.scrollTop = word.offsetTop + (word.offsetHeight - script.clientHeight) / 2;
        }
      }
      return reading || !script.hidden;
    }
    function update(value, audio, design, canFind = false) {
      if (!value?.revision && !live?.revision && !sheet.open && open.hidden === !canFind) return false;
      live = value;
      const available = !!value?.revision;
      const show = available || canFind;
      if (open.hidden !== !show) open.hidden = !show;
      if (show) {
        const action = readable(value) ? 'Read lyrics' : 'Find lyrics';
        if (open.textContent !== action || !open.title) {
          open.textContent = action;
          open.title = action + ' (L)';
        }
        const text = available && value.state !== 'ready' ? label(value.track, value.artist) : '';
        if (title.textContent !== text) title.textContent = text;
        if (title.hidden !== !text) title.hidden = wave.hidden = !text;
        const now = performance.now();
        if (text && now - lastWave > 90 && !sheet.open && !get('sync').classList.contains('dormant')) {
          lastWave = now;
          const levels = [audio?.bass, audio?.lowMid, audio?.mid, audio?.highMid, audio?.high];
          levels.forEach((level, i) => {
            wave.children[i].style.transform = 'scaleY(' + (motion() ? [0.35, 0.6, 1, 0.7, 0.4][i] :
              0.16 + 0.84 * Math.min(1, Math.max(0, level || 0))) + ')';
          });
        }
      } else {
        title.textContent = '';
        title.hidden = wave.hidden = true;
      }
      if (starting) return false;
      if (sheet.open && (!available || (value.revision !== revision && !pending && value.revision > revision))) close();
      if (sheet.open && song?.status === 'pending' && !pending && value.revision === revision && value.state !== 'pending') {
        song.status = value.state;
        void detected(request);
      }
      const reading = sheet.open && !read.hidden;
      if (reading && value.revision === revision) {
        const sec = Math.floor(value.elapsed);
        if (sec !== lastSecond && !clock.hidden) {
          clock.firstElementChild.textContent = time(sec);
          clock.lastElementChild.textContent = time(value.mediaDuration);
          const progress = clock.querySelector('progress');
          progress.max = value.mediaDuration;
          progress.value = sec;
          lastSecond = sec;
        }
        lines.classList.toggle('plain', value.mode !== 'synced');
        lines.classList.toggle('seekable', song.seekable && value.mode === 'synced');
        if (reset.hidden !== (correcting || !value.adjusted)) reset.hidden = correcting || !value.adjusted;
        currentLine(value.line, false);
      }
      return caption(value?.line, design, reading);
    }
    return { update, close, launch, get open() { return sheet.open; }, get revision() { return revision; } };
  }
  root.EpochVizLyricSheet = { create };
})(globalThis);
