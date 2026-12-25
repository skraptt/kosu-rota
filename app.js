(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const map = L.map('map').setView([39, 35], 6);
  // OSM karo sunucusu Referer ister; dosyadan açılan sayfa bunu gönderemez
  const local = location.protocol === 'file:';
  L.tileLayer(local ? 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png'
    : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' + (local ? ' &copy; CARTO' : '')
  }).addTo(map);

  const accent = () => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
  const nf = (v, d) => v.toLocaleString('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d });
  let start = null, pin = null, routes = [], lines = [], chosen = 0, hover = null, turn = 0, busy = false;

  function say(text, error) {
    $('status').textContent = text;
    $('status').classList.toggle('error', !!error);
  }
  function save() {
    const f = new FormData($('form'));
    try { localStorage.setItem('kosu-rota', JSON.stringify({ start, km: $('km').value, terrain: f.get('terrain'), shape: f.get('shape') })); } catch (e) { /* özel mod */ }
  }
  function setStart(p, text) {
    if (busy) return;
    start = p;
    if (pin) pin.setLatLng(p);
    else pin = L.circleMarker(p, { radius: 9, color: '#fff', weight: 3, fillColor: '#1c2420', fillOpacity: 1, interactive: false }).addTo(map);
    $('where').textContent = text;
    clearRoutes();
    save();
  }
  function clearRoutes() {
    lines.forEach(l => l.remove());
    if (hover) hover.remove();
    lines = []; routes = []; hover = null;
    $('results').hidden = true;
  }
  function locate() {
    return new Promise((ok, fail) => {
      if (!navigator.geolocation) return fail(new Error('Bu tarayıcı konum vermiyor. Adres yaz veya haritaya dokun.'));
      say('Konumun bulunuyor…');
      navigator.geolocation.getCurrentPosition(p => {
        setStart([p.coords.latitude, p.coords.longitude], `Konumun kullanılıyor (±${Math.round(p.coords.accuracy)} m).`);
        map.setView(start, 15);
        say(''); ok();
      }, e => fail(new Error(e.code === 1 ? 'Konum izni verilmedi. Adres yaz veya haritaya dokun.' : 'Konum bulunamadı. Adres yaz veya haritaya dokun.')),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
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
    map.fitBounds(lines[i].getBounds(), { padding: [24, 24] });
    chart(routes[i]);
    $('share').hidden = !(navigator.canShare && navigator.canShare({ files: [file()] }));
    $('download').className = $('share').hidden ? 'main' : 'soft';
    $('download').style.width = '100%';
  }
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
  map.on('click', e => setStart([e.latlng.lat, e.latlng.lng], 'Haritada seçtiğin nokta kullanılıyor.'));

  try {
    const s = JSON.parse(localStorage.getItem('kosu-rota'));
    if (s) {
      $('km').value = s.km;
      for (const k of ['terrain', 'shape']) document.querySelector(`[name=${k}][value=${s[k]}]`).checked = true;
      if (s.start) { setStart(s.start, 'Son başlangıç noktan kullanılıyor.'); map.setView(s.start, 14); }
    }
  } catch (e) { /* bozuk kayıt: varsayılanlarla devam */ }
})();
