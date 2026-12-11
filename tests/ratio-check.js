// Ratio calculator: hand-checked numbers and edge cases.
// jsc js/stats.js js/analysis.js js/groups.js js/ratio.js tests/ratio-check.js
/* global FACS, print */
var RA = FACS.ratio, R = FACS.groups, fails = 0, n = 0;
function near(a, b, tol) { return Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)); }
function check(name, cond, info) { n++; if (!cond) { fails++; print('FAIL ' + name + (info ? ' — ' + info : '')); } else print('ok   ' + name + (info ? ' (' + info + ')' : '')); }
function side(name, values, ch, bg) { var s = R.summary(values); return { name: name, channel: ch || 'red', n: s.n, mean: s.mean, sd: s.sd, sem: s.sem, values: s.values, bgMean: bg ? bg[0] : NaN, bgSd: bg ? bg[1] : NaN }; }

// G1 synP-RFP / G1 TEF-RFP (median of P1, shared gate): 1777, 1750 vs 13409, 12414
var bg = [20.5, 9.2];
var r = RA.compute(side('G1 synP-RFP', [1777, 1750], 'red', bg), side('G1 TEF-RFP', [13409, 12414], 'red', bg), { err: 'sd' });
// by hand: a = 1763.5 ± 19.09, b = 12911.5 ± 703.6 → 0.13658; rel = √((19.09/1763.5)² + (703.6/12911.5)²) = 0.05556 → ± 0.00759
check('ratio G1 synP/TEF', near(r.ratio, 0.13658, 1e-4), r.ratio.toFixed(5));
check('propagated SD', near(r.err, 0.00759, 2e-3), r.err.toFixed(5));
check('log2', near(r.log2, Math.log(0.13658) / Math.LN2, 1e-4), r.log2.toFixed(3));
check('replicate ratios', r.reps.length === 2 && near(r.reps[0], 1777 / 12911.5, 1e-6), r.reps.map(function (x) { return x.toFixed(4); }).join(', '));
var rs = RA.compute(side('a', [1777, 1750]), side('b', [13409, 12414]), { err: 'sem' });
check('SEM smaller than SD', rs.err < r.err && near(rs.err, r.err / Math.SQRT2, 1e-6), rs.err.toFixed(5));
// background subtraction: (1763.5 − 20.5) / (12911.5 − 20.5) = 0.13521
var rb = RA.compute(side('a', [1777, 1750], 'red', bg), side('b', [13409, 12414], 'red', bg), { bgSub: true, err: 'sd' });
check('background-subtracted ratio', near(rb.ratio, 1743 / 12891, 1e-6), rb.ratio.toFixed(5));
check('background SD propagated', rb.num.err > 19.09 && near(rb.num.err, Math.sqrt(19.0919 * 19.0919 + 9.2 * 9.2), 1e-3), rb.num.err.toFixed(2));
// denominator at background
var rz = RA.compute(side('a', [1777, 1750], 'red', bg), side('G2 TEF-RFP', [34], 'red', bg), { err: 'sd' });
check('denominator at background flagged', rz.ok && rz.notes.some(function (t) { return /background level/.test(t); }));
// subtraction makes the denominator ≤ 0
var rn = RA.compute(side('a', [1777]), side('b', [15], 'red', [20.5, 9.2]), { bgSub: true });
check('denominator ≤ 0 → not determinable', !rn.ok && !isFinite(rn.ratio) && /not determinable/.test(rn.notes[0]));
// single tubes
var r1 = RA.compute(side('a', [500]), side('b', [250]), {});
check('single tubes: ratio 2, no error', r1.ratio === 2 && !isFinite(r1.err) && /single tubes/.test(r1.notes.join()));
// different channels
var rc = RA.compute(side('a', [500, 520], 'green'), side('b', [250, 260], 'red'), {});
check('different channels noted', /different channels/.test(rc.notes.join()));
// NaN input
var rnan = RA.compute(side('a', []), side('b', [250, 260]), {});
check('empty numerator → not determinable', !rnan.ok);
print((fails ? 'FAILED ' + fails : 'ALL PASSED') + ' (' + n + ' checks)');
