'use strict';
const $ = (id) => document.getElementById(id);
const mb = (n) => (n / 1048576).toFixed(n < 10485760 ? 2 : 1) + ' MB';
let worker = null, url = null;

$('file').addEventListener('change', () => {
  const f = $('file').files[0];
  $('filename').textContent = f ? `${f.name} (${mb(f.size)})` : 'Elige el mod en formato .zip';
});

function stop() {
  if (worker) worker.terminate();
  worker = null;
  $('go').disabled = false;
  $('status').hidden = true;
}
$('cancel').addEventListener('click', stop);

function fail(message) {
  stop();
  $('result').hidden = false;
  $('summary').textContent = 'No se pudo optimizar';
  $('details').textContent = message;
  $('download').hidden = true;
  $('notes').replaceChildren();
}

$('form').addEventListener('submit', (event) => {
  event.preventDefault();
  const file = $('file').files[0];
  if (!file) return;
  if (location.protocol === 'file:') return fail('Abre la página desde un servidor web (por ejemplo GitHub Pages), no como archivo local.');
  const audio = $('audio').value;
  const options = {
    png: $('png').value,
    audio: audio !== 'off',
    audioQuality: audio === 'off' ? 2 : Number(audio),
    clean: $('clean').checked,
    scale: Number($('scale').value),
  };
  $('go').disabled = true;
  $('result').hidden = true;
  $('status').hidden = false;
  $('bar').value = 0;
  $('label').textContent = 'Abriendo el ZIP…';

  worker = new Worker('src/worker.js');
  worker.onerror = (e) => fail(e.message || 'Error inesperado. Puede que el mod sea demasiado grande para la memoria del dispositivo.');
  worker.onmessage = ({ data }) => {
    if (data.type === 'progress') {
      $('bar').value = data.total ? data.done / data.total : 0;
      $('label').textContent = data.label;
    } else if (data.type === 'error') {
      fail(data.message);
    } else {
      show(file, data.blob, data.report);
      stop();
    }
  };
  worker.postMessage({ file, options });
});

function show(file, blob, r) {
  if (url) URL.revokeObjectURL(url);
  url = URL.createObjectURL(blob);
  const saved = Math.max(0, Math.round((1 - r.after / r.before) * 100));
  $('summary').textContent = `${saved} % menos: ${mb(r.before)} → ${mb(r.after)}`;
  $('details').textContent =
    `Motor: ${r.engines.join(', ') || 'no reconocido'}. ZIP: ${mb(r.zipBefore)} → ${mb(r.zipAfter)}. ` +
    `Imágenes optimizadas: ${r.images}. Audios: ${r.audios}. Archivos quitados: ${r.removed.length}.` +
    (r.resized.length ? ` Personajes reducidos: ${r.resized.length} (unos ${mb(r.vramSaved)} menos de memoria gráfica).` : '');
  const notes = [
    ...r.resized.map((x) => `Reducido ${x.name}: ${x.from} → ${x.to}`),
    ...r.removed.map((x) => `Quitado: ${x}`),
    ...r.notes,
  ];
  $('notes').replaceChildren(...notes.map((t) => Object.assign(document.createElement('li'), { textContent: t })));
  const link = $('download');
  link.hidden = false;
  link.href = url;
  link.download = file.name.replace(/\.zip$/i, '') + '-optimizado.zip';
  $('result').hidden = false;
}
