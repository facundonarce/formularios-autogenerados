// Control de stock: prompts, respuesta de la IA y alertas (sin red: se simula la respuesta de Gemini).
import test from 'node:test';
import assert from 'node:assert/strict';
import { armarPromptStock, armarPromptSectores, contarStock, evaluarSectores } from '../api/_lib/gemini.js';
import { REGLAS_STOCK, elegirPapel, reglasDe, skuAparte, resultadoConteo, resultadoSector, motivoSector, instruccionParte, mostrarParte } from '../shared/stock.js';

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

test('almacén: la tienda lo ve en negrita y la IA sabe cuándo hay unidades sin caja', () => {
  const c = (almacen) => ({ clase: 'conteo', sku: 'CO016', producto: 'Cochecito Beverly', detalle: { almacen } });
  const prompt = (a) => armarPromptStock({ conteo: c(a), tienda, reglas: reglasDe(c(a)) });
  assert.match(instruccionParte(c('O')), /^Contame el SKU CO016 - Cochecito Beverly, la cantidad que haya en el almacén de \*\*Outlet\*\*\.\nBuscá/);
  assert.match(mostrarParte(c('O'))[0], /\*\*Outlet\*\*/);
  assert.match(instruccionParte(c('E')), /salón/);
  assert.match(instruccionParte(c(undefined)), /^Buscá todas/, 'controles anteriores, sin almacén');
  assert.doesNotMatch(prompt('SD'), /armadas|salón/);
  assert.match(prompt('O'), /armadas, sin caja/);
  assert.match(prompt('O'), /juntos:/);
  assert.match(prompt('E'), /salón de ventas/);
  assert.doesNotMatch(prompt('E'), /juntos:|depósito lleno|apoyadas directamente/);
});

