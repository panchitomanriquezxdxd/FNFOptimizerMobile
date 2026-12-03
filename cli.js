#!/usr/bin/env node
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const JSZip = require('./vendor/jszip.min.js');
const UPNG = require('./vendor/upng.min.js');
const core = require('./src/core.js');

const HELP = `Uso: node cli.js <mod.zip | carpeta> [opciones]
  -o <salida>       ZIP o carpeta de salida (por defecto: <mod>-optimizado)
  --png <modo>      lossy (defecto) | lossless | off
  --audio <0-10>    calidad OGG (defecto 2). Necesita ffmpeg
  --no-audio        no tocar el audio
  --no-clean        no quitar archivos sobrantes
  --scale <n>       0.75 o 0.5: reduce personajes (experimental, solo Psych)`;

function parseArgs(argv) {
  const options = {};
  let input, output;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => { if (argv[i + 1] === undefined) throw new Error(`Falta el valor de ${a}`); return argv[++i]; };
    if (a === '-o') output = value();
    else if (a === '--png') {
      options.png = value();
      if (!['lossy', 'lossless', 'off'].includes(options.png)) throw new Error('--png: usa lossy, lossless u off');
    } else if (a === '--audio') {
      options.audioQuality = Number(value());
      if (!(options.audioQuality >= 0 && options.audioQuality <= 10)) throw new Error('--audio: usa un número de 0 a 10');
    } else if (a === '--no-audio') options.audio = false;
    else if (a === '--no-clean') options.clean = false;
    else if (a === '--scale') {
      options.scale = Number(value());
      if (!(options.scale >= 0.25 && options.scale <= 1)) throw new Error('--scale: usa un número de 0.25 a 1');
    } else if (a === '-h' || a === '--help') return { help: true };
    else if (a.startsWith('-')) throw new Error(`Opción desconocida: ${a}`);
    else input = a;
  }
  return { input, output, options };
}

function encodeAudio(bytes, ext, quality) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fnfopt-'));
  const src = path.join(dir, `in.${ext}`), dst = path.join(dir, `out.${ext}`);
  fs.writeFileSync(src, bytes);
  const codec = ext === 'ogg' ? ['-c:a', 'libvorbis', '-q:a', String(quality)] : ['-c:a', 'libmp3lame', '-q:a', '6'];
  return new Promise((resolve, reject) => {
    execFile('ffmpeg', ['-v', 'error', '-i', src, '-vn', ...codec, dst], (err) => {
      try {
        if (err) reject(err.code === 'ENOENT' ? new Error('ffmpeg no está instalado') : err);
        else resolve(new Uint8Array(fs.readFileSync(dst)));
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });
  });
}

function walk(dir, base = dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, base, out);
    else if (e.isFile()) out.push({ path: path.relative(base, full).split(path.sep).join('/'), read: async () => new Uint8Array(fs.readFileSync(full)) });
  }
  return out;
}

async function main() {
  const { input, output, options, help } = parseArgs(process.argv.slice(2));
  if (help || !input) { console.log(HELP); process.exitCode = help ? 0 : 1; return; }
  const isDir = fs.statSync(input).isDirectory();
  const clean = path.resolve(input);
  const target = path.resolve(output || (isDir ? `${clean}-optimizado` : `${clean.replace(/\.zip$/i, '')}-optimizado.zip`));
  if (fs.existsSync(target)) throw new Error(`La salida ya existe: ${target}`);
  if (isDir && (target + path.sep).startsWith(clean + path.sep)) throw new Error('La salida no puede estar dentro de la carpeta del mod');

  let files, zipOut = null;
  if (isDir) files = walk(clean);
  else {
    const zip = await JSZip.loadAsync(fs.readFileSync(clean));
    files = Object.values(zip.files).filter((e) => !e.dir).map((e) => ({ path: e.name, read: () => e.async('uint8array') }));
    zipOut = new JSZip();
  }

  const report = await core.optimize(files, options, { UPNG, encodeAudio }, (p, bytes) => {
    if (zipOut) zipOut.file(p, bytes, { compression: 'DEFLATE', createFolders: false });
    else {
      const dest = path.join(target, p);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, bytes);
    }
  }, (done, total, label) => process.stderr.write(`[${done}/${total}] ${label}\n`));

  if (zipOut) fs.writeFileSync(target, await zipOut.generateAsync({ type: 'nodebuffer', compressionOptions: { level: 9 } }));

  const mb = (n) => (n / 1048576).toFixed(2) + ' MB';
  console.log(`\nMotor: ${report.engines.join(', ') || 'no reconocido'}`);
  console.log(`Tamaño: ${mb(report.before)} -> ${mb(report.after)}`);
  console.log(`Imágenes: ${report.images} | Audios: ${report.audios} | Quitados: ${report.removed.length}`);
  for (const r of report.resized) console.log(`Reducido ${r.name}: ${r.from} -> ${r.to}`);
  for (const f of report.removed) console.log(`Quitado: ${f}`);
  for (const n of report.notes) console.log(`Aviso: ${n}`);
  console.log(`Guardado en: ${target}`);
}

main().catch((e) => { console.error('Error:', e.message); process.exitCode = 1; });
