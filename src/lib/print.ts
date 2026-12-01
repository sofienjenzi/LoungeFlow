import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { getLang } from '../i18n';

/**
 * Impression via le navigateur sur imprimante thermique (58 / 80 mm).
 * Astuce : lancer Chrome en mode kiosque avec `--kiosk-printing` pour imprimer sans boîte de dialogue
 * sur l'imprimante par défaut (USB, réseau ou Bluetooth installée dans le système).
 */
function ticketCss(width: 58 | 80) {
  const inner = width === 80 ? 72 : 48;
  return `
    @page { size: ${width}mm auto; margin: 0; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: #fff; color: #000; }
    body { width: ${inner}mm; margin: 0 auto; padding: 3mm 0 6mm; font-family: 'Courier New', ui-monospace, 'Cairo', 'Segoe UI', Tahoma, monospace; font-size: ${width === 80 ? 12 : 10.5}px; line-height: 1.35; }
    .t { page-break-after: always; break-after: page; }
    .t:last-child { page-break-after: auto; break-after: auto; }
    .c { text-align: center; }
    .r { text-align: end; }
    .b { font-weight: 700; }
    .xl { font-size: 1.6em; font-weight: 700; }
    .lg { font-size: 1.25em; font-weight: 700; }
    .sm { font-size: 0.9em; }
    .hr { border-top: 1px dashed #000; margin: 6px 0; }
    .hr2 { border-top: 2px solid #000; margin: 6px 0; }
    .row { display: flex; justify-content: space-between; gap: 6px; }
    .row > span:first-child { flex: 1; }
    .inv { background: #000; color: #fff; padding: 2px 4px; display: inline-block; }
    .box { border: 2px solid #000; padding: 4px; margin: 6px 0; text-align: center; font-weight: 700; }
    .note { font-style: italic; padding-inline-start: 10px; }
    .opt { padding-inline-start: 10px; }
    table { width: 100%; border-collapse: collapse; }
    td { vertical-align: top; padding: 1px 0; }
  `;
}

export function printElements(elements: ReactElement[], width: 58 | 80 = 80) {
  const body = elements.map((el) => `<div class="t">${renderToStaticMarkup(el)}</div>`).join('');
  printHtml(body, width);
}

export function printHtml(body: string, width: 58 | 80 = 80) {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  Object.assign(iframe.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' });
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument!;
  doc.open();
  doc.write(`<!doctype html><html lang="${getLang()}" dir="${getLang() === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><title>Ticket</title><style>${ticketCss(width)}</style></head><body>${body}</body></html>`);
  doc.close();
  const win = iframe.contentWindow!;
  const cleanup = () => setTimeout(() => iframe.remove(), 1000);
  win.addEventListener('afterprint', cleanup);
  setTimeout(() => {
    win.focus();
    win.print();
    // Filet de sécurité si "afterprint" n'est pas émis
    setTimeout(cleanup, 60000);
  }, 50);
}
