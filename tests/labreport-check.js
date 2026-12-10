// Lab-report text for every plasmid group of the practical (shared gate SSC-W 60,235–71,871, background = both blanks,
// thresholds = 99th percentile of BY4741, median of P1).
// jsc js/fcs-parser.js js/stats.js js/gating.js js/analysis.js js/groups.js js/controls.js js/labreport.js tests/labreport-check.js -- <all .fcs>
/* global FACS, readFile, print */
var files = Array.prototype.slice.call((typeof scriptArgs !== 'undefined') ? scriptArgs : arguments);
var G = FACS.gating, A = FACS.analysis, R = FACS.groups, K = FACS.controls, LR = FACS.labreport, S = FACS.stats, labels = { green: 'GFP', red: 'RFP' };
var GATE = { lo: 60235, hi: 71871 };
var samples = files.map(function (p) {
  var fcs = FACS.parseFCS(readFile(p, 'binary').buffer, p.split('/').pop());
  return { name: fcs.meta.tube, fcs: fcs, strain: K.matchStrain([fcs.meta.tube, fcs.fileName]) };
}).filter(function (s) { return !/mix/i.test(s.name); });
var by = samples.filter(function (s) { return /BY4741/.test(s.name); })[0];
var ch = G.resolveChannels(by.fcs, G.DEFAULT_CHANNELS), byP1 = G.rangeMask(by.fcs.data[ch.ssw], GATE.lo, GATE.hi);
var thr = { green: S.quantile(by.fcs.data[ch.green], byP1, 0.99), red: S.quantile(by.fcs.data[ch.red], byP1, 0.99), source: '99th percentile of BY4741' };
samples.forEach(function (s) {
  s.result = A.analyze(s, { channels: G.DEFAULT_CHANNELS, labels: labels, thresholds: thr, p1: GATE, cellGate: null });
  var c = G.resolveChannels(s.fcs, G.DEFAULT_CHANNELS);
  s.rep = { name: s.name, nP1: s.result.nP1, green: R.intensity(s.fcs.data[c.green], s.result.masks.p1, 'median').value,
    red: R.intensity(s.fcs.data[c.red], s.result.masks.p1, 'median').value,
    pct: { greenAny: s.result.pct.greenAny, redAny: s.result.pct.redAny, double: s.result.pct.double }, flags: [], extra: { kind: s.result.text.kind } };
});
var blanks = samples.filter(function (s) { return /BY4741|YDK901/.test(s.name); });
var ctl = { name: blanks.map(function (b) { return b.name; }).join(' + ') };
['green', 'red'].forEach(function (k) { ctl[k] = R.summary(blanks.map(function (b) { return b.rep[k]; })); });
var input = [], byName = {};
samples.forEach(function (s) {
  // as in the app: group key ignores case and spaces ("G2 #1" and "G2#1" are one group)
  var key = s.strain || blanks.indexOf(s) >= 0 ? s.name : R.groupName(s.name).toLowerCase().replace(/\s+/g, '');
  if (!byName[key]) { byName[key] = { name: s.strain || blanks.indexOf(s) >= 0 ? s.name : R.groupName(s.name), replicates: [], control: ctl, kind: s.strain ? 'ctrl' : blanks.indexOf(s) >= 0 ? 'neg' : 'plasmid', strain: s.strain }; input.push(byName[key]); }
  byName[key].replicates.push(s.rep);
});
var stats = R.build(input, labels);
stats.forEach(function (g, i) { g.kind = input[i].kind; g.strain = input[i].strain; });
var plasmids = stats.filter(function (g) { return g.kind === 'plasmid'; }), strains = stats.filter(function (g) { return g.strain; });
var entries = strains.map(function (g) { return { name: g.name, strain: g.strain, value: g.ch[g.strain.channel].mean }; });
var mode = typeof MODE !== 'undefined' ? MODE : 'single';
if (mode === 'compare') {
  var map = LR.DEFAULT_MAP, chans = CHANNELS;
  plasmids.forEach(function (g) { g.construct = LR.parseConstruct(g.name, map); });
  var negs = stats.filter(function (g) { return g.kind === 'neg'; });
  var cmp = K.compareSettings(samples.map(function (s) { return { name: s.name, fcs: s.fcs }; }), ['FSC-A', 'SSC-A', '488-B-A', '561-C-A']);
  var st0 = K.settingsOf(samples[0].fcs, ['FSC-A', 'SSC-A', '488-B-A', '561-C-A']);
  var volts = ['FSC-A', 'SSC-A', '488-B-A', '561-C-A'].map(function (c) { return c + ' ' + st0[c + ' voltage ($PnV)'] + ' V'; }).join(', ');
  var rep = LR.writeCompare({ groups: plasmids.filter(function (g) { return g.construct; }), channels: chans, negs: negs, strains: strains, ref: null, err: 'sd', metric: 'median',
    labels: labels, settings: { cmp: cmp, voltages: volts }, normalize: true, map: map });
  print(LR.toText('Comparison of plasmid groups', rep));
  plasmids.forEach(function (g) { if (!g.construct) print('(not parsed: ' + g.name + ')'); });
}
if (mode === 'single') plasmids.forEach(function (g) {
  var rep = LR.write({ group: g, others: plasmids.filter(function (x) { return x !== g; }), strains: strains, orderChecks: K.orderCheck(entries),
    info: { construct: '', expected: g.name === 'G4 #1' ? 'green' : 'auto', loc: g.name === 'G4 #1' ? 'nucleus' : '' }, labels: labels, metric: 'median' });
  print('==================== ' + g.name + ' ====================');
  print(LR.toText('Flow cytometry of ' + g.name, rep));
});
