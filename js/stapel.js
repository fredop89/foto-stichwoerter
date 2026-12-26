// Viele Fotos nacheinander ändern. Ein-/Ausgabe wird übergeben, damit es ohne Browser testbar ist.
import { aendere, dateiart, gleich } from './jpeg.js';

export class Abbruch extends Error {}
const IGNORIERT = /(^|\/)(\.|Thumbs\.db$|desktop\.ini$)/i;

/** Teilt nach Dateiinhalt ein: bereit = JPEG, uebersprungen = alles andere mit Grund. */
export async function pruefeListe(quellen, fortschritt = () => {}) {
  const bereit = [], uebersprungen = [];
  let n = 0;
  for (const q of quellen) {
    if (++n % 50 === 0) fortschritt(n);
    if (IGNORIERT.test(q.pfad)) continue;
    try {
      const art = dateiart(await q.kopf());
      if (art === 'JPEG') bereit.push(q);
      else uebersprungen.push({ pfad: q.pfad, grund: art === 'unbekannt' ? 'kein JPEG-Foto' : `${art} wird nicht beschrieben` });
    } catch (e) { uebersprungen.push({ pfad: q.pfad, grund: `nicht lesbar (${e.message})` }); }
  }
  return { bereit, uebersprungen };
}

/**
 * quellen: [{pfad, lies(), schreibe(original, neu)}], danach(quelle, bytes, ergebnis) für die Bibliothek.
 * Scheitert nur danach(), ist das Foto trotzdem geändert: Es steht dann in bibFehler, nicht in fehler.
 * abbruch(): true beendet nach dem laufenden Foto.
 */
export async function bearbeite(quellen, aenderung, { danach, fortschritt = () => {}, abbruch = () => false } = {}) {
  const r = { geaendert: 0, unveraendert: 0, ortBehalten: 0, ortUnklar: [], fehler: [], bibFehler: [], offen: 0, abgebrochen: false, halt: '' };
  for (let i = 0; i < quellen.length; i++) {
    if (abbruch()) { r.abgebrochen = true; r.offen = quellen.length - i; break; }
    const q = quellen[i];
    fortschritt(i, quellen.length, q.pfad);
    let liste = r.fehler;
    try {
      const original = await q.lies(), e = aendere(original, aenderung);
      if (e.geaendert) { await q.schreibe(original, e.bytes); r.geaendert++; } else r.unveraendert++;
      if (aenderung.ort && !e.ortGeschrieben) { if (e.ortUnklar) r.ortUnklar.push({ pfad: q.pfad, grund: 'Standortangaben nicht sicher lesbar' }); else r.ortBehalten++; }
      liste = r.bibFehler;
      if (danach) await danach(q, e.bytes, e);
    } catch (e) {
      liste.push({ pfad: q.pfad, grund: e.message || String(e) });
      if (e instanceof Abbruch || e.name === 'QuotaExceededError') { r.halt = e.name === 'QuotaExceededError' ? 'Der Speicher ist voll.' : e.message; r.offen = quellen.length - i - 1; break; }
    }
  }
  fortschritt(quellen.length - r.offen, quellen.length, '');
  return r;
}

/**
 * Schreibt direkt in einen gewählten Ordner. createWritable() arbeitet in einer
 * Zwischendatei; erst close() tauscht sie gegen das Original aus.
 */
export async function schreibeSicher(griff, original, neu) {
  const lies = async () => new Uint8Array(await (await griff.getFile()).arrayBuffer());
  const schreibe = async b => {
    const w = await griff.createWritable();
    try { await w.write(b); await w.close(); } catch (e) { await w.abort?.().catch(() => {}); throw e; }
  };
  if (!gleich(await lies(), original)) throw new Error('Die Datei wurde gerade von einem anderen Programm geändert.');
  let grund;
  try { await schreibe(neu); } catch (e) { grund = e; }
  const jetzt = await lies().catch(() => null);
  if (jetzt && gleich(jetzt, neu)) return;
  if (jetzt && gleich(jetzt, original)) {
    if (grund?.name === 'NotAllowedError') throw new Abbruch('Keine Schreiberlaubnis für diesen Ordner.');
    throw new Error(`Schreiben fehlgeschlagen, Original ist unverändert (${grund?.message ?? 'Kontrolle'})`);
  }
  await schreibe(original).catch(() => {});
  const zurueck = await lies().catch(() => null);
  if (zurueck && gleich(zurueck, original)) throw new Error('Schreiben fehlgeschlagen, Original wiederhergestellt.');
  throw new Abbruch('Schreiben fehlgeschlagen und das Original ließ sich nicht wiederherstellen. Bitte diese Datei prüfen.');
}

export async function* durchOrdner(ordner, unterordner, pfad = '') {
  for await (const [name, g] of ordner.entries()) {
    if (name.startsWith('.')) continue;
    if (g.kind === 'file') yield {
      pfad: pfad + name,
      kopf: async () => new Uint8Array(await (await g.getFile()).slice(0, 32).arrayBuffer()),
      lies: async () => { const f = await g.getFile(); return new Uint8Array(await f.arrayBuffer()); },
      zeit: async () => (await g.getFile()).lastModified,
      schreibe: (alt, neu) => schreibeSicher(g, alt, neu),
    };
    else if (unterordner) yield* durchOrdner(g, true, `${pfad}${name}/`);
  }
}

/** Dateien aus einem Auswahlfenster; Originale sind dort nicht beschreibbar. */
export function ausDateien(dateien, unterordner, ausgabe) {
  return [...dateien].map(f => ({ f, teile: (f.webkitRelativePath || f.name).split('/') }))
    .filter(({ teile }) => unterordner || teile.length <= 2)
    .map(({ f, teile }) => ({
      pfad: (teile.length > 1 ? teile.slice(1) : teile).join('/'),
      kopf: async () => new Uint8Array(await f.slice(0, 32).arrayBuffer()),
      lies: async () => new Uint8Array(await f.arrayBuffer()),
      zeit: async () => f.lastModified,
      schreibe: async (alt, neu) => ausgabe(teile.slice(1).join('/') || f.name, neu, f.lastModified),
    }));
}

/** Kleine Pakete fürs Teilen bzw. ZIP-Teile. */
export function pakete(liste, maxAnzahl, maxBytes) {
  const r = [];
  let p = [], n = 0;
  for (const x of liste) {
    if (p.length && (p.length >= maxAnzahl || n + x.groesse > maxBytes)) { r.push(p); p = []; n = 0; }
    p.push(x); n += x.groesse;
  }
  if (p.length) r.push(p);
  return r;
}
