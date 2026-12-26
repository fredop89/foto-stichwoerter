// JPEG-Metadaten: Stichwörter (XMP dc:subject) und Standort (EXIF-GPS).
// Reines Modul ohne Browser-Abhängigkeit. Bilddaten werden nie neu komprimiert.
import { leseXml, elemente, textVon, maskieren } from './xml.js';

export class FotoFehler extends Error {}
const stopp = t => { throw new FotoFehler(t); };

const RDF = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
const DC = 'http://purl.org/dc/elements/1.1/';
const EXIF_NS = 'http://ns.adobe.com/exif/1.0/';
const latin = s => Uint8Array.from(s, c => c.charCodeAt(0));
const XMP_KENNUNG = latin('http://ns.adobe.com/xap/1.0/\0');
const EXIF_KENNUNG = latin('Exif\0\0');
const JFIF_KENNUNG = latin('JFIF\0');
const MPF_KENNUNG = latin('MPF\0');
export const MAX_NUTZLAST = 65533;

const beginnt = (b, k, p = 0) => { if (b.length < p + k.length) return false; for (let i = 0; i < k.length; i++) if (b[p + i] !== k[i]) return false; return true; };
export function gleich(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
function verbinde(teile) {
  const r = new Uint8Array(teile.reduce((s, t) => s + t.length, 0));
  let p = 0;
  for (const t of teile) { r.set(t, p); p += t.length; }
  return r;
}

export const istJpeg = b => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

/** Dateiart nach Inhalt, nicht nach Endung. */
export function dateiart(b) {
  if (istJpeg(b)) return 'JPEG';
  if (beginnt(b, [0x89, 0x50, 0x4e, 0x47])) return 'PNG';
  if (beginnt(b, latin('GIF8'))) return 'GIF';
  if (beginnt(b, latin('RIFF')) && beginnt(b, latin('WEBP'), 8)) return 'WebP';
  if (beginnt(b, latin('ftyp'), 4)) {
    const marke = String.fromCharCode(...b.subarray(8, 12));
    if (/^(hei|hev|mif1|msf1)/.test(marke)) return 'HEIC';
    if (/^avi/.test(marke)) return 'AVIF';
    if (/^crx/.test(marke)) return 'RAW';
    return 'Video';
  }
  if (beginnt(b, latin('II*\0')) || beginnt(b, latin('MM\0*')) || beginnt(b, latin('FUJIFILM')) || beginnt(b, latin('IIU\0')) || beginnt(b, latin('IIRO'))) return 'RAW/TIFF';
  return 'unbekannt';
}

function zerlege(b) {
  if (!istJpeg(b)) stopp('Das ist kein JPEG.');
  const segmente = [];
  let p = 2;
  for (;;) {
    const start = p;
    if (b[p] !== 0xff) stopp('Der JPEG-Aufbau ist beschädigt.');
    while (b[p + 1] === 0xff) p++;
    const m = b[p + 1];
    if (m === undefined) stopp('Die JPEG-Datei ist unvollständig.');
    if (!((m >= 0xe0 && m <= 0xef) || m === 0xfe)) { pruefeRest(b, start); return { segmente, rest: b.subarray(start) }; }
    const l = b[p + 2] << 8 | b[p + 3];
    if (!(l >= 2) || p + 2 + l > b.length) stopp('Die JPEG-Datei ist unvollständig.');
    const daten = b.subarray(p + 4, p + 2 + l);
    const art = m === 0xe1 && beginnt(daten, XMP_KENNUNG) ? 'xmp' : m === 0xe1 && beginnt(daten, EXIF_KENNUNG) ? 'exif'
      : m === 0xe0 && beginnt(daten, JFIF_KENNUNG) ? 'jfif' : m === 0xe2 && beginnt(daten, MPF_KENNUNG) ? 'mpf' : '';
    p += 2 + l;
    segmente.push({ m, daten, art, roh: b.subarray(start, p) });
  }
}

// Bis zum ersten Bilddaten-Marker dürfen keine weiteren EXIF-/XMP-Segmente kommen,
// sonst gäbe es nach dem Schreiben zwei davon.
function pruefeRest(b, p) {
  for (;;) {
    if (b[p] !== 0xff) stopp('Der JPEG-Aufbau ist beschädigt.');
    while (b[p + 1] === 0xff) p++;
    const m = b[p + 1];
    if (m === 0xda) return;
    if (m === undefined || m === 0xd9) stopp('Die JPEG-Datei enthält keine Bilddaten.');
    const l = b[p + 2] << 8 | b[p + 3];
    if (!(l >= 2) || p + 2 + l > b.length) stopp('Die JPEG-Datei ist unvollständig.');
    if (m === 0xe1 && (beginnt(b, XMP_KENNUNG, p + 4) || beginnt(b, EXIF_KENNUNG, p + 4))) stopp('Ungewöhnlicher Aufbau: Metadaten stehen mitten im Bild.');
    p += 2 + l;
  }
}

function einziges(segmente, art) {
  const r = segmente.filter(s => s.art === art);
  if (r.length > 1) stopp(`Die Datei enthält mehrere ${art.toUpperCase()}-Bereiche.`);
  return r[0] ?? null;
}

function segment(m, daten) {
  if (daten.length > MAX_NUTZLAST) stopp('Kein Platz mehr für die Angaben im Foto (Metadaten-Bereich voll).');
  const l = daten.length + 2;
  return { m, daten, roh: verbinde([[0xff, m, l >> 8, l & 255], daten]) };
}

// ---------------------------------------------------------------- XMP
function xmpText(seg) {
  let d = seg.daten.subarray(XMP_KENNUNG.length), e = d.length;
  while (e > 0 && d[e - 1] === 0) e--;
  try {
    return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(d.subarray(0, e)), schwanz: d.subarray(e) };
  } catch { return stopp('Die vorhandenen XMP-Angaben sind nicht lesbar.'); }
}

