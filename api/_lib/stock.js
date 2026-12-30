// Control de stock: formulario aparte de la auditoría (tipo "stock"), que se manda desde el panel.
// Cada parte (sectores por producto, sectores por estado, o un SKU a contar) es una "toma" del formulario: su id es el de la fila en Conteos.
// No lleva puntaje: el resultado es la diferencia contra la cantidad esperada y cómo están los sectores.
import { randomToken, randomCode } from '../../shared/logic.js';
import { sectoresDeTienda, SECTORES_STOCK } from '../../shared/catalog.js';
import { ALMACENES, almacenDe, reglasDe, skuAparte, esConteo, instruccionParte, mostrarParte, nombreParte, resultadoConteo, resultadoSector, motivoSector, sectoresParte, textoRegla } from '../../shared/stock.js';
import { agregarFilas, actualizarFilas, parseJson } from './sheets.js';
import { contarStock, evaluarSectores } from './gemini.js';
import { descargar, subirChico, hacerPublico, linkPublico } from './drive.js';
import { extraerCuadro } from './captura.js';
import { error } from './http.js';

const iso = (d) => (d instanceof Date ? d : new Date(d)).toISOString();
const nuevoId = (pref) => `${pref}-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomToken(5)}`;
const intentosDe = (ev) => Number((String(ev.error || '').match(/^\[(\d+)\]/) || [])[1] || 1);

export const esStock = (f) => f?.tipo === 'stock';

// Fila de Conteos con su detalle ya leído (en la planilla es un JSON).
const parteDe = (ctx, id) => {
  const c = ctx.conteos.find((x) => x.id === id);
  return c && { ...c, detalle: parseJson(c.detalle, {}) };
};

// Lo que se pidió en un control, en el formato que recibe crearControlStock (para volver a enviarlo).
export function partesDe(ctx, f) {
  const partes = String(f.tomas).split(',').filter(Boolean).map((id) => parteDe(ctx, id)).filter(Boolean);
  const sectores = (clase) => partes.filter((c) => c.clase === clase).flatMap(sectoresParte).map((s) => s.sector);
  return {
    productos: partes.filter(esConteo).map((c) => ({ sku: c.sku, nombre: c.producto, cantidad: c.stock_sistema, almacen: c.detalle.almacen || '' })),
    sectoresProducto: sectores('sectores_producto'),
    sectoresEstado: sectores('sectores_estado'),
  };
}

/* ---------------- Envío ---------------- */

// Los SKUs a contar vienen del panel: [{ sku, nombre, cantidad, almacen }]. El mismo SKU se puede contar en dos almacenes.
function validarProductos(productos, max) {
  const lista = productos.map((p) => ({ sku: String(p?.sku ?? '').trim(), nombre: String(p?.nombre ?? '').trim(), cantidad: String(p?.cantidad ?? '').trim(), almacen: String(p?.almacen ?? '').trim() }))
    .filter((p) => p.sku || p.nombre || p.cantidad);
  if (!lista.length) throw error(400, 'Cargá al menos un SKU para contar');
  if (lista.length > max) throw error(400, `Se pueden contar hasta ${max} productos por control`);
  for (const p of lista) {
    if (!p.sku) throw error(400, 'Falta el SKU de un producto');
    if (!/^\d+$/.test(p.cantidad) || Number(p.cantidad) < 1) throw error(400, `La cantidad de ${p.sku} tiene que ser un número entero, de 1 en adelante`);
    if (p.almacen && !ALMACENES.some((a) => a.codigo === p.almacen)) throw error(400, `El almacén de ${p.sku} no existe`);
  }
  if (new Set(lista.map((p) => `${p.sku.toUpperCase()}|${p.almacen}`)).size !== lista.length) throw error(400, 'Hay un SKU repetido en el mismo almacén');
  return lista;
}

function validarSectores(pedidos, validos) {
  if (pedidos.some((x) => !validos.includes(x))) throw error(400, 'Hay un sector que no existe en esta tienda');
  return validos.filter((x) => pedidos.includes(x));
}

