/*
 * Multi-sample comparison: summary table, fold changes, replicate groups and the written comparison.
 * Input: per-sample results from FACS.analysis.analyze plus roles. No DOM, no drawing.
 */
var FACS = (typeof FACS !== 'undefined') ? FACS : {};

(function (FACS) {
  'use strict';
  var S = FACS.stats, F = FACS.fmt;
  var C = {};

  C.LIKE_CONTROL_FOLD = 1.5;     // a sample "looks like the control" if both median fold changes are below this ...
  C.LIKE_CONTROL_PCT = 5;        // ... and its % positive in each channel is within this many points of the control
  C.OUTLIER_PCT = 10;            // replicate outlier: % positive differs from the rest of its group by more than this ...
  C.OUTLIER_FOLD = 1.5;          // ... or its median differs by more than this factor

  // "G3#1-2" -> {key: "g3#1", rep: "2"}; names without a trailing -N or _N stay ungrouped.
  C.replicateKey = function (name) {
    var t = String(name).toLowerCase().replace(/\s+/g, ''); // "G3 #1-2" and "G3#1-2" are the same
    var m = /^(.*?)[-_](\d+)$/.exec(t);
    if (m && /[a-z#]/.test(m[1])) return { key: m[1], rep: m[2] };
    return { key: t, rep: null };
  };

  C.groupReplicates = function (names) {
    var groups = {};
    names.forEach(function (n, i) {
      var k = C.replicateKey(n);
      if (k.rep === null) return;
      (groups[k.key] = groups[k.key] || []).push(i);
    });
    var out = [];
    for (var k in groups) if (groups[k].length >= 2) out.push({ key: k, members: groups[k] });
    return out;
  };

  function ratio(a, b) { return (isFinite(a) && isFinite(b) && b > 0 && a > 0) ? a / b : NaN; }

  function ctrlSummary(r) {
    return r ? { name: r.name, greenAny: r.pct.greenAny, redAny: r.pct.redAny, medGreen: r.medians.greenP1, medRed: r.medians.redP1 } : null;
  }

  // results: array of analysis results; roles: array of 'neg' | 'pos' | '' ; refIndex: index or -1;
  // controls (optional): for each result, the analysis result of its own negative control (blank of the same strain
  // background), which may or may not be in `results`. Default: the first sample marked 'neg'.
  C.build = function (results, roles, refIndex, controls) {
    var negIdx = roles.indexOf('neg');
    if (!controls) controls = results.map(function () { return negIdx >= 0 ? results[negIdx] : null; });
    var ref = refIndex >= 0 ? results[refIndex] : null;
    var Lb = results.length ? results[0].labels : { green: 'green', red: 'red' };
    var rows = results.map(function (r, i) {
      var neg = controls[i];
      return {
        index: i,
        name: r.name,
        role: roles[i] || '',
        control: neg ? neg.name : '',
        ctrl: ctrlSummary(neg),
        events: r.n,
        p1: r.nP1,
        p1Pct: r.p1Pct,
        greenOnly: r.pct.green, redOnly: r.pct.red, double: r.pct.double, negative: r.pct.neg,
        greenAny: r.pct.greenAny, redAny: r.pct.redAny,
        medGreen: r.medians.greenP1, medRed: r.medians.redP1,
        medGreenPos: r.medians.greenPos, medRedPos: r.medians.redPos,
        fcGreen: neg ? ratio(r.medians.greenP1, neg.medians.greenP1) : NaN,
        fcRed: neg ? ratio(r.medians.redP1, neg.medians.redP1) : NaN,
        refGreen: ref ? ratio(r.medians.greenP1, ref.medians.greenP1) : NaN,
        refRed: ref ? ratio(r.medians.redP1, ref.medians.redP1) : NaN,
        qcFlags: r.text.flags.length,
        flags: r.text.flags
      };
    });

    var names = results.map(function (r) { return r.name; });
    var groups = C.groupReplicates(names).map(function (g) {
      var mem = g.members.map(function (i) { return rows[i]; });
      var stat = {};
      ['greenAny', 'redAny', 'double', 'medGreen', 'medRed', 'fcGreen', 'fcRed'].forEach(function (f) {
        var v = mem.map(function (m) { return m[f]; }).filter(isFinite);
        stat[f] = { mean: v.length ? v.reduce(function (a, b) { return a + b; }, 0) / v.length : NaN, sd: S.sd(v), n: v.length };
      });
      // Outliers: with ≥ 3 replicates compare each one to the group median (robust to the outlier itself);
      // with 2 replicates compare them with each other.
      var outliers = [];
      function groupMedian(f) {
        var v = mem.map(function (m) { return m[f]; }).sort(function (a, b) { return a - b; });
        return S.quantileSorted(v, 0.5);
      }
      mem.forEach(function (m, k) {
        function avg(f) { return mem.length >= 3 ? groupMedian(f) : mem[1 - k][f]; }
        var why = [];
        ['greenAny', 'redAny'].forEach(function (f) {
          var dlt = m[f] - avg(f);
          if (Math.abs(dlt) > C.OUTLIER_PCT) why.push((f === 'greenAny' ? Lb.green : Lb.red) + '+ ' + F.pct(m[f]) + ' vs ' + F.pct(avg(f)));
        });
        ['medGreen', 'medRed'].forEach(function (f) {
          var q = ratio(m[f], avg(f));
          if (isFinite(q) && (q > C.OUTLIER_FOLD || q < 1 / C.OUTLIER_FOLD)) why.push('median ' + (f === 'medGreen' ? Lb.green : Lb.red) + ' ' + F.num(m[f]) + ' vs ' + F.num(avg(f)));
        });
        if (why.length && mem.length >= 3) outliers.push({ name: m.name, why: why });
        else if (why.length && mem.length === 2 && k === 0) outliers.push({ name: g.key, why: why, pair: true });
      });
      return { key: g.key, members: mem.map(function (m) { return m.name; }), stat: stat, outliers: outliers };
    });

    // Distinct negative controls in use (by name), in order of first use.
    var ctrls = [], seen = {};
    controls.forEach(function (c) { if (c && !seen[c.name]) { seen[c.name] = true; ctrls.push(ctrlSummary(c)); } });
    return { rows: rows, groups: groups, controls: ctrls, refIndex: refIndex, labels: results.length ? results[0].labels : null };
  };

  // Written comparison.
  C.describe = function (cmp) {
    var rows = cmp.rows, L = cmp.labels, paras = [];
    if (!rows.length) return [];
    var ctrls = cmp.controls || [], neg = ctrls.length > 0;
    var samples = rows.filter(function (r) { return r.role !== 'neg'; });
    function ctrlText(c) {
      return c.name + ' (' + F.pct(c.greenAny) + ' ' + L.green + '+, ' + F.pct(c.redAny) + ' ' + L.red +
        '+; median ' + L.green + ' ' + F.num(c.medGreen) + ', ' + L.red + ' ' + F.num(c.medRed) + ')';
    }

    if (ctrls.length === 1) {
      paras.push('Negative control: ' + ctrlText(ctrls[0]) + '. Fold changes below are ratios of P1 medians to this control.');
    } else if (ctrls.length > 1) {
      var t0 = 'Negative controls / blanks: ' + ctrls.map(ctrlText).join('; ') + '. Each sample is compared with its own control (' +
        ctrls.map(function (c) {
          var users = samples.filter(function (r) { return r.control === c.name; }).map(function (r) { return r.name; });
          return c.name + ': ' + (users.length ? users.join(', ') : 'no other sample');
        }).join('; ') + '); fold changes are ratios of P1 medians to that control.';
      var a = ctrls[0];
      ctrls.slice(1).forEach(function (b) {
        var fg = ratio(b.medGreen, a.medGreen), fr = ratio(b.medRed, a.medRed);
        if (isFinite(fg) && isFinite(fr) && (Math.max(fg, fr) >= C.OUTLIER_FOLD || Math.min(fg, fr) <= 1 / C.OUTLIER_FOLD)) {
          t0 += ' The controls differ in autofluorescence: ' + b.name + ' has ' + F.fold(fg) + ' the median ' + L.green + ' and ' + F.fold(fr) +
            ' the median ' + L.red + ' of ' + a.name + ', so samples must be compared with the blank of their own strain background.';
        }
      });
      (cmp.crossControls || []).forEach(function (x) {
        if (x.greenPct > C.LIKE_CONTROL_PCT || x.redPct > C.LIKE_CONTROL_PCT) {
          t0 += ' With the thresholds of ' + x.from + ', ' + F.pct(x.greenPct) + ' of ' + x.to + ' would count as ' + L.green + '+ and ' +
            F.pct(x.redPct) + ' as ' + L.red + '+.';
        }
      });
      paras.push(t0);
    } else {
      paras.push('No negative control is marked, so fold changes cannot be calculated.');
    }

    var pos = rows.filter(function (r) { return r.role === 'pos'; });
    if (pos.length) {
      paras.push('Positive controls: ' + pos.map(function (p) {
        return p.name + ' — ' + F.pct(p.greenAny) + ' ' + L.green + '+ (' + F.fold(p.fcGreen) + '), ' + F.pct(p.redAny) + ' ' + L.red + '+ (' + F.fold(p.fcRed) + ')';
      }).join('; ') + '.');
    }

    ['green', 'red'].forEach(function (role) {
      var any = role + 'Any', med = role === 'green' ? 'medGreen' : 'medRed', fc = role === 'green' ? 'fcGreen' : 'fcRed';
      var cand = samples.filter(function (r) { return r.role !== 'pos'; });
      if (cand.length < 1) cand = samples;
      if (!cand.length) return;
      var sorted = cand.slice().sort(function (a, b) { return b[med] - a[med]; });
      var hiS = sorted[0], loS = sorted[sorted.length - 1];
      if (hiS.ctrl && !(hiS[fc] >= 2) && hiS[any] - hiS.ctrl[any] < C.LIKE_CONTROL_PCT) {
        paras.push(L[role] + ': no sample is clearly above its negative control (highest: ' + hiS.name + ', ' + F.fold(hiS[fc]) + ', ' +
          F.pct(hiS[any]) + ' positive vs ' + F.pct(hiS.ctrl[any]) + ' in ' + hiS.ctrl.name + ').');
        return;
      }
      var t =L[role] + ': highest in ' + hiS.name + ' (median ' + F.num(hiS[med]) + (neg ? ', ' + F.fold(hiS[fc]) + ' control' : '') + ', ' + F.pct(hiS[any]) + ' positive)';
      if (sorted.length > 1) t += ', lowest in ' + loS.name + ' (median ' + F.num(loS[med]) + (neg ? ', ' + F.fold(loS[fc]) : '') + ', ' + F.pct(loS[any]) + ' positive)';
      t += '.';
      if (neg && sorted.length > 2) {
        t += ' Fold changes: ' + sorted.map(function (r) { return r.name + ' ' + F.fold(r[fc]); }).join(', ') + '.';
      }
      paras.push(t);
    });

    if (neg) {
      var like = samples.filter(function (r) {
        return r.role !== 'pos' && r.ctrl && r.fcGreen < C.LIKE_CONTROL_FOLD && r.fcRed < C.LIKE_CONTROL_FOLD &&
          Math.abs(r.greenAny - r.ctrl.greenAny) < C.LIKE_CONTROL_PCT && Math.abs(r.redAny - r.ctrl.redAny) < C.LIKE_CONTROL_PCT;
      });
      if (like.length) paras.push('Indistinguishable from the negative control (both fold changes < ' + C.LIKE_CONTROL_FOLD + '× and % positive within ' +
        C.LIKE_CONTROL_PCT + ' points): ' + like.map(function (r) { return r.name; }).join(', ') + '.');
    }

    cmp.groups.forEach(function (g) {
      var s = g.stat;
      function ms(f, fmt) { return fmt(s[f].mean) + ' ± ' + (isFinite(s[f].sd) ? fmt(s[f].sd) : '–'); }
      var t = 'Replicates ' + g.members.join(', ') + ' (n = ' + g.members.length + '): ' + L.green + '+ ' + ms('greenAny', function (x) { return F.pct(x); }) +
        ', ' + L.red + '+ ' + ms('redAny', function (x) { return F.pct(x); }) +
        ', median ' + L.green + ' ' + ms('medGreen', F.num) + ', median ' + L.red + ' ' + ms('medRed', F.num);
      if (neg) t += ', fold change ' + L.green + ' ' + ms('fcGreen', function (x) { return x.toFixed(1); }) + '×, ' + L.red + ' ' + ms('fcRed', function (x) { return x.toFixed(1); }) + '×';
      t += ' (mean ± SD).';
      g.outliers.forEach(function (o) {
        t += o.pair ? ' The two replicates disagree (' + o.why.join('; ') + ').' : ' ' + o.name + ' deviates from its replicates (' + o.why.join('; ') + ').';
      });
      paras.push(t);
    });

    var flagged = rows.filter(function (r) { return r.qcFlags; });
    if (flagged.length) {
      paras.push('Quality problems: ' + flagged.map(function (r) { return r.name + ' — ' + r.flags.map(function (f) { return f.split(':')[0].toLowerCase(); }).join(', '); }).join('; ') + '.');
    } else {
      paras.push('No sample has quality flags.');
    }
    return paras;
  };

  C.CSV_COLUMNS = [
    ['name', 'Sample'], ['role', 'Role'], ['control', 'Control'], ['events', 'Events'], ['p1', 'P1 events'], ['p1Pct', 'P1 % total'],
    ['greenOnly', '%{g}+ only'], ['redOnly', '%{r}+ only'], ['double', '%double+'], ['negative', '%negative'],
    ['greenAny', '%{g}+ (all)'], ['redAny', '%{r}+ (all)'],
    ['medGreen', 'Median {g} (P1)'], ['medRed', 'Median {r} (P1)'],
    ['medGreenPos', 'Median {g} ({g}+)'], ['medRedPos', 'Median {r} ({r}+)'],
    ['fcGreen', 'Fold {g} vs neg'], ['fcRed', 'Fold {r} vs neg'],
    ['refGreen', 'Fold {g} vs ref'], ['refRed', 'Fold {r} vs ref'], ['qcFlags', 'QC flags']
  ];

  C.columnTitle = function (title, labels) {
    return title.replace(/\{g\}/g, labels.green).replace(/\{r\}/g, labels.red);
  };

  FACS.compare = C;
})(FACS);
