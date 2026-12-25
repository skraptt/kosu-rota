const test = require('node:test'), assert = require('node:assert');
const C = require('../core.js');
const S = [41.0, 29.0];
// Sahte rota motoru: noktaları %25 uzatarak birleştirir
const zigzag = async pts => pts.flatMap((p, i) => {
  if (!i) return [p];
  const q = pts[i - 1], m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], d = C.dist(p, q) * 0.375;
  const nx = (p[0] - q[0]), ny = (p[1] - q[1]) * Math.cos(S[0] * Math.PI / 180), l = Math.hypot(nx, ny);
  return [C.offset(m, -nx / l * d, ny / l * d), p];
});
const run = (shape, terrain, elevation) => C.generate({ start: S, target: 10000, terrain, shape, count: 5, route: zigzag, elevation });

test('mesafe', () => assert.ok(Math.abs(C.dist([41, 29], [42, 29]) - 111195) < 5));
test('polyline', () => assert.deepEqual(C.decodePolyline('_p~iF~ps|U_ulLnnqC', 5), [[38.5, -120.2], [40.7, -120.95]]));
test('çıkmaz budama', () => {
  const p = [0, 1, 2, 3].map(i => C.offset(S, i * 100, 0)), side = C.offset(S, 100, 100), far = C.offset(S, 100, 200);
  assert.deepEqual(C.trimSpurs([p[0], p[1], side, far, side, p[1], p[2], p[3]]), p);
});
test('gürültü tırmanış sayılmaz', () => {
  assert.equal(C.gain([10, 11, 10, 12, 10, 11], 3), 0);
  assert.equal(C.gain([10, 20, 10, 20], 3), 20);
});
test('tur: mesafe tutar, başladığı yerde biter', async () => {
  const r = await run('loop', 'flat', async p => p.map(() => 10));
  assert.ok(r.length >= 2);
  for (const x of r) { assert.ok(x.err < 0.03); assert.ok(C.dist(x.pts[0], x.pts.at(-1)) < 1); }
});
test('git-gel: tam mesafe', async () => {
  const [x] = await run('outback', 'flat', async p => p.map(() => 10));
  assert.ok(Math.abs(x.distance - 10000) < 5);
});
test('düz ve tepe farklı yöne gider', async () => {
  // Batı düz, doğu dalgalı tepe
  const ele = async p => p.map(q => q[1] > 29 ? 60 + 60 * Math.sin((q[0] + q[1]) * 900) : 10);
  const flat = (await run('loop', 'flat', ele))[0], hill = (await run('loop', 'hills', ele))[0];
  assert.ok(flat.up * 3 < hill.up, `${flat.up} / ${hill.up}`);
});
test('deniz yönü elenir', async () => {
  const seeds = await C.plan({ start: S, target: 10000, terrain: 'flat', shape: 'outback', count: 3, elevation: async p => p.map(q => q[0] < 41 - 1e-6 ? 0 : 10) });
  for (const s of seeds) assert.ok(Math.cos(s.bearing) > -1e-6);
});
test('GPX', async () => {
  const x = C.gpx({ pts: [S, S], ele: [1, 2] }, 'a & b');
  assert.match(x, /<name>a &amp; b<\/name>/); assert.equal(x.match(/<trkpt/g).length, 2);
});
