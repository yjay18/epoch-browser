// Built-in theme bundles and the available, equally weighted Dotted pool. Shared with Node and trusted pages.
(function(root) {
  'use strict';
  const dotted = Object.freeze([{ id: 'kinetic', name: 'Kinetic', shapes: ['Hammock', 'Wave', 'Ribbon', 'Globe', 'Ripple'] }, { id: 'nebula', name: 'Nebula' }]);
  const bundles = Object.freeze([{ id: 'dotted', name: 'Dotted', designs: dotted }, { id: 'city', name: 'City', background: 'road' }]);
  const designs = Object.freeze(bundles.flatMap(bundle => bundle.designs || []));
  const moments = Object.freeze(['launch', 'open', 'home', 'switch', 'frompage', 'topage']);
  const lifecycle = Object.freeze(['mount', 'resize', 'theme', 'moment', 'frame', 'pointer', 'reducedMotion', 'dispose']);
  const api = { designs, bundles, moments, lifecycle };
  if (typeof module === 'object') module.exports = api; else root.DotThemeRegistry = api;
})(globalThis);