function analysiere(text) {
  let w;
  try { w = leseXml(text); } catch (e) { stopp(`Die vorhandenen XMP-Angaben sind nicht lesbar: ${e.message}`); }
  const rdfs = w.ns === RDF && w.lokal === 'RDF' ? [w] : elemente(w).filter(k => k.ns === RDF && k.lokal === 'RDF');
  if (rdfs.length !== 1) stopp('Die vorhandenen XMP-Angaben sind nicht lesbar: rdf:RDF fehlt.');
  const rdf = rdfs[0], beschreibungen = elemente(rdf).filter(k => k.ns === RDF && k.lokal === 'Description');
  const themen = [], attribute = [], tags = [], andere = [], ort = {};
  const merkeOrt = (k, wert) => { if (k.ns === EXIF_NS && /^GPSL(at|ong)itude$/.test(k.lokal)) ort[k.lokal] ||= wert.trim(); };
  for (const d of beschreibungen) {
    for (const a of d.attribute) {
      if (a.ns === DC && a.lokal === 'subject') { attribute.push(a); if (a.wert.trim()) tags.push(a.wert); }
      else if (a.ns !== 'xmlns') { merkeOrt(a, a.wert); andere.push(`${a.ns}|${a.lokal}=${a.wert}`); }
    }
    for (const k of elemente(d)) {
      if (!(k.ns === DC && k.lokal === 'subject')) { merkeOrt(k, textVon(k)); andere.push(text.slice(k.start, k.ende)); continue; }
      k.aussen = d.scope; // das Element wird samt eigener xmlns-Erklärungen ersetzt
      themen.push(k);
      const behaelter = elemente(k).filter(x => x.ns === RDF && ['Bag', 'Seq', 'Alt'].includes(x.lokal));
      const texte = behaelter.length ? behaelter.flatMap(x => elemente(x).filter(l => l.ns === RDF && l.lokal === 'li').map(textVon)) : [textVon(k)];
      tags.push(...texte.filter(t => t.trim()));
    }
  }
  return { rdf, beschreibungen, themen, attribute, tags, andere, ort: xmpOrt(ort) };
}