// Arma un control de stock para una tienda y devuelve el link.
// No manda nada solo: el link se copia del panel y se envía a mano, como la auditoría.
export async function crearControlStock(ctx, tiendaId, usuario, baseUrl, { productos = [], sectoresProducto = [], sectoresEstado = [] } = {}) {
  const tienda = ctx.tiendas.find((t) => t.id === tiendaId);
  if (!tienda) throw error(404, 'Tienda no encontrada');
  if (ctx.formularios.some((f) => f.tienda_id === tiendaId && esStock(f) && ['enviado', 'abierto'].includes(f.estado))) {
    throw error(409, 'Esta tienda ya tiene un control de stock en curso');
  }
  const contar = validarProductos(productos, Number(ctx.config.max_productos_stock) || 3);
  const porProducto = validarSectores(sectoresProducto, SECTORES_STOCK);
  const porEstado = validarSectores(sectoresEstado, sectoresDeTienda(tienda));
  const ahora = new Date();
  const f = {
    id: nuevoId('S'), token: randomToken(28), codigo: randomCode(), tienda_id: tienda.id, tipo: 'stock', estado: 'enviado',
    programado_para: iso(ahora), enviado_at: iso(ahora), reenvio_n: 0, reenviado_por: usuario?.email || '', origen_id: '', motivo_envio: '',
  };
  const parte = (datos) => ({ id: nuevoId('C'), formulario_id: f.id, tienda_id: tienda.id, modo: 'video', ...datos });
  const sectores = (clase, lista) => (lista.length ? [parte({ clase, detalle: { sectores: lista.map((sector) => ({ sector })) } })] : []);
  const partes = [
    ...sectores('sectores_producto', porProducto),
    ...sectores('sectores_estado', porEstado),
    ...contar.map((p) => parte({ clase: 'conteo', sku: p.sku, producto: p.nombre, stock_sistema: Number(p.cantidad), ...(p.almacen ? { detalle: { almacen: p.almacen } } : {}) })),
  ];
  f.tomas = partes.map((c) => c.id).join(',');
  await agregarFilas('Formularios', [f]);
  await agregarFilas('Conteos', partes);
  return { ok: true, id: f.id, link: `${baseUrl}/conteo/${f.token}`, productos: contar.length };
}

/* ---------------- Tablet ---------------- */

// Lo que ve la tienda. La cantidad esperada no viaja a la tablet: el conteo es a ciegas.
export function tomasStock(ctx, f, hechas) {
  return String(f.tomas).split(',').filter(Boolean).map((id) => {
    const c = parteDe(ctx, id);
    if (!c) throw error(500, 'Este control de stock está incompleto. Avisá a auditoría.');
    return { id, clase: c.clase, nombre: nombreParte(c), instruccion: instruccionParte(c), mostrar: mostrarParte(c), hecha: hechas.has(id) };
  });
}

/* ---------------- Evaluación ---------------- */

// Saca la captura de un segundo del video y la deja en Drive. Si falla, la parte queda sin captura.
async function capturar(archivos, x, nombre) {
  if (!(Number(x.segundo) >= 0)) return '';
  try {
    const jpg = await extraerCuadro((archivos[(Number(x.video) || 1) - 1] || archivos[0]).bytes, Number(x.segundo));
    return jpg ? await subirChico({ nombre: `${nombre}.jpg`, mime: 'image/jpeg', bytes: jpg }) : '';
  } catch (e) {
    console.error('Captura stock', nombre, e.message);
    return '';
  }
}

