/*
 * Fluorescence intensity ratio between two samples or replicate groups (numerator / denominator).
 * Each side is the group summary of one channel (groups.js: mean of the replicate values, SD, SEM) plus its background
 * (negative control mean ± SD). Optional background subtraction first; the error (SD or SEM) is propagated from both
 * sides: err(r) = r · √((e_a / a)² + (e_b / b)²), with the background error added in quadrature when subtracted.
 * No DOM, no drawing.
 */
var FACS = (typeof FACS !== 'undefined') ? FACS : {};

(function (FACS) {
  'use strict';
  var R = FACS.groups;
  var RA = {};

  function z(x) { return isFinite(x) ? x : 0; }

  // side: {name, channel, n, mean, sd, sem, values: [replicate values], bgMean, bgSd}
  // opts: {bgSub: bool, err: 'sd' | 'sem'}
  // -> {ratio, err, log2, num: {value, err}, den: {value, err}, reps: [numerator replicate / denominator value],
  //     ok: bool, notes: [text]}
  RA.compute = function (num, den, opts) {
    opts = opts || {};
    var ek = opts.err === 'sem' ? 'sem' : 'sd', notes = [];
    function side(s) {
      var v = s.mean, e = s[ek];
      if (opts.bgSub) {
        v = s.mean - s.bgMean;
        // the background is one value per channel (mean of the negative controls); its SD adds to every subtracted value
        e = isFinite(e) || isFinite(s.bgSd) ? Math.sqrt(z(e) * z(e) + z(s.bgSd) * z(s.bgSd)) : NaN;
      }
      return { value: v, err: e };
    }
    var a = side(num), b = side(den), out = { num: a, den: b, ratio: NaN, err: NaN, log2: NaN, reps: [], ok: false, notes: notes };
    // Signal check: a side below BACKGROUND_FOLD × its background carries no specific fluorescence.
    [[num, 'numerator'], [den, 'denominator']].forEach(function (p) {
      var s = p[0];
      if (isFinite(s.bgMean) && s.bgMean > 0 && s.mean < R.BACKGROUND_FOLD * s.bgMean) {
        notes.push(p[1] + ' ' + s.name + ' is at background level (< ' + R.BACKGROUND_FOLD + '× the negative control): the ratio mostly reflects autofluorescence');
      }
    });
    if (!(a.value > 0) || !(b.value > 0)) {
      notes.unshift('not determinable: ' + (!(b.value > 0) ? 'denominator' : 'numerator') + ' ≤ 0' + (opts.bgSub ? ' after background subtraction' : ''));
      return out;
    }
    out.ratio = a.value / b.value;
    out.err = isFinite(a.err) || isFinite(b.err) ? out.ratio * Math.sqrt(Math.pow(z(a.err) / a.value, 2) + Math.pow(z(b.err) / b.value, 2)) : NaN;
    out.log2 = Math.log(out.ratio) / Math.LN2;
    out.reps = (num.values || []).map(function (v) { return ((opts.bgSub ? v - num.bgMean : v)) / b.value; });
    out.ok = true;
    if (num.n < 2 && den.n < 2) notes.push('both sides are single tubes: no error estimate');
    else if (num.n < 2 || den.n < 2) notes.push((num.n < 2 ? 'numerator' : 'denominator') + ' is a single tube: its replicate error is unknown' +
      (opts.bgSub ? ' (only the background SD is included)' : ' and not included'));
    if (num.channel !== den.channel) notes.push('different channels: a ratio of two fluorophores (different detectors, brightness) is only comparable with the same ratio in other samples, not as an absolute amount');
    return out;
  };

  FACS.ratio = RA;
})(FACS);
