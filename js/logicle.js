/*
 * Logicle (biexponential) display transform — Parks, Roederer & Moore, Cytometry A 69:541 (2006);
 * implementation after Moore & Parks, Cytometry A 81:273 (2012).
 * Linear-like around zero (so values ≤ 0 are spread out instead of piling on the axis), logarithmic above.
 *   T: top of scale (data value at display 1), M: decades of the log part, W: decades of the linear part,
 *   A: extra negative decades. Display units run from 0 to 1.
 * Display only: no statistic depends on it.
 */
var FACS = (typeof FACS !== 'undefined') ? FACS : {};

(function (FACS) {
  'use strict';

  // d solves 2 (ln d − ln b) + w (b + d) = 0 (bisection; the left side grows with d).
  function solveD(b, w) {
    if (w === 0) return b;
    var lo = 0, hi = b;
    for (var i = 0; i < 200; i++) {
      var d = (lo + hi) / 2;
      if (2 * (Math.log(d) - Math.log(b)) + w * (b + d) > 0) hi = d; else lo = d;
    }
    return (lo + hi) / 2;
  }

  function Logicle(T, W, M, A) {
    var L = this;
    L.T = T; L.W = W; L.M = M; L.A = A || 0;
    var w = W / (M + L.A), x2 = L.A / (M + L.A), x1 = x2 + w, x0 = x2 + 2 * w;
    var b = (M + L.A) * Math.LN10, d = solveD(b, w);
    var ca = Math.exp(x0 * (b + d)), mfa = Math.exp(b * x1) - ca / Math.exp(d * x1);
    var a = T / ((Math.exp(b) - mfa) - ca / Math.exp(d)), c = ca * a, f = -mfa * a;
    // display (0..1) -> data value
    L.inverse = function (y) {
      var neg = y < x1;
      if (neg) y = 2 * x1 - y;
      var v = a * Math.exp(b * y) + f - c * Math.exp(-d * y);
      return neg ? -v : v;
    };
    // data value -> display: lookup table of the inverse, linear interpolation between nodes.
    var N = 8192, ys = new Float64Array(N + 1), xs = new Float64Array(N + 1);
    for (var i = 0; i <= N; i++) { ys[i] = i / N; xs[i] = L.inverse(ys[i]); }
    L.min = xs[0]; // data value at display 0 (negative)
    L.scale = function (x) {
      if (!(x > xs[0])) return x === x ? (x - xs[0]) / (xs[1] - xs[0]) / N : 0; // below range: extrapolate (clamped later)
      if (x >= xs[N]) return 1 + (x - xs[N]) / (xs[N] - xs[N - 1]) / N;
      var lo = 0, hi = N;
      while (hi - lo > 1) { var m = (lo + hi) >> 1; if (xs[m] <= x) lo = m; else hi = m; }
      return ys[lo] + (x - xs[lo]) / (xs[hi] - xs[lo]) / N;
    };
  }
  Logicle.prototype.ticks = function () {
    // Major ticks at 0 and ±10^k, minor ticks at ±m·10^k, all within the display range.
    var out = [{ v: 0, major: true }];
    for (var e = 1; e <= Math.ceil(Math.log(this.T) / Math.LN10); e++) {
      for (var m = 1; m < 10; m++) {
        var v = m * Math.pow(10, e);
        if (v <= this.T) out.push({ v: v, major: m === 1, exp: e });
        if (-v >= this.min) out.push({ v: -v, major: m === 1, exp: e, neg: true });
      }
    }
    return out.sort(function (p, q) { return p.v - q.v; });
  };

  Logicle.DEFAULTS = { T: 262144, M: 4.5, A: 0, W: 0.5 };
  Logicle.W_RANGE = [0.25, 1.5];

  // W from the data (Parks et al. 2006): r = 5th percentile of the negative values,
  // W = (M − log10(T / |r|)) / 2, clamped to W_RANGE. columns: [{col, mask}].
  Logicle.estimateW = function (columns, T, M) {
    T = T || Logicle.DEFAULTS.T; M = M || Logicle.DEFAULTS.M;
    var neg = [];
    columns.forEach(function (c) {
      for (var i = 0; i < c.col.length; i++) if ((!c.mask || c.mask[i]) && c.col[i] < 0) neg.push(c.col[i]);
    });
    if (neg.length < 20) return Logicle.DEFAULTS.W;
    neg.sort(function (p, q) { return p - q; });
    var r = Math.abs(neg[Math.floor(0.05 * (neg.length - 1))]);
    var W = (M - Math.log(T / r) / Math.LN10) / 2;
    return Math.max(Logicle.W_RANGE[0], Math.min(Logicle.W_RANGE[1], W));
  };

  FACS.Logicle = Logicle;
})(FACS);
