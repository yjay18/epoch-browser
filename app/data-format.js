// §361. Check the version of Dot's profile stores before migration, restore or
// normal startup can rewrite them. Never open a Chromium partition or follow a
// path taken from a saved profile to do this.
'use strict';
const fs = require('node:fs'), path = require('node:path');
const {PROFILES_DIRNAME,SHARED_DIRNAME} = require('./paths');
const versions = {
  'profiles.json':1, 'profile.json':1, 'spaces.json':1, 'settings.json':1,
  'session.json':2, 'bookmarks.json':1, 'history.json':1
};
function isNewer(name, data) {
  const v = data?.v;
  return (typeof v==='string' || typeof v==='number') && Number(v)>versions[name];
}
function assertReadable(name, data) {
  if (isNewer(name,data)) throw Object.assign(new Error('This data needs a newer version of Dot'), {code:'NEWER_DATA'});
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
    // All seven writers put v first. Avoid parsing every profile's entire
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
module.exports = {assertReadable,readable,checkTree};
