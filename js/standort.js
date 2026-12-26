// Aktueller Standort. Lieber keiner als ein falscher.
import { gueltigerOrt } from './jpeg.js';
export const MAX_ALTER = 120000;

/** Prüft eine Position gegen den Zeitpunkt, zu dem sie gelten soll. */
export function pruefePosition(pos, bezug = Date.now()) {
  const c = pos?.coords;
  if (!c || !gueltigerOrt(c.latitude, c.longitude)) return { grund: 'Ortung ungültig' };
  if (!Number.isFinite(pos.timestamp) || Math.abs(pos.timestamp - bezug) > MAX_ALTER) return { grund: 'Ortung zu alt' };
  return { ort: { lat: c.latitude, lon: c.longitude, hoehe: Number.isFinite(c.altitude) ? c.altitude : undefined, zeit: pos.timestamp, genau: c.accuracy } };
}

export function hole(wartezeit = 15000) {
  return new Promise(ja => {
    if (!globalThis.isSecureContext) return ja({ grund: 'Ortung geht nur über https' });
    if (!navigator.geolocation) return ja({ grund: 'keine Ortung in diesem Browser' });
    // Eigene Uhr: In Web-Apps auf iOS blieb die Anfrage teils ohne Antwort.
    const uhr = setTimeout(() => ja({ grund: 'Ortung antwortet nicht' }), wartezeit + 3000);
    const fertig = r => { clearTimeout(uhr); ja(r); };
    navigator.geolocation.getCurrentPosition(p => fertig(pruefePosition(p)),
      e => fertig({ grund: e.code === 1 ? 'Ortung nicht erlaubt' : e.code === 3 ? 'Ortung dauert zu lange' : 'Ortung nicht verfügbar' }),
      { enableHighAccuracy: true, maximumAge: 0, timeout: wartezeit });
  });
}

/** Ortung für ein neues Foto: die Anfrage vom Auslösen und eine neue danach; die erste gültige zählt. */
export function fuerFoto(vorher, aufnahme, melde = () => {}) {
  const s = { ort: null, grund: '', laeuft: true };
  const nimm = r => { const g = r.ort ? pruefePosition({ coords: { latitude: r.ort.lat, longitude: r.ort.lon, altitude: r.ort.hoehe, accuracy: r.ort.genau }, timestamp: r.ort.zeit }, aufnahme) : r; if (g.ort && !s.ort) s.ort = g.ort; else if (!s.ort) s.grund = g.grund; return !!s.ort; };
  s.fertig = (async () => {
    const a = Promise.resolve(vorher ?? { grund: '' }).then(nimm), b = hole().then(nimm);
    await Promise.race([a.then(ok => ok || b), b.then(ok => ok || a)]);
    s.laeuft = false; melde(s);
  })();
  return s;
}
