// jsc js/stats.js js/analysis.js js/compare.js tests/replicates-check.js
/* global FACS, print */
var C = FACS.compare;
['G3#1-1', 'G3#1-2', 'G3 #1-3', 'G4 #1-1', 'g4 BY4741', 'G3-PDR5-MNG', 'G3-PDR5-MSC', 'Sample_2'].forEach(function (n) {
  var k = C.replicateKey(n); print(n + ' -> ' + k.key + (k.rep ? ' rep ' + k.rep : ' (ungrouped)'));
});
print(JSON.stringify(C.groupReplicates(['G3#1-1', 'G3#1-2', 'G3 #1-3', 'G4 #1-1', 'g4 BY4741'])));
// Fake results to exercise mean ± SD and outlier text.
function fake(name, g, med) {
  return { name: name, n: 20000, nP1: 9000, p1Pct: 45, labels: { green: 'GFP', red: 'RFP' },
    pct: { green: g, red: 0, double: 0, neg: 100 - g, greenAny: g, redAny: 0.5 },
    medians: { greenP1: med, redP1: 15, greenPos: med, redPos: NaN }, text: { flags: [] } };
}
var res = [fake('BY4741', 1, 55), fake('G3#1-1', 90, 700), fake('G3#1-2', 92, 680), fake('G3#1-3', 60, 300)];
var cmp = C.build(res, ['neg', '', '', ''], -1);
C.describe(cmp).forEach(function (t) { print('> ' + t); });
