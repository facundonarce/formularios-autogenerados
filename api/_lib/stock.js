// Control de stock: formulario aparte de la auditoría (tipo "stock"), que se manda desde el panel.
// Cada producto marcado para contar es una "toma" del formulario (su id es el del conteo) y se pide
// como foto o como video al azar. La IA cuenta las cajas, mira las etiquetas y revisa las reglas de stock.
// No lleva puntaje: el resultado es la diferencia contra el sistema y el checklist de reglas.
import { randomToken, randomCode } from '../../shared/logic.js';
import { armarConteos, instruccionConteo, mostrarConteo, nombreProducto, reglasDe, REGLAS_STOCK } from '../../shared/stock.js';
import { leerTablas, agregarFilas, actualizarFilas, parseJson } from './sheets.js';
import { contarStock } from './gemini.js';
import { descargar, subirChico, hacerPublico, linkPublico } from './drive.js';
import { extraerCuadro } from './captura.js';
import { error } from './http.js';

const iso = (d) => (d instanceof Date ? d : new Date(d)).toISOString();
const nuevoId = (pref) => `${pref}-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomToken(5)}`;
const intentosDe = (ev) => Number((String(ev.error || '').match(/^\[(\d+)\]/) || [])[1] || 1);

export const esStock = (f) => f?.tipo === 'stock';

/* ---------------- Base de stock ---------------- */

const normalizar = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/^(tienda|revendedor)\s+/, '').replace(/\s*\([^)]*\)\s*$/, '').replace(/\s+/g, ' ').trim();

// La columna "tienda" de la base puede traer el id o el nombre (con o sin "Tienda", sin el país entre paréntesis, con o sin tildes).
function resolverTienda(tiendas, valor) {
  const v = normalizar(valor);
  if (!v) return null;
  return tiendas.find((t) => normalizar(t.id) === v) || tiendas.find((t) => normalizar(t.nombre) === v) || null;
}

// Única puerta a la base de stock. Hoy lee la pestaña "Stock" de la planilla (SKU, nombre, tienda, stock);
// cuando esté el acceso al SQL, esta función pasa a consultarlo y el resto del control de stock no cambia.
export async function leerBaseStock(ctx) {
  const filas = (await leerTablas(['Stock'])).Stock || [];
  return filas.filter((s) => String(s.sku || s.nombre || '').trim()).map((s) => {
    const t = resolverTienda(ctx.tiendas, s.tienda);
    return {
      tienda_id: t?.id || '', tienda_texto: String(s.tienda || ''), sku: String(s.sku || '').trim(), producto: String(s.nombre || '').trim(),
      color: '', categoria: String(s.categoria || '').trim(), stock_sistema: Number(String(s.stock).replace(',', '.')) || 0,
    };
  });
}

// Para el panel: cuántos productos tiene cada tienda en la base, y qué filas no se pudieron asociar a una tienda.
export async function resumenBase(ctx) {
  const base = await leerBaseStock(ctx);
  const porTienda = {};
  for (const s of base.filter((x) => x.tienda_id)) {
    const t = (porTienda[s.tienda_id] ||= { tienda_id: s.tienda_id, productos: 0, unidades: 0 });
    t.productos += 1;
    t.unidades += s.stock_sistema;
  }
  const sinTienda = [...new Set(base.filter((x) => !x.tienda_id).map((x) => x.tienda_texto || '(vacía)'))];
  return { tiendas: Object.values(porTienda), total: base.length, sin_tienda: sinTienda };
}

export async function productosDeTienda(ctx, tiendaId) {
  return (await leerBaseStock(ctx)).filter((s) => s.tienda_id === tiendaId)
    .map(({ sku, producto, stock_sistema, categoria }) => ({ sku, nombre: producto, stock: stock_sistema, categoria }));
}

/* ---------------- Envío ---------------- */

// Arma un control de stock para una tienda con los productos elegidos (por SKU) y devuelve el link.
// Por ahora los productos se eligen a mano en el panel; después se definen las reglas para elegirlos solos.
// No manda nada solo: el link se copia del panel y se envía a mano, como la auditoría.
export async function crearControlStock(ctx, tiendaId, usuario, baseUrl, { skus = [], rng = Math.random } = {}) {
  const tienda = ctx.tiendas.find((t) => t.id === tiendaId);
  if (!tienda) throw error(404, 'Tienda no encontrada');
  if (ctx.formularios.some((f) => f.tienda_id === tiendaId && esStock(f) && ['enviado', 'abierto'].includes(f.estado))) {
    throw error(409, 'Esta tienda ya tiene un control de stock en curso');
  }
  const max = Number(ctx.config.max_productos_stock) || 8;
  const pedidos = [...new Set(skus.map((x) => String(x).trim()).filter(Boolean))];
  if (!pedidos.length) throw error(400, 'Elegí al menos un producto para contar');
  if (pedidos.length > max) throw error(400, `Se pueden contar hasta ${max} productos por control`);
  const base = (await leerBaseStock(ctx)).filter((s) => s.tienda_id === tiendaId);
  const elegidos = pedidos.map((sku) => base.find((s) => s.sku === sku)).filter(Boolean);
  if (elegidos.length !== pedidos.length) throw error(400, 'Algún producto elegido ya no está en la base de esta tienda');
  const ahora = new Date();
  const f = {
    id: nuevoId('S'), token: randomToken(28), codigo: randomCode(), tienda_id: tienda.id, tipo: 'stock', estado: 'enviado',
    programado_para: iso(ahora), enviado_at: iso(ahora), reenvio_n: 0, reenviado_por: usuario?.email || '', origen_id: '', motivo_envio: '',
  };
  const conteos = armarConteos(elegidos, { formularioId: f.id, tiendaId: tienda.id, rng, nuevoId });
  f.tomas = conteos.map((c) => c.id).join(',');
  await agregarFilas('Formularios', [f]);
  await agregarFilas('Conteos', conteos);
  return { ok: true, id: f.id, link: `${baseUrl}/conteo/${f.token}`, productos: conteos.length };
}

