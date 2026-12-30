// Datos de ejemplo para el modo demo: 30 tiendas, 7 semanas de formularios y respuestas.
import { PREGUNTAS, TIENDAS, TOMAS, CONFIG_DEFAULT, USUARIOS, PRODUCTOS_T3, UBICACIONES_T3, SECTORES_DEPOSITO, SECTORES_STOCK } from '../../shared/catalog.js';
import { mulberry32, elegirTomas, elegirProductos, elegirSectores, programarSemana, proximaFranja, aplicaATienda, partesLocales } from '../../shared/logic.js';

export function generarDemo(ahora = new Date()) {
  const rng = mulberry32(20261117);
  const formularios = [];
  const evidencias = [];
  const respuestas = [];
  const tiendas = TIENDAS.map((t) => ({ ...t, clave: 'demo', slack_channel: '', _calidad: 0.4 + rng() * 0.7 }));
  let seq = 1;
  const id = (p) => `${p}-${String(seq++).padStart(5, '0')}`;

  const semanas = 7;
  for (const tienda of tiendas) {
    let anterior = null;
    for (let w = semanas - 1; w >= 0; w--) {
      const base = new Date(ahora.getTime() - w * 7 * 86400000);
      // Lunes de esa semana a las 07:00 locales aprox.
      const p = partesLocales(base, tienda.timezone);
      const lunes = new Date(base.getTime() - ((p.weekday - 1) * 86400000) - (p.hh * 3600000) + 4 * 3600000);
      let cuando = programarSemana({ tienda, config: CONFIG_DEFAULT, ahora: lunes, anterior, rng });
      if (!cuando) continue;
      anterior = cuando.toISOString();
      const enFuturo = cuando > ahora;
      const f = {
        id: id('F'), tienda_id: tienda.id, tipo: 'semanal', programado_para: cuando.toISOString(),
        origen_id: '', reenvio_n: 0, reenviado_por: '', productos: [], tomas: '',
      };
      formularios.push(f);
      if (enFuturo) { f.estado = 'programado'; continue; }
      despacharDemo(f, cuando);
      const azar = rng();
      if (w === 0 && ahora - cuando < 15 * 60000) { f.estado = 'enviado'; continue; }
      if (azar < 0.06) {
        f.estado = 'cancelado'; f.cancel_motivo = 'Entró un cliente';
        if (w > 0 || rng() < 0.4) {
          const r = { ...f, id: id('F'), origen_id: f.id, reenvio_n: 1, reenviado_por: 'reporting@carestino.com' };
          const c2 = proximaFranja({ tienda, config: CONFIG_DEFAULT, ahora: new Date(cuando.getTime() + 40 * 60000), rng });
          r.programado_para = c2.toISOString();
          despacharDemo(r, c2, f.tomas.split(','));
          formularios.push(r);
          completar(r, tienda, c2);
        }
      } else if (azar < 0.1) {
        f.estado = w > 1 ? 'no_realizado' : 'vencido';
      } else {
        completar(f, tienda, cuando);
      }
    }
    // Un relevamiento mensual por tienda en noviembre.
    const semanaMensual = new Date(ahora.getTime() - (7 + Math.floor(rng() * 2) * 7) * 86400000);
    const pm = partesLocales(semanaMensual, tienda.timezone);
    const lunesM = new Date(semanaMensual.getTime() - ((pm.weekday - 1) * 86400000) - (pm.hh * 3600000) + 4 * 3600000);
    const cm = programarSemana({ tienda, config: CONFIG_DEFAULT, ahora: lunesM, rng }) || lunesM;
    const m = { id: id('F'), tienda_id: tienda.id, tipo: 'mensual', programado_para: cm.toISOString(), origen_id: '', reenvio_n: 0, productos: [] };
    m.tomas = TOMAS.filter((t) => t.tipo === 'mensual' && (!t.solo || t.solo === tienda.tipo)).map((t) => t.id).join(',');
    m.enviado_at = m.programado_para;
    formularios.push(m);
    completar(m, tienda, new Date(m.programado_para));
  }

  function despacharDemo(f, cuando, excluir = []) {
    f.tomas = elegirTomas({ tomas: TOMAS, n: 4, excluir, rng, forzarT3: !excluir.includes('T3') }).join(',');
    if (f.tomas.includes('T3')) f.productos = elegirProductos({ productos: PRODUCTOS_T3, ubicaciones: UBICACIONES_T3, rng });
    if (f.tomas.includes('T6')) f.sectores = elegirSectores({ sectores: SECTORES_DEPOSITO, rng });
    if (f.tomas.includes('T6')) f.sectores_stock = elegirSectores({ sectores: SECTORES_STOCK, rng, n: 3 });
    f.enviado_at = cuando.toISOString();
  }

  function completar(f, tienda, cuando) {
    f.estado = 'completado';
    f.abierto_at = new Date(cuando.getTime() + (2 + rng() * 9) * 60000).toISOString();
    f.completado_at = new Date(new Date(f.abierto_at).getTime() + (3 + rng() * 5) * 60000).toISOString();
    f.cruce_camaras = rng() < 0.25 ? 'SI' : 'NO';
    if (f.cruce_camaras === 'SI' && Date.parse(f.completado_at) < ahora - 3 * 86400000) {
      f.cruce_resultado = rng() < 0.93 ? 'coincide' : 'no_coincide';
      f.cruce_por = 'facundoarce@biamex.com';
      if (f.cruce_resultado === 'no_coincide') f.estado = 'anulado';
    }
    for (const toma of f.tomas.split(',')) {
      const segs = 18 + Math.floor(rng() * 25);
      evidencias.push({ id: id('E'), formulario_id: f.id, toma, url: '', segundos: segs, codigo_ok: rng() < 0.97 ? 'SI' : 'NO', creado_at: f.completado_at, evaluado_at: f.completado_at });
      for (const p of PREGUNTAS.filter((q) => q.toma === toma && aplicaATienda(q, tienda.tipo))) {
        const base = (p.incumplimiento_2026 ?? 0.05) * tienda._calidad;
        const mala = rng() < base;
        let resp;
        if (rng() < 0.03) resp = 'No se puede relevar';
        else if (p.tipo_respuesta === 'escala') resp = mala ? (rng() < 0.75 ? 'Regular' : 'Mala') : 'Buena';
        else resp = mala ? (p.positivo === 'SI' ? 'No' : 'Si') : (p.positivo === 'SI' ? 'Si' : 'No');
        const conf = rng() < 0.08 ? Math.round(45 + rng() * 24) : Math.round(72 + rng() * 27);
        const reciente = Date.parse(f.completado_at) > ahora - 4 * 86400000;
        const revision = conf < 70 ? (reciente ? 'pendiente' : 'revisada') : 'ok';
        respuestas.push({
          id: id('R'), formulario_id: f.id, tienda_id: tienda.id, fecha: f.completado_at, pregunta: p.num, respuesta: resp,
          confianza: conf, motivo: mala ? p.texto_incidencia : 'Se ve correcto en el video', segundo: Math.floor(rng() * segs),
          revision, respuesta_final: revision === 'revisada' ? resp : '', revisado_por: revision === 'revisada' ? 'reporting@carestino.com' : '',
        });
      }
    }
  }

  // Algunos pendientes de reenvío recientes para mostrar el flujo.
  const recientes = formularios.filter((f) => f.estado === 'completado' && f.tipo === 'semanal' && !f.origen_id && ahora - new Date(f.enviado_at) < 3 * 86400000);
  recientes.slice(0, 3).forEach((f, i) => {
    f.estado = i === 1 ? 'vencido' : 'cancelado';
    f.cancel_motivo = i === 1 ? '' : ['Entró un cliente', '', 'Hay mucha gente en la tienda'][i];
    delete f.abierto_at; delete f.completado_at; f.cruce_camaras = '';
    for (let k = respuestas.length - 1; k >= 0; k--) if (respuestas[k].formulario_id === f.id) respuestas.splice(k, 1);
    for (let k = evidencias.length - 1; k >= 0; k--) if (evidencias[k].formulario_id === f.id) evidencias.splice(k, 1);
  });

  // Control de stock de ejemplo (completado) para ver la pantalla del panel.
  const conteos = [];
  const t0 = tiendas[0];
  const fs = { id: 'S-DEMO-1', tienda_id: t0.id, tipo: 'stock', estado: 'completado', enviado_at: new Date(ahora - 86400000).toISOString(),
    iniciado_at: new Date(ahora - 86400000 + 120000).toISOString(), completado_at: new Date(ahora - 86400000 + 900000).toISOString(), dni: '30111222', tomas: '', tomas_faltantes: '' };
  const parte = (datos) => {
    const c = { id: `C-DEMO-${conteos.length + 1}`, formulario_id: fs.id, tienda_id: t0.id, evaluado_at: fs.completado_at, reglas: [], detalle: {}, ...datos };
    conteos.push(c);
    evidencias.push({ id: id('E'), formulario_id: fs.id, toma: c.id, url: '', segundos: 40, creado_at: fs.completado_at, evaluado_at: fs.completado_at });
  };
  parte({ clase: 'sectores_producto', detalle: { sectores: [
    { sector: 'Butacas', en_deposito: 'Si', cartel: 'Si', colocado: 'Si', posicion: 'Arriba', corresponde: 'Si', motivo: 'Cartel "Butacas" colgado arriba de dos pilas de butacas', confianza: 92 },
    { sector: 'Cochecitos', en_deposito: 'Si', cartel: 'Si', colocado: 'Si', posicion: 'Izquierda', corresponde: 'Si', motivo: 'Cartel "Cochecitos" en la pared, a la izquierda de la estantería', confianza: 88 },
    { sector: 'Lactancia', en_deposito: 'Si', cartel: 'Si', colocado: 'Si', posicion: 'Abajo', corresponde: 'No', motivo: 'Hay cajas de mochilas mezcladas con sacaleches', confianza: 80 },
  ] } });
  parte({ clase: 'sectores_estado', detalle: { sectores: [
    { sector: 'Esperando partes', en_deposito: 'Si', cartel: 'Si', colocado: 'No', corresponde: 'Si', motivo: 'Cartel apoyado sobre una caja, sin pegar; dos cochecitos abiertos en el sector', confianza: 85 },
    { sector: 'Outlet', cartel: 'Si', corresponde: 'Si', motivo: 'Cartel legible; el sector está vacío', confianza: 90 },
    { sector: 'Reservas', en_deposito: 'Si', cartel: 'Si', colocado: 'No', corresponde: 'Si', remito: 'No', motivo: 'Cartel caído detrás de un pallet; una butaca no tiene remito pegado', confianza: 78 },
  ] } });
  [['BEV-V3-NM', 'Cochecito Beverly V3 Negro melange', 5, 5, 5], ['BUT-X1-GR', 'Butaca X1 Gris', 3, 2, 2], ['CUN-Z-BL', 'Cuna Z Blanca', 4, 4, 4]]
    .forEach(([sku, producto, esperadas, contado, leidas]) => parte({
      clase: 'conteo', sku, producto, stock_sistema: esperadas, contado, diferencia: contado - esperadas, etiqueta_coincide: 'SI',
      reglas: [{ id: 'juntos', cumple: 'Si', motivo: 'Las cajas se ven juntas en el piso' }, { id: 'etiquetas', cumple: sku === 'CUN-Z-BL' ? 'No' : 'Si', motivo: `Etiquetas leídas: ${leidas}.${sku === 'CUN-Z-BL' ? ' Cajas que parecen bajadas y sin etiqueta leída: 1; no se cuentan.' : ''}` },
        ...(sku === 'BEV-V3-NM' ? [{ id: 'papel', cumple: 'No', motivo: 'Unidades con un papel donde no se lee el producto, el color y la falla que tiene: 1. Dice: Beverly V3 negro.' }] : [])],
      motivo: `Cajas juntas en el piso, con etiqueta ${sku}`, confianza: 85, detalle: { ...(sku === 'BEV-V3-NM' ? { papel: 'Papel sin detalle' } : {}), almacen: { 'BEV-V3-NM': 'O', 'BUT-X1-GR': 'SD' }[sku] || 'R', etiquetas_leidas: leidas, sin_leer: sku === 'CUN-Z-BL' ? 1 : 0, codigos: [sku] },
    }));
  fs.tomas = conteos.map((c) => c.id).join(',');
  formularios.push(fs);
  const enCurso = { ...fs, estado: 'enviado', enviado_at: new Date(ahora - 3 * 60000).toISOString(), iniciado_at: '', completado_at: '', dni: '', tomas: '' };
  formularios.push({ ...enCurso, id: 'S-DEMO-3', tienda_id: tiendas[1].id }, { ...enCurso, id: 'S-DEMO-4', tienda_id: tiendas[2].id, estado: 'vencido' });

  return {
    config: CONFIG_DEFAULT,
    tiendas: tiendas.map(({ _calidad, ...t }) => ({ ...t, link_tablet: typeof location !== 'undefined' ? `${location.origin}${location.pathname}#/t/demo` : '' })),
    preguntas: PREGUNTAS,
    tomas: TOMAS,
    formularios,
    evidencias,
    respuestas,
    usuarios: USUARIOS,
    conteos,
    sincronizado: ahora.toISOString(),
  };
}
