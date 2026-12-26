import { lies, aendere, dateiart, FotoFehler } from './jpeg.js';
import { zerlegeStichwoerter, suchform, passt, leseKoordinaten, zeigeOrt, fotoName, zeigeGroesse } from './text.js';
import * as db from './db.js';
import * as standort from './standort.js';
import * as stapel from './stapel.js';
import { ZipBauer, eindeutig } from './zip.js';

const $ = id => document.getElementById(id);
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const ALS_APP = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const TEIL_ZAHL = 10, TEIL_BYTES = 50e6, ZIP_BYTES = 100e6;

function h(tag, props = {}, ...kinder) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (k.startsWith('aria') || k === 'role') e.setAttribute(k, v); else e[k] = v;
  e.append(...kinder.filter(k => k !== null && k !== undefined));
  return e;
}
/** Wie replaceChildren, lässt aber null weg, statt es als Wort „null“ anzuzeigen. */
const fuelle = (e, ...kinder) => e.replaceChildren(...kinder.filter(k => k !== null && k !== undefined));
const mal = (n, eins, viele) => `${n.toLocaleString('de-DE')} ${n === 1 ? eins : viele}`;
const fotosWort = n => mal(n, 'Foto', 'Fotos');
const fehlerText = e => e?.name === 'QuotaExceededError' ? 'Der Speicher ist voll. Sichere und lösche ältere Fotos in der App.' : e?.message || String(e);

let meldeUhr;
function melde(text, art = '') {
  const m = $('meldung');
  m.textContent = text; m.className = art;
  m.hidePopover?.(); m.showPopover?.(); m.classList.add('an');
  clearTimeout(meldeUhr);
  meldeUhr = setTimeout(() => { m.classList.remove('an'); m.hidePopover?.(); }, art === 'fehler' ? 9000 : 4500);
}
function meldungWeg() { clearTimeout(meldeUhr); $('meldung').classList.remove('an'); $('meldung').hidePopover?.(); }
const sicher = tun => async (...a) => { try { return await tun(...a); } catch (e) { console.error(e); melde(fehlerText(e), 'fehler'); } };

function frage(titel, text, ja, nein = 'Abbrechen') {
  $('q-titel').textContent = titel; $('q-text').textContent = text; $('q-ja').textContent = ja; $('q-nein').textContent = nein;
  const d = $('d-frage');
  meldungWeg();
  return new Promise(r => {
    d.returnValue = 'nein';
    $('q-ja').onclick = () => d.close('ja');
    $('q-nein').onclick = () => d.close('nein');
    d.onclose = () => r(d.returnValue === 'ja');
    d.showModal();
  });
}

// ------------------------------------------------------------ Bestand
let fotos = [];
const nachZeit = () => fotos.sort((a, b) => b.zeit - a.zeit);
const foto = id => fotos.find(f => f.id === id);
let kette = Promise.resolve();
const nacheinander = tun => { const r = kette.then(tun); kette = r.catch(() => {}); return r; };

function bitteDauerhaft() { navigator.storage?.persist?.().catch(() => {}); }

function haeufig() {
  const z = new Map();
  try { for (const [t, n] of JSON.parse(localStorage.getItem('stichwoerter') ?? '[]')) z.set(t, n); } catch { /* leer */ }
  return z;
}
function merkeHaeufig(tags) {
  const z = haeufig();
  for (const t of tags) z.set(t, (z.get(t) ?? 0) + 1);
  try { localStorage.setItem('stichwoerter', JSON.stringify([...z].sort((a, b) => b[1] - a[1]).slice(0, 300))); } catch { /* nicht wichtig */ }
}

// ------------------------------------------------------------ Eingabefeld für Stichwörter
let feldNr = 0;
function tagFeld(ziel, start = []) {
  let tags = [...start];
  const id = `tagfeld-${++feldNr}`;
  const chips = h('div', { className: 'chips' }), vor = h('div', { className: 'chips vorschlaege', 'aria-label': 'Vorschläge', role: 'group' });
  const feld = h('textarea', { id, rows: 1, placeholder: 'Hund, Garten, Oma', autocomplete: 'off', enterKeyHint: 'done' });
  const nimm = text => { for (const t of zerlegeStichwoerter(text)) if (!tags.some(x => x.toLowerCase() === t.toLowerCase())) tags.push(t); };
  const zeichne = () => {
    chips.replaceChildren(...tags.map(t => h('button', { type: 'button', className: 'chip', 'aria-label': `${t} entfernen`, onclick: () => { tags = tags.filter(x => x !== t); zeichne(); } }, t, h('span', { 'aria-hidden': 'true' }, '×'))));
    chips.hidden = !tags.length;
    const da = new Set(tags.map(t => t.toLowerCase())), an = suchform(feld.value.trim());
    const v = [...haeufig().keys()].filter(t => !da.has(t.toLowerCase()) && suchform(t).includes(an)).slice(0, 8);
    vor.replaceChildren(...v.map(t => h('button', { type: 'button', className: 'chip vor', onclick: () => { feld.value = ''; nimm(t); zeichne(); } }, `+ ${t}`)));
    vor.hidden = !v.length;
  };
  feld.oninput = () => {
    const m = /^([^]*)[,;\n]([^]*)$/.exec(feld.value);
    if (m) { nimm(m[1]); feld.value = m[2].trimStart(); }
    zeichne();
  };
  feld.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); nimm(feld.value); feld.value = ''; zeichne(); } };
  ziel.replaceChildren(h('label', { htmlFor: id, className: 'klein' }, 'Mit Komma trennen'), feld, chips, vor);
  zeichne();
  return { werte: () => { nimm(feld.value); feld.value = ''; zeichne(); return [...tags]; }, fokus: () => feld.focus() };
}

