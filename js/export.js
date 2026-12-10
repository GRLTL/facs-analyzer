/*
 * Downloads: figures (PNG / SVG), CSV tables and the printable HTML report.
 * A "figure" is {name, width, height, draw(renderer)} so the same drawing code produces every format.
 */
var FACS = (typeof FACS !== 'undefined') ? FACS : {};

(function (FACS) {
  'use strict';
  var P = FACS.plots;
  var E = {};

  E.safeName = function (s) { return String(s).replace(/[^A-Za-z0-9._#+-]+/g, '_').replace(/^_+|_+$/g, ''); };

  E.download = function (blob, fileName) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  };

  E.figureCanvas = function (fig, scale) {
    var c = document.createElement('canvas');
    fig.draw(new P.CanvasRenderer(c, fig.width, fig.height, scale || 3));
    return c;
  };

  E.figurePNG = function (fig) {
    E.figureCanvas(fig, 3).toBlob(function (b) { E.download(b, E.safeName(fig.name) + '.png'); }, 'image/png');
  };

  E.figureSVGString = function (fig) {
    var r = new P.SvgRenderer(fig.width, fig.height);
    fig.draw(r);
    return r.toString();
  };

  E.figureSVG = function (fig) {
    E.download(new Blob([E.figureSVGString(fig)], { type: 'image/svg+xml' }), E.safeName(fig.name) + '.svg');
  };

  E.figureDataURL = function (fig) { return E.figureCanvas(fig, 2).toDataURL('image/png'); };

  // ---------- CSV ----------
  function csvCell(v) {
    if (v === null || v === undefined || (typeof v === 'number' && !isFinite(v))) return '';
    if (typeof v === 'number') return String(Math.round(v * 1000) / 1000);
    var s = String(v);
    return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  E.toCSV = function (header, rows) {
    return [header.map(csvCell).join(',')].concat(rows.map(function (r) { return r.map(csvCell).join(','); })).join('\r\n') + '\r\n';
  };
  E.downloadCSV = function (header, rows, fileName) {
    // BOM so Excel opens UTF-8 (µ, ±, ×) correctly.
    E.download(new Blob(['﻿' + E.toCSV(header, rows)], { type: 'text/csv;charset=utf-8' }), fileName);
  };

  // ---------- printable report ----------
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  E.esc = esc;

  // sections: [{title, figures:[fig], tables:[html], paragraphs:[text], warn:[indexes of paragraphs to highlight]}]
  E.reportHTML = function (title, subtitle, sections) {
    var css = [
      'body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;color:#1f1f1d;background:#fff;margin:24px;font-size:12px;line-height:1.45}',
      'h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:0 0 8px;padding-top:4px;border-top:2px solid #1f1f1d}',
      '.sub{color:#5f5e5a;margin-bottom:16px}',
      'section{page-break-after:always;break-after:page;margin-bottom:28px}section:last-child{page-break-after:auto;break-after:auto}',
      '.figs{display:flex;flex-wrap:wrap;gap:6px}.figs img{border:1px solid #e3e2de}',
      '.tables{display:flex;flex-wrap:wrap;gap:16px;margin:8px 0;align-items:flex-start}',
      'table{border-collapse:collapse;font-size:11px}th,td{border:1px solid #d6d5d0;padding:3px 7px;text-align:right}th:first-child,td:first-child{text-align:left}th{background:#f4f3ef}',
      'p{margin:4px 0;max-width:900px}.flag{color:#a3330c}.flagcell{color:#a3330c;font-weight:600}',
      '@page{size:A4 landscape;margin:12mm}@media print{body{margin:0}}'
    ].join('\n');
    var html = ['<!doctype html><html><head><meta charset="utf-8"><title>' + esc(title) + '</title><style>' + css + '</style></head><body>',
      '<h1>' + esc(title) + '</h1><div class="sub">' + esc(subtitle) + '</div>'];
    sections.forEach(function (s) {
      html.push('<section><h2>' + esc(s.title) + '</h2>');
      if (s.figures && s.figures.length) {
        html.push('<div class="figs">');
        s.figures.forEach(function (f) {
          html.push('<img alt="' + esc(f.name) + '" width="' + f.width + '" height="' + f.height + '" src="' + E.figureDataURL(f) + '">');
        });
        html.push('</div>');
      }
      if (s.tables && s.tables.length) html.push('<div class="tables">' + s.tables.join('') + '</div>');
      (s.paragraphs || []).forEach(function (p, i) { html.push('<p' + ((s.warn || []).indexOf(i) >= 0 ? ' class="flag"' : '') + '>' + esc(p) + '</p>'); });
      html.push('</section>');
    });
    html.push('</body></html>');
    return html.join('\n');
  };

  E.openPrintable = function (html) {
    var w = window.open('', '_blank');
    if (!w) return false;
    w.document.open(); w.document.write(html); w.document.close();
    setTimeout(function () { w.focus(); w.print(); }, 400);
    return true;
  };

  FACS.exporter = E;
})(FACS);
