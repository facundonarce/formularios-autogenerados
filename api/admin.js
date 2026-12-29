// Endpoints del panel. Requieren ingreso con Google y un usuario cargado en la hoja Usuarios.
//   GET  /api/admin                                → dataset completo para el panel
//   POST /api/admin { accion: 'reenviar', formulario, cuando: 'ahora' | 'franja' }   (admin, responsable)
//   POST /api/admin { accion: 'no_realizado', formulario }                            (admin, responsable)
//   POST /api/admin { accion: 'revisar', respuesta, valor }                           (admin, responsable)
//   POST /api/admin { accion: 'reevaluar', formulario, toma? }                        (admin, responsable) — toma: una parte de un control de stock
//   POST /api/admin { accion: 'reenviar_pendientes', formulario }                     (admin, responsable) — manda solo las tomas que faltaron
//   POST /api/admin { accion: 'reporte_slack', formulario }                           (admin, responsable) — manda (o reenvía) el PDF
//   POST /api/admin { accion: 'cruce', formulario, coincide }                         (admin)
//   POST /api/admin { accion: 'programar_ahora', tienda, tipo }                       (admin) — prueba manual
//   POST /api/admin { accion: 'control_stock', tienda, productos: [{ sku, nombre, cantidad }], sectores_producto, sectores_estado } (admin, responsable) — arma el control y devuelve el link
//   POST /api/admin { accion: 'cancelar_control', formulario }                        (admin, responsable) — cancela un control de stock en curso
//   POST /api/admin { accion: 'reenviar_control', formulario }                        (admin, responsable) — manda de nuevo uno cancelado o vencido
import { waitUntil } from '@vercel/functions';
import { json, bodyDe, manejar, error, appUrl } from './_lib/http.js';
import { usuarioDesde, exigirRol } from './_lib/auth.js';
import { cargar, dataset, reenviar, marcarNoRealizado, revisar, registrarCruce, nuevoFormulario, despachar, reevaluar, enviarReporteManual, enviarReporteSiCorresponde, reenviarPendientes, cerrarVencidos, cancelarControl, reenviarControl } from './_lib/servicio.js';
import { agregarFilas, leerTablas } from './_lib/sheets.js';
import { crearControlStock } from './_lib/stock.js';

const lista = (v) => (Array.isArray(v) ? v : []);

export default manejar(async (req, res) => {
  const ctx = await cargar();
  const usuario = await usuarioDesde(req, ctx.usuarios);

  // Lo que se quedó sin tiempo se vence o se cierra acá, sin esperar a la tarea programada.
  const { cerrados } = await cerrarVencidos(ctx);
  for (const id of cerrados) waitUntil(enviarReporteSiCorresponde(id).catch((e) => console.error('Reporte', id, e.message)));

  if (req.method === 'GET') return json(res, 200, { ...dataset(ctx, appUrl(req)), usuario });
  if (req.method !== 'POST') throw error(405, 'Método no permitido');

  const b = bodyDe(req);
  switch (b.accion) {
    case 'reenviar':
      exigirRol(usuario, 'admin', 'responsable');
      return json(res, 200, await reenviar(ctx, b.formulario, usuario, b.cuando, appUrl(req)));
    case 'no_realizado':
      exigirRol(usuario, 'admin', 'responsable');
      return json(res, 200, await marcarNoRealizado(ctx, b.formulario));
    case 'revisar':
      exigirRol(usuario, 'admin', 'responsable');
      return json(res, 200, await revisar(ctx, b.respuesta, b.valor, usuario));
    case 'reenviar_pendientes':
      exigirRol(usuario, 'admin', 'responsable');
      return json(res, 200, await reenviarPendientes(ctx, b.formulario, usuario, appUrl(req)));
    case 'reporte_slack':
      exigirRol(usuario, 'admin', 'responsable');
      return json(res, 200, await enviarReporteManual(ctx, b.formulario, usuario));
    case 'reevaluar':
      exigirRol(usuario, 'admin', 'responsable');
      return json(res, 200, await reevaluar(ctx, b.formulario, b.toma));
    case 'cruce':
      exigirRol(usuario, 'admin');
      return json(res, 200, await registrarCruce(ctx, b.formulario, !!b.coincide, usuario));
    case 'programar_ahora': {
      exigirRol(usuario, 'admin');
      const tienda = ctx.tiendas.find((t) => t.id === b.tienda);
      if (!tienda) throw error(404, 'Tienda no encontrada');
      const f = nuevoFormulario({ tienda, tipo: b.tipo || 'semanal', cuando: new Date() });
      await agregarFilas('Formularios', [f]);
      ctx.formularios = (await leerTablas(['Formularios'])).Formularios;
      const enviado = await despachar(ctx, ctx.formularios.find((x) => x.id === f.id), appUrl(req));
      return json(res, 200, { ok: true, id: f.id, link: `${appUrl(req)}/f/${enviado.token}` });
    }
    case 'control_stock':
      exigirRol(usuario, 'admin', 'responsable');
      return json(res, 200, await crearControlStock(ctx, b.tienda, usuario, appUrl(req), {
        productos: lista(b.productos), sectoresProducto: lista(b.sectores_producto), sectoresEstado: lista(b.sectores_estado),
      }));
    case 'cancelar_control':
      exigirRol(usuario, 'admin', 'responsable');
      return json(res, 200, await cancelarControl(ctx, b.formulario, usuario));
    case 'reenviar_control':
      exigirRol(usuario, 'admin', 'responsable');
      return json(res, 200, await reenviarControl(ctx, b.formulario, usuario, appUrl(req)));
    default:
      throw error(400, 'Acción desconocida');
  }
});