// ------------------------------------------------------------ Bilder
async function vorschau(bytes) {
  try {
    const b = await createImageBitmap(new Blob([bytes])), k = Math.min(1, 480 / Math.min(b.width, b.height));
    const c = h('canvas', { width: Math.max(1, Math.round(b.width * k)), height: Math.max(1, Math.round(b.height * k)) });
    c.getContext('2d').drawImage(b, 0, 0, c.width, c.height); b.close();
    const klein = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.8));
    c.width = c.height = 0;
    return klein ? await klein.arrayBuffer() : null;
  } catch { return null; }
}

const beobachter = new IntersectionObserver(liste => {
  for (const e of liste) if (e.isIntersecting) {
    beobachter.unobserve(e.target);
    db.thumb(e.target.dataset.id).then(b => {
      if (!b) { e.target.classList.add('ohnebild'); return; }
      const u = URL.createObjectURL(new Blob([b], { type: 'image/jpeg' })), i = e.target.querySelector('img');
      i.onload = i.onerror = () => URL.revokeObjectURL(u);
      i.src = u;
    }).catch(() => e.target.classList.add('ohnebild'));
  }
}, { rootMargin: '300px' });

function raster(ziel, liste) {
  for (const k of ziel.children) beobachter.unobserve(k);
  ziel.replaceChildren(...liste.map(f => {
    const text = f.format !== 'JPEG' ? f.format : f.tags.join(', ') || 'Ohne Stichwort';
    const b = h('button', { className: f.tags.length ? 'kachel' : 'kachel leer', onclick: () => zeigeDetail(f.id), 'aria-label': `Foto öffnen: ${text}` }, h('img', { alt: '' }), h('span', {}, text));
    b.dataset.id = f.id; beobachter.observe(b);
    return b;
  }));
}

let suchMenge = 300;
function zeichneAlles() {
  nachZeit();
  raster($('zuletzt'), fotos.slice(0, 6)); $('t-zuletzt').hidden = !fotos.length;
  const offen = fotos.filter(f => !f.gesichert).length;
  $('ungesichert').hidden = !offen;
  $('ungesichert').firstElementChild.textContent = offen === 1 ? '1 Foto liegt nur in dieser App.' : `${fotosWort(offen)} liegen nur in dieser App.`;
  zeichneSuche();
  $('export-info').textContent = fotos.length ? `${fotosWort(fotos.length)} in der Bibliothek, zusammen ${zeigeGroesse(fotos.reduce((s, f) => s + f.groesse, 0))}.` : 'Die Bibliothek ist noch leer.';
  $('export').disabled = !fotos.length;
}
function zeichneSuche() {
  const an = b => $(b).getAttribute('aria-pressed') === 'true';
  const liste = fotos.filter(f => passt(f.tags, $('suchfeld').value) && (!an('f-ohne') || !f.tags.length) && (!an('f-offen') || !f.gesichert));
  $('treffer').textContent = !fotos.length ? 'Noch keine Fotos. Mach ein Foto oder hol welche unter „Ordner“ herein.' : liste.length ? fotosWort(liste.length) : 'Kein Foto gefunden.';
  raster($('raster'), liste.slice(0, suchMenge));
  if (liste.length > suchMenge) $('raster').append(h('button', { className: 'zweit mehr', onclick: () => { suchMenge += 300; zeichneSuche(); } }, 'Mehr anzeigen'));
}

async function zeigeSpeicher() {
  const s = await navigator.storage?.estimate?.().catch(() => null), fest = await navigator.storage?.persisted?.().catch(() => false);
  $('speicher').textContent = s?.quota ? `${zeigeGroesse(s.usage)} belegt, bis zu ${zeigeGroesse(s.quota)} möglich. ${fest ? 'Der Speicher ist als dauerhaft markiert.' : 'Der Speicher ist nicht als dauerhaft markiert: Bei Platzmangel darf das Gerät ihn leeren.'}` : 'Dieser Browser nennt keine Speichergröße.';
  $('speicher-balken').hidden = !s?.quota;
  if (s?.quota) $('speicher-balken').value = s.usage / s.quota;
}

function gehe(ziel) {
  for (const s of document.querySelectorAll('main > section')) s.hidden = s.id !== `s-${ziel}`;
  for (const b of document.querySelectorAll('nav button')) if (b.dataset.ziel === ziel) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  meldungWeg();
  if (ziel === 'mehr') zeigeSpeicher();
  scrollTo(0, 0);
}

// ------------------------------------------------------------ Foto machen
let klick = 0, ortung = null;
const aufnahmeOrt = new Map();
const mitOrt = () => $('standort-an').checked;

function kamera() {
  klick = Date.now();
  ortung = mitOrt() ? standort.hole() : null;
  $('kamera-datei').value = '';
  $('kamera-datei').click(); // muss direkt im Fingertipp passieren
}

/** Am Mac öffnet sich statt der Kamera eine Dateiauswahl: Alte Fotos bekommen nicht den heutigen Ort. */
function geradeEntstanden(datei, info) {
  const jetzt = Date.now();
  return datei.lastModified >= klick - 60000 && (!info?.datum || Math.abs(jetzt - info.datum) < 600000);
}

const UNLESBAR = 'Im Foto stehen Standortangaben, die sich nicht sicher lesen lassen. Sie bleiben unverändert';
async function neuesFoto(datei) {
  const aufnahme = Date.now(), bytes = new Uint8Array(await datei.arrayBuffer()), format = dateiart(bytes);
  let info = null, fehler = '';
  if (format === 'JPEG') try { info = lies(bytes); } catch (e) { fehler = e.message; }
  const frisch = geradeEntstanden(datei, info);
  const f = {
    id: crypto.randomUUID(), name: fotoName(datei.name, aufnahme), zeit: info?.datum ?? (frisch ? aufnahme : datei.lastModified), format, fehler,
    tags: info?.tags ?? [], gps: info?.gps ?? null, ortUnklar: !!info?.ortUnklar, groesse: bytes.length, gesichert: false, hash: await db.hash(bytes),
  };
  // Zuerst das Foto sichern, erst danach nach Stichwörtern fragen.
  try { await db.neu(f, bytes, await vorschau(bytes)); } catch (e) { return retten(f, bytes, e); }
  bitteDauerhaft();
  fotos.push(f); zeichneAlles();
  if (format !== 'JPEG' || fehler) {
    // Für eine spätere JPEG-Kopie: Der Standort gehört zum Moment der Aufnahme.
    if (mitOrt() && frisch) aufnahmeOrt.set(f.id, standort.fuerFoto(ortung, aufnahme, zeigeEditorOrt));
    return zeigeDetail(f.id);
  }
  const ort = f.gps ? { vorhanden: true } : f.ortUnklar ? { grund: UNLESBAR, laeuft: false, fertig: Promise.resolve() } : !mitOrt() ? { aus: true }
    : frisch ? standort.fuerFoto(ortung, aufnahme, zeigeEditorOrt) : { grund: 'Das Foto ist nicht gerade eben entstanden', laeuft: false, fertig: Promise.resolve() };
  editor(f, bytes, ort);
}

