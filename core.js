/* Rota üretiminin arayüzden bağımsız kısmı. Koordinatlar her yerde [lat, lon]. */
(function (root) {
  'use strict';
  const R = 6371008.8, rad = Math.PI / 180;

  function dist(a, b) {
    const s = Math.sin((b[0] - a[0]) * rad / 2), t = Math.sin((b[1] - a[1]) * rad / 2);
    return 2 * R * Math.asin(Math.sqrt(s * s + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * t * t));
  }
  // Başlangıçtan x metre doğu, y metre kuzey
  function offset(p, x, y) {
    return [p[0] + y / R / rad, p[1] + x / (R * Math.cos(p[0] * rad)) / rad];
  }
  function length(c) {
    let d = 0;
    for (let i = 1; i < c.length; i++) d += dist(c[i - 1], c[i]);
    return d;
  }
  function decodePolyline(str, precision) {
    const f = Math.pow(10, precision), out = [];
    let i = 0, lat = 0, lon = 0;
    function next() {
      let b, shift = 0, r = 0;
      do { b = str.charCodeAt(i++) - 63; r |= (b & 31) << shift; shift += 5; } while (b >= 32);
      return r & 1 ? ~(r >> 1) : r >> 1;
    }
    while (i < str.length) { lat += next(); lon += next(); out.push([lat / f, lon / f]); }
    return out;
  }
  // Çıkmaz sokağa girip aynı yoldan dönülen kısımları siler (a-b-a -> a)
  function trimSpurs(c) {
    const out = [];
    for (const p of c) {
      const n = out.length;
      if (n && dist(out[n - 1], p) < 0.5) continue;
      if (n > 1 && dist(out[n - 2], p) < 0.5) out.pop();
      else out.push(p);
    }
    return out;
  }
  function cut(c, target) {
    const out = [c[0]];
    let d = 0;
    for (let i = 1; i < c.length; i++) {
      const s = dist(c[i - 1], c[i]);
      if (d + s >= target) {
        const t = s ? (target - d) / s : 0;
        out.push([c[i - 1][0] + (c[i][0] - c[i - 1][0]) * t, c[i - 1][1] + (c[i][1] - c[i - 1][1]) * t]);
        return out;
      }
      d += s; out.push(c[i]);
    }
    return out;
  }
  function resample(c, step) {
    const total = length(c), n = Math.max(1, Math.round(total / step)), gap = total / n, out = [c[0]];
    let d = 0, want = gap;
    for (let i = 1; i < c.length; i++) {
      const s = dist(c[i - 1], c[i]);
      while (s && d + s >= want - 1e-6 && out.length < n) {
        const t = (want - d) / s;
        out.push([c[i - 1][0] + (c[i][0] - c[i - 1][0]) * t, c[i - 1][1] + (c[i][1] - c[i - 1][1]) * t]);
        want += gap;
      }
      d += s;
    }
    out.push(c[c.length - 1]);
    return out;
  }
  function smooth(v, half) {
    return v.map((_, i) => {
      const h = Math.min(half, i, v.length - 1 - i);
      let s = 0;
      for (let k = i - h; k <= i + h; k++) s += v[k];
      return s / (2 * h + 1);
    });
  }
  // Yalnızca `threshold` metreyi aşan yükselişleri sayar; veri gürültüsü tırmanış sayılmaz
  function gain(e, threshold) {
    let ref = e[0], up = 0;
    for (const v of e) {
      if (v - ref >= threshold) { up += v - ref; ref = v; }
      else if (v < ref) ref = v;
    }
    return up;
  }
  // Yükseklik verisinde deniz tam 0 ya da belirgin eksi. Hafif eksi değerler kara olabilir
  const isSea = v => Math.abs(v) < 0.05 || v < -10;
  // a rotasının b ile çakışan oranı (0-1)
  function shared(a, b) {
    return a.filter(p => b.some(q => Math.abs(p[0] - q[0]) < 0.0004 && dist(p, q) < 30)).length / a.length;
  }
  // Rotanın kendi üzerinden tekrar geçen oranı (0-1)
  function overlap(pts, step) {
    const skip = Math.ceil(120 / step), n = pts.length;
    let hit = 0;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const gapIdx = Math.abs(i - j);
        if (gapIdx < skip || n - gapIdx < skip) continue;
        if (Math.abs(pts[i][0] - pts[j][0]) < 0.0002 && dist(pts[i], pts[j]) < 14) { hit++; break; }
      }
    }
    return hit / n;
  }

  // Başlangıçtan geçen elips. aspect 1 = daire, küçük değer = ince uzun (sahil, vadi)
  function ellipse(start, bearing, aspect, perimeter, n) {
    const h = Math.pow((1 - aspect) / (1 + aspect), 2);
    const a = perimeter / (Math.PI * (1 + aspect) * (1 + 3 * h / (10 + Math.sqrt(4 - 3 * h))));
    const out = [];
    for (let i = 0; i < n; i++) {
      const t = 2 * Math.PI * i / n, u = a * (1 - Math.cos(t)), v = a * aspect * Math.sin(t);
      out.push(offset(start, u * Math.sin(bearing) + v * Math.cos(bearing), u * Math.cos(bearing) - v * Math.sin(bearing)));
    }
    return out;
  }
  function line(start, bearing, len, n) {
    return Array.from({ length: n + 1 }, (_, i) =>
      offset(start, len * i / n * Math.sin(bearing), len * i / n * Math.cos(bearing)));
  }

  // Düşük puan iyi. perKm: km başına tırmanış (m)
  function terrainCost(terrain, perKm) {
    if (terrain === 'flat') return perKm / 10;
    if (terrain === 'rolling') return Math.abs(perKm - 12) / 10;
    return Math.max(0, 40 - perKm) / 10;
  }
  function terrainLabel(perKm) {
    return perKm < 8 ? 'Düz' : perKm < 18 ? 'Dalgalı' : 'Tepeli';
  }

  // Rota servisine gitmeden önce arazi verisiyle yönleri eler
  async function plan(o) {
    const turn = o.turn || 0, list = [];
    for (let i = 0; i < 16; i++) {
      const bearing = turn + i * Math.PI / 8;
      if (o.shape === 'outback') list.push({ bearing, aspect: 0 });
      else [1, 0.4].forEach(aspect => list.push({ bearing, aspect }));
    }
    await Promise.all(list.map(async s => {
      const probe = s.aspect ? ellipse(o.start, s.bearing, s.aspect, o.target / 1.3, 40)
        : line(o.start, s.bearing, o.target / 2.4, 30);
      const e = await o.elevation(probe);
      const sea = e.filter(isSea).length / e.length;
      const up = gain(e.map(v => Math.max(0, v)), 3) * (s.aspect ? 1 : 2);
      s.cost = terrainCost(o.terrain, up / (o.target / 1000)) + (sea > 0.05 ? sea * 30 : 0);
    }));
    list.sort((a, b) => a.cost - b.cost);
    const picked = [];
    for (const s of list) {
      const near = picked.some(p => Math.cos(p.bearing - s.bearing) > Math.cos(Math.PI / 7));
      if (!near) picked.push(s);
      if (picked.length === o.count) break;
    }
    return picked;
  }

  async function analyse(coords, o) {
    const step = 25, pts = resample(coords, step);
    const raw = await o.elevation(pts);
    const ele = smooth(raw.map(v => Math.max(0, v)), 3);
    const distance = length(coords), up = gain(ele, 3), perKm = up / (distance / 1000);
    const rep = overlap(pts, step), err = Math.abs(distance - o.target) / o.target;
    return {
      pts, ele, distance, up, perKm, overlap: rep, err, label: terrainLabel(perKm),
      cost: terrainCost(o.terrain, perKm) + err * 20 + (o.shape === 'outback' ? 0 : rep * 6)
    };
  }

  async function build(seed, o) {
    let size = o.shape === 'outback' ? o.target / 2.4 : o.target / 1.3, best = null;
    for (let tries = 0; tries < 3; tries++) {
      let coords;
      if (o.shape === 'outback') {
        const there = trimSpurs(await o.route([o.start, line(o.start, seed.bearing, size, 1)[1]]));
        const got = length(there);
        if (got < o.target / 2) {
          if (got < 100) return null;
          size *= Math.min(2.5, o.target / 2 / got * 1.08);
          continue;
        }
        const half = cut(there, o.target / 2);
        coords = half.concat(half.slice(0, -1).reverse());
      } else {
        const via = ellipse(o.start, seed.bearing, seed.aspect, size, 5).slice(1);
        const height = await o.elevation(via), dry = via.filter((_, i) => !isSea(height[i]));
        if (dry.length < 2) return null;
        coords = trimSpurs(await o.route([o.start, ...dry, o.start]));
      }
      const got = length(coords);
      if (got < 200) return null;
      const err = Math.abs(got - o.target) / o.target;
      if (!best || err < best.err) best = { coords, err };
      if (err < 0.03) break;
      size *= Math.min(2, Math.max(0.4, o.target / got));
    }
    return best && best.err < 0.25 ? analyse(best.coords, o) : null;
  }

  // o: {start, target, terrain, shape, turn, count, route(points), elevation(points), progress(i, n)}
  async function generate(o) {
    const seeds = await plan(o), routes = [];
    let lastError = null;
    for (let i = 0; i < seeds.length; i++) {
      if (o.progress) o.progress(i + 1, seeds.length);
      try {
        const r = await build(seeds[i], o);
        if (r) routes.push(r);
      } catch (e) { if (!e.noRoute) lastError = e; }
    }
    if (!routes.length && lastError) throw lastError;
    const out = [];
    for (const r of routes.sort((a, b) => a.cost - b.cost)) {
      if (out.length < 3 && !out.some(x => shared(r.pts, x.pts) > 0.7)) out.push(r);
    }
    return out;
  }

  function gpx(route, name) {
    const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const pts = route.pts.map((p, i) =>
      `      <trkpt lat="${p[0].toFixed(6)}" lon="${p[1].toFixed(6)}"><ele>${route.ele[i].toFixed(1)}</ele></trkpt>`).join('\n');
    return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="kosu-rota" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>${esc(name)}</name></metadata>
  <trk>
    <name>${esc(name)}</name>
    <type>running</type>
    <trkseg>
${pts}
    </trkseg>
  </trk>
</gpx>
`;
  }

  const api = { dist, offset, length, decodePolyline, trimSpurs, cut, resample, smooth, gain, overlap, ellipse, plan, generate, gpx };
  if (typeof module !== 'undefined') module.exports = api; else root.Core = api;
})(this);
