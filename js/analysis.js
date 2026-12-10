/*
 * Per-sample analysis: applies gates, classifies events, computes all statistics and QC flags,
 * and writes the plain-language summary from those numbers. No DOM, no drawing.
 */
var FACS = (typeof FACS !== 'undefined') ? FACS : {};

(function (FACS) {
  'use strict';
  var S = FACS.stats, G = FACS.gating;
  var A = {};

  // Thresholds for QC flags (all editable in one place).
  A.QC = {
    minP1Events: 5000,        // warn if P1 has fewer events
    lowGatedPct: 25,          // warn if P1 is below this % of all events
    debrisFsc: 15000,         // events with FSC-A below this ...
    debrisSsc: 5000,          // ... or SSC-A below this count as debris
    debrisPct: 10,            // warn above this debris %
    saturationPct: 0.5,       // warn if more than this % of events sit at the channel maximum
    saturationNotePct: 0.1,   // mention (without warning) above this %
    diagMinPct: 1,            // compensation check only if double+ is at least this % of P1 ...
    diagMinEvents: 50,        // ... and at least this many events
    diagR: 0.6,               // Pearson r of log10 values above which double+ events "lie on a diagonal"
    diagBright: 5,            // ... and only if double+ events are at least this many times the threshold in one channel
                              //     (dim, correlated double+ events are autofluorescence of large cells, not spillover)
    logFloor: 10              // display floor of the log axes (10^1); values ≤ this pile up at the axis
  };

  // ---------- number formatting ----------
  var F = {};
  F.int = function (x) {
    if (!isFinite(x)) return '–';
    return Math.round(x).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  };
  F.pct = function (x, d) { return isFinite(x) ? x.toFixed(d === undefined ? 1 : d) + '%' : '–'; };
  F.num = function (x) {
    // Fluorescence-style number: 3 significant figures, thousands separators.
    if (!isFinite(x)) return '–';
    var a = Math.abs(x);
    if (a >= 1000) return F.int(Number(x.toPrecision(3)));
    if (a >= 10) return Math.round(x).toString();
    return x.toPrecision(2);
  };
  F.fold = function (x) { return isFinite(x) ? (x >= 10 ? x.toFixed(0) : x.toFixed(1)) + '×' : '–'; };
  F.pow10 = function (lg) {
    // "≈1,000 (10^3.0)"
    return '≈' + F.num(Math.pow(10, lg)) + ' (10^' + lg.toFixed(1) + ')';
  };
  A.fmt = F;

  // ---------- modality ----------
  // Log-scale histogram of P1 values, smoothed; returns separated peaks with the fraction of events
  // in each peak's basin. Events ≤ logFloor are added to the lowest population.
  A.modality = function (col, mask, threshold) {
    var lo = 1, hi = Math.log(262144) / Math.LN10, bins = Math.round((hi - lo) / 0.05);
    var h = S.histogram(col, mask, { min: Math.pow(10, lo), max: Math.pow(10, hi), bins: bins, log: true, clampHigh: true });
    var y = S.smooth(h.counts, 2);
    var total = 0, i;
    for (i = 0; i < h.counts.length; i++) total += h.counts[i];
    total += h.below;
    var ymax = 0;
    for (i = 0; i < y.length; i++) if (y[i] > ymax) ymax = y[i];
    var peaks = S.findPeaks(y, ymax * 0.03);
    // Basins: split at the minimum between consecutive peaks.
    function basins(pk) {
      var cuts = [0];
      for (var p = 1; p < pk.length; p++) {
        var a = pk[p - 1].index, b = pk[p].index, m = a;
        for (var j = a; j <= b; j++) if (y[j] < y[m]) m = j;
        cuts.push(m);
      }
      cuts.push(y.length);
      return pk.map(function (q, k) {
        var n = 0;
        for (var j = cuts[k]; j < cuts[k + 1]; j++) n += h.counts[j];
        if (k === 0) n += h.below;
        return n / total;
      });
    }
    var fr = basins(peaks);
    // Drop tiny populations (< 2 %) and merge peaks closer than 0.4 decades (keep the taller one).
    var changed = true;
    while (changed && peaks.length > 1) {
      changed = false;
      for (var p = 0; p < peaks.length; p++) {
        var tooSmall = fr[p] < 0.02;
        var tooClose = p > 0 && (peaks[p].index - peaks[p - 1].index) * 0.05 < 0.4;
        if (tooSmall || tooClose) {
          var drop = p;
          if (tooClose && !tooSmall && peaks[p].height > peaks[p - 1].height) drop = p - 1;
          peaks.splice(drop, 1);
          fr = basins(peaks);
          changed = true;
          break;
        }
      }
    }
    var out = peaks.map(function (q, k) {
      var lg = lo + (q.index + 0.5) * 0.05;
      return { log10: lg, value: Math.pow(10, lg), fraction: fr[k], positive: isFinite(threshold) ? Math.pow(10, lg) > threshold : null };
    });
    return { peaks: out, bimodal: out.length >= 2, belowFloor: h.below / Math.max(1, total), smoothed: y };
  };

  // ---------- main analysis ----------
  // sample: {fcs, name}; cfg: {channels, labels, thresholds:{green, red, source}, p1:{lo,hi}, cellGate}
  A.analyze = function (sample, cfg) {
    var fcs = sample.fcs, d = fcs.data, n = fcs.eventCount;
    var ch = G.resolveChannels(fcs, cfg.channels);
    var fsc = d[ch.fsc], ssc = d[ch.ssc], ssw = d[ch.ssw], gr = d[ch.green], rd = d[ch.red];

    var cellMask = cfg.cellGate && cfg.cellGate.enabled ? G.cellGateMask(fsc, ssc, cfg.cellGate) : null;
    var p1 = G.rangeMask(ssw, cfg.p1.lo, cfg.p1.hi, cellMask);
    var classes = G.classify(gr, rd, p1, cfg.thresholds);
    var cc = G.classCounts(classes);
    var nP1 = n - cc.out;
    var nCells = cellMask ? S.count(cellMask) : null;

    var greenPos = G.classMask(classes, [2, 4]), redPos = G.classMask(classes, [3, 4]);
    var dbl = G.classMask(classes, [4]);
    var r = {
      name: sample.name,
      fileName: fcs.fileName,
      meta: fcs.meta,
      n: n,
      nCells: nCells,
      nP1: nP1,
      p1Pct: 100 * nP1 / n,
      p1: { lo: cfg.p1.lo, hi: cfg.p1.hi },
      thresholds: { green: cfg.thresholds.green, red: cfg.thresholds.red, source: cfg.thresholds.source || '', provisional: !!cfg.thresholds.provisional },
      labels: cfg.labels,
      channels: cfg.channels,
      counts: cc,
      pct: {
        neg: 100 * cc.neg / nP1, green: 100 * cc.green / nP1, red: 100 * cc.red / nP1, double: 100 * cc.double / nP1,
        greenAny: 100 * (cc.green + cc.double) / nP1, redAny: 100 * (cc.red + cc.double) / nP1
      },
      populations: G.populationTable(n, nCells, nP1, cc, cfg.labels),
      means: {
        fscAll: S.mean(fsc), sscAll: S.mean(ssc), fscP1: S.mean(fsc, p1), sscP1: S.mean(ssc, p1)
      },
      medians: {
        greenP1: S.median(gr, p1), redP1: S.median(rd, p1),
        greenPos: cc.green + cc.double ? S.median(gr, greenPos) : NaN,
        redPos: cc.red + cc.double ? S.median(rd, redPos) : NaN
      },
      meanFluor: { greenP1: S.mean(gr, p1), redP1: S.mean(rd, p1) },
      classes: classes,
      masks: { cells: cellMask, p1: p1 }
    };
    r.modality = {
      green: A.modality(gr, p1, cfg.thresholds.green),
      red: A.modality(rd, p1, cfg.thresholds.red)
    };

    // ---- QC ----
    var Q = A.QC, qc = { flags: [], notes: [] };
    var debris = 0;
    for (var i = 0; i < n; i++) if (fsc[i] < Q.debrisFsc || ssc[i] < Q.debrisSsc) debris++;
    qc.debrisPct = 100 * debris / n;
    qc.saturation = {};
    [['fsc', fsc], ['ssc', ssc], ['green', gr], ['red', rd]].forEach(function (p) {
      var range = fcs.channels[ch[p[0]]].range || 262144, k = 0;
      for (var j = 0; j < n; j++) if (p[1][j] >= range - 1) k++;
      qc.saturation[p[0]] = { count: k, pct: 100 * k / n };
    });
    qc.lowP1 = nP1 < Q.minP1Events;
    qc.lowGated = r.p1Pct < Q.lowGatedPct;
    qc.diagonal = null;
    if (cc.double >= Q.diagMinEvents && 100 * cc.double / nP1 >= Q.diagMinPct) {
      var c = S.correlation(gr, rd, dbl, function (v) { return v > 0 ? Math.log(v) / Math.LN10 : NaN; });
      c.medGreen = S.median(gr, dbl);
      c.medRed = S.median(rd, dbl);
      c.bright = c.medGreen >= Q.diagBright * cfg.thresholds.green || c.medRed >= Q.diagBright * cfg.thresholds.red;
      qc.diagonal = c;
    }
    r.qc = qc;
    r.text = A.describe(r);
    return r;
  };

  // ---------- written summary ----------
  function channelName(r, role) { return r.labels[role]; }

  function modalitySentence(r, role) {
    var m = r.modality[role], L = channelName(r, role), pk = m.peaks;
    if (!pk.length) return L + ': no clear peak (most events at or below the axis floor).';
    if (pk.length === 1) {
      return L + ' is unimodal, with a single peak at ' + F.pow10(pk[0].log10) + '.';
    }
    var main = pk.slice().sort(function (a, b) { return b.fraction - a.fraction; });
    var words = ['', '', 'two', 'three', 'four', 'five'];
    var desc = main.map(function (p, k) {
      var kind = p.positive === null ? '' : (p.positive ? 'positive ' : 'negative ');
      var size = k === 0 ? 'a main ' : (p.fraction < 0.2 ? 'a small ' : 'a ');
      var bright = (k > 0 && p.value > main[0].value) ? 'brighter ' : (k > 0 ? 'dimmer ' : '');
      return size + bright + kind + 'peak at ' + F.pow10(p.log10) + ', ' + F.pct(100 * p.fraction, 0) + ' of P1';
    });
    return L + ' is bimodal: ' + (words[pk.length] || pk.length) + ' populations — ' + desc.join('; ') + '.';
  }

  // Is there a population above the threshold, or only the upper tail of the negative one?
  // Distinct = the modality analysis finds a peak above the threshold.
  A.positiveKind = function (r, role) {
    var pctAny = r.pct[role + 'Any'];
    if (!(pctAny > 0)) return 'none';
    return r.modality[role].peaks.some(function (p) { return p.positive; }) ? 'distinct' : 'tail';
  };

  A.describe = function (r) {
    var L = r.labels, Q = A.QC, paras = [], flags = [], warn = [];
    var gate = 'SSC-W ' + F.int(r.p1.lo) + '–' + F.int(r.p1.hi);
    var s1 = F.int(r.n) + ' events were recorded';
    if (r.nCells !== null) s1 += ', ' + F.int(r.nCells) + ' (' + F.pct(100 * r.nCells / r.n) + ') passed the FSC/SSC cell gate';
    s1 += ', and ' + F.int(r.nP1) + ' (' + F.pct(r.p1Pct) + ' of all events) fell in the P1 singlet gate (' + gate + ').';
    if (r.qc.lowP1) s1 += ' P1 contains fewer than ' + F.int(Q.minP1Events) + ' events, so percentages below are less reliable.';
    paras.push(s1);

    if (r.thresholds.provisional) {
      warn.push(paras.length);
      paras.push('Provisional: no negative control is marked, so the thresholds (' + L.green + ' > ' + F.num(r.thresholds.green) + ', ' + L.red + ' > ' +
        F.num(r.thresholds.red) + ') are not based on a control and every positive/negative call below is provisional. Mark a negative control (blank) to fix them.');
    }
    var thrSrc = r.thresholds.source ? '; ' + r.thresholds.source : '';
    var s2 = 'Within P1, ' + F.pct(r.pct.green) + ' of cells were ' + L.green + '+ only, ' + F.pct(r.pct.red) + ' ' + L.red + '+ only, ' +
      F.pct(r.pct.double) + ' double positive and ' + F.pct(r.pct.neg) + ' negative (thresholds: ' + L.green + ' > ' + F.num(r.thresholds.green) +
      ', ' + L.red + ' > ' + F.num(r.thresholds.red) + thrSrc + '). ';
    // Median of the positive events only where they form their own population; a tail has no meaningful "positive median".
    var kind = { green: A.positiveKind(r, 'green'), red: A.positiveKind(r, 'red') };
    var mf = [];
    if (kind.green === 'distinct') mf.push(L.green + '+ cells had a median ' + L.green + ' intensity of ' + F.num(r.medians.greenPos));
    if (kind.red === 'distinct') mf.push(L.red + '+ cells ' + (mf.length ? '' : 'had ') + 'a median ' + L.red + ' intensity of ' + F.num(r.medians.redPos));
    s2 += (mf.length ? mf.join(' and ') + ' (median' : 'Median') + ' of all P1 events: ' + L.green + ' ' + F.num(r.medians.greenP1) + ', ' + L.red + ' ' + F.num(r.medians.redP1) + (mf.length ? ').' : '.');
    ['green', 'red'].forEach(function (role) {
      if (kind[role] !== 'tail') return;
      var pk = r.modality[role].peaks, main = pk.length ? pk.slice().sort(function (a, b) { return b.fraction - a.fraction; })[0] : null;
      s2 += ' No distinct ' + L[role] + '+ population: the ' + F.pct(r.pct[role + 'Any']) + ' above the threshold is the upper tail of the negative population' +
        (main ? ' (its peak is at ' + F.pow10(main.log10) + ', below the threshold of ' + F.num(r.thresholds[role]) + ')' : '') + '.';
    });
    paras.push(s2.trim());

    paras.push(modalitySentence(r, 'green') + ' ' + modalitySentence(r, 'red'));

    // Quality flags
    var qc = r.qc;
    if (qc.lowP1) flags.push('Low event count: P1 has ' + F.int(r.nP1) + ' events (< ' + F.int(Q.minP1Events) + ').');
    if (qc.lowGated) flags.push('Low gated fraction: only ' + F.pct(r.p1Pct) + ' of events are in P1 — check the gate and the sample (clumping, debris).');
    if (qc.debrisPct > Q.debrisPct) flags.push('Large debris fraction: ' + F.pct(qc.debrisPct) + ' of events have FSC-A < ' + F.int(Q.debrisFsc) + ' or SSC-A < ' + F.int(Q.debrisSsc) + '.');
    var satNames = { fsc: 'FSC-A', ssc: 'SSC-A', green: L.green, red: L.red };
    var satWarn = [], satNote = [];
    for (var k in qc.saturation) {
      var s = qc.saturation[k];
      if (s.pct > Q.saturationPct) satWarn.push(satNames[k] + ' ' + F.int(s.count) + ' (' + F.pct(s.pct, 2) + ')');
      else if (s.pct > Q.saturationNotePct) satNote.push(satNames[k] + ' ' + F.int(s.count) + ' (' + F.pct(s.pct, 2) + ')');
    }
    if (satWarn.length) flags.push('Saturation: events piled up at the axis maximum in ' + satWarn.join(', ') + '. Consider lowering the PMT voltage.');
    var diagNote = '';
    if (qc.diagonal && qc.diagonal.r > Q.diagR && !qc.diagonal.bright) {
      diagNote = ' The ' + F.pct(r.pct.double) + ' double-positive events are dim (median ' + L.green + ' ' + F.num(qc.diagonal.medGreen) + ', ' + L.red + ' ' +
        F.num(qc.diagonal.medRed) + ', just above the thresholds) and correlated (r = ' + qc.diagonal.r.toFixed(2) +
        '), which points to autofluorescence of large cells rather than co-expression or spillover.';
    }
    if (qc.diagonal && qc.diagonal.r > Q.diagR && qc.diagonal.bright) {
      flags.push('Possible spillover: double-positive events lie along a diagonal (r = ' + qc.diagonal.r.toFixed(2) + ' between log ' + L.green +
        ' and log ' + L.red + '). Check single-colour controls and consider compensation before calling them co-expressing.');
    }
    var qcText = flags.length ? 'Quality: ' + flags.join(' ') : 'Quality: no problems detected (debris ' + F.pct(qc.debrisPct) + ').';
    if (satNote.length) qcText += ' A few events are at the axis maximum (' + satNote.join(', ') + ').';
    qcText += diagNote;
    paras.push(qcText);
    if (flags.length) warn.push(paras.length - 1);
    return { paragraphs: paras, flags: flags, warn: warn, kind: kind };
  };

  FACS.analysis = A;
  FACS.fmt = F;
})(FACS);
