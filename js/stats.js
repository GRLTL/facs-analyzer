/*
 * Basic statistics on Float64Array columns, optionally restricted to a mask (Uint8Array, 1 = include).
 * No DOM, no drawing — safe to run in tests.
 */
var FACS = (typeof FACS !== 'undefined') ? FACS : {};

(function (FACS) {
  'use strict';
  var S = {};

  // Values of col where mask[i] is truthy (or all values when mask is null), as a new Float64Array.
  S.select = function (col, mask) {
    if (!mask) return Float64Array.from(col);
    var n = 0, i;
    for (i = 0; i < col.length; i++) if (mask[i]) n++;
    var out = new Float64Array(n), k = 0;
    for (i = 0; i < col.length; i++) if (mask[i]) out[k++] = col[i];
    return out;
  };

  S.count = function (mask) {
    var n = 0;
    for (var i = 0; i < mask.length; i++) if (mask[i]) n++;
    return n;
  };

  S.mean = function (col, mask) {
    var s = 0, n = 0;
    for (var i = 0; i < col.length; i++) if (!mask || mask[i]) { s += col[i]; n++; }
    return n ? s / n : NaN;
  };

  S.sd = function (arr) {
    // Sample standard deviation of a plain array (used for replicate groups).
    var n = arr.length;
    if (n < 2) return NaN;
    var m = 0, i;
    for (i = 0; i < n; i++) m += arr[i];
    m /= n;
    var ss = 0;
    for (i = 0; i < n; i++) ss += (arr[i] - m) * (arr[i] - m);
    return Math.sqrt(ss / (n - 1));
  };

  S.sorted = function (col, mask) {
    return S.select(col, mask).sort();
  };

  // Quantile of an already sorted array, linear interpolation (same as numpy default / R type 7).
  S.quantileSorted = function (sorted, p) {
    var n = sorted.length;
    if (!n) return NaN;
    var h = (n - 1) * p, lo = Math.floor(h), hi = Math.ceil(h);
    return sorted[lo] + (h - lo) * (sorted[hi] - sorted[lo]);
  };

  S.median = function (col, mask) {
    return S.quantileSorted(S.sorted(col, mask), 0.5);
  };

  S.quantile = function (col, mask, p) {
    return S.quantileSorted(S.sorted(col, mask), p);
  };

  // Histogram. opts: {min, max, bins, log}. With log=true, min/max are data values (>0) and bins are
  // equal width in log10 space. Values below min are counted in `below` AND (if clampLow) in bin 0,
  // matching how FACSDiva piles negative/low events at the left edge of a log axis.
  // opts.transform = {fwd, inv} bins in display units of any monotonic transform (e.g. logicle);
  // min/max are then given in data units like for the other modes.
  S.histogram = function (col, mask, opts) {
    var bins = opts.bins, log = !!opts.log, tf = opts.transform;
    if (tf) return histogramT(col, mask, opts, tf);
    var lo = log ? Math.log(opts.min) / Math.LN10 : opts.min;
    var hi = log ? Math.log(opts.max) / Math.LN10 : opts.max;
    var w = (hi - lo) / bins;
    var counts = new Float64Array(bins);
    var below = 0, above = 0;
    for (var i = 0; i < col.length; i++) {
      if (mask && !mask[i]) continue;
      var v = col[i];
      var x = log ? (v > 0 ? Math.log(v) / Math.LN10 : -Infinity) : v;
      var b = Math.floor((x - lo) / w);
      if (b < 0) { below++; if (opts.clampLow) counts[0]++; continue; }
      if (b >= bins) { above++; if (opts.clampHigh) counts[bins - 1]++; continue; }
      counts[b]++;
    }
    var edges = new Float64Array(bins + 1);
    for (var e = 0; e <= bins; e++) edges[e] = log ? Math.pow(10, lo + e * w) : lo + e * w;
    return { counts: counts, edges: edges, below: below, above: above, log: log, lo: lo, hi: hi, binWidth: w };
  };

  function histogramT(col, mask, opts, tf) {
    var bins = opts.bins, lo = tf.fwd(opts.min), hi = tf.fwd(opts.max), w = (hi - lo) / bins;
    var counts = new Float64Array(bins), below = 0, above = 0;
    for (var i = 0; i < col.length; i++) {
      if (mask && !mask[i]) continue;
      var b = Math.floor((tf.fwd(col[i]) - lo) / w);
      if (b < 0) { below++; if (opts.clampLow) counts[0]++; continue; }
      if (b >= bins) { above++; if (opts.clampHigh) counts[bins - 1]++; continue; }
      counts[b]++;
    }
    var edges = new Float64Array(bins + 1);
    for (var e = 0; e <= bins; e++) edges[e] = tf.inv(lo + e * w);
    return { counts: counts, edges: edges, below: below, above: above, log: false, lo: lo, hi: hi, binWidth: w };
  }

  // Gaussian smoothing of a histogram (sigma in bins), edges handled by renormalising the kernel.
  S.smooth = function (counts, sigma) {
    var n = counts.length, out = new Float64Array(n);
    if (!(sigma > 0)) { out.set(counts); return out; }
    var r = Math.ceil(sigma * 3), k = [];
    for (var j = -r; j <= r; j++) k.push(Math.exp(-0.5 * j * j / (sigma * sigma)));
    for (var i = 0; i < n; i++) {
      var s = 0, ws = 0;
      for (j = -r; j <= r; j++) {
        var t = i + j;
        if (t < 0 || t >= n) continue;
        s += counts[t] * k[j + r]; ws += k[j + r];
      }
      out[i] = s / ws;
    }
    return out;
  };

  // Local maxima with topographic prominence >= minProm (absolute units of y).
  S.findPeaks = function (y, minProm) {
    var peaks = [], n = y.length;
    for (var i = 0; i < n; i++) {
      var left = i > 0 ? y[i - 1] : -Infinity, right = i < n - 1 ? y[i + 1] : -Infinity;
      if (!(y[i] > left && y[i] >= right)) continue;
      // prominence: height above the higher of the two lowest points before reaching a taller peak.
      var lmin = y[i], j;
      for (j = i - 1; j >= 0 && y[j] <= y[i]; j--) if (y[j] < lmin) lmin = y[j];
      var rmin = y[i];
      for (j = i + 1; j < n && y[j] <= y[i]; j++) if (y[j] < rmin) rmin = y[j];
      var prom = y[i] - Math.max(lmin, rmin);
      if (prom >= minProm) peaks.push({ index: i, height: y[i], prominence: prom });
    }
    return peaks;
  };

  // Pearson correlation of two columns over a mask.
  S.correlation = function (a, b, mask, transform) {
    var n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
    for (var i = 0; i < a.length; i++) {
      if (mask && !mask[i]) continue;
      var x = transform ? transform(a[i]) : a[i], y = transform ? transform(b[i]) : b[i];
      if (!isFinite(x) || !isFinite(y)) continue;
      n++; sa += x; sb += y; saa += x * x; sbb += y * y; sab += x * y;
    }
    if (n < 3) return { r: NaN, n: n };
    var cov = sab - sa * sb / n, va = saa - sa * sa / n, vb = sbb - sb * sb / n;
    var slope = cov / va;
    return { r: cov / Math.sqrt(va * vb), slope: slope, n: n };
  };

  S.log10 = function (v) { return Math.log(v) / Math.LN10; };

  FACS.stats = S;
})(FACS);
