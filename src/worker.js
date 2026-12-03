/* Hace el trabajo pesado fuera de la interfaz. */
importScripts('../vendor/jszip.min.js', '../vendor/upng.min.js', 'core.js');

const FFMPEG = 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/umd/';
let ffmpegPromise = null;

function loadFfmpeg() {
  if (!ffmpegPromise) {
    ffmpegPromise = (async () => {
      const coreURL = FFMPEG + 'ffmpeg-core.js';
      importScripts(coreURL);
      return self.createFFmpegCore({
        mainScriptUrlOrBlob: `${coreURL}#${btoa(JSON.stringify({ wasmURL: FFMPEG + 'ffmpeg-core.wasm' }))}`,
      });
    })();
  }
  return ffmpegPromise;
}

async function encodeAudio(bytes, ext, quality) {
  const ff = await loadFfmpeg();
  const input = `in.${ext}`, output = `out.${ext}`;
  ff.FS.writeFile(input, bytes.slice());
  const codec = ext === 'ogg' ? ['-c:a', 'libvorbis', '-q:a', String(quality)] : ['-c:a', 'libmp3lame', '-q:a', '6'];
  try {
    ff.exec('-i', input, '-vn', ...codec, output);
    const code = ff.ret;
    ff.reset();
    if (code !== 0) throw new Error('ffmpeg terminó con código ' + code);
    return ff.FS.readFile(output).slice();
  } finally {
    for (const f of [input, output]) { try { ff.FS.unlink(f); } catch (_) {} }
  }
}

self.onmessage = async ({ data: { file, options } }) => {
  try {
    const zip = await JSZip.loadAsync(file);
    const files = Object.values(zip.files)
      .filter((e) => !e.dir)
      .map((e) => ({ path: e.name, read: () => e.async('uint8array') }));
    if (!files.length) throw new Error('El ZIP está vacío.');
    const output = new JSZip();
    const report = await FNFCore.optimize(
      files, options, { UPNG, encodeAudio },
      (path, bytes) => {
        const store = /\.(png|ogg|mp3|mp4|webm|jpg)$/i.test(path);
        output.file(path, bytes, { compression: store ? 'STORE' : 'DEFLATE', createFolders: false });
      },
      (done, total, label) => self.postMessage({ type: 'progress', done, total, label }),
    );
    self.postMessage({ type: 'progress', done: 1, total: 1, label: 'Creando el ZIP…' });
    const blob = await output.generateAsync({ type: 'blob', compressionOptions: { level: 9 } });
    report.zipBefore = file.size;
    report.zipAfter = blob.size;
    self.postMessage({ type: 'done', blob, report });
  } catch (e) {
    self.postMessage({ type: 'error', message: (e && e.message) || String(e) });
  }
};