/** Standort, der im XMP steht ("48,8.25N"). Ergebnis wie bei leseGps. */
function xmpOrt({ GPSLatitude: b = '', GPSLongitude: l = '' }) {
  if (!b && !l) return KEIN_ORT;
  const grad = (s, pos, neg) => {
    const m = /^(\d+(?:\.\d+)?)(?:,(\d+(?:\.\d+)?))?(?:,(\d+(?:\.\d+)?))?\s*([NSEW])$/i.exec(s), c = m?.[4].toUpperCase();
    return c === pos || c === neg ? (m[1] / 1 + (m[2] ?? 0) / 60 + (m[3] ?? 0) / 3600) * (c === neg ? -1 : 1) : NaN;
  };
  return bewerte(grad(b, 'N', 'S'), grad(l, 'E', 'W'));
}

function praefix(scope, uri, wunsch) {
  for (const k in scope) if (k && scope[k] === uri) return [k, ''];
  let k = wunsch; while (k in scope) k += '1';
  return [k, ` xmlns:${k}="${uri}"`];
}
function themaXml(scope, tags) {
  const [r, rx] = praefix(scope, RDF, 'rdf'), [d, dx] = praefix(scope, DC, 'dc');
  return `<${d}:subject${dx}${rx}><${r}:Bag>${tags.map(t => `<${r}:li>${maskieren(t)}</${r}:li>`).join('')}</${r}:Bag></${d}:subject>`;
}

const NEUES_XMP = '<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="' + RDF +
  '"><rdf:Description rdf:about="" xmlns:dc="' + DC + '"/></rdf:RDF></x:xmpmeta><?xpacket end="w"?>';

function setzeTags(text, tags) {
  const a = analysiere(text), schnitte = [];
  const fuelle = (el, inhalt) => el.leerElement
    ? schnitte.push([el.ende - 2, el.ende, `>${inhalt}</${el.name}>`])
    : schnitte.push([el.innenEnde, el.innenEnde, inhalt]);
  for (const x of a.attribute) schnitte.push([x.start, x.ende, '']);
  a.themen.forEach((el, i) => schnitte.push([el.start, el.ende, i === 0 && tags.length ? themaXml(el.aussen, tags) : '']));
  if (!a.themen.length && tags.length) {
    if (a.beschreibungen.length) fuelle(a.beschreibungen[0], themaXml(a.beschreibungen[0].scope, tags));
    else {
      const [r, rx] = praefix(a.rdf.scope, RDF, 'rdf');
      fuelle(a.rdf, `<${r}:Description${rx} ${r}:about="">${themaXml(a.rdf.scope, tags)}</${r}:Description>`);
    }
  }
  schnitte.sort((x, y) => y[0] - x[0] || y[1] - x[1]);
  for (const [s, e, neu] of schnitte) text = text.slice(0, s) + neu + text.slice(e);
  return text;
}

function baueXmp(alt, tags) {
  const { text, schwanz } = alt ? xmpText(alt) : { text: NEUES_XMP, schwanz: new Uint8Array() };
  let neu = setzeTags(text, tags);
  const pack = t => verbinde([XMP_KENNUNG, new TextEncoder().encode(t), schwanz]);
  let daten = pack(neu);
  // Reservierter Leerraum vor dem Paketende darf verbraucht werden.
  if (daten.length > MAX_NUTZLAST) daten = pack(neu.replace(/\s+(<\?xpacket end=)/, '\n$1'));
  return segment(0xe1, daten);
}

// ---------------------------------------------------------------- EXIF
const GROESSE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4];