function retten(f, bytes, e) {
  const x = { id: f.id, name: f.name, groesse: bytes.length, zeit: f.zeit, lade: async () => bytes };
  melde(fehlerText(e), 'fehler');
  exportiere('Foto nicht verlieren', `Das Foto ließ sich nicht in der App speichern (${fehlerText(e)}). Sichere es jetzt direkt:`, [x], true);
}

let ed = null;
const entwurf = new Map(); // Eingaben, die sich nicht speichern ließen
function zeigeEditorOrt() {
  const o = ed?.ort, p = $('e-ort');
  p.hidden = !o || o.aus; if (!o || o.aus) return;
  p.className = 'ort';
  if (o.vorhanden) p.textContent = `Standort steht schon im Foto: ${zeigeOrt(ed.f.gps)}`;
  else if (o.ort) p.textContent = `Standort: ${zeigeOrt(o.ort)}${o.ort.genau ? ` (auf etwa ${Math.round(o.ort.genau)} m genau)` : ''}`;
  else if (o.laeuft) p.textContent = 'Standort wird gesucht …';
  else { p.textContent = `Kein Standort: ${o.grund}`; p.classList.add('ohne'); }
}

function bildSetzen(img, bytes) {
  if (img.dataset.url) URL.revokeObjectURL(img.dataset.url);
  img.dataset.url = bytes ? URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' })) : '';
  if (bytes) img.src = img.dataset.url; else img.removeAttribute('src');
}

function editor(f, bytes, ort = null, griff = null) {
  ed = { f, bytes, griff, ort, neu: !!ort, feld: tagFeld($('e-tags'), entwurf.get(f.id) ?? f.tags) };
  $('e-titel').textContent = ort ? 'Was ist auf dem Foto?' : 'Stichwörter bearbeiten';
  $('e-weiter').hidden = !ort;
  $('e-abbruch').textContent = ort ? 'Ohne Stichwörter behalten' : 'Abbrechen';
  bildSetzen($('e-bild'), bytes);
  zeigeEditorOrt();
  $('d-editor').showModal();
  ed.feld.fokus();
}

/** Schreibt Stichwörter und/oder Standort in ein Foto der Bibliothek. Immer über nacheinander() aufrufen. */
async function schreibe(id, { tags = null, ort = null }) {
  const f = foto(id); if (!f) return null; // inzwischen gelöscht
  const alt = await db.daten(id);
  const e = aendere(alt, { hinzufuegen: tags ?? [], entfernen: tags ? f.tags.filter(t => !tags.includes(t)) : [], ort });
  if (e.geaendert) {
    const neu = { ...f, tags: e.tags, gps: e.gps, ortUnklar: e.ortUnklar, groesse: e.bytes.length, gesichert: false, hash: await db.hash(e.bytes) };
    await db.ersetze(neu, e.bytes, { ...f }, alt);
    Object.assign(f, neu);
  }
  return e;
}

/** Trägt den Standort nach, sobald er da ist. Rückgabe: Hinweis, falls keiner ins Foto kam. */
async function trageOrtNach(id, ort) {
  if (!ort || ort.aus || ort.vorhanden) return '';
  if (ort.laeuft) await Promise.race([ort.fertig, new Promise(r => setTimeout(r, 12000))]);
  if (!ort.ort) return `Kein Standort: ${ort.grund || 'Ortung dauert zu lange'}`;
  try {
    const e = await nacheinander(() => schreibe(id, { ort: ort.ort }));
    return e?.ortUnklar ? `Kein Standort: ${UNLESBAR}` : '';
  } catch (e) { console.warn(e); return `Kein Standort: ${fehlerText(e)}`; }
}

function editorFertig({ behalten = false, weiter = false } = {}) {
  if (!ed) return;
  const { f, ort, neu, feld, griff, bytes } = ed, tags = behalten ? [...f.tags] : feld.werte(), beiKlick = klick;
  ed = null;
  $('d-editor').close(); bildSetzen($('e-bild'), null);
  if (griff) { if (!behalten) schreibeDirekt(griff, f, bytes, tags); return; }
  if (behalten) entwurf.delete(f.id);
  if (behalten && !neu) return zeigeDetail(f.id);
  // Die Einzelansicht darf sich nicht über ein inzwischen begonnenes nächstes Foto legen.
  const zeige = () => { if (detailId === f.id || (!weiter && klick === beiKlick && !document.querySelector('dialog[open]'))) return zeigeDetail(f.id); };
  (async () => {
    // Stichwörter sofort sichern, erst danach auf die Ortung warten.
    try { await nacheinander(() => schreibe(f.id, { tags })); entwurf.delete(f.id); merkeHaeufig(tags); } catch (e) {
      console.error(e); entwurf.set(f.id, tags);
      const hinweis = await trageOrtNach(f.id, ort);
      zeichneAlles(); await zeige();
      return melde(`Das Foto ist in der App, aber die Stichwörter fehlen: ${fehlerText(e)} Unter „Stichwörter bearbeiten“ stehen sie noch da. ${hinweis}`, 'fehler');
    }
    zeichneAlles();
    if (ort?.laeuft) melde('Stichwörter gespeichert. Standort wird gesucht …');
    const hinweis = await trageOrtNach(f.id, ort);
    if (!foto(f.id)) return;
    zeichneAlles();
    melde(hinweis ? `Gespeichert. ${hinweis}` : neu && f.gps ? 'Gespeichert, mit Standort.' : 'Gespeichert.', hinweis ? 'warnung' : '');
    await zeige();
  })();
  if (weiter) kamera();
}

