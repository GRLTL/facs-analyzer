// Group statistics for replicate tubes (default: G4 #1-1 + G4 #1-2, control BY4741), printed for a hand check.
// jsc js/fcs-parser.js js/stats.js js/gating.js js/analysis.js js/groups.js tests/groups-check.js -- <files...>
/* global FACS, readFile, print */
var files = Array.prototype.slice.call((typeof scriptArgs !== 'undefined') ? scriptArgs : arguments);
var G = FACS.gating, R = FACS.groups, F = FACS.fmt;
var labels = { green: 'GFP', red: 'RFP' };
var samples = files.map(function (p) {
  var fcs = FACS.parseFCS(readFile(p, 'binary').buffer, p.split('/').pop());
  var ch = G.resolveChannels(fcs, G.DEFAULT_CHANNELS), g = G.autoP1(fcs.data[ch.ssw], null);
  var p1 = G.rangeMask(fcs.data[ch.ssw], g.lo, g.hi);
  return { name: fcs.meta.tube, fcs: fcs, ch: ch, gate: g, p1: p1 };
});
var ctrl = samples.filter(function (s) { return /BY4741/.test(s.name); })[0];
['median', 'gmean', 'mean'].forEach(function (metric) {
  function val(s, k) { return R.intensity(s.fcs.data[s.ch[k]], s.p1, metric).value; }
  var reps = samples.filter(function (s) { return R.groupName(s.name) === 'G4 #1'; }).map(function (s) {
    return { name: s.name, nP1: FACS.stats.count(s.p1), green: val(s, 'green'), red: val(s, 'red'), pct: { greenAny: 0, redAny: 0, double: 0 } };
  });
  var c = { name: ctrl.name, green: { mean: val(ctrl, 'green'), sd: NaN, sem: NaN, n: 1 }, red: { mean: val(ctrl, 'red'), sd: NaN, sem: NaN, n: 1 } };
  var g = R.build([{ name: 'G4 #1', replicates: reps, control: c }], labels)[0];
  print('== metric: ' + metric + ' ==');
  reps.forEach(function (r) { print('  ' + r.name + ': P1 ' + r.nP1 + ', GFP ' + r.green.toFixed(3) + ', RFP ' + r.red.toFixed(3)); });
  print('  control ' + c.name + ': GFP ' + c.green.mean.toFixed(3) + ', RFP ' + c.red.mean.toFixed(3));
  ['green', 'red'].forEach(function (k) {
    var st = g.ch[k], v = st.vs;
    print('  ' + labels[k] + ': mean ' + st.mean.toFixed(3) + ', SD ' + st.sd.toFixed(3) + ', SEM ' + st.sem.toFixed(3) + ', CV ' + st.cv.toFixed(2) +
      '%, bg-sub ' + v.sub.toFixed(3) + ' ± ' + v.sub_sd.toFixed(3) + ' (SD), fold ' + v.fold.toFixed(4) + ' ± ' + v.fold_sd.toFixed(4) + ' (SD) / ± ' + v.fold_sem.toFixed(4) + ' (SEM)');
  });
  print('  flags: ' + (g.flags.join('; ') || 'none'));
});
print('gates: ' + samples.map(function (s) { return s.name + ' ' + s.gate.lo + '-' + s.gate.hi; }).join(' | '));
