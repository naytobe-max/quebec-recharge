#!/usr/bin/env node
// Québec Recharge — construction du fichier de données statique.
// Télécharge l'export officiel du Circuit électrique (CSV) et, si une clé est fournie,
// les fiches Open Charge Map du Québec, puis écrit public/data/stations.json (format compact).
//
// Variables d'environnement :
//   OCM_API_KEY    clé Open Charge Map (facultative ; sans clé, seules les bornes CE sont incluses)
//   CE_CSV_FILE    chemin d'un CSV local à utiliser au lieu du téléchargement (tests)
//   OCM_JSON_FILE  chemin d'un JSON OCM local à utiliser au lieu de l'API (tests)
//   OUT            chemin de sortie (défaut : public/data/stations.json)

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const CE_URL = 'https://data.lecircuitelectrique.com/stations/export_sites_fr.csv';
const OCM_URL = 'https://api.openchargemap.io/v3/poi?output=json&countrycode=CA'
  + '&boundingbox=(44.9,-79.8),(63.0,-57.0)&maxresults=20000&compact=false&verbose=false';
const OUT = resolve(process.env.OUT || 'public/data/stations.json');

// Grille dynamique des bornes rapides du Circuit électrique (taxes incluses).
// Source : https://www.lecircuitelectrique.com/pages/tarifs — indexée chaque année : à vérifier en janvier.
const CE_DC_GRID = {
  updated: '2026-12-14',
  classes: [
    { maxKw: 24, tiers: [[0, 10, 'h', 8.14], [10, 999, 'k', 0.38]], after90: null },
    { maxKw: 50, tiers: [[0, 20, 'h', 13.80], [20, 999, 'k', 0.38]], after90: 27.59 },
    { maxKw: 100, tiers: [[0, 20, 'h', 17.00], [20, 50, 'k', 0.49], [50, 999, 'k', 0.44]], after90: 34.00 },
    { maxKw: 9999, tiers: [[0, 20, 'h', 19.22], [20, 50, 'k', 0.55], [50, 90, 'k', 0.44], [90, 180, 'k', 0.55], [180, 9999, 'k', 0.62]], after90: 38.46 },
  ],
};

// ---------- utilitaires ----------
const clean = (s) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
const cut = (s, n) => { s = clean(s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const num = (s) => { const n = parseFloat(String(s ?? '').replace(',', '.').replace(/[^\d.\-]/g, '')); return Number.isFinite(n) ? n : null; };
const r5 = (n) => Math.round(n * 1e5) / 1e5;
const QC_BOUNDS = (lat, lon) => lat > 44.9 && lat < 63.5 && lon > -79.9 && lon < -56.9;

function decode(buf) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^﻿/, ''); }
  catch { return new TextDecoder('latin1').decode(buf); }
}

// Analyse CSV (RFC 4180) : guillemets, virgules et sauts de ligne dans les champs.
function parseCSV(text) {
  const rows = []; let row = []; let f = ''; let q = false;
  const delim = (text.split('\n', 1)[0].match(/;/g) || []).length > (text.split('\n', 1)[0].match(/,/g) || []).length ? ';' : ',';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
    else if (c !== '\r') f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim() !== ''));
}

async function fetchWithRetry(url, opts = {}, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 90_000);
      const r = await fetch(url, { ...opts, signal: ctrl.signal }); clearTimeout(t);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return Buffer.from(await r.arrayBuffer());
    } catch (e) { last = e; await new Promise((res) => setTimeout(res, 3000 * (i + 1))); }
  }
  throw new Error(`Échec du téléchargement ${url} : ${last?.message}`);
}

// ---------- Circuit électrique ----------
function ceMode(modeText, cost, level) {
  const m = clean(modeText).toLowerCase();
  if (/palier|dynamique/.test(m) || /brcc|rapide/i.test(level)) return 'd';
  if (cost === 0) return 'f';
  if (/session|forfait/.test(m)) return 's';
  if (/kwh/.test(m)) return 'k';
  if (/heure|horaire/.test(m)) return 'h';
  return 'u';
}

