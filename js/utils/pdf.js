/**
 * A very small PDF writer for FIE's printable documents (receipts,
 * statements). No dependencies: standard Helvetica fonts (WinAnsi encoding),
 * text, lines, filled rectangles and one JPEG image (the company logo).
 *
 * Coordinates are in points from the TOP-LEFT of an A4 page (595 × 842).
 * Characters outside WinAnsi are replaced (₵ → "GHS ") so output is always
 * valid; the PDF is built entirely in the browser and never uploaded.
 */

export const A4 = { w: 595.28, h: 841.89 };

/* Glyph widths (1/1000 em) for ASCII 32–126. */
const HELV = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const HELV_B = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];
/* Unicode → [WinAnsi byte, width regular, width bold] for the few non-ASCII characters we print. */
const EXTRA = {
  '–': [0x96, 556, 556], '—': [0x97, 1000, 1000], '·': [0xB7, 278, 278], '’': [0x92, 222, 278], '‘': [0x91, 222, 278],
  '“': [0x93, 333, 500], '”': [0x94, 333, 500], '…': [0x85, 1000, 1000], '•': [0x95, 350, 350], '×': [0xD7, 584, 584],
  'é': [0xE9, 556, 556], 'è': [0xE8, 556, 556], 'ô': [0xF4, 556, 611], 'ü': [0xFC, 556, 611], '€': [0x80, 556, 556], '£': [0xA3, 556, 556],
  ' ': [0x20, 278, 278], ' ': [0x20, 278, 278],
};

/** Normalise text to what the standard fonts can show. */
export function pdfSafe(text) {
  return String(text ?? '')
    .replace(/GH₵/g, 'GHS ')
    .replace(/₵/g, 'GHS ')
    .replace(/US\$/g, 'USD ')
    .replace(/[  ]/g, ' ');
}

function encode(text) {
  let out = '';
  for (const ch of pdfSafe(text)) {
    const c = ch.codePointAt(0);
    if (c >= 32 && c <= 126) out += ch;
    else if (EXTRA[ch]) out += String.fromCharCode(EXTRA[ch][0]);
    else out += '?';
  }
  return out.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

export function textWidth(text, size, bold = false) {
  const table = bold ? HELV_B : HELV;
  let units = 0;
  for (const ch of pdfSafe(text)) {
    const c = ch.codePointAt(0);
    if (c >= 32 && c <= 126) units += table[c - 32];
    else if (EXTRA[ch]) units += EXTRA[ch][bold ? 2 : 1];
    else units += 556;
  }
  return (units * size) / 1000;
}

const n = (v) => (Math.round(v * 100) / 100).toString();
const rgb = (c = [0, 0, 0]) => c.map((x) => n(x / 255)).join(' ');

export function createPdf() {
  const pages = [[]];
  let image = null; // { bytes, w, h }
  const cur = () => pages[pages.length - 1];
  const Y = (y) => A4.h - y;

  const api = {
    width: textWidth,
    addPage() { pages.push([]); },
    /** Draw text; align left|right|center relative to x. */
    text(x, y, str, { size = 10, bold = false, color = [30, 35, 33], align = 'left' } = {}) {
      const w = textWidth(str, size, bold);
      const left = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
      cur().push(`BT /${bold ? 'F2' : 'F1'} ${n(size)} Tf ${rgb(color)} rg ${n(left)} ${n(Y(y))} Td (${encode(str)}) Tj ET`);
      return w;
    },
    /** Rotated text (watermarks). angle in degrees, centred on x,y. */
    rotated(x, y, str, { size = 60, bold = true, color = [200, 80, 70], angle = 30 } = {}) {
      const w = textWidth(str, size, bold);
      const a = (angle * Math.PI) / 180;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      const ox = x - (w / 2) * cos;
      const oy = Y(y) - (w / 2) * sin;
      cur().push(`BT /${bold ? 'F2' : 'F1'} ${n(size)} Tf ${rgb(color)} rg ${n(cos)} ${n(sin)} ${n(-sin)} ${n(cos)} ${n(ox)} ${n(oy)} Tm (${encode(str)}) Tj ET`);
    },
    /** Split text into lines no wider than maxWidth. */
    wrap(str, size, maxWidth, bold = false) {
      const words = pdfSafe(str).split(/\s+/).filter(Boolean);
      const lines = [];
      let line = '';
      for (const w of words) {
        const next = line ? `${line} ${w}` : w;
        if (textWidth(next, size, bold) <= maxWidth || !line) line = next;
        else { lines.push(line); line = w; }
      }
      if (line) lines.push(line);
      return lines;
    },
    line(x1, y1, x2, y2, { width = 0.5, color = [30, 35, 33] } = {}) {
      cur().push(`${n(width)} w ${rgb(color)} RG ${n(x1)} ${n(Y(y1))} m ${n(x2)} ${n(Y(y2))} l S`);
    },
    rect(x, y, w, h, { fill = [243, 242, 238] } = {}) {
      cur().push(`${rgb(fill)} rg ${n(x)} ${n(Y(y + h))} ${n(w)} ${n(h)} re f`);
    },
    /** One JPEG per document (the logo). bytes: Uint8Array. */
    image(bytes, pxW, pxH, x, y, w, h) {
      image = { bytes, w: pxW, h: pxH };
      cur().push(`q ${n(w)} 0 0 ${n(h)} ${n(x)} ${n(Y(y + h))} cm /Im1 Do Q`);
    },
    /** Build the file. Returns a Blob (application/pdf). */
    blob() {
      const objs = [];
      const add = (body) => { objs.push(body); return objs.length; };
      const catalogId = add(null);
      const pagesId = add(null);
      const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
      const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
      let imId = null;
      if (image) {
        let bin = '';
        for (let i = 0; i < image.bytes.length; i += 1) bin += String.fromCharCode(image.bytes[i]);
        imId = add(`<< /Type /XObject /Subtype /Image /Width ${image.w} /Height ${image.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${bin.length} >>\nstream\n${bin}\nendstream`);
      }
      const resources = `<< /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >>${imId ? ` /XObject << /Im1 ${imId} 0 R >>` : ''} >>`;
      const kids = pages.map((ops) => {
        const content = ops.join('\n');
        const cId = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
        return add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${n(A4.w)} ${n(A4.h)}] /Resources ${resources} /Contents ${cId} 0 R >>`);
      });
      objs[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
      objs[pagesId - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;

      let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
      const offsets = [];
      objs.forEach((body, i) => {
        offsets.push(out.length);
        out += `${i + 1} 0 obj\n${body}\nendobj\n`;
      });
      const xref = out.length;
      out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
      out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xref}\n%%EOF`;
      const bytes = new Uint8Array(out.length);
      for (let i = 0; i < out.length; i += 1) bytes[i] = out.charCodeAt(i) & 0xff;
      return new Blob([bytes], { type: 'application/pdf' });
    },
    save(filename) {
      const url = URL.createObjectURL(api.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    },
  };
  return api;
}

/** Load an image URL and re-encode it as JPEG on a white background: { bytes, w, h } or null. */
export async function loadJpeg(src, maxPx = 240) {
  if (!src) return null;
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = src;
    });
    const scale = Math.min(1, maxPx / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const g = canvas.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, w, h);
    g.drawImage(img, 0, 0, w, h);
    const b64 = canvas.toDataURL('image/jpeg', 0.92).split(',')[1];
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return { bytes, w, h };
  } catch {
    return null;
  }
}