function leseTiff(seg) {
  const t = seg.daten.subarray(EXIF_KENNUNG.length), v = new DataView(t.buffer, t.byteOffset, t.length);
  const kaputt = () => stopp('Die vorhandenen EXIF-Angaben sind nicht lesbar.');
  if (t.length < 8) kaputt();
  const le = t[0] === 0x49 && t[1] === 0x49;
  if (!le && !(t[0] === 0x4d && t[1] === 0x4d)) kaputt();
  if (v.getUint16(2, le) !== 42) kaputt();
  const ifd = o => {
    if (o < 8 || o + 2 > t.length) kaputt();
    const n = v.getUint16(o, le);
    if (!n || o + 2 + 12 * n > t.length) kaputt();
    const eintraege = [];
    for (let i = 0; i < n; i++) {
      const p = o + 2 + 12 * i;
      eintraege.push({ tag: v.getUint16(p, le), typ: v.getUint16(p + 2, le), anzahl: v.getUint32(p + 4, le), p, roh: t.subarray(p, p + 12) });
    }
    const np = o + 2 + 12 * n;
    return { eintraege, next: np + 4 <= t.length ? v.getUint32(np, le) : 0 };
  };
  const wert = e => {
    const z = (GROESSE[e.typ] ?? 0) * e.anzahl, q = z <= 4 ? e.p + 8 : v.getUint32(e.p + 8, le);
    return z && q + z <= t.length ? { q, z } : null;
  };
  return { t, v, le, ifd, wert, ifd0: ifd(v.getUint32(4, le)) };
}

const zeiger = (x, liste, tag) => { const e = liste.find(k => k.tag === tag); return e && (e.typ === 4 || e.typ === 13) && e.anzahl === 1 ? x.v.getUint32(e.p + 8, x.le) : 0; };

// Ergebnis beim Lesen eines Standorts: gps oder null. unklar = es steht etwas da,
// das sich nicht sicher auswerten lässt. Das wird nie ungefragt ersetzt.
const KEIN_ORT = { gps: null, unklar: false }, UNKLAR = { gps: null, unklar: true };
function bewerte(lat, lon) {
  if (gueltigerOrt(lat, lon)) return { gps: { lat, lon }, unklar: false };
  // 0/0 schreiben manche Kameras ohne Empfang: gilt als "kein Standort".
  return Math.abs(lat) < 1e-6 && Math.abs(lon) < 1e-6 ? KEIN_ORT : UNKLAR;
}

function leseGps(x) {
  const verweis = x.ifd0.eintraege.find(k => k.tag === 0x8825);
  if (!verweis) return KEIN_ORT;
  const o = zeiger(x, x.ifd0.eintraege, 0x8825);
  if (!o) return x.v.getUint32(verweis.p + 8, x.le) ? UNKLAR : KEIN_ORT;
  if (o + 2 <= x.t.length && x.v.getUint16(o, x.le) === 0) return KEIN_ORT; // leeres Verzeichnis
  let g;
  try { g = x.ifd(o).eintraege; } catch { return UNKLAR; }
  const breite = g.find(k => k.tag === 2), laenge = g.find(k => k.tag === 4);
  if (!breite && !laenge) return KEIN_ORT;
  // RATIONAL (5) laut EXIF; einzelne Programme schreiben SRATIONAL (10).
  const brueche = e => {
    const w = e && (e.typ === 5 || e.typ === 10) && e.anzahl === 3 && x.wert(e);
    const zahl = p => e.typ === 10 ? x.v.getInt32(p, x.le) : x.v.getUint32(p, x.le);
    return w ? [0, 8, 16].map(i => [zahl(w.q + i), zahl(w.q + i + 4)]) : null;
  };
  const b = brueche(breite), l = brueche(laenge);
  if (!b || !l) return UNKLAR;
  if ([...b, ...l].every(([z]) => z === 0)) return KEIN_ORT; // Felder angelegt, aber leer
  const winkel = (werte, ref, pos, neg) => {
    const r = g.find(k => k.tag === ref), rw = r && x.wert(r), c = rw ? String.fromCharCode(x.t[rw.q]).toUpperCase() : '';
    if (c !== neg && c !== pos) return NaN;
    let s = 0;
    for (const [i, [z, n]] of werte.entries()) {
      if (z < 0 || n < 0 || (!n && (z || !i))) return NaN;
      s += (n ? z / n : 0) / 60 ** i;
    }
    return c === neg ? -s : s;
  };
  return bewerte(winkel(b, 1, 'N', 'S'), winkel(l, 3, 'E', 'W'));
}

