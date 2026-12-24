// Control de stock: prompts, respuesta de la IA y alertas (sin red: se simula la respuesta de Gemini).
import test from 'node:test';
import assert from 'node:assert/strict';
import { armarPromptStock, armarPromptSectores, contarStock, evaluarSectores } from '../api/_lib/gemini.js';
import { REGLAS_STOCK, resultadoConteo, resultadoSector, motivoSector, instruccionParte, mostrarParte } from '../shared/stock.js';

const tienda = { nombre: 'Tienda Recoleta' };
const archivos = [{ bytes: new Uint8Array([1]), mime: 'video/webm' }];

async function conRespuesta(json, fn) {
  const original = globalThis.fetch;
  process.env.GEMINI_API_KEY = 'x';
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(json) }] } }] }) });
  try { return await fn(); } finally { globalThis.fetch = original; delete process.env.GEMINI_API_KEY; }
}

test('el prompt del conteo no dice cuántas unidades se esperan', () => {
  const p = armarPromptStock({ conteo: { sku: 'BEV-V3', producto: 'Beverly', stock_sistema: 7351 }, tienda, reglas: REGLAS_STOCK });
  assert.ok(p.includes('BEV-V3') && !p.includes('7351'));
});

test('la posición del cartel se pide solo en los sectores por tipo de producto', () => {
  assert.match(armarPromptSectores({ clase: 'sectores_producto', sectores: ['Cunas'], tienda }), /"Arriba", "Abajo", "Izquierda" o "Derecha"/);
  assert.doesNotMatch(armarPromptSectores({ clase: 'sectores_estado', sectores: ['Outlet'], tienda }), /"posicion"/);
});

test('sin un número de la IA el conteo falla (se reintenta), no cuenta 0', async () => {
  await assert.rejects(() => conRespuesta({}, () => contarStock({ archivos, conteo: { sku: 'A' }, tienda, reglas: REGLAS_STOCK })), /sin conteo/);
});

test('sectores: uno por pedido, y sin cartel no hay posición', async () => {
  const r = await conRespuesta({ sectores: [{ sector: 'Cunas', cartel: 'No', posicion: 'Arriba', corresponde: 'Si' }] },
    () => evaluarSectores({ archivos, clase: 'sectores_producto', sectores: ['Butacas', 'Cunas'], tienda }));
  assert.deepEqual(r.map((s) => [s.sector, s.cartel, s.posicion]), [['Butacas', 'No se puede relevar', 'Sin definir'], ['Cunas', 'No', 'Sin definir']]);
  assert.equal(resultadoSector(r[0]).texto, 'Revisar');
  assert.equal(resultadoSector(r[1]).texto, 'Sin cartel');
});

test('alertas del conteo', () => {
  const c = { contado: '4', diferencia: '0', etiqueta_coincide: 'SI', confianza: '90', detalle: { etiquetas_leidas: 4 } };
  assert.equal(resultadoConteo(c).texto, 'OK');
  assert.equal(resultadoConteo({ ...c, diferencia: '-2' }).texto, 'Faltan 2');
  assert.equal(resultadoConteo({ ...c, diferencia: '1' }).texto, 'Sobran 1');
  assert.equal(resultadoConteo({ ...c, etiqueta_coincide: 'NO' }).tono, 'mal');
  assert.equal(resultadoConteo({ ...c, detalle: { etiquetas_leidas: 3 } }).texto, 'Revisar');
  assert.equal(resultadoConteo({ ...c, detalle: { etiquetas_leidas: 4, sin_leer: 1 } }).texto, 'Revisar');
  assert.equal(resultadoConteo({ ...c, confianza: '60' }).texto, 'Revisar');
});

// Pruebas del 23/12: se bajaron 5 y 7 cajas, y la IA sumaba las de alrededor (6 y 9).
test('se cuentan las cajas con etiqueta leída, no las de alrededor', async () => {
  const caja = (leida, propia = leida) => ({ ubicacion: 'x', etiqueta_leida: leida, codigo: leida ? 'BT016' : '', es_del_producto: propia });
  const contar = (cajas) => conRespuesta({ cajas, reglas: [], motivo: '', confianza: 85, segundo: 1 }, () => contarStock({ archivos, conteo: { sku: 'BT016-GL' }, tienda, reglas: REGLAS_STOCK }));
  const r = await contar([...Array(5).fill(caja(true)), caja(false)]);
  assert.deepEqual([r.contado, r.etiquetas_leidas, r.sin_leer, r.etiqueta_coincide, r.codigos], [5, 5, 1, true, ['BT016']]);
  assert.equal(r.reglas.at(-1).cumple, 'No');
  const otra = await contar([caja(true), caja(true, false)]);
  assert.deepEqual([otra.contado, otra.etiqueta_coincide], [1, false], 'una etiqueta de otro producto no suma y avisa');
  assert.deepEqual((await contar([])).contado, 0);
});

test('sectores: depósito, cartel bien colocado y remito en Reservas', async () => {
  const ok = { sector: 'Reservas', en_deposito: 'Si', cartel: 'Si', colocado: 'Si', corresponde: 'Si', remito: 'Si', motivo: 'visto' };
  assert.equal(resultadoSector(ok).texto, 'Cumple');
  assert.equal(resultadoSector({ ...ok, remito: 'No aplica' }).texto, 'Cumple', 'sector vacío');
  assert.equal(resultadoSector({ ...ok, en_deposito: 'No' }).texto, 'Otro lugar');
  assert.equal(resultadoSector({ ...ok, remito: 'No' }).texto, 'Sin remito');
  const dos = { ...ok, colocado: 'No', remito: 'No' };
  assert.equal(resultadoSector(dos).texto, 'Mal colocado');
  assert.equal(motivoSector(dos), 'También: sin remito. visto');
  assert.equal(resultadoSector({ sector: 'Outlet', cartel: 'Si', corresponde: 'Si' }).texto, 'Cumple', 'evaluaciones anteriores');

  const { remito, ...sinRemito } = ok;
  const r = await conRespuesta({ sectores: [sinRemito, { ...ok, sector: 'Outlet' }] }, () => evaluarSectores({ archivos, clase: 'sectores_estado', sectores: ['Reservas', 'Outlet'], tienda }));
  assert.equal(resultadoSector(r[0]).texto, 'Revisar', 'en Reservas el remito no puede faltar');
  assert.equal(r[1].remito, undefined, 'el remito es solo de Reservas');
  assert.doesNotMatch(armarPromptSectores({ clase: 'sectores_estado', sectores: ['Outlet'], tienda }), /remito/);

  const parte = { clase: 'sectores_estado', detalle: { sectores: [{ sector: 'Reservas' }] } };
  assert.match(instruccionParte(parte), /depósito.*remito pegado/s);
  assert.match(mostrarParte(parte)[0], /remito/);
  assert.match(instruccionParte({ clase: 'sectores_producto' }), /salón no sirven/);
});
