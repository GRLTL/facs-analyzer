/*
 * Control strains (endogenously tagged genes, one tube each) and instrument-settings checks.
 *   - matchStrain: recognise a control strain from its tube name or file name by gene + fluorophore,
 *     case-insensitive and independent of separators ("G2 #ENO2 mNG", "G2#ENO2 mSc", "G3-PDR5-MSC").
 *   - orderCheck: within a localization, is the measured fluorescence in the expected HIGH -> LOW order?
 *   - compareSettings: detector voltages and other acquisition settings that must match for intensities to be comparable.
 * No DOM, no drawing.
 */
var FACS = (typeof FACS !== 'undefined') ? FACS : {};

(function (FACS) {
  'use strict';
  var F = FACS.fmt;
  var K = {};

  // Control strains of the practical. Within each localization, rank 1 = highest expected fluorescence.
  // Edit this list to change the controls; SNQ2 is excluded on purpose (the strains did not work well).
  K.STRAINS = [
    { gene: 'PGK1', loc: 'cytoplasm', rank: 1 },
    { gene: 'ENO2', loc: 'cytoplasm', rank: 2 },
    { gene: 'CDC19', loc: 'cytoplasm', rank: 3 },
    { gene: 'SEM1', loc: 'nucleus', rank: 1 },
    { gene: 'MSN5', loc: 'nucleus', rank: 2 },
    { gene: 'PDR5', loc: 'plasma membrane', rank: 1 }
  ];
  // Fluorophore tokens -> channel role. mNG = mNeonGreen (488 nm, green); mSc = mScarlet (561 nm, red).
  K.FLUOR = { mng: { name: 'mNG', channel: 'green' }, msc: { name: 'mSc', channel: 'red' } };

  function tokens(s) { return String(s).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean); }

  // -> {gene, loc, rank, fluor: 'mNG'|'mSc', channel: 'green'|'red'} or null. Tries each name in turn.
  K.matchStrain = function (names) {
    for (var n = 0; n < names.length; n++) {
      var t = tokens(names[n]);
      var fl = null;
      t.forEach(function (x) { if (K.FLUOR[x]) fl = K.FLUOR[x]; });
      if (!fl) continue;
      for (var i = 0; i < K.STRAINS.length; i++) {
        if (t.indexOf(K.STRAINS[i].gene.toLowerCase()) >= 0) {
          var st = K.STRAINS[i];
          return { gene: st.gene, loc: st.loc, rank: st.rank, fluor: fl.name, channel: fl.channel };
        }
      }
    }
    return null;
  };

  K.LOC_ORDER = ['cytoplasm', 'nucleus', 'plasma membrane'];
  // Sort key for drawing controls: localization, then rank, then mNG before mSc.
  K.sortKey = function (st) { return K.LOC_ORDER.indexOf(st.loc) * 100 + st.rank * 10 + (st.fluor === 'mNG' ? 0 : 1); };

  // entries: [{name, strain, value}] (value = intensity in the strain's own channel).
  // Returns one result per localization × fluorophore with ≥ 2 strains: {loc, fluor, channel, list (expected order), ok, swaps}.
  K.orderCheck = function (entries) {
    var out = [];
    K.LOC_ORDER.forEach(function (loc) {
      ['mNG', 'mSc'].forEach(function (fl) {
        var list = entries.filter(function (e) { return e.strain.loc === loc && e.strain.fluor === fl && isFinite(e.value); })
          .sort(function (a, b) { return a.strain.rank - b.strain.rank; });
        if (list.length < 2) {
          if (list.length === 1) out.push({ loc: loc, fluor: fl, channel: list[0].strain.channel, list: list, ok: null, swaps: [] });
          return;
        }
        var swaps = [];
        for (var i = 0; i < list.length; i++) for (var j = i + 1; j < list.length; j++) {
          if (!(list[i].value > list[j].value)) swaps.push([list[i], list[j]]);
        }
        out.push({ loc: loc, fluor: fl, channel: list[0].strain.channel, list: list, ok: swaps.length === 0, swaps: swaps });
      });
    });
    return out;
  };

  K.describeOrder = function (checks, labels, metric) {
    return checks.map(function (c) {
      var L = labels[c.channel], vals = c.list.map(function (e) { return e.strain.gene + ' ' + F.num(e.value); });
      var head = cap(c.loc) + ', ' + c.fluor + ' (' + L + ' ' + metric + ')';
      if (c.ok === null) return head + ': ' + vals[0] + ' — only control for this localization, no order check.';
      if (c.ok) return head + ': ' + vals.join(' > ') + ' — matches the expected order (high to low).';
      return head + ': expected ' + c.list.map(function (e) { return e.strain.gene; }).join(' > ') + ', measured ' + vals.join(', ') +
        ' — NOT in the expected order (' + c.swaps.map(function (p) { return p[1].strain.gene + ' ≥ ' + p[0].strain.gene; }).join('; ') + ').';
    });
  };
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

  // ---------- acquisition settings ----------
  // Settings that change measured intensities. Channel voltages/gains are read for the given channel names.
  K.SETTING_KEYS = ['$CYT', 'CYTOMETER CONFIG NAME', 'THRESHOLD', 'WINDOW EXTENSION', 'FSC ASF', 'LASER1ASF', 'LASER2ASF', 'LASER3ASF',
    'LASER1DELAY', 'LASER2DELAY', 'LASER3DELAY', 'CST SETUP DATE', 'AUTOBS', 'APPLY COMPENSATION', 'SPILL', 'SPILLOVER'];

  K.settingsOf = function (fcs, channelNames) {
    var o = {};
    channelNames.forEach(function (n) {
      var c = fcs.channels.filter(function (x) { return x.name === n; })[0];
      if (!c) return;
      o[n + ' voltage ($PnV)'] = c.voltage === null || c.voltage === undefined ? '' : String(c.voltage);
      o[n + ' gain ($PnG)'] = c.gain === null || c.gain === undefined ? '' : String(c.gain);
    });
    K.SETTING_KEYS.forEach(function (k) { if (fcs.keywords[k] !== undefined) o[k] = String(fcs.keywords[k]).trim(); });
    return o;
  };

  // items: [{name, fcs}] -> {differences: [{key, values: [{value, names}]}], date span text}
  K.compareSettings = function (items, channelNames) {
    var all = items.map(function (it) { return { name: it.name, s: K.settingsOf(it.fcs, channelNames), fcs: it.fcs }; });
    var keys = {};
    all.forEach(function (a) { Object.keys(a.s).forEach(function (k) { keys[k] = true; }); });
    var diffs = [];
    Object.keys(keys).forEach(function (k) {
      var by = {};
      all.forEach(function (a) { var v = a.s[k] === undefined ? '(missing)' : a.s[k]; (by[v] = by[v] || []).push(a.name); });
      var vals = Object.keys(by);
      if (vals.length > 1) diffs.push({ key: k, values: vals.map(function (v) { return { value: v, names: by[v] }; }) });
    });
    var dates = {};
    all.forEach(function (a) { dates[a.fcs.meta.date] = true; });
    var times = all.map(function (a) { return a.fcs.meta.beginTime; }).filter(Boolean).sort();
    return { n: all.length, differences: diffs, dates: Object.keys(dates), first: times[0], last: times[times.length - 1], checked: Object.keys(keys).length };
  };

  K.describeSettings = function (cmp) {
    if (cmp.n < 2) return '';
    var when = cmp.dates.length === 1 ? 'all recorded on ' + cmp.dates[0] + ' (' + cmp.first + '–' + cmp.last + ')' : 'recorded on ' + cmp.dates.length + ' different days (' + cmp.dates.join(', ') + ')';
    if (!cmp.differences.length) return 'Instrument settings: the ' + cmp.n + ' files compared have identical detector voltages, gains and acquisition settings (' + cmp.checked + ' settings checked), ' + when + '.';
    return 'WARNING — instrument settings differ between the files compared, so their intensities are not directly comparable: ' +
      cmp.differences.map(function (d) { return d.key + ': ' + d.values.map(function (v) { return v.value + ' (' + (v.names.length > 3 ? v.names.length + ' files' : v.names.join(', ')) + ')'; }).join(' vs '); }).join('; ') + '. Files ' + when + '.';
  };

  FACS.controls = K;
})(FACS);
