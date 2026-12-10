// Run with JavaScriptCore:  jsc js/fcs-parser.js tests/parse-report.js -- file1.fcs file2.fcs ...
// Prints channels, metadata and per-channel summary statistics for each file.
/* global FACS, readFile, print, scriptArgs, arguments */
var files = (typeof scriptArgs !== 'undefined') ? scriptArgs : arguments;

function fmt(x) { return (Math.abs(x) >= 1000 || x === 0) ? Math.round(x).toString() : x.toPrecision(4); }

for (var f = 0; f < files.length; f++) {
  var path = files[f];
  var name = path.split('/').pop();
  print('==================================================================');
  print('FILE: ' + name);
  var fcs;
  try {
    var u8 = readFile(path, 'binary');
    fcs = FACS.parseFCS(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.length), name);
  } catch (e) {
    print('  ERROR: ' + e.message);
    continue;
  }
  var m = fcs.meta;
  print('  Version ' + fcs.version + ', ' + m.dataType + ' (' + m.byteOrder + '), ' + fcs.eventCount + ' events, ' + fcs.channels.length + ' channels');
  print('  Experiment: ' + m.experiment + ' | Specimen: ' + m.specimen + ' | Tube: ' + m.tube);
  print('  Date: ' + m.date + '  ' + m.beginTime + '–' + m.endTime + ' | Cytometer: ' + m.cytometer + ' ' + m.cytometerSerial + ' | ' + m.software);
  print('  Settings: ' + m.settings + ' | Threshold: ' + m.threshold + ' | Window ext: ' + (m.fluidics && m.fluidics.windowExtension) + ' | Operator: ' + m.operator + ' | Export time: ' + m.exportTime);
  print('  Lasers: ' + m.lasers.map(function (l) { return l.name + ' (delay ' + l.delay + ', ASF ' + l.asf + ')'; }).join('; '));
  print('  Spillover: ' + (m.spillover ? m.spillover.channels.join(',') + ' ' + JSON.stringify(m.spillover.matrix) : 'none'));
  if (fcs.warnings.length) print('  Warnings: ' + fcs.warnings.join(' | '));
  print('  Channel        $PnS        bits  $PnR      $PnE    $PnV   display  min        max        mean       median   #at-max');
  fcs.channels.forEach(function (ch, i) {
    var col = fcs.data[i];
    var mn = Infinity, mx = -Infinity, s = 0;
    for (var j = 0; j < col.length; j++) { var v = col[j]; if (v < mn) mn = v; if (v > mx) mx = v; s += v; }
    var sorted = Float64Array.from(col).sort();
    var atMax = 0; for (j = 0; j < col.length; j++) if (col[j] >= ch.range - 1) atMax++;
    function pad(x, n) { x = String(x); while (x.length < n) x += ' '; return x; }
    print('  ' + pad(ch.name, 14) + ' ' + pad(ch.label || '-', 11) + ' ' + pad(ch.bits, 5) + ' ' + pad(ch.range, 9) + ' ' +
      pad(ch.amplification.join(','), 7) + ' ' + pad(ch.voltage === null ? '-' : ch.voltage, 6) + ' ' + pad(ch.displayLog ? 'LOG' : 'LIN', 8) + ' ' +
      pad(fmt(mn), 10) + ' ' + pad(fmt(mx), 10) + ' ' + pad(fmt(s / col.length), 10) + ' ' + pad(fmt(sorted[col.length >> 1]), 8) + ' ' + atMax);
  });
  print('  First event: ' + fcs.channels.map(function (ch, i) { return ch.name + '=' + fcs.data[i][0].toFixed(2); }).join(' '));
  if (f === 0) {
    print('  --- All TEXT keywords (first file) ---');
    Object.keys(fcs.keywords).sort().forEach(function (k) {
      if (/^\$P\d+[A-Z]$|^P\d+(DISPLAY|BS|MS)$/.test(k)) return; // per-channel keywords shown in the table above
      print('    ' + k + ' = ' + fcs.keywords[k]);
    });
  }
}
