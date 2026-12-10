/*
 * Replicate groups (biological replicates of one plasmid): per-replicate intensity, group mean, SD, SEM, CV,
 * background subtraction and fold change vs the negative control with propagated error.
 * Each replicate counts once — events are never pooled across replicates. No DOM, no drawing.
 */
var FACS = (typeof FACS !== 'undefined') ? FACS : {};

(function (FACS) {
  'use strict';
  var S = FACS.stats, F = FACS.fmt;
  var R = {};

  R.CV_FLAG = 20;          // flag a group if the replicate CV (SD / mean) is above this % ...
  R.BACKGROUND_FOLD = 2;   // ... in a channel where the group is at least this many times the control (else: background level)
  R.MIN_P1 = 1000;         // replicates with fewer P1 events are flagged as unreliable

  R.METRICS = {
    median: { label: 'Median', short: 'median' },
    gmean: { label: 'Geometric mean', short: 'geo. mean' },
    mean: { label: 'Mean', short: 'mean' }
  };

  // Suggested group = tube name without a trailing "-<number>" ("G4 #1-2" -> "G4 #1"). Names without a numeric
  // suffix stay on their own, so "G3-PDR5-MNG" and "G3-PDR5-MSC" are not merged into "G3-PDR5".
  R.groupName = function (name) {
    var m = /^(.*\S)\s*-\s*\d+$/.exec(String(name).trim());
    return m ? m[1] : String(name).trim();
  };
  // names -> [{name, members: [index]}] in order of first appearance
  R.suggest = function (names) {
    var out = [], byName = {};
    names.forEach(function (n, i) {
      var g = R.groupName(n), key = g.toLowerCase().replace(/\s+/g, '');
      if (!byName[key]) { byName[key] = { name: g, members: [] }; out.push(byName[key]); }
      byName[key].members.push(i);
    });
    return out;
  };

  // Intensity of one replicate: metric over the P1 events.
  // Geometric mean uses the events with value > 0 only (log of ≤ 0 is undefined); `excluded` counts the rest.
  R.intensity = function (col, mask, metric) {
    if (metric === 'median') return { value: S.median(col, mask), excluded: 0 };
    if (metric === 'mean') return { value: S.mean(col, mask), excluded: 0 };
    var s = 0, n = 0, ex = 0;
    for (var i = 0; i < col.length; i++) {
      if (mask && !mask[i]) continue;
      if (col[i] > 0) { s += Math.log(col[i]); n++; } else ex++;
    }
    return { value: n ? Math.exp(s / n) : NaN, excluded: ex, total: n + ex };
  };

  // values -> {n, mean, sd (n − 1), sem, cv %}
  R.summary = function (values) {
    var v = values.filter(isFinite), n = v.length;
    var mean = n ? v.reduce(function (a, b) { return a + b; }, 0) / n : NaN;
    var sd = n >= 2 ? Math.sqrt(v.reduce(function (a, b) { return a + (b - mean) * (b - mean); }, 0) / (n - 1)) : NaN;
    return { n: n, mean: mean, sd: sd, sem: sd / Math.sqrt(n), cv: 100 * sd / mean, values: v };
  };

  // Background subtraction and fold change vs control, propagating SD and SEM (control error is 0 for a single tube):
  //   sub = m − c,           err(sub) = √(e_m² + e_c²)
  //   fold = m / c,          err(fold) = fold · √((e_m / m)² + (e_c / c)²)
  function vsControl(g, c) {
    if (!c || !(c.mean > 0)) return null;
    function z(x) { return isFinite(x) ? x : 0; }
    var o = { control: c.name, controlMean: c.mean, controlSd: c.sd, controlN: c.n, sub: g.mean - c.mean, fold: g.mean / c.mean };
    ['sd', 'sem'].forEach(function (e) {
      o['sub_' + e] = Math.sqrt(z(g[e]) * z(g[e]) + z(c[e]) * z(c[e]));
      o['fold_' + e] = o.fold * Math.sqrt(Math.pow(z(g[e]) / g.mean, 2) + Math.pow(z(c[e]) / c.mean, 2));
      if (!isFinite(g[e])) { o['sub_' + e] = NaN; o['fold_' + e] = NaN; }
    });
    return o;
  }

  // groups: [{name, role, replicates: [{name, nP1, green, red, pct: {greenAny, redAny, double}, flags}],
  //           control: {name, green: {mean, sd, sem, n}, red: {...}} | null}]
  // Returns the same groups with per-channel statistics and flags added.
  R.build = function (groups, labels) {
    return groups.map(function (g) {
      var out = { name: g.name, role: g.role || '', replicates: g.replicates, control: g.control ? g.control.name : '', n: g.replicates.length, ch: {}, pct: {}, flags: [] };
      ['green', 'red'].forEach(function (k) {
        var st = R.summary(g.replicates.map(function (r) { return r[k]; }));
        st.vs = g.control ? vsControl(st, Object.assign({ name: g.control.name }, g.control[k])) : null;
        st.background = st.vs ? st.vs.fold < R.BACKGROUND_FOLD : null;
        st.cvFlag = st.n >= 2 && st.cv > R.CV_FLAG;
        out.ch[k] = st;
      });
      ['greenAny', 'redAny', 'double'].forEach(function (k) { out.pct[k] = R.summary(g.replicates.map(function (r) { return r.pct[k]; })); });
      ['green', 'red'].forEach(function (k) {
        var st = out.ch[k];
        if (st.cvFlag && !st.background) {
          out.flags.push(labels[k] + ': replicates differ (CV ' + st.cv.toFixed(0) + '%, values ' + st.values.map(F.num).join(' vs ') + ')');
        }
      });
      g.replicates.forEach(function (r) {
        if (r.nP1 < R.MIN_P1) out.flags.push(r.name + ': only ' + F.int(r.nP1) + ' P1 events');
      });
      return out;
    });
  };

  // Written summary of the group table (the plasmid comparison itself is written separately).
  R.describe = function (groups, labels, metric) {
    var paras = [], M = R.METRICS[metric].label.toLowerCase();
    var multi = groups.filter(function (g) { return g.n >= 2; }), single = groups.filter(function (g) { return g.n === 1; });
    if (!groups.length) return ['No groups defined.'];
    paras.push(groups.length + ' group' + (groups.length > 1 ? 's' : '') + ': ' + multi.length + ' with replicates (' +
      multi.map(function (g) { return g.name + ' n = ' + g.n; }).join(', ') + ')' + (single.length ? ', ' + single.length + ' single tube' + (single.length > 1 ? 's' : '') +
      ' without replicates (' + single.map(function (g) { return g.name; }).join(', ') + '; no SD)' : '') +
      '. Values are the ' + M + ' of P1 per replicate, averaged over replicates.');
    var flagged = groups.filter(function (g) { return g.flags.length; });
    if (flagged.length) paras.push('Check: ' + flagged.map(function (g) { return g.name + ' — ' + g.flags.join('; '); }).join('. ') + '.');
    else if (multi.length) paras.push('Replicates agree within ' + R.CV_FLAG + '% CV in every channel with signal above background.');
    var bg = [];
    multi.forEach(function (g) {
      ['green', 'red'].forEach(function (k) {
        var st = g.ch[k];
        if (st.background && st.cv > R.CV_FLAG) bg.push(g.name + ' ' + labels[k] + ' (CV ' + st.cv.toFixed(0) + '%)');
      });
    });
    if (bg.length) paras.push('Not flagged because the signal is at background level (< ' + R.BACKGROUND_FOLD + '× the negative control), where small absolute differences give a large CV: ' + bg.join(', ') + '.');
    if (metric === 'median') paras.push('Medians near background move in coarse steps: the instrument stores ' + labels.red +
      ' area values in steps of about 1.4 units (the area scaling factor), so two replicates can have exactly the same median and an SD of 0 there.');
    if (metric === 'gmean') paras.push('Geometric means use only events > 0; near background (e.g. ' + labels.red + ' in ' + labels.green + '-only cells) a large share of events is ≤ 0 and excluded, so the geometric mean is biased upwards there.');
    return paras;
  };

  // ---------- bar chart data ----------
  // stats: output of build (with .kind: 'neg' | 'ctrl' | 'plasmid' and optional .strain);
  // o: {channels: ['green'] | ['red'] | ['green','red'], err: 'sd'|'sem', norm: 'none'|'neg'|'ref', ref: group (for 'ref')}
  // -> [{name, kind, strain, bars: [{channel, value, err, dots: [replicate values], n}]}]
  R.chartData = function (stats, o) {
    return stats.map(function (g) {
      return {
        name: g.name, kind: g.kind, strain: g.strain, id: g.id,
        bars: o.channels.map(function (k) {
          var b = bar(k);
          b.background = g.ch[k].background === true;
          return b;
        })
      };
      function bar(k) {
          var st = g.ch[k], e = st[o.err], div = 1, rel = 0, val = st.mean;
          if (o.norm === 'neg') {
            if (!st.vs) return { channel: k, value: NaN, err: NaN, dots: [], n: st.n };
            div = st.vs.controlMean;
            return { channel: k, value: st.vs.fold, err: st.vs['fold_' + o.err], dots: st.values.map(function (x) { return x / div; }), n: st.n };
          }
          if (o.norm === 'ref' && o.ref) {
            var r = o.ref.ch[k];
            div = r.mean;
            if (o.ref === g) rel = (isFinite(e) ? e / st.mean : NaN);
            else rel = Math.sqrt(Math.pow(isFinite(e) ? e / st.mean : 0, 2) + Math.pow(isFinite(r[o.err]) ? r[o.err] / r.mean : 0, 2));
            if (!isFinite(e) && !isFinite(r[o.err])) rel = NaN;
            return { channel: k, value: val / div, err: (val / div) * rel, dots: st.values.map(function (x) { return x / div; }), n: st.n };
          }
          return { channel: k, value: val, err: e, dots: st.values, n: st.n };
      }
    });
  };

  // Written comparison of the plasmid groups in the chart. ctx: {labels, metric, err, norm, refName, settingsText, orderTexts}
  R.describeChart = function (data, ctx) {
    var L = ctx.labels, paras = [], M = R.METRICS[ctx.metric].label.toLowerCase();
    var errName = ctx.err === 'sd' ? 'SD' : 'SEM';
    var unit = ctx.norm === 'neg' ? 'fold vs negative control' : ctx.norm === 'ref' ? 'relative to ' + ctx.refName + ' (= 1)' : M + ' intensity';
    var plasmids = data.filter(function (g) { return g.kind === 'plasmid'; });
    var ctrls = data.filter(function (g) { return g.kind === 'ctrl' && g.strain; });
    function fmtV(x) { return ctx.norm === 'none' ? F.num(x) : (Math.abs(x) >= 10 ? x.toFixed(1) : x.toFixed(2)) + (ctx.norm === 'neg' ? '×' : ''); }
    var nList = plasmids.map(function (g) { return g.bars[0].n; });
    if (!plasmids.length) paras.push('No plasmid groups are selected for the chart.');
    var chans = data.length ? data[0].bars.map(function (b) { return b.channel; }) : [];
    chans.forEach(function (k, ci) {
      var all = plasmids.map(function (g) { return { name: g.name, b: g.bars[ci] }; }).filter(function (x) { return isFinite(x.b.value); })
        .sort(function (a, b) { return b.b.value - a.b.value; });
      if (!all.length) return;
      var t = L[k] + ' (' + unit + ', mean ± ' + errName + ' of the replicates): ' + all.map(function (x) {
        return x.name + ' ' + fmtV(x.b.value) + (isFinite(x.b.err) ? ' ± ' + fmtV(x.b.err) : ' (n = 1)');
      }).join(' > ') + '.';
      // Groups at background (< BACKGROUND_FOLD × the negative control) carry no signal: ratios to them are meaningless.
      var list = all.filter(function (x) { return !x.b.background; }), bgl = all.filter(function (x) { return x.b.background; });
      if (bgl.length) t += ' At background level (< ' + R.BACKGROUND_FOLD + '× the negative control, no ' + L[k] + ' signal): ' + bgl.map(function (x) { return x.name; }).join(', ') + '.';
      if (!list.length) { paras.push(t); return; }
      if (list.length >= 2) {
        t += ' Highest: ' + list[0].name + '; lowest: ' + list[list.length - 1].name + ' (' + F.fold(list[0].b.value / list[list.length - 1].b.value) + ' difference).';
        var steps = [];
        for (var i = 0; i + 1 < list.length; i++) steps.push(list[i].name + ' / ' + list[i + 1].name + ' = ' + F.fold(list[i].b.value / list[i + 1].b.value));
        if (list.length > 2) t += ' Neighbouring ratios: ' + steps.join(', ') + '.';
        var overlap = [];
        for (i = 0; i < list.length; i++) for (var j = i + 1; j < list.length; j++) {
          var a = list[i].b, b = list[j].b;
          if (!isFinite(a.err) || !isFinite(b.err)) continue;
          if (a.value - a.err <= b.value + b.err) overlap.push(list[i].name + ' and ' + list[j].name);
        }
        t += overlap.length ? ' Overlapping within ± ' + errName + ': ' + overlap.join('; ') + '.' : ' No two groups overlap within ± ' + errName + '.';
      }
      // Place each plasmid among the control strains of the same fluorophore (same channel).
      var cs = ctrls.filter(function (g) { return g.strain.channel === k; }).map(function (g) { return { name: g.strain.gene + '-' + g.strain.fluor, v: g.bars[ci].value }; })
        .filter(function (c) { return isFinite(c.v); }).sort(function (a, b) { return b.v - a.v; });
      if (cs.length) {
        t += ' Relative to the ' + cs[0].name.split('-')[1] + ' control strains: ' + list.map(function (x) {
          var above = cs.filter(function (c) { return c.v > x.b.value; }), below = cs.filter(function (c) { return c.v <= x.b.value; });
          if (!above.length) return x.name + ' is above all (brightest control ' + cs[0].name + ' ' + fmtV(cs[0].v) + ')';
          if (!below.length) return x.name + ' is below all (dimmest ' + cs[cs.length - 1].name + ' ' + fmtV(cs[cs.length - 1].v) + ')';
          return x.name + ' lies between ' + below[0].name + ' (' + fmtV(below[0].v) + ') and ' + above[above.length - 1].name + ' (' + fmtV(above[above.length - 1].v) + ')';
        }).join('; ') + '.';
      }
      paras.push(t);
    });
    var maxN = Math.max.apply(null, [0].concat(nList));
    paras.push('Statistics: with n = ' + (maxN <= 2 ? maxN : '≤ ' + maxN) + ' biological replicate' + (maxN === 1 ? '' : 's') +
      ' per group, these differences are described, not tested — no statistical significance is claimed. A test (e.g. t-test or ANOVA on the replicate values) needs at least 3 biological replicates per group, preferably more. ' +
      'Control strains are single tubes (n = 1) and have no error bars.');
    (ctx.orderTexts || []).forEach(function (t) { paras.push('Control order — ' + t); });
    if (ctx.settingsText) paras.push(ctx.settingsText);
    return paras;
  };

  FACS.groups = R;
})(FACS);