function buildCE(text) {
  const rows = parseCSV(text);
  const head = rows.shift().map((h) => clean(h).toLowerCase());
  const col = (re) => head.findIndex((h) => re.test(h));
  const C = {
    id: col(/^nom de la borne/), park: col(/^nom du parc/), addr: col(/^adresse/), city: col(/^ville/),
    region: col(/^r[ée]gion/), level: col(/^niveau/), lat: col(/^latitude/), lon: col(/^longitude/),
    cost: col(/^co[uû]t/), mode: col(/^mode/), kw: col(/^puissance/),
  };
  const missing = Object.entries(C).filter(([, v]) => v < 0).map(([k]) => k);
  if (missing.length) throw new Error('Colonnes CE introuvables : ' + missing.join(', ') + ' — en-tête : ' + head.join(' | '));

  const sites = new Map();
  for (const r of rows) {
    const lat = num(r[C.lat]), lon = num(r[C.lon]);
    if (lat == null || lon == null || !QC_BOUNDS(lat, lon)) continue;
    const level = clean(r[C.level]);
    const dc = /brcc|rapide|dc/i.test(level);
    const cost = num(r[C.cost]);
    const kw = num(r[C.kw]);
    const key = clean(r[C.park]).toLowerCase() + '|' + lat.toFixed(4) + '|' + lon.toFixed(4);
    let s = sites.get(key);
    if (!s) {
      s = { id: 'ce:' + clean(r[C.id]), n: cut(r[C.park], 90), a: cut(r[C.addr], 120), c: cut(r[C.city], 50),
        r: cut(r[C.region], 40), la: r5(lat), lo: r5(lon), net: 'Circuit électrique', src: 0, acc: 'Public', v: null, p: [] };
      sites.set(key, s);
    }
    const mode = ceMode(r[C.mode], cost, level);
    const port = [dc ? 'CCS1' : 'J1772', kw, mode, mode === 'f' || mode === 'd' ? (mode === 'd' ? cost : 0) : cost, 1];
    const same = s.p.find((p) => p[0] === port[0] && p[1] === port[1] && p[2] === port[2] && p[3] === port[3]);
    if (same) same[4]++; else s.p.push(port);
  }
  return [...sites.values()];
}

// ---------- Open Charge Map ----------
// Noms de réseaux uniformisés (OCM mélange majuscules et variantes)
const NET_NAMES = [
  [/^flo\b/i, 'FLO'], [/chargepoint/i, 'ChargePoint'], [/^tesla/i, 'Tesla'], [/electrify canada/i, 'Electrify Canada'],
  [/^swtch/i, 'SWTCH'], [/^blink/i, 'Blink'], [/petro-?canada/i, 'Petro-Canada'], [/sun country/i, 'Sun Country Highway'],
  [/ivy/i, 'Ivy'], [/couche-?tard|circle k/i, 'Circle K'], [/chargelab/i, 'ChargeLab'], [/incharge/i, 'InCharge'],
];
const ACCESS = [
  [/membership/i, 'Abonnement requis'], [/pay at location/i, 'Paiement sur place'],
  [/notice required/i, 'Préavis requis'], [/staff|visitor|customer/i, 'Clients / visiteurs'],
  [/private/i, 'Privé'], [/^public$/i, 'Public'],
];
function ocmConnector(title) {
  const t = clean(title);
  if (/ccs|combo/i.test(t)) return 'CCS1';
  if (/chademo/i.test(t)) return 'CHAdeMO';
  if (/tesla|nacs|j3400/i.test(t)) return 'NACS';
  if (/j1772|type 1\b/i.test(t)) return 'J1772';
  if (/nema/i.test(t)) return 'NEMA';
  return 'Autre';
}
function ocmPrice(costText) {
  const t = clean(costText).toLowerCase();
  if (!t) return ['u', null];
  if (/^(free|gratuit)|\bfree\b|gratuit|no charge|0[.,]00\s*\$?$/.test(t)) return ['f', 0];
  const m = t.match(/(\d+(?:[.,]\d+)?)\s*\$?\s*(?:cad|\$)?\s*\/?\s*(?:per|par|\/)\s*(kwh|h\b|hr|hour|heure)/);
  if (m) return [/kwh/.test(m[2]) ? 'k' : 'h', num(m[1])];
  return ['u', null];
}
function isQuebec(ai) {
  const prov = clean(ai?.StateOrProvince).toLowerCase();
  if (/qu[ée]bec|^qc$|^pq$/.test(prov)) return true;
  if (prov && !/^$/.test(prov)) return false;
  return /^[ghj]/i.test(clean(ai?.Postcode));
}