/** Einzelnes Foto direkt in seiner Datei ändern (nur Browser mit Dateizugriff). */
const schreibeDirekt = sicher(async (griff, f, bytes, tags) => {
  if (await griff.requestPermission({ mode: 'readwrite' }) !== 'granted') throw new Error('Keine Schreiberlaubnis. Das Foto wurde nicht geändert.');
  const e = aendere(bytes, { hinzufuegen: tags, entfernen: f.tags.filter(t => !tags.includes(t)) });
  if (e.geaendert) await stapel.schreibeSicher(griff, bytes, e.bytes);
  merkeHaeufig(tags);
  melde(e.geaendert ? `Gespeichert: ${f.name}` : 'Nichts geändert.');
});

// ------------------------------------------------------------ Teilen / Laden
const TYP = { JPEG: 'image/jpeg', HEIC: 'image/heic', PNG: 'image/png' };
const alsDatei = (name, bytes, typ) => new File([].concat(bytes), name.split('/').pop(), { type: typ ?? (/\.hei[cf]$/i.test(name) ? 'image/heic' : /\.png$/i.test(name) ? 'image/png' : 'image/jpeg') });
const teilbar = dateien => { try { return !!navigator.canShare?.({ files: dateien }); } catch { return false; } };

function ladeHerunter(datei) {
  const u = URL.createObjectURL(datei), a = h('a', { href: u, download: datei.name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 60000);
}
/** true = weitergegeben. Muss ohne vorheriges Warten direkt im Fingertipp aufgerufen werden. */
async function teile(dateien) {
  try { await navigator.share({ files: dateien }); return true; } catch (e) {
    if (e.name === 'AbortError') return false;
    throw e.name === 'NotAllowedError' ? new Error('Teilen wurde blockiert. Tippe bitte noch einmal.') : e;
  }
}
/** Merkt sich „weitergegeben“, aber nur für genau die Fassung, die weitergegeben wurde. liste = [{id, hash}] */
async function alsGesichert(liste) {
  for (const x of liste) await nacheinander(async () => { const f = foto(x.id); if (f && !f.gesichert && f.hash === x.hash) { await db.merke({ ...f, gesichert: true }); f.gesichert = true; } });
  zeichneAlles();
}

// ------------------------------------------------------------ Einzelansicht
let detailBild = null, detailId = null;
async function zeigeDetailRoh(id) {
  const f = foto(id); if (!f) return;
  const bytes = await db.daten(id), datei = alsDatei(f.name, bytes, TYP[f.format] ?? 'application/octet-stream');
  const hash = await db.hash(bytes);
  detailId = id;
  const d = $('d-detail'), jpeg = f.format === 'JPEG' && !f.fehler;
  if (detailBild) URL.revokeObjectURL(detailBild);
  detailBild = URL.createObjectURL(datei);
  const bild = h('img', { src: detailBild, alt: f.tags.length ? `Foto: ${f.tags.join(', ')}` : 'Foto ohne Stichwort', onerror: () => bild.replaceWith(h('p', { className: 'hinweis' }, `${f.format}-Bild: Dieser Browser kann es nicht anzeigen.`)) });
  const gesichert = async () => { await alsGesichert([{ id, hash }]); zeigeStatus(); };
  const status = h('p', { className: 'klein' });
  const zeigeStatus = () => { status.textContent = `${f.name} · ${new Date(f.zeit).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })} · ${zeigeGroesse(f.groesse)} · ${f.gesichert ? 'weitergegeben' : 'nur in dieser App'}`; };
  zeigeStatus();
  $('detail').replaceChildren(bild,
    jpeg ? h('div', { className: 'chips' }, ...(f.tags.length ? f.tags.map(t => h('span', { className: 'chip fest' }, t)) : [h('span', { className: 'klein' }, 'Ohne Stichwort')]))
      : h('p', { className: 'hinweis warn' }, f.fehler ? `In dieses Foto kann die App nichts eintragen: ${f.fehler} Es bleibt unverändert.` : `Dieses Foto ist kein JPEG, sondern ${f.format}. Stichwörter und Standort lassen sich darin nicht speichern. Das Original bleibt unverändert.`),
    h('p', { className: f.gps ? 'ort' : 'ort ohne' }, f.gps ? `Standort: ${zeigeOrt(f.gps)}` : f.ortUnklar ? 'Standort im Foto ist nicht sicher lesbar' : 'Kein Standort'), status);
  const k = [], teilen = teilbar([datei]), laden = h('button', { className: teilen ? 'zweit' : 'haupt', onclick: sicher(async () => { ladeHerunter(datei); await gesichert(); }) }, 'Als Datei laden');
  if (teilen) k.push(h('button', { className: 'haupt', id: 'in-fotos', onclick: sicher(async () => { if (await teile([datei])) { await gesichert(); melde('Weitergegeben.'); } }) }, 'In Fotos sichern'),
    h('p', { className: 'klein' }, 'Tippe im nächsten Fenster auf „Bild sichern“.'));
  k.push(laden);
  if (jpeg) k.push(h('button', { className: 'zweit', id: 'd-bearbeiten', onclick: () => { d.close(); editor(f, bytes); } }, 'Stichwörter bearbeiten'));
  else if (f.format !== 'JPEG') k.push(h('button', { className: 'zweit', id: 'd-umwandeln', onclick: sicher(() => umwandeln(f, bytes)) }, 'Als JPEG kopieren …'));
  k.push(h('button', { className: 'text rot', id: 'd-loeschen', onclick: sicher(async () => {
    if (!await frage('Foto löschen?', f.gesichert ? 'Du hast es schon weitergegeben. Ob es wirklich in „Fotos“ oder als Datei angekommen ist, kann die App nicht prüfen. Sieh dort erst nach. Hier ist es nach dem Löschen weg.' : 'Dieses Foto liegt nur in dieser App. Nach dem Löschen ist es weg.', 'Löschen')) return;
    await nacheinander(async () => { await db.loesche(id); fotos = fotos.filter(x => x.id !== id); }); d.close(); zeichneAlles(); melde('Gelöscht.');
  }) }, 'Löschen'), h('button', { className: 'text', id: 'd-zu', onclick: () => d.close() }, 'Schließen'));
  $('detail-knoepfe').replaceChildren(...k);
  if (!d.open) d.showModal();
  $('detail').scrollTop = 0;
}
const zeigeDetail = sicher(zeigeDetailRoh);

async function umwandeln(f, bytes) {
  let b;
  try { b = await createImageBitmap(new Blob([bytes])); } catch { throw new Error(`Dieser Browser kann ${f.format} nicht lesen. Das Foto bleibt, wie es ist.`); }
  if (!await frage('Kopie als JPEG anlegen?', 'Das Bild wird dafür neu komprimiert. Aufnahmedaten und Standort aus dem Original stehen nicht in der Kopie. Das Original bleibt zusätzlich erhalten.', 'JPEG anlegen')) return b.close();
  const c = h('canvas', { width: b.width, height: b.height });
  c.getContext('2d').drawImage(b, 0, 0); b.close();
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.92));
  if (blob?.type !== 'image/jpeg') throw new Error('Umwandeln hat nicht geklappt.');
  const j = new Uint8Array(await blob.arrayBuffer());
  const n = { ...f, id: crypto.randomUUID(), name: f.name.replace(/\.[^.]*$/, '') + '.jpg', format: 'JPEG', fehler: '', tags: [], gps: null, ortUnklar: false, groesse: j.length, gesichert: false, hash: await db.hash(j) };
  await db.neu(n, j, await vorschau(j));
  fotos.push(n); zeichneAlles(); $('d-detail').close(); editor(n, j, aufnahmeOrt.get(f.id) ?? null);
}

