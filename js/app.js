/*
 * UI: file loading, sample list, settings, report / comparison views and live gate editing.
 * All numbers come from FACS.gating / FACS.analysis / FACS.compare; this file only wires them to the page.
 */
(function () {
  'use strict';
  var G = FACS.gating, A = FACS.analysis, C = FACS.compare, P = FACS.plots, E = FACS.exporter, S = FACS.stats, F = FACS.fmt, R = FACS.groups, K = FACS.controls, LR = FACS.labreport, RA = FACS.ratio;

  var state = {
    samples: [],            // {id, fcs, name, include, role, controlId, p1:{lo,hi}, p1Auto, result, error}
    refId: null,
    gateFit: null,          // last "all tubes stopped at N P1 events" fit of the shared gate: {target, result, tubes}
    channels: Object.assign({}, G.DEFAULT_CHANNELS),
    labels: { green: 'GFP', red: 'RFP' },
    thr: { mode: 'control', percentile: 99, green: 100, red: 100, source: '' }, // green/red: manual values
    thrByControl: {},       // control sample id -> {green, red, source} in 'control' mode
    cellGate: Object.assign({}, G.DEFAULT_CELL_GATE),
    tab: 'reports',
    currentId: null,
    cmp: { channel: 'green', norm: 'max', events: 'p1', by: 'samples', sortKey: null, sortAsc: true },
    // fluor: 'log' | 'logicle' axes for fluorescence; histNorm: 'count' | 'max'; showOutside: outside-P1 events in the 2D plot
    display: { fluor: 'log', histNorm: 'count', showOutside: false },
    logicle: { green: null, red: null },
    groups: [],             // replicate groups: {id, name, members: [sample id]}
    // bg: background control for the groups: 'all' = all negative controls combined (mean ± SD), 'own' = each sample's own
    // control (the "vs" menu), or a sample id
    grp: { metric: 'median', showPct: false, bg: 'all' },
    // bar chart: channel 'green'|'red'|'both', err 'sd'|'sem', scale 'lin'|'log', norm 'none'|'neg'|'ref', order/hidden by group id
    chart: { channel: 'both', err: 'sd', scale: 'log', dots: true, norm: 'none', refId: null, order: [], hidden: {} },
    // lab report: the group it is written for (by name) and what the user knows about each construct, by group name
    // mode 'single' (one group vs controls) | 'compare' (between plasmid groups); cmp.sel: group name -> included (default: shown
    // in Compare plasmids); cmp.map: tube number -> construct for groups still named "G1 #3"
    lab: { mode: 'single', group: null, info: {}, cmp: { channel: 'red', sel: {}, normalize: false, map: Object.assign({}, FACS.labreport.DEFAULT_MAP) } },
    // ratio calculator: rows {num, den: 'g:<group name>' | 's:<file name>', ch: 'green'|'red'|'green/red'|'red/green'}
    ratio: { rows: [], bgSub: false, err: 'sd' },
    comparison: null,
    pendingSession: null    // session file read before its .fcs files were loaded
  };
  var nextId = 1, nextGroupId = 1;

  function $(id) { return document.getElementById(id); }
  function el(tag, attrs, children) {
    var e = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      if (k === 'text') e.textContent = attrs[k];
      else if (k === 'html') e.innerHTML = attrs[k];
      else if (k === 'class') e.className = attrs[k];
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]);
      else e.setAttribute(k, attrs[k]);
    }
    (children || []).forEach(function (c) { if (c) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }
  function sampleById(id) { for (var i = 0; i < state.samples.length; i++) if (state.samples[i].id === id) return state.samples[i]; return null; }
  function ready() { return state.samples.filter(function (s) { return s.result; }); }
  function included() { return ready().filter(function (s) { return s.include; }); }

  // ================= file loading =================
  function showMessage(kind, text) {
    var m = el('div', { class: 'msg ' + kind }, [el('span', { text: text }), el('button', { text: '×', title: 'Dismiss', onclick: function () { m.remove(); } })]);
    $('load-messages').appendChild(m);
  }

  function readAsArrayBuffer(file) {
    if (file.arrayBuffer) return file.arrayBuffer();
    return new Promise(function (res, rej) {
      var fr = new FileReader();
      fr.onload = function () { res(fr.result); };
      fr.onerror = function () { rej(fr.error); };
      fr.readAsArrayBuffer(file);
    });
  }

  function addFiles(fileList) {
    var files = Array.prototype.slice.call(fileList);
    if (!files.length) return;
    $('load-messages').innerHTML = '';
    // A saved session (.json) can be dropped together with the .fcs files, before them or after them.
    var sessions = files.filter(function (f) { return /\.json$/i.test(f.name); });
    files = files.filter(function (f) { return !/\.json$/i.test(f.name); });
    // The session is read first, so it is pending by the time the .fcs files of the same drop have loaded.
    (sessions.length ? sessions[0].text().then(function (txt) {
      var sess;
      try { sess = JSON.parse(txt); } catch (e) { showMessage('error', sessions[0].name + ': not a valid session file (' + e.message + ').'); return; }
      if (!sess || sess.app !== SESSION_APP) { showMessage('error', sessions[0].name + ': not a FACS Analyzer session file.'); return; }
      state.pendingSession = sess;
      // Applied now if the tubes are already loaded, otherwise as soon as they are.
      if (!files.length) applyPendingSession();
    }) : Promise.resolve()).then(function () { if (files.length) loadFCS(files); });
  }

  function loadFCS(files) {
    var loaded = 0;
    Promise.all(files.map(function (file) {
      return readAsArrayBuffer(file).then(function (buf) {
        if (state.samples.some(function (s) { return s.fcs.fileName === file.name; })) {
          showMessage('error', file.name + ': already loaded — skipped.');
          return;
        }
        var fcs;
        try {
          fcs = FACS.parseFCS(buf, file.name);
        } catch (e) {
          showMessage('error', file.name + ': could not be read. ' + e.message);
          return;
        }
        try {
          G.resolveChannels(fcs, { fsc: state.channels.fsc, ssc: state.channels.ssc, ssw: state.channels.ssw });
        } catch (e) {
          showMessage('error', file.name + ': ' + e.message);
          return;
        }
        var s = { id: nextId++, fcs: fcs, name: fcs.meta.tube || file.name.replace(/\.fcs$/i, ''), include: true, role: '', controlId: null };
        autoP1(s);
        fcs.warnings.forEach(function (w) { showMessage('error', file.name + ': warning — ' + w); });
        return s;
      }, function (err) {
        showMessage('error', file.name + ': the browser could not read the file (' + err + ').');
      });
    })).then(function (list) {
      // Add in the order the files were selected (reads finish in any order).
      list.forEach(function (s) {
        if (!s) return;
        // Suggest obvious negative controls / blanks (parent strains, unstained) and single-colour
        // positive controls (…-mNG, …-mSC, …-MNG, …-MSC); the user can change it in the list.
        s.strain = K.matchStrain([s.name, s.fcs.fileName]);
        if (GATE_NAME.test(s.name) && !gateRef()) { s.role = 'gate'; s.include = false; } // the tube the P1 gate was drawn on
        else if (NEG_NAME.test(s.name)) s.role = 'neg';
        else if (s.strain || POS_NAME.test(s.name)) s.role = 'pos';
        state.samples.push(s);
        loaded++;
      });
      if (loaded) showMessage('ok', loaded + ' file' + (loaded > 1 ? 's' : '') + ' loaded. Check the channels and metadata under “Files & metadata”.');
      addToGroups(list.filter(Boolean));
      fillChannelSelects();
      if (!state.currentId && state.samples.length) state.currentId = state.samples[0].id;
      if (state.pendingSession) return applyPendingSession();
      recompute();
      updateLogicle();
      renderAll(true);
    });
  }

  // ================= sessions =================
  // A session file stores the analysis choices (not the event data): roles, names, gates, controls, thresholds,
  // groups, chart and display settings and the FACSDiva values typed in. Tubes are matched by file name, so the
  // same .fcs files must be loaded again. Everything stays on this computer (the file is downloaded locally).
  var SESSION_APP = 'FACS Analyzer session';
  function fileOf(id) { var s = sampleById(id); return s ? s.fcs.fileName : null; }
  function sessionData() {
    var gname = function (id) { var g = state.groups.filter(function (x) { return x.id === id; })[0]; return g ? g.name : null; };
    var hidden = Object.keys(state.chart.hidden).map(function (id) { return gname(+id); }).filter(Boolean);
    return {
      app: SESSION_APP, version: 1, saved: new Date().toISOString(),
      experiment: state.samples.length ? state.samples[0].fcs.meta.experiment : '',
      samples: state.samples.map(function (s) {
        return { file: s.fcs.fileName, name: s.name, include: s.include, role: s.role, control: s.controlId ? fileOf(s.controlId) : null,
          p1: { lo: s.p1.lo, hi: s.p1.hi }, diva: s.diva || {} };
      }),
      reference: fileOf(state.refId), current: fileOf(state.currentId),
      groups: state.groups.map(function (g) { return { name: g.name, members: g.members.map(fileOf).filter(Boolean), control: !!g.control }; }),
      gateFit: state.gateFit,
      settings: {
        channels: state.channels, labels: state.labels, thr: state.thr, cellGate: state.cellGate, display: state.display,
        cmp: state.cmp, lab: state.lab, ratio: state.ratio, grp: Object.assign({}, state.grp, { bg: /^\d+$/.test(state.grp.bg) ? { file: fileOf(+state.grp.bg) } : state.grp.bg }),
        chart: Object.assign({}, state.chart, { order: state.chart.order.map(gname).filter(Boolean), hidden: hidden, refId: gname(state.chart.refId) })
      }
    };
  }
  function saveSession() {
    var d = sessionData(), stamp = d.saved.slice(0, 16).replace(/[T:]/g, '-');
    E.download(new Blob([JSON.stringify(d, null, 1)], { type: 'application/json' }), E.safeName('facs_session' + (d.experiment ? '_' + d.experiment : '') + '_' + stamp) + '.json');
  }
  function applyPendingSession() {
    var sess = state.pendingSession;
    if (!sess) return;
    if (!state.samples.length) { showMessage('ok', 'Session file read (saved ' + new Date(sess.saved).toLocaleString() + '). Now load its .fcs files; the settings are applied to them.'); return; }
    state.pendingSession = null;
    var byFile = {}, set = sess.settings || {};
    state.samples.forEach(function (s) { byFile[s.fcs.fileName] = s; });
    var idOf = function (f) { return f && byFile[f] ? byFile[f].id : null; };
    ['channels', 'labels', 'thr', 'cellGate', 'display', 'cmp', 'lab', 'ratio'].forEach(function (k) { if (set[k]) Object.assign(state[k], set[k]); });
    var found = [], missing = [];
    if ((sess.samples || []).some(function (x) { return x.role === 'gate' && byFile[x.file]; })) state.samples.forEach(function (s) { if (s.role === 'gate') s.role = ''; });
    (sess.samples || []).forEach(function (x) {
      var s = byFile[x.file];
      if (!s) { missing.push(x.file); return; }
      found.push(s);
      s.name = x.name; s.include = x.include; s.role = x.role; s.diva = x.diva || {};
      s.p1 = { lo: x.p1.lo, hi: x.p1.hi };
    });
    (sess.samples || []).forEach(function (x) { if (byFile[x.file]) byFile[x.file].controlId = idOf(x.control); });
    state.refId = idOf(sess.reference);
    if (idOf(sess.current)) state.currentId = idOf(sess.current);
    // Groups by file name; tubes not in the session are added to the suggested groups as usual.
    state.groups = (sess.groups || []).map(function (g) {
      return { id: nextGroupId++, name: g.name, members: g.members.map(idOf).filter(Boolean), control: g.control };
    }).filter(function (g) { return g.members.length; });
    addToGroups(state.samples.filter(function (s) { return found.indexOf(s) < 0; }));
    var gid = function (name) { var g = state.groups.filter(function (x) { return x.name === name; })[0]; return g ? g.id : null; };
    if (set.grp) {
      Object.assign(state.grp, set.grp);
      if (set.grp.bg && set.grp.bg.file) state.grp.bg = idOf(set.grp.bg.file) ? String(idOf(set.grp.bg.file)) : 'all';
    }
    if (set.chart) {
      Object.assign(state.chart, set.chart, { order: (set.chart.order || []).map(gid).filter(Boolean), hidden: {}, refId: gid(set.chart.refId) });
      (set.chart.hidden || []).forEach(function (n) { var id = gid(n); if (id) state.chart.hidden[id] = true; });
    }
    var ref = gateRef();
    state.gateFit = sess.gateFit && ref && sess.gateFit.result.lo === ref.p1.lo && sess.gateFit.result.hi === ref.p1.hi ? sess.gateFit : null;
    $('name-green').value = state.labels.green; $('name-red').value = state.labels.red;
    fillChannelSelects();
    recompute();
    updateLogicle();
    renderAll(true);
    showMessage(missing.length ? 'error' : 'ok', 'Session restored (saved ' + new Date(sess.saved).toLocaleString() + ') for ' + found.length + ' of ' + (sess.samples || []).length + ' tubes.' +
      (missing.length ? ' Not loaded: ' + missing.join(', ') + ' — drop the session file again after loading them.' : ''));
  }

  // A tube named "Mix…" is suggested as the P1 gate reference (the tube the FACSDiva gate was drawn on).
  var GATE_NAME = /(^|[^a-z])mix([^a-z]|$)/i;
  function gateRef() { return state.samples.filter(function (s) { return s.role === 'gate'; })[0] || null; }
  // With a gate reference, every tube uses the reference's P1 (one shared object, like a FACSDiva global gate):
  // editing P1 on any report moves the gate for all tubes.
  function syncSharedGate() {
    var ref = gateRef();
    if (!ref) return;
    state.samples.forEach(function (s) { if (s !== ref) s.p1 = ref.p1; });
  }
  var POS_NAME = /[-\s](m?NG|m?SC|MNG|MSC|GFP|RFP|mCherry)$/i;
  var NEG_NAME = /\bBY4741\b|\bYDK901\b|\bblank\b|\bneg(ative)?\b|\bunstained\b|\bwt\b|wild.?type/i;

  function negControls() { return state.samples.filter(function (s) { return s.role === 'neg'; }); }
  // The negative control a sample is compared with: itself for a control, its chosen control, else the first one.
  function controlOf(s) {
    if (s.role === 'neg') return s;
    var c = s.controlId ? sampleById(s.controlId) : null;
    return (c && c.role === 'neg') ? c : (negControls()[0] || null);
  }

  function channelData(s, role) {
    var idx = G.resolveChannels(s.fcs, (function () { var o = {}; o[role] = state.channels[role]; return o; })())[role];
    return s.fcs.data[idx];
  }

  function cellMaskFor(s) {
    if (!state.cellGate.enabled) return null;
    return G.cellGateMask(channelData(s, 'fsc'), channelData(s, 'ssc'), state.cellGate);
  }

  function autoP1(s) {
    var g = G.autoP1(channelData(s, 'ssw'), cellMaskFor(s));
    s.p1Auto = g;
    s.p1 = g ? { lo: g.lo, hi: g.hi } : { lo: 0, hi: 262143 };
  }

  // ================= computation =================
  function updateThresholds() {
    var t = state.thr;
    state.thrByControl = {};
    if (t.mode !== 'control') { t.source = 'set manually'; return; }
    var negs = negControls();
    t.source = negs.length ? 'set manually' : 'set manually — no negative control is marked';
    negs.forEach(function (neg) {
      try {
        var p1 = G.rangeMask(channelData(neg, 'ssw'), neg.p1.lo, neg.p1.hi, cellMaskFor(neg));
        var q = t.percentile / 100;
        state.thrByControl[neg.id] = {
          green: S.quantile(channelData(neg, 'green'), p1, q),
          red: S.quantile(channelData(neg, 'red'), p1, q),
          source: fmtPct(t.percentile) + ' percentile of ' + neg.name
        };
      } catch (e) { /* that control falls back to the manual values */ }
    });
  }

  // Thresholds used for one sample: its own control's percentile, or the manual values.
  // Without any negative control the calls are provisional (flagged on the plots and in the text).
  function thresholdsFor(s) {
    var t = state.thr, c = s && controlOf(s);
    if (t.mode === 'control' && c && state.thrByControl[c.id]) return state.thrByControl[c.id];
    return { green: t.green, red: t.red, source: t.source, provisional: !c };
  }

  // Logicle width W per fluorescence channel, estimated once from the P1 events of all loaded samples,
  // so every sample is drawn on the same axis.
  function updateLogicle() {
    ['green', 'red'].forEach(function (k) {
      var cols = [];
      state.samples.forEach(function (s) { if (s.result) cols.push({ col: channelData(s, k), mask: s.result.masks.p1 }); });
      var D = FACS.Logicle.DEFAULTS, W = FACS.Logicle.estimateW(cols, D.T, D.M);
      state.logicle[k] = new FACS.Logicle(D.T, W, D.M, D.A);
    });
  }
  function fluorAxis(role) { return P.FLUOR_AXIS(state.labels[role], state.display.fluor, state.logicle[role]); }
  var PROVISIONAL_NOTE = 'Provisional thresholds — no negative control';
  // "GFP > 136, RFP > 130 (99th percentile of BY4741); GFP > 254, ... (… of YDK901-1)"
  function thresholdSummary() {
    var L = state.labels, t = state.thr;
    function one(x) { return L.green + ' > ' + F.num(x.green) + ', ' + L.red + ' > ' + F.num(x.red) + ' (' + x.source + ')'; }
    var per = negControls().map(function (n) { return state.thrByControl[n.id]; }).filter(Boolean);
    if (t.mode === 'control' && per.length) return 'Thresholds: ' + per.map(one).join('; ');
    return 'Thresholds: ' + one({ green: t.green, red: t.red, source: t.source });
  }
  function fmtPct(p) { var s = String(p); return s + (/1$/.test(s) && !/11$/.test(s) ? 'st' : /2$/.test(s) && !/12$/.test(s) ? 'nd' : /3$/.test(s) && !/13$/.test(s) ? 'rd' : 'th'); }

  function analyzeSample(s) {
    try {
      s.result = A.analyze(s, {
        channels: state.channels, labels: state.labels,
        thresholds: thresholdsFor(s),
        p1: s.p1, cellGate: state.cellGate
      });
      s.error = null;
    } catch (e) {
      s.result = null; s.error = e.message;
    }
  }

  function recompute(onlyId) {
    syncSharedGate();
    updateThresholds();
    state.samples.forEach(function (s) { if (!onlyId || s.id === onlyId) analyzeSample(s); });
    buildComparison();
  }

  function buildComparison() {
    var inc = included();
    if (!inc.length) { state.comparison = null; return; }
    var roles = inc.map(function (s) { return s.role; });
    var refIdx = -1;
    inc.forEach(function (s, i) { if (s.id === state.refId) refIdx = i; });
    var controls = inc.map(function (s) { var c = controlOf(s); return c && c.result ? c.result : null; });
    state.comparison = C.build(inc.map(function (s) { return s.result; }), roles, refIdx, controls);
    state.comparison.samples = inc;
    // How each blank would be classified with the thresholds of the other blanks.
    var negs = negControls().filter(function (n) { return n.result; }), cross = [];
    negs.forEach(function (a) {
      negs.forEach(function (b) {
        if (a === b) return;
        var ta = thresholdsFor(a), p1 = b.result.masks.p1, gr = channelData(b, 'green'), rd = channelData(b, 'red'), ng = 0, nr = 0;
        for (var i = 0; i < p1.length; i++) if (p1[i]) { if (gr[i] > ta.green) ng++; if (rd[i] > ta.red) nr++; }
        cross.push({ from: a.name, to: b.name, greenPct: 100 * ng / b.result.nP1, redPct: 100 * nr / b.result.nP1 });
      });
    });
    state.comparison.crossControls = state.thr.mode === 'control' ? cross : [];
  }

  // ================= figures =================
  // Each figure: {key, name, width, height, draw(renderer) -> geometry, handles(geometry) -> [{axis, value, set}]}
  function sampleFigures(s) {
    var r = s.result, L = state.labels;
    var fsc = channelData(s, 'fsc'), ssc = channelData(s, 'ssc'), ssw = channelData(s, 'ssw');
    var gr = channelData(s, 'green'), rd = channelData(s, 'red');
    var W = 360, H = 310, base = E.safeName(s.name);
    var thrLabel = function (role) { return L[role] + '+'; };
    var th = function () { return thresholdsFor(s); };
    var note = function () { return r.thresholds.provisional ? PROVISIONAL_NOTE : null; };
    var D = state.display;
    return [
      {
        key: 'scatter', name: base + '_FSC-A_vs_SSC-A', width: W, height: H,
        draw: function (rr) {
          return P.dotPlot(rr, {
            title: s.name, x: { col: fsc, axis: P.LIN_AXIS('FSC-A') }, y: { col: ssc, axis: P.LIN_AXIS('SSC-A') },
            classes: r.classes, order: [0, 1, 2, 3, 4], // outside P1 (black) first, so P1 events are drawn on top
            overlay: state.cellGate.enabled ? function (q, xs, ys) {
              var g = state.cellGate;
              q.poly([[xs(g.fscMin), ys(g.sscMin)], [xs(g.fscMax), ys(g.sscMin)], [xs(g.fscMax), ys(g.sscMax)], [xs(g.fscMin), ys(g.sscMax)]], null, '#2563eb', 1.5, true);
              q.text('Cells', xs(g.fscMin) + 4, ys(g.sscMax) + 13, { size: 11, weight: '600', color: '#2563eb' });
            } : null
          });
        }
      },
      {
        key: 'ssw', name: base + '_SSC-W_P1', width: W, height: H,
        draw: function (rr) {
          return P.histogram(rr, {
            title: s.name, col: ssw, axis: P.LIN_AXIS('SSC-W'), mask: r.masks.cells, classes: r.classes, stackOrder: [0, 1, 3, 4, 2], headroom: 1.3, norm: D.histNorm,
            overlay: function (q, xs, ys, b) {
              P.drawBracket(q, xs, b, s.p1.lo, s.p1.hi, 'P1');
              q.text('P1: ' + F.int(r.nP1) + ' (' + F.pct(r.p1Pct) + ')', b.x1 - 6, b.y1 + 14, { size: 11, weight: '600', align: 'right' });
            }
          });
        },
        handles: function () {
          return [
            { axis: 'x', value: s.p1.lo, set: function (v) { s.p1.lo = Math.round(Math.max(0, Math.min(v, s.p1.hi - 500))); } },
            { axis: 'x', value: s.p1.hi, set: function (v) { s.p1.hi = Math.round(Math.min(262143, Math.max(v, s.p1.lo + 500))); } }
          ];
        },
        sampleGate: true
      },
      {
        key: 'green', name: base + '_' + L.green + '_histogram', width: W, height: H,
        draw: function (rr) {
          return P.histogram(rr, {
            title: s.name, note: note(), col: gr, axis: fluorAxis('green'), mask: r.masks.p1, classes: r.classes, norm: D.histNorm,
            overlay: function (q, xs, ys, b) { P.drawThresholdX(q, xs, b, th().green, thrLabel('green')); }
          });
        },
        handles: function () { return [{ axis: 'x', value: th().green, set: function (v) { setManualThreshold('green', v, s); } }]; }
      },
      {
        key: 'red', name: base + '_' + L.red + '_histogram', width: W, height: H,
        draw: function (rr) {
          return P.histogram(rr, {
            title: s.name, note: note(), col: rd, axis: fluorAxis('red'), mask: r.masks.p1, classes: r.classes, norm: D.histNorm,
            overlay: function (q, xs, ys, b) { P.drawThresholdX(q, xs, b, th().red, thrLabel('red')); }
          });
        },
        handles: function () { return [{ axis: 'x', value: th().red, set: function (v) { setManualThreshold('red', v, s); } }]; }
      },
      {
        key: 'gr', name: base + '_' + L.green + '_vs_' + L.red, width: W, height: H,
        draw: function (rr) {
          return P.dotPlot(rr, {
            title: s.name, note: note(), x: { col: gr, axis: fluorAxis('green') }, y: { col: rd, axis: fluorAxis('red') },
            // Optionally the outside-P1 events in black underneath, as FACSDiva draws them.
            classes: r.classes, show: D.showOutside ? null : r.masks.p1, order: D.showOutside ? [0, 1, 2, 3, 4] : [1, 2, 3, 4],
            overlay: function (q, xs, ys, b) {
              P.drawThresholdX(q, xs, b, th().green, '');
              P.drawThresholdY(q, ys, b, th().red, '');
              P.drawQuadrants(q, b, r.pct);
            }
          });
        },
        handles: function () {
          return [
            { axis: 'x', value: th().green, set: function (v) { setManualThreshold('green', v, s); } },
            { axis: 'y', value: th().red, set: function (v) { setManualThreshold('red', v, s); } }
          ];
        }
      }
    ];
  }

  // Switching to manual starts from the thresholds the sample `from` currently uses (default: the report shown).
  function setManualThreshold(role, v, from) {
    if (state.thr.mode !== 'manual') {
      var cur = thresholdsFor(from || sampleById(state.currentId));
      state.thr.green = cur.green; state.thr.red = cur.red;
    }
    state.thr.mode = 'manual';
    state.thr[role] = Math.max(1, Math.min(262143, Math.round(v)));
  }

  // Mount a figure: canvas + readout + PNG/SVG buttons + drag handling. onChange(sampleOnly) is called while dragging.
  function mountFigure(container, fig, onChange, readoutFn) {
    var wrap = el('div', { class: 'fig' });
    var canvas = el('canvas', { role: 'img', 'aria-label': fig.name.replace(/_/g, ' ') });
    var readout = el('span', { class: 'readout' });
    var foot = el('div', { class: 'fig-foot' }, [readout, el('div', { class: 'dl' }, [
      el('button', { class: 'small', text: 'PNG', title: 'Download as PNG', onclick: function () { E.figurePNG(fig); } }),
      el('button', { class: 'small', text: 'SVG', title: 'Download as SVG', onclick: function () { E.figureSVG(fig); } })
    ])]);
    wrap.appendChild(canvas);
    if (fig.extra) wrap.appendChild(fig.extra);
    wrap.appendChild(foot);
    container.appendChild(wrap);
    var geom = null, drag = null;
    function draw() { geom = fig.draw(new P.CanvasRenderer(canvas, fig.width, fig.height)); }
    draw();
    function local(ev) { var b = canvas.getBoundingClientRect(); return { x: ev.clientX - b.left, y: ev.clientY - b.top }; }
    function nearest(p) {
      if (!fig.handles || !geom || !geom.xs) return null;
      var best = null, bd = 7;
      fig.handles().forEach(function (h) {
        var d = h.axis === 'x' ? Math.abs(p.x - geom.xs(h.value)) : Math.abs(p.y - geom.ys(h.value));
        var inside = p.x >= geom.box.x0 - 4 && p.x <= geom.box.x1 + 4 && p.y >= geom.box.y1 - 4 && p.y <= geom.box.y0 + 4;
        if (inside && d < bd) { bd = d; best = h; }
      });
      return best;
    }
    canvas.addEventListener('pointerdown', function (ev) {
      var h = nearest(local(ev));
      if (!h) return;
      drag = h; ev.preventDefault();
      try { canvas.setPointerCapture(ev.pointerId); } catch (e) { /* synthetic events have no capturable pointer */ }
    });
    canvas.addEventListener('pointermove', function (ev) {
      var p = local(ev);
      if (drag) {
        drag.set(drag.axis === 'x' ? geom.xs.invert(p.x) : geom.ys.invert(p.y));
        onChange(fig, false);
        return;
      }
      var h = nearest(p);
      canvas.style.cursor = h ? (h.axis === 'x' ? 'ew-resize' : 'ns-resize') : 'crosshair';
      readout.textContent = readoutFn ? readoutFn(geom, p) : defaultReadout(geom, p);
    });
    canvas.addEventListener('pointerup', function () { if (drag) { drag = null; onChange(fig, true); } });
    canvas.addEventListener('pointerleave', function () { if (!drag) readout.textContent = ''; });
    return { fig: fig, redraw: draw, readout: readout };
  }

  function defaultReadout(geom, p) {
    if (!geom || !geom.xs) return '';
    var b = geom.box;
    if (p.x < b.x0 || p.x > b.x1 || p.y < b.y1 || p.y > b.y0) return '';
    var x = geom.xs.invert(p.x), y = geom.ys.invert(p.y);
    return geom.xs.spec.title.replace(' (×1,000)', '') + ' ' + F.num(x) + ' · ' + geom.ys.spec.title.replace(' (×1,000)', '') + ' ' + F.num(y);
  }

  // ================= rendering: sample list & settings =================
  // Sample list, grouped by role (gate reference, blanks, control strains, samples); each section can be collapsed and
  // the list filtered by name. Rows carry data-id so they can be found independently of their position.
  var SAMPLE_SECTIONS = [['gate', 'P1 gate reference'], ['neg', 'Negative controls (blanks)'], ['pos', 'Control strains / positive controls'], ['', 'Samples']];
  var ui = { collapsed: {}, filter: '' };
  function renderSampleList() {
    var box = $('sample-list');
    box.innerHTML = '';
    var negs = negControls(), any = state.samples.length > 0;
    $('samples-count').textContent = any ? '(' + state.samples.length + ')' : '';
    $('sample-filter').hidden = state.samples.length < 8;
    $('dropzone').classList.toggle('compact', any);
    $('samples-hint').textContent = any ? 'Tick = include in comparisons · Role sets blanks and controls' + (negs.length > 1 ? ' · “vs” = the blank a sample is compared with' : '') +
      ' · Ref = reference for fold change.' : 'No files loaded yet.';
    var q = ui.filter.toLowerCase(), sections = {};
    SAMPLE_SECTIONS.forEach(function (sec) {
      var list = state.samples.filter(function (s) { return (s.role || '') === sec[0]; });
      if (!list.length) return;
      var shown = list.filter(function (s) { return !q || (s.name + ' ' + s.fcs.fileName).toLowerCase().indexOf(q) >= 0; });
      var d = el('details', { class: 'sample-sec' });
      d.open = !ui.collapsed[sec[0]] || !!q;
      d.addEventListener('toggle', function () { if (!q) ui.collapsed[sec[0]] = !d.open; });
      d.appendChild(el('summary', null, [sec[1] + ' ', el('span', { class: 'count', text: q ? shown.length + ' of ' + list.length : String(list.length) })]));
      if (!shown.length) d.hidden = true;
      sections[sec[0]] = { box: d, shown: shown };
      box.appendChild(d);
    });
    state.samples.forEach(function (s) {
      var sec = sections[s.role || ''];
      if (!sec || sec.shown.indexOf(s) < 0) return;
      var nameInput = el('input', { type: 'text', value: s.name, title: s.name + ' — ' + s.fcs.fileName + ', ' + F.int(s.fcs.eventCount) + ' events. Click to rename.' });
      nameInput.addEventListener('change', function () { s.name = nameInput.value.trim() || s.name; recompute(); renderAll(); });
      var inc = el('input', { type: 'checkbox', title: 'Include in comparison' });
      inc.checked = s.include;
      inc.addEventListener('change', function () { s.include = inc.checked; buildComparison(); renderAll(); });
      var role = el('select', { class: 'role', title: 'Role' }, [
        el('option', { value: '', text: 'Sample' }), el('option', { value: 'neg', text: 'Blank', title: 'Negative control / blank' }), el('option', { value: 'pos', text: 'Pos. control', title: 'Positive control (e.g. a tagged control strain)' }),
        el('option', { value: 'gate', text: 'P1 gate ref.', title: 'The tube the shared P1 gate is drawn on' })
      ]);
      role.value = s.role;
      role.addEventListener('change', function () {
        var was = s.role;
        if (role.value === 'gate') {
          // Only one reference; it is not a sample: out of the comparison and the groups.
          state.samples.forEach(function (o) { if (o.role === 'gate') o.role = ''; });
          s.include = false;
          removeFromGroups(s.id);
        }
        s.role = role.value;
        if (was === 'gate' && s.role !== 'gate') {
          // Back to per-sample gates: every tube gets its own automatic P1 again.
          state.samples.forEach(autoP1);
          s.include = true;
          addToGroups([s]);
        }
        recompute(); renderAll(true);
      });
      var ref = el('input', { type: 'radio', name: 'ref', title: 'Reference sample for relative fold change' });
      ref.checked = state.refId === s.id;
      ref.addEventListener('click', function () {
        state.refId = state.refId === s.id ? null : s.id; // click again to clear
        buildComparison(); renderAll();
      });
      var remove = el('button', { class: 'small icon', text: '×', title: 'Remove sample', 'aria-label': 'Remove ' + s.name, onclick: function () {
        state.samples = state.samples.filter(function (o) { return o !== s; });
        removeFromGroups(s.id);
        if (s.role === 'gate') { state.gateFit = null; state.samples.forEach(autoP1); } // back to per-tube gates
        if (state.refId === s.id) state.refId = null;
        if (state.currentId === s.id) state.currentId = state.samples.length ? state.samples[0].id : null;
        recompute(); renderAll(true);
      } });
      var ctrlSel = null;
      if (s.role !== 'neg' && s.role !== 'gate' && negs.length > 1) {
        ctrlSel = el('select', { class: 'ctrl', title: 'Negative control (blank) this sample is compared with: thresholds and fold change' },
          negs.map(function (n) { return el('option', { value: n.id, text: 'vs ' + n.name }); }));
        ctrlSel.value = controlOf(s).id;
        ctrlSel.addEventListener('change', function () { s.controlId = +ctrlSel.value; recompute(); renderAll(); });
      }
      var badges = [];
      if (s.error) badges.push(el('span', { class: 'badge warn', text: 'error', title: s.error }));
      else if (s.result && s.result.text.flags.length) badges.push(el('span', { class: 'badge warn', text: s.result.text.flags.length + ' QC', title: s.result.text.flags.join('\n') }));
      var open = el('button', { class: 'small', text: 'Report', title: 'Show the report of ' + s.name, onclick: function () { state.currentId = s.id; switchTab('reports'); renderAll(true); } });
      var row = el('div', { class: 'sample' + (s.id === state.currentId ? ' current' : ''), 'data-id': s.id }, [
        el('div', { class: 'row1' }, [inc, nameInput].concat(badges, [open, remove])),
        el('div', { class: 'row2' }, [role, ctrlSel, el('label', { class: 'check', title: 'Reference sample for relative fold change' }, [ref, 'Ref'])])
      ]);
      sec.box.appendChild(row);
    });
  }

  function fillChannelSelects() {
    var names = {};
    state.samples.forEach(function (s) { s.fcs.channels.forEach(function (c) { if (!c.isTime) names[c.name] = true; }); });
    var list = Object.keys(names);
    [['ch-green', 'green'], ['ch-red', 'red']].forEach(function (p) {
      var sel = $(p[0]), cur = state.channels[p[1]];
      sel.innerHTML = '';
      if (list.indexOf(cur) < 0) list.push(cur);
      list.forEach(function (n) { sel.appendChild(el('option', { value: n, text: n })); });
      sel.value = cur;
    });
    var cmpSel = $('cmp-channel'), cv = state.cmp.channel;
    cmpSel.innerHTML = '';
    [['green', state.labels.green + ' (' + state.channels.green + ')'], ['red', state.labels.red + ' (' + state.channels.red + ')'],
      ['fsc', 'FSC-A'], ['ssc', 'SSC-A'], ['ssw', 'SSC-W']].forEach(function (o) { cmpSel.appendChild(el('option', { value: o[0], text: o[1] })); });
    cmpSel.value = cv;
  }

  var SLIDER_MAX_LOG = Math.log(262143) / Math.LN10;
  function toSlider(v) { return Math.round(1000 * Math.log(Math.max(1, v)) / Math.LN10 / SLIDER_MAX_LOG); }
  function fromSlider(x) { return Math.round(Math.pow(10, x / 1000 * SLIDER_MAX_LOG)); }

  function renderSettings() {
    var t = state.thr;
    document.querySelectorAll('input[name=thr-mode]').forEach(function (r) { r.checked = r.value === t.mode; });
    $('thr-pct').value = t.percentile;
    var cur = sampleById(state.currentId), shown = thresholdsFor(cur);
    ['green', 'red'].forEach(function (k) {
      $('thr-' + k).value = Math.round(shown[k]);
      $('thr-' + k + '-slider').value = toSlider(shown[k]);
      $('thr-' + k + '-label').textContent = state.labels[k];
    });
    $('thr-source').textContent = thresholdSummary() + '. Events above the threshold count as positive.' +
      (t.mode === 'control' && negControls().length > 1 && cur ? ' The sliders show the values for ' + cur.name + '.' : '');
    var g = state.cellGate;
    $('cell-on').checked = g.enabled;
    ['fscMin', 'fscMax', 'sscMin', 'sscMax'].forEach(function (k) { $('cell-' + k).value = g[k]; });
    $('cell-fields').className = 'grid2' + (g.enabled ? '' : ' off');
    var any = ready().length > 0;
    ['btn-session', 'btn-print', 'btn-report-html', 'btn-csv-summary', 'btn-csv-pops'].forEach(function (id) { $(id).disabled = !any; });
  }

  // ================= rendering: report =================
  var report = { id: null, figs: [], tablesBox: null, textBox: null, lo: null, hi: null };

  function renderReport(rebuild) {
    var list = state.samples;
    $('reports-empty').hidden = list.length > 0;
    $('report-nav').hidden = list.length === 0;
    var sel = $('report-select');
    sel.innerHTML = '';
    list.forEach(function (s) { sel.appendChild(el('option', { value: s.id, text: s.name + (s.role === 'neg' ? ' (negative control)' : s.role === 'pos' ? ' (positive control)' : s.role === 'gate' ? ' (P1 gate reference)' : '') })); });
    var s = sampleById(state.currentId);
    var box = $('report');
    if (!s) { box.innerHTML = ''; report.id = null; return; }
    sel.value = s.id;
    if (!s.result) { box.innerHTML = ''; box.appendChild(el('div', { class: 'msg error', text: s.name + ': ' + (s.error || 'not analysed') })); report.id = null; return; }
    if (rebuild || report.id !== s.id) buildReportCard(s);
    else updateReportCard(s, null);
  }

  // "13,038" / "13 038" / "46812.5" -> number (NaN if empty)
  function parseNum(v) { v = String(v).replace(/[,\s'’]/g, ''); return v === '' ? NaN : +v; }

  // FACSDiva values the user types for one tube (validation panel); kept on the sample.
  var DIVA_FIELDS = [
    ['n', 'All Events (#Events)'], ['p1', 'P1 (#Events)'],
    ['fscAll', 'FSC-A Mean, All Events'], ['fscP1', 'FSC-A Mean, P1'],
    ['sscAll', 'SSC-A Mean, All Events'], ['sscP1', 'SSC-A Mean, P1']
  ];

  function matchP1(s, target) {
    var parent = cellMaskFor(s), centre = s.p1Auto ? s.p1Auto.peak : (s.p1.lo + s.p1.hi) / 2;
    var g = G.matchCount(channelData(s, 'ssw'), parent, s.p1, centre, target);
    if (!g) return false;
    s.p1.lo = g.lo; s.p1.hi = g.hi;
    return true;
  }

  function displayRow() {
    var D = state.display;
    function sel(opts, val, onchange, title) {
      var e = el('select', { title: title || '' }, opts.map(function (o) { return el('option', { value: o[0], text: o[1] }); }));
      e.value = val;
      e.addEventListener('change', function () { onchange(e.value); renderReport(true); if (state.tab === 'compare') renderCompare(); });
      return e;
    }
    var W = function (k) { return state.logicle[k] ? state.logicle[k].W.toFixed(2) : '–'; };
    var outside = el('input', { type: 'checkbox' });
    outside.checked = D.showOutside;
    outside.addEventListener('change', function () { D.showOutside = outside.checked; renderReport(true); });
    return el('div', { class: 'display-row' }, [
      el('label', null, ['Fluorescence axes ', sel([['log', 'Log'], ['logicle', 'Biexponential (logicle)']], D.fluor, function (v) { D.fluor = v; },
        'Logicle: linear around zero, so values ≤ 0 are spread out instead of piling on the axis. W = ' + W('green') + ' (' + state.labels.green + '), ' +
        W('red') + ' (' + state.labels.red + '), from the 5th percentile of the negative values; M = 4.5, T = 262,144.')]),
      el('label', null, ['Histogram y ', sel([['count', 'Count'], ['max', '% of max']], D.histNorm, function (v) { D.histNorm = v; })]),
      el('label', { class: 'check' }, [outside, 'Show events outside P1 in the ' + state.labels.green + ' vs ' + state.labels.red + ' plot'])
    ]);
  }

  function fitText(g) {
    var f = g.result;
    return 'Fitted on ' + g.tubes + ' tubes: SSC-W ' + F.int(f.lo) + '–' + F.int(f.hi) + ' gives ' + F.int(f.min) + '–' + F.int(f.max) +
      ' P1 events per tube (target ' + F.int(g.target) + ', RMS deviation ' + f.rms.toFixed(1) + ').';
  }

  function buildReportCard(s) {
    var box = $('report');
    box.innerHTML = '';
    report.id = s.id;
    s.diva = s.diva || {};

    // ---- P1 gate box, shown under the SSC-W histogram ----
    var lo = el('input', { type: 'text', inputmode: 'decimal', class: 'num-m', title: 'Lower SSC-W limit (inclusive)' });
    var hi = el('input', { type: 'text', inputmode: 'decimal', class: 'num-m', title: 'Upper SSC-W limit (inclusive)' });
    function applyInputs() {
      var a = parseNum(lo.value), b = parseNum(hi.value);
      if (isFinite(a) && isFinite(b) && b > a) { s.p1.lo = a; s.p1.hi = b; liveUpdate(true, s.id); }
    }
    lo.addEventListener('change', applyInputs); hi.addEventListener('change', applyInputs);
    var target = el('input', { type: 'text', inputmode: 'numeric', class: 'num-m', placeholder: 'e.g. 10,000', title: 'P1 #Events from the FACSDiva population table' });
    var matchMsg = el('span', { class: 'muted' });
    function doMatch() {
      var t = parseNum(target.value);
      s.diva.p1 = t;
      if (!(t >= 1)) { matchMsg.textContent = 'Enter the FACSDiva P1 count first.'; return; }
      if (!matchP1(s, t)) { matchMsg.textContent = 'Not possible: only ' + F.int(S.count(cellMaskFor(s) || new Uint8Array(s.fcs.eventCount).fill(1))) + ' events available.'; return; }
      matchMsg.textContent = 'Gate scaled about the singlet peak to hold ' + F.int(t) + ' events.';
      liveUpdate(true, s.id);
    }
    target.addEventListener('keydown', function (e) { if (e.key === 'Enter') doMatch(); });
    target.addEventListener('change', function () { s.diva.p1 = parseNum(target.value); updateValidation(s); });
    var p1Count = el('strong'), ref = gateRef();
    // Shared gate: "fit to the stopping count" — all tubes were recorded until P1 held N events.
    var stopN = el('input', { type: 'text', inputmode: 'numeric', class: 'num-m', value: state.gateFit ? F.int(state.gateFit.target) : '10,000',
      title: 'Number of P1 events at which acquisition stopped for every tube (FACSDiva stopping gate)' });
    var fitMsg = el('span', { class: 'muted', text: state.gateFit ? fitText(state.gateFit) : '' });
    function doFit() {
      var n = parseNum(stopN.value), r0 = gateRef();
      if (!(n >= 1) || !r0) return;
      var tubes = state.samples.filter(function (o) { return o !== r0 && o.result; });
      var f = G.fitSharedGate(tubes.map(function (o) { return channelData(o, 'ssw'); }), n, r0.p1);
      r0.p1.lo = f.lo; r0.p1.hi = f.hi;
      state.gateFit = { target: n, result: f, tubes: tubes.length };
      fitMsg.textContent = fitText(state.gateFit);
      liveUpdate(true);
    }
    var gateRows = ref ? [
      el('div', { class: 'gate-row' }, [el('span', { class: 'muted', text: 'Shared P1 for all tubes, drawn on ' + ref.name + (s === ref ? ' (this tube)' : '') + '. Changing it here changes it everywhere.' })]),
      el('div', { class: 'gate-row' }, [
        el('button', { class: 'small', text: 'Auto P1 on ' + ref.name, title: 'Detect the singlet peak on the reference tube', onclick: function () { autoP1(ref); state.gateFit = null; fitMsg.textContent = ''; liveUpdate(true); } })
      ]),
      el('div', { class: 'gate-row' }, [el('span', { text: 'All tubes stopped at' }), stopN, el('span', { text: 'P1 events' }),
        el('button', { class: 'small', text: 'Fit', title: 'Find the one SSC-W range that gives every tube this P1 count (least squares)', onclick: doFit })]),
      fitMsg
    ] : [
      el('div', { class: 'gate-row' }, [
        el('button', { class: 'small', text: 'Auto P1', title: 'Re-detect the singlet peak', onclick: function () { autoP1(s); matchMsg.textContent = ''; liveUpdate(true, s.id); } }),
        el('button', { class: 'small', text: 'Apply P1 to all', title: 'Copy this P1 range to every sample', onclick: function () {
          state.samples.forEach(function (o) { o.p1 = { lo: s.p1.lo, hi: s.p1.hi }; }); liveUpdate(true);
        } })
      ])
    ];
    var gateBox = el('div', { class: 'gate-box' }, [
      el('div', { class: 'gate-row' }, [el('span', { text: 'P1 SSC-W' }), lo, el('span', { text: '–' }), hi, p1Count])].concat(gateRows).concat([
      el('div', { class: 'gate-row' }, [el('span', { text: 'Match FACSDiva P1 count' }), target,
        el('button', { class: 'small', text: 'Match', title: 'Widen or narrow P1 about the singlet peak until it holds this many events' + (ref ? ' (moves the shared gate)' : ''), onclick: doMatch })]),
      matchMsg
    ]));
    report.lo = lo; report.hi = hi; report.p1Count = p1Count; report.target = target;

    var head = el('div', { class: 'card-head' }, [
      el('div', null, [el('h2', { text: s.name }), el('div', { class: 'muted', text: s.fcs.fileName })]),
      el('div', { class: 'p1-controls' }, [
        el('button', { text: 'Print this report', onclick: function () { printReport([s], false); } })
      ])
    ]);
    var figBox = el('div', { class: 'figs' });
    var names = P.CLASS_NAMES(state.labels);
    var legend = el('div', { class: 'legend' }, [2, 3, 4, 1, 0].map(function (c) {
      var sp = el('span', { text: names[c] }); sp.style.setProperty('--c', P.CLASS_COLORS[c]); return sp;
    }));
    report.tablesBox = el('div', { class: 'tables' });
    report.textBox = el('div', { class: 'analysis' });

    // ---- validation against FACSDiva ----
    var inputs = DIVA_FIELDS.map(function (f) {
      var inp = el('input', { type: 'text', inputmode: 'decimal', class: 'num-m' });
      if (isFinite(s.diva[f[0]])) inp.value = s.diva[f[0]];
      inp.addEventListener('change', function () {
        s.diva[f[0]] = parseNum(inp.value);
        if (f[0] === 'p1') report.target.value = inp.value;
        updateValidation(s);
      });
      return el('label', null, [el('span', { text: f[1] }), inp]);
    });
    report.divaInputs = inputs;
    report.validBox = el('div');
    var valid = el('details', { class: 'validation' }, [
      el('summary', { text: 'Check against FACSDiva' }),
      el('p', { class: 'muted', text: 'Type the numbers from the FACSDiva population and statistics tables for this tube (commas are fine). Empty fields are skipped.' }),
      el('div', { class: 'diva-grid' }, inputs),
      report.validBox
    ]);
    valid.open = Object.keys(s.diva).some(function (k) { return isFinite(s.diva[k]); });
    if (isFinite(s.diva.p1)) target.value = s.diva.p1;

    var card = el('div', { class: 'card' }, [head, displayRow(), legend, figBox, report.tablesBox, valid, el('h3', { text: 'Summary' }), report.textBox]);
    box.appendChild(card);
    var figs = sampleFigures(s);
    figs[1].extra = gateBox;
    report.figs = figs.map(function (fig) {
      return mountFigure(figBox, fig, function (f, done) {
        liveUpdate(done, f.sampleGate ? s.id : null);
      });
    });
    updateReportCard(s, null, true);
  }

  // Side-by-side FACSDiva vs app values with the % difference.
  function validationRows(s) {
    var r = s.result, d = s.diva || {}, rows = [];
    var app = { n: r.n, p1: r.nP1, fscAll: r.means.fscAll, fscP1: r.means.fscP1, sscAll: r.means.sscAll, sscP1: r.means.sscP1 };
    DIVA_FIELDS.forEach(function (f) {
      if (isFinite(d[f[0]])) rows.push({ name: f[1], diva: d[f[0]], app: app[f[0]] });
      if (f[0] === 'p1' && isFinite(d.p1) && isFinite(d.n) && d.n > 0) rows.push({ name: 'P1 %Parent', diva: 100 * d.p1 / d.n, app: r.p1Pct, pct: true });
    });
    rows.forEach(function (x) {
      x.diff = x.app - x.diva; x.rel = x.diva ? 100 * x.diff / x.diva : NaN;
      if (Math.abs(x.rel) < 0.005) x.rel = 0; // no "-0.00%"
      if (Math.abs(x.diff) < 0.05) x.diff = 0;
    });
    return rows;
  }
  function validationHTML(s) {
    var rows = validationRows(s);
    if (!rows.length) return '';
    function fmt(x, pct) { return pct ? x.toFixed(1) : (Math.abs(x) >= 100 ? F.int(x) : x.toFixed(1)); }
    return '<table class="data"><thead><tr><th>Quantity</th><th>FACSDiva</th><th>This app</th><th>Difference</th><th>% difference</th></tr></thead><tbody>' +
      rows.map(function (x) {
        var big = Math.abs(x.rel) >= 1;
        return '<tr><td>' + E.esc(x.name) + '</td><td>' + fmt(x.diva, x.pct) + '</td><td>' + fmt(x.app, x.pct) + '</td><td>' + (x.diff > 0 ? '+' : '') + fmt(x.diff, x.pct) +
          (x.pct ? ' pts' : '') + '</td><td' + (big ? ' class="flagcell"' : '') + '>' + (x.rel > 0 ? '+' : '') + (isFinite(x.rel) ? x.rel.toFixed(2) + '%' : '–') + '</td></tr>';
      }).join('') + '</tbody></table>';
  }
  function updateValidation(s) {
    if (!report.validBox || report.id !== s.id) return;
    report.validBox.innerHTML = validationHTML(s) || '<p class="muted">No FACSDiva values entered yet.</p>';
  }

  // Redraw figures and refresh tables/text without rebuilding the DOM (used while dragging).
  function updateReportCard(s, skipKey, skipFigs) {
    if (!s.result) return;
    var figs = sampleFigures(s);
    if (!skipFigs) report.figs.forEach(function (m, i) { m.fig.draw = figs[i].draw; m.fig.name = figs[i].name; m.redraw(); });
    function show(v) { return String(Math.round(v * 10) / 10); }
    if (report.lo && document.activeElement !== report.lo) report.lo.value = show(s.p1.lo);
    if (report.hi && document.activeElement !== report.hi) report.hi.value = show(s.p1.hi);
    if (report.p1Count) report.p1Count.textContent = F.int(s.result.nP1) + ' events (' + F.pct(s.result.p1Pct) + ')';
    report.tablesBox.innerHTML = popTableHTML(s.result) + infoTableHTML(s);
    report.textBox.innerHTML = textHTML(s.result.text);
    updateValidation(s);
  }

  var pending = null;
  function liveUpdate(done, onlyId) {
    // Thresholds affect every sample; a P1 change affects one sample (and the thresholds if it is the control).
    var s = sampleById(onlyId);
    var id = (s && s.role !== 'neg' && !gateRef()) ? onlyId : null; // shared gate: every tube changes
    if (pending) cancelAnimationFrame(pending);
    pending = requestAnimationFrame(function () {
      pending = null;
      recompute(id);
      var cur = sampleById(state.currentId);
      if (cur) updateReportCard(cur);
      renderSettings();
      if (done) { renderSampleList(); if (state.tab === 'compare') renderCompare(); }
    });
  }

  function popTableHTML(r) {
    var rows = r.populations.map(function (p) {
      return '<tr><td class="pad' + p.depth + '">' + E.esc(p.name) + '</td><td>' + F.int(p.events) + '</td><td>' + p.pctParent.toFixed(1) + '</td><td>' + p.pctTotal.toFixed(1) + '</td></tr>';
    }).join('');
    return '<table class="data"><thead><tr><th>Population</th><th>#Events</th><th>%Parent</th><th>%Total</th></tr></thead><tbody>' + rows + '</tbody></table>';
  }

  function infoTableHTML(s) {
    var r = s.result, m = s.fcs.meta, L = state.labels;
    var info = [
      ['Experiment', m.experiment], ['Specimen', m.specimen], ['Tube', m.tube],
      ['Record date', m.date + (m.beginTime ? ' ' + m.beginTime : '')],
      ['Channels', L.green + ' = ' + state.channels.green + ', ' + L.red + ' = ' + state.channels.red],
      ['P1 gate', 'SSC-W ' + F.int(r.p1.lo) + '–' + F.int(r.p1.hi) + (gateRef() ? ' (shared gate, reference ' + gateRef().name + ')' : ' (this tube)')],
      ['Thresholds', L.green + ' > ' + F.num(r.thresholds.green) + ', ' + L.red + ' > ' + F.num(r.thresholds.red) + (r.thresholds.source ? ' (' + r.thresholds.source + ')' : '')]
    ].map(function (x) { return '<tr><th>' + E.esc(x[0]) + '</th><td style="text-align:left">' + E.esc(x[1] || '–') + '</td></tr>'; }).join('');
    var means = '<table class="data"><thead><tr><th>Population</th><th>FSC-A Mean</th><th>SSC-A Mean</th><th>' + E.esc(L.green) + ' Median</th><th>' + E.esc(L.red) + ' Median</th></tr></thead><tbody>' +
      '<tr><td>All Events</td><td>' + F.int(r.means.fscAll) + '</td><td>' + F.int(r.means.sscAll) + '</td><td></td><td></td></tr>' +
      '<tr><td>P1</td><td>' + F.int(r.means.fscP1) + '</td><td>' + F.int(r.means.sscP1) + '</td><td>' + F.num(r.medians.greenP1) + '</td><td>' + F.num(r.medians.redP1) + '</td></tr></tbody></table>';
    return '<table class="data"><tbody>' + info + '</tbody></table>' + means;
  }

  function textHTML(t) {
    return t.paragraphs.map(function (p, i) {
      return '<p' + ((t.warn || []).indexOf(i) >= 0 ? ' class="flag"' : '') + '>' + E.esc(p) + '</p>';
    }).join('');
  }

  // ================= replicate groups =================
  function groupKey(name) { return String(name).toLowerCase().replace(/\s+/g, ''); }
  // New samples join the group whose name matches their suggested group; manual edits to other groups are kept.
  // Controls (control strains and negative controls, one tube each) always get their own group and are never merged.
  function addToGroups(samples) {
    samples.forEach(function (s) {
      if (s.role === 'gate') return;
      if (s.strain || s.role === 'neg') {
        if (!groupOf(s.id)) state.groups.push({ id: nextGroupId++, name: s.name, members: [s.id], control: true });
        return;
      }
      var name = R.groupName(s.name), g = state.groups.filter(function (x) { return !x.control && groupKey(x.name) === groupKey(name); })[0];
      if (!g) { g = { id: nextGroupId++, name: name, members: [] }; state.groups.push(g); }
      if (g.members.indexOf(s.id) < 0) g.members.push(s.id);
    });
  }
  function removeFromGroups(id) {
    state.groups.forEach(function (g) { g.members = g.members.filter(function (m) { return m !== id; }); });
    state.groups = state.groups.filter(function (g) { return g.members.length; });
  }
  function groupOf(id) { return state.groups.filter(function (g) { return g.members.indexOf(id) >= 0; })[0] || null; }

  function replicateOf(s, metric) {
    var r = s.result, gi = R.intensity(channelData(s, 'green'), r.masks.p1, metric), ri = R.intensity(channelData(s, 'red'), r.masks.p1, metric);
    return { id: s.id, name: s.name, nP1: r.nP1, green: gi.value, red: ri.value, excluded: { green: gi.excluded, red: ri.excluded },
      pct: { greenAny: r.pct.greenAny, redAny: r.pct.redAny, double: r.pct.double }, flags: r.text.flags, extra: { kind: r.text.kind } };
  }
  // Background control of the groups (state.grp.bg):
  //   'all'  — every negative control combined: mean ± SD of their values (e.g. BY4741 + YDK901, n = 2);
  //   'own'  — the negative control of the group's first replicate ("vs" menu); if that control has replicates in
  //            its own group, their mean and SD are used;
  //   <id>   — one chosen negative control for every group.
  function controlFor(mem, metric) {
    var bg = state.grp.bg, negs = negControls().filter(function (x) { return x.result; });
    function make(list, name) {
      var reps = list.map(function (x) { return replicateOf(x, metric); }), c = { name: name, members: list.map(function (x) { return x.name; }) };
      ['green', 'red'].forEach(function (k) { c[k] = R.summary(reps.map(function (x) { return x[k]; })); });
      return c;
    }
    if (bg === 'all' && negs.length) return make(negs, negs.length > 1 ? negs.map(function (x) { return x.name; }).join(' + ') : negs[0].name);
    if (bg !== 'all' && bg !== 'own') { var one = sampleById(+bg); if (one && one.result && one.role === 'neg') return make([one], one.name); }
    var ctrl = mem.length ? controlOf(mem[0]) : null;
    if (!ctrl || !ctrl.result) return null;
    var cg = groupOf(ctrl.id), cmem = (cg ? cg.members.map(sampleById) : [ctrl]).filter(function (x) { return x && x.result && x.role === 'neg'; });
    if (cmem.indexOf(ctrl) < 0) cmem = [ctrl];
    return make(cmem, cmem.length > 1 ? cg.name : ctrl.name);
  }

  // Group statistics for the current metric.
  function groupStats(metric) {
    metric = metric || state.grp.metric;
    var input = state.groups.map(function (g) {
      var mem = g.members.map(sampleById).filter(function (s) { return s && s.result; });
      var role = mem.some(function (s) { return s.role === 'neg'; }) ? 'neg' : mem.some(function (s) { return s.role === 'pos'; }) ? 'pos' : '';
      var strain = mem.length === 1 && mem[0].strain ? mem[0].strain : null;
      return { id: g.id, name: g.name, role: role, strain: strain, kind: role === 'neg' ? 'neg' : (strain || role === 'pos') ? 'ctrl' : 'plasmid',
        replicates: mem.map(function (x) { return replicateOf(x, metric); }), control: controlFor(mem, metric) };
    }).filter(function (g) { return g.replicates.length; });
    var out = R.build(input, state.labels);
    out.forEach(function (g, i) { g.id = input[i].id; g.kind = input[i].kind; g.strain = input[i].strain; });
    return out;
  }

  function renderGroups() {
    var any = state.samples.length > 0;
    $('groups-empty').hidden = any;
    $('groups').hidden = !any;
    if (!any) return;
    $('grp-metric').value = state.grp.metric;
    $('grp-pct').checked = state.grp.showPct;
    var negs = negControls(), bgSel = $('grp-bg');
    bgSel.innerHTML = '';
    [['all', negs.length > 1 ? 'All negative controls combined (' + negs.map(function (n) { return n.name; }).join(' + ') + ', mean ± SD)' : 'Negative control' + (negs.length ? ' (' + negs[0].name + ')' : ' (none marked)')],
      ['own', 'Each sample’s own control (“vs” menu)']].concat(negs.map(function (n) { return [String(n.id), n.name + ' only']; }))
      .forEach(function (o) { bgSel.appendChild(el('option', { value: o[0], text: o[1] })); });
    bgSel.value = String(state.grp.bg);
    if (bgSel.value !== String(state.grp.bg)) { state.grp.bg = 'all'; bgSel.value = 'all'; }
    renderGroupEditor();
    var stats = groupStats();
    renderGroupTable(stats);
    var paras = R.describe(stats, state.labels, state.grp.metric);
    if (state.grp.bg === 'all' && negs.length > 1) {
      var c = stats.filter(function (g) { return g.ch.green.vs; })[0];
      if (c) paras.push('Background = mean of ' + negs.length + ' negative controls (' + c.ch.green.vs.control + '): ' + state.labels.green + ' ' + F.num(c.ch.green.vs.controlMean) + ' ± ' +
        F.num(c.ch.green.vs.controlSd) + ', ' + state.labels.red + ' ' + F.num(c.ch.red.vs.controlMean) + ' ± ' + F.num(c.ch.red.vs.controlSd) +
        ' (SD between the controls). The controls are different strains, so this SD reflects strain-to-strain background differences and is propagated into every background-subtracted value and fold change.');
    }
    $('grp-text').innerHTML = paras.map(function (p) { return '<p>' + E.esc(p) + '</p>'; }).join('');
    var setText = settingsText(state.samples.filter(function (x) { return x.result; }));
    $('grp-settings').innerHTML = setText ? '<p class="' + (/^WARNING/.test(setText) ? 'msg error' : 'hint') + '">' + E.esc(setText) + '</p>' : '';
    renderControlStrains(stats);
    renderChart(stats);
    renderRatios(stats);
    var plasmidGroups = state.groups.filter(function (g) { return !g.control; });
    $('grp-editor-count').textContent = '(' + plasmidGroups.length + ' plasmid groups, ' + plasmidGroups.reduce(function (a, g) { return a + g.members.length; }, 0) + ' tubes)';
  }

  function settingsText(samples) {
    var ch = [state.channels.fsc, state.channels.ssc, state.channels.green, state.channels.red];
    return K.describeSettings(K.compareSettings(samples.map(function (x) { return { name: x.name, fcs: x.fcs }; }), ch));
  }

  // ---- control strains: one row per gene, mNG and mSc tube side by side, plus the expected-order check ----
  function strainEntries(stats) {
    return stats.filter(function (g) { return g.strain; }).map(function (g) {
      return { name: g.name, strain: g.strain, value: g.ch[g.strain.channel].mean, group: g };
    });
  }
  function renderControlStrains(stats) {
    var L = state.labels, entries = strainEntries(stats), M = R.METRICS[state.grp.metric].short;
    var rows = K.STRAINS.map(function (st) {
      function cell(fl) {
        var e = entries.filter(function (x) { return x.strain.gene === st.gene && x.strain.fluor === fl; })[0];
        if (!e) return '<td class="softcell">not loaded</td><td></td><td></td>';
        var smp = sampleById(e.group.replicates[0].id), v = e.group.ch[e.strain.channel].vs;
        return '<td>' + E.esc(smp.fcs.meta.tube || smp.name) + '<br><span class="muted">' + E.esc(smp.fcs.fileName) + '</span></td><td><b>' + F.num(e.value) + '</b></td><td>' +
          (v ? fmtFold(v.fold)(v.fold) + '×' : '–') + '</td>';
      }
      return '<tr><td><b>' + st.gene + '</b></td><td>' + st.loc + '</td><td>' + st.rank + '</td>' + cell('mNG') + cell('mSc') + '</tr>';
    }).join('');
    $('ctrl-table').innerHTML = '<thead><tr><th>Gene</th><th>Localization</th><th>Expected rank</th><th>mNG tube (file)</th><th>' + E.esc(L.green) + ' ' + M + '</th><th>Fold vs bg</th>' +
      '<th>mSc tube (file)</th><th>' + E.esc(L.red) + ' ' + M + '</th><th>Fold vs bg</th></tr></thead><tbody>' + rows + '</tbody>';
    var checks = K.orderCheck(entries);
    $('ctrl-text').innerHTML = K.describeOrder(checks, L, M).map(function (t) { return '<p' + (/NOT in the expected/.test(t) ? ' class="flag"' : '') + '>' + E.esc(t) + '</p>'; }).join('') +
      (entries.length ? '<p>Values are single tubes (n = 1): no error and no replicate check is possible for the controls.</p>' : '<p>No control strains recognised among the loaded files.</p>');
  }

  // ---- bar chart of the groups ----
  function chartGroups(stats) {
    var c = state.chart;
    var ctrls = stats.filter(function (g) { return g.kind !== 'plasmid'; }).sort(function (a, b) {
      var ka = a.kind === 'neg' ? -1 : a.strain ? K.sortKey(a.strain) : 9999, kb = b.kind === 'neg' ? -1 : b.strain ? K.sortKey(b.strain) : 9999;
      return ka - kb;
    });
    var plasmids = stats.filter(function (g) { return g.kind === 'plasmid'; });
    // Keep the user's order; new groups go to the end.
    plasmids.forEach(function (g) { if (c.order.indexOf(g.id) < 0) c.order.push(g.id); });
    plasmids.sort(function (a, b) { return c.order.indexOf(a.id) - c.order.indexOf(b.id); });
    return { ctrls: ctrls, plasmids: plasmids };
  }

  // ---------- ratio calculator ----------
  // Groups are referred to by name and tubes by file name, so a saved session finds them again.
  var RATIO_CH = [['green', 'GFP'], ['red', 'RFP'], ['green/red', 'GFP ÷ RFP'], ['red/green', 'RFP ÷ GFP']];
  function ratioChannels(ch) { var p = String(ch).split('/'); return { num: p[0], den: p[1] || p[0] }; }
  function ratioSide(key, k, stats) {
    var kind = String(key).slice(0, 2), name = String(key).slice(2), metric = state.grp.metric;
    if (kind === 'g:') {
      var g = stats.filter(function (x) { return x.name === name; })[0];
      if (!g) return null;
      var st = g.ch[k];
      return { name: g.name, channel: k, n: st.n, mean: st.mean, sd: st.sd, sem: st.sem, values: st.values,
        bgMean: st.vs ? st.vs.controlMean : NaN, bgSd: st.vs ? st.vs.controlSd : NaN };
    }
    var s = state.samples.filter(function (x) { return x.fcs.fileName === name && x.result; })[0];
    if (!s) return null;
    var v = replicateOf(s, metric)[k], c = s.role === 'neg' ? null : controlFor([s], metric), sum = R.summary([v]);
    return { name: s.name, channel: k, n: sum.n, mean: sum.mean, sd: NaN, sem: NaN, values: sum.values,
      bgMean: c ? c[k].mean : NaN, bgSd: c ? c[k].sd : NaN };
  }
  function ratioResults(stats) {
    var o = state.ratio;
    return o.rows.map(function (row) {
      var ch = ratioChannels(row.ch), a = ratioSide(row.num, ch.num, stats), b = ratioSide(row.den, ch.den, stats);
      return { row: row, a: a, b: b, res: a && b ? RA.compute(a, b, { bgSub: o.bgSub, err: o.err }) : null };
    });
  }
  function renderRatios(stats) {
    var o = state.ratio, L = state.labels, errName = o.err === 'sem' ? 'SEM' : 'SD';
    $('ratio-err').value = o.err; $('ratio-bg').checked = o.bgSub;
    var plasmids = stats.filter(function (g) { return g.kind === 'plasmid'; }), others = stats.filter(function (g) { return g.kind !== 'plasmid'; });
    if (!o.rows.length && plasmids.length >= 2) o.rows.push({ num: 'g:' + plasmids[0].name, den: 'g:' + plasmids[1].name, ch: state.chart.channel === 'red' ? 'red' : 'green' });
    function options(sel) {
      var e = el('select', { class: 'ratio-pick' });
      [['Plasmid groups', plasmids], ['Controls', others]].forEach(function (p) {
        if (!p[1].length) return;
        e.appendChild(el('optgroup', { label: p[0] }, p[1].map(function (g) { return el('option', { value: 'g:' + g.name, text: g.name + (g.n > 1 ? ' (n = ' + g.n + ')' : '') }); })));
      });
      e.appendChild(el('optgroup', { label: 'Single tubes' }, state.samples.filter(function (x) { return x.result && x.role !== 'gate'; })
        .map(function (x) { return el('option', { value: 's:' + x.fcs.fileName, text: x.name + ' (tube)' }); })));
      e.value = sel;
      return e;
    }
    var t = $('ratio-table');
    t.innerHTML = '';
    var COLS = ['Numerator', '', 'Denominator', 'Channel', 'Ratio ± ' + errName, 'log₂', 'Numerator value', 'Denominator value', 'Replicate ratios', ''];
    t.appendChild(el('thead', null, [el('tr', null, COLS
      .map(function (h) { return el('th', { text: h }); }))]));
    var body = el('tbody');
    function fmtSide(x, ch) { return isFinite(x.value) ? F.num(x.value) + (isFinite(x.err) ? ' ± ' + F.num(x.err) : '') : '–'; }
    function fr(x) { return isFinite(x) ? (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x >= 0.1 ? x.toFixed(3) : x.toPrecision(2)) : '–'; }
    ratioResults(stats).forEach(function (r, i) {
      var row = r.row, num = options(row.num), den = options(row.den);
      num.addEventListener('change', function () { row.num = num.value; renderRatios(stats); });
      den.addEventListener('change', function () { row.den = den.value; renderRatios(stats); });
      var ch = el('select', null, RATIO_CH.map(function (c) { return el('option', { value: c[0], text: c[1].replace('GFP', L.green).replace('RFP', L.red) }); }));
      ch.value = row.ch;
      ch.addEventListener('change', function () { row.ch = ch.value; renderRatios(stats); });
      var swap = el('button', { class: 'small', text: '⇄', title: 'Swap numerator and denominator', onclick: function () { var x = row.num; row.num = row.den; row.den = x; renderRatios(stats); } });
      var del = el('button', { class: 'small icon', text: '×', title: 'Remove this ratio', onclick: function () { o.rows.splice(i, 1); renderRatios(stats); } });
      var res = r.res, notes = res ? res.notes : ['sample or group not found'];
      var nTxt = function (s) { return s ? ' (n = ' + s.n + ')' : ''; };
      body.appendChild(el('tr', { class: 'ratio-row' + (res && res.ok ? '' : ' flagged') + (notes.length ? ' has-notes' : '') }, [
        el('td', null, [num]), el('td', null, [swap]), el('td', null, [den]), el('td', null, [ch]),
        el('td', { class: 'ratio-val', text: res && res.ok ? fr(res.ratio) + (isFinite(res.err) ? ' ± ' + fr(res.err) : '') : 'n.d.' }),
        el('td', { text: res && res.ok ? res.log2.toFixed(2) : '–' }),
        el('td', { text: res ? fmtSide(res.num) + nTxt(r.a) : '–' }), el('td', { text: res ? fmtSide(res.den) + nTxt(r.b) : '–' }),
        el('td', { text: res && res.ok && res.reps.length > 1 ? res.reps.map(fr).join(', ') : '–' }),
        el('td', null, [del])
      ]));
      // Notes (background level, single tubes, mixed channels) on their own line under the ratio.
      if (notes.length) body.appendChild(el('tr', { class: 'ratio-notes' }, [el('td', { colspan: COLS.length, text: '⚠ ' + notes.map(function (x) { return x.charAt(0).toUpperCase() + x.slice(1); }).join('. ') + '.' })]));
    });
    t.appendChild(body);
  }
  function ratiosCSV() {
    var stats = groupStats(), L = state.labels, o = state.ratio;
    var rows = ratioResults(stats).map(function (r) {
      var res = r.res || { num: {}, den: {}, notes: ['not found'] }, ch = ratioChannels(r.row.ch);
      return [r.a ? r.a.name : r.row.num, r.b ? r.b.name : r.row.den, L[ch.num] + (ch.num !== ch.den ? ' / ' + L[ch.den] : ''), R.METRICS[state.grp.metric].label,
        o.bgSub ? 'yes' : 'no', res.num.value, res.num.err, r.a ? r.a.n : '', res.den.value, res.den.err, r.b ? r.b.n : '',
        res.ratio, res.err, o.err.toUpperCase(), res.log2, (res.reps || []).join(' | '), res.notes.join('; ')];
    });
    E.downloadCSV(['Numerator', 'Denominator', 'Channel', 'Metric', 'Background subtracted', 'Numerator value', 'Numerator error', 'Numerator n',
      'Denominator value', 'Denominator error', 'Denominator n', 'Ratio', 'Ratio error', 'Error type', 'log2 ratio', 'Replicate ratios', 'Notes'], rows, 'facs_ratios.csv');
  }

  // Width that fits the element `box` (minus the figure frame), between 560 px and the preferred width.
  function fitWidth(preferred, box) {
    var avail = box ? box.clientWidth - 14 : 0;
    return avail > 300 ? Math.max(560, Math.min(preferred, avail)) : preferred;
  }
  // opt: {plasmids: the plasmid groups to show after the controls (lab report), channels, name, box: element to fit into}
  function chartFigure(stats, opt) {
    opt = opt || {};
    var c = state.chart, L = state.labels, M = R.METRICS[state.grp.metric];
    var cg = chartGroups(stats), notHidden = function (g) { return !c.hidden[g.id]; };
    var shown = opt.plasmids ? cg.ctrls.filter(notHidden).concat(opt.plasmids) : cg.ctrls.concat(cg.plasmids).filter(notHidden);
    var channels = opt.channels || (c.channel === 'both' ? ['green', 'red'] : [c.channel]);
    var ref = c.norm === 'ref' ? stats.filter(function (g) { return g.id === c.refId; })[0] : null;
    var data = R.chartData(shown, { channels: channels, err: c.err, norm: ref || c.norm !== 'ref' ? c.norm : 'none', ref: ref });
    var errName = c.err === 'sd' ? 'SD' : 'SEM';
    var what = c.norm === 'neg' ? 'Fold vs negative control' : ref ? 'Relative to ' + ref.name : M.label + ' ' + (channels.length > 1 ? 'intensity' : L[channels[0]]) + ' (P1)';
    return {
      // Fit the chart into its box on screen (all bars visible without scrolling); never narrower than 560 px.
      key: 'bars', name: (opt.name || 'groups') + '_' + (channels.length > 1 ? 'both' : L[channels[0]]) + '_' + state.grp.metric,
      width: fitWidth(Math.max(760, 70 + shown.length * (channels.length > 1 ? 52 : 38)), opt.box), height: 420,
      data: data, ref: ref, errName: errName,
      draw: function (r) {
        return P.barChart(r, data, {
          title: (channels.length > 1 ? L.green + ' and ' + L.red : L[channels[0]]) + ' per group — ' + M.label.toLowerCase() + ' of P1, mean ± ' + errName,
          yTitle: what + ' (mean ± ' + errName + ')', scale: c.scale, dots: c.dots, errName: errName,
          colors: { green: P.CLASS_COLORS[2], red: P.CLASS_COLORS[3] }, channelNames: channels.map(function (k) { return [k, L[k]]; }),
          refLine: c.norm === 'neg' || ref ? 1 : null
        });
      }
    };
  }

  function renderChart(stats) {
    var c = state.chart;
    $('ch-channel').value = c.channel; $('ch-err').value = c.err; $('ch-scale').value = c.scale; $('ch-norm').value = c.norm; $('ch-dots').checked = c.dots;
    var refSel = $('ch-ref');
    refSel.innerHTML = '';
    stats.forEach(function (g) { refSel.appendChild(el('option', { value: g.id, text: g.name })); });
    if (!stats.some(function (g) { return g.id === c.refId; })) c.refId = (stats.filter(function (g) { return g.kind === 'plasmid'; })[0] || stats[0] || {}).id || null;
    refSel.value = c.refId;
    $('ch-ref-wrap').hidden = c.norm !== 'ref';
    renderChartOrder(stats);
    var fig = chartFigure(stats, { box: $('chart-fig') }), box = $('chart-fig');
    box.innerHTML = '';
    mountFigure(box, fig, function () {}, function (geom, p) {
      if (!geom || !geom.hits) return '';
      for (var i = 0; i < geom.hits.length; i++) {
        var h = geom.hits[i];
        if (p.x >= h.x && p.x <= h.x + h.w && p.y >= h.y && p.y <= h.y + h.h) {
          var b = h.row.bar, fmt = c.norm === 'none' ? F.num : function (x) { return x.toFixed(2); };
          return h.row.group.name + ' ' + state.labels[b.channel] + ': ' + fmt(b.value) + (isFinite(b.err) ? ' ± ' + fmt(b.err) + ' (' + fig.errName + ', n = ' + b.n + ')' : ' (n = ' + b.n + ')') +
            (b.n >= 2 ? '; replicates ' + b.dots.map(fmt).join(', ') : '');
        }
      }
      return '';
    });
    var shownSamples = [];
    fig.data.forEach(function (g) { var st = stats.filter(function (x) { return x.id === g.id; })[0]; if (st) st.replicates.forEach(function (rp) { shownSamples.push(sampleById(rp.id)); }); });
    var orderTexts = K.describeOrder(K.orderCheck(strainEntries(stats)), state.labels, R.METRICS[state.grp.metric].short);
    $('chart-text').innerHTML = R.describeChart(fig.data, {
      labels: state.labels, metric: state.grp.metric, err: c.err, norm: fig.ref || c.norm !== 'ref' ? c.norm : 'none', refName: fig.ref ? fig.ref.name : '',
      orderTexts: orderTexts, settingsText: settingsText(shownSamples.filter(Boolean))
    }).map(function (p) { return '<p' + (/^WARNING|NOT in the expected/.test(p) ? ' class="flag"' : '') + '>' + E.esc(p) + '</p>'; }).join('');
  }

  // ---------- lab report (results & discussion for one plasmid group) ----------
  function labReport(stats) {
    var plasmids = stats.filter(function (g) { return g.kind === 'plasmid'; });
    var g = plasmids.filter(function (x) { return x.name === state.lab.group; })[0] || plasmids[0];
    if (!g) return null;
    state.lab.group = g.name;
    var info = state.lab.info[g.name] || (state.lab.info[g.name] = { construct: '', expected: 'auto', loc: '' });
    var strains = stats.filter(function (x) { return x.strain; });
    var rep = LR.write({ group: g, others: plasmids.filter(function (x) { return x !== g; }), strains: strains,
      orderChecks: K.orderCheck(strainEntries(stats)), info: info, labels: state.labels, metric: state.grp.metric });
    // Figure: background controls, control strains and this group; both channels, mean ± SD, log axis.
    var shown = chartGroups(stats).ctrls.concat([g]), L = state.labels, M = R.METRICS[state.grp.metric];
    var data = R.chartData(shown, { channels: ['green', 'red'], err: 'sd', norm: 'none' });
    var fig = {
      key: 'lab', name: 'labreport_' + g.name, width: Math.max(640, 70 + shown.length * 52), height: 400, data: data,
      draw: function (r) {
        return P.barChart(r, data, {
          title: g.name + ' vs controls — ' + M.label.toLowerCase() + ' of P1, mean ± SD', yTitle: M.label + ' intensity (mean ± SD)', scale: 'log', dots: true, errName: 'SD',
          colors: { green: P.CLASS_COLORS[2], red: P.CLASS_COLORS[3] }, channelNames: [['green', L.green], ['red', L.red]]
        });
      }
    };
    return { group: g, info: info, rep: rep, fig: fig, figs: [fig], plasmids: plasmids, fileName: 'lab_report_' + g.name,
      title: 'Flow cytometry of ' + g.name + (info.construct ? ' (' + info.construct + ')' : '') };
  }

  // ---------- lab report, "Compare groups" mode ----------
  function labChannels() { var ch = state.lab.cmp.channel; return ch === 'both' ? ['green', 'red'] : [ch]; }
  // Plasmid groups with their parsed construct; `label` is used in the chart ("G1 #3" -> "G1 synP-RFP").
  function labPlasmids(stats) {
    var map = state.lab.cmp.map, cg = chartGroups(stats);
    return cg.plasmids.map(function (g) {
      var v = Object.create(g);
      v.construct = LR.parseConstruct(g.name, map);
      v.chartName = v.construct && v.construct.fromNumber ? v.construct.sg + ' ' + v.construct.construct : g.name;
      v.selected = state.lab.cmp.sel[g.name] !== undefined ? state.lab.cmp.sel[g.name] : !state.chart.hidden[g.id];
      return v;
    });
  }
  function compareReport(stats) {
    var cm = state.lab.cmp, L = state.labels, channels = labChannels();
    var all = labPlasmids(stats), sel = all.filter(function (g) { return g.selected; });
    var inChannel = sel.filter(function (g) { return !g.construct || channels.indexOf(g.construct.channel) >= 0; });
    var negs = stats.filter(function (g) { return g.kind === 'neg'; }), strains = stats.filter(function (g) { return g.strain; });
    var ref = state.chart.refId ? all.filter(function (g) { return g.id === state.chart.refId; })[0] || null : null;
    var chNames = [state.channels.fsc, state.channels.ssc, state.channels.green, state.channels.red];
    var members = [];
    inChannel.concat(negs, strains).forEach(function (g) { g.replicates.forEach(function (r) { var x = sampleById(r.id); if (x) members.push(x); }); });
    var cmpSet = K.compareSettings(members.map(function (x) { return { name: x.name, fcs: x.fcs }; }), chNames);
    var st0 = members.length ? K.settingsOf(members[0].fcs, chNames) : {};
    var volts = chNames.map(function (c) { return st0[c + ' voltage ($PnV)'] ? c + ' ' + st0[c + ' voltage ($PnV)'] + ' V' : ''; }).filter(Boolean).join(', ');
    var rep = LR.writeCompare({ groups: sel, channels: channels, negs: negs, strains: strains, ref: ref, err: state.chart.err, metric: state.grp.metric,
      labels: L, settings: { cmp: cmpSet, voltages: volts }, normalize: cm.normalize, map: cm.map });
    // Chart: same settings as Compare plasmids, selected plasmids in the chart order, named by construct.
    var shownP = inChannel.map(function (g) { var v = Object.create(g); v.name = g.chartName; return v; });
    var figs = [chartFigure(stats, { plasmids: shownP, channels: channels, name: 'lab_compare', box: $('lab') })];
    if (cm.normalize) {
      var data = [];
      channels.forEach(function (k) {
        (rep.ratios[k] || []).forEach(function (q) {
          data.push({ name: q.sg + ' ' + q.test.construct.promoter + '/' + LR.REF_PROMOTER + ' ' + q.test.construct.reporter, kind: 'plasmid', id: 'n' + q.sg + k,
            bars: [{ channel: k, value: q.ratio, err: q.err, dots: q.dots, n: q.n }] });
        });
      });
      if (data.length) {
        var errName = state.chart.err === 'sd' ? 'SD' : 'SEM';
        figs.push({ key: 'ratio', name: 'lab_ratio_to_' + LR.REF_PROMOTER, width: Math.max(420, 90 + data.length * 60), height: 360, data: data,
          draw: function (r) {
            return P.barChart(r, data, { title: 'Normalized to the same group\'s ' + LR.REF_PROMOTER + ' (= 1)', yTitle: 'Ratio to ' + LR.REF_PROMOTER + ' (mean ± ' + errName + ')',
              scale: 'lin', dots: state.chart.dots, errName: errName, colors: { green: P.CLASS_COLORS[2], red: P.CLASS_COLORS[3] },
              channelNames: channels.map(function (k) { return [k, L[k]]; }), refLine: 1 });
          } });
      }
    }
    return { rep: rep, figs: figs, all: all, fileName: 'lab_report_compare_' + channels.map(function (k) { return L[k]; }).join('_'),
      title: 'Comparison of plasmid groups — ' + channels.map(function (k) { return L[k]; }).join(' and ') };
  }
  function renderLabReport(stats) {
    var lr = labReport(stats), box = $('lab'), compare = state.lab.mode === 'compare';
    $('lab-empty').hidden = !!lr; box.hidden = !lr;
    if (!lr) return;
    document.querySelectorAll('input[name=lab-mode]').forEach(function (r) { r.checked = r.value === state.lab.mode; });
    $('lab-single').hidden = compare; $('lab-compare').hidden = !compare;
    function sec(h, ps) { return '<h4>' + h + '</h4>' + ps.map(function (p) { return '<p' + (/^Caution|Contrary|Unexpectedly|Not above background|^\[YOUR/.test(p) || /: Not above background/.test(p) ? ' class="flag"' : '') + '>' + E.esc(p) + '</p>'; }).join(''); }
    if (compare) {
      var cr = compareReport(stats), cm = state.lab.cmp;
      $('lab-cmp-channel').value = cm.channel; $('lab-cmp-norm').checked = cm.normalize;
      [1, 2, 3, 4].forEach(function (i) { $('lab-map-' + i).value = cm.map[i] || ''; });
      var gl = $('lab-cmp-groups');
      gl.innerHTML = '';
      cr.all.forEach(function (g) {
        var cb = el('input', { type: 'checkbox' });
        cb.checked = g.selected;
        cb.addEventListener('change', function () { cm.sel[g.name] = cb.checked; renderLab(); });
        gl.appendChild(el('label', { class: 'check', title: g.construct ? g.construct.sg + ' · ' + g.construct.construct : 'Construct not recognised from the name' },
          [cb, g.name + (g.construct && g.construct.fromNumber ? ' (' + g.construct.construct + ')' : g.construct ? '' : ' (?)')]));
      });
      var fb = $('lab-fig');
      fb.innerHTML = '';
      cr.figs.forEach(function (f) { var d = el('div'); fb.appendChild(d); mountFigure(d, f, function () {}, function () { return ''; }); });
      $('lab-text').innerHTML = '<p><b>' + E.esc(cr.title) + '</b></p>' + sec('Results', cr.rep.results) + sec('Discussion', cr.rep.discussion);
      return;
    }
    var sel = $('lab-group');
    sel.innerHTML = '';
    lr.plasmids.forEach(function (g) { sel.appendChild(el('option', { value: g.name, text: g.name + ' (n = ' + g.n + ')' })); });
    sel.value = lr.group.name;
    $('lab-construct').value = lr.info.construct;
    $('lab-expected').value = lr.info.expected;
    $('lab-loc').value = lr.info.loc;
    var fbox = $('lab-fig');
    fbox.innerHTML = '';
    mountFigure(fbox, lr.fig, function () {}, function () { return ''; });
    $('lab-text').innerHTML = '<p><b>' + E.esc(lr.title) + '</b></p>' + sec('Results', lr.rep.results) + sec('Discussion', lr.rep.discussion);
  }
  function renderLab() { renderLabReport(groupStats(state.grp.metric)); }
  function currentLabReport() {
    var stats = groupStats(state.grp.metric);
    return state.lab.mode === 'compare' ? (labReport(stats) ? compareReport(stats) : null) : labReport(stats);
  }
  // Rename groups still named by tube number to "<group> <construct>" (G1 #3 -> G1 synP-RFP).
  function renameToConstructs() {
    var n = 0;
    state.groups.forEach(function (g) {
      if (g.control) return;
      var c = LR.parseConstruct(g.name, state.lab.cmp.map);
      if (!c || !c.fromNumber) return;
      var name = c.sg + ' ' + c.construct;
      if (state.lab.cmp.sel[g.name] !== undefined) { state.lab.cmp.sel[name] = state.lab.cmp.sel[g.name]; delete state.lab.cmp.sel[g.name]; }
      state.ratio.rows.forEach(function (r) { if (r.num === 'g:' + g.name) r.num = 'g:' + name; if (r.den === 'g:' + g.name) r.den = 'g:' + name; });
      g.name = name; n++;
    });
    return n;
  }

  // Selection and custom order: controls (fixed, left) and plasmid groups (drag or ↑ ↓).
  function renderChartOrder(stats) {
    var c = state.chart, cg = chartGroups(stats), ul = $('chart-order');
    ul.innerHTML = '';
    function item(g, movable, idx) {
      var cb = el('input', { type: 'checkbox', title: 'Show in the chart' });
      cb.checked = !c.hidden[g.id];
      cb.addEventListener('change', function () { if (cb.checked) delete c.hidden[g.id]; else c.hidden[g.id] = true; renderGroups(); });
      var kids = [cb, el('span', { class: 'ord-name', text: g.name })];
      if (movable) {
        kids.unshift(el('span', { class: 'grip', text: '⋮⋮', title: 'Drag to reorder' }));
        kids.push(el('button', { class: 'small', text: '↑', title: 'Move up', onclick: function () { move(g.id, -1); } }));
        kids.push(el('button', { class: 'small', text: '↓', title: 'Move down', onclick: function () { move(g.id, 1); } }));
      } else kids.push(el('span', { class: 'muted', text: g.kind === 'neg' ? 'neg.' : 'control' }));
      var li = el('li', { class: movable ? 'movable' : 'fixed' }, kids);
      if (movable) {
        li.draggable = true;
        li.addEventListener('dragstart', function (e) { e.dataTransfer.setData('text/plain', String(g.id)); li.classList.add('dragging'); });
        li.addEventListener('dragend', function () { li.classList.remove('dragging'); });
        li.addEventListener('dragover', function (e) { e.preventDefault(); li.classList.add('over'); });
        li.addEventListener('dragleave', function () { li.classList.remove('over'); });
        li.addEventListener('drop', function (e) {
          e.preventDefault();
          var from = +e.dataTransfer.getData('text/plain');
          if (!from || from === g.id) return;
          c.order = c.order.filter(function (x) { return x !== from; });
          c.order.splice(c.order.indexOf(g.id), 0, from);
          renderGroups();
        });
      }
      ul.appendChild(li);
    }
    function move(id, d) {
      var ids = cg.plasmids.map(function (g) { return g.id; }), i = ids.indexOf(id), j = i + d;
      if (j < 0 || j >= ids.length) return;
      ids[i] = ids[j]; ids[j] = id;
      c.order = ids.concat(c.order.filter(function (x) { return ids.indexOf(x) < 0; }));
      renderGroups();
    }
    cg.ctrls.forEach(function (g) { item(g, false); });
    if (cg.ctrls.length && cg.plasmids.length) ul.appendChild(el('li', { class: 'sep' }));
    cg.plasmids.forEach(function (g, i) { item(g, true, i); });
    var bulk = el('li', { class: 'bulk' }, [
      el('button', { class: 'small', text: 'All', onclick: function () { c.hidden = {}; renderGroups(); } }),
      el('button', { class: 'small', text: 'Plasmids only', onclick: function () { c.hidden = {}; cg.ctrls.forEach(function (g) { c.hidden[g.id] = true; }); renderGroups(); } }),
      el('button', { class: 'small', text: 'Plasmids + neg. controls', onclick: function () { c.hidden = {}; cg.ctrls.forEach(function (g) { if (g.kind !== 'neg') c.hidden[g.id] = true; }); renderGroups(); } })
    ]);
    ul.insertBefore(bulk, ul.firstChild);
  }

  function renderGroupEditor() {
    var box = $('grp-editor');
    box.innerHTML = '';
    function regroup() { state.groups = state.groups.filter(function (g) { return g.members.length; }); renderGroups(); }
    var ctrlGroups = state.groups.filter(function (g) { return g.control; });
    $('grp-controls-note').textContent = ctrlGroups.length ? 'Controls (one tube each, not grouped as replicates): ' + ctrlGroups.map(function (g) { return g.name; }).join(', ') + '.' : '';
    state.groups.filter(function (g) { return !g.control; }).forEach(function (g) {
      var name = el('input', { type: 'text', value: g.name, title: 'Group name' });
      name.addEventListener('change', function () { g.name = name.value.trim() || g.name; renderGroups(); });
      var chips = g.members.map(function (id) {
        var s = sampleById(id);
        if (!s) return null;
        var move = el('select', { title: 'Move to another group or remove from this one' }, [el('option', { value: '', text: 'move…' })]
          .concat(state.groups.filter(function (o) { return o !== g && !o.control; }).map(function (o) { return el('option', { value: o.id, text: '→ ' + o.name }); }))
          .concat([el('option', { value: 'new', text: '→ new group' }), el('option', { value: 'remove', text: 'remove from group' })]));
        move.addEventListener('change', function () {
          var v = move.value;
          g.members = g.members.filter(function (m) { return m !== id; });
          if (v === 'new') state.groups.push({ id: nextGroupId++, name: s.name, members: [id] });
          else if (v !== 'remove') state.groups.filter(function (o) { return o.id === +v; })[0].members.push(id);
          regroup();
        });
        return el('span', { class: 'chip' + (s.role ? ' ' + s.role : '') }, [el('span', { text: s.name }), move]);
      });
      var others = state.samples.filter(function (s) { var og = groupOf(s.id); return g.members.indexOf(s.id) < 0 && !(og && og.control); });
      var add = el('select', { title: 'Add a sample to this group (it leaves its current group)' }, [el('option', { value: '', text: '+ add sample' })]
        .concat(others.map(function (s) { var og = groupOf(s.id); return el('option', { value: s.id, text: s.name + (og ? ' (from ' + og.name + ')' : '') }); })));
      add.addEventListener('change', function () {
        var id = +add.value;
        if (!id) return;
        state.groups.forEach(function (o) { o.members = o.members.filter(function (m) { return m !== id; }); });
        g.members.push(id);
        regroup();
      });
      var del = el('button', { class: 'small', text: '×', title: 'Delete group (its samples become ungrouped)', onclick: function () {
        state.groups = state.groups.filter(function (o) { return o !== g; }); renderGroups();
      } });
      box.appendChild(el('div', { class: 'grp' }, [el('div', { class: 'grp-head' }, [name, el('span', { class: 'muted', text: 'n = ' + g.members.length }), del]),
        el('div', { class: 'chips' }, chips.concat([add]))]));
    });
    var loose = state.samples.filter(function (s) { return !groupOf(s.id); });
    if (loose.length) box.appendChild(el('p', { class: 'hint', text: 'Ungrouped (not in the table): ' + loose.map(function (s) { return s.name; }).join(', ') + '. Use “+ add sample” on a group or “New group”.' }));
  }

  // Fold-change formatter with decimals set by the size of the fold (so mean and error use the same precision).
  function fmtFold(ref) { var a = Math.abs(ref), d = a >= 100 ? 0 : a >= 10 ? 1 : 2; return function (x) { return d ? x.toFixed(d) : F.int(x); }; }
  function fmtPm(m, e, fn) { return isFinite(m) ? fn(m) + (isFinite(e) ? ' ± ' + fn(e) : '') : '–'; }
  function renderGroupTable(stats) {
    var L = state.labels, M = R.METRICS[state.grp.metric], showPct = state.grp.showPct;
    var head = '<thead><tr><th>Group</th><th>n</th><th>Channel</th><th>Replicates (' + E.esc(M.short) + ')</th><th>Mean</th><th>SD</th><th>SEM</th><th>CV %</th>' +
      '<th>Background-subtracted (± SD)</th><th>Fold vs neg. control (± SD)</th><th>Control</th>' +
      (showPct ? '<th>% ' + E.esc(L.green) + '+ (mean ± SD)</th><th>% ' + E.esc(L.red) + '+ (mean ± SD)</th><th>% double+ (mean ± SD)</th>' : '') + '<th>Flags</th></tr></thead>';
    var body = stats.map(function (g) {
      return ['green', 'red'].map(function (k, j) {
        var st = g.ch[k], v = st.vs;
        var reps = g.replicates.map(function (r) {
          var ex = state.grp.metric === 'gmean' && r.excluded[k] ? ' title="' + E.esc(r.name + ': ' + F.int(r.excluded[k]) + ' of ' + F.int(r.nP1) + ' P1 events ≤ 0 excluded') + '"' : '';
          return '<span' + ex + '>' + F.num(r[k]) + '</span>';
        }).join(', ');
        var cvCls = st.cvFlag ? (st.background ? ' class="softcell"' : ' class="flagcell"') : '';
        var row = '<tr class="' + (j === 0 ? 'grp-first' : '') + (g.flags.length ? ' flagged' : '') + '">';
        if (j === 0) row += '<td rowspan="2"><b>' + E.esc(g.name) + '</b>' + (g.role ? '<br><span class="muted">' + (g.role === 'neg' ? 'neg. control' : 'pos. control') + '</span>' : '') + '</td><td rowspan="2">' + g.n + '</td>';
        row += '<td>' + E.esc(L[k]) + '</td><td>' + reps + '</td><td><b>' + F.num(st.mean) + '</b></td><td>' + F.num(st.sd) + '</td><td>' + F.num(st.sem) + '</td>' +
          '<td' + cvCls + '>' + (isFinite(st.cv) ? st.cv.toFixed(1) : '–') + '</td>' +
          '<td>' + (v ? fmtPm(v.sub, v.sub_sd, F.num) : '–') + '</td><td>' + (v ? fmtPm(v.fold, v.fold_sd, fmtFold(v.fold)) + '×' : '–') + '</td>' +
          '<td>' + E.esc(g.control || '–') + '</td>';
        if (j === 0 && showPct) {
          ['greenAny', 'redAny', 'double'].forEach(function (p) { row += '<td rowspan="2">' + fmtPm(g.pct[p].mean, g.pct[p].sd, function (x) { return x.toFixed(1); }) + '</td>'; });
        }
        if (j === 0) row += '<td rowspan="2" class="' + (g.flags.length ? 'flagcell' : '') + '">' + E.esc(g.flags.join('; ')) + '</td>';
        return row + '</tr>';
      }).join('');
    }).join('');
    $('grp-table').innerHTML = head + '<tbody>' + body + '</tbody>';
  }

  function groupsCSV() {
    var stats = groupStats(), L = state.labels, metric = state.grp.metric;
    var maxN = Math.max.apply(null, [1].concat(stats.map(function (g) { return g.n; })));
    var header = ['Group', 'Role', 'n', 'Channel', 'Metric'];
    for (var i = 1; i <= maxN; i++) header.push('Replicate ' + i, 'Replicate ' + i + ' value');
    header = header.concat(['Mean', 'SD', 'SEM', 'CV %', 'Control', 'Control value', 'Background-subtracted', 'Background-subtracted SD', 'Background-subtracted SEM',
      'Fold vs control', 'Fold SD', 'Fold SEM', '% ' + L.green + '+ mean', '% ' + L.green + '+ SD', '% ' + L.red + '+ mean', '% ' + L.red + '+ SD',
      '% double+ mean', '% double+ SD', 'Flags']);
    var rows = [];
    stats.forEach(function (g) {
      ['green', 'red'].forEach(function (k) {
        var st = g.ch[k], v = st.vs || {}, row = [g.name, g.role, g.n, L[k], R.METRICS[metric].label];
        for (var i = 0; i < maxN; i++) { var r = g.replicates[i]; row.push(r ? r.name : '', r ? r[k] : ''); }
        rows.push(row.concat([st.mean, st.sd, st.sem, st.cv, g.control, v.controlMean, v.sub, v.sub_sd, v.sub_sem, v.fold, v.fold_sd, v.fold_sem,
          g.pct.greenAny.mean, g.pct.greenAny.sd, g.pct.redAny.mean, g.pct.redAny.sd, g.pct.double.mean, g.pct.double.sd, g.flags.join(' | ')]));
      });
    });
    E.downloadCSV(header, rows, 'facs_groups_' + metric + '.csv');
  }

  // ================= rendering: comparison =================
  function compareFigures() {
    var cmp = state.comparison, inc = cmp.samples, L = state.labels, c = state.cmp;
    var role = c.channel;
    var axis = (role === 'green' || role === 'red') ? fluorAxis(role) : P.LIN_AXIS(state.channels[role]);
    var series;
    if (c.by === 'groups') {
      // One colour per group; replicates of a group drawn solid, dashed, dotted.
      var DASH = [null, [6, 4], [2, 3], [10, 3, 2, 3]], gi = 0;
      series = [];
      state.groups.forEach(function (g) {
        var mem = g.members.map(sampleById).filter(function (s) { return s && s.result && s.include; });
        if (!mem.length) return;
        var color = P.SERIES[gi++ % P.SERIES.length];
        mem.forEach(function (s, k) {
          series.push({ name: s.name, color: color, dash: DASH[k % DASH.length], col: channelData(s, role), mask: c.events === 'p1' ? s.result.masks.p1 : null });
        });
      });
    } else {
      series = inc.map(function (s, i) {
        return { name: s.name, color: P.SERIES[i % P.SERIES.length], col: channelData(s, role), mask: c.events === 'p1' ? s.result.masks.p1 : null };
      });
    }
    var figs = [{
      key: 'overlay', name: 'overlay_' + (L[role] || state.channels[role]), width: 760, height: Math.max(340, 80 + series.length * 18), // room for the legend
      draw: function (r) {
        return P.overlay(r, series, {
          title: (L[role] || state.channels[role]) + ' — ' + (c.events === 'p1' ? 'P1 events' : 'all events'), axis: axis, norm: c.norm,
          overlayFn: (role === 'green' || role === 'red') ? function (q, xs, ys, b) {
            // One line per distinct threshold in use (one per negative control).
            var seen = {}, list = [];
            inc.forEach(function (s) { var t = s.result.thresholds; if (!seen[t[role]]) { seen[t[role]] = true; list.push(t); } });
            list.sort(function (a, b) { return a[role] - b[role]; }).forEach(function (t, i) {
              var who = list.length > 1 ? ' (' + t.source.replace(/^.* of /, '') + ')' : '';
              // Staggered labels; all but the right-most line are labelled to the left of their line.
              P.drawThresholdX(q, xs, b, t[role], L[role] + '+' + who, 14 * i, i < list.length - 1);
            });
          } : null
        });
      }
    }, {
      key: 'bars', name: 'percent_positive', width: 760, height: 340,
      draw: function (r) {
        return P.stackedBars(r, cmp.rows.map(function (row) {
          return { name: row.name, neg: row.negative, green: row.greenOnly, red: row.redOnly, double: row.double };
        }), L, '% of P1 per class');
      }
    }];
    ['green', 'red'].forEach(function (k) {
      figs.push({
        key: 'med-' + k, name: 'median_' + L[k], width: 375, height: 320,
        draw: function (r) {
          return P.medianChart(r, cmp.rows.map(function (row) {
            return {
              name: row.name, value: k === 'green' ? row.medGreen : row.medRed, fold: k === 'green' ? row.fcGreen : row.fcRed,
              color: k === 'green' ? P.CLASS_COLORS[2] : P.CLASS_COLORS[3], isControl: row.role === 'neg'
            };
          }), 'Median ' + L[k] + ' (P1), fold vs control', L[k]);
        }
      });
    });
    return figs;
  }

  function renderCompare() {
    var cmp = state.comparison;
    var ok = cmp && cmp.rows.length >= 1;
    $('compare-empty').hidden = !!ok;
    $('compare').hidden = !ok;
    if (!ok) return;
    $('cmp-norm').value = state.cmp.norm;
    $('cmp-events').value = state.cmp.events;
    $('cmp-by').value = state.cmp.by;
    var box = $('cmp-figs');
    box.innerHTML = '';
    compareFigures().forEach(function (fig) {
      mountFigure(box, fig, function () {}, function (geom, p) {
        if (geom && geom.hits) {
          for (var i = 0; i < geom.hits.length; i++) {
            var h = geom.hits[i];
            if (p.x >= h.x && p.x <= h.x + h.w && p.y >= h.y && p.y <= h.y + h.h) {
              if (h.key) return h.row.name + ': ' + P.CLASS_NAMES(state.labels)[{ neg: 1, green: 2, red: 3, double: 4 }[h.key]] + ' ' + F.pct(h.row[h.key]);
              return h.row.name + ': median ' + F.num(h.row.value) + (isFinite(h.row.fold) ? ', ' + F.fold(h.row.fold) + ' control' : '');
            }
          }
          return '';
        }
        return defaultReadout(geom, p);
      });
    });
    renderCompareTable();
    $('cmp-text').innerHTML = C.describe(cmp).map(function (p) { return '<p>' + E.esc(p) + '</p>'; }).join('');
  }

  function cellText(key, v) {
    if (key === 'name' || key === 'control') return v;
    if (key === 'role') return key === 'role' ? ({ neg: 'neg. ctrl', pos: 'pos. ctrl' }[v] || '') : v;
    if (key === 'events' || key === 'p1' || key === 'qcFlags') return F.int(v);
    if (/^fc|^ref/.test(key)) return F.fold(v);
    if (/^med/.test(key)) return F.num(v);
    return isFinite(v) ? v.toFixed(1) : '–';
  }

  function sortedRows() {
    var rows = state.comparison.rows.slice(), k = state.cmp.sortKey, asc = state.cmp.sortAsc;
    if (k) rows.sort(function (a, b) {
      var x = a[k], y = b[k];
      if (typeof x === 'string') return asc ? x.localeCompare(y) : y.localeCompare(x);
      x = isFinite(x) ? x : -Infinity; y = isFinite(y) ? y : -Infinity;
      return asc ? x - y : y - x;
    });
    return rows;
  }

  function renderCompareTable() {
    var t = $('cmp-table'), L = state.labels;
    var cols = C.CSV_COLUMNS;
    var head = '<thead><tr>' + cols.map(function (c) {
      var cls = 'sortable' + (state.cmp.sortKey === c[0] ? ' sorted' + (state.cmp.sortAsc ? ' asc' : '') : '');
      return '<th class="' + cls + '" data-key="' + c[0] + '">' + E.esc(C.columnTitle(c[1], L)) + '</th>';
    }).join('') + '</tr></thead>';
    var body = '<tbody>' + sortedRows().map(function (r) {
      return '<tr>' + cols.map(function (c) { return '<td' + (c[0] === 'qcFlags' && r.flags.length ? ' title="' + E.esc(r.flags.join('\n')) + '"' : '') + '>' + E.esc(cellText(c[0], r[c[0]])) + '</td>'; }).join('') + '</tr>';
    }).join('') + '</tbody>';
    var groups = state.comparison.groups;
    if (groups.length) {
      body += '<tbody>' + groups.map(function (g) {
        var st = g.stat;
        function ms(f, fn) { return fn(st[f].mean) + ' ± ' + (isFinite(st[f].sd) ? fn(st[f].sd) : '–'); }
        var pct = function (x) { return x.toFixed(1); }, fold = function (x) { return x.toFixed(2); };
        var cells = { name: 'Mean ± SD: ' + g.key + ' (n=' + g.members.length + ')', greenAny: ms('greenAny', pct), redAny: ms('redAny', pct), double: ms('double', pct),
          medGreen: ms('medGreen', F.num), medRed: ms('medRed', F.num), fcGreen: ms('fcGreen', fold), fcRed: ms('fcRed', fold) };
        return '<tr>' + cols.map(function (c) { return '<td>' + E.esc(cells[c[0]] || '') + '</td>'; }).join('') + '</tr>';
      }).join('') + '</tbody>';
    }
    t.innerHTML = head + body;
    t.querySelectorAll('th.sortable').forEach(function (th) {
      th.addEventListener('click', function () {
        var k = th.getAttribute('data-key');
        if (state.cmp.sortKey === k) state.cmp.sortAsc = !state.cmp.sortAsc; else { state.cmp.sortKey = k; state.cmp.sortAsc = false; }
        renderCompareTable();
      });
    });
  }

  // ================= files & metadata =================
  function renderFiles() {
    var box = $('files');
    $('files-empty').hidden = state.samples.length > 0;
    box.innerHTML = '';
    state.samples.forEach(function (s) {
      var f = s.fcs, m = f.meta;
      var meta = [
        ['File', f.fileName], ['FCS version', f.version], ['Events ($TOT)', F.int(f.eventCount)], ['Channels ($PAR)', f.channels.length],
        ['Data', m.dataType + ', ' + m.byteOrder], ['Experiment', m.experiment], ['Specimen', m.specimen], ['Tube', m.tube],
        ['Date', m.date + ' ' + m.beginTime + '–' + m.endTime], ['Cytometer', m.cytometer + (m.cytometerSerial ? ' #' + m.cytometerSerial : '')],
        ['Software', m.software], ['Operator', m.operator], ['Threshold', m.threshold], ['Lasers', m.lasers.map(function (l) { return l.name; }).join(', ')],
        ['Spillover', m.spillover ? m.spillover.channels.join(', ') + (isIdentity(m.spillover.matrix) ? ' (identity — no compensation)' : ' (non-identity matrix)') : 'none']
      ].map(function (x) { return '<tr><th>' + E.esc(x[0]) + '</th><td style="text-align:left">' + E.esc(x[1] === undefined ? '' : x[1]) + '</td></tr>'; }).join('');
      var chans = f.channels.map(function (c, i) {
        var col = f.data[i];
        return '<tr><td>' + E.esc(c.name) + '</td><td>' + E.esc(c.label || '') + '</td><td>' + c.bits + '</td><td>' + F.int(c.range) + '</td><td>' + c.amplification.join(',') +
          '</td><td>' + (c.voltage === null ? '' : c.voltage) + '</td><td>' + (c.displayLog ? 'log' : 'lin') + '</td><td>' + F.num(S.mean(col)) + '</td></tr>';
      }).join('');
      var kw = Object.keys(f.keywords).sort().map(function (k) { return k + ' = ' + f.keywords[k]; }).join('\n');
      var card = el('div', { class: 'filecard', html:
        '<h3>' + E.esc(s.name) + '</h3><div class="tables"><table class="data"><tbody>' + meta + '</tbody></table>' +
        '<table class="data"><thead><tr><th>$PnN</th><th>$PnS</th><th>Bits</th><th>$PnR</th><th>$PnE</th><th>Voltage</th><th>Display</th><th>Mean</th></tr></thead><tbody>' + chans + '</tbody></table></div>' +
        (f.warnings.length ? '<p class="msg error">' + E.esc(f.warnings.join(' ')) + '</p>' : '') +
        '<details><summary>All ' + Object.keys(f.keywords).length + ' TEXT keywords</summary><pre>' + E.esc(kw) + '</pre></details>' });
      box.appendChild(card);
    });
  }
  function isIdentity(m) { for (var i = 0; i < m.length; i++) for (var j = 0; j < m.length; j++) if (m[i][j] !== (i === j ? 1 : 0)) return false; return true; }

  // ================= export =================
  function reportSections(samples, withComparison) {
    var sections = samples.filter(function (s) { return s.result; }).map(function (s) {
      return {
        title: s.name + (s.role === 'neg' ? ' — negative control' : s.role === 'pos' ? ' — positive control' : s.role === 'gate' ? ' — P1 gate reference' : ''),
        figures: sampleFigures(s),
        tables: [popTableHTML(s.result), infoTableHTML(s)].concat(validationHTML(s) ? ['<div><b>Check against FACSDiva</b>' + validationHTML(s) + '</div>'] : []),
        paragraphs: s.result.text.paragraphs, warn: s.result.text.warn
      };
    });
    if (withComparison && state.comparison && state.comparison.rows.length >= 2) {
      var cols = C.CSV_COLUMNS.filter(function (c) { return ['refGreen', 'refRed', 'p1', 'medGreenPos', 'medRedPos'].indexOf(c[0]) < 0; });
      var tbl = '<table><thead><tr>' + cols.map(function (c) { return '<th>' + E.esc(C.columnTitle(c[1], state.labels)) + '</th>'; }).join('') + '</tr></thead><tbody>' +
        state.comparison.rows.map(function (r) { return '<tr>' + cols.map(function (c) { return '<td>' + E.esc(cellText(c[0], r[c[0]])) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table>';
      sections.push({ title: 'Comparison', figures: compareFigures(), tables: [tbl], paragraphs: C.describe(state.comparison) });
    }
    return sections;
  }

  function reportTitle(samples) {
    var exp = samples.length ? samples[0].fcs.meta.experiment : '';
    return 'FACS report' + (exp ? ' — ' + exp : '');
  }
  function reportSubtitle() {
    return 'Generated ' + new Date().toLocaleString() + ' · ' + thresholdSummary() + (state.cellGate.enabled ? ' · FSC/SSC cell gate on' : '');
  }

  function printReport(samples, withComparison) {
    var html = E.reportHTML(reportTitle(samples), reportSubtitle(), reportSections(samples, withComparison));
    if (!E.openPrintable(html)) alert('The browser blocked the report window. Allow pop-ups for this page, or use “Download report (HTML)”.');
  }

  function bindExports() {
    $('btn-session').addEventListener('click', saveSession);
    $('btn-print').addEventListener('click', function () { printReport(included().length ? included() : ready(), true); });
    $('btn-report-html').addEventListener('click', function () {
      var s = included().length ? included() : ready();
      var html = E.reportHTML(reportTitle(s), reportSubtitle(), reportSections(s, true));
      E.download(new Blob([html], { type: 'text/html' }), E.safeName(reportTitle(s)) + '.html');
    });
    $('btn-csv-summary').addEventListener('click', function () {
      if (!state.comparison) return;
      var cols = C.CSV_COLUMNS;
      var rows = state.comparison.rows.map(function (r) { return cols.map(function (c) { return c[0] === 'qcFlags' ? r.flags.join(' | ') : r[c[0]]; }); });
      state.comparison.groups.forEach(function (g) {
        ['mean', 'sd'].forEach(function (w) {
          rows.push(cols.map(function (c) {
            if (c[0] === 'name') return g.key + ' (' + w + ', n=' + g.members.length + ')';
            return g.stat[c[0]] ? g.stat[c[0]][w] : '';
          }));
        });
      });
      E.downloadCSV(cols.map(function (c) { return C.columnTitle(c[1], state.labels).replace('QC flags', 'QC flags (text)'); }), rows, 'facs_summary.csv');
    });
    $('btn-csv-pops').addEventListener('click', function () {
      var rows = [];
      ready().forEach(function (s) {
        var r = s.result;
        r.populations.forEach(function (p) {
          rows.push([s.name, s.fcs.fileName, p.name, p.events, p.pctParent, p.pctTotal,
            p.name === 'All Events' ? r.means.fscAll : p.name === 'P1' ? r.means.fscP1 : '',
            p.name === 'All Events' ? r.means.sscAll : p.name === 'P1' ? r.means.sscP1 : '']);
        });
      });
      E.downloadCSV(['Sample', 'File', 'Population', '#Events', '%Parent', '%Total', 'FSC-A Mean', 'SSC-A Mean'], rows, 'facs_populations.csv');
    });
  }

  // ================= tabs & global render =================
  function switchTab(t) {
    state.tab = t;
    document.querySelectorAll('.tabs button').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-tab') === t); });
    document.querySelectorAll('.tab').forEach(function (d) { d.classList.toggle('active', d.id === 'tab-' + t); });
    if (t === 'compare') renderCompare();
    if (t === 'groups') renderGroups();
    if (t === 'lab') renderLab();
    if (t === 'files') renderFiles();
  }

  function renderAll(rebuild) {
    renderSampleList();
    renderSettings();
    renderReport(rebuild);
    if (state.tab === 'compare') renderCompare();
    if (state.tab === 'groups') renderGroups();
    if (state.tab === 'lab') renderLab();
    if (state.tab === 'files') renderFiles();
  }

  // ================= event wiring =================
  function bind() {
    var dz = $('dropzone');
    ['dragenter', 'dragover'].forEach(function (ev) { dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('over'); }); });
    ['dragleave', 'drop'].forEach(function (ev) { dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.remove('over'); }); });
    dz.addEventListener('drop', function (e) { addFiles(e.dataTransfer.files); });
    // Dropping outside the zone should not navigate away from the page.
    window.addEventListener('dragover', function (e) { e.preventDefault(); });
    window.addEventListener('drop', function (e) { e.preventDefault(); if (e.target !== dz && !dz.contains(e.target)) addFiles(e.dataTransfer.files); });
    // Bar charts fit their box: redraw them after the window size changes.
    var resizeTimer = null;
    window.addEventListener('resize', function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () { if (state.tab === 'groups') renderGroups(); if (state.tab === 'lab') renderLab(); }, 250);
    });
    $('sample-filter').addEventListener('input', function () { ui.filter = this.value.trim(); renderSampleList(); });
    $('file-input').addEventListener('change', function (e) { addFiles(e.target.files); e.target.value = ''; });

    document.querySelectorAll('.tabs button').forEach(function (b) { b.addEventListener('click', function () { switchTab(b.getAttribute('data-tab')); }); });
    $('report-select').addEventListener('change', function () { state.currentId = +this.value; renderSampleList(); renderSettings(); renderReport(true); });
    function step(d) {
      var i = state.samples.findIndex(function (s) { return s.id === state.currentId; });
      if (i < 0) return;
      state.currentId = state.samples[(i + d + state.samples.length) % state.samples.length].id;
      renderSampleList(); renderSettings(); renderReport(true);
    }
    $('btn-prev').addEventListener('click', function () { step(-1); });
    $('btn-next').addEventListener('click', function () { step(1); });

    $('ch-green').addEventListener('change', function () { state.channels.green = this.value; recompute(); fillChannelSelects(); renderAll(true); });
    $('ch-red').addEventListener('change', function () { state.channels.red = this.value; recompute(); fillChannelSelects(); renderAll(true); });
    $('name-green').addEventListener('input', function () { state.labels.green = this.value.trim() || 'Green'; recompute(); fillChannelSelects(); renderAll(true); });
    $('name-red').addEventListener('input', function () { state.labels.red = this.value.trim() || 'Red'; recompute(); fillChannelSelects(); renderAll(true); });

    document.querySelectorAll('input[name=thr-mode]').forEach(function (r) {
      r.addEventListener('change', function () {
        if (r.value === 'manual') { var cur = thresholdsFor(sampleById(state.currentId)); state.thr.green = cur.green; state.thr.red = cur.red; }
        state.thr.mode = r.value; liveUpdate(true);
      });
    });
    $('thr-pct').addEventListener('change', function () {
      var v = +this.value; if (v > 0 && v < 100) { state.thr.percentile = v; state.thr.mode = 'control'; liveUpdate(true); }
    });
    ['green', 'red'].forEach(function (k) {
      $('thr-' + k + '-slider').addEventListener('input', function () { setManualThreshold(k, fromSlider(+this.value)); liveUpdate(false); });
      $('thr-' + k + '-slider').addEventListener('change', function () { liveUpdate(true); });
      $('thr-' + k).addEventListener('change', function () { if (+this.value > 0) { setManualThreshold(k, +this.value); liveUpdate(true); } });
    });

    $('cell-on').addEventListener('change', function () { state.cellGate.enabled = this.checked; recompute(); renderAll(true); });
    ['fscMin', 'fscMax', 'sscMin', 'sscMax'].forEach(function (k) {
      $('cell-' + k).addEventListener('change', function () { if (isFinite(+this.value)) { state.cellGate[k] = +this.value; recompute(); renderAll(true); } });
    });
    $('btn-auto-all').addEventListener('click', function () { var ref = gateRef(); (ref ? [ref] : state.samples).forEach(autoP1); recompute(); renderAll(true); });

    $('cmp-channel').addEventListener('change', function () { state.cmp.channel = this.value; renderCompare(); });
    $('cmp-norm').addEventListener('change', function () { state.cmp.norm = this.value; renderCompare(); });
    $('cmp-events').addEventListener('change', function () { state.cmp.events = this.value; renderCompare(); });
    $('grp-metric').addEventListener('change', function () { state.grp.metric = this.value; renderGroups(); });
    $('grp-pct').addEventListener('change', function () { state.grp.showPct = this.checked; renderGroups(); });
    $('grp-bg').addEventListener('change', function () { state.grp.bg = this.value; renderGroups(); });
    [['ch-channel', 'channel'], ['ch-err', 'err'], ['ch-scale', 'scale'], ['ch-norm', 'norm']].forEach(function (p) {
      $(p[0]).addEventListener('change', function () { state.chart[p[1]] = this.value; renderGroups(); });
    });
    $('ch-ref').addEventListener('change', function () { state.chart.refId = +this.value; renderGroups(); });
    $('ch-dots').addEventListener('change', function () { state.chart.dots = this.checked; renderGroups(); });
    $('cmp-by').addEventListener('change', function () { state.cmp.by = this.value; renderCompare(); });
    $('btn-grp-suggest').addEventListener('click', function () {
      if (state.groups.length && !confirm('Replace all groups with the ones suggested from the tube names?')) return;
      state.groups = []; addToGroups(state.samples); renderGroups();
    });
    $('btn-grp-new').addEventListener('click', function () { state.groups.push({ id: nextGroupId++, name: 'New group ' + nextGroupId, members: [] }); renderGroupEditorKeepEmpty(); });
    $('btn-grp-csv').addEventListener('click', groupsCSV);
    $('ratio-err').addEventListener('change', function () { state.ratio.err = this.value; renderRatios(groupStats()); });
    $('ratio-bg').addEventListener('change', function () { state.ratio.bgSub = this.checked; renderRatios(groupStats()); });
    $('ratio-add').addEventListener('click', function () {
      var rows = state.ratio.rows, last = rows[rows.length - 1];
      rows.push(last ? { num: last.num, den: last.den, ch: last.ch } : { num: '', den: '', ch: 'green' });
      renderRatios(groupStats());
    });
    $('ratio-csv').addEventListener('click', ratiosCSV);
    $('lab-group').addEventListener('change', function () { state.lab.group = this.value; renderLab(); });
    [['lab-construct', 'construct'], ['lab-expected', 'expected'], ['lab-loc', 'loc']].forEach(function (p) {
      $(p[0]).addEventListener('change', function () { var lr = currentLabReport(); if (lr) { lr.info[p[1]] = this.value.trim(); renderLab(); } });
    });
    document.querySelectorAll('input[name=lab-mode]').forEach(function (r) { r.addEventListener('change', function () { state.lab.mode = r.value; renderLab(); }); });
    $('lab-cmp-channel').addEventListener('change', function () { state.lab.cmp.channel = this.value; renderLab(); });
    $('lab-cmp-norm').addEventListener('change', function () { state.lab.cmp.normalize = this.checked; renderLab(); });
    [1, 2, 3, 4].forEach(function (i) { $('lab-map-' + i).addEventListener('change', function () { state.lab.cmp.map[i] = this.value.trim(); renderLab(); }); });
    $('lab-map-rename').addEventListener('click', function () {
      var n = renameToConstructs();
      this.title = n + ' groups renamed';
      renderLab();
    });
    $('lab-copy').addEventListener('click', function () {
      var lr = currentLabReport(); if (!lr) return;
      var txt = LR.toText(lr.title, lr.rep), btn = this;
      function done() { btn.textContent = 'Copied'; setTimeout(function () { btn.textContent = 'Copy text'; }, 1500); }
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(done, function () { fallbackCopy(txt); done(); });
      else { fallbackCopy(txt); done(); }
    });
    $('lab-download').addEventListener('click', function () {
      var lr = currentLabReport(); if (!lr) return;
      var html = E.reportHTML(lr.title, reportSubtitle(), [{ title: 'Results', figures: lr.figs, paragraphs: lr.rep.results }, { title: 'Discussion', paragraphs: lr.rep.discussion }]);
      E.download(new Blob([html], { type: 'text/html' }), E.safeName(lr.fileName) + '.html');
    });
    bindExports();
  }
  // Clipboard API is unavailable on file:// in some browsers: copy through a hidden text area instead.
  function fallbackCopy(txt) {
    var ta = el('textarea'); ta.value = txt; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch (e) {}
    ta.remove();
  }
  // A new group starts empty; keep it until a sample is added (other re-renders drop empty groups).
  function renderGroupEditorKeepEmpty() { renderGroupEditor(); renderGroupTable(groupStats()); }

  bind();
  fillChannelSelects();
  renderAll(true);
  // For debugging from the console and for tests/browser-test.html.
  FACS.app = {
    state: state, addFiles: addFiles, groupStats: groupStats, sessionData: sessionData, rerender: function () { renderAll(true); },
    reportHTML: function () { var s = included(); return E.reportHTML(reportTitle(s), reportSubtitle(), reportSections(s, true)); }
  };
})();
