// Full pipeline check (parser → gating → analysis → comparison) without a browser.
// jsc js/fcs-parser.js js/stats.js js/gating.js js/analysis.js js/compare.js tests/analysis-check.js -- <files...>
// The file whose name contains "BY4741" is used as negative control, MNG/MSC as positive controls.
// A second blank (YDK901) is then analysed against its own thresholds, as the app does with several controls.
/* global FACS, readFile, print */
var files = Array.prototype.slice.call((typeof scriptArgs !== 'undefined') ? scriptArgs : arguments);
var G = FACS.gating, A = FACS.analysis, C = FACS.compare, F = FACS.fmt;
var labels = { green: 'GFP', red: 'RFP' };
var failures = 0;
function check(what, got, want, tol) {
  var ok = Math.abs(got - want) <= tol;
  if (!ok) failures++;
  print((ok ? '  PASS ' : '  FAIL ') + what + ': got ' + got + ', expected ' + want + ' ± ' + tol);
}

var samples = files.map(function (p) {
  var u8 = readFile(p, 'binary');
  var fcs = FACS.parseFCS(u8.buffer, p.split('/').pop());
  return { fcs: fcs, name: fcs.meta.tube || fcs.fileName };
});
var roles = samples.map(function (s) { return /BY4741/i.test(s.name) ? 'neg' : (/MNG|MSC/.test(s.name) ? 'pos' : ''); });

function p1For(s) { var ch = G.resolveChannels(s.fcs, G.DEFAULT_CHANNELS); return G.autoP1(s.fcs.data[ch.ssw], null); }

// Thresholds = 99th percentile of P1 in the negative control.
var negS = samples[roles.indexOf('neg')];
var negCh = G.resolveChannels(negS.fcs, G.DEFAULT_CHANNELS), negP1g = p1For(negS);
var negMask = G.rangeMask(negS.fcs.data[negCh.ssw], negP1g.lo, negP1g.hi);
var thr = {
  green: FACS.stats.quantile(negS.fcs.data[negCh.green], negMask, 0.99),
  red: FACS.stats.quantile(negS.fcs.data[negCh.red], negMask, 0.99),
  source: '99th percentile of ' + negS.name
};

var results = samples.map(function (s) {
  return A.analyze(s, { channels: G.DEFAULT_CHANNELS, labels: labels, thresholds: thr, p1: p1For(s), cellGate: G.DEFAULT_CELL_GATE });
});

results.forEach(function (r) {
  print('==== ' + r.name + ' ====');
  r.populations.forEach(function (p) {
    print('  ' + new Array(p.depth + 1).join('  ') + p.name + ': ' + F.int(p.events) + '  ' + F.pct(p.pctParent) + ' parent  ' + F.pct(p.pctTotal) + ' total');
  });
  print('  FSC-A mean all ' + F.int(r.means.fscAll) + ' / P1 ' + F.int(r.means.fscP1) + '; SSC-A mean all ' + F.int(r.means.sscAll) + ' / P1 ' + F.int(r.means.sscP1));
  r.text.paragraphs.forEach(function (t) { print('  > ' + t); });
  if (r.name === 'G3#1-2') {
    print('  -- FACSDiva reference values --');
    check('events', r.n, 30238, 0);
    check('FSC-A mean (all events)', Math.round(r.means.fscAll), 65506, 0);
    check('P1 events (auto gate)', r.nP1, 13038, 100);
    check('P1 % (auto gate)', +r.p1Pct.toFixed(1), 43.1, 0.2);
    check('FSC-A mean P1 (auto gate)', Math.round(r.means.fscP1), 46812, 150);
  }
});

var cmp = C.build(results, roles, -1);
print('==== Comparison ====');
C.describe(cmp).forEach(function (t) { print('  > ' + t); });
// ---- second blank: thresholds from its own P1 ----
var blankIdx = -1;
samples.forEach(function (s, i) { if (/YDK901/i.test(s.name)) blankIdx = i; });
if (blankIdx >= 0) {
  var b = samples[blankIdx], bCh = G.resolveChannels(b.fcs, G.DEFAULT_CHANNELS), bP1 = p1For(b);
  var bMask = G.rangeMask(b.fcs.data[bCh.ssw], bP1.lo, bP1.hi);
  var bThr = {
    green: FACS.stats.quantile(b.fcs.data[bCh.green], bMask, 0.99),
    red: FACS.stats.quantile(b.fcs.data[bCh.red], bMask, 0.99),
    source: '99th percentile of ' + b.name
  };
  var rb = A.analyze(b, { channels: G.DEFAULT_CHANNELS, labels: labels, thresholds: bThr, p1: bP1, cellGate: G.DEFAULT_CELL_GATE });
  print('==== ' + b.name + ' against its own thresholds (GFP > ' + F.num(bThr.green) + ', RFP > ' + F.num(bThr.red) + ') ====');
  rb.text.paragraphs.forEach(function (t) { print('  > ' + t); });
  check('blank GFP+ % with own thresholds', +rb.pct.greenAny.toFixed(1), 1, 0.3);
  check('blank spillover flags with BY4741 thresholds', results[blankIdx].text.flags.filter(function (f) { return /spillover/i.test(f); }).length, 0, 0);
  var roles2 = roles.slice(); roles2[blankIdx] = 'neg';
  var res2 = results.slice(); res2[blankIdx] = rb;
  var negR = results[roles.indexOf('neg')];
  // G3/G4 transformants against the YDK901 blank, PDR5 controls against BY4741.
  var ctrl2 = samples.map(function (s, i) { return roles2[i] === 'neg' ? res2[i] : (/PDR5/.test(s.name) ? negR : rb); });
  print('==== Comparison with two blanks ====');
  C.describe(C.build(res2, roles2, -1, ctrl2)).forEach(function (t) { print('  > ' + t); });
}
// ---- G4 #1-1: match the FACSDiva P1 count (10,000 of 21,123 = 47.3 %) and analyse without a negative control ----
samples.forEach(function (s, i) {
  if (s.name !== 'G4 #1-1') return;
  var ch = G.resolveChannels(s.fcs, G.DEFAULT_CHANNELS), auto = p1For(s);
  var g = G.matchCount(s.fcs.data[ch.ssw], null, auto, auto.peak, 10000);
  var rm = A.analyze(s, { channels: G.DEFAULT_CHANNELS, labels: labels, thresholds: thr, p1: g, cellGate: G.DEFAULT_CELL_GATE });
  print('==== G4 #1-1 with P1 matched to FACSDiva: SSC-W ' + g.lo.toFixed(1) + '–' + g.hi.toFixed(1) + ' (auto ' + auto.lo + '–' + auto.hi + ') ====');
  check('P1 events (matched gate)', rm.nP1, 10000, 0);
  check('P1 % (matched gate)', +rm.p1Pct.toFixed(1), 47.3, 0);
  var rp = A.analyze(s, { channels: G.DEFAULT_CHANNELS, labels: labels, thresholds: { green: 100, red: 100, source: 'set manually', provisional: true }, p1: g, cellGate: G.DEFAULT_CELL_GATE });
  print('==== G4 #1-1 without a negative control (thresholds 100 / 100) ====');
  rp.text.paragraphs.forEach(function (t, k) { print('  ' + (rp.text.warn.indexOf(k) >= 0 ? '!' : '>') + ' ' + t); });
  check('provisional warning present', rp.text.warn.filter(function (k) { return /^Provisional/.test(rp.text.paragraphs[k]); }).length, 1, 0);
});
print(failures ? failures + ' CHECK(S) FAILED' : 'All checks passed.');
