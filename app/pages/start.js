'use strict';
let dashboard = null;
window.dotState = () => ({ mode: dashboard ? 'dash' : 'home', dashboard, time: 'day', commands: ['home', 'work', 'personal', 'studio'].map(x => ({ c: '/' + x, d: x })) });
window.dotRun = text => { if (['/home', '/work', '/personal', '/studio'].includes(text)) dashboard = text === '/home' ? null : text.slice(1); };