export const gueltigerOrt = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 &&
  !(Math.abs(lat) < 1e-6 && Math.abs(lon) < 1e-6);

function leseDatum(x) {
  const o = zeiger(x, x.ifd0.eintraege, 0x8769);
  try {
    const e = o && x.ifd(o).eintraege.find(k => k.tag === 0x9003), w = e && e.typ === 2 && x.wert(e);
    const m = w && /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(String.fromCharCode(...x.t.subarray(w.q, w.q + w.z)));
    const d = m && new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
    return d > 0 ? d : null;
  } catch { return null; }
}

function baueExif(alt, ort) {
  const x = alt ? leseTiff(alt) : null, le = x ? x.le : false;
  const basis = x ? x.t : Uint8Array.of(0x4d, 0x4d, 0, 42, 0, 0, 0, 8);
  const pad = basis.length % 2, start = basis.length + pad;
  const u16 = (n) => { const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, n, le); return b; };
  const u32 = (n) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, le); return b; };
  const eintrag = (tag, typ, anzahl, inhalt) => verbinde([u16(tag), u16(typ), u32(anzahl), inhalt, new Uint8Array(4 - inhalt.length)]);
  const ifdLaenge = n => 2 + 12 * n + 4;

  const alteEintraege = (x?.ifd0.eintraege ?? []).filter(e => e.tag !== 0x8825);
  const gpsStart = start + ifdLaenge(alteEintraege.length + 1);
  const ifd0 = [...alteEintraege.map(e => [e.tag, e.roh]), [0x8825, eintrag(0x8825, 4, 1, u32(gpsStart))]].sort((a, b) => a[0] - b[0]);

  // Blickrichtung der Kamera (falls vorhanden) übernehmen, alles Ortsbezogene neu.
  const gps = [], daten = [];
  const altGps = x ? zeiger(x, x.ifd0.eintraege, 0x8825) : 0;
  if (altGps) try { for (const e of x.ifd(altGps).eintraege) if ((e.tag === 0x10 || e.tag === 0x11) && x.wert(e) && !gps.some(g => g[0] === e.tag)) gps.push([e.tag, () => e.roh]); } catch { /* unlesbares altes GPS wird ersetzt */ }
  let versatz = 0;
  const kurz = (tag, typ, anzahl, inhalt) => gps.push([tag, () => eintrag(tag, typ, anzahl, Uint8Array.from(inhalt))]);
  const lang = (tag, typ, anzahl, inhalt) => { const o = versatz; daten.push(inhalt); versatz += inhalt.length; gps.push([tag, basisDaten => eintrag(tag, typ, anzahl, u32(basisDaten + o))]); };
  const brueche = z => verbinde(z.flatMap(([a, b]) => [u32(a), u32(b)]));
  const winkel = w => { const s = Math.round(Math.abs(w) * 36e6); return brueche([[Math.floor(s / 36e6), 1], [Math.floor(s % 36e6 / 6e5), 1], [s % 6e5, 10000]]); };
  kurz(0, 1, 4, [2, 3, 0, 0]);
  kurz(1, 2, 2, latin(ort.lat < 0 ? 'S\0' : 'N\0')); lang(2, 5, 3, winkel(ort.lat));
  kurz(3, 2, 2, latin(ort.lon < 0 ? 'W\0' : 'E\0')); lang(4, 5, 3, winkel(ort.lon));
  if (Number.isFinite(ort.hoehe) && Math.abs(ort.hoehe) < 1e5) { kurz(5, 1, 1, [ort.hoehe < 0 ? 1 : 0]); lang(6, 5, 1, brueche([[Math.round(Math.abs(ort.hoehe) * 100), 100]])); }
  if (Number.isFinite(ort.zeit) && ort.zeit > 0) {
    const d = new Date(ort.zeit);
    lang(7, 5, 3, brueche([[d.getUTCHours(), 1], [d.getUTCMinutes(), 1], [d.getUTCSeconds(), 1]]));
    lang(0x1d, 2, 11, verbinde([latin(d.toISOString().slice(0, 10).replaceAll('-', ':') + '\0'), new Uint8Array(1)]));
  }
  gps.sort((a, b) => a[0] - b[0]);
  const datenStart = gpsStart + ifdLaenge(gps.length);
  const neu = verbinde([EXIF_KENNUNG, basis, new Uint8Array(pad),
    u16(ifd0.length), ...ifd0.map(e => e[1]), u32(x?.ifd0.next ?? 0),
    u16(gps.length), ...gps.map(g => g[1](datenStart)), u32(0), ...daten]);
  neu.set(u32(start), EXIF_KENNUNG.length + 4);
  return segment(0xe1, neu);
}