function buildOCM(list, ceSites) {
  // index spatial des sites CE (cellules ~110 m) pour éviter les doublons
  const grid = new Map(); const cell = (la, lo) => Math.round(la * 1000) + ':' + Math.round(lo * 1000);
  for (const s of ceSites) grid.set(cell(s.la, s.lo), true);
  const nearCE = (la, lo) => {
    const a = Math.round(la * 1000), b = Math.round(lo * 1000);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (grid.has((a + i) + ':' + (b + j))) return true;
    return false;
  };
  const out = [];
  for (const poi of list) {
    const ai = poi.AddressInfo || {};
    const la = num(ai.Latitude), lo = num(ai.Longitude);
    if (la == null || lo == null || !QC_BOUNDS(la, lo) || !isQuebec(ai)) continue;
    if (poi.StatusType && poi.StatusType.IsOperational === false) continue;
    const op = clean(poi.OperatorInfo?.Title).replace(/\s*\([^)]*\)/g, '').replace(/unknown operator/i, '').trim() || 'Réseau inconnu';
    if (/circuit [ée]lectrique|hydro-qu[ée]bec/i.test(op) || nearCE(la, lo)) continue;
    const net = NET_NAMES.find(([re]) => re.test(op))?.[1] || (op === op.toLowerCase() ? op.charAt(0).toUpperCase() + op.slice(1) : op);
    const [mode, price] = ocmPrice(poi.UsageCost);
    const ports = [];
    for (const c of poi.Connections || []) {
      const conn = ocmConnector(c.ConnectionType?.Title);
      const kw = num(c.PowerKW);
      const p = [conn, kw, mode, price, Math.max(1, Math.min(50, parseInt(c.Quantity, 10) || 1))];
      const same = ports.find((x) => x[0] === p[0] && x[1] === p[1]);
      if (same) same[4] += p[4]; else ports.push(p);
    }
    if (!ports.length) ports.push(['Autre', null, mode, price, 1]);
    const accTitle = clean(poi.UsageType?.Title);
    const acc = (ACCESS.find(([re]) => re.test(accTitle)) || [null, 'À vérifier'])[1];
    const addr = [ai.AddressLine1, ai.Town, ai.Postcode].map(clean).filter(Boolean).join(', ');
    out.push({
      id: 'ocm:' + poi.ID, n: cut(ai.Title || op, 90), a: cut(addr, 120), c: cut(ai.Town, 50), r: '',
      la: r5(la), lo: r5(lo), net: cut(net, 50), src: 1, acc,
      v: (poi.DateLastVerified || poi.DateLastStatusUpdate || '').slice(0, 10) || null,
      t: /tesla/i.test(net) && ports.every((p) => p[0] === 'NACS') ? 1 : 0,
      ct: mode === 'u' && clean(poi.UsageCost) ? cut(poi.UsageCost, 80) : undefined,
      p: ports,
    });
  }
  return out;
}

// ---------- principal ----------
const PORT_MODES = { h: 'hour', s: 'session', k: 'kwh', f: 'free', d: 'dynamic', u: 'unknown' };

async function main() {
  const ceBuf = process.env.CE_CSV_FILE ? await readFile(process.env.CE_CSV_FILE) : await fetchWithRetry(CE_URL);
  const ce = buildCE(decode(ceBuf));
  if (ce.length < 100 && !process.env.CE_CSV_FILE) throw new Error(`Seulement ${ce.length} sites CE — export suspect, on garde l'ancienne version.`);
  console.log(`Circuit électrique : ${ce.length} sites`);

  let ocm = []; let ocmNote = 'non inclus (aucune clé OCM_API_KEY)';
  if (process.env.OCM_JSON_FILE || process.env.OCM_API_KEY) {
    try {
      const buf = process.env.OCM_JSON_FILE ? await readFile(process.env.OCM_JSON_FILE)
        : await fetchWithRetry(OCM_URL, { headers: { 'X-API-Key': process.env.OCM_API_KEY, 'User-Agent': 'quebec-recharge-build' } });
      ocm = buildOCM(JSON.parse(buf.toString('utf8')), ce);
      ocmNote = 'ok';
    } catch (e) { console.warn('OCM ignoré :', e.message); ocmNote = 'indisponible lors de la dernière mise à jour'; }
  }
  console.log(`Open Charge Map : ${ocm.length} sites (${ocmNote})`);

  const all = [...ce, ...ocm];
  const nets = [...new Set(all.map((s) => s.net))].sort((a, b) => a.localeCompare(b, 'fr'));
  const netIdx = new Map(nets.map((n, i) => [n, i]));
  const today = new Date().toISOString().slice(0, 10);
  const data = {
    v: 2,
    generated: new Date().toISOString(),
    sources: { ce: { date: today, count: ce.length }, ocm: { date: today, count: ocm.length, note: ocmNote } },
    modes: PORT_MODES,
    ceGrid: CE_DC_GRID,
    networks: nets,
    // station : [id, nom, adresse, ville, région, lat, lon, réseau, source(0 CE / 1 OCM), accès, vérifié, teslaSeulement, tarifTexte, ports]
    // port    : [connecteur, kW, mode, prix, nombre]
    stations: all.map((s) => [s.id, s.n, s.a, s.c, s.r, s.la, s.lo, netIdx.get(s.net), s.src, s.acc, s.v, s.t || 0, s.ct || '', s.p]),
  };
  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, JSON.stringify(data));
  console.log(`Écrit ${OUT} (${(JSON.stringify(data).length / 1024).toFixed(0)} Ko non compressé)`);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
