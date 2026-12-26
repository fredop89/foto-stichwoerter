// Bibliothek der App in IndexedDB. Bilddaten liegen als ArrayBuffer, getrennt von den Angaben.
import { gleich } from './jpeg.js';
let offen = null;

function oeffne() {
  return offen ??= new Promise((ja, nein) => {
    const r = indexedDB.open('foto-stichwoerter', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('fotos', { keyPath: 'id' }).createIndex('hash', 'hash');
      d.createObjectStore('daten');
      d.createObjectStore('thumbs');
      d.createObjectStore('ausgabe', { keyPath: 'id' });
      d.createObjectStore('ausgabedaten');
    };
    r.onsuccess = () => {
      r.result.onversionchange = () => { r.result.close(); offen = null; };
      r.result.onclose = () => { offen = null; };
      ja(r.result);
    };
    r.onerror = () => { offen = null; nein(r.error); };
    r.onblocked = () => nein(new Error('Die App ist noch in einem anderen Fenster offen.'));
  });
}

async function tx(speicher, modus, tun, wiederholt = false) {
  try {
    const d = await oeffne();
    return await new Promise((ja, nein) => {
      const t = d.transaction(speicher, modus, { durability: 'strict' });
      let anfrage;
      t.oncomplete = () => ja(anfrage?.result);
      t.onabort = () => nein(t.error ?? new Error('Speichern abgebrochen'));
      anfrage = tun(...speicher.map(s => t.objectStore(s)));
    });
  } catch (e) {
    // iOS trennt die Verbindung manchmal, wenn die App im Hintergrund war.
    if (!wiederholt && ['InvalidStateError', 'UnknownError'].includes(e?.name)) { offen = null; return tx(speicher, modus, tun, true); }
    throw e;
  }
}

const puffer = b => b.byteOffset === 0 && b.byteLength === b.buffer.byteLength ? b.buffer : b.slice().buffer;
async function kontrolle(speicher, id, bytes) {
  const r = await tx([speicher], 'readonly', s => s.get(id));
  if (!r || !gleich(new Uint8Array(r), bytes)) throw new Error('Kontrolle nach dem Speichern fehlgeschlagen');
}

export async function hash(b) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', b)), x => x.toString(16).padStart(2, '0')).join('');
}

export const alle = () => tx(['fotos'], 'readonly', f => f.getAll());
export const perHash = h => tx(['fotos'], 'readonly', f => f.index('hash').get(h));
export const thumb = id => tx(['thumbs'], 'readonly', s => s.get(id));
export async function daten(id) {
  const r = await tx(['daten'], 'readonly', s => s.get(id));
  if (!r) throw new Error('Die Bilddatei fehlt in der Bibliothek.');
  return new Uint8Array(r);
}
export async function neu(foto, bytes, vorschau) {
  await tx(['fotos', 'daten', 'thumbs'], 'readwrite', (f, d, t) => { d.add(puffer(bytes), foto.id); if (vorschau) t.put(vorschau, foto.id); return f.add(foto); });
  try { await kontrolle('daten', foto.id, bytes); } catch (e) { await loesche(foto.id).catch(() => {}); throw e; }
}
/** Ersetzt Angaben und Bilddaten in einem Schritt; bei Fehler kommt das Original zurück. */
export async function ersetze(foto, bytes, altFoto, altBytes) {
  const setze = (f, b) => tx(['fotos', 'daten'], 'readwrite', (s, d) => { d.put(puffer(b), f.id); return s.put(f); });
  await setze(foto, bytes);
  try { await kontrolle('daten', foto.id, bytes); } catch (e) { await setze(altFoto, altBytes); throw e; }
}
export const merke = foto => tx(['fotos'], 'readwrite', f => f.put(foto));
export const loesche = id => tx(['fotos', 'daten', 'thumbs'], 'readwrite', (f, d, t) => { f.delete(id); d.delete(id); t.delete(id); });

export const ausgabeListe = () => tx(['ausgabe'], 'readonly', s => s.getAll());
export const ausgabeDaten = async id => {
  const r = await tx(['ausgabedaten'], 'readonly', s => s.get(id));
  if (!r) throw new Error('Die geänderte Kopie fehlt.');
  return new Uint8Array(r);
};
export async function ausgabeNeu(eintrag, bytes) {
  await tx(['ausgabe', 'ausgabedaten'], 'readwrite', (a, d) => { d.add(puffer(bytes), eintrag.id); return a.add(eintrag); });
  await kontrolle('ausgabedaten', eintrag.id, bytes);
}
export const ausgabeMerke = e => tx(['ausgabe'], 'readwrite', s => s.put(e));
export const ausgabeLeeren = () => tx(['ausgabe', 'ausgabedaten'], 'readwrite', (a, d) => { a.clear(); d.clear(); });
