import { locale, tr } from '../i18n';

/** Heure avant laquelle une vente compte encore pour la journée précédente (service de nuit du lounge). */
export const DAY_CUTOFF_HOUR = 5;

export const toMillimes = (dt: number) => Math.round(dt * 1000);
export const toDT = (m: number) => m / 1000;

const moneyFmt = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 3, maximumFractionDigits: 3 });

export function money(m: number, unit = true) {
  const s = moneyFmt.format((m || 0) / 1000).replace(/ | /g, ' ');
  return unit ? `${s} DT` : s;
}

/** Montant compact pour les boutons (ex. 9,5 DT) */
export function moneyShort(m: number) {
  const v = (m || 0) / 1000;
  return `${v.toLocaleString('fr-FR', { maximumFractionDigits: 3 })} DT`;
}

export const pad = (n: number, l = 2) => String(n).padStart(l, '0');

export function ymd(d: Date) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Jour de service (yyyy-mm-dd) en tenant compte de la coupure de nuit */
export function serviceDay(ts = Date.now()) {
  const d = new Date(ts);
  if (d.getHours() < DAY_CUTOFF_HOUR) d.setDate(d.getDate() - 1);
  return ymd(d);
}

export function calendarDay(ts = Date.now()) {
  return ymd(new Date(ts));
}

export function parseDay(day: string) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(day: string, n: number) {
  const d = parseDay(day);
  d.setDate(d.getDate() + n);
  return ymd(d);
}

export function daysBetween(from: string, to: string) {
  const out: string[] = [];
  let cur = from;
  let guard = 0;
  while (cur <= to && guard++ < 400) {
    out.push(cur);
    cur = addDays(cur, 1);
  }
  return out;
}

export function time(ts?: number) {
  if (!ts) return '--:--';
  const d = new Date(ts);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function dateLabel(day: string, opts: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }) {
  return parseDay(day).toLocaleDateString(locale(), opts);
}

export function dateTime(ts: number) {
  const d = new Date(ts);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${time(ts)}`;
}

export function duration(ms: number) {
  if (ms < 0) ms = 0;
  const totalMin = Math.floor(ms / 60000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m} ${tr('min')}`;
  return `${h}h${pad(m)}`;
}

export function hoursDecimal(ms: number) {
  return Math.round((ms / 3600000) * 100) / 100;
}

export function minutesOf(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + (m || 0);
}

/** Timestamp d'une heure HH:MM sur un jour donné (ajoute un jour si l'heure est après minuit pour un shift de nuit) */
export function tsAt(day: string, hhmm: string, nextDay = false) {
  const d = parseDay(day);
  const mins = minutesOf(hhmm);
  d.setHours(Math.floor(mins / 60), mins % 60, 0, 0);
  if (nextDay) d.setDate(d.getDate() + 1);
  return d.getTime();
}

export function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');
}

export function normalize(s: string) {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}
