// Edge cases for axes and the bar chart: 0, negative, NaN, Infinity, empty groups, mean − SD < 0, missing reference line.
// Nothing may throw, no axis may return more than P.MAX_TICKS ticks, and the chart must say what it could not draw.
// jsc js/stats.js js/logicle.js js/plots.js tests/plots-edge-check.js
/* global FACS, print */
var P = FACS.plots, fails = 0, n = 0;
function check(name, cond, info) { n++; if (!cond) { fails++; print('FAIL ' + name + (info ? ' — ' + info : '')); } else print('ok   ' + name); }
function safe(name, fn) { try { return fn(); } catch (e) { check(name, false, 'threw ' + e); return null; } }

// ---- ticks() on bad domains ----
[
  ['log min 0', { type: 'log', min: 0, max: 1000 }],
  ['log min negative', { type: 'log', min: -5, max: 1000 }],
  ['log NaN', { type: 'log', min: NaN, max: 1000 }],
  ['log Infinity', { type: 'log', min: 1, max: Infinity }],
  ['log min = max', { type: 'log', min: 10, max: 10 }],
  ['log 600 decades', { type: 'log', min: 1e-300, max: 1e300 }],
  ['lin NaN', { type: 'lin', min: NaN, max: 1 }],
  ['lin min = max', { type: 'lin', min: 5, max: 5 }],
  ['lin step 0', { type: 'lin', min: 0, max: 10, step: 0 }],
  ['lin tiny step', { type: 'lin', min: 0, max: 1e6, step: 1e-6 }],
  ['lin reversed', { type: 'lin', min: 10, max: 0 }],
  ['normal log', { type: 'log', min: 10, max: 262144 }],
  ['normal lin', { type: 'lin', min: 0, max: 262144, step: 50000 }]
].forEach(function (c) {
  var ticks = safe('ticks ' + c[0], function () { return P.makeScale(c[1], 300, 50).ticks(); });
  if (ticks) check('ticks ' + c[0] + ' (' + ticks.length + ')', ticks.length <= P.MAX_TICKS && ticks.every(function (t) { return isFinite(t.v); }));
  var y = safe('scale ' + c[0], function () { return P.makeScale(c[1], 300, 50)(5); });
  if (y !== null) check('scale value finite ' + c[0], isFinite(y));
});
check('normal log axis still has ticks', P.makeScale({ type: 'log', min: 10, max: 262144 }, 300, 50).ticks().length > 10);

// ---- bar chart ----
function bar(value, err, dots, ch) { return { channel: ch || 'red', value: value, err: err, dots: dots || [], n: dots ? dots.length : 1 }; }
function chart(name, groups, opts) {
  var o = Object.assign({ title: name, yTitle: 'y', scale: 'log', dots: true, errName: 'SD', colors: { green: '#0a0', red: '#c00' },
    channelNames: [['red', 'RFP']], refLine: null }, opts || {});
  var r = new P.SvgRenderer(600, 400);
  var geom = safe('barChart ' + name, function () { return P.barChart(r, groups, o); });
  return { geom: geom, svg: geom ? r.toString() : '' };
}
var ctrl = { name: 'BY4741', kind: 'neg', bars: [bar(14)] };
var c;
c = chart('zero value (log)', [ctrl, { name: 'zero', kind: 'plasmid', bars: [bar(0, 0, [0, 0])] }]);
check('zero → "below bg" label', /below bg/.test(c.svg));
c = chart('negative value (log)', [ctrl, { name: 'neg', kind: 'plasmid', bars: [bar(-12, 5, [-15, -9])] }]);
check('negative → "below bg" label', /below bg/.test(c.svg));
c = chart('NaN value', [ctrl, { name: 'nan', kind: 'plasmid', bars: [bar(NaN, NaN, [])] }]);
check('NaN → "n.d." label', /n\.d\./.test(c.svg));
c = chart('empty group', [ctrl, { name: 'empty', kind: 'plasmid', bars: [] }]);
check('empty group drawn', c.geom && !c.geom.empty);
c = chart('no groups at all', []);
check('no groups → "no data to plot"', /no data to plot/.test(c.svg));
c = chart('only NaN', [{ name: 'a', kind: 'plasmid', bars: [bar(NaN)] }, { name: 'b', kind: 'plasmid', bars: [bar(Infinity)] }]);
check('only NaN/Infinity → "no data to plot"', /no data to plot/.test(c.svg));
c = chart('mean − SD < 0 (log)', [ctrl, { name: 'wide', kind: 'plasmid', bars: [bar(862, 1070, [102, 1621])] }]);
check('mean − SD < 0 → error bar clipped with arrow, log axis kept', c.geom && c.geom.log === true && /<path|<line/.test(c.svg));
c = chart('all ≤ 0 on log', [{ name: 'a', kind: 'plasmid', bars: [bar(-3, 1, [-4, -2])] }, { name: 'b', kind: 'plasmid', bars: [bar(0)] }]);
check('all ≤ 0 → linear fallback with a note', c.geom && c.geom.log === false && /Linear axis/.test(c.svg));
c = chart('refLine null (the crash)', [ctrl, { name: 'p', kind: 'plasmid', bars: [bar(1760, 19, [1777, 1750])] }], { refLine: null });
check('refLine null keeps a log axis above 0', c.geom && c.geom.log === true && c.geom.ys.spec.min > 0);
c = chart('refLine 1 with small ratios', [{ name: 'r', kind: 'plasmid', bars: [bar(0.08, 0.016, [0.07, 0.09])] }], { refLine: 1, scale: 'lin' });
check('refLine 1 inside the axis', c.geom && c.geom.ys.spec.max >= 1);
c = chart('ratio for a skipped group', [{ name: 'skip', kind: 'plasmid', bars: [bar(NaN, NaN)] }, { name: 'r', kind: 'plasmid', bars: [bar(0.3, 0.02, [0.29, 0.31])] }], { refLine: 1 });
check('skipped ratio → n.d., others drawn', /n\.d\./.test(c.svg) && c.geom && !c.geom.empty);
c = chart('linear with negatives', [ctrl, { name: 'sub', kind: 'plasmid', bars: [bar(-5, 8, [-10, 0])] }], { scale: 'lin' });
check('linear axis includes negative values', c.geom && c.geom.ys.spec.min < 0);
c = chart('huge range', [{ name: 'tiny', kind: 'plasmid', bars: [bar(1e-200)] }, { name: 'big', kind: 'plasmid', bars: [bar(1e200)] }]);
check('400 decades → linear fallback', c.geom && c.geom.log === false);

print((fails ? 'FAILED ' + fails : 'ALL PASSED') + ' (' + n + ' checks)');
