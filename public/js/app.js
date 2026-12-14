/* Québec Recharge — application autonome (aucun compte, aucun serveur applicatif). */
(() => {
  'use strict';

  // ---------- garde-fous ----------
  if (window.top !== window.self) {
    // Empêche l'intégration du site dans un cadre d'un autre domaine (clickjacking).
    try { window.top.location = window.self.location.href; } catch { document.documentElement.hidden = true; }
    return;
  }

  // ---------- utilitaires ----------
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  /** Crée un élément ; le texte passe toujours par textContent (jamais de HTML injecté). */
  function el(tag, props = {}, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'dataset') Object.assign(e.dataset, v);
      else e.setAttribute(k, v === true ? '' : String(v));
    }
    for (const k of kids.flat()) if (k != null && k !== false) e.append(k instanceof Node ? k : document.createTextNode(String(k)));
    return e;
  }
  const nfMoney = new Intl.NumberFormat('fr-CA', { style: 'currency', currency: 'CAD' });
  const nf = (d = 0, m = d) => new Intl.NumberFormat('fr-CA', { minimumFractionDigits: d, maximumFractionDigits: m });
  const money = (v) => nfMoney.format(v);
  const fmt = (v, d = 0, m = d) => nf(d, m).format(v);
  const rate = (v) => fmt(v, 2) + ' $';
  /** Lit un nombre saisi en format québécois (virgule) ou anglais (point). */
  const parseNum = (s) => { const n = parseFloat(String(s ?? '').trim().replace(/\s/g, '').replace(',', '.')); return Number.isFinite(n) ? n : NaN; };
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const store = {
    get(k, d) { try { const v = localStorage.getItem('qr:' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('qr:' + k, JSON.stringify(v)); } catch { /* stockage indisponible (navigation privée) */ } },
    clear() { try { Object.keys(localStorage).filter((k) => k.startsWith('qr:')).forEach((k) => localStorage.removeItem(k)); } catch { /* */ } },
  };
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, 3200);
  }
  function distKm(a, b, c, d) {
    const R = 6371, r = Math.PI / 180, x = (c - a) * r, y = (d - b) * r;
    const h = Math.sin(x / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin(y / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  const IS_IOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const IS_STANDALONE = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const MOBILE = matchMedia('(max-width: 820px)');

  // ---------- thème ----------
  const THEMES = ['auto', 'light', 'dark'];
  function applyTheme() {
    const pref = store.get('theme', 'auto');
    const dark = pref === 'dark' || (pref === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    $('#themeBtn').title = 'Thème : ' + ({ auto: 'automatique', light: 'clair', dark: 'sombre' })[pref];
  }
  applyTheme();
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applyTheme);
  $('#themeBtn').addEventListener('click', () => {
    const cur = store.get('theme', 'auto'); const next = THEMES[(THEMES.indexOf(cur) + 1) % 3];
    store.set('theme', next); applyTheme(); toast($('#themeBtn').title);
  });

  // ---------- véhicule ----------
  const DEFAULT_VEHICLE = { name: 'Cadillac OPTIQ 2027', cap: 85, cons: 22, ac: 11.5, dc: 150, conn: 'NACS', adapters: ['J1772', 'CCS1'], tesla: true };
  let vehicle = { ...DEFAULT_VEHICLE, ...store.get('vehicle', {}) };
  const calcPrefs = { start: 20, target: 80, eff: 90, home: 0.11, ...store.get('calc', {}) };

  function vehicleSummary() {
    $('#vehicleName').textContent = vehicle.name || 'Mon véhicule';
    $('#vehicleConn').textContent = vehicle.conn + (vehicle.adapters.length ? ' + ' + vehicle.adapters.length + ' adapt.' : '');
    $('#cVehName').textContent = vehicle.name || 'Mon véhicule';
  }
  function compatible(st) {
    if (st.tesla && !vehicle.tesla) return false;
    return st.ports.some((p) => portOk(p));
  }
  const portOk = (p) => p.conn === vehicle.conn || vehicle.adapters.includes(p.conn) || (p.conn === 'NACS' && vehicle.conn === 'NACS');

  function openVehicleDialog() {
    const d = $('#vehDialog');
    $('#vName').value = vehicle.name; $('#vCap').value = fmt(vehicle.cap, 0, 1); $('#vCons').value = fmt(vehicle.cons, 0, 1);
    $('#vAc').value = fmt(vehicle.ac, 0, 1); $('#vDc').value = fmt(vehicle.dc, 0, 0); $('#vConn').value = vehicle.conn;
    $$('input[name=adp]').forEach((c) => { c.checked = vehicle.adapters.includes(c.value); });
    $('#vTesla').checked = !!vehicle.tesla; $('#vErr').textContent = '';
    d.showModal();
  }
  $('#vehicleBtn').addEventListener('click', openVehicleDialog);
  $('#calcVehEdit').addEventListener('click', openVehicleDialog);
  $('#vSave').addEventListener('click', (ev) => {
    const v = {
      name: $('#vName').value.trim().slice(0, 40) || 'Mon véhicule',
      cap: parseNum($('#vCap').value), cons: parseNum($('#vCons').value), ac: parseNum($('#vAc').value), dc: parseNum($('#vDc').value),
      conn: $('#vConn').value, adapters: $$('input[name=adp]:checked').map((c) => c.value).filter((c) => c !== $('#vConn').value),
      tesla: $('#vTesla').checked,
    };
    const bad = [];
    if (!(v.cap >= 5 && v.cap <= 250)) bad.push('capacité (5 à 250 kWh)');
    if (!(v.cons >= 8 && v.cons <= 60)) bad.push('consommation (8 à 60 kWh/100 km)');
    if (!(v.ac >= 1 && v.ac <= 22)) bad.push('puissance CA (1 à 22 kW)');
    if (!(v.dc >= 20 && v.dc <= 400)) bad.push('puissance rapide (20 à 400 kW)');
    if (bad.length) { ev.preventDefault(); $('#vErr').textContent = 'Vérifiez : ' + bad.join(', ') + '.'; return; }
    vehicle = v; store.set('vehicle', v); vehicleSummary(); fillCalcVehicle(); calc(); refresh(); if (selected) showDetail(selected, false);
    toast('Véhicule enregistré.');
  });

  // ---------- modèle de coût ----------
  let GRID = null; // grille dynamique CE (fournie par le fichier de données)
  function gridClass(kw) { return GRID?.classes.find((c) => (kw || 50) <= c.maxKw) || GRID?.classes.at(-1); }
  /** Puissance acceptée par le véhicule selon l'état de charge (courbe simplifiée). */
  function vehiclePower(soc, isDC) {
    if (!isDC) return vehicle.ac;
    let f = 1;
    if (soc > 50) f = soc <= 80 ? 1 - (soc - 50) / 30 * 0.45 : 0.55 - (soc - 80) / 20 * 0.4;
    return vehicle.dc * Math.max(0.12, f);
  }
  /**
   * Simule une recharge de start% à target% par pas de 1 %.
   * mode : f gratuit, h $/h, s $/session, k $/kWh, d grille dynamique CE, u inconnu.
   */
  function simulate({ start, target, eff, kw, mode, price, cap = vehicle.cap }) {
    const isDC = (kw || 0) >= 20;
    const cls = mode === 'd' ? gridClass(kw) : null;
    let hours = 0, grid = 0, cost = 0;
    for (let s = start; s < target; s++) {
      const p = Math.max(0.5, Math.min(kw || vehicle.ac, vehiclePower(s + 0.5, isDC)));
      const eBat = cap / 100; const eGrid = eBat / (eff / 100); const dt = eGrid / p;
      hours += dt; grid += eGrid;
      if (mode === 'h') cost += dt * price;
      else if (mode === 'k') cost += eGrid * price;
      else if (mode === 'd' && cls) {
        if (s >= 90 && p < 20 && cls.after90) cost += dt * cls.after90;
        else { const t = cls.tiers.find(([a, b]) => p >= a && p < b) || cls.tiers.at(-1); cost += t[2] === 'h' ? dt * t[3] : eGrid * t[3]; }
      }
    }
    if (mode === 's') cost = price;
    if (mode === 'f') cost = 0;
    if (mode === 'u') cost = NaN;
    return { hours, grid, cost, avgKw: hours ? grid / hours : 0 };
  }
  const fmtDur = (h) => { if (!Number.isFinite(h)) return '—'; const m = Math.round(h * 60); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') + ' min'; };
  /** Meilleur port compatible (ou à défaut le premier), pour estimer le coût d'une station. */
  function bestPort(st) {
    const ok = st.ports.filter(portOk); const pool = ok.length ? ok : st.ports;
    return pool.slice().sort((a, b) => (b.kw || 0) - (a.kw || 0))[0];
  }
  function stationEstimate(st) {
    if (st._est && st._estV === estVersion) return st._est;
    const p = bestPort(st);
    const r = p.mode === 'u' ? null : simulate({ start: calcPrefs.start, target: calcPrefs.target, eff: calcPrefs.eff, kw: p.kw || 7, mode: p.mode, price: p.price || 0 });
    st._est = r; st._estV = estVersion; return r;
  }
  let estVersion = 0;

  // ---------- données ----------
  let STATIONS = []; let NETWORKS = []; let META = null; const BYID = new Map();
  function priceLabel(p) {
    switch (p.mode) {
      case 'f': return 'Gratuit';
      case 'h': return rate(p.price) + '/h';
      case 's': return rate(p.price) + '/session';
      case 'k': return rate(p.price) + '/kWh';
      case 'd': return 'Tarif dynamique';
      default: return 'Prix inconnu';
    }
  }
  function shortPrice(st) {
    const ps = st.ports;
    if (ps.some((p) => p.mode === 'f')) return 'Gratuit';
    const known = ps.filter((p) => p.mode !== 'u');
    if (!known.length) return '?';
    if (known.some((p) => p.mode === 'd')) return '⚡';
    const p = known.slice().sort((a, b) => a.price - b.price)[0];
    return fmt(p.price, p.price % 1 ? 2 : 0) + ({ h: ' $/h', s: ' $', k: ' $/kWh' })[p.mode];
  }
  function stationKind(st) {
    if (st.ports.some((p) => p.mode === 'f')) return 'free';
    if (st.fast) return 'fast';
    if (st.ports.every((p) => p.mode === 'u')) return 'unk';
    return 'known';
  }
  function decode(data) {
    if (!data || !Array.isArray(data.stations) || !Array.isArray(data.networks)) throw new Error('Format de données invalide');
    GRID = data.ceGrid || null; META = data; NETWORKS = data.networks;
    STATIONS = []; BYID.clear();
    for (const r of data.stations) {
      const [id, name, addr, city, region, lat, lon, net, src, acc, verified, tesla, costText, ports] = r;
      if (typeof lat !== 'number' || typeof lon !== 'number') continue;
      const st = {
        id: String(id), name: String(name || 'Borne sans nom'), addr: String(addr || ''), city: String(city || ''), region: String(region || ''),
        lat, lon, net: String(NETWORKS[net] ?? 'Réseau inconnu'), src: src === 0 ? 'ce' : 'ocm', acc: String(acc || ''), verified: verified || null,
        tesla: !!tesla, costText: String(costText || ''),
        ports: (ports || []).map(([conn, kw, mode, price, count]) => ({ conn: String(conn), kw: Number(kw) || null, mode: String(mode), price: Number(price) || 0, count: Number(count) || 1 })),
      };
      st.fast = st.ports.some((p) => (p.kw || 0) >= 20 || ['CCS1', 'CHAdeMO'].includes(p.conn));
      st.maxKw = Math.max(0, ...st.ports.map((p) => p.kw || 0));
      st.kind = stationKind(st);
      st.search = norm([st.name, st.addr, st.city, st.region, st.net, st.id.replace(/^\w+:/, '')].join(' '));
      STATIONS.push(st); BYID.set(st.id, st);
    }
    return STATIONS.length;
  }
  async function loadData() {
    const status = $('#dataStatus'); const txt = $('#dataStatusText');
    status.className = 'data-status'; txt.textContent = 'Chargement des données…';
    try {
      const res = await fetch('data/stations.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const n = decode(await res.json());
      if (!n) throw new Error('Aucune station');
      const d = new Date(META.generated);
      status.classList.add('ok');
      txt.textContent = fmt(n) + ' sites · données du ' + d.toLocaleDateString('fr-CA', { day: 'numeric', month: 'long', year: 'numeric' });
      $('#srcCe').textContent = `Dernière mise à jour : ${META.sources.ce.date} · ${fmt(META.sources.ce.count)} sites.`;
      $('#srcOcm').textContent = META.sources.ocm.count
        ? `Dernière mise à jour : ${META.sources.ocm.date} · ${fmt(META.sources.ocm.count)} sites (doublons du Circuit électrique retirés).`
        : `Fiches Open Charge Map ${META.sources.ocm.note || 'non incluses'}.`;
      const sel = $('#fNet'); sel.length = 1;
      NETWORKS.forEach((n2) => sel.append(el('option', { value: n2, text: n2 })));
      sel.value = store.get('fNet', '');
      return true;
    } catch (e) {
      status.classList.add('err');
      txt.textContent = 'Données indisponibles';
      showMapMsg('Impossible de charger les bornes. Vérifiez votre connexion.', 'Réessayer', async () => { hideMapMsg(); if (await loadData()) { buildMarkers(); refresh(); routeStation(); } });
      return false;
    }
  }

  // ---------- carte ----------
  const QC_BOUNDS = [[44.99, -79.76], [62.6, -57.1]];
  const lastView = store.get('view', null);
  const map = L.map('map', { zoomControl: true, preferCanvas: false, worldCopyJump: false, minZoom: 4 })
    .setView(lastView ? [lastView.lat, lastView.lon] : [45.742, -73.45], lastView ? lastView.z : 12);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright" rel="noopener noreferrer" target="_blank">OpenStreetMap</a>',
    crossOrigin: true,
  }).addTo(map);
  const cluster = L.markerClusterGroup({
    chunkedLoading: true, showCoverageOnHover: false, spiderfyOnMaxZoom: true, maxClusterRadius: (z) => (z >= 14 ? 30 : 55),
    disableClusteringAtZoom: 16,
    iconCreateFunction: (c) => {
      const n = c.getChildCount(); const size = n < 20 ? '' : n < 200 ? ' m' : ' l';
      const d = el('div', { class: 'cl' + size, text: n > 999 ? Math.round(n / 1000) + 'k' : String(n) });
      return L.divIcon({ html: d, className: 'mk-wrap', iconSize: [0, 0] });
    },
  });
  map.addLayer(cluster);
  const markers = new Map();
  function markerIcon(st, sel) {
    const d = el('div', { class: 'mk ' + st.kind + (sel ? ' sel' : ''), text: shortPrice(st) });
    return L.divIcon({ html: d, className: 'mk-wrap', iconSize: [0, 0] });
  }
  function buildMarkers() {
    markers.clear();
    for (const st of STATIONS) {
      const m = L.marker([st.lat, st.lon], { icon: markerIcon(st), keyboard: false, title: st.name });
      m.on('click', () => select(st, { pan: false }));
      markers.set(st.id, m);
    }
  }
  let userPos = null; let userMarker = null;
  function showMapMsg(text, btnText, onBtn) {
    const m = $('#mapMsg'); m.replaceChildren(el('p', { text }), btnText ? el('button', { class: 'btn btn-primary', type: 'button', onclick: onBtn, text: btnText }) : null);
    m.hidden = false;
  }
  const hideMapMsg = () => { $('#mapMsg').hidden = true; };
  $('#allQcBtn').addEventListener('click', () => { map.fitBounds(QC_BOUNDS); });
  $('#locateBtn').addEventListener('click', () => {
    if (!('geolocation' in navigator)) { toast('La géolocalisation n\'est pas disponible sur cet appareil.'); return; }
    $('#locateBtn').disabled = true;
    navigator.geolocation.getCurrentPosition((pos) => {
      $('#locateBtn').disabled = false;
      userPos = { lat: pos.coords.latitude, lon: pos.coords.longitude };
      const icon = L.divIcon({ html: el('div', { class: 'user-dot' }), className: 'mk-wrap', iconSize: [0, 0] });
      if (userMarker) userMarker.setLatLng([userPos.lat, userPos.lon]); else userMarker = L.marker([userPos.lat, userPos.lon], { icon, interactive: false }).addTo(map);
      map.setView([userPos.lat, userPos.lon], 13); $('#sort').value = 'dist'; refresh();
    }, (err) => {
      $('#locateBtn').disabled = false;
      toast(err.code === 1 ? 'Position refusée. Autorisez la localisation dans les réglages du navigateur.' : 'Position introuvable pour le moment.');
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
  });

  // ---------- filtres ----------
  const F = { q: '', net: store.get('fNet', ''), conn: store.get('fConn', ''), price: store.get('fPrice', ''), compat: store.get('fCompat', true), zone: store.get('fZone', true), sort: store.get('sort', 'dist') };
  $('#fConn').value = F.conn; $('#fCompat').checked = F.compat; $('#fZone').checked = F.zone; $('#sort').value = F.sort;
  $$('.chip').forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.price === F.price)));

  function matches(st, terms) {
    if (F.net && st.net !== F.net) return false;
    if (F.conn && !st.ports.some((p) => p.conn === F.conn)) return false;
    if (F.compat && !compatible(st)) return false;
    switch (F.price) {
      case 'free': if (!st.ports.some((p) => p.mode === 'f')) return false; break;
      case 'paid': if (!st.ports.some((p) => 'hskd'.includes(p.mode))) return false; break;
      case 'fast': if (!st.fast) return false; break;
      case 'unknown': if (!st.ports.every((p) => p.mode === 'u')) return false; break;
      default:
    }
    for (const t of terms) if (!st.search.includes(t)) return false;
    return true;
  }
  let filtered = []; let shown = []; let pageSize = 60;
  let selected = null;

  function refresh({ fit = false } = {}) {
    if (!STATIONS.length) return;
    const terms = norm(F.q).split(/\s+/).filter(Boolean);
    filtered = STATIONS.filter((s) => matches(s, terms));
    // carte : toutes les stations filtrées
    cluster.clearLayers();
    cluster.addLayers(filtered.map((s) => markers.get(s.id)));
    if (fit && terms.length && filtered.length) {
      const b = L.latLngBounds(filtered.slice(0, 2000).map((s) => [s.lat, s.lon]));
      map.fitBounds(b.pad(0.15), { maxZoom: 14 });
    }
    renderList();
  }
  function renderList() {
    const b = map.getBounds(); const c = userPos || (() => { const m = map.getCenter(); return { lat: m.lat, lon: m.lng }; })();
    const searching = !!F.q.trim();
    let arr = F.zone && !searching ? filtered.filter((s) => b.contains([s.lat, s.lon])) : filtered.slice();
    for (const s of arr) s._d = distKm(c.lat, c.lon, s.lat, s.lon);
    if (F.sort === 'power') arr.sort((a, z) => z.maxKw - a.maxKw || a._d - z._d);
    else if (F.sort === 'cost') {
      arr.sort((a, z) => { const x = stationEstimate(a)?.cost, y = stationEstimate(z)?.cost; return (Number.isFinite(x) ? x : 1e9) - (Number.isFinite(y) ? y : 1e9) || a._d - z._d; });
    } else arr.sort((a, z) => a._d - z._d);
    // la station sélectionnée reste en tête : la liste ne « saute » plus quand on en choisit une
    if (selected) { arr = arr.filter((s) => s !== selected); if (matches(selected, norm(F.q).split(/\s+/).filter(Boolean))) arr.unshift(selected); }
    shown = arr;
    const n = arr.length;
    $('#count').textContent = fmt(n) + (n > 1 ? ' stations' : ' station');
    $('#countHint').textContent = searching ? 'Résultats de recherche' : F.zone ? 'Dans la zone affichée' : 'Selon vos filtres';
    $('#countBadge').textContent = '(' + fmt(n) + ')';
    const list = $('#list');
    const frag = document.createDocumentFragment();
    arr.slice(0, pageSize).forEach((s) => frag.append(listItem(s, { dist: true })));
    list.replaceChildren(frag);
    if (!n) list.append(el('li', { class: 'empty', text: searching ? 'Aucun résultat. Essayez un autre mot ou retirez des filtres.' : 'Aucune borne ici avec ces filtres. Déplacez la carte ou élargissez les filtres.' }));
    $('#moreBtn').hidden = n <= pageSize;
  }
  function listItem(s, { dist } = {}) {
    const est = stationEstimate(s);
    const kindCls = s.kind === 'fast' ? ' fast' : s.kind === 'unk' ? ' unk' : '';
    const best = s.ports.find((p) => p.mode === 'f') || s.ports.find((p) => p.mode !== 'u') || s.ports[0];
    const conns = [...new Set(s.ports.map((p) => p.conn))];
    return el('li', { class: 'item' + (s === selected ? ' sel' : '') },
      el('button', { type: 'button', onclick: () => select(s, { pan: true }), 'aria-current': s === selected ? 'true' : null },
        el('span', { class: 'it-ico' + kindCls, 'aria-hidden': 'true', text: '⚡' }),
        el('span', { class: 'it-name', text: s.name }),
        el('span', { class: 'it-price' + kindCls, text: priceLabel(best) }),
        el('span', { class: 'it-addr', text: [s.addr || s.city, dist && Number.isFinite(s._d) ? fmt(s._d, s._d < 10 ? 1 : 0) + ' km' : null].filter(Boolean).join(' · ') }),
        el('span', { class: 'it-tags' },
          s.maxKw ? el('span', { class: 'tag', text: fmt(s.maxKw, 0, 1) + ' kW max' }) : null,
          conns.map((c) => el('span', { class: 'tag', text: c })),
          el('span', { class: 'tag', text: s.net }),
          est && Number.isFinite(est.cost) ? el('span', { class: 'tag est', text: '≈ ' + money(est.cost) + ' pour ' + calcPrefs.start + '→' + calcPrefs.target + ' %' }) : null,
          s.src === 'ce' ? el('span', { class: 'tag ok', text: 'Officiel CE' }) : el('span', { class: 'tag warn', text: 'OCM · indicatif' }))));
  }
  $('#moreBtn').addEventListener('click', () => { pageSize += 60; renderList(); });

  const onSearch = debounce(() => { F.q = $('#q').value; $('#qClear').hidden = !F.q; refresh({ fit: true }); }, 180);
  $('#q').addEventListener('input', onSearch);
  $('#q').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#q').blur(); if (MOBILE.matches && F.q) setPane('list'); } });
  $('#qClear').addEventListener('click', () => { $('#q').value = ''; F.q = ''; $('#qClear').hidden = true; refresh(); $('#q').focus(); });
  $('#fNet').addEventListener('change', (e) => { F.net = e.target.value; store.set('fNet', F.net); refresh(); });
  $('#fConn').addEventListener('change', (e) => { F.conn = e.target.value; store.set('fConn', F.conn); refresh(); });
  $('#fCompat').addEventListener('change', (e) => { F.compat = e.target.checked; store.set('fCompat', F.compat); refresh(); });
  $('#fZone').addEventListener('change', (e) => { F.zone = e.target.checked; store.set('fZone', F.zone); renderList(); });
  $('#sort').addEventListener('change', (e) => { F.sort = e.target.value; store.set('sort', F.sort); renderList(); });
  $$('.chip').forEach((c) => c.addEventListener('click', () => {
    F.price = c.dataset.price; store.set('fPrice', F.price);
    $$('.chip').forEach((x) => x.setAttribute('aria-pressed', String(x === c))); refresh();
  }));
  map.on('moveend', debounce(() => {
    const c = map.getCenter(); store.set('view', { lat: +c.lat.toFixed(5), lon: +c.lng.toFixed(5), z: map.getZoom() });
    if (STATIONS.length) renderList();
  }, 120));

  // panneau carte / liste sur mobile
  function setPane(p) {
    $('.explorer').dataset.pane = p;
    $$('.mobile-switch button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.pane === p)));
    if (p === 'map') setTimeout(() => map.invalidateSize(), 50);
  }
  $$('.mobile-switch button').forEach((b) => b.addEventListener('click', () => setPane(b.dataset.pane)));

  // ---------- sélection et fiche ----------
  function select(st, { pan }) {
    const prev = selected; selected = st;
    if (prev && markers.get(prev.id)) markers.get(prev.id).setIcon(markerIcon(prev, false));
    const m = markers.get(st.id); if (m) m.setIcon(markerIcon(st, true));
    if (pan) {
      if (MOBILE.matches) setPane('map');
      if (m && cluster.hasLayer(m)) cluster.zoomToShowLayer(m, () => map.panTo([st.lat, st.lon]));
      else map.setView([st.lat, st.lon], Math.max(map.getZoom(), 15));
    }
    history.replaceState(null, '', '#/station/' + encodeURIComponent(st.id));
    showDetail(st, true);
    renderList();
  }
  function closeDetail() {
    const d = $('#detail'); d.hidden = true;
    if (selected && markers.get(selected.id)) markers.get(selected.id).setIcon(markerIcon(selected, false));
    const s = selected; selected = null;
    history.replaceState(null, '', '#/explorer'); renderList();
    if (s) { const b = $$('#list .item button').find((x) => x.textContent.includes(s.name)); b?.focus(); }
  }
  function navUrl(st) {
    return IS_IOS ? `https://maps.apple.com/?daddr=${st.lat},${st.lon}` : `https://www.google.com/maps/dir/?api=1&destination=${st.lat},${st.lon}`;
  }
  function priceExplain(st) {
    const dPorts = st.ports.filter((x) => x.mode === 'd').sort((x, y) => (y.kw || 0) - (x.kw || 0));
    const p = st.ports.find((x) => x.mode === 'f') || dPorts[0] || st.ports.find((x) => x.mode !== 'u') || st.ports[0];
    if (p.mode === 'd') {
      const cls = gridClass(p.kw);
      const parts = cls ? cls.tiers.map(([a, b, u, v]) => `${b >= 999 ? 'plus de ' + a : a + ' à ' + b} kW : ${rate(v)}${u === 'h' ? '/h' : '/kWh'}`) : [];
      return { big: 'Tarif dynamique', lines: [`Grille officielle du Circuit électrique pour une borne de ${fmt(p.kw || 50, 0)} kW, taxes incluses. Le prix dépend de la puissance reçue :`, parts.join(' · '), cls?.after90 ? `Au-delà de 90 % sous 20 kW : ${rate(cls.after90)}/h.` : null] };
    }
    if (p.mode === 'u') return { big: 'Prix inconnu', lines: [st.costText ? `Mention publiée : « ${st.costText} »` : 'Le réseau ne publie pas ce tarif. Vérifiez dans l\'application du réseau.'], unk: true };
    const lines = [st.src === 'ce' ? 'Tarif public dans le fichier officiel, taxes incluses.' : 'Tarif déclaré par la communauté : à confirmer sur place.'];
    if (p.mode === 'h') lines.push('Facturé à la seconde selon le temps branché ; des frais d\'inactivité peuvent s\'ajouter.');
    return { big: priceLabel(p), lines };
  }
  function showDetail(st, focus) {
    const d = $('#detail');
    const pe = priceExplain(st);
    const est = stationEstimate(st);
    const favs = new Set(store.get('favs', []));
    const isFav = favs.has(st.id);
    const okPorts = st.ports.filter(portOk);
    const compat = st.tesla && !vehicle.tesla ? { ok: false, t: 'Réservée aux véhicules ayant accès au réseau Tesla.' }
      : okPorts.length ? { ok: true, t: `${vehicle.name} : compatible (${[...new Set(okPorts.map((p) => p.conn === vehicle.conn ? p.conn + ' natif' : p.conn + ' avec adaptateur'))].join(', ')}).` }
        : { ok: false, t: `${vehicle.name} : aucun connecteur compatible avec vos adaptateurs.` };
    const verified = st.src === 'ce' ? `Source : Circuit électrique · export du ${META.sources.ce.date}` : `Source : Open Charge Map · ${st.verified ? 'dernière vérification ' + st.verified : 'date de vérification inconnue'}`;
    d.replaceChildren(
      el('button', { class: 'd-close', type: 'button', 'aria-label': 'Fermer la fiche', text: '×', onclick: closeDetail }),
      el('p', { class: 'd-net', text: st.net }),
      el('h2', { id: 'dTitle', tabindex: '-1', text: st.name }),
      el('p', { class: 'd-addr', text: st.addr || st.city }),
      el('div', { class: 'price-box' + (pe.unk ? ' unk' : '') },
        el('p', { class: 'lbl', text: 'Tarif du réseau' }), el('p', { class: 'big', text: pe.big }), pe.lines.filter(Boolean).map((l) => el('p', { text: l }))),
      est && Number.isFinite(est.cost) ? el('div', { class: 'est-box' },
        el('span', { text: `Pour votre recharge ${calcPrefs.start} → ${calcPrefs.target} % : ` }), el('strong', { text: '≈ ' + money(est.cost) }),
        el('span', { text: ` · ${fmtDur(est.hours)} · ${fmt(est.grid, 1)} kWh` })) : null,
      el('table', { class: 'ports' },
        el('thead', {}, el('tr', {}, ['Connecteur', 'Puissance', 'Nb', 'Tarif'].map((h) => el('th', { scope: 'col', text: h })))),
        el('tbody', {}, st.ports.map((p) => el('tr', {},
          el('td', { text: p.conn }), el('td', { text: p.kw ? fmt(p.kw, 0, 1) + ' kW' : '—' }), el('td', { text: String(p.count) }), el('td', { text: priceLabel(p) }))))),
      el('p', { class: 'compat' + (compat.ok ? '' : ' no'), text: (compat.ok ? '✓ ' : '✕ ') + compat.t }),
      el('p', { class: 'd-meta', text: [st.acc ? 'Accès : ' + st.acc : null, 'Disponibilité en temps réel non vérifiée', verified].filter(Boolean).join(' · ') }),
      el('div', { class: 'd-actions' },
        el('button', { class: 'btn btn-ghost', type: 'button', 'aria-pressed': String(isFav), text: isFav ? '★ Favori' : '☆ Favori', onclick: (e) => toggleFav(st, e.currentTarget) }),
        el('a', { class: 'btn btn-primary', href: navUrl(st), target: '_blank', rel: 'noopener noreferrer', text: 'Itinéraire' }),
        el('button', { class: 'btn btn-ghost', type: 'button', text: 'Calculer le coût', onclick: () => { useStationInCalc(st); location.hash = '#/calculateur'; } }),
        el('button', { class: 'btn btn-ghost', type: 'button', text: 'Partager', onclick: () => share(st) })),
    );
    d.hidden = false;
    if (focus) $('#dTitle').focus({ preventScroll: true });
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#detail').hidden && !document.querySelector('dialog[open]')) closeDetail(); });
  async function share(st) {
    const url = location.origin + location.pathname + '#/station/' + encodeURIComponent(st.id);
    try {
      if (navigator.share) await navigator.share({ title: st.name, text: `${st.name} — ${st.addr}`, url });
      else { await navigator.clipboard.writeText(url); toast('Lien copié.'); }
    } catch (e) { if (e?.name !== 'AbortError') toast('Partage impossible sur ce navigateur.'); }
  }
  function toggleFav(st, btn) {
    const favs = store.get('favs', []); const i = favs.indexOf(st.id);
    if (i >= 0) favs.splice(i, 1); else favs.unshift(st.id);
    store.set('favs', favs.slice(0, 300));
    const on = i < 0; btn.textContent = on ? '★ Favori' : '☆ Favori'; btn.setAttribute('aria-pressed', String(on));
    toast(on ? 'Ajoutée aux favoris.' : 'Retirée des favoris.');
  }
  function renderFavs() {
    const ids = store.get('favs', []); const list = $('#favList');
    const sts = ids.map((id) => BYID.get(id)).filter(Boolean);
    list.replaceChildren(...sts.map((s) => {
      const li = listItem(s);
      li.querySelector('button').onclick = () => { location.hash = '#/station/' + encodeURIComponent(s.id); };
      return li;
    }));
    $('#favEmpty').hidden = sts.length > 0; list.hidden = !sts.length;
  }

  // ---------- calculateur ----------
  let calcStation = null;
  const CI = { cap: $('#cCap'), cons: $('#cCons'), start: $('#cStart'), target: $('#cTarget'), eff: $('#cEff'), mode: $('#cMode'), rate: $('#cRate'), pow: $('#cPow'), home: $('#cHome') };
  const calcState = { mode: 'k', rate: 0.5, pow: 50, ...store.get('calcPrice', {}) };
  function fillCalcVehicle() {
    CI.cap.value = fmt(vehicle.cap, 0, 1); CI.cons.value = fmt(vehicle.cons, 0, 1);
  }
  function fillCalc() {
    fillCalcVehicle();
    CI.start.value = calcPrefs.start; CI.target.value = calcPrefs.target; CI.eff.value = fmt(calcPrefs.eff, 0, 1);
    CI.home.value = fmt(calcPrefs.home, 2, 4);
    CI.mode.value = calcState.mode; CI.rate.value = fmt(calcState.rate, 2, 4); CI.pow.value = fmt(calcState.pow, 0, 1);
  }
  function useStationInCalc(st) {
    const p = bestPort(st); calcStation = st;
    calcState.mode = p.mode === 'u' ? 'k' : p.mode; calcState.rate = p.price || 0; calcState.pow = p.kw || (st.fast ? 50 : 7.2);
    fillCalc(); calc();
    const tag = $('#calcStation'); tag.textContent = st.name; tag.hidden = false;
  }
  function readNum(input, min, max) {
    const v = parseNum(input.value); const ok = Number.isFinite(v) && v >= min && v <= max;
    input.setAttribute('aria-invalid', String(!ok)); return ok ? v : NaN;
  }
  function calc() {
    let start = +CI.start.value, target = +CI.target.value;
    if (target <= start) { target = Math.min(100, start + 1); CI.target.value = target; }
    $('#oStart').textContent = start + ' %'; $('#oTarget').textContent = target + ' %';
    $('#socFrom').style.width = start + '%'; $('#socAdd').style.width = (target - start) + '%';
    const cap = readNum(CI.cap, 5, 250), cons = readNum(CI.cons, 8, 60), eff = readNum(CI.eff, 50, 100), home = readNum(CI.home, 0, 2);
    const mode = CI.mode.value; const rateV = mode === 'f' || mode === 'd' ? 0 : readNum(CI.rate, 0, 100); const pow = readNum(CI.pow, 1, 400);
    $('#cRateField').hidden = mode === 'f' || mode === 'd';
    $('#cRateLbl').textContent = ({ k: 'Tarif ($/kWh)', h: 'Tarif ($/h)', s: 'Tarif ($/session)' })[mode] || 'Tarif';
    // mémorise les préférences
    if (Number.isFinite(eff)) calcPrefs.eff = eff; if (Number.isFinite(home)) calcPrefs.home = home;
    calcPrefs.start = start; calcPrefs.target = target; store.set('calc', calcPrefs);
    Object.assign(calcState, { mode, ...(Number.isFinite(rateV) ? { rate: rateV } : {}), ...(Number.isFinite(pow) ? { pow } : {}) }); store.set('calcPrice', calcState);
    estVersion++;
    const bad = [cap, cons, eff, home, rateV, pow].some((x) => !Number.isFinite(x));
    const set = (id, t) => { $(id).textContent = t; };
    if (bad) { ['#rCost', '#rEnergy', '#rTime', '#rRange', '#rHome', '#rP100', '#rH100'].forEach((i) => set(i, '—')); set('#calcNote', 'Corrigez les champs en rouge pour voir le résultat.'); return; }
    const r = simulate({ start, target, eff, kw: pow, mode, price: rateV, cap });
    const added = cap * (target - start) / 100;
    const km = added / cons * 100;
    const homeCost = r.grid * home * 1.14975;
    set('#rCost', money(r.cost));
    set('#rEnergy', fmt(r.grid, 1) + ' kWh');
    set('#rTime', fmtDur(r.hours) + (pow >= 20 ? ` (moy. ${fmt(r.avgKw, 0)} kW)` : ''));
    set('#rRange', fmt(km, 0) + ' km');
    set('#rHome', money(homeCost));
    set('#rP100', km > 0 ? money(r.cost / km * 100) : '—');
    set('#rH100', km > 0 ? money(homeCost / km * 100) : '—');
    set('#calcNote', (mode === 'd' ? 'Grille dynamique du Circuit électrique (taxes incluses) appliquée selon la puissance réellement reçue à chaque étape. ' : '')
      + 'Le temps tient compte de la puissance maximale de votre véhicule' + (pow >= 20 ? ' et du ralentissement de la recharge rapide au-delà de 50 %' : '') + '. Frais de stationnement et d\'inactivité exclus.');
  }
  const calcDeb = debounce(calc, 120);
  Object.values(CI).forEach((i) => i.addEventListener('input', () => { if (i === CI.mode || i.type === 'range') calc(); else calcDeb(); }));
  [CI.cap, CI.cons].forEach((i) => i.addEventListener('change', () => {
    const cap = parseNum(CI.cap.value), cons = parseNum(CI.cons.value);
    if (cap >= 5 && cap <= 250 && cons >= 8 && cons <= 60) { vehicle.cap = cap; vehicle.cons = cons; store.set('vehicle', vehicle); estVersion++; }
  }));
  [CI.rate, CI.pow, CI.home, CI.eff].forEach((i) => i.addEventListener('blur', () => { const v = parseNum(i.value); if (Number.isFinite(v)) i.value = fmt(v, i === CI.pow || i === CI.eff ? 0 : 2, i === CI.pow || i === CI.eff ? 1 : 4); }));
  CI.mode.addEventListener('change', () => { $('#calcStation').hidden = true; calcStation = null; });
  $$('#calcVehicle, #calcPrice').forEach((f) => f.addEventListener('submit', (e) => e.preventDefault()));

  // ---------- export CSV ----------
  $('#exportBtn').addEventListener('click', () => {
    const rows = (shown.length ? shown : filtered);
    if (!rows.length) { toast('Aucune station à exporter.'); return; }
    // neutralise les formules (=, +, -, @) pour éviter l'injection dans Excel
    const cell = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = '\'' + s; return '"' + s.replace(/"/g, '""') + '"'; };
    const head = ['id', 'nom', 'adresse', 'ville', 'réseau', 'latitude', 'longitude', 'connecteurs', 'puissance_max_kw', 'tarif', 'source'];
    const lines = [head.join(',')].concat(rows.map((s) => [s.id, s.name, s.addr, s.city, s.net, s.lat, s.lon, [...new Set(s.ports.map((p) => p.conn))].join(' '), s.maxKw || '', s.ports.map(priceLabel).join(' / '), s.src === 'ce' ? 'Circuit électrique' : 'Open Charge Map'].map(cell).join(',')));
    const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = el('a', { href: URL.createObjectURL(blob), download: 'bornes-quebec-recharge.csv' }); document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast(fmt(rows.length) + ' stations exportées.');
  });
  $('#wipeBtn').addEventListener('click', () => {
    store.clear(); vehicle = { ...DEFAULT_VEHICLE }; vehicleSummary(); fillCalc(); calc(); renderFavs(); applyTheme();
    toast('Favoris, véhicule et préférences effacés de cet appareil.');
  });

  // ---------- navigation ----------
  const VIEWS = ['explorer', 'calculateur', 'favoris', 'sources'];
  function route() {
    const h = location.hash.replace(/^#\/?/, '');
    const [view, ...rest] = h.split('/');
    const v = view === 'station' ? 'explorer' : VIEWS.includes(view) ? view : 'explorer';
    VIEWS.forEach((x) => { $('#view-' + x).hidden = x !== v; });
    $$('[data-view]').forEach((a) => { if (a.dataset.view === v) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    document.title = ({ explorer: 'Québec Recharge — bornes et tarifs', calculateur: 'Calculateur — Québec Recharge', favoris: 'Favoris — Québec Recharge', sources: 'Sources — Québec Recharge' })[v];
    if (v === 'explorer') setTimeout(() => map.invalidateSize(), 30);
    if (v === 'favoris') renderFavs();
    if (v === 'calculateur') calc();
    if (view === 'station') routeStation(decodeURIComponent(rest.join('/')));
    else if (v !== 'explorer' && selected) { $('#detail').hidden = true; }
  }
  function routeStation(id) {
    id = id || (location.hash.match(/^#\/station\/(.+)$/) || [])[1];
    if (!id || !STATIONS.length) return;
    const st = BYID.get(decodeURIComponent(id));
    if (!st) { toast('Cette borne n\'existe plus dans les données.'); return; }
    if (!matches(st, [])) { F.compat = false; $('#fCompat').checked = false; F.price = ''; F.net = ''; F.conn = ''; $('#fNet').value = ''; $('#fConn').value = ''; $$('.chip').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.price === ''))); refresh(); }
    if (selected !== st) select(st, { pan: true });
  }
  window.addEventListener('hashchange', route);
  $$('.tabs a, .bottom-nav a').forEach((a) => a.addEventListener('click', () => { $('#main').focus({ preventScroll: true }); }));

  // ---------- installation / hors ligne ----------
  let deferredPrompt = null;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredPrompt = e; if (!IS_STANDALONE) $('#installBtn').hidden = false; });
  if (IS_IOS && !IS_STANDALONE) $('#installBtn').hidden = false;
  $('#installBtn').addEventListener('click', async () => {
    if (deferredPrompt) { deferredPrompt.prompt(); const r = await deferredPrompt.userChoice; deferredPrompt = null; if (r.outcome === 'accepted') $('#installBtn').hidden = true; }
    else if (IS_IOS) $('#iosDialog').showModal();
    else toast('Utilisez le menu du navigateur : « Installer l\'application » ou « Ajouter à l\'écran d\'accueil ».');
  });
  window.addEventListener('appinstalled', () => { $('#installBtn').hidden = true; toast('Application installée.'); });
  const onlineUI = () => { $('#offlineBanner').hidden = navigator.onLine; };
  window.addEventListener('online', onlineUI); window.addEventListener('offline', onlineUI); onlineUI();
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').then((reg) => {
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) toast('Nouvelle version disponible : rouvrez l\'application pour l\'utiliser.'); });
      });
    }).catch(() => { /* le site fonctionne sans service worker */ });
  }

  // ---------- démarrage ----------
  vehicleSummary(); fillCalc(); calc();
  route();
  loadData().then((ok) => {
    if (!ok) return;
    buildMarkers(); refresh(); calc(); route();
  });
})();