test('papel de cada almacén: incidencia si falta, no tiene detalle o es de otro producto', async () => {
  const conteo = (almacen) => ({ clase: 'conteo', sku: 'CO016', producto: 'Cochecito Beverly', detalle: { almacen } });
  const u = (papel, papel_dice = '') => ({ ubicacion: 'x', etiqueta_leida: true, codigo: 'CO016', es_del_producto: true, caja_completa: true, papel, papel_dice });
  const contar = async (almacen, cajas) => {
    const r = await conRespuesta({ cajas, reglas: [], motivo: '', confianza: 95, segundo: 1 }, () => contarStock({ archivos, conteo: conteo(almacen), tienda, reglas: [] }));
    const res = (dif) => resultadoConteo({ contado: r.contado, diferencia: dif, etiqueta_coincide: 'SI', confianza: 95, detalle: r });
    return { r, res, regla: r.reglas.find((x) => x.id === 'papel') };
  };
  const ok = await contar('O', [u('Corresponde', 'Beverly negro, rueda rota')]);
  assert.deepEqual([ok.res(0).texto, ok.regla.cumple], ['OK', 'Si']);
  assert.match(ok.regla.motivo, /rueda rota/);
  const falta = await contar('O', [u('Corresponde'), u('No se mostró')]);
  assert.deepEqual(falta.res(0), { tono: 'mal', texto: 'Sin papel' });
  assert.equal(falta.res(-1).texto, 'Faltan 1', 'la cantidad va primero');
  assert.equal((await contar('EP', [u('Sin detalle')])).res(0).texto, 'Papel sin detalle');
  assert.equal((await contar('R', [u('Otro producto')])).res(0).texto, 'Remito de otro producto');
  assert.equal((await contar('VR', [])).regla.cumple, 'No');
  const sd = await contar('SD', [u(undefined)]);
  assert.deepEqual([sd.res(0).texto, sd.regla], ['OK', undefined], 'Stock Disponible no lleva papel');

  const lectura = (problema) => ({ papel: { problema } });
  assert.equal(elegirPapel(lectura('Sin papel'), [lectura('Sin papel'), lectura(''), lectura('')]).problema, '', 'decide la mayoría');
  assert.equal(elegirPapel(lectura(''), [lectura(''), lectura('Sin papel'), lectura('Sin papel')]).problema, 'Sin papel');

  const prompt = (a) => armarPromptStock({ conteo: conteo(a), tienda, reglas: reglasDe(conteo(a)) });
  assert.match(prompt('EP'), /el color y la parte que le falta/);
  assert.doesNotMatch(prompt('EP'), /varios productos y estar pegado/);
  for (const a of ['R', 'VR']) {
    assert.match(prompt(a), /varios productos y estar pegado en uno solo/);
    assert.match(instruccionParte(conteo(a)), /está pegado en otro, mostralo igual/);
  }
  assert.match(instruccionParte(conteo('ED')), /por qué se devuelve/);
  for (const a of ['SD', 'RT', 'S', 'E']) assert.doesNotMatch(prompt(a) + instruccionParte(conteo(a)), /"papel"|Mostrá también/);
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
  const tres = { ...c, contado: '3', diferencia: '-1' };
  assert.equal(resultadoConteo({ ...tres, detalle: { etiquetas_leidas: 3, sin_leer: 1 } }).texto, 'Revisar', 'la que falta puede ser la que se ve sin etiqueta leída');
  assert.equal(resultadoConteo({ ...tres, diferencia: '-2', detalle: { etiquetas_leidas: 3, sin_leer: 1 } }).texto, 'Faltan 2');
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

// Caso del 29/12 (Hamburgo): 4 cajas en L encastradas de a dos; la IA listaba 3 tramos como cajas sin etiqueta.
test('los tramos de una caja en L no cuentan como cajas sin etiqueta', async () => {
  const leida = { ubicacion: 'x', etiqueta_leida: true, codigo: 'BT018', es_del_producto: true, caja_completa: true };
  const tramo = { ubicacion: 'x', etiqueta_leida: false, codigo: '', es_del_producto: false, caja_completa: false };
  const conteo = { sku: 'BT018-RV', producto: 'BT018-RV - Silla HAMBURGO' };
  const contar = (cajas) => conRespuesta({ cajas, reglas: [], motivo: '', confianza: 75, segundo: 1 }, () => contarStock({ archivos, conteo, tienda, reglas: REGLAS_STOCK }));
  const alerta = (r) => resultadoConteo({ contado: r.contado, diferencia: r.contado - 4, etiqueta_coincide: r.etiqueta_coincide ? 'SI' : 'NO', confianza: r.confianza, detalle: r }).texto;
  const r = await contar([...Array(4).fill(leida), tramo, tramo, tramo]);
  assert.deepEqual([r.contado, r.sin_leer, r.reglas.at(-1).cumple, alerta(r)], [4, 0, 'Si', 'OK']);
  const falta = await contar([...Array(4).fill(leida), { ...tramo, caja_completa: true }]);
  assert.deepEqual([falta.sin_leer, alerta(falta)], [1, 'Revisar'], 'una caja entera sin etiqueta sigue avisando');

  const prompt = (sku) => armarPromptStock({ conteo: { sku }, tienda, reglas: REGLAS_STOCK });
  assert.match(prompt('BT018-RV'), /este producto tiene forma de L/);
  assert.doesNotMatch(prompt('BT0181-RV'), /este producto tiene forma de L/);
  assert.equal(skuAparte(conteo), '', 'el SKU no se repite si ya está en el nombre');
  assert.equal(skuAparte({ sku: 'A1', producto: 'Beverly' }), 'A1');
});

test('varias lecturas: vale la cantidad que más se repite, y sin acuerdo queda para revisar', async () => {
  const caja = (leida) => ({ ubicacion: 'x', etiqueta_leida: leida, codigo: 'A', es_del_producto: leida, caja_completa: true });
  const original = globalThis.fetch;
  process.env.GEMINI_API_KEY = 'x';
  const pedidos = [];
  const contar = async (respuestas) => {
    let i = 0;
    globalThis.fetch = async (_u, o) => {
      pedidos.push(JSON.parse(o.body));
      const cajas = respuestas[i++];
      if (!cajas) return { ok: false, status: 400, json: async () => ({ error: { message: 'mal' } }) };
      return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ cajas, reglas: [], motivo: '', confianza: 95, segundo: 1 }) }] } }] }) };
    };
    return contarStock({ archivos, conteo: { sku: 'A' }, tienda, reglas: REGLAS_STOCK });
  };
  const n = (leidas, sin = 0) => [...Array(leidas).fill(caja(true)), ...Array(sin).fill(caja(false))];
  const alerta = (r) => resultadoConteo({ contado: r.contado, diferencia: r.contado - 4, etiqueta_coincide: 'SI', confianza: 95, detalle: r }).texto;
  try {
    const r = await contar([n(3, 1), n(4), n(4)]);
    assert.deepEqual([r.contado, r.lecturas, alerta(r)], [4, [3, 4, 4], 'OK']);
    assert.equal(alerta(await contar([n(3), n(3), n(4)])), 'Faltan 1');
    assert.equal(alerta(await contar([n(2), n(3), n(4)])), 'Revisar', 'tres lecturas distintas');
    assert.equal(alerta(await contar([n(4), null, n(4)])), 'OK', 'una lectura con error no frena el conteo');
    await assert.rejects(() => contar([null, null, null]), /mal/);
    assert.equal(pedidos[0].contents[0].parts[0].video_metadata.fps, 3);
  } finally { globalThis.fetch = original; delete process.env.GEMINI_API_KEY; }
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