// ------------------------------------------------------------ Export in Paketen
/** Knöpfe zum Sichern: liste = [{id,name,groesse,zeit,lade()}]; fertig(teilliste) nach dem Weitergeben. */
function paketBox(liste, fertig = async () => {}) {
  const box = h('div', { className: 'pakete' }), zipTeile = stapel.pakete(liste, 60000, ZIP_BYTES);
  const teile_ = stapel.pakete(liste, TEIL_ZAHL, TEIL_BYTES), stand = h('p', { role: 'status' });
  const kannTeilen = teilbar([alsDatei('Foto.jpg', new Uint8Array(1))]);
  const foto1 = h('button', { className: 'haupt', type: 'button' }), zip1 = h('button', { className: kannTeilen ? 'zweit' : 'haupt', type: 'button' }), zip2 = h('div', { className: 'knoepfe' });
  let i = 0, z = 0, weg = 0;
  const naechstesPaket = async () => {
    if (i >= teile_.length) { foto1.hidden = true; stand.textContent = 'Alle Fotos wurden weitergegeben.'; return; }
    const p = teile_[i];
    foto1.disabled = true; foto1.textContent = 'Wird vorbereitet …';
    const namen = new Set(), dateien = [];
    for (const x of p) dateien.push(alsDatei(eindeutig(x.name.split('/').pop(), namen), await x.lade()));
    if (!teilbar(dateien)) { foto1.hidden = true; stand.textContent = 'Diese Fotos lassen sich hier nicht teilen. Nimm das ZIP.'; return; }
    foto1.textContent = teile_.length > 1 ? `${mal(p.length, 'Bild', 'Bilder')} in „Fotos“ sichern (${i + 1} von ${teile_.length})` : `${mal(p.length, 'Bild', 'Bilder')} in „Fotos“ sichern`;
    foto1.disabled = false;
    foto1.onclick = sicher(async () => {
      if (!await teile(dateien)) return;
      i++; weg += p.length;
      stand.textContent = `${weg} von ${liste.length} weitergegeben.`;
      await fertig(p); await naechstesPaket();
    });
  };
  const zipText = () => { zip1.textContent = zipTeile.length > 1 ? `ZIP ${z + 1} von ${zipTeile.length} erstellen` : 'Als ZIP erstellen'; };
  zip1.onclick = sicher(async () => {
    const p = zipTeile[z]; zip1.disabled = true;
    try {
      const b = new ZipBauer();
      for (const x of p) { b.hinzu(x.name, await x.lade(), x.zeit); zip1.textContent = `ZIP: ${b.anzahl} von ${p.length} …`; }
      const datei = alsDatei(`Foto-Stichwoerter_${new Date().toISOString().slice(0, 10)}${zipTeile.length > 1 ? `_Teil${z + 1}` : ''}.zip`, b.fertig(), 'application/zip');
      const danach = sicher(async () => { await fertig(p); zip2.replaceChildren(h('p', { className: 'klein' }, 'Prüfe, ob das ZIP wirklich angekommen ist, bevor du etwas löschst.')); if (++z < zipTeile.length) { zip1.hidden = false; zipText(); } });
      zip1.hidden = true;
      fuelle(zip2, h('p', {}, `ZIP ist fertig: ${zeigeGroesse(datei.size)}.`), h('button', { className: 'haupt zip-laden', type: 'button', onclick: () => { ladeHerunter(datei); danach(); } }, 'ZIP laden'),
        teilbar([datei]) ? h('button', { className: 'zweit', type: 'button', onclick: sicher(async () => { if (await teile([datei])) await danach(); }) }, 'ZIP teilen (z. B. „In Dateien sichern“)') : null);
    } finally { zip1.disabled = false; if (!zip1.hidden) zipText(); }
  });
  zipText();
  box.append(stand, ...(kannTeilen ? [foto1, h('p', { className: 'klein' }, 'Wähle im nächsten Fenster „Bilder sichern“.')] : []), zip1, zip2);
  if (kannTeilen) sicher(naechstesPaket)();
  return box;
}
const ausBibliothek = liste => liste.map(f => {
  const x = { id: f.id, name: f.name, groesse: f.groesse, zeit: f.zeit, lade: async () => { const b = await db.daten(f.id); x.hash = await db.hash(b); return b; } };
  return x;
});
let nurHier = false; // true: Das Foto im Dialog ist sonst nirgends gespeichert
function exportiere(titel, text, liste, ungespeichert = false) {
  nurHier = ungespeichert;
  $('x-titel').textContent = titel;
  $('x-inhalt').replaceChildren(h('p', {}, text), paketBox(liste, async p => { nurHier = false; await alsGesichert(p); }));
  if (!$('d-export').open) $('d-export').showModal();
}

