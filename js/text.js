// Stichwörter zerlegen, Suche, Koordinaten, Dateinamen. Reines Modul.
import { gueltigerOrt } from './jpeg.js';

export function zerlegeStichwoerter(text) {
  const r = [], da = new Set();
  for (const roh of text.normalize('NFC').split(/[,;\r\n\u2028\u2029]+/)) {
    const t = roh.replace(/[\u0000-\u001f\u007f-\u009f\ufffe\uffff]/g, ' ').replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '').replace(/\s+/g, ' ').trim();
    const k = t.toLowerCase();
    if (t && !da.has(k)) { da.add(k); r.push(t); }
  }
  return r;
}

export const suchform = s => s.normalize('NFC').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss');

export function passt(tags, anfrage) {
  const heu = tags.map(suchform);
  return suchform(anfrage).split(/[\s,;]+/).filter(Boolean).every(w => heu.some(t => t.includes(w)));
}

/** "50.96, 6.12" · "50,96 6,12" · "50,96; 6,12" · "50,96, 6,12" */
export function leseKoordinaten(text) {
  const t = text.replace(/[°\u00a0\u202f]/g, ' ').replace(/[\u2212\u2013]/g, '-').trim();
  const z = '([-+]?\\d{1,3}(?:[.,]\\d+)?)';
  const m = new RegExp(`^${z}\\s*;\\s*${z}$`).exec(t) || new RegExp(`^${z}\\s*,\\s+${z}$`).exec(t) || new RegExp(`^${z}\\s+${z}$`).exec(t)
    || /^([-+]?\d{1,3}\.\d+),([-+]?\d{1,3}\.\d+)$/.exec(t) || /^([-+]?\d{1,3},\d+),([-+]?\d{1,3},\d+)$/.exec(t);
  if (!m) return null;
  const lat = Number(m[1].replace(',', '.')), lon = Number(m[2].replace(',', '.'));
  return gueltigerOrt(lat, lon) ? { lat, lon } : null;
}

export const zeigeOrt = g => `${g.lat.toFixed(5)}, ${g.lon.toFixed(5)}`;

const zwei = n => String(n).padStart(2, '0');
export function fotoName(name, zeit) {
  const d = new Date(zeit);
  if (!name || /^(image|img|foto|photo|camera|capture)?\d{0,2}\.(jpe?g|heic|heif)$/i.test(name)) {
    const e = /\.hei[cf]$/i.test(name ?? '') ? '.heic' : '.jpg';
    return `Foto_${d.getFullYear()}-${zwei(d.getMonth() + 1)}-${zwei(d.getDate())}_${zwei(d.getHours())}-${zwei(d.getMinutes())}-${zwei(d.getSeconds())}${e}`;
  }
  return name;
}

export function zeigeGroesse(n) {
  if (n < 1e6) return `${Math.ceil(n / 1e3)} KB`;
  return n < 1e9 ? `${(n / 1e6).toFixed(1).replace('.', ',')} MB` : `${(n / 1e9).toFixed(1).replace('.', ',')} GB`;
}