/* ---------------- Tablet ---------------- */

export function tomasStock(ctx, f, hechas) {
  return String(f.tomas).split(',').filter(Boolean).map((id) => {
    const c = ctx.conteos.find((x) => x.id === id) || { id, producto: id, modo: 'video' };
    return { id, nombre: nombreProducto(c), modo: c.modo, instruccion: instruccionConteo(c), mostrar: mostrarConteo(c), hecha: hechas.has(id) };
  });
}

/* ---------------- Evaluación ---------------- */

// Cuenta un producto con la IA y guarda el resultado en su fila de Conteos.
export async function evaluarConteo(ctx, f, evs) {
  const tienda = ctx.tiendas.find((t) => t.id === f.tienda_id) || { nombre: f.tienda_id };
  const c = ctx.conteos.find((x) => x.id === evs[0].toma);
  if (!c) return { ok: false, error: 'Conteo no encontrado' };
  try {
    const archivos = [];
    for (const ev of evs) archivos.push(await descargar(ev.archivo_id));
    const r = await contarStock({ archivos, conteo: c, tienda, reglas: reglasDe(c.modo), duraciones: evs.map((e) => Number(e.segundos) || 0) });
    let captura = '';
    if (c.modo === 'foto') {
      captura = (evs[(Number(r.foto) || 1) - 1] || evs[0]).archivo_id;
    } else if (Number(r.segundo) >= 0) {
      try {
        const jpg = await extraerCuadro(archivos[(Number(r.video) || 1) - 1]?.bytes || archivos[0].bytes, Number(r.segundo));
        if (jpg) captura = await subirChico({ nombre: `${String(f.enviado_at).slice(0, 10)}_${f.tienda_id}_${f.id}_${c.id}.jpg`, mime: 'image/jpeg', bytes: jpg });
      } catch (e) { console.error('Captura stock', c.id, e.message); }
    }
    const cuando = iso(new Date());
    await actualizarFilas('Conteos', [{
      _row: c._row, contado: r.contado, diferencia: r.contado - (Number(c.stock_sistema) || 0), etiqueta_coincide: r.etiqueta_coincide ? 'SI' : 'NO',
      reglas: JSON.stringify(r.reglas), motivo: r.motivo, confianza: r.confianza, segundo: c.modo === 'video' ? Math.round(Number(r.segundo) || -1) : -1, captura, evaluado_at: cuando,
    }]);
    await actualizarFilas('Evidencias', evs.map((ev) => ({ _row: ev._row, error: '', evaluado_at: cuando })));
    return { ok: true };
  } catch (e) {
    const msg = String(e.message).replace(/^\[\d+\]\s*/, '');
    const n = Math.max(...evs.map((ev) => (ev.error ? intentosDe(ev) + 1 : 1)));
    await actualizarFilas('Evidencias', evs.map((ev) => ({ _row: ev._row, error: `[${n}] ${msg}` })));
    return { ok: false, error: msg };
  }
}

/* ---------------- Reporte ---------------- */

const chipRegla = (v) => {
  const n = String(v || '').toLowerCase();
  if (n === 'si' || n === 'sí') return { texto: 'Cumple', tono: 'ok' };
  if (n === 'no') return { texto: 'No cumple', tono: 'mal' };
  return { texto: 'No se ve', tono: 'neutro' };
};

