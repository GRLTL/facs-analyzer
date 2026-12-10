// Control strains: name matching, expected-order check and settings comparison; G4 #1 against both blanks.
// jsc js/fcs-parser.js js/stats.js js/gating.js js/analysis.js js/groups.js js/controls.js tests/controls-check.js -- <files...>
/* global FACS, readFile, print */
var files = Array.prototype.slice.call((typeof scriptArgs !== 'undefined') ? scriptArgs : arguments);
var G = FACS.gating, R = FACS.groups, K = FACS.controls, F = FACS.fmt, labels = { green: 'GFP', red: 'RFP' };
var samples = files.map(function (p) {
  var fcs = FACS.parseFCS(readFile(p, 'binary').buffer, p.split('/').pop());
  var ch = G.resolveChannels(fcs, G.DEFAULT_CHANNELS), g = G.autoP1(fcs.data[ch.ssw], null);
  var s = { name: fcs.meta.tube, fcs: fcs, ch: ch, p1: G.rangeMask(fcs.data[ch.ssw], g.lo, g.hi) };
  s.strain = K.matchStrain([s.name, fcs.fileName]);
  s.val = function (k) { return R.intensity(fcs.data[ch[k]], s.p1, 'median').value; };
  return s;
});
print('== matching (tube name | file -> strain) ==');
samples.forEach(function (s) {
  print('  ' + s.name + ' | ' + s.fcs.fileName + ' -> ' + (s.strain ? s.strain.gene + ' ' + s.strain.fluor + ' (' + s.strain.loc + ', rank ' + s.strain.rank + ')' : '-') +
    ', group name: ' + R.groupName(s.name));
});
var entries = samples.filter(function (s) { return s.strain; }).map(function (s) { return { name: s.name, strain: s.strain, value: s.val(s.strain.channel) }; });
print('== order check (median of P1, auto gate) ==');
K.describeOrder(K.orderCheck(entries), labels, 'median').forEach(function (t) { print('  ' + t); });
print('== settings ==');
print('  ' + K.describeSettings(K.compareSettings(samples, ['FSC-A', 'SSC-A', '488-B-A', '561-C-A'])));
// G4 #1 against BY4741 + YDK901 combined (mean ± SD of the two blanks)
var blanks = samples.filter(function (s) { return /BY4741|YDK901/.test(s.name); });
var reps = samples.filter(function (s) { return R.groupName(s.name) === 'G4 #1'; });
if (blanks.length === 2 && reps.length === 2) {
  var ctl = { name: 'BY4741 + YDK901' };
  ['green', 'red'].forEach(function (k) { ctl[k] = R.summary(blanks.map(function (b) { return b.val(k); })); });
  var g = R.build([{ name: 'G4 #1', replicates: reps.map(function (s) { return { name: s.name, nP1: 1e4, green: s.val('green'), red: s.val('red'), pct: { greenAny: 0, redAny: 0, double: 0 } }; }), control: ctl }], labels)[0];
  print('== G4 #1 vs both blanks ==');
  ['green', 'red'].forEach(function (k) {
    var st = g.ch[k], v = st.vs;
    print('  ' + labels[k] + ': blanks ' + ctl[k].values.map(function (x) { return x.toFixed(2); }).join(', ') + ' -> ' + ctl[k].mean.toFixed(2) + ' ± ' + ctl[k].sd.toFixed(2) +
      ' | group ' + st.mean.toFixed(1) + ' ± ' + st.sd.toFixed(1) + ' | bg-sub ' + v.sub.toFixed(1) + ' ± ' + v.sub_sd.toFixed(1) + ' | fold ' + v.fold.toFixed(2) + ' ± ' + v.fold_sd.toFixed(2));
  });
}
