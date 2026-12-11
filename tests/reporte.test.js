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
