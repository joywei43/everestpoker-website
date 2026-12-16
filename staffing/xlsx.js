// Small .xlsx reader and writer for the staffing planner, with no outside library.
// readXlsx(bytes) → rows of the first sheet as text (dates as YYYY-MM-DD). Unzips with the browser's DecompressionStream.
// writeXlsx(sheets) → bytes of a workbook (stored zip, inline strings, styles for a schedule).

// ---------- zip ----------
const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
async function inflateRaw(data) {
  const ds = new DecompressionStream('deflate-raw');
  const out = new Response(new Blob([data]).stream().pipeThrough(ds));
  return new Uint8Array(await out.arrayBuffer());
}
async function unzip(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let e = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (u32(b, i) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('This is not an .xlsx file (save it as Excel Workbook .xlsx).');
  const n = u16(b, e + 10); let p = u32(b, e + 16);
  const files = new Map(), dec = new TextDecoder();
  for (let k = 0; k < n; k++) {
    if (u32(b, p) !== 0x02014b50) throw new Error('The file is damaged.');
    const method = u16(b, p + 10), csize = u32(b, p + 20), nl = u16(b, p + 28), xl = u16(b, p + 30), cl = u16(b, p + 32), lo = u32(b, p + 42);
    const name = dec.decode(b.subarray(p + 46, p + 46 + nl));
    files.set(name, { method, csize, lo });
    p += 46 + nl + xl + cl;
  }
  return {
    has: (name) => files.has(name),
    async text(name) {
      const f = files.get(name); if (!f) return null;
      const start = f.lo + 30 + u16(b, f.lo + 26) + u16(b, f.lo + 28), raw = b.subarray(start, start + f.csize);
      if (f.method === 0) return dec.decode(raw);
      if (f.method === 8) return dec.decode(await inflateRaw(raw));
      throw new Error('Unsupported compression in the file.');
    },
  };
}

// ---------- read ----------
const unesc = (s) => String(s).replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (m, x) => ({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[x.toLowerCase()] ?? String.fromCodePoint(x[1].toLowerCase() === 'x' ? parseInt(x.slice(2), 16) : +x.slice(1))));
const attr = (s, name) => { const m = String(s).match(new RegExp('\\b' + name + '="([^"]*)"')); return m ? unesc(m[1]) : null; };
const textOf = (xml) => [...String(xml).replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) => unesc(m[1])).join('');
const colIndex = (ref) => { const m = String(ref).match(/^([A-Z]+)/); if (!m) return -1; let n = 0; for (const c of m[1]) n = n * 26 + c.charCodeAt(0) - 64; return n - 1; };
// A number format shows a date when it is a built-in date format or its code has day / month / year parts.
const DATE_IDS = new Set([14, 15, 16, 17, 22, 27, 28, 29, 30, 31, 34, 35, 36, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
export const isDateFormat = (id, code) => DATE_IDS.has(+id) || (code != null && /[dy]/i.test(String(code).replace(/"[^"]*"|\[[^\]]*\]|\\./g, '')));
export const serialToDay = (v, d1904) => new Date(Date.UTC(d1904 ? 1904 : 1899, d1904 ? 0 : 11, d1904 ? 1 : 30) + Math.round(+v) * 864e5).toISOString().slice(0, 10);

export async function readXlsx(bytes) {
  const z = await unzip(bytes);
  const wb = await z.text('xl/workbook.xml');
  if (!wb) throw new Error('This is not an Excel workbook.');
  const d1904 = /date1904="(1|true)"/.test(wb);
  const first = (wb.match(/<sheet\b[^>]*>/) || [''])[0], rid = attr(first, 'r:id');
  const rels = (await z.text('xl/_rels/workbook.xml.rels')) || '';
  let target = null;
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) if (attr(m[0], 'Id') === rid) target = attr(m[0], 'Target');
  const path = target ? (target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '')) : 'xl/worksheets/sheet1.xml';
  const shared = [...String((await z.text('xl/sharedStrings.xml')) || '').matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]));
  const styles = String((await z.text('xl/styles.xml')) || '');
  const fmts = new Map([...styles.matchAll(/<numFmt\b[^>]*>/g)].map((m) => [+attr(m[0], 'numFmtId'), attr(m[0], 'formatCode')]));
  const xfs = ((styles.match(/<cellXfs\b[\s\S]*?<\/cellXfs>/) || [''])[0].match(/<xf\b[^>]*>/g) || []).map((x) => { const id = +(attr(x, 'numFmtId') || 0); return isDateFormat(id, fmts.get(id)); });
  const sheet = await z.text(path);
  if (!sheet) throw new Error('The first sheet of the workbook is empty.');
  const rows = []; let rn = 0;
  for (const rm of sheet.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    rn = +(attr(rm[1], 'r') || rn + 1);
    const row = []; let cn = -1;
    for (const cm of String(rm[2] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const a = cm[1], body = cm[2] || '', ref = attr(a, 'r'); cn = ref ? colIndex(ref) : cn + 1;
      const t = attr(a, 't'), s = +(attr(a, 's') || 0), v = (body.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      let val = '';
      if (t === 's') val = shared[+v] ?? '';
      else if (t === 'inlineStr') val = textOf(body);
      else if (t === 'str' || t === 'e') val = v != null ? unesc(v) : '';
      else if (t === 'b') val = v === '1' ? 'TRUE' : 'FALSE';
      else if (v != null && v !== '') val = xfs[s] ? serialToDay(v, d1904) : String(+v);
      row[cn] = val;
    }
    for (let i = 0; i < row.length; i++) if (row[i] == null) row[i] = '';
    rows[rn - 1] = row;
  }
  for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
  return rows;
}

// ---------- write ----------
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(files) {
  const enc = new TextEncoder(), parts = [], central = []; let off = 0;
  const le = (n, size) => { const a = new Uint8Array(size); for (let i = 0; i < size; i++) a[i] = (n >>> (8 * i)) & 255; return a; };
  const cat = (...xs) => { const out = new Uint8Array(xs.reduce((s, x) => s + x.length, 0)); let p = 0; for (const x of xs) { out.set(x, p); p += x.length; } return out; };
  for (const [name, text] of files) {
    const nb = enc.encode(name), data = enc.encode(text), crc = crc32(data);
    const head = cat(le(0x04034b50, 4), le(20, 2), le(0x0800, 2), le(0, 2), le(0, 4), le(crc, 4), le(data.length, 4), le(data.length, 4), le(nb.length, 2), le(0, 2), nb);
    central.push(cat(le(0x02014b50, 4), le(20, 2), le(20, 2), le(0x0800, 2), le(0, 2), le(0, 4), le(crc, 4), le(data.length, 4), le(data.length, 4), le(nb.length, 2), le(0, 2), le(0, 2), le(0, 2), le(0, 2), le(0, 4), le(off, 4), nb));
    parts.push(head, data); off += head.length + data.length;
  }
  const cd = cat(...central);
  return cat(...parts, cd, le(0x06054b50, 4), le(0, 2), le(0, 2), le(files.length, 2), le(files.length, 2), le(cd.length, 4), le(off, 4), le(0, 2));
}
const xesc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
export const colName = (i) => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
const dayToSerial = (d) => Math.round((Date.parse(d + 'T00:00:00Z') - Date.UTC(1899, 11, 30)) / 864e5);

// Cell styles (index = s attribute): 0 plain, 1 header, 2 header date (m/d), 3 code (centred, border), 4 bold name, 5 border, 6 title, 7 bold, 8 bold centred count
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="m/d"/></numFmts>
<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font></fonts>
<fills count="%FN%"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFD9E1EA"/><bgColor indexed="64"/></patternFill></fill>%FILLS%</fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFB4BDC8"/></left><right style="thin"><color rgb="FFB4BDC8"/></right><top style="thin"><color rgb="FFB4BDC8"/></top><bottom style="thin"><color rgb="FFB4BDC8"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="%XN%">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="164" fontId="1" fillId="2" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"/>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center"/></xf>
%XFS%</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
<dxfs count="%N%">%DXF%</dxfs>
</styleSheet>`;

// sheets: [{ name, rows: [[cell]], widths?: [px…], freeze?: {cols, rows}, merges?: ['A1:D1'], lists?: [{ sqref, values:[…] }], colors?: [{ sqref, value, fill:'#RRGGBB' }] }]
// A cell: string / number / null, or { v, s } with a style index, { day:'YYYY-MM-DD', s }, or { f:'formula', s }.
// Any cell may also have fill: '#RRGGBB' (a solid background, with a thin border).
export function writeXlsx(sheets) {
  const fills = [...new Set(sheets.flatMap((s) => (s.colors || []).map((c) => c.fill.toUpperCase())))];
  // Solid cell fills: one fill and one cell style (thin border, centred) per colour, after the 9 fixed styles.
  const cellFills = [...new Set(sheets.flatMap((s) => s.rows.flatMap((r) => (r || []).filter((c) => c && typeof c === 'object' && c.fill).map((c) => c.fill.toUpperCase()))))];
  const fillXml = cellFills.map((f) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${f.slice(1)}"/><bgColor indexed="64"/></patternFill></fill>`).join('');
  const xfXml = cellFills.map((_, i) => `<xf numFmtId="0" fontId="0" fillId="${3 + i}" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center"/></xf>`).join('');
  const fillStyle = (f) => 9 + cellFills.indexOf(f.toUpperCase());
  const dxf = fills.map((f) => `<dxf><fill><patternFill patternType="solid"><fgColor rgb="FF${f.slice(1)}"/><bgColor rgb="FF${f.slice(1)}"/></patternFill></fill></dxf>`).join('');
  const files = [
    ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xesc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', STYLES.replace('%N%', fills.length).replace('%DXF%', dxf).replace('%FN%', 3 + cellFills.length).replace('%FILLS%', fillXml).replace('%XN%', 9 + cellFills.length).replace('%XFS%', xfXml)],
  ];
  sheets.forEach((sh, si) => {
    const rowsXml = sh.rows.map((r, ri) => `<row r="${ri + 1}">${(r || []).map((c, ci) => {
      if (c == null || c === '') return '';
      const ref = colName(ci) + (ri + 1), o = typeof c === 'object' ? c : { v: c }, st = o.fill ? fillStyle(o.fill) : o.s, s = st ? ` s="${st}"` : '';
      if (o.f) return `<c r="${ref}"${s}><f>${xesc(o.f.replace(/^=/, ''))}</f></c>`;
      if (o.day) return `<c r="${ref}"${s}><v>${dayToSerial(o.day)}</v></c>`;
      if (o.v == null || o.v === '') return s ? `<c r="${ref}"${s}/>` : '';
      if (typeof o.v === 'number') return `<c r="${ref}"${s}><v>${o.v}</v></c>`;
      return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${xesc(o.v)}</t></is></c>`;
    }).join('')}</row>`).join('');
    const fz = sh.freeze ? `<pane xSplit="${sh.freeze.cols}" ySplit="${sh.freeze.rows}" topLeftCell="${colName(sh.freeze.cols)}${sh.freeze.rows + 1}" activePane="bottomRight" state="frozen"/>` : '';
    const cols = sh.widths ? `<cols>${sh.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${(w / 7).toFixed(2)}" customWidth="1"/>`).join('')}</cols>` : '';
    const merges = sh.merges && sh.merges.length ? `<mergeCells count="${sh.merges.length}">${sh.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '';
    let pr = 1;
    const cf = (sh.colors || []).map((c) => `<conditionalFormatting sqref="${c.sqref}"><cfRule type="cellIs" dxfId="${fills.indexOf(c.fill.toUpperCase())}" priority="${pr++}" operator="equal"><formula>"${xesc(c.value)}"</formula></cfRule></conditionalFormatting>`).join('');
    const dv = sh.lists && sh.lists.length ? `<dataValidations count="${sh.lists.length}">${sh.lists.map((l) => `<dataValidation type="list" allowBlank="1" showErrorMessage="1" errorTitle="Shift code" error="Pick a code from the list (or leave it empty for a day off)." sqref="${l.sqref}"><formula1>"${xesc(l.values.join(','))}"</formula1></dataValidation>`).join('')}</dataValidations>` : '';
    files.push([`xl/worksheets/sheet${si + 1}.xml`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetViews><sheetView workbookViewId="0"${si === 0 ? ' tabSelected="1"' : ''}>${fz}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="18"/>${cols}<sheetData>${rowsXml}</sheetData>${merges}${cf}${dv}<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup orientation="landscape"/></worksheet>`]);
  });
  return zip(files);
}
