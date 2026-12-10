/*
 * FCS 2.0 / 3.0 / 3.1 parser (pure JavaScript, no dependencies).
 *
 * Usage:  const fcs = FACS.parseFCS(arrayBuffer, fileName);
 * Returns {fileName, version, keywords, channels, meta, data, eventCount, warnings}
 *   data[i] is a Float64Array with the scaled values of channel i (column-major).
 * Throws FACS.FCSError with a human-readable reason when the file cannot be read.
 *
 * Loaded as a classic <script> (works from file://) and in JavaScriptCore for tests.
 */
var FACS = (typeof FACS !== 'undefined') ? FACS : {};

(function (FACS) {
  'use strict';

  function FCSError(message) {
    this.name = 'FCSError';
    this.message = message;
    this.stack = (new Error(message)).stack;
  }
  FCSError.prototype = Object.create(Error.prototype);
  FCSError.prototype.constructor = FCSError;
  FACS.FCSError = FCSError;

  function asciiSlice(bytes, start, end) {
    // end is exclusive; latin1 decoding keeps byte values intact (µ, ° etc. in FACSDiva text).
    var s = '';
    var CHUNK = 8192;
    for (var i = start; i < end; i += CHUNK) {
      s += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(end, i + CHUNK)));
    }
    return s;
  }

  function utf8OrLatin1(str) {
    // FCS 3.1 allows UTF-8 in keyword values. Try to decode; fall back to the raw latin1 text.
    if (!/[\x80-\xff]/.test(str)) return str;
    try { return decodeURIComponent(escape(str)); } catch (e) { return str; }
  }

  function parseHeader(bytes) {
    if (bytes.length < 58) throw new FCSError('File is too short to be an FCS file (' + bytes.length + ' bytes).');
    var head = asciiSlice(bytes, 0, 58);
    var version = head.substring(0, 6);
    if (!/^FCS[23]\.\d$/.test(version)) {
      throw new FCSError('Not an FCS file: the file does not start with "FCS2.0", "FCS3.0" or "FCS3.1" (found "' +
        head.substring(0, 6).replace(/[^\x20-\x7e]/g, '?') + '").');
    }
    function num(a, b) {
      var t = head.substring(a, b).trim();
      return t === '' ? 0 : parseInt(t, 10);
    }
    return {
      version: version,
      textStart: num(10, 18), textEnd: num(18, 26),
      dataStart: num(26, 34), dataEnd: num(34, 42),
      analysisStart: num(42, 50), analysisEnd: num(50, 58)
    };
  }

  // Parse a TEXT segment. The first character is the delimiter; a doubled delimiter is an escaped literal.
  function parseText(raw, warnings) {
    var kw = {};
    if (raw.length < 2) return kw;
    var delim = raw.charAt(0);
    var tokens = [];
    var cur = '';
    var i = 1;
    while (i < raw.length) {
      var c = raw.charAt(i);
      if (c === delim) {
        if (raw.charAt(i + 1) === delim && i + 1 < raw.length - 1) {
          cur += delim; i += 2; continue;
        }
        tokens.push(cur); cur = ''; i++;
        continue;
      }
      cur += c; i++;
    }
    if (cur.length && cur.trim().length) tokens.push(cur); // missing trailing delimiter (seen in some exports)
    if (tokens.length % 2 !== 0) {
      warnings.push('TEXT segment has an odd number of fields; the last keyword "' + tokens[tokens.length - 1] + '" was ignored.');
      tokens.pop();
    }
    for (var k = 0; k < tokens.length; k += 2) {
      var key = tokens[k].trim().toUpperCase();
      kw[key] = utf8OrLatin1(tokens[k + 1]);
    }
    return kw;
  }

  function intKw(kw, key, required) {
    var v = kw[key];
    if (v === undefined || String(v).trim() === '') {
      if (required) throw new FCSError('Required keyword ' + key + ' is missing from the TEXT segment.');
      return null;
    }
    var n = parseInt(String(v).trim(), 10);
    if (isNaN(n)) throw new FCSError('Keyword ' + key + ' should be a number but is "' + v + '".');
    return n;
  }

  function floatKw(kw, key) {
    var v = kw[key];
    if (v === undefined) return null;
    var n = parseFloat(String(v).replace(',', '.'));
    return isNaN(n) ? null : n;
  }

  function parseSpillover(str) {
    // "n,ch1,...,chn,v11,v12,...,vnn"
    if (!str) return null;
    var p = String(str).split(',').map(function (s) { return s.trim(); });
    var n = parseInt(p[0], 10);
    if (!(n > 0) || p.length < 1 + n + n * n) return null;
    var names = p.slice(1, 1 + n);
    var m = [];
    for (var r = 0; r < n; r++) {
      var row = [];
      for (var c = 0; c < n; c++) row.push(parseFloat(p[1 + n + r * n + c]));
      m.push(row);
    }
    return { channels: names, matrix: m };
  }

  function parseFCS(buffer, fileName) {
    var bytes = new Uint8Array(buffer);
    var warnings = [];
    var hdr = parseHeader(bytes);

    if (hdr.textStart <= 0 || hdr.textEnd <= hdr.textStart || hdr.textEnd >= bytes.length) {
      throw new FCSError('HEADER gives an invalid TEXT segment position (' + hdr.textStart + '–' + hdr.textEnd +
        ') for a file of ' + bytes.length + ' bytes. The file may be truncated.');
    }
    var kw = parseText(asciiSlice(bytes, hdr.textStart, hdr.textEnd + 1), warnings);

    // Supplemental TEXT (FCS 3.x)
    var sts = intKw(kw, '$BEGINSTEXT'), ste = intKw(kw, '$ENDSTEXT');
    if (sts && ste && ste > sts && ste < bytes.length && sts !== hdr.textStart) {
      var extra = parseText(asciiSlice(bytes, sts, ste + 1), warnings);
      for (var k in extra) if (!(k in kw)) kw[k] = extra[k];
    }

    var nPar = intKw(kw, '$PAR', true);
    var nTot = intKw(kw, '$TOT', hdr.version !== 'FCS2.0');
    var mode = (kw['$MODE'] || 'L').trim().toUpperCase();
    if (mode !== 'L') throw new FCSError('$MODE is "' + mode + '". Only list-mode (L) data can be read; histogram/correlated modes are obsolete.');

    var dataType = (kw['$DATATYPE'] || '').trim().toUpperCase();
    if (['I', 'F', 'D'].indexOf(dataType) < 0) {
      throw new FCSError('$DATATYPE "' + dataType + '" is not supported (only I = integer, F = float, D = double). ' +
        (dataType === 'A' ? 'ASCII data is very rare; please re-export as float.' : ''));
    }

    var byteOrd = (kw['$BYTEORD'] || '').replace(/\s/g, '');
    var little;
    if (/^1(,2(,3(,4(,5,6,7,8)?)?)?)?$/.test(byteOrd)) little = true;
    else if (/^(8,7,6,5,)?(4,)?(3,)?2,1$/.test(byteOrd) || byteOrd === '4,3,2,1') little = false;
    else throw new FCSError('$BYTEORD "' + byteOrd + '" (mixed byte order) is not supported.');

    // Data segment location: HEADER, or $BEGINDATA/$ENDDATA when the HEADER fields are 0 (files > 99 MB).
    var dStart = hdr.dataStart, dEnd = hdr.dataEnd;
    if (dStart === 0 || dEnd === 0) {
      dStart = intKw(kw, '$BEGINDATA', true);
      dEnd = intKw(kw, '$ENDDATA', true);
    } else {
      var kbd = intKw(kw, '$BEGINDATA'), ked = intKw(kw, '$ENDDATA');
      if (kbd && ked && (kbd !== dStart || ked !== dEnd)) {
        warnings.push('DATA offsets in HEADER (' + dStart + '–' + dEnd + ') and TEXT (' + kbd + '–' + ked + ') differ; using HEADER.');
      }
    }

    // Channels
    var channels = [];
    var bitsPer = [];
    for (var i = 1; i <= nPar; i++) {
      var name = kw['$P' + i + 'N'];
      if (name === undefined) throw new FCSError('Channel ' + i + ' has no name ($P' + i + 'N missing).');
      var bits = intKw(kw, '$P' + i + 'B', true);
      var range = floatKw(kw, '$P' + i + 'R');
      var ampl = (kw['$P' + i + 'E'] || '0,0').split(',').map(function (s) { return parseFloat(s); });
      var f1 = ampl[0] || 0, f2 = ampl[1] || 0;
      if (f1 > 0 && f2 === 0) f2 = 1; // FCS 3.0 spec: treat 0 offset as 1 for log amplification
      if (dataType !== 'I' && f1 > 0) {
        warnings.push('Channel ' + name + ': $P' + i + 'E=' + kw['$P' + i + 'E'] + ' is ignored for floating-point data.');
        f1 = 0; f2 = 0;
      }
      channels.push({
        index: i - 1,
        name: name.trim(),
        label: (kw['$P' + i + 'S'] || '').trim(),          // $PnS: user-defined stain/protein name
        bits: bits,
        range: range,
        amplification: [f1, f2],                           // $PnE: decades, offset (0,0 = linear)
        gain: floatKw(kw, '$P' + i + 'G'),
        voltage: floatKw(kw, '$P' + i + 'V'),              // PMT voltage
        displayLog: (kw['P' + i + 'DISPLAY'] || '').trim().toUpperCase() === 'LOG', // FACSDiva display hint
        detector: (kw['$P' + i + 'D'] || '').trim()
      });
      bitsPer.push(bits);
    }

    // Check event size against DATA segment length.
    var bytesPerEvent = 0;
    for (i = 0; i < nPar; i++) {
      var b = bitsPer[i];
      if (dataType === 'F' && b !== 32) throw new FCSError('$DATATYPE F needs 32 bits per channel, but $P' + (i + 1) + 'B = ' + b + '.');
      if (dataType === 'D' && b !== 64) throw new FCSError('$DATATYPE D needs 64 bits per channel, but $P' + (i + 1) + 'B = ' + b + '.');
      if (dataType === 'I' && [8, 16, 32].indexOf(b) < 0) throw new FCSError('Integer channels with ' + b + ' bits are not supported (only 8/16/32).');
      bytesPerEvent += b / 8;
    }
    var dataLen = dEnd - dStart + 1;
    if (dStart <= 0 || dEnd >= bytes.length + 1) {
      throw new FCSError('DATA segment (' + dStart + '–' + dEnd + ') lies outside the file (' + bytes.length + ' bytes). The file is probably truncated.');
    }
    if (dEnd >= bytes.length) {
      dEnd = bytes.length - 1; dataLen = dEnd - dStart + 1;
      warnings.push('DATA segment end is past the end of file; clipped.');
    }
    var fitEvents = Math.floor(dataLen / bytesPerEvent);
    if (nTot === null) nTot = fitEvents;
    if (fitEvents < nTot) {
      throw new FCSError('$TOT says ' + nTot + ' events, but the DATA segment only holds ' + fitEvents +
        ' (' + dataLen + ' bytes / ' + bytesPerEvent + ' bytes per event). The file is probably truncated.');
    }
    if (dataLen - nTot * bytesPerEvent > bytesPerEvent) {
      warnings.push('DATA segment is ' + (dataLen - nTot * bytesPerEvent) + ' bytes longer than $TOT × event size; extra bytes ignored.');
    }

    // Read values (column-major output).
    var view = new DataView(buffer instanceof ArrayBuffer ? buffer : bytes.buffer, bytes.byteOffset);
    var data = [];
    for (i = 0; i < nPar; i++) data.push(new Float64Array(nTot));
    var off = dStart;
    var masks = channels.map(function (ch) {
      if (dataType !== 'I' || !ch.range) return 0;
      // Integer values are masked to the smallest power of 2 >= $PnR (spec: unused high bits must be ignored).
      var m = 1; while (m < ch.range) m *= 2;
      return m - 1;
    });
    for (var e = 0; e < nTot; e++) {
      for (i = 0; i < nPar; i++) {
        var v;
        if (dataType === 'F') { v = view.getFloat32(off, little); off += 4; }
        else if (dataType === 'D') { v = view.getFloat64(off, little); off += 8; }
        else {
          var nb = bitsPer[i];
          if (nb === 8) { v = view.getUint8(off); off += 1; }
          else if (nb === 16) { v = view.getUint16(off, little); off += 2; }
          else { v = view.getUint32(off, little); off += 4; }
          if (masks[i]) v = v & masks[i];
        }
        data[i][e] = v;
      }
    }

    // Scaling for integer data: log amplification ($PnE) and gain ($PnG).
    if (dataType === 'I') {
      channels.forEach(function (ch, ci) {
        var col = data[ci];
        var f1 = ch.amplification[0], f2 = ch.amplification[1];
        if (f1 > 0) {
          var R = ch.range;
          for (var j = 0; j < col.length; j++) col[j] = f2 * Math.pow(10, f1 * col[j] / R);
          ch.scale = 'log';
        } else if (ch.gain && ch.gain !== 1) {
          for (var j2 = 0; j2 < col.length; j2++) col[j2] = col[j2] / ch.gain;
          ch.scale = 'linear (÷ gain ' + ch.gain + ')';
        } else ch.scale = 'linear';
      });
    } else {
      channels.forEach(function (ch) { ch.scale = 'linear (float)'; });
    }

    // Time channel: convert to seconds with $TIMESTEP when present.
    var timestep = floatKw(kw, '$TIMESTEP');
    channels.forEach(function (ch) {
      if (/^time$/i.test(ch.name)) { ch.isTime = true; ch.timestep = timestep; }
    });

    var spill = parseSpillover(kw['$SPILLOVER'] || kw['SPILL'] || kw['SPILLOVER']);

    function pick() { for (var a = 0; a < arguments.length; a++) { var v = kw[arguments[a]]; if (v !== undefined && String(v).trim() !== '') return String(v).trim(); } return ''; }
    var meta = {
      experiment: pick('EXPERIMENT NAME', '$PROJ'),
      specimen: pick('$SRC', 'SPECIMEN NAME'),
      tube: pick('TUBE NAME', '$SMNO'),
      sampleId: pick('$SMNO'),
      date: pick('$DATE'),
      beginTime: pick('$BTIM'),
      endTime: pick('$ETIM'),
      cytometer: pick('$CYT'),
      cytometerSerial: pick('$CYTSN', 'CYTNUM'),
      software: pick('CREATOR', 'APPLICATION'),
      operator: pick('EXPORT USER NAME', '$OP'),
      exportTime: pick('EXPORT TIME'),
      settings: pick('SETTINGS'),
      fluidics: pick('FSC ASF', 'WINDOW EXTENSION') ? { asf: pick('FSC ASF'), windowExtension: pick('WINDOW EXTENSION') } : null,
      threshold: pick('THRESHOLD'),
      lostEvents: pick('$LOST'),
      abortedEvents: pick('$ABRT'),
      lasers: (function () {
        var out = [];
        for (var l = 1; l <= 8; l++) {
          var n = pick('LASER' + l + 'NAME');
          if (n) out.push({ name: n, delay: pick('LASER' + l + 'DELAY'), asf: pick('LASER' + l + 'ASF') });
        }
        return out;
      })(),
      spillover: spill,
      dataType: dataType,
      byteOrder: little ? 'little-endian' : 'big-endian'
    };

    return {
      fileName: fileName || '',
      version: hdr.version,
      header: hdr,
      keywords: kw,
      channels: channels,
      meta: meta,
      data: data,
      eventCount: nTot,
      warnings: warnings
    };
  }

  FACS.parseFCS = parseFCS;
  FACS._parseText = parseText; // exposed for tests
})(FACS);