// Datos para el PDF, con la misma forma que el de la auditoría (reporte.js): una "toma" por producto.
export async function datosReporteStock(ctx, f, { imagenes = true, fechaLocal }) {
  const tienda = ctx.tiendas.find((t) => t.id === f.tienda_id) || { nombre: f.tienda_id };
  const tz = tienda.timezone || 'America/Argentina/Buenos_Aires';
  const bajar = async (id) => {
    if (!imagenes || !id) return null;
    try { return Buffer.from((await descargar(id)).bytes); } catch (e) { console.error('Reporte stock: imagen', id, e.message); return null; }
  };
  const conteos = String(f.tomas).split(',').filter(Boolean).map((id) => ctx.conteos.find((c) => c.id === id)).filter(Boolean);
  const tomas = [];
  for (const [i, c] of conteos.entries()) {
    const evs = ctx.evidencias.filter((e) => e.formulario_id === f.id && e.toma === c.id && e.archivo_id);
    const archivos = [];
    for (const [j, e] of evs.entries()) {
      let publico = false;
      if (imagenes) { try { publico = await hacerPublico(e.archivo_id); } catch (err) { console.error('Reporte stock: compartir', e.archivo_id, err.message); } }
      archivos.push({ texto: c.modo === 'foto' ? `Foto ${j + 1}` : `Video ${j + 1}${e.segundos ? ` (${e.segundos}s)` : ''}`, url: linkPublico(e.archivo_id), publico });
    }
    const filas = [];
    if (c.evaluado_at) {
      const dif = Number(c.diferencia) || 0;
      filas.push({
        num: '', pregunta: `Conteo (sistema: ${c.stock_sistema})`, ia: `${c.contado} contadas`, iaTono: 'neutro', conf: String(c.confianza ?? ''),
        final: dif === 0 ? 'Coincide' : `${dif > 0 ? '+' : ''}${dif}`, finalTono: dif === 0 ? 'ok' : 'mal', incidencia: dif !== 0,
        motivo: c.motivo || '', captura: await bajar(c.captura),
      });
      filas.push({
        num: '', pregunta: 'Las etiquetas corresponden al producto y color', ia: c.etiqueta_coincide === 'SI' ? 'Si' : 'No', iaTono: c.etiqueta_coincide === 'SI' ? 'ok' : 'mal',
        conf: '', final: c.etiqueta_coincide === 'SI' ? 'Cumple' : 'No cumple', finalTono: c.etiqueta_coincide === 'SI' ? 'ok' : 'mal', incidencia: c.etiqueta_coincide !== 'SI', motivo: '',
      });
      for (const r of parseJson(c.reglas, [])) {
        const def = REGLAS_STOCK.find((x) => x.id === r.id);
        const ch = chipRegla(r.cumple);
        filas.push({ num: '', pregunta: def?.texto || r.id, ia: r.cumple, iaTono: ch.tono, conf: '', final: ch.texto, finalTono: ch.tono, incidencia: ch.tono === 'mal', motivo: r.motivo || '' });
      }
    }
    tomas.push({
      id: String(i + 1), nombre: `${nombreProducto(c)}${c.sku ? ` · ${c.sku}` : ''}`,
      resumen: evs.length ? `${c.modo === 'foto' ? `${evs.length} foto${evs.length > 1 ? 's' : ''}` : `${evs.length > 1 ? `${evs.length} videos · ` : ''}${evs.reduce((a, e) => a + (Number(e.segundos) || 0), 0)}s`}` : 'No se cargó',
      estadoColor: evs.length ? '' : 'mal', filas, videos: archivos,
      vacio: evs.length ? (evs.some((e) => e.error) ? 'La IA no pudo contar este producto. Se puede reevaluar desde el panel.' : 'Sin resultado de la IA.') : 'No se cargaron fotos ni videos de este producto.',
    });
  }
  const evaluados = conteos.filter((c) => c.evaluado_at);
  const conDif = evaluados.filter((c) => Number(c.diferencia) !== 0);
  const reglasNo = evaluados.reduce((s, c) => s + parseJson(c.reglas, []).filter((r) => String(r.cumple).toLowerCase() === 'no').length, 0);
  return {
    titulo: `Control de stock - ${tienda.nombre}`,
    tienda: tienda.nombre,
    tipo: 'Control de stock',
    formularioId: f.id,
    zona: tz.replace('America/', '').replace(/_/g, ' '),
    dni: f.dni || '-',
    selfie: await bajar(f.selfie_id),
    inicio: fechaLocal(f.iniciado_at || f.abierto_at, tz),
    fin: fechaLocal(f.completado_at, tz),
    cerradoPorTiempo: false,
    tituloTarjetas: 'Resumen',
    tarjetas: [
      { nombre: 'Productos contados', valor: `${evaluados.length} / ${conteos.length}`, detalle: 'evaluados por la IA' },
      { nombre: 'Con diferencia', valor: String(conDif.length), color: conDif.length ? '#EF4444' : '#10B981', detalle: 'contra el sistema' },
      { nombre: 'Diferencia total', valor: String(evaluados.reduce((s, c) => s + (Number(c.diferencia) || 0), 0)), detalle: 'unidades (contado - sistema)' },
      { nombre: 'Reglas sin cumplir', valor: String(reglasNo), color: reglasNo ? '#EF4444' : '#10B981', detalle: 'en todos los productos' },
    ],
    columnas: { pregunta: 'Qué se revisó', ia: 'IA', final: 'Resultado' },
    pie: 'Control de stock',
    tomas,
    compartirIntentado: imagenes,
    generado: fechaLocal(new Date(), tz),
  };
}
