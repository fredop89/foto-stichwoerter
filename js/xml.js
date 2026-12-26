// Kleiner, strenger XML-Leser mit Quellpositionen. So kann XMP punktgenau
// ergänzt werden, ohne den übrigen Text neu zu schreiben.
const NAME = /[\p{L}_:][\p{L}\p{N}\p{M}\-._:·]*/uy;
const LEER = /[ \t\r\n]*/y;
const XML_NS = 'http://www.w3.org/XML/1998/namespace';

export class XmlFehler extends Error {}
const fehler = (t, p) => { throw new XmlFehler(`${t} (Stelle ${p})`); };

export function entschluesseln(s, p = 0) {
  return s.replace(/&([^;&]*);|&/g, (ganz, n) => {
    if (n === undefined) fehler('Einzelnes &-Zeichen', p);
    const fest = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    if (Object.hasOwn(fest, n)) return fest[n];
    const m = /^#(?:x([0-9a-fA-F]+)|([0-9]+))$/.exec(n);
    const c = m ? (m[1] ? parseInt(m[1], 16) : parseInt(m[2], 10)) : NaN;
    if (!(c > 0 && c <= 0x10ffff) || (c >= 0xd800 && c <= 0xdfff)) fehler(`Unbekanntes Zeichen &${n};`, p);
    return String.fromCodePoint(c);
  });
}

export function maskieren(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function leseXml(q) {
  let p = 0, wurzel = null;
  const offen = [];
  const name = () => {
    NAME.lastIndex = p;
    const m = NAME.exec(q);
    if (!m) fehler('Name erwartet', p);
    p = NAME.lastIndex;
    return m[0];
  };
  const leer = () => { LEER.lastIndex = p; LEER.exec(q); const weiter = LEER.lastIndex > p; p = LEER.lastIndex; return weiter; };
  const bis = (ende, was) => { const e = q.indexOf(ende, p); if (e < 0) fehler(`${was} nicht beendet`, p); p = e + ende.length; return e; };
  const teile = (n, pos) => {
    const t = n.split(':');
    if (t.length > 2 || t.some(x => !x)) fehler('Ungültiger Name', pos);
    return t.length === 2 ? t : ['', t[0]];
  };
  const raum = (scope, prefix, pos) => {
    if (prefix === 'xml') return XML_NS;
    if (!Object.hasOwn(scope, prefix)) { if (prefix === '') return ''; fehler(`Präfix ${prefix} nicht erklärt`, pos); }
    return scope[prefix];
  };

  while (p < q.length) {
    if (q[p] !== '<') {
      const start = p;
      let e = q.indexOf('<', p); if (e < 0) e = q.length;
      const roh = q.slice(p, e); p = e;
      if (roh.includes(']]>')) fehler('Ungültiger Text', start);
      if (offen.length) offen.at(-1).kinder.push({ text: entschluesseln(roh, start) });
      else if (roh.replace(/^\uFEFF/, '').trim()) fehler('Text außerhalb des Wurzelelements', start);
      continue;
    }
    if (q.startsWith('<?', p)) { bis('?>', 'Anweisung'); continue; }
    if (q.startsWith('<!--', p)) { p += 4; bis('-->', 'Kommentar'); continue; }
    if (q.startsWith('<![CDATA[', p)) {
      if (!offen.length) fehler('CDATA außerhalb', p);
      p += 9; const s = p, e = bis(']]>', 'CDATA');
      offen.at(-1).kinder.push({ text: q.slice(s, e) });
      continue;
    }
    if (q.startsWith('<!', p)) fehler('DOCTYPE ist in XMP nicht erlaubt', p);
    if (q.startsWith('</', p)) {
      const start = p; p += 2;
      const n = name(); leer();
      if (q[p] !== '>') fehler('Ende-Tag unvollständig', p);
      p++;
      const el = offen.pop();
      if (!el || el.name !== n) fehler(`Ende-Tag ${n} passt nicht`, start);
      el.innenEnde = start; el.ende = p;
      continue;
    }
    const start = p; p++;
    const n = name(), attribute = [], scope = Object.assign(Object.create(null), offen.at(-1)?.scope);
    let leerElement = false;
    for (;;) {
      const as = p, abstand = leer();
      if (q[p] === '>') { p++; break; }
      if (q.startsWith('/>', p)) { p += 2; leerElement = true; break; }
      if (p >= q.length) fehler('Tag nicht beendet', start);
      if (!abstand) fehler('Leerzeichen erwartet', p);
      const an = name(); leer();
      if (q[p] !== '=') fehler('= erwartet', p);
      p++; leer();
      const z = q[p];
      if (z !== '"' && z !== "'") fehler('Anführungszeichen erwartet', p);
      p++;
      const s = p, e = bis(z, 'Attribut'), roh = q.slice(s, e);
      if (roh.includes('<')) fehler('< im Attribut', s);
      if (attribute.some(a => a.name === an)) fehler(`Attribut ${an} doppelt`, s);
      attribute.push({ name: an, wert: entschluesseln(roh, s), start: as, ende: p });
    }
    for (const a of attribute) {
      if (a.name === 'xmlns') scope[''] = a.wert;
      else if (a.name.startsWith('xmlns:')) scope[a.name.slice(6)] = a.wert;
    }
    for (const a of attribute) {
      if (a.name === 'xmlns' || a.name.startsWith('xmlns:')) { a.ns = 'xmlns'; a.lokal = a.name; continue; }
      const [pr, lo] = teile(a.name, a.start);
      a.lokal = lo; a.ns = pr ? raum(scope, pr, a.start) : '';
    }
    const [pr, lo] = teile(n, start);
    const el = { name: n, lokal: lo, ns: raum(scope, pr, start), attribute, kinder: [], scope, start, innen: p, innenEnde: p, ende: p, leerElement };
    if (offen.length) offen.at(-1).kinder.push(el);
    else { if (wurzel) fehler('Mehrere Wurzelelemente', start); wurzel = el; }
    if (!leerElement) offen.push(el);
  }
  if (offen.length) fehler(`Element ${offen.at(-1).name} nicht beendet`, p);
  if (!wurzel) fehler('Kein XML-Element', p);
  return wurzel;
}

export const elemente = el => el.kinder.filter(k => k.name);
export const textVon = el => el.kinder.map(k => k.name ? textVon(k) : k.text).join('');
