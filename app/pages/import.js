// STUB: the import page (Chromium profiles + CSV/HTML files -> logins, bookmarks, history). OWNER: IMPORT builder (pass 4).
// Uses the shared dotInternal bridge (SETTINGS widens preload-internal.js to settings.html|import.html). Contract: ARCHITECTURE.md 16.
'use strict';
document.querySelector('.stub-title').textContent = 'import';
document.querySelector('.stub-note').textContent = 'pass 4 · built by the IMPORT builder (dotInternal.import ' + (window.dotInternal && window.dotInternal.import ? 'ready' : 'absent') + ')';