// ---------------------------------------------------------------- Lesen / Ändern
export function lies(b) {
  const { segmente } = zerlege(b), x = einziges(segmente, 'xmp'), e = einziges(segmente, 'exif');
  const a = x ? analysiere(xmpText(x).text) : { tags: [], ort: KEIN_ORT };
  let exif = KEIN_ORT, datum = null, exifFehler = false;
  if (e) try { const t = leseTiff(e); exif = leseGps(t); datum = leseDatum(t); } catch { exifFehler = true; }
  const gps = exif.gps ?? a.ort.gps;
  return { tags: a.tags, gps, exifGps: exif.gps, ortUnklar: !gps && (exif.unklar || a.ort.unklar), datum, exifFehler };
}

const schluessel = t => t.normalize('NFC').trim().toLowerCase();

/**
 * Baut eine geprüfte neue Fassung. Das Original (b) wird nie verändert.
 * ort: {lat, lon, hoehe?, zeit?}; nur in Fotos ohne GPS, außer ueberschreiben ist gesetzt.
 * Rückgabe: {geaendert, bytes, tags, gps, ortGeschrieben, ortUnklar}; ortUnklar: Im Foto stehen
 * Standortangaben, die nicht sicher lesbar sind. Sie bleiben ohne ueberschreiben unangetastet.
 */
