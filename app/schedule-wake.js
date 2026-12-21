// An explicit, tested schedule may request a single user-session wake. The OS
// sees the installed app and a fixed flag only. Goals, URLs and profile data
// stay in the normal profile store. No login password or elevated task.
'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { execFileSync } = require('node:child_process');
const FLAG = '--schedule-wake', LABEL = 'com.yuuv.epochbrowser.schedules';
const xml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const keeps = r => r.runMode === 'background' || r.runMode === 'wake';
function deadline(r, now) {
  if (r.paused || !keeps(r)) return Infinity;
  let next = Infinity;
  for (const [i, t] of r.triggers.entries()) {
    const clock = r.clocks[i] || {};
    const at = t.kind === 'change' ? (clock.checked ? clock.checked + t.minutes * 60000 : now) : clock.next;
    if (Number.isFinite(at)) next = Math.min(next, at);
  }
  return next;
}
function supported(app, platform = process.platform) {
  return !!app?.isPackaged && (platform === 'darwin' || platform === 'win32');
}
function macJob(exe, at) {
  const bundle = path.resolve(exe, '../../..');
  if (path.extname(bundle) !== '.app') throw Error('Run the installed copy of Epoch Browser');
  const date = new Date(at);
  const fields = { Month: date.getMonth() + 1, Day: date.getDate(), Hour: date.getHours(), Minute: date.getMinutes() };
  const args = ['/usr/bin/open', '-g', '-j', '-n', bundle, '--args', FLAG];
  return '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>' +
    '<key>Label</key><string>' + LABEL + '</string><key>ProgramArguments</key><array>' +
    args.map(s => '<string>' + xml(s) + '</string>').join('') + '</array>' +
    '<key>StartCalendarInterval</key><dict>' + Object.entries(fields).map(([k, v]) => '<key>' + k + '</key><integer>' + v + '</integer>').join('') +
    '</dict></dict></plist>';
}
function windowsJob(exe, at, user) {
  const instant = new Date(at).toISOString().replace('.000Z', 'Z');
  return '<?xml version="1.0" encoding="UTF-16"?>' +
    '<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">' +
    '<Triggers><TimeTrigger><StartBoundary>' + instant + '</StartBoundary><Enabled>true</Enabled></TimeTrigger></Triggers>' +
    '<Principals><Principal id="Owner"><UserId>' + xml(user) + '</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>' +
    '<Settings><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>' +
    '<StartWhenAvailable>true</StartWhenAvailable><ExecutionTimeLimit>PT0S</ExecutionTimeLimit></Settings>' +
    '<Actions Context="Owner"><Exec><Command>' + xml(exe) + '</Command><Arguments>' + FLAG + '</Arguments></Exec></Actions></Task>';
}
// Write a fresh job only at Quit. On the next start remove the previous one,
// including when the owner opens Epoch ahead of its requested wake time.
function scheduler(app, { platform = process.platform, home = os.homedir(), user = os.userInfo().username,
  uid = process.getuid?.(), run = (bin, args) => execFileSync(bin, args, { windowsHide: true, timeout: 5000, stdio: 'ignore' }) } = {}) {
  const mac = platform === 'darwin', root = app.getPath('userData');
  const file = mac ? path.join(home, 'Library', 'LaunchAgents', LABEL + '.plist') : path.join(root, 'schedule-wake.xml');
  const task = 'Epoch Browser schedules ' + user;
  const domain = 'gui/' + uid;
  const schtasks = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'schtasks.exe');
  function clear() {
    if (!supported(app, platform) || !fs.existsSync(file)) return;
    try {
      if (mac) run('/bin/launchctl', ['bootout', domain + '/' + LABEL]);
      else run(schtasks, ['/Delete', '/TN', task, '/F']);
    } catch { /* The one-time job can already be gone. */ }
    fs.unlinkSync(file);
  }
  function arm(next, now = Date.now()) {
    if (!supported(app, platform)) return;
    clear();
    if (!Number.isFinite(next)) return;
    const at = Math.ceil(Math.max(now + 15000, next) / 60000) * 60000;
    const exe = app.getPath('exe');
    const data = mac ? macJob(exe, at) : Buffer.from('\ufeff' + windowsJob(exe, at, user), 'utf16le');
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, data, { mode: 0o600, flag: 'wx' });
    try {
      if (mac) run('/bin/launchctl', ['bootstrap', domain, file]);
      else run(schtasks, ['/Create', '/TN', task, '/XML', file, '/F']);
    } catch (e) { fs.unlinkSync(file); throw e; }
  }
  return { arm, clear };
}
module.exports = { FLAG, keeps, deadline, supported, scheduler };
