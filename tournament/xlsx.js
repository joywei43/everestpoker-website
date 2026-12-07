// Reads every sheet of an Excel (.xlsx) file in the browser, without any library: { 'Sheet name': [[cell, …], …] }.
// (Same approach as the schedule upload in Admin: unzip with DecompressionStream, read the sheet XML.)
async function unzip(buf) {
  const u8 = new Uint8Array(buf), dv = new DataView(buf), files = {};
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 66000); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('This is not an Excel (.xlsx) file.');
  const n = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  for (let k = 0; k < n; k++) {
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(u8.slice(p + 46, p + 46 + nl));
    p += 46 + nl + xl + cl;
    if (!/^xl\/(sharedStrings\.xml|workbook\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)$/.test(name)) continue;
    const start = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true), raw = u8.slice(start, start + csize);
    files[name] = method === 0 ? new TextDecoder().decode(raw) : await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
  }
  return files;
}

export async function readWorkbook(file) {
  const f = await unzip(await file.arrayBuffer()), X = (s) => new DOMParser().parseFromString(s, 'application/xml');
  const ss = f['xl/sharedStrings.xml'] ? [...X(f['xl/sharedStrings.xml']).getElementsByTagName('si')].map((si) => [...si.getElementsByTagName('t')].map((t) => t.textContent).join('')) : [];
  const wb = X(f['xl/workbook.xml']), rels = X(f['xl/_rels/workbook.xml.rels']);
  const relMap = new Map([...rels.getElementsByTagName('Relationship')].map((r) => [r.getAttribute('Id'), r.getAttribute('Target')]));
  const col = (ref) => { let c = 0; for (const ch of ref.replace(/\d+/g, '')) c = c * 26 + ch.charCodeAt(0) - 64; return c - 1; };
  const out = {};
  for (const sh of wb.getElementsByTagName('sheet')) {
    const target = relMap.get(sh.getAttribute('r:id')) || '';
    const path = 'xl/' + target.replace(/^\/?xl\//, '');
    if (!f[path]) continue;
    out[sh.getAttribute('name')] = [...X(f[path]).getElementsByTagName('row')].map((r) => {
      const cells = [];
      for (const c of r.getElementsByTagName('c')) {
        const t = c.getAttribute('t'), v = c.getElementsByTagName('v')[0];
        cells[col(c.getAttribute('r'))] = t === 's' ? ss[Number(v && v.textContent)] : t === 'inlineStr' ? [...c.getElementsByTagName('t')].map((x) => x.textContent).join('') : t === 'b' ? (v && v.textContent === '1' ? 'Yes' : 'No') : (v ? v.textContent : '');
      }
      return Array.from(cells, (x) => (x == null ? '' : String(x)));
    });
  }
  return out;
}