// ------------------------------------------------------------ Ordner / viele Fotos
let st = null, stopp = false;
const DIREKT = typeof globalThis.showDirectoryPicker === 'function';
const ORDNER = 'webkitdirectory' in HTMLInputElement.prototype;

async function neuerStapel(s) {
  st = s;
  $('ergebnis').hidden = true; $('stapel-wahl').hidden = true; $('stapel').hidden = false;
  $('unter-zeile').hidden = s.art === 'fotos';
  $('in-bibliothek').checked = s.art === 'fotos';
  // Jeder Stapel beginnt wieder mit „Nicht ändern“.
  $('stapel').elements.ort.value = 'nein'; $('ueberschreiben').checked = false; $('koordinaten').value = ''; $('stapel').onchange();
  s.feld = tagFeld($('stapel-tags'));
  await pruefeStapel();
}
async function pruefeStapel() {
  const s = st, knopf = $('stapel').querySelector('[type=submit]');
  knopf.disabled = true; $('stapel-info').textContent = 'Dateien werden geprüft …';
  s.lauf = (s.lauf ?? 0) + 1; const lauf = s.lauf;
  const quellen = await s.quellen(s.art === 'fotos' || $('unterordner').checked);
  const p = await stapel.pruefeListe(quellen, n => { if (st === s && s.lauf === lauf) $('stapel-info').textContent = `${n} Dateien geprüft …`; });
  if (st !== s || s.lauf !== lauf) return;
  Object.assign(s, p);
  $('stapel-info').textContent = `${s.name}: ${p.bereit.length ? `${mal(p.bereit.length, 'JPEG-Foto', 'JPEG-Fotos')} gefunden` : 'keine JPEG-Fotos gefunden'}${p.uebersprungen.length ? `, ${mal(p.uebersprungen.length, 'andere Datei wird', 'andere Dateien werden')} übersprungen` : ''}.`;
  knopf.disabled = !p.bereit.length;
}
function stapelZu() { st = null; $('unterordner').disabled = false; $('stapel').hidden = true; $('stapel-wahl').hidden = false; }

async function ausgabeNeu(name, bytes, zeit) { await db.ausgabeNeu({ id: crypto.randomUUID(), name, groesse: bytes.length, zeit, weg: false }, bytes); }

async function starteStapel() {
  const s = st, knopf = $('stapel').querySelector('[type=submit]'), art = $('stapel').elements.ort.value;
  if (!s || knopf.disabled) return;
  let ort = null;
  if (art === 'eingabe') { ort = leseKoordinaten($('koordinaten').value); if (!ort) return melde('Die Koordinaten sind nicht lesbar. Beispiel: 50.96, 6.12', 'fehler'); }
  if (art === 'aktuell') {
    melde('Standort wird gesucht …');
    knopf.disabled = $('unterordner').disabled = true;
    const r = await standort.hole();
    if (st !== s) return; // währenddessen abgebrochen
    knopf.disabled = $('unterordner').disabled = false;
    if (!r.ort) return melde(`Kein Standort: ${r.grund}. Es wurde nichts geändert.`, 'fehler');
    // Ohne Uhrzeit: Die alten Fotos sind ja nicht jetzt entstanden.
    ort = { lat: r.ort.lat, lon: r.ort.lon, hoehe: r.ort.hoehe };
  }
  const tags = s.feld.werte(), ueber = !!ort && $('ueberschreiben').checked, bib = $('in-bibliothek').checked, nurHolen = !tags.length && !ort;
  if (nurHolen && !bib) return melde('Gib mindestens ein Stichwort ein, wähle einen Standort oder schalte „Auch in diese App übernehmen“ ein.', 'fehler');
  const was = [tags.length ? `Stichwörter: ${tags.join(', ')}.` : '', ort ? `Standort: ${zeigeOrt(ort)}, ${ueber ? 'auch in Fotos, die schon einen haben' : 'nur in Fotos ohne Standort'}.` : ''].filter(Boolean).join(' ');
  const wo = s.direkt ? `Die Fotos im Ordner „${s.name}“ werden direkt geändert. Ihr Änderungsdatum wird dabei neu.` : 'Deine Originale bleiben, wie sie sind. Du bekommst geänderte Kopien.';
  if (!await (nurHolen ? frage(`${fotosWort(s.bereit.length)} übernehmen?`, 'Die Fotos kommen unverändert in diese App. Hier kannst du sie suchen und bearbeiten. Deine Originale bleiben, wie sie sind.', 'Übernehmen')
    : frage(`${fotosWort(s.bereit.length)} bearbeiten?`, `${was} ${wo}`, 'Starten')) || st !== s) return;

  s.nurHolen = nurHolen;
  stopp = false; $('stapel').hidden = true; $('lauf').hidden = false; $('lauf-stopp').disabled = false;
  bitteDauerhaft();
  const danach = bib ? async (q, bytes, e) => {
    const x = await db.hash(bytes); if (await db.perHash(x)) return;
    const zeit = lies(bytes).datum ?? await q.zeit();
    const f = { id: crypto.randomUUID(), name: fotoName(q.pfad.split('/').pop(), zeit), zeit, format: 'JPEG', fehler: '', tags: e.tags, gps: e.gps, ortUnklar: e.ortUnklar, groesse: bytes.length, gesichert: s.direkt || !e.geaendert, hash: x };
    await db.neu(f, bytes, await vorschau(bytes)); fotos.push(f);
  } : null;
  let r;
  try {
    r = await stapel.bearbeite(s.bereit, { hinzufuegen: tags, ort, ueberschreiben: ueber }, {
      danach, abbruch: () => stopp,
      fortschritt: (i, n, pfad) => { $('lauf-balken').value = n ? i / n : 1; $('lauf-text').textContent = pfad ? `${i + 1} von ${n}: ${pfad}` : `${i} von ${n}`; },
    });
  } finally { $('lauf').hidden = true; }
  merkeHaeufig(tags); stapelZu(); zeichneAlles();
  zeigeErgebnis(r, s); await zeigeAusgabe();
}

