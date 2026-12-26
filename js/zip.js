// ZIP ohne Kompression (Fotos sind schon komprimiert). Reines Modul.
const TABELLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
export function crc32(b) {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = TABELLE[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const sauber = n => n.replace(/\\/g, '/').split('/').map(t => t.replace(/[\u0000-\u001f<>:"|?*]/g, '_')).filter(t => t && t !== '.' && t !== '..').join('/') || 'Foto.jpg';

/** Eindeutige Namen: Foto.jpg, Foto (2).jpg, … */
export function eindeutig(name, benutzt) {
  const n = sauber(name), m = /^(.*?)(\.[^./]*)?$/s.exec(n);
  let r = n;
  for (let i = 2; benutzt.has(r.toLowerCase()); i++) r = `${m[1]} (${i})${m[2] ?? ''}`;
  benutzt.add(r.toLowerCase());
  return r;
}

export class ZipBauer {
  teile = []; #zentral = []; #laenge = 0; #namen = new Set(); anzahl = 0;
  hinzu(name, bytes, zeit = Date.now()) {
    if (this.anzahl >= 65000 || this.#laenge + bytes.length > 3.9e9) throw new Error('ZIP zu groß');
    const n = new TextEncoder().encode(eindeutig(name, this.#namen)), d = new Date(zeit);
    const jahr = Math.min(Math.max(d.getFullYear(), 1980), 2107);
    const kopf = new Uint8Array(26), v = new DataView(kopf.buffer);
    v.setUint16(0, 20, true); v.setUint16(2, 0x800, true);
    v.setUint16(6, d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1, true);
    v.setUint16(8, (jahr - 1980) << 9 | (d.getMonth() + 1) << 5 | d.getDate(), true);
    v.setUint32(10, crc32(bytes), true); v.setUint32(14, bytes.length, true); v.setUint32(18, bytes.length, true);
    v.setUint16(22, n.length, true);
    const zusatz = new Uint8Array(14); new DataView(zusatz.buffer).setUint32(10, this.#laenge, true);
    this.#zentral.push(Uint8Array.of(0x50, 0x4b, 1, 2, 20, 0), kopf, zusatz, n);
    this.teile.push(Uint8Array.of(0x50, 0x4b, 3, 4), kopf, n, bytes);
    this.#laenge += 30 + n.length + bytes.length; this.anzahl++;
  }
  fertig() {
    const z = this.#zentral.reduce((s, t) => s + t.length, 0), ende = new Uint8Array(22), v = new DataView(ende.buffer);
    v.setUint32(0, 0x06054b50, true); v.setUint16(8, this.anzahl, true); v.setUint16(10, this.anzahl, true);
    v.setUint32(12, z, true); v.setUint32(16, this.#laenge, true);
    return [...this.teile, ...this.#zentral, ende];
  }
}
