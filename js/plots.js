/*
 * Drawing only. Every plot is drawn through a small renderer interface that has two backends:
 *   CanvasRenderer (screen + PNG) and SvgRenderer (SVG export) — so all outputs look the same.
 * Plots read precomputed numbers (masks, classes, thresholds) and never change them.
 */
var FACS = (typeof FACS !== 'undefined') ? FACS : {};

(function (FACS) {
  'use strict';
  var S = FACS.stats;
  var P = {};

  // ---------- colours ----------
  // Class colours (fixed by the lab's convention): outside P1, negative, green+, red+, double+.
  P.CLASS_COLORS = ['#000000', '#a3a3a3', '#16a34a', '#db2777', '#f59e0b'];
  P.CLASS_NAMES = function (labels) {
    return ['Outside P1', 'Negative', labels.green + '+ only', labels.red + '+ only', labels.green + '+ ' + labels.red + '+'];
  };
  // Categorical series colours for comparison overlays (fixed order, never cycled).
  P.SERIES = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'];
  P.INK = { text: '#1f1f1d', muted: '#5f5e5a', axis: '#7a7974', grid: '#e7e6e2', paper: '#ffffff' };
  P.FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif';

  // ---------- renderers ----------
  function CanvasRenderer(canvas, w, h, scale) {
    this.canvas = canvas; this.width = w; this.height = h;
    scale = scale || (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
    canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
    canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
    this.ctx = canvas.getContext('2d');
    this.ctx.setTransform(scale, 0, 0, scale, 0, 0);
    this.ctx.fillStyle = P.INK.paper; this.ctx.fillRect(0, 0, w, h);
  }
  CanvasRenderer.prototype = {
    rect: function (x, y, w, h, fill, stroke, lw) {
      var c = this.ctx;
      if (fill) { c.fillStyle = fill; c.fillRect(x, y, w, h); }
      if (stroke) { c.strokeStyle = stroke; c.lineWidth = lw || 1; c.strokeRect(x, y, w, h); }
    },
    line: function (x1, y1, x2, y2, stroke, lw, dash) {
      var c = this.ctx; c.beginPath(); c.setLineDash(dash || []);
      c.moveTo(x1, y1); c.lineTo(x2, y2); c.strokeStyle = stroke; c.lineWidth = lw || 1; c.stroke(); c.setLineDash([]);
    },
    poly: function (pts, fill, stroke, lw, close, dash) {
      var c = this.ctx; c.beginPath();
      for (var i = 0; i < pts.length; i++) (i ? c.lineTo : c.moveTo).call(c, pts[i][0], pts[i][1]);
      if (close) c.closePath();
      if (fill) { c.fillStyle = fill; c.fill(); }
      if (stroke) { c.strokeStyle = stroke; c.lineWidth = lw || 1; c.lineJoin = 'round'; c.setLineDash(dash || []); c.stroke(); c.setLineDash([]); }
    },
    points: function (xs, ys, n, color, size) {
      var c = this.ctx, h = size / 2; c.fillStyle = color;
      for (var i = 0; i < n; i++) c.fillRect(xs[i] - h, ys[i] - h, size, size);
    },
    text: function (s, x, y, o) {
      o = o || {};
      var c = this.ctx;
      c.save();
      c.font = (o.weight || 'normal') + ' ' + (o.size || 11) + 'px ' + P.FONT;
      c.fillStyle = o.color || P.INK.text;
      c.textAlign = o.align || 'left';
      c.textBaseline = o.baseline || 'alphabetic';
      c.translate(x, y);
      if (o.rotate) c.rotate(o.rotate * Math.PI / 180);
      c.fillText(s, 0, 0);
      c.restore();
    },
    clip: function (x, y, w, h) { this.ctx.save(); this.ctx.beginPath(); this.ctx.rect(x, y, w, h); this.ctx.clip(); },
    unclip: function () { this.ctx.restore(); }
  };
  P.CanvasRenderer = CanvasRenderer;

  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function r2(v) { return Math.round(v * 100) / 100; }

  function SvgRenderer(w, h) {
    this.width = w; this.height = h; this.parts = []; this.clipId = 0;
    this.parts.push('<rect width="' + w + '" height="' + h + '" fill="' + P.INK.paper + '"/>');
  }
  SvgRenderer.prototype = {
    rect: function (x, y, w, h, fill, stroke, lw) {
      this.parts.push('<rect x="' + r2(x) + '" y="' + r2(y) + '" width="' + r2(w) + '" height="' + r2(h) + '" fill="' + (fill || 'none') + '"' +
        (stroke ? ' stroke="' + stroke + '" stroke-width="' + (lw || 1) + '"' : '') + '/>');
    },
    line: function (x1, y1, x2, y2, stroke, lw, dash) {
      this.parts.push('<line x1="' + r2(x1) + '" y1="' + r2(y1) + '" x2="' + r2(x2) + '" y2="' + r2(y2) + '" stroke="' + stroke +
        '" stroke-width="' + (lw || 1) + '"' + (dash ? ' stroke-dasharray="' + dash.join(' ') + '"' : '') + '/>');
    },
    poly: function (pts, fill, stroke, lw, close, dash) {
      var d = pts.map(function (p, i) { return (i ? 'L' : 'M') + r2(p[0]) + ' ' + r2(p[1]); }).join('') + (close ? 'Z' : '');
      this.parts.push('<path d="' + d + '" fill="' + (fill || 'none') + '"' + (stroke ? ' stroke="' + stroke + '" stroke-width="' + (lw || 1) + '" stroke-linejoin="round"' +
        (dash ? ' stroke-dasharray="' + dash.join(' ') + '"' : '') : '') + '/>');
    },
    points: function (xs, ys, n, color, size) {
      // One <path> per colour keeps 30k+ events small: "M x y h s v s h -s z" per point.
      var h = size / 2, d = [];
      for (var i = 0; i < n; i++) d.push('M' + r2(xs[i] - h) + ' ' + r2(ys[i] - h) + 'h' + size + 'v' + size + 'h-' + size + 'z');
      if (n) this.parts.push('<path fill="' + color + '" d="' + d.join('') + '"/>');
    },
    text: function (s, x, y, o) {
      o = o || {};
      var anchor = { left: 'start', center: 'middle', right: 'end' }[o.align || 'left'];
      var base = { top: 'hanging', middle: 'central', bottom: 'text-after-edge', alphabetic: 'alphabetic' }[o.baseline || 'alphabetic'];
      this.parts.push('<text x="' + r2(x) + '" y="' + r2(y) + '" font-family=\'' + P.FONT.replace(/"/g, '') + '\' font-size="' + (o.size || 11) + '"' +
        (o.weight ? ' font-weight="' + o.weight + '"' : '') + ' fill="' + (o.color || P.INK.text) + '" text-anchor="' + anchor + '" dominant-baseline="' + base + '"' +
        (o.rotate ? ' transform="rotate(' + o.rotate + ' ' + r2(x) + ' ' + r2(y) + ')"' : '') + '>' + esc(s) + '</text>');
    },
    clip: function (x, y, w, h) {
      var id = 'c' + (++this.clipId);
      this.parts.push('<clipPath id="' + id + '"><rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '"/></clipPath><g clip-path="url(#' + id + ')">');
    },
    unclip: function () { this.parts.push('</g>'); },
    toString: function () {
      return '<svg xmlns="http://www.w3.org/2000/svg" width="' + this.width + '" height="' + this.height + '" viewBox="0 0 ' + this.width + ' ' + this.height + '">' +
        this.parts.join('') + '</svg>';
    }
  };
  P.SvgRenderer = SvgRenderer;

  // ---------- axes ----------
  var SUP = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '-': '⁻' };
  function pow10Label(e) { return '10' + String(e).split('').map(function (c) { return SUP[c]; }).join(''); }

  // axis spec: {type:'lin'|'log'|'logicle', min, max, scale(1 or 1000), title, lg (FACS.Logicle, for 'logicle')}
  function makeScale(spec, p0, p1) {
    if (spec.type === 'logicle') return logicleScale(spec, p0, p1);
    var log = spec.type === 'log';
    var a = log ? Math.log(spec.min) / Math.LN10 : spec.min, b = log ? Math.log(spec.max) / Math.LN10 : spec.max;
    // A domain that cannot be drawn (non-finite, empty, or min ≤ 0 on a log axis) maps everything to the axis start.
    var valid = isFinite(a) && isFinite(b) && b > a;
    function t(v) {
      if (!valid) return p0;
      if (log) v = v > spec.min ? Math.log(v) / Math.LN10 : a; // values ≤ min pile up on the axis
      else if (!(v >= a)) v = a;                                // also NaN
      if (v > b) v = b;                                         // values above max pile up at the top
      return p0 + (v - a) / (b - a) * (p1 - p0);
    }
    t.invert = function (px) {
      var v = a + (px - p0) / (p1 - p0) * (b - a);
      return log ? Math.pow(10, v) : v;
    };
    // Never throws: an invalid domain gives no ticks, and at most MAX_TICKS are returned.
    t.ticks = function () {
      var out = [];
      if (!valid) return out;
      if (log) {
        var e0 = Math.floor(a), e1 = Math.ceil(b);
        if (e1 - e0 > P.MAX_TICKS) return out;
        var minor = (e1 - e0) * 9 <= P.MAX_TICKS;               // minor ticks only while they fit
        for (var e = e0; e <= e1; e++) {
          for (var m = 1; m < 10; m++) {
            if (m > 1 && !minor) break;
            var v = m * Math.pow(10, e);
            if (v < spec.min * 0.999 || v > spec.max * 1.001) continue;
            out.push({ v: v, major: m === 1, label: m === 1 ? pow10Label(e) : '' });
          }
        }
      } else {
        var step = spec.step;
        if (!(step > 0) || (b - a) / step > P.MAX_TICKS) step = niceStep((b - a) / 5);
        if (!(step > 0) || !isFinite(step)) return out;
        for (var x = Math.ceil(a / step) * step; x <= b + 1e-9 && out.length < P.MAX_TICKS; x += step) {
          out.push({ v: x, major: true, label: String(Math.round(x / (spec.scale || 1) * 100) / 100) });
        }
      }
      return out.slice(0, P.MAX_TICKS);
    };
    t.p0 = p0; t.p1 = p1; t.spec = spec;
    return t;
  }
  // Biexponential axis: display units 0..1 of the logicle transform; labels at 0 and ±10^k,
  // dropped where they would collide (0 and the top decades win).
  function logicleScale(spec, p0, p1) {
    var lg = spec.lg;
    function t(v) {
      var u = lg.scale(v);
      if (!(u > 0)) u = 0; else if (u > 1) u = 1;
      return p0 + u * (p1 - p0);
    }
    t.invert = function (px) { return lg.inverse((px - p0) / (p1 - p0)); };
    t.ticks = function () {
      var all = lg.ticks(), kept = [];
      var cand = all.filter(function (k) { return k.major; }).sort(function (a, b) {
        return (a.v === 0 ? -1 : 0) - (b.v === 0 ? -1 : 0) || (b.exp || 0) - (a.exp || 0) || (a.neg ? 1 : 0) - (b.neg ? 1 : 0);
      });
      cand.forEach(function (k) {
        var x = t(k.v);
        if (kept.every(function (q) { return Math.abs(q - x) >= 22; })) { kept.push(x); k.label = k.v === 0 ? '0' : (k.neg ? '−' : '') + pow10Label(k.exp); }
      });
      return all.map(function (k) { return { v: k.v, major: k.major, label: k.label || '' }; });
    };
    t.p0 = p0; t.p1 = p1; t.spec = spec;
    return t;
  }
  function niceStep(raw) {
    var e = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10)), f = raw / e;
    return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * e;
  }
  P.makeScale = makeScale;
  P.MAX_TICKS = 50;

  P.LIN_AXIS = function (title) { return { type: 'lin', min: 0, max: 262144, step: 50000, scale: 1000, title: title + ' (×1,000)' }; };
  P.LOG_AXIS = function (title) { return { type: 'log', min: 10, max: 262144, title: title }; };
  P.LOGICLE_AXIS = function (title, lg) { return { type: 'logicle', lg: lg, min: lg.min, max: lg.T, title: title }; };
  // Fluorescence axis in the chosen display: 'log' or 'logicle' (needs lg).
  P.FLUOR_AXIS = function (title, kind, lg) { return kind === 'logicle' && lg ? P.LOGICLE_AXIS(title, lg) : P.LOG_AXIS(title); };

  var M = { l: 54, r: 14, t: 30, b: 42 };
  P.MARGIN = M;

  P.NOTE_COLOR = '#b45309';
  function frame(r, title, xs, ys, yTitle, b, note) {
    b = b || plotBox(r);
    var x0 = b.x0, x1 = b.x1, y0 = b.y0, y1 = b.y1;
    var tx = b.titleX || r.width / 2;
    r.text(title, tx, 18, { size: 13, weight: '600', align: 'center' });
    if (note) r.text(note, tx, 31, { size: 10, weight: '600', align: 'center', color: P.NOTE_COLOR });
    xs.ticks().forEach(function (t) {
      var x = xs(t.v);
      r.line(x, y0, x, y0 + (t.major ? 5 : 3), P.INK.axis, 1);
      if (t.label) r.text(t.label, x, y0 + 17, { size: 10, align: 'center', color: P.INK.muted });
    });
    ys.ticks().forEach(function (t) {
      var y = ys(t.v);
      r.line(x0 - (t.major ? 5 : 3), y, x0, y, P.INK.axis, 1);
      if (t.label) r.text(t.label, x0 - 8, y + 3.5, { size: 10, align: 'right', color: P.INK.muted });
    });
    r.rect(x0, y1, x1 - x0, y0 - y1, null, P.INK.axis, 1);
    r.text(xs.spec.title, (x0 + x1) / 2, r.height - 8, { size: 11, align: 'center', color: P.INK.text });
    r.text(yTitle || ys.spec.title, 14, (y0 + y1) / 2, { size: 11, align: 'center', color: P.INK.text, rotate: -90 });
  }

  // A note (e.g. "provisional thresholds") takes an extra line under the title.
  function plotBox(r, note) { return { x0: M.l, x1: r.width - M.r, y0: r.height - M.b, y1: M.t + (note ? 14 : 0) }; }

  // ---------- dot plot ----------
  // o: {title, note, x:{col, axis}, y:{col, axis}, classes, show:mask|null, order:[class codes] (first = bottom), size, overlay(fn)}
  P.dotPlot = function (r, o) {
    var b = plotBox(r, o.note);
    var xs = makeScale(o.x.axis, b.x0, b.x1), ys = makeScale(o.y.axis, b.y0, b.y1);
    r.clip(b.x0, b.y1, b.x1 - b.x0, b.y0 - b.y1);
    var n = o.x.col.length, X = new Float32Array(n), Y = new Float32Array(n);
    var order = o.order || [0, 1, 2, 3, 4];
    order.forEach(function (code) {
      var k = 0;
      for (var i = 0; i < n; i++) {
        if (o.classes[i] !== code) continue;
        if (o.show && !o.show[i]) continue;
        X[k] = xs(o.x.col[i]); Y[k] = ys(o.y.col[i]); k++;
      }
      r.points(X, Y, k, P.CLASS_COLORS[code], o.size || 1.6);
    });
    if (o.overlay) o.overlay(r, xs, ys, b);
    r.unclip();
    frame(r, o.title, xs, ys, null, b, o.note);
    return { xs: xs, ys: ys, box: b };
  };

  // ---------- histogram (stacked by class, or a single colour) ----------
  // o: {title, note, col, axis, mask, classes (optional), stackOrder, bins (default 256 over the displayed range,
  //     as FACSDiva), norm: 'count' | 'max' (% of the tallest bin), color, headroom, overlay(fn)}
  P.histogram = function (r, o) {
    var b = plotBox(r, o.note);
    var xs = makeScale(o.axis, b.x0, b.x1);
    var log = o.axis.type === 'log', bins = o.bins || 256;
    var hopt = { min: o.axis.min, max: o.axis.max, bins: bins, log: log, clampLow: true, clampHigh: true };
    if (o.axis.type === 'logicle') hopt.transform = { fwd: o.axis.lg.scale, inv: o.axis.lg.inverse };
    var layers = [];
    if (o.classes) {
      (o.stackOrder || [1, 3, 4, 2]).forEach(function (code) {
        var m = new Uint8Array(o.col.length);
        for (var i = 0; i < m.length; i++) m[i] = (o.classes[i] === code && (!o.mask || o.mask[i])) ? 1 : 0;
        layers.push({ color: P.CLASS_COLORS[code], h: S.histogram(o.col, m, hopt) });
      });
    } else {
      layers.push({ color: o.color || '#3a3a38', h: S.histogram(o.col, o.mask, hopt) });
    }
    var cum = new Float64Array(bins), tops = [];
    layers.forEach(function (L) {
      var lo = Float64Array.from(cum);
      for (var i = 0; i < bins; i++) cum[i] += L.h.counts[i];
      tops.push({ color: L.color, lo: lo, hi: Float64Array.from(cum) });
    });
    // On log axes the first bin also holds every event ≤ axis minimum (negatives after baseline
    // subtraction); leave it out of the y-scaling so it does not flatten the real distribution.
    var lgc = o.axis.type === 'logicle', ymax = 0, first = (log || lgc) ? 1 : 0;
    for (var i = first; i < bins; i++) if (cum[i] > ymax) ymax = cum[i];
    var peak = Math.max(1, ymax), pctMax = o.norm === 'max';
    ymax = Math.max(1, ymax * (o.headroom || 1.08));
    var below = layers.reduce(function (a, L) { return a + L.h.below; }, 0);
    var yTitle = pctMax ? '% of max' : 'Count';
    // In "% of max" mode the axis is drawn in percent of the tallest bin; the bands stay in counts.
    var ysPct = makeScale({ type: 'lin', min: 0, max: 100 * ymax / peak, step: 25, title: yTitle }, b.y0, b.y1);
    var ys = makeScale({ type: 'lin', min: 0, max: ymax, title: 'Count' }, b.y0, b.y1);
    var edges = layers[0].h.edges;
    r.clip(b.x0, b.y1, b.x1 - b.x0, b.y0 - b.y1);
    tops.forEach(function (T) {
      // Step-shaped band between lo and hi.
      var pts = [];
      for (var j = 0; j < bins; j++) { pts.push([xs(edges[j]), ys(T.hi[j])]); pts.push([xs(edges[j + 1]), ys(T.hi[j])]); }
      for (j = bins - 1; j >= 0; j--) { pts.push([xs(edges[j + 1]), ys(T.lo[j])]); pts.push([xs(edges[j]), ys(T.lo[j])]); }
      r.poly(pts, T.color, null, 0, true);
    });
    if (o.overlay) o.overlay(r, xs, ys, b);
    r.unclip();
    if ((log || lgc) && below > 0) {
      var tot = 0;
      layers.forEach(function (L) { for (var j = 0; j < bins; j++) tot += L.h.counts[j]; });
      r.text((log ? '≤10¹: ' : '<' + Math.round(o.axis.min) + ': ') + below + ' (' + (100 * below / Math.max(1, tot)).toFixed(1) + '%)', b.x0 + 4, b.y1 - 4, { size: 9, color: P.INK.muted, align: 'left' });
    }
    frame(r, o.title, xs, pctMax ? ysPct : ys, yTitle, b, o.note);
    return { xs: xs, ys: ys, box: b, ymax: ymax };
  };

  // ---------- overlays used by the report ----------
  // P1 marker on the SSC-W histogram: horizontal bracket with end ticks and the label "P1".
  P.drawBracket = function (r, xs, b, lo, hi, label, active) {
    var y = b.y1 + 22, xl = xs(lo), xh = xs(hi), col = active ? '#2563eb' : '#111111';
    r.line(xl, y, xh, y, col, 1.5);
    r.line(xl, y - 7, xl, y + 7, col, 2);
    r.line(xh, y - 7, xh, y + 7, col, 2);
    r.text(label, (xl + xh) / 2, y - 5, { size: 11, weight: '600', align: 'center', color: col });
    r.line(xl, y + 7, xl, b.y0, col, 1, [2, 3]);
    r.line(xh, y + 7, xh, b.y0, col, 1, [2, 3]);
  };

  P.drawThresholdX = function (r, xs, b, v, label, dy, labelLeft) {
    var x = xs(v);
    r.line(x, b.y1, x, b.y0, '#111111', 1.25, [5, 3]);
    if (label) r.text(label, labelLeft ? x - 4 : x + 4, b.y1 + 12 + (dy || 0), { size: 10, color: P.INK.text, align: labelLeft ? 'right' : 'left' });
  };
  P.drawThresholdY = function (r, ys, b, v, label) {
    var y = ys(v);
    r.line(b.x0, y, b.x1, y, '#111111', 1.25, [5, 3]);
    if (label) r.text(label, b.x1 - 4, y - 4, { size: 10, align: 'right', color: P.INK.text });
  };

  // Quadrant percentages in the corners of the 488 vs 561 plot.
  P.drawQuadrants = function (r, b, pct) {
    var o = { size: 10, weight: '600' };
    r.text(F2(pct.red), b.x0 + 6, b.y1 + 14, Object.assign({ color: P.CLASS_COLORS[3] }, o));
    r.text(F2(pct.double), b.x1 - 6, b.y1 + 14, Object.assign({ align: 'right', color: '#b45309' }, o));
    r.text(F2(pct.neg), b.x0 + 6, b.y0 - 6, Object.assign({ color: '#525252' }, o));
    r.text(F2(pct.green), b.x1 - 6, b.y0 - 6, Object.assign({ align: 'right', color: '#15803d' }, o));
  };
  function F2(x) { return isFinite(x) ? x.toFixed(1) + '%' : ''; }

  // ---------- comparison charts ----------
  // Overlaid histogram lines. series: [{name, color, col, mask}], o: {title, axis, norm:'count'|'max', bins, smooth}
  P.overlay = function (r, series, o) {
    var b = plotBox(r);
    b.x1 = r.width - 170; // room for the legend
    b.titleX = (b.x0 + b.x1 + M.r) / 2;
    var xs = makeScale(o.axis, b.x0, b.x1);
    var log = o.axis.type === 'log', bins = o.bins || (o.axis.type === 'lin' ? 200 : 100);
    var tf = o.axis.type === 'logicle' ? { fwd: o.axis.lg.scale, inv: o.axis.lg.inverse } : null;
    var hs = series.map(function (s) {
      // No low clamping here: the pile of events ≤ axis minimum would otherwise set the "% of max".
      var h = S.histogram(s.col, s.mask, { min: o.axis.min, max: o.axis.max, bins: bins, log: log, transform: tf, clampLow: o.axis.type === 'lin', clampHigh: true });
      var y = S.smooth(h.counts, o.smooth === undefined ? 1 : o.smooth);
      var mx = 0;
      for (var i = 0; i < y.length; i++) if (y[i] > mx) mx = y[i];
      if (o.norm === 'max' && mx > 0) for (i = 0; i < y.length; i++) y[i] = 100 * y[i] / mx;
      return { s: s, y: y, edges: h.edges };
    });
    var ymax = 0;
    hs.forEach(function (h) { for (var i = 0; i < h.y.length; i++) if (h.y[i] > ymax) ymax = h.y[i]; });
    ymax = o.norm === 'max' ? 105 : Math.max(1, ymax * 1.08);
    var yTitle = o.norm === 'max' ? '% of max' : 'Count';
    var ys = makeScale({ type: 'lin', min: 0, max: ymax, title: yTitle, step: o.norm === 'max' ? 25 : undefined }, b.y0, b.y1);
    ys.ticks().forEach(function (t) { r.line(b.x0, ys(t.v), b.x1, ys(t.v), P.INK.grid, 1); });
    r.clip(b.x0, b.y1, b.x1 - b.x0, b.y0 - b.y1);
    hs.forEach(function (h) {
      var pts = [];
      for (var i = 0; i < h.y.length; i++) pts.push([(xs(h.edges[i]) + xs(h.edges[i + 1])) / 2, ys(h.y[i])]); // bin centre in display units
      r.poly(pts, null, h.s.color, 2, false, h.s.dash);
    });
    if (o.overlayFn) o.overlayFn(r, xs, ys, b);
    r.unclip();
    // frame with custom right edge
    frame(r, o.title, xs, ys, yTitle, b);
    legend(r, series.map(function (s) { return { name: s.name, color: s.color, dash: s.dash }; }), b.x1 + 16, b.y1 + 4, 'line');
    return { xs: xs, ys: ys, box: b };
  };

  function legend(r, items, x, y, kind) {
    items.forEach(function (it, i) {
      var yy = y + i * 18;
      if (kind === 'line') r.line(x, yy + 6, x + 16, yy + 6, it.color, 2.5, it.dash);
      else r.rect(x, yy, 11, 11, it.color);
      r.text(truncate(it.name, 22), x + 22, yy + 10, { size: 11, color: P.INK.text });
    });
  }
  P.legend = legend;
  function circle(cx, cy, rad) {
    var pts = [];
    for (var a = 0; a < 16; a++) pts.push([cx + rad * Math.cos(a * Math.PI / 8), cy + rad * Math.sin(a * Math.PI / 8)]);
    return pts;
  }
  function truncate(s, n) { s = String(s); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

  // 100 % stacked bars per sample (one bar = P1 composition). rows: [{name, neg, green, red, double}]
  P.stackedBars = function (r, rows, labels, title) {
    var m = { l: 54, r: 170, t: 30, b: 86 };
    var x0 = m.l, x1 = r.width - m.r, y0 = r.height - m.b, y1 = m.t;
    var ys = makeScale({ type: 'lin', min: 0, max: 100, step: 25, title: '% of P1' }, y0, y1);
    ys.ticks().forEach(function (t) { r.line(x0, ys(t.v), x1, ys(t.v), P.INK.grid, 1); r.text(t.label, x0 - 8, ys(t.v) + 3.5, { size: 10, align: 'right', color: P.INK.muted }); });
    var slot = (x1 - x0) / Math.max(1, rows.length), bw = Math.min(46, slot * 0.62);
    var keys = [['neg', 1], ['red', 3], ['double', 4], ['green', 2]];
    var hits = [];
    rows.forEach(function (row, i) {
      var cx = x0 + slot * (i + 0.5), acc = 0;
      keys.forEach(function (k) {
        var v = row[k[0]];
        if (!(v > 0)) return;
        var ya = ys(acc), yb = ys(acc + v);
        r.rect(cx - bw / 2, yb, bw, Math.max(0, ya - yb), P.CLASS_COLORS[k[1]]);
        if (acc > 0) r.line(cx - bw / 2, ya, cx + bw / 2, ya, P.INK.paper, 1); // 1px surface gap between segments
        hits.push({ x: cx - bw / 2, y: yb, w: bw, h: ya - yb, row: row, key: k[0] });
        acc += v;
      });
      r.text(truncate(row.name, 18), cx, y0 + 10, { size: 10, align: 'right', rotate: -40, color: P.INK.text });
    });
    r.line(x0, y0, x1, y0, P.INK.axis, 1);
    r.text(title, (x0 + x1) / 2, 18, { size: 13, weight: '600', align: 'center' });
    r.text('% of P1', 14, (y0 + y1) / 2, { size: 11, align: 'center', rotate: -90 });
    var names = P.CLASS_NAMES(labels);
    legend(r, [[2, names[2]], [3, names[3]], [4, names[4]], [1, names[1]]].map(function (q) { return { name: q[1], color: P.CLASS_COLORS[q[0]] }; }), x1 + 16, y1 + 4, 'box');
    return { hits: hits };
  };

  // Median per sample on a log axis: a dot per sample (bars have no meaningful baseline on a log axis),
  // a dashed line at the negative control's median, and the fold change above each dot.
  // rows: [{name, value, fold, color, isControl}]
  P.medianChart = function (r, rows, title, axisTitle) {
    var m = { l: 54, r: 20, t: 30, b: 86 };
    var x0 = m.l, x1 = r.width - m.r, y0 = r.height - m.b, y1 = m.t;
    var ys = makeScale({ type: 'log', min: 10, max: 262144, title: axisTitle }, y0, y1);
    ys.ticks().forEach(function (t) {
      if (t.major) { r.line(x0, ys(t.v), x1, ys(t.v), P.INK.grid, 1); r.text(t.label, x0 - 8, ys(t.v) + 3.5, { size: 10, align: 'right', color: P.INK.muted }); }
    });
    var slot = (x1 - x0) / Math.max(1, rows.length);
    var hits = [];
    // Dashed line at each control's median; it runs through that control's "ctrl" dot, so it is only
    // labelled when there is a single control (several labels would collide).
    var nCtrl = rows.filter(function (row) { return row.isControl && isFinite(row.value); }).length;
    rows.forEach(function (row) {
      if (row.isControl && isFinite(row.value)) {
        r.line(x0, ys(row.value), x1, ys(row.value), P.INK.muted, 1, [4, 3]);
        if (nCtrl === 1) r.text('control', x0 + 3, ys(row.value) + 11, { size: 9, color: P.INK.muted });
      }
    });
    rows.forEach(function (row, i) {
      var cx = x0 + slot * (i + 0.5), y = ys(row.value);
      r.line(cx, y0, cx, y0 - 4, P.INK.axis, 1);
      if (isFinite(row.value)) {
        r.poly(circle(cx, y, 5.5), P.INK.paper, null, 0, true); // 2px surface ring
        r.poly(circle(cx, y, 4.5), row.color, null, 0, true);
        r.text(isFinite(row.fold) ? (row.isControl ? 'ctrl' : (row.fold >= 10 ? row.fold.toFixed(0) : row.fold.toFixed(1)) + '×') : '',
          cx, y - 10, { size: 10, align: 'center', weight: '600', color: P.INK.text });
      }
      r.text(truncate(row.name, 18), cx, y0 + 10, { size: 10, align: 'right', rotate: -40, color: P.INK.text });
      hits.push({ x: cx - slot / 2, y: y1, w: slot, h: y0 - y1, row: row });
    });
    r.line(x0, y0, x1, y0, P.INK.axis, 1);
    r.text(title, (x0 + x1) / 2, 18, { size: 13, weight: '600', align: 'center' });
    r.text(axisTitle, 14, (y0 + y1) / 2, { size: 11, align: 'center', rotate: -90 });
    return { hits: hits };
  };

  // ---------- grouped bar chart with error bars and replicate dots ----------
  // groups: [{name, kind ('neg'|'ctrl'|'plasmid'), bars: [{channel, value, err, dots, n}]}] — controls first.
  // o: {title, yTitle, scale: 'lin'|'log', colors: {green, red}, channelNames, dots: bool, errName: 'SD'|'SEM', refLine: number|null}
  P.BAR_CONTROL_FILL = '#e4e4e1';
  P.barChart = function (r, groups, o) {
    var m = { l: 64, r: 16, t: 50, b: 96 };
    var x0 = m.l, x1 = r.width - m.r, y0 = r.height - m.b, y1 = m.t;
    var log = o.scale === 'log', axisNote = '';
    var hasRef = typeof o.refLine === 'number' && isFinite(o.refLine);
    // Domain from finite values only; on a log axis only values > 0 (bar ends, error-bar ends, replicate dots).
    function domain(onlyPositive) {
      var lo = Infinity, hi = -Infinity;
      groups.forEach(function (g) {
        g.bars.forEach(function (b) {
          if (!isFinite(b.value)) return;
          [b.value, b.value + (isFinite(b.err) ? b.err : 0), b.value - (isFinite(b.err) ? b.err : 0)].concat(o.dots && b.dots ? b.dots : []).forEach(function (v) {
            if (!isFinite(v) || (onlyPositive && !(v > 0))) return;
            if (v < lo) lo = v; if (v > hi) hi = v;
          });
        });
      });
      // The reference line (e.g. ratio = 1) must lie inside the axis, otherwise it would be drawn at the clipped edge.
      if (hasRef && isFinite(lo) && (!onlyPositive || o.refLine > 0)) { lo = Math.min(lo, o.refLine); hi = Math.max(hi, o.refLine); }
      return { lo: lo, hi: hi };
    }
    var anyFinite = groups.some(function (g) { return g.bars.some(function (b) { return isFinite(b.value); }); });
    var d = domain(log), spec = null;
    if (log) {
      var smin = Math.pow(10, Math.floor(Math.log(d.lo) / Math.LN10)), smax = Math.pow(10, Math.ceil(Math.log(d.hi * 1.05) / Math.LN10));
      var decades = Math.log(smax / smin) / Math.LN10;
      if (smin > 0 && isFinite(smax) && smax > smin && decades <= P.MAX_TICKS) spec = { type: 'log', min: smin, max: smax, title: o.yTitle };
      else if (anyFinite) {
        // Fall back to a linear axis (e.g. every value ≤ 0 after background subtraction).
        log = false; d = domain(false);
        axisNote = 'Linear axis: no values > 0 for a log axis';
      }
    }
    if (!spec && isFinite(d.lo) && isFinite(d.hi)) {
      var mn = Math.min(0, d.lo), mx = Math.max(0, d.hi) * 1.08;
      if (!(mx > mn)) mx = mn + 1;
      var st = niceStep((mx - mn) / 5);
      spec = { type: 'lin', min: Math.floor(mn / st) * st, max: Math.ceil(mx / st) * st, step: st, title: o.yTitle };
    }
    if (!spec) {
      r.text(o.title, (x0 + x1) / 2, 18, { size: 13, weight: '600', align: 'center' });
      r.text('no data to plot', (x0 + x1) / 2, (y0 + y1) / 2, { size: 13, align: 'center', color: P.INK.muted });
      return { hits: [], ys: null, empty: true };
    }
    var ys = makeScale(spec, y0, y1), base = log ? y0 : ys(Math.max(spec.min, 0));
    ys.ticks().forEach(function (t) {
      if (!t.major && log) { r.line(x0 - 3, ys(t.v), x0, ys(t.v), P.INK.axis, 1); return; }
      r.line(x0, ys(t.v), x1, ys(t.v), P.INK.grid, 1);
      var lab = log ? t.label : fmtTick(t.v);
      r.text(lab, x0 - 8, ys(t.v) + 3.5, { size: 10, align: 'right', color: P.INK.muted });
    });
    if (hasRef && (!log || o.refLine > 0)) {
      var yr = ys(o.refLine);
      r.line(x0, yr, x1, yr, P.INK.muted, 1, [4, 3]);
    }
    var slot = (x1 - x0) / Math.max(1, groups.length), nb = groups.length ? groups[0].bars.length : 1;
    var bw = Math.min(34, (slot * 0.74) / nb), hits = [];
    var nCtrl = groups.filter(function (g) { return g.kind !== 'plasmid'; }).length;
    groups.forEach(function (g, i) {
      var cx = x0 + slot * (i + 0.5), ctrl = g.kind !== 'plasmid';
      g.bars.forEach(function (b, j) {
        var bx = cx - (nb * bw + (nb - 1) * 2) / 2 + j * (bw + 2), col = o.colors[b.channel];
        // No bar for a value that cannot be drawn: "n.d." (not determined) or, on a log axis, "≤ 0" (below background).
        if (!isFinite(b.value) || (log && !(b.value > 0))) {
          r.text(isFinite(b.value) ? 'below bg' : 'n.d.', bx + bw / 2, y0 - 6, { size: 9, align: 'left', rotate: -90, color: P.INK.muted });
          hits.push({ x: bx, y: y1, w: bw, h: y0 - y1, row: { group: g, bar: b } });
          return;
        }
        var yv = ys(b.value), top = Math.min(yv, base), h = Math.abs(base - yv);
        if (ctrl) r.rect(bx, top, bw, h, P.BAR_CONTROL_FILL, col, 1.5);
        else r.rect(bx, top, bw, h, col);
        var mid = bx + bw / 2;
        if (isFinite(b.err) && b.err > 0) {
          var clipped = log ? b.value - b.err <= spec.min : b.value - b.err < spec.min;
          var ya = ys(b.value + b.err), yb = clipped ? y0 : ys(b.value - b.err);
          r.line(mid, ya, mid, yb, P.INK.text, 1.25);
          r.line(mid - 4, ya, mid + 4, ya, P.INK.text, 1.25);
          if (!clipped) r.line(mid - 4, yb, mid + 4, yb, P.INK.text, 1.25);
          else { r.line(mid - 3.5, yb - 5, mid, yb, P.INK.text, 1.25); r.line(mid + 3.5, yb - 5, mid, yb, P.INK.text, 1.25); } // arrow: lower end clipped at the axis
        }
        if (o.dots && b.n >= 2 && b.dots) {
          b.dots.forEach(function (v, k) {
            if (!isFinite(v) || (log && !(v > 0))) return;
            var dx = mid + (b.dots.length > 1 ? (k / (b.dots.length - 1) - 0.5) * Math.min(10, bw * 0.5) : 0), dy = ys(v);
            r.poly(circle(dx, dy, 4), P.INK.paper, null, 0, true);
            r.poly(circle(dx, dy, 3), P.INK.text, null, 0, true);
          });
        }
        hits.push({ x: bx, y: y1, w: bw, h: y0 - y1, row: { group: g, bar: b } });
      });
      r.text(truncate(g.name, 20), cx, y0 + 10, { size: slot < 30 ? 9 : 10, align: 'right', rotate: slot < 30 ? -55 : -40, color: ctrl ? P.INK.muted : P.INK.text });
    });
    if (nCtrl > 0 && nCtrl < groups.length) {
      var xs = x0 + slot * nCtrl;
      r.line(xs, y1, xs, y0, P.INK.axis, 1, [2, 3]);
      r.text('Controls', x0 + 4, y1 - 6, { size: 10, color: P.INK.muted });
      r.text('Plasmids', xs + 4, y1 - 6, { size: 10, color: P.INK.muted });
    }
    r.line(x0, y0, x1, y0, P.INK.axis, 1);
    r.text(o.title, (x0 + x1) / 2, 18, { size: 13, weight: '600', align: 'center' });
    r.text(o.yTitle, 14, (y0 + y1) / 2, { size: 11, align: 'center', rotate: -90 });
    if (axisNote) r.text(axisNote, x1, y1 - 6, { size: 10, align: 'right', color: P.INK.muted });
    // Legend row under the title: channel colours, control style, error bar meaning, replicate dots.
    var lx = x0, ly = 30;
    o.channelNames.forEach(function (c) {
      r.rect(lx, ly - 9, 11, 11, o.colors[c[0]]); r.text(c[1], lx + 15, ly, { size: 11 }); lx += 22 + c[1].length * 6.5;
    });
    if (nCtrl) { r.rect(lx, ly - 9, 11, 11, P.BAR_CONTROL_FILL, P.INK.axis, 1.2); r.text('control (n = 1)', lx + 15, ly, { size: 11 }); lx += 110; }
    r.line(lx + 5, ly - 9, lx + 5, ly + 2, P.INK.text, 1.25); r.text('mean ± ' + o.errName, lx + 13, ly, { size: 11 }); lx += 86;
    if (o.dots) { r.poly(circle(lx + 5, ly - 4, 3), P.INK.text, null, 0, true); r.text('replicate', lx + 13, ly, { size: 11 }); }
    return { hits: hits, ys: ys, axisNote: axisNote, log: log };
  };
  function fmtTick(v) {
    var a = Math.abs(v);
    if (a >= 1000) return String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return String(Math.round(v * 100) / 100);
  }

  FACS.plots = P;
})(FACS);
