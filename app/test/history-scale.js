// CPU work, calibrated in this process: a 20x larger history gets 80x the budget; quadratic growth needs about 400x.
// Warm both indices first; CPU time excludes time spent waiting for the scheduler on a busy Mac.
'use strict';
module.exports = history => {
  const now = Date.UTC(2026, 9, 1, 12), big = [], instances = [];
  for (let i = 0; i < 50000; i++) big.push({ url: `https://site${i % 4000}.example${i % 7}.com/section/${i}/article-${i}?ref=${i % 13}`, title: `Article ${i} about topic ${i % 97} and more`, count: 1 + (i % 9), last: now - (i % 365) * 86400000 });
  try {
    const sizes = [2500, 50000], queries = ['e', 'site12', 'topic 42', 'article-49', 'zzzz', ''];
    const times = sizes.map(size => {
      const H = history.create({ clock: () => now }); instances.push(H);
      const pages = big.slice(0, size);
      require('node:assert').strictEqual(H.importMany(pages, 'home').added, size);
      const options = { space: 'home', marks: pages.slice(0, size / 10).map((b, at) => ({ url: b.url, title: b.title, at })) };
      return queries.map(query => {
        for (let i = 0; i < 3; i++) H.suggest(query, options);
        const samples = [];
        for (let i = 0; i < 3; i++) {
          const start = process.cpuUsage();
          for (let j = 0; j < 5; j++) H.suggest(query, options);
          const cpu = process.cpuUsage(start); samples.push((cpu.user + cpu.system) / 5);
        }
        return Math.min(...samples);
      });
    });
    return queries.map((query, i) => ({ query, small: times[0][i], large: times[1][i], budget: Math.max(100, times[0][i]) * 80 }));
  } finally { for (const H of instances) H.dispose(); }
};
