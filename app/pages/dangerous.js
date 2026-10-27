// No preload or IPC. Main binds these links to this document and an owner input event.
const q = new URLSearchParams(location.search);
document.getElementById('host').textContent = q.get('host') || '';
document.getElementById('list').textContent = q.get('list') || '';
const actionUrl = action => location.href.split('?')[0] + '?action=' + action + '&token=' + encodeURIComponent(q.get('token') || '');
document.getElementById('continue').href = actionUrl('continue');
document.getElementById('back').addEventListener('click', () => { location.href = actionUrl('back'); });
