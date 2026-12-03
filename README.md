# FNF Optimizer Mobile

Optimizador de mods de Friday Night Funkin' para móviles. Funciona con **Psych Engine**, **V-Slice** y **Codename Engine**.

## Qué hace

| Mejora | Psych | V-Slice | Codename |
|---|---|---|---|
| Comprimir PNG (256 colores o sin pérdida) | ✅ | ✅ | ✅ |
| Recomprimir OGG / MP3 | ✅ | ✅ | ✅ |
| Quitar archivos sobrantes (.psd, .fla, .DS_Store…) | ✅ | ✅ | ✅ |
| Reducir resolución de personajes (experimental) | ✅ | — | — |

Comprimir PNG reduce el peso de la descarga, **no** la memoria que usa el juego. Para bajar la memoria hay que reducir la resolución.

Los nombres y formatos de archivo no cambian. El video no se procesa. Si un archivo no mejora, se deja como estaba.

## Uso en el navegador (móvil o PC)

1. En GitHub: **Settings → Pages → Deploy from a branch → main / (root)**.
2. Abre `https://panchitomanriquezxdxd.github.io/FNFOptimizerMobile/`.
3. Elige el mod en `.zip`, ajusta las opciones y descarga el resultado.

Los archivos no se suben a ningún servidor. Para el audio se descarga ffmpeg.wasm desde jsDelivr.
Los mods muy grandes pueden superar la memoria del teléfono; en ese caso usa un PC.

Para probar en local: `python -m http.server` y abre `http://localhost:8000`.

## Uso por terminal (PC o Termux)

Necesita Node 18 o superior, y ffmpeg para el audio.

```bash
# Termux: pkg install nodejs ffmpeg git
node cli.js MiMod.zip
node cli.js carpetaDelMod --png lossless --no-audio
node cli.js MiMod.zip --scale 0.75
```

## Reducción de resolución (solo Psych)

Reduce el atlas PNG, ajusta el XML y corrige `scale` y `offsets` en el JSON del personaje.
Se omite si es pixel art, usa varios atlas, no tiene XML, es menor de 1024 px, o si un script o escenario usa la imagen.
La detección en scripts no cubre todos los casos: **prueba el mod después**.

## Pruebas

```bash
npm test
```

## Licencias de terceros

Ver [vendor/LICENSES.md](vendor/LICENSES.md).
