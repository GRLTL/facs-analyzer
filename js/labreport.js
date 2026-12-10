/*
 * Lab-report text for one plasmid group: a "Results" and a "Discussion" section written from the group statistics
 * (groups.js), the control strains (controls.js) and per-replicate distribution shape (analysis.js).
 * The text is generated from rules, not from a language model: every sentence is tied to a number in the app.
 * Biological statements are limited to what flow cytometry can show (whole-cell fluorescence) and general facts
 * about the control genes. No DOM, no drawing.
 */
var FACS = (typeof FACS !== 'undefined') ? FACS : {};

(function (FACS) {
  'use strict';
  var F = FACS.fmt, R = FACS.groups;
  var LR = {};

  // Fold over background: below BACKGROUND_FOLD = no signal; then weak / clear / strong.
  LR.LEVELS = [{ min: 20, word: 'strong' }, { min: 5, word: 'clear' }, { min: R.BACKGROUND_FOLD, word: 'weak' }];
  LR.HETERO_PCT = 80;     // signal with fewer % positive cells than this: describe a non-fluorescent subpopulation
  LR.SIMILAR = 1.5;       // "comparable to" a control strain if within this factor

  LR.FLUOR = { green: 'mNeonGreen (mNG)', red: 'mScarlet (mSc)' };
  // Short background on the control genes (endogenously tagged, native promoter, one genomic copy).
  LR.GENES = {
    PGK1: '3-phosphoglycerate kinase, glycolysis',
    ENO2: 'enolase II, glycolysis',
    CDC19: 'pyruvate kinase, glycolysis',
    SEM1: 'a small subunit of the proteasome lid and of the TREX-2 mRNA export complex',
    MSN5: 'a karyopherin that exports proteins from the nucleus',
    PDR5: 'an ABC multidrug transporter of the plasma membrane'
  };

  function level(fold) {
    for (var i = 0; i < LR.LEVELS.length; i++) if (fold >= LR.LEVELS[i].min) return LR.LEVELS[i].word;
    return null;
  }
  function pm(m, sd, fn) { return fn(m) + (isFinite(sd) ? ' ± ' + fn(sd) : ''); }
  function f2(x) { return isFinite(x) ? (Math.abs(x) >= 100 ? F.int(x) : Math.abs(x) >= 10 ? x.toFixed(1) : x.toFixed(2)) : '–'; }
  function pct(x) { return isFinite(x) ? x.toFixed(1) + '%' : '–'; }
  function list(a) { return a.length <= 1 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; }
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

  // Per channel: what the data show for the group.
  LR.channelFacts = function (g, k) {
    var st = g.ch[k], vs = st.vs, reps = g.replicates;
    var fold = vs ? vs.fold : NaN, foldSd = vs ? vs.fold_sd : NaN;
    var kinds = reps.map(function (r) { return r.extra ? r.extra.kind[k] : null; });
    return {
      channel: k, mean: st.mean, sd: st.sd, cv: st.cv, n: st.n, values: st.values,
      fold: fold, foldSd: foldSd, control: vs ? vs.control : '', controlMean: vs ? vs.controlMean : NaN,
      signal: isFinite(fold) && fold >= R.BACKGROUND_FOLD,
      borderline: isFinite(fold) && fold >= R.BACKGROUND_FOLD && isFinite(foldSd) && fold - foldSd < R.BACKGROUND_FOLD,
      level: isFinite(fold) ? level(fold) : null,
      pctPos: g.pct[k + 'Any'].mean, pctPosSd: g.pct[k + 'Any'].sd,
      distinct: kinds.filter(function (x) { return x === 'distinct'; }).length, kinds: kinds
    };
  };

  // ctx: {group, others: [plasmid groups], strains: [control-strain groups with .strain], orderChecks,
  //       info: {construct, expected, loc}, labels, metric, err}
  // -> {results: [paragraph], discussion: [paragraph], facts}
  LR.write = function (ctx) {
    var g = ctx.group, L = ctx.labels, info = ctx.info || {}, M = R.METRICS[ctx.metric].label.toLowerCase();
    var res = [], dis = [];
    var fx = { green: LR.channelFacts(g, 'green'), red: LR.channelFacts(g, 'red') };
    var withSignal = ['green', 'red'].filter(function (k) { return fx[k].signal; });
    var reps = g.replicates, nP1 = reps.map(function (r) { return r.nP1; });
    var chName = function (k) { return L[k] + ' (' + LR.FLUOR[k].split(' ')[0] + ' channel)'; };
    var constructTxt = info.construct ? ' (' + info.construct + ')' : '';

    // ---------- Results ----------
    res.push('Yeast cells carrying plasmid ' + g.name + constructTxt + ' were analysed by flow cytometry in ' + g.n + ' biological replicate' + (g.n > 1 ? 's' : '') +
      ' (' + list(reps.map(function (r) { return r.name; })) + '). Single cells were selected by the P1 gate on SSC-W (' +
      (Math.min.apply(null, nP1) === Math.max.apply(null, nP1) ? F.int(nP1[0]) : F.int(Math.min.apply(null, nP1)) + '–' + F.int(Math.max.apply(null, nP1))) +
      ' cells per replicate), and fluorescence was quantified as the ' + M + ' of P1 in each replicate' + (g.n > 1 ? '; values are given as mean ± SD of the replicates' : '') +
      (fx.green.control ? ', with untransformed cells (' + fx.green.control + ') as the autofluorescence background.' : '. No negative control was marked, so no background comparison is possible.'));

    ['green', 'red'].forEach(function (k) {
      var f = fx[k];
      if (!isFinite(f.mean)) return;
      var t = chName(k) + ': ' + pm(f.mean, f.sd, F.num);
      if (!isFinite(f.fold)) { res.push(t + '.'); return; }
      t += ' compared with ' + F.num(f.controlMean) + ' in the background control, a ' + pm(f.fold, f.foldSd, f2) + '-fold difference. ';
      if (!f.signal) {
        t += 'This is within the range of autofluorescence (< ' + R.BACKGROUND_FOLD + '-fold), so no ' + L[k] + ' expression was detected.';
      } else {
        t += cap(f.level) + ' ' + L[k] + ' signal' + (f.borderline ? ', but the lower end of the SD reaches the background range, so the signal is borderline' : '') + '. ';
        t += 'On average ' + pm(f.pctPos, f.pctPosSd, pct) + ' of the cells were ' + L[k] + '-positive (above the 99th percentile of the background control). ';
        if (f.distinct === f.n && f.n) {
          t += 'The positive cells formed a separate population' + (f.n > 1 ? ' in every replicate' : '');
          if (f.pctPos < LR.HETERO_PCT) t += ', next to a non-fluorescent population of about ' + pct(100 - f.pctPos) + ' of the cells (bimodal distribution)';
          t += '.';
        } else if (f.distinct === 0) {
          t += 'The positive cells did not form a separate peak: the whole population was shifted to higher fluorescence (unimodal distribution).';
        } else {
          t += 'A separate positive population was seen in ' + f.distinct + ' of ' + f.n + ' replicates only.';
        }
      }
      res.push(t);
    });

    // Replicate agreement
    var cvTxt = withSignal.map(function (k) {
      var f = fx[k];
      return L[k] + ' ' + list(f.values.map(F.num)) + ' (CV ' + (isFinite(f.cv) ? f.cv.toFixed(0) + '%' : '–') + ')';
    });
    if (g.n >= 2 && cvTxt.length) {
      var bad = withSignal.filter(function (k) { return fx[k].cv > R.CV_FLAG; });
      res.push('The replicates gave ' + cvTxt.join('; ') + '. ' + (bad.length ? 'The replicates differ by more than ' + R.CV_FLAG + '% CV in ' + list(bad.map(function (k) { return L[k]; })) + ', so the group mean is uncertain.'
        : 'The replicates agreed within ' + R.CV_FLAG + '% CV.'));
    } else if (g.n < 2) res.push('Only one tube was measured, so the reproducibility of this result cannot be assessed.');

    // Position among the endogenously tagged control strains (same fluorophore = same channel)
    var place = {};
    withSignal.forEach(function (k) {
      var cs = (ctx.strains || []).filter(function (s) { return s.strain.channel === k && isFinite(s.ch[k].mean); })
        .map(function (s) { return { gene: s.strain.gene, loc: s.strain.loc, v: s.ch[k].mean, name: s.strain.gene + '-' + s.strain.fluor }; })
        .sort(function (a, b) { return b.v - a.v; });
      if (!cs.length) return;
      var v = fx[k].mean, above = cs.filter(function (c) { return c.v > v; }), below = cs.filter(function (c) { return c.v <= v; });
      var near = cs.slice().sort(function (a, b) { return Math.abs(Math.log(a.v / v)) - Math.abs(Math.log(b.v / v)); })[0];
      var p = { cs: cs, above: above, below: below, near: near, ratio: v / near.v };
      place[k] = p;
      var t = 'Compared with the endogenously tagged ' + cs[0].name.split('-')[1] + ' control strains (' + cs.map(function (c) { return c.gene + ' ' + F.num(c.v); }).join(', ') + '), ' + g.name + ' ';
      if (!above.length) t += 'was brighter than all of them (' + F.fold(v / cs[0].v) + ' the brightest, ' + cs[0].gene + ')';
      else if (!below.length) t += 'was dimmer than all of them (' + F.fold(cs[cs.length - 1].v / v) + ' below the dimmest, ' + cs[cs.length - 1].gene + ')';
      else t += 'lay between ' + below[0].gene + ' and ' + above[above.length - 1].gene;
      if (above.length && below.length && p.ratio <= LR.SIMILAR && p.ratio >= 1 / LR.SIMILAR) t += ' and was closest to ' + near.gene + ' (' + F.fold(p.ratio >= 1 ? p.ratio : 1 / p.ratio) + (p.ratio >= 1 ? ' higher' : ' lower') + ')';
      res.push(t + ' in ' + L[k] + '.');
    });

    // Rank among the other plasmids
    var others = (ctx.others || []);
    withSignal.forEach(function (k) {
      var all = others.concat([g]).filter(function (x) { return isFinite(x.ch[k].mean); }).sort(function (a, b) { return b.ch[k].mean - a.ch[k].mean; });
      if (all.length < 2) return;
      var i = all.indexOf(g), t = 'Among the ' + all.length + ' plasmid groups, ' + g.name + ' ranked ' + (i + 1) + ' of ' + all.length + ' in ' + L[k];
      var sig = all.filter(function (x) { return x.ch[k].background === false; }), low = sig[sig.length - 1], parts = [];
      if (i > 0) parts.push(F.fold(all[0].ch[k].mean / g.ch[k].mean) + ' below the highest, ' + all[0].name);
      if (low && low !== g) parts.push(F.fold(g.ch[k].mean / low.ch[k].mean) + ' above the lowest with signal, ' + low.name);
      if (parts.length) t += ' (' + parts.join('; ') + ')';
      var ov = all.filter(function (x) {
        if (x === g || x.ch[k].background !== false) return false;
        var a = x.ch[k], b = g.ch[k];
        return isFinite(a.sd) && isFinite(b.sd) && Math.abs(a.mean - b.mean) <= a.sd + b.sd;
      }).map(function (x) { return x.name; });
      res.push(t + '.' + (ov.length ? ' Its mean ± SD overlaps with ' + list(ov) + ', so these cannot be distinguished with ' + g.n + ' replicates.' : ''));
    });

    // Possible spillover of a bright channel into the other
    if (withSignal.length === 2) {
      var hi = fx.green.fold > fx.red.fold ? 'green' : 'red', lo = hi === 'green' ? 'red' : 'green';
      if (fx[hi].fold >= 20 && fx[lo].fold < 5) res.push('The weak ' + L[lo] + ' signal next to the strong ' + L[hi] + ' signal may be partly spillover of ' + LR.FLUOR[hi].split(' ')[0] +
        ' fluorescence into the ' + L[lo] + ' detector (no compensation was applied).');
    }

    // ---------- Discussion ----------
    var exp = info.expected || 'auto';
    var expSet = exp === 'both' ? ['green', 'red'] : exp === 'green' || exp === 'red' ? [exp] : [];
    if (exp !== 'auto') {
      var ok = expSet.filter(function (k) { return fx[k].signal; }), missing = expSet.filter(function (k) { return !fx[k].signal; });
      var extra = withSignal.filter(function (k) { return expSet.indexOf(k) < 0; });
      var t = '';
      if (!missing.length && !extra.length) t = exp === 'none' ? 'As expected for a construct without a fluorescent reporter, ' + g.name + ' showed no fluorescence above background.' :
        'The result agrees with the expectation: ' + list(ok.map(function (k) { return L[k]; })) + ' fluorescence was detected.';
      else {
        if (ok.length) t += 'As expected, ' + list(ok.map(function (k) { return L[k]; })) + ' fluorescence was detected. ';
        if (missing.length) t += 'Contrary to the expectation, no ' + list(missing.map(function (k) { return L[k]; })) + ' fluorescence was detected. ';
        if (extra.length) t += 'Unexpectedly, ' + list(extra.map(function (k) { return L[k]; })) + ' fluorescence was detected although no such reporter was expected; possible explanations are a mix-up of tubes or strains, a different strain background with higher autofluorescence than the control, or spillover from the other fluorophore.';
      }
      dis.push(t.trim());
    }
    if (withSignal.length) {
      var weak = withSignal.filter(function (k) { return !fx[k].borderline; }).length === 0;
      if (weak) dis.push('The ' + list(withSignal.map(function (k) { return L[k]; })) + ' signal of ' + g.name + ' is only slightly above autofluorescence and ' +
        (g.n > 1 ? 'not consistent between the replicates' : 'comes from a single tube') + ', so expression of the reporter is not established. ' +
        'If real, it would indicate low expression; more replicates, or microscopy of individual cells, are needed to confirm it.');
      else dis.push('Fluorescence above autofluorescence shows that the reporter gene on ' + g.name + ' was expressed: the plasmid DNA was transcribed into mRNA, the mRNA was translated, and the protein folded and matured into its fluorescent form. ' +
        'Because the fluorescence is the end product of this whole pathway, flow cytometry alone cannot tell whether differences between constructs arise at the level of transcription (promoter strength), mRNA stability, translation or protein stability. ' +
        'Measuring the mRNA directly (e.g. RT-qPCR) would separate the transcriptional from the post-transcriptional steps.');
    } else {
      dis.push('No fluorescence above background was detected. Possible causes along the path from DNA to fluorescent protein are: the cells did not carry the plasmid (failed transformation or plasmid loss without selection), ' +
        'the promoter was not active under the growth conditions, an error in the construct (e.g. frameshift, missing start codon or terminator), unstable mRNA, or a protein that did not fold or mature. ' +
        'Sequencing the plasmid, checking the transcript (RT-qPCR) and checking the protein (western blot or microscopy) would distinguish these.');
    }
    withSignal.forEach(function (k) {
      var p = place[k];
      if (!p || fx[k].borderline) return;
      var genes = p.cs.map(function (c) { return c.gene + (LR.GENES[c.gene] ? ' (' + LR.GENES[c.gene] + ')' : ''); });
      var t = 'The control strains carry ' + LR.FLUOR[k] + ' fused to endogenous genes, expressed from their native promoters from a single genomic copy: ' + list(genes) + '. ';
      if (!p.above.length) t += 'The ' + L[k] + ' level of ' + g.name + ' exceeded even ' + p.cs[0].gene + ', which suggests a strong promoter and/or a plasmid present in several copies per cell. ';
      else if (!p.below.length) t += 'The ' + L[k] + ' level of ' + g.name + ' was below even ' + p.cs[p.cs.length - 1].gene + ', so the construct produced less protein than any of the tagged endogenous genes. ';
      else t += 'With a level between ' + p.below[0].gene + ' and ' + p.above[p.above.length - 1].gene + ', the construct produced an amount of fluorescent protein within the range of these endogenous proteins. ';
      t += 'Plasmid expression also depends on the copy number (about 1–2 copies per cell for CEN/ARS plasmids, more for 2µ plasmids), so this comparison describes protein output, not promoter strength alone. ' +
        'The comparison is only valid within one fluorophore: ' + LR.FLUOR.green.split(' ')[0] + ' and ' + LR.FLUOR.red.split(' ')[0] + ' differ in brightness and maturation, are excited by different lasers and measured by different detectors, ' +
        'and yeast autofluorescence is higher in the green channel, so ' + L.green + ' and ' + L.red + ' values cannot be compared with each other directly.';
      dis.push(t);
    });
    // Only where every replicate shows a separate positive population and the signal is not borderline.
    var het = withSignal.filter(function (k) { return fx[k].pctPos < LR.HETERO_PCT && fx[k].distinct === fx[k].n && !fx[k].borderline; });
    if (het.length) {
      dis.push('Part of the population (about ' + list(het.map(function (k) { return pct(100 - fx[k].pctPos) + ' in ' + L[k]; })) + ') was not fluorescent although the plasmid is expressed in the other cells. ' +
        'This is typical for plasmid-borne expression in yeast: cells lose the plasmid during growth, especially when selection is relaxed, and expression varies with plasmid copy number and cell-cycle stage. ' +
        'Growing the cells under selection and measuring in exponential phase would reduce this; the fraction of positive cells is therefore part of the result and is reported separately from the intensity.');
    }
    if (info.loc) {
      var same = (ctx.strains || []).filter(function (s) { return s.strain.loc === info.loc; }).map(function (s) { return s.strain.gene; })
        .filter(function (x, i, a) { return a.indexOf(x) === i; });
      dis.push('The protein is expected to localise to the ' + info.loc + '. Flow cytometry measures the total fluorescence of each cell and cannot show where the protein is; the localization has to be confirmed by fluorescence microscopy' +
        (same.length ? ', using the ' + list(same) + ' control strain' + (same.length > 1 ? 's' : '') + ' as reference for the ' + info.loc + ' pattern.' : '.'));
    }
    var failed = (ctx.orderChecks || []).filter(function (c) { return c.ok === false; });
    if (failed.length) {
      dis.push('Caution: the control strains were not in the expected order in ' + list(failed.map(function (c) { return c.loc + ', ' + c.fluor + ' (measured ' + c.list.map(function (e) { return e.strain.gene + ' ' + F.num(e.value); }).join(', ') + ')'; })) +
        '. With single tubes per control this may reflect culture-to-culture variation (growth phase, cell density) rather than true expression differences, so placing ' + g.name + ' relative to these controls is only approximate.');
    }
    dis.push('Limitations: with n = ' + g.n + ' biological replicate' + (g.n === 1 ? '' : 's') + ' per plasmid and single tubes for the controls, the differences are described but not statistically tested; at least three replicates per group would allow a t-test or ANOVA. ' +
      'The measurement is a single time point, and intensities are only comparable because all tubes were recorded with the same instrument settings. ' +
      'Next steps: more biological replicates, RT-qPCR of the reporter mRNA to link fluorescence to transcription, and microscopy to check localization.');

    return { results: res, discussion: dis, facts: fx };
  };

  // =====================================================================================================
  // Comparison BETWEEN plasmid groups (the data of the "Compare plasmids" chart).
  // Plasmids are named "<student group> <promoter>-<reporter>" ("G1 synP-RFP"). Groups still named by tube number
  // ("G1 #3", "G3#3", "g3#4", "G1-#2") get their construct from a number -> construct map (editable in the app).
  LR.REF_PROMOTER = 'TEF';          // the reference promoter of the paired comparison (test / reference)
  LR.DEFAULT_MAP = { 1: 'synP-GFP', 2: 'TEF-GFP', 3: 'synP-RFP', 4: 'TEF-RFP' };
  LR.REP_DIFF = 30;                 // flag a group whose replicates differ by more than this % ((max − min) / mean)
  LR.SAME = 1.5;                    // ratio within 1/SAME..SAME: "comparable"
  var REPORTER = { gfp: ['GFP', 'green'], mng: ['mNG', 'green'], rfp: ['RFP', 'red'], msc: ['mSc', 'red'] };

  // -> {sg: 'G1', promoter, reporter, channel, construct, fromNumber} or null
  LR.parseConstruct = function (name, map) {
    var s = String(name).trim(), sg, construct, fromNumber = false;
    var m = /^(g\d+)[\s_-]*([A-Za-z]\w*)[\s-]+(GFP|RFP|mNG|mSc)$/i.exec(s);
    if (m) { sg = m[1]; construct = m[2] + '-' + m[3]; }
    else {
      m = /^(g\d+)[\s_-]*#\s*(\d+)/i.exec(s);
      if (!m || !map || !map[m[2]]) return null;
      sg = m[1]; construct = map[m[2]]; fromNumber = m[2];
    }
    var p = /^(.+?)[\s-]+(GFP|RFP|mNG|mSc)$/i.exec(String(construct).trim());
    if (!p) return null;
    var r = REPORTER[p[2].toLowerCase()];
    return { sg: sg.toUpperCase(), promoter: p[1], reporter: r[0], channel: r[1], construct: p[1] + '-' + r[0], fromNumber: fromNumber };
  };

  function z(x) { return isFinite(x) ? x : 0; }
  // a / b with the error (SD or SEM, as given) propagated from both; a single tube contributes no error.
  function ratio(a, ea, b, eb) {
    var r = a / b, rel = Math.sqrt(Math.pow(z(ea) / a, 2) + Math.pow(z(eb) / b, 2));
    return { value: r, err: isFinite(ea) || isFinite(eb) ? r * rel : NaN };
  }
  function fx(x) { return isFinite(x) ? (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x >= 0.1 ? x.toFixed(2) : x.toPrecision(2)) : '–'; }
  function fr(r) { return fx(r.value) + (isFinite(r.err) ? ' ± ' + fx(r.err) : ''); }
  function nm(g) { return g.label || g.name; }
  // (max − min) / mean of the replicate values, in %; NaN for a single tube
  function repDiff(v) { if (v.length < 2) return NaN; var m = v.reduce(function (a, b) { return a + b; }, 0) / v.length; return 100 * (Math.max.apply(null, v) - Math.min.apply(null, v)) / m; }
  function nmList(gs) { return list(gs.map(nm)); }
  function sd(v) { if (v.length < 2) return NaN; var m = v.reduce(function (a, b) { return a + b; }, 0) / v.length; return Math.sqrt(v.reduce(function (a, b) { return a + (b - m) * (b - m); }, 0) / (v.length - 1)); }

  // ctx: {groups: [plasmid group stats with .construct], channels: ['red'] | ['green'] | ['green','red'], negs: [negative-control stats],
  //       strains: [control-strain stats with .strain], ref: group stats (panel reference) | null, err: 'sd'|'sem', metric, labels,
  //       settings: {cmp: K.compareSettings(...), voltages: 'FSC-A 80 V, ...'}, normalize: bool, map}
  // -> {results, discussion, ratios: {channel: [pair]}, background: [...], refs: {channel: group}}
  LR.writeCompare = function (ctx) {
    var L = ctx.labels, E = ctx.err === 'sem' ? 'SEM' : 'SD', M = R.METRICS[ctx.metric].label.toLowerCase();
    var res = [], dis = [], out = { ratios: {}, background: [], refs: {} };
    // Only plasmids whose reporter is in the chosen channel(s) (unparsed names: all).
    var groups = ctx.groups.filter(function (g) { return !g.construct || ctx.channels.indexOf(g.construct.channel) >= 0; });
    if (!groups.length) return { results: ['No plasmid groups are selected.'], discussion: [], ratios: {}, background: [], refs: {} };
    groups.forEach(function (g) { g.label = g.construct && g.construct.fromNumber ? g.name + ' (' + g.construct.construct + ')' : g.name; });
    var e = function (st) { return st[ctx.err]; };

    // 1. Overview
    var ns = {};
    groups.forEach(function (g) { (ns[g.n] = ns[g.n] || []).push(nm(g)); });
    var nKeys = Object.keys(ns).sort(function (a, b) { return b - a; });
    var nTxt = nKeys.length === 1 ? 'n = ' + nKeys[0] + ' biological replicate' + (nKeys[0] === '1' ? '' : 's') + ' (independent cultures) per group'
      : 'n = ' + nKeys[0] + ' biological replicates per group, except ' + nKeys.slice(1).map(function (k) { return list(ns[k]) + ' (n = ' + k + ')'; }).join(', ');
    var mapped = groups.filter(function (g) { return g.construct && g.construct.fromNumber; });
    res.push(groups.length + ' plasmid groups were compared in ' + list(ctx.channels.map(function (k) { return L[k]; })) + ' (' + nTxt + '). ' +
      'Each replicate value is the ' + M + ' fluorescence of the P1-gated single cells of one tube; bars and numbers are the mean of the replicate values with ' +
      (E === 'SD' ? 'the SD between replicates (n − 1)' : 'the SEM (SD/√n)') + ' as error bars. Control strains and negative controls are single tubes (n = 1, no error bar).' +
      (mapped.length ? ' Groups named by tube number were assigned their construct as ' + Object.keys(ctx.map || {}).map(function (k) { return '#' + k + ' = ' + ctx.map[k]; }).join(', ') + '.' : ''));

    var failedAll = [], pairsAll = [], spreadAll = [];
    ctx.channels.forEach(function (k) {
      var cand = groups.filter(function (g) { return g.construct ? g.construct.channel === k : true; }).filter(function (g) { return isFinite(g.ch[k].mean); });
      if (!cand.length) return;
      var negs = ctx.negs.filter(function (n) { return isFinite(n.ch[k].mean); });
      var negMax = negs.length ? Math.max.apply(null, negs.map(function (n) { return n.ch[k].mean; })) : NaN;
      var limit = R.BACKGROUND_FOLD * negMax;
      var above = isFinite(limit) ? cand.filter(function (g) { return g.ch[k].mean >= limit; }) : cand.slice();
      var failed = cand.filter(function (g) { return above.indexOf(g) < 0; });
      // Reference: the panel's reference group if it has signal in this channel, else the first reference-promoter group with signal.
      var ref = ctx.ref && above.indexOf(ctx.ref) >= 0 ? ctx.ref : above.filter(function (g) { return g.construct && g.construct.promoter.toLowerCase() === LR.REF_PROMOTER.toLowerCase(); })[0] || null;
      out.refs[k] = ref;
      var refNote = ref && ref !== ctx.ref ? ' (reference ' + nm(ref) + '; the reference chosen in Compare plasmids' + (ctx.ref ? ', ' + nm(ctx.ref) + ', has no ' + L[k] + ' signal' : ' is not set') + ')' : ref ? ' (reference ' + nm(ref) + ')' : '';

      // 2. Ranking
      var sorted = cand.slice().sort(function (a, b) { return b.ch[k].mean - a.ch[k].mean; });
      res.push(L[k] + ', from highest to lowest' + refNote + ': ' + sorted.map(function (g) {
        var st = g.ch[k], t = nm(g) + ' ' + F.num(st.mean) + (isFinite(e(st)) ? ' ± ' + F.num(e(st)) : ' (n = 1)');
        if (failed.indexOf(g) >= 0) return t + ' [not above background]';
        if (ref && g !== ref) t += ' (' + fr(ratio(st.mean, e(st), ref.ch[k].mean, e(ref.ch[k]))) + '× ' + nm(ref) + ')';
        else if (g === ref) t += ' (reference = 1)';
        return t;
      }).join('; ') + '.');

      // 5. Background check (reported here, before the ratios that exclude these groups)
      if (negs.length) {
        var negTxt = negs.map(function (n) { return n.name + ' ' + F.num(n.ch[k].mean); }).join(' and ');
        if (failed.length) {
          res.push('Background check (' + L[k] + '): the negative controls gave ' + negTxt + '; a plasmid was counted as above background if its mean was at least ' + R.BACKGROUND_FOLD + '× the brighter control (≥ ' + F.num(limit) + '). ' +
            'Not above background: ' + failed.map(function (g) { return nm(g) + ' ' + F.num(g.ch[k].mean) + ' (' + fx(g.ch[k].mean / negMax) + '× the brighter control)'; }).join(', ') +
            '. ' + (failed.length > 1 ? 'These were excluded from all ratios below and most likely reflect' : 'It was excluded from all ratios below and most likely reflects') + ' a failed construct or transformation (or loss of the plasmid).');
          failed.forEach(function (g) { failedAll.push({ g: g, k: k }); });
        } else {
          res.push('Background check (' + L[k] + '): all ' + cand.length + ' plasmids were above background (≥ ' + R.BACKGROUND_FOLD + '× the brighter negative control; controls ' + negTxt + ').');
        }
      }
      out.background = out.background.concat(failed.map(function (g) { return { name: g.name, channel: k }; }));

      // 3. Paired comparison test promoter / reference promoter within each student group (same reporter)
      var parsed = cand.filter(function (g) { return g.construct; });
      var sgs = parsed.map(function (g) { return g.construct.sg; }).filter(function (x, i, a) { return a.indexOf(x) === i; }).sort();
      var refP = LR.REF_PROMOTER.toLowerCase();
      var tests = parsed.map(function (g) { return g.construct.promoter; }).filter(function (x, i, a) { return x.toLowerCase() !== refP && a.indexOf(x) === i; });
      tests.forEach(function (tp) {
        var pairs = [], skipped = [], reporter = '';
        sgs.forEach(function (sg) {
          var t = parsed.filter(function (g) { return g.construct.sg === sg && g.construct.promoter === tp; }),
            r = parsed.filter(function (g) { return g.construct.sg === sg && g.construct.promoter.toLowerCase() === refP; });
          if (!t.length || !r.length) { skipped.push(sg + ': no ' + (t.length ? LR.REF_PROMOTER : tp) + ' group selected'); return; }
          // Several groups with one construct (e.g. a re-measured tube kept as its own group): prefer one above background.
          function pick(list) {
            var ok = list.filter(function (x) { return failed.indexOf(x) < 0; });
            if (ok.length > 1) skipped.push(sg + ': ' + list.length + ' groups are ' + list[0].construct.construct + ' (' + nmList(list) + ') — merge them in the group editor; ' + nm(ok[0]) + ' is used');
            return ok[0] || list[0];
          }
          t = pick(t); r = pick(r); reporter = t.construct.reporter;
          if (failed.indexOf(r) >= 0 || failed.indexOf(t) >= 0) { skipped.push(sg + ': not compared — ' + list([t, r].filter(function (x) { return failed.indexOf(x) >= 0; }).map(nm)) + ' not above background'); return; }
          var q = ratio(t.ch[k].mean, e(t.ch[k]), r.ch[k].mean, e(r.ch[k]));
          pairs.push({ sg: sg, test: t, ref: r, ratio: q.value, err: q.err, channel: k, dots: t.ch[k].values.map(function (v) { return v / r.ch[k].mean; }), n: t.ch[k].n });
        });
        if (!pairs.length && !skipped.length) return;
        reporter = reporter || (parsed[0] && parsed[0].construct.reporter);
        var name = tp + '-' + reporter + ' / ' + LR.REF_PROMOTER + '-' + reporter;
        var t = 'Paired comparison ' + name + ' within each student group: ' + (pairs.length ? pairs.map(function (p) {
          var shaky = [p.test, p.ref].filter(function (g) { return repDiff(g.ch[k].values) > LR.REP_DIFF; });
          return p.sg + ' ' + fr({ value: p.ratio, err: p.err }) + ' (' + F.num(p.test.ch[k].mean) + ' vs ' + F.num(p.ref.ch[k].mean) + '; ' + (p.ratio < 1 ? LR.REF_PROMOTER + ' ' + fx(1 / p.ratio) + '× higher' : tp + ' ' + fx(p.ratio) + '× higher') +
            (shaky.length ? '; uncertain: replicates of ' + nmList(shaky) + ' differ by > ' + LR.REP_DIFF + '%' : '') + ')';
        }).join('; ') + '.' : 'no complete pair.');
        if (skipped.length) t += ' Not included: ' + skipped.join('; ') + '.';
        if (pairs.length >= 2) {
          var rs = pairs.map(function (p) { return p.ratio; }), mean = rs.reduce(function (a, b) { return a + b; }, 0) / rs.length;
          var lower = rs.filter(function (x) { return x < 1; }).length, same = lower === rs.length || lower === 0;
          var mn = Math.min.apply(null, rs), mx = Math.max.apply(null, rs);
          t += ' Across the ' + pairs.length + ' groups: ' + (same ? tp + ' was ' + (lower ? 'lower' : 'higher') + ' than ' + LR.REF_PROMOTER + ' in every group' :
            'the direction differed between groups (' + tp + ' lower in ' + lower + ', higher in ' + (rs.length - lower) + ')') +
            '; ratio range ' + fx(mn) + '–' + fx(mx) + ' (' + fx(mx / mn) + '-fold spread), mean ' + fx(mean) + ' ± ' + fx(sd(rs)) + ' (SD between groups, n = ' + rs.length + ').';
        }
        res.push(t);
        out.ratios[k] = (out.ratios[k] || []).concat(pairs);
        pairsAll.push({ k: k, tp: tp, reporter: reporter, pairs: pairs, skipped: skipped });
      });

      // 4. Same construct across student groups
      var constructs = parsed.map(function (g) { return g.construct.construct; }).filter(function (x, i, a) { return a.indexOf(x) === i; });
      var cTxt = [];
      constructs.forEach(function (c) {
        var gs = above.filter(function (g) { return g.construct && g.construct.construct === c; }).sort(function (a, b) { return b.ch[k].mean - a.ch[k].mean; });
        var excl = failed.filter(function (g) { return g.construct && g.construct.construct === c; });
        if (gs.length < 2) { if (gs.length || excl.length) cTxt.push(c + ': only ' + (gs.length ? nm(gs[0]) : 'no group') + ' above background, no comparison' + (excl.length ? ' (' + list(excl.map(nm)) + ' excluded)' : '')); return; }
        var hi = gs[0], lo = gs[gs.length - 1], spread = hi.ch[k].mean / lo.ch[k].mean;
        spreadAll.push({ c: c, k: k, spread: spread, hi: hi, lo: lo, n: gs.length });
        cTxt.push(c + ' (' + gs.length + ' groups): ' + F.num(lo.ch[k].mean) + '–' + F.num(hi.ch[k].mean) + ', a ' + fx(spread) + '-fold spread; highest ' + hi.construct.sg + ', lowest ' + lo.construct.sg +
          (excl.length ? ' (' + list(excl.map(nm)) + ' excluded: not above background)' : ''));
      });
      if (cTxt.length) res.push('Same construct across student groups (' + L[k] + '): ' + cTxt.join('; ') + '.');

      // 6. Control ladder (same fluorophore)
      var cs = (ctx.strains || []).filter(function (s) { return s.strain.channel === k && isFinite(s.ch[k].mean); })
        .map(function (s) { return { name: s.strain.gene + '-' + s.strain.fluor, v: s.ch[k].mean }; }).sort(function (a, b) { return a.v - b.v; });
      if (cs.length && above.length) {
        res.push('Position on the control ladder (' + L[k] + '; ' + cs.map(function (c) { return c.name + ' ' + F.num(c.v); }).join(' < ') + '): ' + above.slice().sort(function (a, b) { return b.ch[k].mean - a.ch[k].mean; }).map(function (g) {
          var v = g.ch[k].mean, below = cs.filter(function (c) { return c.v <= v; }), over = cs.filter(function (c) { return c.v > v; });
          if (!below.length) return nm(g) + ' below ' + cs[0].name;
          if (!over.length) return nm(g) + ' above ' + cs[cs.length - 1].name;
          return nm(g) + ' between ' + below[below.length - 1].name + ' and ' + over[0].name;
        }).join('; ') + '.');
      }

      // 7. Replicate quality
      var bad = [], single = [];
      cand.forEach(function (g) {
        var v = g.ch[k].values;
        if (v.length < 2) { single.push(nm(g)); return; }
        var d = repDiff(v);
        if (d > LR.REP_DIFF) bad.push(nm(g) + ' (' + v.map(F.num).join(' vs ') + ', ' + d.toFixed(0) + '%)');
      });
      res.push('Replicate quality (' + L[k] + '; difference = (max − min) / mean): ' + (bad.length ? 'replicates differ by more than ' + LR.REP_DIFF + '% in ' + bad.join(', ') + '.' :
        'all groups with two or more replicates agree within ' + LR.REP_DIFF + '%.') + (single.length ? ' Single tube, not assessable: ' + list(single) + '.' : ''));
    });

    // Normalization to the same group's reference promoter
    if (ctx.normalize) {
      var nt = pairsAll.filter(function (p) { return p.pairs.length; }).map(function (p) {
        return p.tp + '-' + p.reporter + ' normalized to ' + LR.REF_PROMOTER + '-' + p.reporter + ' of the same group: ' + p.pairs.map(function (q) { return q.sg + ' ' + fr({ value: q.ratio, err: q.err }); }).join(', ');
      });
      if (nt.length) res.push('Normalized values (second figure; each ratio carries the error of both groups, groups whose ' + LR.REF_PROMOTER + ' was not above background are skipped): ' + nt.join('. ') + '. ' +
        'This removes differences that affect both plasmids of a student group equally (culture, measurement time).');
    }

    // ---------- Discussion ----------
    pairsAll.forEach(function (p) {
      if (!p.pairs.length) return;
      var rs = p.pairs.map(function (q) { return q.ratio; }), mean = rs.reduce(function (a, b) { return a + b; }, 0) / rs.length;
      var mn = Math.min.apply(null, rs), mx = Math.max.apply(null, rs), lower = rs.filter(function (x) { return x < 1; }).length;
      var word = mean < 1 / LR.SAME ? 'weaker than' : mean > LR.SAME ? 'stronger than' : 'comparable to';
      var t = 'With the ' + p.reporter + ' reporter, the ' + p.tp + ' promoter was ' + word + ' the ' + LR.REF_PROMOTER + ' reference: on average ' + p.tp + ' reached ' +
        (mean < 1 ? fx(100 * mean) + '% of the ' + LR.REF_PROMOTER + ' signal (' + fx(1 / mean) + '-fold lower)' : fx(mean) + '× the ' + LR.REF_PROMOTER + ' signal') + '. ';
      if (rs.length === 1) t += 'This rests on one student group (' + p.pairs[0].sg + ') only, so its consistency cannot be judged. ';
      else if (lower === rs.length || lower === 0) t += 'The direction was the same in all ' + rs.length + ' groups, so the qualitative result is consistent, while the size of the difference varied ' + fx(mx / mn) + '-fold between groups (ratios ' + fx(mn) + '–' + fx(mx) + '). ';
      else t += 'The direction was not the same in all groups, so no consistent difference between the promoters can be concluded from these data. ';
      t += 'Because both plasmids of a pair carry the same reporter and were measured by the same students on the same day, the ratio is less affected by group-to-group differences than the raw intensities. ' +
        'Fluorescence measures protein output; whether the difference arises from transcription (promoter activity) or later steps would need mRNA measurements (e.g. RT-qPCR).';
      dis.push(t);
    });
    if (pairsAll.length > 1) {
      var m = pairsAll.filter(function (p) { return p.pairs.length; }).map(function (p) { return p.reporter + ' ' + fx(p.pairs.reduce(function (a, q) { return a + q.ratio; }, 0) / p.pairs.length); });
      if (m.length > 1) dis.push('The mean ' + pairsAll[0].tp + '/' + LR.REF_PROMOTER + ' ratio was ' + m.join(' and ') + '. Different values for the two reporters can come from the reporters themselves (brightness, maturation, protein stability, autofluorescence background) as well as from the promoters, so promoter strength is best compared within one reporter.');
    }
    if (spreadAll.length) {
      var big = spreadAll.slice().sort(function (a, b) { return b.spread - a.spread; });
      var t2 = 'Between student groups the same construct varied ' + fx(big[big.length - 1].spread) + '- to ' + fx(big[0].spread) + '-fold (largest: ' + big[0].c + ', ' + big[0].hi.construct.sg + ' vs ' + big[0].lo.construct.sg + '). ' +
        'Possible causes are differences between the transformant colonies picked (clone-to-clone variation, plasmid copy number, mutations in the construct), the growth phase and cell density at the time of measurement, culture conditions, and the time of measurement within the session. ';
      var vd = ctx.settings && ctx.settings.cmp ? ctx.settings.cmp.differences.filter(function (d) { return /\$PnV/.test(d.key); }) : [];
      if (vd.length) t2 += 'Detector voltages ($PnV) DIFFERED between the files (' + vd.map(function (d) { return d.key.replace(' voltage ($PnV)', '') + ': ' + d.values.map(function (v) { return v.value + ' V (' + (v.names.length > 3 ? v.names.length + ' files' : v.names.join(', ')) + ')'; }).join(' vs '); }).join('; ') + '), so part of the differences can be instrumental and intensities from different voltages must not be compared directly.';
      else if (ctx.settings && ctx.settings.cmp) t2 += 'The detector voltages ($PnV) were identical in all files' + (ctx.settings.voltages ? ' (' + ctx.settings.voltages + ')' : '') + ', so cytometer settings do not explain the differences.';
      dis.push(t2);
    }
    if (failedAll.length) dis.push(list(failedAll.map(function (f) { return nm(f.g); })) + ' showed no ' + list(failedAll.map(function (f) { return L[f.k]; }).filter(function (x, i, a) { return a.indexOf(x) === i; })) +
      ' signal above the negative controls. Since the other groups expressed the same construct, a failed cloning or transformation, a mix-up of colonies, or plasmid loss is more likely than an inactive promoter; colony PCR or sequencing of the plasmid and a repeat transformation would clarify this.');
    dis.push('Limitations: n = 2 biological replicates per plasmid group (fewer where noted) and n = 1 for each control, so the differences are described and no statistical test is claimed; at least three replicates would be needed for a t-test or ANOVA. ' +
      'Each value is the ' + M + ' of the P1-gated single cells of one tube at a single time point; background was defined as ' + R.BACKGROUND_FOLD + '× the brighter of the negative controls, which are different strains.');
    dis.push('[YOUR INTERPRETATION — add here: what the promoters were designed or expected to do, how the result fits that expectation, and what you would test next.]');
    out.results = res; out.discussion = dis;
    return out;
  };

  // Plain text for copying into a lab report.
  LR.toText = function (title, rep) {
    return title + '\n\nResults\n\n' + rep.results.join('\n\n') + '\n\nDiscussion\n\n' + rep.discussion.join('\n\n') + '\n';
  };

  FACS.labreport = LR;
})(FACS);
