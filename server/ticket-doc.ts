/**
 * Bons imprimés par le serveur : un modèle simple (lignes de texte stylées) rendu soit en commandes
 * ESC/POS (imprimante thermique réseau), soit en HTML (imprimante Windows, via l'application de bureau).
 */

export type TicketLine =
  | { kind: 'text'; text: string; size?: 'normal' | 'large' | 'xl'; bold?: boolean; align?: 'left' | 'center'; invert?: boolean; indent?: number }
  | { kind: 'row'; left: string; right: string; bold?: boolean }
  | { kind: 'sep'; char?: '-' | '=' }
  | { kind: 'feed'; lines: number };

export type TicketDoc = TicketLine[];

// ---------------------------------------------------------------------------- ESC/POS
const ESC = 0x1b;
const GS = 0x1d;

/** Table de caractères PC850 (accents français) ; le reste est simplifié */
const PC850: Record<string, number> = {
  Ç: 0x80, ü: 0x81, é: 0x82, â: 0x83, ä: 0x84, à: 0x85, ç: 0x87, ê: 0x88, ë: 0x89, è: 0x8a, ï: 0x8b, î: 0x8c, Ä: 0x8e, É: 0x90,
  ô: 0x93, ö: 0x94, û: 0x96, ù: 0x97, Ö: 0x99, Ü: 0x9a, á: 0xa0, í: 0xa1, ó: 0xa2, ú: 0xa3, ñ: 0xa4, Ñ: 0xa5, '«': 0xae, '»': 0xaf,
  Á: 0xb5, Â: 0xb6, À: 0xb7, Ê: 0xd2, Ë: 0xd3, È: 0xd4, Í: 0xd6, Î: 0xd7, Ï: 0xd8, Ó: 0xe0, ß: 0xe1, Ô: 0xe2, Ú: 0xe9, Û: 0xea, Ù: 0xeb, '°': 0xf8,
};
const REPLACE: Record<string, string> = { '’': "'", '‘': "'", '“': '"', '”': '"', '–': '-', '—': '-', '·': '-', '…': '...', '×': 'x', 'œ': 'oe', 'Œ': 'OE', '€': 'EUR', ' ': ' ', ' ': ' ' };

export function encodeText(text: string, encoding: 'pc850' | 'ascii'): number[] {
  const out: number[] = [];
  for (const raw of text) {
    const ch = REPLACE[raw] ?? raw;
    for (const c of ch) {
      const code = c.charCodeAt(0);
      if (code < 0x80) out.push(code);
      else if (encoding === 'pc850' && PC850[c] !== undefined) out.push(PC850[c]);
      else {
        const plain = c.normalize('NFD').replace(/[̀-ͯ]/g, '');
        out.push(...(plain && plain.charCodeAt(0) < 0x80 ? [...plain].map((x) => x.charCodeAt(0)) : [0x3f]));
      }
    }
  }
  return out;
}

/** Découpe un texte en lignes d'au plus `width` caractères (sur les espaces) */
export function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  let current = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (!current) current = word;
    else if (current.length + 1 + word.length <= width) current += ` ${word}`;
    else {
      lines.push(current);
      current = word;
    }
    while (current.length > width) {
      lines.push(current.slice(0, width));
      current = current.slice(width);
    }
  }
  if (current || lines.length === 0) lines.push(current);
  return lines;
}

/** Bon → commandes ESC/POS (papier 80 mm : 48 colonnes ; 58 mm : 32), coupe à la fin */
export function renderEscPos(doc: TicketDoc, paperWidth: 58 | 80, encoding: 'pc850' | 'ascii' = 'pc850'): Buffer {
  const cols = paperWidth === 58 ? 32 : 48;
  const bytes: number[] = [ESC, 0x40]; // réinitialisation
  if (encoding === 'pc850') bytes.push(ESC, 0x74, 2); // table PC850
  const put = (text: string) => bytes.push(...encodeText(text, encoding), 0x0a);
  for (const line of doc) {
    if (line.kind === 'feed') bytes.push(ESC, 0x64, line.lines);
    else if (line.kind === 'sep') put((line.char ?? '-').repeat(cols));
    else if (line.kind === 'row') {
      if (line.bold) bytes.push(ESC, 0x45, 1);
      const right = line.right;
      const left = wrap(line.left, Math.max(8, cols - right.length - 1));
      left.forEach((l, i) => put(i === 0 ? `${l}${' '.repeat(Math.max(1, cols - l.length - right.length))}${right}` : l));
      if (line.bold) bytes.push(ESC, 0x45, 0);
    } else {
      const factor = line.size === 'xl' ? 2 : line.size === 'large' ? 2 : 1;
      const width = Math.floor(cols / factor) - (line.indent ?? 0);
      bytes.push(ESC, 0x61, line.align === 'center' ? 1 : 0);
      bytes.push(GS, 0x21, line.size === 'xl' ? 0x11 : line.size === 'large' ? 0x10 : 0x00); // double largeur (+ hauteur en xl)
      if (line.bold) bytes.push(ESC, 0x45, 1);
      if (line.invert) bytes.push(GS, 0x42, 1);
      for (const l of wrap(line.text, width)) put(`${' '.repeat(line.indent ?? 0)}${line.invert ? ` ${l} ` : l}`);
      if (line.invert) bytes.push(GS, 0x42, 0);
      if (line.bold) bytes.push(ESC, 0x45, 0);
      bytes.push(GS, 0x21, 0x00, ESC, 0x61, 0);
    }
  }
  bytes.push(ESC, 0x64, 4, GS, 0x56, 0x42, 0x00); // avance puis coupe partielle
  return Buffer.from(bytes);
}

// ---------------------------------------------------------------------------- HTML (imprimante Windows)
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function renderHtml(doc: TicketDoc, paperWidth: 58 | 80): string {
  const width = paperWidth === 58 ? 54 : 76;
  const body = doc
    .map((line) => {
      if (line.kind === 'feed') return `<div style="height:${line.lines * 1.2}em"></div>`;
      if (line.kind === 'sep') return `<div class="sep ${line.char === '=' ? 'double' : ''}"></div>`;
      if (line.kind === 'row') return `<div class="row${line.bold ? ' b' : ''}"><span>${escapeHtml(line.left)}</span><span>${escapeHtml(line.right)}</span></div>`;
      const cls = [line.size ?? 'normal', line.bold ? 'b' : '', line.align === 'center' ? 'c' : '', line.invert ? 'inv' : ''].join(' ');
      return `<div class="${cls}" style="padding-left:${(line.indent ?? 0) * 0.6}em">${line.invert ? `<span>${escapeHtml(line.text)}</span>` : escapeHtml(line.text)}</div>`;
    })
    .join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@page { margin: 0; }
html, body { margin: 0; padding: 0; background: #fff; color: #000; }
body { width: ${width}mm; padding: 2mm; font: 12px/1.35 Arial, Helvetica, sans-serif; }
.large { font-size: 17px; } .xl { font-size: 24px; font-weight: 700; } .b { font-weight: 700; } .c { text-align: center; }
.inv span { background: #000; color: #fff; padding: 1px 8px; border-radius: 3px; }
.row { display: flex; justify-content: space-between; gap: 8px; }
.sep { border-top: 1px dashed #000; margin: 4px 0; } .sep.double { border-top: 3px double #000; }
</style></head><body>${body}</body></html>`;
}
