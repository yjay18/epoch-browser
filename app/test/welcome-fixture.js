// Loopback model lists for onboarding only. No request headers or credentials are retained.
'use strict';
module.exports = async (ids = ['groq', 'openai'], catalogs = {}) => {
  const http = require('node:http'), providers = require('../providers'), keys = require('../keys');
  const servers = [], slots = [];
  for (const id of ids) {
    const server = http.createServer((req, res) => {
      res.setHeader('content-type', 'application/json');
      if (req.headers.authorization === 'Bearer ' + 'welcome-fixture-valid-' + 'v'.repeat(24)) res.end(JSON.stringify({ data: catalogs[id] || [{ id: 'fixture-model', pricing: { prompt: '0', completion: '0' } }] }));
      else { res.statusCode = 401; res.end(JSON.stringify({ error: { message: 'Invalid API key' } })); }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); servers.push(server);
    const baseUrl = `http://127.0.0.1:${server.address().port}/v1`;
    providers._setBase(id, { baseUrl, modelsUrl: baseUrl + '/models' }); slots.push(providers.slotOf(id));
  }
  return { valid: 'welcome-fixture-valid-' + 'v'.repeat(24), wrong: 'welcome-fixture-wrong-' + 'w'.repeat(24),
    close: async () => {
      try { for (const slot of slots) await keys.clear(slot); }
      finally {
        for (const id of ids) providers._setBase(id, null);
        await Promise.all(servers.map(server => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); })));
      }
    } };
};
