// jsc js/fcs-parser.js js/stats.js js/gating.js tests/gating-check.js -- files...
// Prints the automatic P1 gate and the debris / saturation picture for each file.
/* global FACS, readFile, print, scriptArgs */
var G = FACS.gating, S = FACS.stats;
var files = (typeof scriptArgs !== "undefined") ? scriptArgs : arguments;
Array.prototype.slice.call(files).forEach(function (path) {
  var u8 = readFile(path, 'binary');
  var fcs = FACS.parseFCS(u8.buffer, path.split('/').pop());
  var ch = G.resolveChannels(fcs, G.DEFAULT_CHANNELS);
  var d = fcs.data, n = fcs.eventCount;
  var gate = G.autoP1(d[ch.ssw], null);
  var p1 = G.rangeMask(d[ch.ssw], gate.lo, gate.hi, null);
  var np1 = S.count(p1);
  var low = 0; for (var i = 0; i < n; i++) if (d[ch.fsc][i] < 15000 || d[ch.ssc][i] < 5000) low++;
  print(fcs.meta.tube + ': n=' + n + ' P1 SSC-W ' + gate.lo + '–' + gate.hi + ' (peak ' + gate.peak + ') -> ' + np1 +
    ' (' + (100 * np1 / n).toFixed(1) + '%), FSC-A mean all ' + S.mean(d[ch.fsc]).toFixed(0) + ' / P1 ' + S.mean(d[ch.fsc], p1).toFixed(0) +
    ', SSC-A mean all ' + S.mean(d[ch.ssc]).toFixed(0) + ' / P1 ' + S.mean(d[ch.ssc], p1).toFixed(0) +
    ' | low FSC/SSC ' + (100 * low / n).toFixed(1) + '%' +
    ' | 488 p99 ' + S.quantile(d[ch.green], p1, 0.99).toFixed(0) + ', 561 p99 ' + S.quantile(d[ch.red], p1, 0.99).toFixed(0));
});
