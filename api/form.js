// Endpoints públicos que usa la tablet. Se autentican con el token de un solo uso del formulario.
//   GET  /api/form?token=...                       → abre el formulario (marca la apertura)
//   GET  /api/form?tienda=<clave>                  → pantalla de espera de la tablet: ¿hay formulario pendiente?
//   POST /api/form { token, accion: 'toma', toma, archivos: [{ id, link, segundos }], mime }
//   POST /api/form { token, accion: 'identificar', dni, selfie }   (selfie: JPG en base64; empieza el reloj)
//   POST /api/form { token, accion: 'terminar' }
//   POST /api/form { token, accion: 'cancelar', motivo }
import { waitUntil } from '@vercel/functions';
import { json, bodyDe, manejar, error } from './_lib/http.js';
import { abrir, identificar, registrarToma, evaluarTomaPendiente, terminar, cancelar, pendienteDeTienda, enviarReporteSiCorresponde } from './_lib/servicio.js';

export default manejar(async (req, res) => {
  if (req.method === 'GET') {
    if (req.query.tienda) return json(res, 200, await pendienteDeTienda(String(req.query.tienda)));
    return json(res, 200, await abrir(String(req.query.token || '')));
  }
  if (req.method !== 'POST') throw error(405, 'Método no permitido');
  const b = bodyDe(req);
  if (b.accion === 'toma') {
    const r = await registrarToma(b);
    // La tablet no espera a la IA: la evaluación sigue después de responder (hasta el maxDuration de la función).
    // Si se corta o falla, la tarea programada la retoma a los pocos minutos.
    waitUntil(evaluarTomaPendiente(r.formulario_id, r.toma).catch((e) => console.error('Evaluación en segundo plano', e)));
    return json(res, 200, r);
  }
  if (b.accion === 'identificar') return json(res, 200, await identificar(b));
  if (b.accion === 'terminar') {
    const r = await terminar(b.token);
    // Si la IA ya evaluó todas las tomas, el reporte sale ahora; si no, sale cuando termine la última.
    waitUntil(enviarReporteSiCorresponde(r.formulario_id).catch((e) => console.error('Reporte', e)));
    return json(res, 200, r);
  }
  if (b.accion === 'cancelar') return json(res, 200, await cancelar(b.token, b.motivo));
  throw error(400, 'Acción desconocida');
});
