// Shared presentation rules for the panel, page and Node checks.
'use strict';
(function (root) {
  const running = d => d.state === 'progressing' || d.state === 'paused';
  function size(n) {
    if (!(n > 0)) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0;
    while (n >= 1000 && i < units.length - 1) { n /= 1000; i++; }
    return (i ? n < 10 ? n.toFixed(1) : Math.round(n) : Math.round(n)) + ' ' + units[i];
  }
  function ago(at, now = Date.now()) {
    const min = Math.max(0, Math.floor((now - at) / 60000));
    return min < 1 ? 'Just now' : min < 60 ? min + ' min ago' : min < 1440 ? Math.floor(min / 60) + ' hr ago' : min < 2880 ? '1 day ago' : Math.floor(min / 1440) + ' days ago';
  }
  function middle(name, max = 36) {
    if (name.length <= max) return name;
    const dot = name.lastIndexOf('.'), tail = dot > 0 && name.length - dot < max / 2 ? name.slice(dot) : name.slice(-8);
    return name.slice(0, Math.max(1, max - tail.length - 1)) + '…' + tail;
  }
  const remaining = d => !(d.speed > 0 && d.total > d.received) ? '' : Math.ceil((d.total - d.received) / d.speed) < 60
    ? Math.ceil((d.total - d.received) / d.speed) + ' sec left' : Math.ceil((d.total - d.received) / d.speed / 60) + ' min left';
  function status(d) {
    if (d.missing) return 'Moved or deleted';
    if (running(d)) return [d.state === 'paused' ? 'Paused' : size(d.received) + (d.total ? ' of ' + size(d.total) : ''),
      d.state !== 'paused' && d.speed > 0 ? size(d.speed) + '/s' : '', d.state !== 'paused' ? remaining(d) : ''].filter(Boolean).join(' · ');
    if (d.state === 'interrupted') return d.error || 'Download interrupted';
    if (d.state === 'cancelled') return 'Cancelled';
    return [size(d.total || d.received), d.host, ago(d.endedAt || d.at)].filter(Boolean).join(' · ');
  }
  function group(at, now = Date.now()) {
    const today = new Date(now); today.setHours(0, 0, 0, 0);
    const yesterday = new Date(today); yesterday.setDate(yesterday.getDate() - 1);
    return at >= +today ? 'Today' : at >= +yesterday ? 'Yesterday' : 'Earlier';
  }
  const api = { running, size, ago, middle, remaining, status, group };
  if (typeof module === 'object') module.exports = api; else root.EpochDownloadsFormat = api;
})(globalThis);
