(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const map = L.map('map', { maxZoom: 19, zoomSnap: 0.25 }).setView([39, 35], 6);
  // OpenFreeMap anahtar ve Referer istemez; dosyadan açılan sayfada da çalışır
  L.maplibreGL({ style: 'https://tiles.openfreemap.org/styles/liberty' }).addTo(map);

  const accent = () => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
  const nf = (v, d) => v.toLocaleString('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d });
  let start = null, pin = null, routes = [], lines = [], chosen = 0, hover = null, fromGps = false, turn = 0, busy = false;

  function say(text, error) {
    $('status').textContent = text;
    $('status').classList.toggle('error', !!error);
  }
  function save() {
    const f = new FormData($('form'));
    try { localStorage.setItem('kosu-rota', JSON.stringify({ start, fromGps, km: $('km').value, terrain: f.get('terrain'), shape: f.get('shape') })); } catch (e) { /* özel mod */ }
  }
  function setStart(p, text, gps) {
    if (busy) return;
    start = p; fromGps = !!gps;
    if (pin) pin.setLatLng(p);
    else pin = L.circleMarker(p, { radius: 9, color: '#fff', weight: 3, fillColor: '#1c2420', fillOpacity: 1, interactive: false }).addTo(map);
    $('where').textContent = text;
    clearRoutes();
    save();
  }
  function clearRoutes() {
    lines.forEach(l => l.remove());
    if (hover) hover.remove();
    arrows.clearLayers();
    lines = []; routes = []; hover = null;
    $('results').hidden = true;
  }
  function locate() {
    return new Promise((ok, fail) => {
      if (!navigator.geolocation) return fail(new Error('Bu tarayıcı konum vermiyor. Adres yaz veya haritaya dokun.'));
      say('Konumun bulunuyor…');
      navigator.geolocation.getCurrentPosition(p => {
        const acc = Math.round(p.coords.accuracy);
        setStart([p.coords.latitude, p.coords.longitude], `Konumun kullanılıyor (±${acc} m).` +
          (acc > 150 ? ' Konum kabaca bulundu; nokta yanlışsa haritaya dokunup düzelt.' : ''), true);
        map.setView(start, 15);
        say(''); ok();
      }, e => fail(new Error(e.code === 1 ? 'Konum izni verilmedi. Adres yaz veya haritaya dokun.' : 'Konum bulunamadı. Adres yaz veya haritaya dokun.')),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
    });
  }
  async function find() {
    const q = $('address').value.trim();
    if (!q) return;
    say('Adres aranıyor…');
    try {
      const hit = await Services.search(q);
      if (!hit) return say('Adres bulunamadı.', true);
      setStart(hit.point, hit.name);
      map.setView(hit.point, 15);
      say('');
    } catch (e) { say('Adres servisine ulaşılamadı.', true); }
  }

  async function generate() {
    if (busy) return;
    const f = new FormData($('form')), terrain = f.get('terrain'), target = parseFloat($('km').value) * 1000;
    try {
      if (!start) await locate();
      busy = true;
      $('go').disabled = $('again').disabled = true;
      clearRoutes();
      save();
      say('Arazi inceleniyor…');
      const found = await Core.generate({
        start, target, terrain, shape: f.get('shape'), turn, count: 6,
        route: p => Services.route(p, terrain),
        elevation: Services.elevation,
        progress: (i, n) => say(`Rota deneniyor: ${i}/${n}`)
      });
      if (!found.length) return say('Buradan bu mesafeye uygun rota çıkmadı. Başlangıcı veya şekli değiştir.', true);
      const shape = f.get('shape');
      found.forEach(r => { r.outback = shape === 'outback'; });
      routes = found;
      const best = found[0];
      const want = { flat: 'Düz', rolling: 'Dalgalı', hills: 'Tepeli' }[terrain];
      say(best.label === want ? '' : `Bu çevrede tam "${want}" bir rota çıkmadı; en yakınları bunlar.`);
      draw();
    } catch (e) {
      say(e.message, true);
    } finally {
      busy = false;
      $('go').disabled = $('again').disabled = false;
    }
  }

  function draw() {
    lines = routes.map((r, i) => L.polyline(r.pts, { weight: 5 }).addTo(map).on('click', e => { L.DomEvent.stop(e); choose(i); }));
    $('list').replaceChildren(...routes.map((r, i) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'route';
      b.innerHTML = `<b>${nf(r.distance / 1000, 1)} km</b><span>${r.label}</span><small>${Math.round(r.up)} m tırmanış` +
        (r.overlap > 0.1 && r.overlap < 0.9 ? `, %${Math.round(r.overlap * 100)} tekrar` : '') + '</small>';
      b.onclick = () => choose(i);
      return b;
    }));
    $('results').hidden = false;
    choose(0);
  }
  function choose(i) {
    chosen = i;
    if (hover) { hover.remove(); hover = null; }
    lines.forEach((l, k) => l.setStyle(k === i ? { color: '#c8410b', opacity: 1, weight: 6 } : { color: '#4b5a68', opacity: 0.45, weight: 4 }));
    lines[i].bringToFront();
    [...$('list').children].forEach((b, k) => b.setAttribute('aria-pressed', k === i));
    map.fitBounds(lines[i].getBounds(), { padding: [36, 36] });
    drawArrows();
    chart(routes[i]);
    $('share').hidden = !(navigator.canShare && navigator.canShare({ files: [file()] }));
    $('download').className = $('share').hidden ? 'main' : 'soft';
    $('download').style.width = '100%';
  }
  // Koşu yönü. Git-gelde oklar yolun iki yanına ayrılır: turuncu gidiş, koyu dönüş
  const arrows = L.layerGroup().addTo(map);
  function drawArrows() {
    arrows.clearLayers();
    const r = routes[chosen];
    if (!r) return;
    const px = r.pts.map(p => map.latLngToLayerPoint(p)), at = [0];
    for (let i = 1; i < px.length; i++) at.push(at[i - 1] + px[i].distanceTo(px[i - 1]));
    const total = at[at.length - 1], turnAt = total / 2;
    const point = d => {
      let i = at.findIndex(v => v >= d);
      if (i < 1) i = i < 0 ? px.length - 1 : 1;
      const t = at[i] > at[i - 1] ? (d - at[i - 1]) / (at[i] - at[i - 1]) : 0;
      return px[i - 1].add(px[i].subtract(px[i - 1]).multiplyBy(t));
    };
    const gap = Math.max(r.outback ? 64 : 80, total / 120);
    for (let d = gap / 2; d < total; d += gap) {
      const back = r.outback && d > turnAt;
      if (r.outback && Math.abs(d - turnAt) < 24) continue;
      const a = point(Math.max(0, d - 8)), b = point(Math.min(total, d + 8)), v = b.subtract(a), len = Math.hypot(v.x, v.y);
      if (len < 4) continue;
      let p = point(d);
      if (r.outback) p = p.add(L.point(-v.y / len * 16, v.x / len * 16));
      const deg = Math.atan2(v.y, v.x) * 180 / Math.PI;
      L.marker(map.layerPointToLatLng(p), { interactive: false, keyboard: false, icon: L.divIcon({
        className: 'arrow', iconSize: [26, 26],
        html: `<svg viewBox="-9 -9 18 18" style="transform:rotate(${deg.toFixed(0)}deg)"><path d="M-5-6 6 0-5 6-2 0Z" fill="${r.outback && !back ? '#c8410b' : '#1f3a5f'}" stroke="#fff" stroke-width="2.5" paint-order="stroke"/></svg>`
      }) }).addTo(arrows);
    }
    const tag = (p, text) => L.tooltip({ permanent: true, direction: 'top', offset: [0, -8], className: 'tag' }).setLatLng(p).setContent(text).addTo(arrows);
    tag(r.pts[0], r.outback ? 'Başlangıç' : 'Başlangıç ve bitiş');
    if (r.outback) {
      const turnPoint = map.layerPointToLatLng(point(turnAt));
      L.circleMarker(turnPoint, { radius: 7, color: '#fff', weight: 2, fillColor: '#1f3a5f', fillOpacity: 1, interactive: false }).addTo(arrows);
      tag(turnPoint, 'Dönüş noktası');
    }
    $('legend').hidden = !r.outback;
  }
  map.on('zoomend', drawArrows);

  function chart(r) {
    const lo = Math.min(...r.ele), hi = Math.max(...r.ele), top = Math.max(hi, lo + 30), n = r.ele.length - 1;
    const pt = r.ele.map((e, i) => `${(i / n * 300).toFixed(1)},${(86 - (e - lo) / (top - lo) * 78).toFixed(1)}`);
    $('chart').innerHTML = `<svg viewBox="0 0 300 90" preserveAspectRatio="none" role="img" aria-label="Yükseklik: ${Math.round(lo)} ile ${Math.round(hi)} metre arası">
      <polygon points="0,90 ${pt.join(' ')} 300,90" fill="${accent()}" opacity=".18"/>
      <polyline points="${pt.join(' ')}" fill="none" stroke="${accent()}" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>
      <p><span id="at">Yükseklik</span><span>${Math.round(lo)}–${Math.round(hi)} m</span></p>`;
    const svg = $('chart').firstElementChild;
    svg.onpointermove = e => {
      const box = svg.getBoundingClientRect();
      const i = Math.round(Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) * n);
      if (!hover) hover = L.circleMarker(r.pts[i], { radius: 7, color: '#fff', weight: 2, fillColor: '#c8410b', fillOpacity: 1, interactive: false }).addTo(map);
      hover.setLatLng(r.pts[i]);
      $('at').textContent = `${nf(i / n * r.distance / 1000, 1)}. km: ${Math.round(r.ele[i])} m`;
    };
    svg.onpointerleave = () => { if (hover) hover.remove(); hover = null; $('at').textContent = 'Yükseklik'; };
  }
  function file() {
    const r = routes[chosen], name = `Koşu ${nf(r.distance / 1000, 1)} km ${r.label}`;
    return new File([Core.gpx(r, name)], `kosu-${(r.distance / 1000).toFixed(1)}km-${chosen + 1}.gpx`, { type: 'application/gpx+xml' });
  }

  $('form').onsubmit = e => { e.preventDefault(); turn = 0; generate(); };
  $('again').onclick = () => { turn += 0.7; generate(); };
  $('locate').onclick = () => locate().catch(e => say(e.message, true));
  $('find').onclick = find;
  $('address').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); find(); } };
  $('quick').onclick = e => { if (e.target.tagName === 'BUTTON') { $('km').value = e.target.textContent; save(); } };
  $('download').onclick = () => {
    const f = file(), a = document.createElement('a');
    a.href = URL.createObjectURL(f); a.download = f.name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  };
  $('share').onclick = () => navigator.share({ files: [file()] }).catch(e => { if (e.name !== 'AbortError') say('Paylaşım açılamadı. GPX indir düğmesini kullan.', true); });
  // Rota varken yanlışlıkla dokunmak başlangıcı değiştirip rotayı silmesin diye onay ister
  map.on('click', e => {
    if (busy) return;
    const pick = () => setStart([e.latlng.lat, e.latlng.lng], 'Haritada seçtiğin nokta kullanılıyor.');
    if (!routes.length) return pick();
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'main'; b.textContent = 'Buradan başla';
    b.onclick = () => { map.closePopup(); pick(); };
    L.popup({ closeButton: false }).setLatLng(e.latlng).setContent(b).openOn(map);
  });

  try {
    const s = JSON.parse(localStorage.getItem('kosu-rota'));
    if (s) {
      $('km').value = s.km;
      for (const k of ['terrain', 'shape']) document.querySelector(`[name=${k}][value=${s[k]}]`).checked = true;
      if (s.start) {
        map.setView(s.start, 14);
        // Eski GPS konumu bayat olabilir: yalnızca elle seçilen nokta geri gelir
        if (s.fromGps === false) setStart(s.start, 'Son seçtiğin başlangıç noktası kullanılıyor.');
      }
    }
  } catch (e) { /* bozuk kayıt: varsayılanlarla devam */ }
})();
