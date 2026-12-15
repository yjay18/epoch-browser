// The words for a spend, in ONE place (pass 4.6 review): main (usage.spendTag: cards, notifications, /usage) requires
// it, and the bar, the chat, the ghost panel and settings load it with a <script> tag (window.spendWords). Pure.
// Self-check: node pages/spend-words.js
'use strict';
(function (root) {
  /** $0 · <$0.0001 · $0.0017 · $0.011 · $0.25 · $2.40 */
  const money = v => {
    const n = Number(v) || 0;
    return n <= 0 ? '$0' : n < 0.0001 ? '<$0.0001' : n < 0.01 ? '$' + +n.toFixed(4) : n < 1 ? '$' + n.toFixed(3).replace(/0$/, '') : '$' + n.toFixed(2);
  };
  /**
   * t = {usd, planUsd?, calls?, freeCalls?, estCalls?} -> "free" when every call was on a free model; "$0.011 · plan" when a
   * plan covered all of it (or the uncovered part rounds away); "$0.04 + $0.011 plan" when part; "≈" when any of it is
   * Epoch's estimate (a model with no known price); else the amount.
   */
  function spendTag(t) {
    t = t && typeof t === 'object' ? t : { usd: t };
    const usd = Math.max(0, Number(t.usd) || 0), plan = Math.min(usd, Math.max(0, Number(t.planUsd) || 0)), est = t.estCalls > 0 ? '≈' : '';
    if (usd === 0 && t.calls > 0 && t.freeCalls === t.calls) return 'Free';
    if (!(plan > 0)) return est + money(usd);
    const rest = usd - plan;
    return rest < 1e-9 || money(usd) === money(plan) ? `${money(usd)} · plan` : `${est}${money(rest)} + ${money(plan)} plan`;
  }
  const api = { money, spendTag };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.spendWords = api;
  if (typeof require === 'function' && typeof module === 'object' && require.main === module) {
    const assert = require('node:assert/strict');
    assert.deepEqual([0, 0.00001305, 0.0017, 0.011, 0.25, 0.983414, 2.4].map(money), ['$0', '<$0.0001', '$0.0017', '$0.011', '$0.25', '$0.983', '$2.40']);
    assert.equal(spendTag({ usd: 0, calls: 2, freeCalls: 2 }), 'Free');
    assert.equal(spendTag({ usd: 0.011, planUsd: 0.011, calls: 2 }), '$0.011 · plan');
    assert.equal(spendTag({ usd: 0.2507, planUsd: 0.2505, calls: 3 }), '$0.251 · plan', 'an uncovered part that rounds away');
    assert.equal(spendTag({ usd: 0.05, planUsd: 0.011, calls: 3 }), '$0.039 + $0.011 plan');
    assert.equal(spendTag({ usd: 0.42, calls: 4, estCalls: 4 }), '≈$0.42', 'an estimate says so');
    assert.equal(spendTag({ usd: 0.05, planUsd: 0.011, calls: 3, estCalls: 1 }), '≈$0.039 + $0.011 plan');
    assert.equal(spendTag(0.5), '$0.50');
    console.log('spend-words self-check ok');
  }
})(typeof window === 'object' ? window : this);
