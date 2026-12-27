// §361. Check the version of Epoch's profile stores before migration, restore or
// normal startup can rewrite them. Never open a Chromium partition or follow a
// path taken from a saved profile to do this.
'use strict';
const fs = require('node:fs'), path = require('node:path');
const {PROFILES_DIRNAME,SHARED_DIRNAME} = require('./paths');
const versions = {
  'profiles.json':1, 'profile.json':1, 'spaces.json':1, 'settings.json':1,
  'session.json':2, 'bookmarks.json':1, 'history.json':1, 'resume.json':1
};
// §457. The smaller stores, all of format 1. A newer one does not stop Epoch: it reads as empty here, and store.readJson
// sees to it that nothing is written over it.
const smaller = new Set(['archived-tabs.json','captures.json','dashboard-defaults.json','dashboards.json','downloads.json',
  'extensions.json','external-apps.json','focus.json','highlights.json','key-meta.json','mcp-agents.json','meeting-notes.json',
  'password-health.json','permissions.json','plugins.json','reading-list.json','recommended-models.json','routines.json',
  'site-time.json','snoozed.json','start-page.json','usage-caps.json','usage.json','zoom.json']);
function isNewer(name, data) {
  const v = data?.v;
  return (typeof v==='string' || typeof v==='number') && Number(v)>(versions[name] ?? (smaller.has(name) ? 1 : Infinity));
}
function assertReadable(name, data) {
  if (isNewer(name,data)) throw Object.assign(new Error('This data needs a newer version of Epoch'), {code:'NEWER_DATA'});
}
// A secondary check in the individual store also protects direct readers,
// imports and data replaced since launch. Match Settings' no-overwrite rule.
function readable(file, data) {
  if (!file || !isNewer(path.basename(file),data)) return true;
  require('./store').leaveAlone(file);
  return false;
}
function check(dir, name) {
  const file = path.join(dir,name);
  let fd;
  try {
    const info = fs.lstatSync(file,{throwIfNoEntry:false});
    if (!info?.isFile()) return;
    fd = fs.openSync(file,'r');
    // These writers put v first. Avoid parsing every profile's entire
    // history and session on every launch. Accept reordered small metadata too.
    const bytes = Buffer.alloc(Math.min(info.size,256));
    const n = fs.readSync(fd,bytes,0,bytes.length,0), text = bytes.toString('utf8',0,n);
    const version = /^\s*\{\s*"v"\s*:\s*(?:"(\d+)"|(\d+))\s*[,}]/.exec(text);
    if (version) return assertReadable(name,{v:version[1] || version[2]});
    if (info.size <= 1024*1024) {
      let data;
      try { data = JSON.parse(info.size===n ? text : fs.readFileSync(fd,'utf8')); }
      catch (e) { if (e instanceof SyntaxError) return; throw e; } // ordinary damage handling belongs to the store
      assertReadable(name,data);
    }
  } finally { if (fd!==undefined) fs.closeSync(fd); }
}
function checkTree(root) {
  if (require('./store').isEphemeral(root)) return;
  check(root,'profiles.json');
  const shared = path.join(root,SHARED_DIRNAME), profiles = path.join(root,PROFILES_DIRNAME);
  if (fs.lstatSync(shared,{throwIfNoEntry:false})?.isDirectory()) check(shared,'settings.json');
  if (!fs.lstatSync(profiles,{throwIfNoEntry:false})?.isDirectory()) return;
  const {ID_RE} = require('./profiles');
  for (const entry of fs.readdirSync(profiles,{withFileTypes:true})) {
    if (!entry.isDirectory() || !ID_RE.test(entry.name)) continue;
    const dir = path.join(profiles,entry.name);
    for (const name of Object.keys(versions)) if (name!=='profiles.json') check(dir,name);
  }
}
// §362. A full history or bookmark list can exceed the old whole-file JSON
// budget. Its v1 writer emits one flat array of objects. Decode only complete
// objects at a time, keeping the partial row as bytes so split UTF-8 is exact.
// The literal boundary below cannot occur in a string (the quote is escaped).
function readList(file, key, maxCount, budget) {
  const store = require('./store');
  if (!file || store.isEphemeral(file)) return;
  let fd;
  try {
    const stat = fs.lstatSync(file,{throwIfNoEntry:false});
    if (!stat || stat.size<=budget) return store.readJson(file,budget);
    const maxRow = key==='entries' ? 8192 : 32768;
    const start = Buffer.from('{"v":1,"'+key+'":['), split = Buffer.from('},{"');
    if (!stat.isFile() || stat.size > maxRow*maxCount + start.length+2) throw Error('list size');
    fd = fs.openSync(file,'r');
    const head = Buffer.alloc(start.length);
    if (fs.readSync(fd,head)!==head.length || !head.equals(start)) throw Error('list format');
    const rows = [], chunk = Buffer.allocUnsafe(256*1024+maxRow);
    const add = end => {
      if (end.length>maxRow || rows.length>=maxCount || end[0]!==123 || end.at(-1)!==125) throw Error('list entry');
      rows.push(JSON.parse(end.toString('utf8')));
    };
    let tail=0, size;
    while ((size=fs.readSync(fd,chunk,tail,chunk.length-tail,null))>0) {
      const data=chunk.subarray(0,tail+size);
      let from=0, index;
      while ((index=data.indexOf(split,from))!==-1) {
        add(data.subarray(from,index+1));
        from=index+2;
      }
      tail=data.length-from;
      if (tail>maxRow+2) throw Error('list entry');
      data.copy(chunk,0,from);
    }
    if (tail<4 || chunk.toString('ascii',tail-2,tail)!==']}') throw Error('list end');
    add(chunk.subarray(0,tail-2));
    return {v:1,[key]:rows};
  } catch {
    // Unknown or incomplete large input stays intact. A partial list must
    // never become the next save, even during normal shutdown.
    store.leaveAlone(file);
    return;
  } finally { if (fd!==undefined) fs.closeSync(fd); }
}
module.exports = {assertReadable,readable,isNewer,checkTree,readList,smaller};