export function aendere(b, { hinzufuegen = [], entfernen = [], ort = null, ueberschreiben = false } = {}) {
  const { segmente } = zerlege(b);
  const xSeg = einziges(segmente, 'xmp'), eSeg = einziges(segmente, 'exif'), alt = lies(b);
  const weg = new Set(entfernen);
  const tags = alt.tags.filter(t => !weg.has(t)), da = new Set(tags.map(schluessel));
  for (const t of hinzufuegen) if (!da.has(schluessel(t))) { da.add(schluessel(t)); tags.push(t); }
  const tagsNeu = tags.length !== alt.tags.length || tags.some((t, i) => t !== alt.tags[i]);

  if (ort && !gueltigerOrt(ort.lat, ort.lon)) stopp('Der Standort ist ungültig.');
  const nah = (g, o) => g && Math.abs(g.lat - o.lat) < 1e-7 && Math.abs(g.lon - o.lon) < 1e-7;
  const ortNeu = !!ort && (ueberschreiben ? !nah(alt.exifGps, ort) : !alt.gps && !alt.ortUnklar);
  if (ortNeu && alt.exifFehler) stopp('Die vorhandenen EXIF-Angaben sind nicht lesbar.');
  if (!tagsNeu && !ortNeu) return { geaendert: false, bytes: b, tags: alt.tags, gps: alt.gps, ortGeschrieben: false, ortUnklar: alt.ortUnklar };

  let liste = [...segmente];
  const nachKopf = () => liste.findIndex(s => s.art === 'jfif') + 1;
  if (ortNeu) {
    const neu = { ...baueExif(eSeg, ort), art: 'exif' };
    if (eSeg) liste[liste.indexOf(eSeg)] = neu; else liste.splice(nachKopf(), 0, neu);
  }
  if (tagsNeu) {
    const neu = { ...baueXmp(xSeg, tags), art: 'xmp' };
    const e = liste.findIndex(s => s.art === 'exif');
    if (xSeg) liste[liste.indexOf(xSeg)] = neu; else liste.splice(e >= 0 ? e + 1 : nachKopf(), 0, neu);
  }
  // MPF (z. B. HDR-Zusatzbild) zählt Bytes ab seiner eigenen Stelle: dahinter darf sich nichts verschieben.
  const hinterMpf = l => { const i = l.findIndex(s => s.art === 'mpf'); return i < 0 ? 0 : l.slice(i).reduce((s, k) => s + k.roh.length, 0); };
  if (hinterMpf(liste) !== hinterMpf(segmente)) stopp('Der Aufbau dieses Fotos wird nicht unterstützt (Zusatzbild vor den Metadaten).');

  const start = segmente.reduce((s, k) => s + k.roh.length, 2);
  const bytes = verbinde([b.subarray(0, 2), ...liste.map(s => s.roh), b.subarray(start)]);
  pruefe(b, bytes, tags, ortNeu ? ort : alt.gps);
  return { geaendert: true, bytes, tags, gps: ortNeu ? { lat: ort.lat, lon: ort.lon } : alt.gps, ortGeschrieben: ortNeu, ortUnklar: alt.ortUnklar && !ortNeu };
}

/** Liest die neue Fassung zurück und vergleicht sie mit dem Original. */
export function pruefe(original, neu, tags, gps) {
  const o = zerlege(original), n = zerlege(neu), r = lies(neu);
  const falsch = was => stopp(`Kontrolle fehlgeschlagen (${was}). Das Foto wurde nicht geändert.`);
  if (!gleich(o.rest, n.rest)) falsch('Bilddaten');
  const andere = z => z.segmente.filter(s => s.art !== 'xmp' && s.art !== 'exif');
  const ao = andere(o), an = andere(n);
  if (ao.length !== an.length || ao.some((s, i) => !gleich(s.roh, an[i].roh))) falsch('andere Angaben');
  if (r.tags.length !== tags.length || r.tags.some((t, i) => t !== tags[i])) falsch('Stichwörter');
  if (gps ? !r.gps || Math.abs(r.gps.lat - gps.lat) > 1e-7 || Math.abs(r.gps.lon - gps.lon) > 1e-7 : r.gps) falsch('Standort');
  const xo = einziges(o.segmente, 'xmp'), xn = einziges(n.segmente, 'xmp');
  if (xo) {
    const eigenschaften = s => analysiere(xmpText(s).text).andere;
    const a = eigenschaften(xo), z = xn ? eigenschaften(xn) : [];
    const rest = [...z];
    for (const e of a) { const i = rest.indexOf(e); if (i < 0) falsch('XMP-Eigenschaften'); rest.splice(i, 1); }
  }
  const eo = einziges(o.segmente, 'exif'), en = einziges(n.segmente, 'exif');
  if (eo) {
    if (!en) falsch('EXIF');
    const k = EXIF_KENNUNG.length, a = eo.daten, z = en.daten;
    if (!gleich(a.subarray(0, k + 4), z.subarray(0, k + 4)) || !gleich(a.subarray(k + 8), z.subarray(k + 8, a.length))) falsch('EXIF');
  }
}
