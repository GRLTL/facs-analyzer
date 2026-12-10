/*
 * Gates, event classification and the population table.
 * Pure functions on parsed FCS data (see fcs-parser.js) — no DOM, no drawing.
 *
 * Class codes per event (Uint8Array):
 *   0 = outside P1, 1 = negative, 2 = green only (488+), 3 = red only (561+), 4 = double positive
 */
var FACS = (typeof FACS !== 'undefined') ? FACS : {};

(function (FACS) {
  'use strict';
  var S = FACS.stats;
  var G = {};

  G.CLASS = { OUT: 0, NEG: 1, GREEN: 2, RED: 3, DOUBLE: 4 };
  G.CLASS_KEYS = ['out', 'neg', 'green', 'red', 'double'];

  G.DEFAULT_CHANNELS = { fsc: 'FSC-A', ssc: 'SSC-A', ssw: 'SSC-W', green: '488-B-A', red: '561-C-A' };

  // Parameters of the automatic P1 gate. Tuned so that tube G3#1-2 reproduces the FACSDiva P1
  // (SSC-W ≈ 60,250–71,870 → 13,038 events, 43.1 %; auto gives 60,668–71,899 → 13,029): the gate starts at the foot of the singlet
  // peak and ends on its right flank at ~45 % height, excluding the budding/doublet shoulder.
  // minPeakFrac: the singlet peak may be much smaller than a doublet/clump peak (mixed tube Mix_002: 38 %);
  // valleyRise: if the density rises again by this fraction of the peak before reaching rightFrac, the gate ends
  // at the valley (two separate peaks, as in Mix_002) instead of running into the next peak.
  G.AUTO_P1 = { binWidth: 250, sigma: 2, leftFrac: 0.05, rightFrac: 0.45, minPeakFrac: 0.25, valleyRise: 0.1, searchMin: 20000, searchMax: 200000 };

  G.DEFAULT_CELL_GATE = { enabled: false, fscMin: 15000, fscMax: 262143, sscMin: 5000, sscMax: 262143 };

  // Index of each role's channel in the file; throws a readable error if one is missing.
  G.resolveChannels = function (fcs, names) {
    var out = {};
    for (var role in names) {
      var idx = -1;
      for (var i = 0; i < fcs.channels.length; i++) if (fcs.channels[i].name === names[role]) idx = i;
      if (idx < 0) {
        throw new Error('Channel "' + names[role] + '" (' + role + ') not found. Available: ' +
          fcs.channels.map(function (c) { return c.name; }).join(', '));
      }
      out[role] = idx;
    }
    return out;
  };

  G.allMask = function (n) {
    var m = new Uint8Array(n); m.fill(1); return m;
  };

  // Rectangle gate on FSC-A / SSC-A (inclusive bounds). Values ≥ max are excluded when max < 262143
  // so that a lowered max also removes saturated events.
  G.cellGateMask = function (fsc, ssc, gate) {
    var n = fsc.length, m = new Uint8Array(n);
    for (var i = 0; i < n; i++) {
      m[i] = (fsc[i] >= gate.fscMin && fsc[i] <= gate.fscMax && ssc[i] >= gate.sscMin && ssc[i] <= gate.sscMax) ? 1 : 0;
    }
    return m;
  };

  // Range gate [lo, hi] on one channel, within a parent mask.
  G.rangeMask = function (col, lo, hi, parent) {
    var n = col.length, m = new Uint8Array(n);
    for (var i = 0; i < n; i++) m[i] = ((!parent || parent[i]) && col[i] >= lo && col[i] <= hi) ? 1 : 0;
    return m;
  };

  // Automatic P1 on the SSC-W histogram: find the singlet peak, then walk outwards until the smoothed
  // density drops to leftFrac / rightFrac of the peak height. Returns {lo, hi, peak} in SSC-W units.
  G.autoP1 = function (ssw, parent, opts) {
    opts = opts || G.AUTO_P1;
    var bins = Math.ceil(262144 / opts.binWidth);
    var h = S.histogram(ssw, parent, { min: 0, max: bins * opts.binWidth, bins: bins });
    var y = S.smooth(h.counts, opts.sigma);
    var w = opts.binWidth;
    var b0 = Math.floor(opts.searchMin / w), b1 = Math.min(bins - 1, Math.floor(opts.searchMax / w));
    var gmax = 0, i;
    for (i = b0; i <= b1; i++) if (y[i] > gmax) gmax = y[i];
    if (!(gmax > 0)) return null;
    // Singlets have the lowest SSC-W: take the left-most clear peak that is at least minPeakFrac of the tallest one.
    var peaks = S.findPeaks(y, gmax * 0.05).filter(function (p) {
      return p.index >= b0 && p.index <= b1 && p.height >= opts.minPeakFrac * gmax;
    });
    if (!peaks.length) return null;
    var pk = peaks[0].index, ph = y[pk];
    function centre(b) { return (b + 0.5) * w; }
    // Walk left
    var lt = ph * opts.leftFrac, lo = centre(0);
    for (i = pk; i > 0; i--) {
      if (y[i - 1] < lt) { lo = centre(i - 1) + w * (lt - y[i - 1]) / (y[i] - y[i - 1]); break; }
    }
    var rt = ph * opts.rightFrac, hi = centre(bins - 1), vi = pk;
    for (i = pk; i < bins - 1; i++) {
      if (y[i + 1] < rt) { hi = centre(i) + w * (y[i] - rt) / (y[i] - y[i + 1]); break; }
      if (y[i + 1] < y[vi]) vi = i + 1;
      else if (y[i + 1] - y[vi] > opts.valleyRise * ph) { hi = centre(vi); break; } // next peak: stop at the valley
    }
    return { lo: Math.round(lo), hi: Math.round(hi), peak: Math.round(centre(pk)) };
  };

  // Widen or narrow a gate so it holds exactly `target` events (e.g. the P1 count FACSDiva reports).
  // The gate is scaled about `centre` (the singlet peak), keeping its left/right proportions:
  // each event gets a normalised distance (v − centre) / (hi − centre) or (centre − v) / (centre − lo),
  // and the cut is placed between the target-th and (target+1)-th smallest distance.
  G.matchCount = function (col, parent, gate, centre, target) {
    if (!(centre > gate.lo && centre < gate.hi)) centre = (gate.lo + gate.hi) / 2;
    var wl = centre - gate.lo, wr = gate.hi - centre, dist = [];
    for (var i = 0; i < col.length; i++) {
      if (parent && !parent[i]) continue;
      var v = col[i];
      dist.push(v >= centre ? (v - centre) / wr : (centre - v) / wl);
    }
    target = Math.round(target);
    if (!(target >= 1) || target > dist.length) return null;
    dist.sort(function (a, b) { return a - b; });
    var k = target < dist.length ? (dist[target - 1] + dist[target]) / 2 : dist[target - 1] * 1.000001;
    // Bounds are inclusive (rangeMask); keep them as exact floats so the count is reproduced exactly.
    return { lo: centre - k * wl, hi: centre + k * wr };
  };

  // One shared SSC-W gate for several tubes that were all recorded until P1 held `target` events (FACSDiva
  // stopping gate): find lo/hi so that every tube's P1 count is as close to `target` as possible (least squares).
  // cols: SSC-W columns (one per tube); init: {lo, hi} to search around. Coarse grid (±span, step) then a 1-unit refinement.
  G.fitSharedGate = function (cols, target, init, opts) {
    opts = opts || { span: 5000, step: 50 };
    var sorted = cols.map(function (c) { return Array.from(c).sort(function (a, b) { return a - b; }); });
    function below(s, v) { var lo = 0, hi = s.length; while (lo < hi) { var m = (lo + hi) >> 1; if (s[m] < v) lo = m + 1; else hi = m; } return lo; }
    function above(s, v) { var lo = 0, hi = s.length; while (lo < hi) { var m = (lo + hi) >> 1; if (s[m] <= v) lo = m + 1; else hi = m; } return lo; }
    function err(a, b) {
      var e = 0;
      for (var t = 0; t < sorted.length; t++) { var d = above(sorted[t], b) - below(sorted[t], a) - target; e += d * d; }
      return e;
    }
    function search(a0, a1, b0, b1, step, best) {
      for (var a = a0; a <= a1; a += step) for (var b = Math.max(b0, a + step); b <= b1; b += step) {
        var e = err(a, b);
        if (!best || e < best.e) best = { lo: a, hi: b, e: e };
      }
      return best;
    }
    var best = search(init.lo - opts.span, init.lo + opts.span, init.hi - opts.span, init.hi + opts.span, opts.step, null);
    best = search(best.lo - opts.step, best.lo + opts.step, best.hi - opts.step, best.hi + opts.step, 1, best);
    var counts = sorted.map(function (s) { return above(s, best.hi) - below(s, best.lo); });
    return { lo: best.lo, hi: best.hi, rms: Math.sqrt(best.e / sorted.length), counts: counts, min: Math.min.apply(null, counts), max: Math.max.apply(null, counts) };
  };

  // Classify P1 events by thresholds (positive = value > threshold).
  G.classify = function (green, red, p1, thr) {
    var n = green.length, c = new Uint8Array(n);
    for (var i = 0; i < n; i++) {
      if (!p1[i]) { c[i] = 0; continue; }
      var g = green[i] > thr.green, r = red[i] > thr.red;
      c[i] = g ? (r ? 4 : 2) : (r ? 3 : 1);
    }
    return c;
  };

  G.classCounts = function (classes) {
    var k = [0, 0, 0, 0, 0];
    for (var i = 0; i < classes.length; i++) k[classes[i]]++;
    return { out: k[0], neg: k[1], green: k[2], red: k[3], double: k[4] };
  };

  G.classMask = function (classes, codes) {
    var m = new Uint8Array(classes.length);
    for (var i = 0; i < classes.length; i++) m[i] = codes.indexOf(classes[i]) >= 0 ? 1 : 0;
    return m;
  };

  // Population table rows (hierarchy as in FACSDiva): name, depth, events, %parent, %total.
  G.populationTable = function (total, cellsCount, p1Count, cc, labels) {
    var rows = [];
    function row(name, depth, n, parent) {
      rows.push({ name: name, depth: depth, events: n, pctParent: parent ? 100 * n / parent : 100, pctTotal: 100 * n / total });
    }
    row('All Events', 0, total, null);
    var p1Parent = total, d = 1;
    if (cellsCount !== null) { row('Cells', 1, cellsCount, total); p1Parent = cellsCount; d = 2; }
    row('P1', d, p1Count, p1Parent);
    row(labels.green + '+ only', d + 1, cc.green, p1Count);
    row(labels.red + '+ only', d + 1, cc.red, p1Count);
    row(labels.green + '+ ' + labels.red + '+', d + 1, cc.double, p1Count);
    row('Negative', d + 1, cc.neg, p1Count);
    return rows;
  };

  FACS.gating = G;
})(FACS);