function zeigeErgebnis(r, s) {
  const zeile = (n, t) => h('li', {}, h('strong', {}, n.toLocaleString('de-DE')), ` ${t}`);
  const gruende = new Map();
  for (const u of s.uebersprungen) gruende.set(u.grund, (gruende.get(u.grund) ?? 0) + 1);
  const liste = (titel, x) => h('details', {}, h('summary', {}, titel), h('ul', {}, ...x.slice(0, 200).map(u => h('li', {}, `${u.pfad}: ${u.grund}`)), x.length > 200 ? h('li', {}, `… und ${x.length - 200} weitere`) : null));
  fuelle($('ergebnis'), h('h2', {}, r.halt ? `Angehalten: ${r.halt}` : r.abgebrochen ? 'Abgebrochen' : 'Fertig'),
    h('ul', { className: 'zahlen' }, zeile(r.geaendert, 'geändert'), zeile(r.unveraendert, s.nurHolen ? 'unverändert übernommen oder schon in der App' : 'unverändert (stand schon alles drin)'),
      zeile(s.uebersprungen.length, `übersprungen${gruende.size ? ` (${[...gruende].map(([g, n]) => `${n}× ${g}`).join(', ')})` : ''}`), zeile(r.fehler.length, 'Fehler'),
      r.offen ? zeile(r.offen, 'nicht mehr bearbeitet') : null),
    r.ortBehalten ? h('p', {}, `In ${fotosWort(r.ortBehalten)} stand schon ein Standort. Er wurde nicht geändert.`) : null,
    r.ortUnklar.length ? h('p', {}, `In ${fotosWort(r.ortUnklar.length)} stehen Standortangaben, die sich nicht sicher lesen lassen. Sie wurden nicht angefasst.`) : null,
    r.ortUnklar.length ? liste('Unlesbare Standorte anzeigen', r.ortUnklar) : null,
    r.bibFehler.length ? h('p', {}, `${mal(r.bibFehler.length, 'Foto ließ', 'Fotos ließen')} sich nicht in diese App übernehmen.${s.nurHolen ? '' : ' Die Änderung selbst hat geklappt.'}`) : null,
    r.bibFehler.length ? liste('Nicht übernommene anzeigen', r.bibFehler) : null,
    r.fehler.length ? liste('Fehler anzeigen', r.fehler) : null, s.uebersprungen.length ? liste('Übersprungene anzeigen', s.uebersprungen) : null);
  $('ergebnis').hidden = false; scrollTo(0, 0);
}

async function zeigeAusgabe() {
  const alle = await db.ausgabeListe(), a = $('ausgabe');
  a.hidden = !alle.length; if (!alle.length) return a.replaceChildren();
  const offen = alle.filter(x => !x.weg);
  a.replaceChildren(h('h2', {}, `${mal(alle.length, 'geänderte Kopie', 'geänderte Kopien')} bereit`), h('p', {}, 'Die Originale wurden nicht geändert. In „Fotos“ kommen die Kopien als zusätzliche Bilder dazu.'),
    paketBox((offen.length ? offen : alle).map(x => ({ ...x, lade: () => db.ausgabeDaten(x.id) })), async p => { for (const x of alle) if (p.some(k => k.id === x.id)) { x.weg = true; await db.ausgabeMerke(x); } }),
    h('button', { className: 'text rot', id: 'ausgabe-weg', onclick: sicher(async () => {
      if (!await frage('Kopien verwerfen?', alle.some(x => !x.weg) ? 'Einige Kopien hast du noch nicht gesichert. Sie werden hier gelöscht.' : 'Ob die Kopien wirklich in „Fotos“ oder als Datei angekommen sind, kann die App nicht prüfen. Sieh dort erst nach. Hier werden sie gelöscht.', 'Verwerfen')) return;
      await db.ausgabeLeeren(); await zeigeAusgabe();
    }) }, 'Kopien hier verwerfen'));
}

// ------------------------------------------------------------ Verdrahtung
$('kamera').onclick = kamera;
$('kamera-datei').onchange = sicher(async e => { const f = e.target.files[0]; if (f) await neuesFoto(f); });
$('e-speichern').onclick = () => editorFertig();
$('e-weiter').onclick = () => editorFertig({ weiter: true });
$('e-abbruch').onclick = () => editorFertig({ behalten: true });
$('d-editor').addEventListener('cancel', e => { e.preventDefault(); editorFertig({ behalten: true }); });
$('d-detail').addEventListener('close', () => { if (detailBild) URL.revokeObjectURL(detailBild); detailBild = detailId = null; $('detail').replaceChildren(); $('detail-knoepfe').replaceChildren(); });
$('x-zu').onclick = () => $('d-export').close();
// Auch Esc landet hier. Ein Foto, das nur in diesem Fenster existiert, geht nie ohne Rückfrage verloren.
$('d-export').addEventListener('close', async () => {
  if (nurHier) {
    $('d-export').showModal();
    if (!await frage('Foto endgültig verwerfen?', 'Dieses Foto ist nirgends gespeichert. Wenn du es jetzt nicht sicherst, ist es weg.', 'Verwerfen', 'Zurück zum Sichern')) return;
    nurHier = false; $('d-export').close(); return;
  }
  $('x-inhalt').replaceChildren();
});

