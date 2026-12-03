/* Núcleo del optimizador. Funciona igual en un Web Worker y en Node. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FNFCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DEFAULTS = {
    png: 'lossy',      // 'off' | 'lossless' | 'lossy' (256 colores)
    audio: true,
    audioQuality: 2,   // calidad Vorbis (-q:a)
    clean: true,
    scale: 1,          // 1 = no reducir. Solo personajes de Psych Engine.
  };

  const JUNK = /(^|\/)(__MACOSX(\/|$)|\.DS_Store$|Thumbs\.db$|desktop\.ini$|\.git(\/|$))|\.(psd|fla|xcf|kra|sai2?|clip|aup3?|flp|bak|tmp)$/i;
  const SCRIPT = /\.(lua|hx|hxs|hxc|hscript)$/i;
  // Scripts que cambian el tamaño u offset de los personajes: reducirlos sería arriesgado.
  const TOUCHES_CHARS = /\b(boyfriend|dad|gf)(Group)?\.(scale|offset|origin|setGraphicSize|updateHitbox)|(scaleObject|setGraphicSize|updateHitbox|addOffset)\s*\(\s*['"](boyfriend|dad|gf)['"]|['"](boyfriend|dad|gf)(Group)?\.(scale|offset|origin)|\baddCharacterToList\b[\s\S]*\bscale\b/;

  const decodeText = (b) => new TextDecoder('utf-8').decode(b).replace(/^\uFEFF/, '');
  const encodeText = (s) => new TextEncoder().encode(s);

  function detectEngines(paths) {
    const found = new Set();
    for (const p of paths) {
      if (/(^|\/)_polymod_meta\.json$/i.test(p)) found.add('V-Slice');
      if (/(^|\/)data\/characters\/[^/]+\.xml$/i.test(p) || /(^|\/)data\/config\/modpack\.ini$/i.test(p) ||
          /(^|\/)songs\/[^/]+\/charts\/[^/]+\.json$/i.test(p)) found.add('Codename Engine');
      if (/(^|\/)pack\.json$/i.test(p) || (/(^|\/)characters\/[^/]+\.json$/i.test(p) && !/(^|\/)data\/characters\//i.test(p)) ||
          /(^|\/)weeks\/[^/]+\.json$/i.test(p)) found.add('Psych Engine');
    }
    return [...found];
  }

  // ---------- PNG ----------
  function isAnimatedPng(b) {
    for (let p = 8; p + 8 <= b.length;) {
      const len = ((b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]) >>> 0;
      const type = String.fromCharCode(b[p + 4], b[p + 5], b[p + 6], b[p + 7]);
      if (type === 'acTL') return true;
      if (type === 'IDAT') return false;
      p += len + 12;
    }
    return false;
  }

  const toArrayBuffer = (u) => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength);

  function decodePng(UPNG, bytes) {
    const img = UPNG.decode(toArrayBuffer(bytes));
    return { width: img.width, height: img.height, rgba: new Uint8Array(UPNG.toRGBA8(img)[0]) };
  }

  // Rechaza la cuantización si se nota demasiado.
  function lossIsAcceptable(a, b) {
    let sum = 0, leaked = 0;
    const px = a.length / 4;
    for (let i = 0; i < a.length; i += 4) {
      const aa = a[i + 3], ba = b[i + 3];
      for (let c = 0; c < 3; c++) sum += Math.abs(a[i + c] * aa - b[i + c] * ba) / 255;
      sum += Math.abs(aa - ba);
      if (aa === 0 && ba > 12) leaked++;
    }
    return sum / (px * 4) <= 3 && leaked <= px * 0.0001;
  }

  function encodePng(UPNG, image, mode) {
    const { width, height } = image;
    const rgba = image.rgba.slice();
    for (let i = 0; i < rgba.length; i += 4) if (rgba[i + 3] === 0) rgba[i] = rgba[i + 1] = rgba[i + 2] = 0;
    const lossless = new Uint8Array(UPNG.encode([toArrayBuffer(rgba)], width, height, 0));
    if (mode !== 'lossy') return lossless;
    const lossy = new Uint8Array(UPNG.encode([toArrayBuffer(rgba)], width, height, 256));
    if (lossy.length < lossless.length && lossIsAcceptable(rgba, decodePng(UPNG, lossy).rgba)) return lossy;
    return lossless;
  }

  // Reducción por promedio de área con alfa premultiplicado (sin halos oscuros).
  function resizeRGBA(image, factor) {
    const { width: sw, height: sh, rgba } = image;
    const dw = Math.max(1, Math.round(sw * factor)), dh = Math.max(1, Math.round(sh * factor));
    const out = new Uint8Array(dw * dh * 4);
    const rx = sw / dw, ry = sh / dh;
    for (let y = 0; y < dh; y++) {
      const y0 = y * ry, y1 = Math.min(sh, (y + 1) * ry);
      for (let x = 0; x < dw; x++) {
        const x0 = x * rx, x1 = Math.min(sw, (x + 1) * rx);
        let r = 0, g = 0, b = 0, a = 0, area = 0;
        for (let j = Math.floor(y0); j < y1; j++) {
          const wy = Math.min(j + 1, y1) - Math.max(j, y0);
          for (let i = Math.floor(x0); i < x1; i++) {
            const w = wy * (Math.min(i + 1, x1) - Math.max(i, x0));
            const k = (j * sw + i) * 4, wa = w * rgba[k + 3];
            r += rgba[k] * wa; g += rgba[k + 1] * wa; b += rgba[k + 2] * wa;
            a += wa; area += w;
          }
        }
        const o = (y * dw + x) * 4;
        if (a > 0) { out[o] = Math.round(r / a); out[o + 1] = Math.round(g / a); out[o + 2] = Math.round(b / a); }
        out[o + 3] = Math.round(a / area);
      }
    }
    return { width: dw, height: dh, rgba: out };
  }

  // ---------- Sparrow XML ----------
  function firstFrameSize(xml) {
    const tag = (xml.match(/<SubTexture\b[^>]*>/) || [])[0];
    if (!tag) return null;
    const attr = (n) => { const m = tag.match(new RegExp('\\s' + n + '\\s*=\\s*["\']([^"\']*)["\']')); return m ? m[1] : null; };
    const rotated = attr('rotated') === 'true';
    const w = Number(attr('frameWidth') ?? attr(rotated ? 'height' : 'width'));
    const h = Number(attr('frameHeight') ?? attr(rotated ? 'width' : 'height'));
    return w > 0 && h > 0 ? { w, h } : null;
  }

  function scaleSparrowXml(xml, f, maxW, maxH) {
    return xml.replace(/<SubTexture\b[^>]*>/g, (tag) => {
      const get = (n) => { const m = tag.match(new RegExp('\\s' + n + '\\s*=\\s*["\'](-?[\\d.]+)["\']')); return m ? Number(m[1]) : null; };
      const values = {};
      for (const [pos, size, max] of [['x', 'width', maxW], ['y', 'height', maxH]]) {
        const p = get(pos), s = get(size);
        if (p === null || s === null) continue;
        const np = Math.min(max - 1, Math.round(p * f));
        values[pos] = np;
        values[size] = Math.max(1, Math.min(max, Math.round((p + s) * f)) - np);
      }
      for (const n of ['frameX', 'frameY', 'frameWidth', 'frameHeight']) {
        const v = get(n);
        if (v !== null) values[n] = Math.round(v * f);
      }
      return tag.replace(/\s(x|y|width|height|frameX|frameY|frameWidth|frameHeight)\s*=\s*(["'])-?[\d.]+\2/g,
        (m, n) => (n in values ? ` ${n}="${values[n]}"` : m));
    });
  }

  // ---------- Plan de reducción (Psych Engine) ----------
  async function planDownscale(byPath, factor, UPNG, notes) {
    const plan = new Map(); // ruta -> bytes nuevos
    const resized = [];
    const paths = [...byPath.keys()];
    const lower = new Map(paths.map((p) => [p.toLowerCase(), p]));
    const text = async (p) => decodeText(await byPath.get(p).read());

    const scripts = [];
    for (const p of paths) if (SCRIPT.test(p)) scripts.push({ p, t: await text(p) });
    const risky = scripts.find((s) => TOUCHES_CHARS.test(s.t));
    if (risky) {
      notes.push(`No se redujo ningún personaje: "${risky.p}" cambia la escala u offsets de un personaje.`);
      return { plan, resized };
    }

    const groups = new Map(); // clave de imagen -> JSONs que la usan
    const unsafeImages = new Set();
    for (const p of paths) {
      const m = p.match(/^(.*?)characters\/[^/]+\.json$/i);
      if (!m || /(^|\/)data\/$/i.test(m[1])) continue;
      let json;
      try { json = JSON.parse(await text(p)); } catch { notes.push(`JSON no legible, se dejó igual: ${p}`); continue; }
      if (typeof json.image !== 'string' || !Array.isArray(json.animations)) continue;
      const images = json.image.split(',').map((s) => s.trim());
      for (const name of images) {
        const key = `${m[1]}images/${name}`;
        if (images.length > 1) unsafeImages.add(key.toLowerCase());
        if (!groups.has(key)) groups.set(key, { name, users: [] });
        groups.get(key).users.push({ p, json });
      }
    }

    for (const [key, { name, users }] of groups) {
      const skip = (why) => notes.push(`Sin reducir "${name}": ${why}.`);
      const png = lower.get(`${key}.png`.toLowerCase());
      const xmlPath = lower.get(`${key}.xml`.toLowerCase());
      if (unsafeImages.has(key.toLowerCase())) { skip('usa varios atlas'); continue; }
      if (!png || !xmlPath) { skip('no es un atlas PNG + XML incluido en el mod'); continue; }
      if (users.some((u) => u.json.no_antialiasing)) { skip('es pixel art'); continue; }
      const base = name.split('/').pop();
      const quoted = new RegExp(`["'/]${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\.png)?["']`, 'i');
      const ref = scripts.find((s) => quoted.test(s.t));
      if (ref) { skip(`"${ref.p}" menciona ese nombre`); continue; }
      let stageRef = false;
      for (const p of paths) {
        if (/(^|\/)stages\/[^/]+\.json$/i.test(p) && quoted.test(await text(p))) { stageRef = true; break; }
      }
      if (stageRef) { skip('un escenario usa la misma imagen'); continue; }

      const bytes = await byPath.get(png).read();
      if (isAnimatedPng(bytes)) { skip('es un PNG animado'); continue; }
      const xml = await text(xmlPath);
      const origin = firstFrameSize(xml);
      if (!origin) { skip('el XML no tiene el formato Sparrow esperado'); continue; }
      let image;
      try { image = decodePng(UPNG, bytes); } catch { skip('no se pudo leer el PNG'); continue; }
      if (Math.max(image.width, image.height) < 1024) continue;

      const small = resizeRGBA(image, factor);
      plan.set(png, { image: small });
      plan.set(xmlPath, { bytes: encodeText(scaleSparrowXml(xml, factor, small.width, small.height)) });
      // El origen de Flixel es el centro del primer frame: hay que compensarlo en cada offset.
      const dx = (origin.w * (factor - 1)) / 2, dy = (origin.h * (factor - 1)) / 2;
      for (const { p, json } of users) {
        const out = JSON.parse(JSON.stringify(json));
        out.scale = (Number(json.scale) || 1) / factor;
        for (const a of out.animations) {
          const [ox, oy] = Array.isArray(a.offsets) && a.offsets.length > 1 ? a.offsets : [0, 0];
          a.offsets = [Math.round(ox + dx), Math.round(oy + dy)];
        }
        plan.set(p, { bytes: encodeText(JSON.stringify(out, null, '\t')) });
      }
      resized.push({ name, from: `${image.width}x${image.height}`, to: `${small.width}x${small.height}` });
    }
    return { plan, resized };
  }

  // ---------- Proceso principal ----------
  /**
   * files: [{ path, read: async () => Uint8Array }]
   * deps:  { UPNG, encodeAudio?(bytes, ext, quality) }
   * emit:  async (path, bytes)  -> se llama una vez por archivo conservado
   */
  async function optimize(files, options, deps, emit, onProgress = () => {}) {
    const opts = { ...DEFAULTS, ...options };
    const byPath = new Map(files.map((f) => [f.path, f]));
    const report = {
      engines: detectEngines([...byPath.keys()]), before: 0, after: 0,
      images: 0, audios: 0, removed: [], resized: [], notes: [], vramSaved: 0,
    };

    let plan = new Map();
    if (opts.scale < 1) {
      if (report.engines.length === 1 && report.engines[0] === 'Psych Engine') {
        onProgress(0, files.length, 'Analizando personajes…');
        const r = await planDownscale(byPath, opts.scale, deps.UPNG, report.notes);
        plan = r.plan;
        report.resized = r.resized;
      } else {
        report.notes.push('La reducción de resolución solo está disponible para mods de Psych Engine. El resto se optimizó sin cambiar tamaños.');
      }
    }

    let audioFailures = 0, done = 0;
    for (const file of files) {
      onProgress(done++, files.length, file.path);
      const original = await file.read();
      report.before += original.length;
      if (opts.clean && JUNK.test(file.path)) { report.removed.push(file.path); continue; }

      let out = original;
      const planned = plan.get(file.path);
      const ext = (file.path.match(/\.([^./]+)$/) || [, ''])[1].toLowerCase();

      if (planned && planned.image) {
        const before = decodePng(deps.UPNG, original);
        report.vramSaved += (before.width * before.height - planned.image.width * planned.image.height) * 4;
        out = encodePng(deps.UPNG, planned.image, opts.png);
        report.images++;
      } else if (planned) {
        out = planned.bytes;
      } else if (ext === 'png' && opts.png !== 'off' && original.length > 2048) {
        try {
          if (!isAnimatedPng(original)) {
            const candidate = encodePng(deps.UPNG, decodePng(deps.UPNG, original), opts.png);
            if (candidate.length < original.length) { out = candidate; report.images++; }
          }
        } catch (e) {
          report.notes.push(`PNG sin cambios (no se pudo procesar): ${file.path}`);
        }
      } else if ((ext === 'ogg' || ext === 'mp3') && opts.audio && deps.encodeAudio && original.length > 40 * 1024 && audioFailures < 3) {
        try {
          const candidate = await deps.encodeAudio(original, ext, opts.audioQuality);
          if (candidate.length > 0 && candidate.length < original.length * 0.9) { out = candidate; report.audios++; }
        } catch (e) {
          audioFailures++;
          report.notes.push(`Audio sin cambios: ${file.path} (${(e && e.message) || e})`);
          if (audioFailures === 3) report.notes.push('Se dejó de recomprimir audio tras 3 errores.');
        }
      }
      report.after += out.length;
      await emit(file.path, out);
    }
    onProgress(files.length, files.length, 'Listo');
    return report;
  }

  return { optimize, detectEngines, resizeRGBA, scaleSparrowXml, firstFrameSize, encodePng, decodePng, DEFAULTS };
});
