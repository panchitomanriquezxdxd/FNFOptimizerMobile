const test = require('node:test');
const assert = require('node:assert');
const zlib = require('node:zlib');
const UPNG = require('../vendor/upng.min.js');
const core = require('../src/core.js');

const enc = (s) => new TextEncoder().encode(s);
const dec = (b) => new TextDecoder().decode(b);

function art(w, h) {
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if ((x - w / 2) ** 2 + (y - h / 2) ** 2 > (h / 2) ** 2) continue;
    rgba.set([(x * 255 / w) | 0, (y * 255 / h) | 0, 180, 255], (y * w + x) * 4);
  }
  return { width: w, height: h, rgba };
}
// PNG RGBA sin compresión, como entrada "pesada"
function rawPng({ width, height, rgba }) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(zlib.crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 6], 8);
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) rows.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(rows, { level: 0 })), chunk('IEND', Buffer.alloc(0))]));
}

async function run(map, options, deps = {}) {
  const out = new Map();
  const files = Object.entries(map).map(([path, bytes]) => ({ path, read: async () => bytes }));
  const report = await core.optimize(files, options, { UPNG, ...deps }, (p, b) => out.set(p, b));
  return { out, report };
}

const XML = '<TextureAtlas imagePath="BF.png">\n<SubTexture name="idle0000" x="0" y="0" width="400" height="600" frameX="-10" frameY="-20" frameWidth="420" frameHeight="640"/>\n</TextureAtlas>';
const CHAR = { image: 'characters/BF', scale: 1, no_antialiasing: false, animations: [{ anim: 'idle', name: 'idle', offsets: [5, -7] }] };
const psych = (extra = {}) => ({
  'Mod/pack.json': enc('{}'),
  'Mod/characters/bf.json': enc(JSON.stringify(CHAR)),
  'Mod/images/characters/BF.png': rawPng(art(1024, 1024)),
  'Mod/images/characters/BF.xml': enc(XML),
  ...extra,
});

test('detecta los tres motores', () => {
  assert.deepStrictEqual(core.detectEngines(['m/pack.json']), ['Psych Engine']);
  assert.deepStrictEqual(core.detectEngines(['m/_polymod_meta.json', 'm/data/characters/a.json']), ['V-Slice']);
  assert.deepStrictEqual(core.detectEngines(['m/data/characters/a.xml']), ['Codename Engine']);
});

test('comprime PNG sin cambiar dimensiones y limpia sobrantes', async () => {
  const png = rawPng(art(256, 256));
  const { out, report } = await run({ 'a/images/x.png': png, 'a/x.psd': enc('zz'), '__MACOSX/a': enc('z') }, {});
  const result = core.decodePng(UPNG, out.get('a/images/x.png'));
  assert.ok(out.get('a/images/x.png').length < png.length);
  assert.strictEqual(result.width, 256);
  assert.strictEqual(result.rgba[3], 0, 'la esquina sigue transparente');
  assert.strictEqual(out.size, 1);
  assert.strictEqual(report.removed.length, 2);
});

test('el modo sin pérdida conserva cada píxel', async () => {
  const img = art(200, 200);
  const { out } = await run({ 'x.png': rawPng(img) }, { png: 'lossless' });
  assert.deepStrictEqual(core.decodePng(UPNG, out.get('x.png')).rgba, img.rgba);
});

test('un PNG dañado se conserva', async () => {
  const bad = new Uint8Array(4000).fill(7);
  const { out } = await run({ 'x.png': bad }, {});
  assert.deepStrictEqual(out.get('x.png'), bad);
});

test('el audio solo se reemplaza si mejora', async () => {
  const ogg = new Uint8Array(100000);
  const smaller = await run({ 'songs/a/Inst.ogg': ogg }, {}, { encodeAudio: async () => new Uint8Array(50000) });
  assert.strictEqual(smaller.out.get('songs/a/Inst.ogg').length, 50000);
  const bigger = await run({ 'songs/a/Inst.ogg': ogg }, {}, { encodeAudio: async () => new Uint8Array(99000) });
  assert.strictEqual(bigger.out.get('songs/a/Inst.ogg').length, 100000);
  const broken = await run({ 'songs/a/Inst.ogg': ogg }, {}, { encodeAudio: async () => { throw new Error('x'); } });
  assert.strictEqual(broken.out.get('songs/a/Inst.ogg').length, 100000);
});

test('reduce un personaje de Psych y mantiene su posición', async () => {
  const f = 0.5;
  const { out, report } = await run(psych(), { scale: f });
  assert.strictEqual(report.resized.length, 1);
  assert.strictEqual(core.decodePng(UPNG, out.get('Mod/images/characters/BF.png')).width, 512);
  assert.match(dec(out.get('Mod/images/characters/BF.xml')), /width="200" height="300" frameX="-5" frameY="-10" frameWidth="210" frameHeight="320"/);
  const json = JSON.parse(dec(out.get('Mod/characters/bf.json')));
  assert.strictEqual(json.scale, 2);
  // Posición en pantalla según Flixel: -offset + origen * (1 - escala) + punto * escala
  const screen = (offset, frame, scale, point) => -offset + (frame / 2) * (1 - scale) + point * scale;
  for (const [i, frame] of [[0, 420], [1, 640]]) {
    const before = screen(CHAR.animations[0].offsets[i], frame, 1, 100);
    const after = screen(json.animations[0].offsets[i], frame * f, json.scale, 100 * f);
    assert.ok(Math.abs(before - after) <= 1, `eje ${i}: ${before} vs ${after}`);
  }
});

test('no reduce si un script depende del tamaño', async () => {
  for (const code of ["scaleObject('boyfriend', 2, 2)", "makeAnimatedLuaSprite('a', 'characters/BF', 0, 0)"]) {
    const input = psych({ 'Mod/scripts/s.lua': enc(code) });
    const { out, report } = await run(input, { scale: 0.5 });
    assert.strictEqual(report.resized.length, 0, code);
    assert.deepStrictEqual(out.get('Mod/characters/bf.json'), input['Mod/characters/bf.json']);
    assert.strictEqual(core.decodePng(UPNG, out.get('Mod/images/characters/BF.png')).width, 1024);
  }
});

test('no reduce mods de otros motores', async () => {
  const { report } = await run({ '_polymod_meta.json': enc('{}'), 'images/a.png': rawPng(art(1024, 1024)) }, { scale: 0.5 });
  assert.strictEqual(report.resized.length, 0);
  assert.ok(report.notes.some((n) => n.includes('solo está disponible')));
});