async function resultadoIA(c, archivos, tienda, duraciones, nombre) {
  if (esConteo(c)) {
    const r = await contarStock({ archivos, conteo: c, tienda, reglas: reglasDe(c), duraciones });
    return {
      contado: r.contado, diferencia: r.contado - Number(c.stock_sistema), etiqueta_coincide: r.etiqueta_coincide ? 'SI' : 'NO',
      reglas: r.reglas, motivo: r.motivo, confianza: r.confianza, segundo: Number(r.segundo) >= 0 ? Math.round(Number(r.segundo)) : -1,
      captura: await capturar(archivos, r, nombre), detalle: { ...(c.detalle.almacen ? { almacen: c.detalle.almacen } : {}), ...(r.papel ? { papel: r.papel } : {}), etiquetas_leidas: r.etiquetas_leidas, sin_leer: r.sin_leer, lecturas: r.lecturas, acuerdo: r.acuerdo, codigos: r.codigos, cajas: r.cajas },
    };
  }
  const evaluados = await evaluarSectores({ archivos, clase: c.clase, sectores: sectoresParte(c).map((s) => s.sector), tienda, duraciones });
  const sectores = [];
  for (const [i, s] of evaluados.entries()) sectores.push({ ...s, captura: await capturar(archivos, s, `${nombre}_${i + 1}`) });
  return { detalle: { sectores } };
}

