/* Dış servisler: rota, yükseklik, adres. Hiçbiri API anahtarı istemez. */
(function (root) {
  'use strict';
  const VALHALLA = 'https://valhalla1.openstreetmap.de/route';
  const BROUTER = 'https://brouter.de/brouter';
  const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
  const TERRAIN = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
  const ZOOM = 13;

  // Ortak kullanılan ücretsiz sunucular: saniyede en fazla bir istek
  let queue = Promise.resolve(), last = 0;
  function polite(url) {
    const run = queue.then(async () => {
      const wait = last + 1100 - Date.now();
      if (wait > 0) await new Promise(r => setTimeout(r, wait));
      last = Date.now();
      const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 20000);
      try { return await fetch(url, { signal: ctl.signal }); } finally { clearTimeout(timer); }
    });
    queue = run.catch(() => {});
    return run;
  }

  // Bu noktalar arasında koşulabilir yol yok; servis hatası değil
  function noRoute() { return Object.assign(new Error('Yol yok'), { noRoute: true }); }

  async function valhalla(points, terrain) {
    const body = {
      locations: points.map((p, i) => {
        const end = i === 0 || i === points.length - 1;
        return { lat: +p[0].toFixed(6), lon: +p[1].toFixed(6), type: end ? 'break' : 'through', radius: end ? 0 : 150 };
      }),
      costing: 'pedestrian',
      costing_options: { pedestrian: {
        use_hills: { flat: 0, rolling: 0.5, hills: 1 }[terrain],
        exclude_ferries: true, use_ferry: 0, walkway_factor: 0.7, sidewalk_factor: 0.85, driveway_factor: 8, step_penalty: 120
      } },
      directions_type: 'none'
    };
    const r = await polite(VALHALLA + '?json=' + encodeURIComponent(JSON.stringify(body)));
    if (r.status === 400) throw noRoute();
    if (!r.ok) throw new Error('Valhalla ' + r.status);
    const trip = (await r.json()).trip, legs = trip.legs;
    if (trip.summary.has_ferry) throw noRoute();
    return legs.flatMap(l => root.Core.decodePolyline(l.shape, 6));
  }
  async function brouter(points) {
    const ll = points.map(p => p[1].toFixed(6) + ',' + p[0].toFixed(6)).join('|');
    const r = await polite(BROUTER + '?lonlats=' + encodeURIComponent(ll) + '&profile=hiking-mountain&alternativeidx=0&format=geojson');
    if (!r.ok) throw new Error('BRouter ' + r.status);
    const f = (await r.json()).features[0];
    if (JSON.stringify(f.properties.messages || '').includes('route=ferry')) throw noRoute();
    return f.geometry.coordinates.map(c => [c[1], c[0]]);
  }
  async function route(points, terrain) {
    try { return await valhalla(points, terrain); }
    catch (e) {
      if (e.noRoute) throw e;
      try { return await brouter(points); }
      catch (e2) { if (e2.noRoute) throw e2; throw new Error('Rota servislerine ulaşılamadı (' + e.message + '; ' + e2.message + ').'); }
    }
  }

  const tiles = new Map();
  function tile(x, y) {
    const key = x + '/' + y;
    if (!tiles.has(key)) {
      const p = new Promise((ok, fail) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          const c = document.createElement('canvas');
          c.width = c.height = 256;
          const g = c.getContext('2d', { willReadFrequently: true });
          g.drawImage(img, 0, 0);
          ok(g.getImageData(0, 0, 256, 256).data);
        };
        img.onerror = () => { tiles.delete(key); fail(new Error('Yükseklik verisi alınamadı.')); };
        img.src = `${TERRAIN}/${ZOOM}/${key}.png`;
      });
      tiles.set(key, p);
    }
    return tiles.get(key);
  }
  async function pixel(px, py) {
    const d = await tile(px >> 8, py >> 8), i = ((py & 255) * 256 + (px & 255)) * 4;
    return d[i] * 256 + d[i + 1] + d[i + 2] / 256 - 32768;
  }
  function elevation(points) {
    const size = 256 * 2 ** ZOOM;
    return Promise.all(points.map(async p => {
      const s = Math.sin(p[0] * Math.PI / 180);
      const x = (p[1] + 180) / 360 * size - 0.5;
      const y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * size - 0.5;
      const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
      const [a, b, c, d] = await Promise.all([pixel(x0, y0), pixel(x0 + 1, y0), pixel(x0, y0 + 1), pixel(x0 + 1, y0 + 1)]);
      return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
    }));
  }
  async function search(q) {
    const r = await polite(NOMINATIM + '?format=jsonv2&limit=1&accept-language=tr&q=' + encodeURIComponent(q));
    if (!r.ok) throw new Error('Adres servisi yanıt vermedi.');
    const [hit] = await r.json();
    return hit ? { point: [+hit.lat, +hit.lon], name: hit.display_name } : null;
  }
  root.Services = { route, elevation, search };
})(this);