$('standort-an').checked = localStorage.getItem('standort') !== 'aus';
const ortInfo = () => { $('standort-info').textContent = mitOrt() ? 'Der aktuelle Standort kommt ins neue Foto.' : 'Neue Fotos bekommen keinen Standort.'; };
$('standort-an').onchange = () => { localStorage.setItem('standort', mitOrt() ? 'an' : 'aus'); ortInfo(); };
ortInfo();

for (const b of document.querySelectorAll('nav button')) b.onclick = () => gehe(b.dataset.ziel);
$('suchfeld').oninput = () => { suchMenge = 300; zeichneSuche(); };
$('suchfeld').onkeydown = e => { if (e.key === 'Enter') e.target.blur(); };
for (const b of ['f-ohne', 'f-offen']) $(b).onclick = () => { $(b).setAttribute('aria-pressed', $(b).getAttribute('aria-pressed') !== 'true'); zeichneSuche(); };
$('ungesichert').lastElementChild.onclick = () => exportiere('In Fotos sichern', 'Die Fotos behalten ihre Stichwörter und ihren Standort in der Datei.', ausBibliothek(fotos.filter(f => !f.gesichert)));
$('export').onclick = () => exportiere('Alles exportieren', `${fotosWort(fotos.length)} mit allen Angaben in den Dateien.`, ausBibliothek(fotos));

$('ordner-direkt').hidden = !DIREKT; $('ordner-kopie').hidden = DIREKT || !ORDNER;
$('ordner-info').textContent = DIREKT ? 'Wähle einen Ordner: Die Fotos darin bekommen deine Stichwörter direkt in die Datei. Bei einzeln ausgewählten Fotos bekommst du geänderte Kopien.'
  : 'Safari darf Fotos in deinen Ordnern nicht ändern. Du bekommst deshalb geänderte Kopien. Die Originale bleiben, wie sie sind.';
$('ordner-direkt').onclick = sicher(async () => {
  let o; try { o = await showDirectoryPicker({ mode: 'readwrite' }); } catch (e) { if (e.name === 'AbortError') return; throw e; }
  await neuerStapel({ art: 'ordner', direkt: true, name: o.name, quellen: async u => { const r = []; for await (const q of stapel.durchOrdner(o, u)) r.push(q); return r; } });
});
$('foto-direkt').hidden = typeof globalThis.showOpenFilePicker !== 'function';
$('foto-direkt').onclick = sicher(async () => {
  let g; try { [g] = await showOpenFilePicker({ types: [{ description: 'JPEG-Fotos', accept: { 'image/jpeg': ['.jpg', '.jpeg'] } }] }); } catch (e) { if (e.name === 'AbortError') return; throw e; }
  const datei = await g.getFile(), bytes = new Uint8Array(await datei.arrayBuffer()), art = dateiart(bytes);
  if (art !== 'JPEG') throw new FotoFehler(`${art === 'unbekannt' ? 'Diese Datei' : art} wird nicht beschrieben, nur JPEG. Es wurde nichts geändert.`);
  editor({ id: '', name: g.name, tags: lies(bytes).tags }, bytes, null, g);
});
$('ordner-kopie').onclick = () => { $('ordner-datei').value = ''; $('ordner-datei').click(); };
$('fotos-wahl').onclick = () => { $('fotos-datei').value = ''; $('fotos-datei').click(); };
$('ordner-datei').onchange = sicher(async e => {
  const d = [...e.target.files]; if (!d.length) return melde('Keine Dateien erhalten. Wähle den Ordner selbst aus, nicht etwas darin.', 'fehler');
  await neuerStapel({ art: 'ordner', direkt: false, name: d[0].webkitRelativePath.split('/')[0] || 'Ordner', quellen: async u => stapel.ausDateien(d, u, ausgabeNeu) });
});
$('fotos-datei').onchange = sicher(async e => { const d = [...e.target.files]; if (d.length) await neuerStapel({ art: 'fotos', direkt: false, name: 'Auswahl', quellen: async () => stapel.ausDateien(d, true, ausgabeNeu) }); });
$('unterordner').onchange = sicher(pruefeStapel);
$('stapel').onsubmit = e => { e.preventDefault(); sicher(starteStapel)(); };
$('stapel').onchange = () => { const o = $('stapel').elements.ort.value; $('koord-zeile').hidden = o !== 'eingabe'; $('ueber-zeile').hidden = o === 'nein'; };
$('stapel-zurueck').onclick = () => { stapelZu(); meldungWeg(); };
$('lauf-stopp').onclick = () => { stopp = true; $('lauf-stopp').disabled = true; $('lauf-text').textContent = 'Wird nach diesem Foto beendet …'; };
addEventListener('beforeunload', e => { if (!$('lauf').hidden || nurHier) e.preventDefault(); });

$('installhinweis').hidden = !(IOS && !ALS_APP);

async function offline() {
  if (!('serviceWorker' in navigator) || !isSecureContext) { $('version').textContent = 'Offline-Betrieb ist hier nicht möglich (nur über https).'; return; }
  const r = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
  $('version').textContent = 'Die App funktioniert auch ohne Internet.';
  const zeige = w => { $('neu').hidden = false; $('neu').lastElementChild.onclick = () => { navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true }); w.postMessage('uebernehmen'); }; };
  if (r.waiting && navigator.serviceWorker.controller) zeige(r.waiting);
  r.addEventListener('updatefound', () => { const w = r.installing; w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) zeige(w); }); });
}

sicher(async () => { fotos = await db.alle(); zeichneAlles(); await zeigeAusgabe(); document.documentElement.dataset.bereit = 'ja'; })();
offline().catch(e => console.warn('Offline-Betrieb nicht verfügbar', e));