// Evalúa una parte del control con la IA y guarda el resultado en su fila de Conteos.
export async function evaluarParte(ctx, f, evs) {
  const tienda = ctx.tiendas.find((t) => t.id === f.tienda_id) || { nombre: f.tienda_id };
  const c = parteDe(ctx, evs[0].toma);
  if (!c) return { ok: false, error: 'Conteo no encontrado' };
  try {
    const archivos = [];
    for (const ev of evs) archivos.push(await descargar(ev.archivo_id));
    const nombre = `${String(f.enviado_at).slice(0, 10)}_${f.tienda_id}_${f.id}_${c.id}`;
    const cambios = await resultadoIA(c, archivos, tienda, evs.map((e) => Number(e.segundos) || 0), nombre);
    const cuando = iso(new Date());
    await actualizarFilas('Conteos', [{ _row: c._row, ...cambios, evaluado_at: cuando }]);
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

const enAlmacen = (c) => (almacenDe(c) ? ` · Almacén: ${almacenDe(c).nombre}` : '');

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
  const partes = String(f.tomas).split(',').filter(Boolean).map((id) => parteDe(ctx, id)).filter(Boolean);
  const umbral = ctx.config.umbral_confianza;
  const tomas = [];
  for (const [i, c] of partes.entries()) {
    const evs = ctx.evidencias.filter((e) => e.formulario_id === f.id && e.toma === c.id && e.archivo_id);
    const videos = [];
    for (const [j, e] of evs.entries()) {
      let publico = false;
      if (imagenes) { try { publico = await hacerPublico(e.archivo_id); } catch (err) { console.error('Reporte stock: compartir', e.archivo_id, err.message); } }
      videos.push({ texto: `Video ${j + 1}${e.segundos ? ` (${e.segundos}s)` : ''}`, url: linkPublico(e.archivo_id), publico });
    }
    const filas = [];
    if (c.evaluado_at && esConteo(c)) {
      const res = resultadoConteo(c, umbral);
      filas.push({
        num: '', pregunta: `Unidades (esperadas: ${c.stock_sistema})`, ia: `${c.contado} contadas`, iaTono: 'neutro', conf: String(c.confianza ?? ''),
        final: res.texto, finalTono: res.tono, incidencia: res.tono === 'mal', motivo: c.motivo || '', captura: await bajar(c.captura),
      });
      const coincide = c.etiqueta_coincide === 'SI';
      const codigos = c.detalle.codigos || [];
      filas.push({
        num: '', pregunta: 'Las etiquetas corresponden al SKU', ia: `${Number(c.detalle.etiquetas_leidas) || 0} leídas`, iaTono: 'neutro',
        conf: '', final: coincide ? 'Cumple' : 'No cumple', finalTono: coincide ? 'ok' : 'mal', incidencia: !coincide, motivo: codigos.length ? `Códigos leídos: ${codigos.join(', ')}` : '',
      });
      for (const r of parseJson(c.reglas, [])) {
        const ch = chipRegla(r.cumple);
        filas.push({ num: '', pregunta: textoRegla(r.id), ia: r.cumple, iaTono: ch.tono, conf: '', final: ch.texto, finalTono: ch.tono, incidencia: ch.tono === 'mal', motivo: r.motivo || '' });
      }
    } else if (c.evaluado_at) {
      for (const s of sectoresParte(c)) {
        const res = resultadoSector(s);
        filas.push({
          num: '', pregunta: c.clase === 'sectores_producto' ? `${s.sector}: posición del cartel` : s.sector,
          ia: c.clase === 'sectores_producto' ? s.posicion : (s.cartel === 'Si' ? 'Con cartel' : 'Sin cartel'), iaTono: 'neutro', conf: String(s.confianza ?? ''),
          final: res.texto, finalTono: res.tono, incidencia: res.tono === 'mal', motivo: motivoSector(s), captura: await bajar(s.captura),
        });
      }
    }
    tomas.push({
      id: String(i + 1), nombre: `${nombreParte(c)}${skuAparte(c) ? ` · ${c.sku}` : ''}${enAlmacen(c)}`,
      resumen: evs.length ? `${evs.length > 1 ? `${evs.length} videos · ` : ''}${evs.reduce((a, e) => a + (Number(e.segundos) || 0), 0)}s` : 'No se cargó',
      estadoColor: evs.length ? '' : 'mal', filas, videos,
      vacio: evs.length ? (evs.some((e) => e.error) ? 'La IA no pudo evaluar esta parte. Se puede reevaluar desde el panel.' : 'Sin resultado de la IA.') : 'No se cargaron videos de esta parte.',
    });
  }
  const conteos = partes.filter(esConteo);
  const contados = conteos.filter((c) => c.evaluado_at);
  const resultados = contados.map((c) => ({ c, res: resultadoConteo(c, umbral) }));
  const cuantos = (tono) => resultados.filter((r) => r.res.tono === tono).length;
  const sectores = partes.filter((c) => !esConteo(c) && c.evaluado_at).flatMap(sectoresParte);
  const sectoresMal = sectores.filter((s) => resultadoSector(s).tono === 'mal').length;
  const sinEvaluar = conteos.length - contados.length;
  // Resumen que acompaña al PDF en Slack: la alerta se ve sin abrir el archivo.
  const resumen = [
    cuantos('mal') || cuantos('medio') || sinEvaluar ? ':warning: Conteo con alertas' : ':white_check_mark: Conteo OK',
    ...resultados.map(({ c, res }) => `• ${nombreParte(c)}${skuAparte(c) ? ` (${c.sku})` : ''}${enAlmacen(c)}: ${res.texto}${c.detalle.papel && c.detalle.papel !== res.texto ? ` · ${c.detalle.papel}` : ''} · esperadas ${c.stock_sistema}, contadas ${c.contado}`),
    ...conteos.filter((c) => !c.evaluado_at).map((c) => `• ${nombreParte(c)}${enAlmacen(c)}: sin contar`),
    ...(sectores.length ? [`• Sectores a corregir: ${sectoresMal} de ${sectores.length}`] : []),
  ].join('\n');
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
      { nombre: 'Productos OK', valor: `${cuantos('ok')} / ${conteos.length}`, color: cuantos('ok') === conteos.length ? '#10B981' : undefined, detalle: 'coinciden con lo esperado' },
      { nombre: 'Con alerta', valor: String(cuantos('mal')), color: cuantos('mal') ? '#EF4444' : '#10B981', detalle: 'cantidad, etiqueta o papel' },
      { nombre: 'Para revisar', valor: String(cuantos('medio') + sinEvaluar), color: cuantos('medio') + sinEvaluar ? '#F59E0B' : '#10B981', detalle: 'no se pudo confirmar' },
      { nombre: 'Sectores a corregir', valor: `${sectoresMal} / ${sectores.length}`, color: sectoresMal ? '#EF4444' : undefined, detalle: 'cartel, remito o productos' },
    ],
    resumen,
    columnas: { pregunta: 'Qué se revisó', ia: 'IA', final: 'Resultado' },
    pie: 'Control de stock',
    tomas,
    compartirIntentado: imagenes,
    generado: fechaLocal(new Date(), tz),
  };
}
