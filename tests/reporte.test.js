// Genera un PDF real con pdfkit: varias páginas, selfie, capturas e imágenes dañadas.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';
import { generarPdf } from '../api/_lib/reporte.js';

const jpg = spawnSync(ffmpegPath, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x240', '-frames:v', '1', '-f', 'mjpeg', 'pipe:1']).stdout;

test('generarPdf arma el reporte con varias páginas e ignora imágenes dañadas', async () => {
  assert.equal(jpg[0], 0xff);
  const filas = Array.from({ length: 30 }, (_, i) => ({
    num: 100 + i, pregunta: `¿Pregunta número ${i} con acentos, ñ y signos?`, ia: i % 3 ? 'SI' : 'NO', iaTono: i % 3 ? 'ok' : 'mal',
    conf: '90', final: i % 5 ? 'SI' : 'REVISAR', finalTono: i % 5 ? 'ok' : 'medio', incidencia: !(i % 3),
    motivo: `Video 1: motivo largo de la respuesta ${i} que ocupa más de una línea en la columna. · seg. ${i}`,
    captura: i % 3 ? null : (i === 3 ? Buffer.from([0xff, 0xd8, 1, 2]) : jpg),
  }));
  const pdf = await generarPdf({
    titulo: 'Resultado de auditoría - Tienda Prueba', tienda: 'Tienda Prueba', tipo: 'Formulario semanal', formularioId: 'F-1', zona: 'Argentina/Buenos Aires',
    dni: '35123456', selfie: jpg, inicio: '10/12/2026 10:00', fin: '10/12/2026 10:15', cerradoPorTiempo: true, total: 0.9, pendientes: 2,
    modulos: [{ nombre: 'Depósito', pct: null, evaluadas: 0, incidencias: 0 }, { nombre: 'Limpieza', pct: 0.85, evaluadas: 6, incidencias: 1 }],
    tomas: [{ id: 'T3', nombre: 'Productos', resumen: '2 videos · 40s', filas }, { id: 'T7', nombre: 'Baño', resumen: 'No se grabó', estadoColor: 'mal', filas: [], vacio: 'No hay videos.' }],
    generado: '10/12/2026 10:20',
  });
  assert.equal(pdf.subarray(0, 4).toString(), '%PDF');
  const paginas = (pdf.toString('latin1').match(/\/Type \/Page\b/g) || []).length;
  assert.ok(paginas >= 3, `páginas: ${paginas}`);
});

// Regresión: una toma que empezaba cerca del pie dejaba hojas con una sola palabra del encabezado (Nº, PREGUNTA…).
// Genera 40 combinaciones de tomas/filas/videos y revisa con pdftotext que ninguna hoja quede casi vacía.
test('el PDF no deja hojas en blanco al cortar tablas', { skip: spawnSync('pdftotext', ['-v']).error ? 'sin pdftotext' : false }, async () => {
  const { writeFileSync, mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const dir = mkdtempSync(path.join(tmpdir(), 'pdf-'));
  try {
    for (let caso = 0; caso < 40; caso++) {
      let r = caso * 7919 + 1;
      const azar = (n) => { r = (r * 48271 + 11) % 2147483647; return r % n; };
      const tomas = Array.from({ length: 4 + azar(3) }, (_, t) => ({
        id: `T${t}`, nombre: `Toma ${t}`, resumen: '-', vacio: 'No hay videos.',
        videos: Array.from({ length: azar(4) }, (_, i) => ({ texto: `Video ${i + 1} (${10 + i}s)`, url: 'https://x.y/z', publico: true })),
        filas: Array.from({ length: azar(13) }, (_, i) => ({ num: i, pregunta: 'Pregunta '.repeat(1 + azar(6)), ia: 'SI', iaTono: 'ok', conf: '90', final: 'SI', finalTono: 'ok', motivo: 'Motivo '.repeat(1 + azar(12)) })),
      }));
      const pdf = await generarPdf({ titulo: 'R', tienda: 'T', tipo: 'S', formularioId: 'F', zona: 'BA', dni: '1', selfie: null, inicio: '-', fin: '-', total: 0.8, pendientes: 0, modulos: [{ nombre: 'A', pct: 1, evaluadas: 1, incidencias: 0 }], tomas, generado: '-' });
      const archivo = path.join(dir, `c${caso}.pdf`);
      writeFileSync(archivo, pdf);
      const hojas = spawnSync('pdftotext', ['-layout', archivo, '-']).stdout.toString().split('\f').slice(0, -1);
      hojas.forEach((h, i) => {
        const util = h.split('\n').filter((l) => l.trim() && !/Auditoría autogestionada/.test(l) && !/^[\sNºPREGUNTAICOF.LMV]*$/.test(l));
        assert.ok(util.length >= 2, `caso ${caso}, hoja ${i + 1} casi vacía`);
      });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
