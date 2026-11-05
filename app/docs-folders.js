// Folder structure and workspace preferences share one profile-private atomic record.
'use strict';
const crypto = require('node:crypto');
const ID = /^[a-f0-9]{16}$/, MAX_FOLDERS = 500, MAX_DEPTH = 8;
const nameOK = s => typeof s === 'string' && !!s.trim() && s.length <= 100 && !/[\x00-\x1f\x7f/\\]/.test(s) && !['.', '..'].includes(s.trim());
const defaults = () => ({ autoSort: true, collapsed: [], sidebarHidden: false, width: 260, sort: 'updated' });
function validate(folders) {
  if (!Array.isArray(folders) || folders.length > MAX_FOLDERS) throw Error('Invalid folders');
  const ids = new Map();
  for (const f of folders) {
    if (!f || Object.keys(f).some(k => !['id', 'name', 'parentId', 'createdAt', 'order', 'placementVersion'].includes(k)) || (typeof f.id !== 'string' || !ID.test(f.id)) || !nameOK(f.name) || f.parentId !== null && (typeof f.parentId !== 'string' || !ID.test(f.parentId)) || !Number.isSafeInteger(f.createdAt) || f.createdAt < 0 || !Number.isSafeInteger(f.order) || f.order < 0 || f.placementVersion !== undefined && (!Number.isSafeInteger(f.placementVersion) || f.placementVersion < 0) || ids.has(f.id)) throw Error('Invalid folder');
    ids.set(f.id, f);
  }
  const siblings = new Set();
  for (const f of folders) {
    let p = f, depth = 0;
    while (p) { if (++depth > MAX_DEPTH) throw Error('Folder depth limit'); if (p.parentId !== null && !ids.has(p.parentId)) throw Error('Folder not found'); p = ids.get(p.parentId); }
    const key = f.parentId + '/' + f.name.trim().toLowerCase(); if (siblings.has(key)) throw Error('Folder already exists'); siblings.add(key);
  }
  return folders.map(f => ({ ...f, name: f.name.trim(), placementVersion: f.placementVersion ?? 0 }));
}
function preferences(p, base = defaults()) {
  if (!p || typeof p !== 'object' || Array.isArray(p) || Object.keys(p).some(k => !Object.hasOwn(base, k))) throw Error('Invalid workspace preferences');
  const n = { ...base, ...p };
  if (typeof n.autoSort !== 'boolean' || typeof n.sidebarHidden !== 'boolean' || !Number.isInteger(n.width) || n.width < 200 || n.width > 420 || !['updated', 'manual'].includes(n.sort) || !Array.isArray(n.collapsed) || n.collapsed.length > MAX_FOLDERS || n.collapsed.some(id => typeof id !== 'string' || !ID.test(id))) throw Error('Invalid workspace preferences');
  return structuredClone(n);
}
function folderPath(folders, id) {
  const names = []; let f = folders.find(f => f.id === id);
  while (f) { names.unshift(f.name); f = folders.find(p => p.id === f.parentId); }
  return names.join('/');
}
function pathParts(value) {
  if (typeof value !== 'string' || value.length > 807) throw Error('Invalid folder path');
  if (!value) return [];
  const parts = value.split('/'); if (parts.length > MAX_DEPTH || !parts.every(nameOK)) throw Error('Invalid folder path');
  return parts.map(p => p.trim());
}
// Planning a suggestion must never allocate or persist folders.
function lookup(folders, value) {
  const parts = pathParts(value), names = []; let parentId = null, missing = 0;
  for (const part of parts) {
    const f = !missing && folders.find(f => f.parentId === parentId && f.name.toLowerCase() === part.toLowerCase());
    names.push(f ? f.name : part); if (!f) missing++; parentId = f ? f.id : null;
  }
  if (folders.length + missing > MAX_FOLDERS) throw Error('Invalid folders');
  return { id: missing ? null : parentId, path: names.join('/') };
}
// Called only after an owner approves a stored suggestion.
function ensure(folders, value) {
  lookup(folders, value);
  const parts = pathParts(value);
  const next = folders.map(f => ({ ...f })); let parentId = null;
  for (const part of parts) {
    let f = next.find(f => f.parentId === parentId && f.name.toLowerCase() === part.trim().toLowerCase());
    if (!f) { f = { id: crypto.randomBytes(8).toString('hex'), name: part.trim(), parentId, createdAt: Date.now(), order: next.length }; next.push(f); }
    parentId = f.id;
  }
  return { folders: validate(next), id: parentId };
}
module.exports = { validate, preferences, defaults, nameOK, folderPath, pathParts, lookup, ensure, MAX_FOLDERS, MAX_DEPTH };
