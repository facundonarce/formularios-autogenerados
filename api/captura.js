// Imágenes para el panel (cualquier usuario del panel):
//   GET /api/captura?respuesta=<id>   → JPG de la captura de una incidencia (la genera si falta; la primera vez tarda)
//   GET /api/captura?selfie=<formId>  → selfie de quien completó el formulario
//   GET /api/captura?conteo=<id>[&sector=<n>] → captura de una parte de un control de stock (sector: número de orden en la lista, desde 0)
import { manejar, error } from './_lib/http.js';
import { usuarioDesde } from './_lib/auth.js';
import { cargar, capturaDeRespuesta } from './_lib/servicio.js';
import { parseJson } from './_lib/sheets.js';
import { descargar } from './_lib/drive.js';

export default manejar(async (req, res) => {
  if (req.method !== 'GET') throw error(405, 'Método no permitido');
  const ctx = await cargar(['Config', 'Preguntas', 'Formularios', 'Evidencias', 'Respuestas', 'Usuarios', 'Conteos']);
  await usuarioDesde(req, ctx.usuarios);
  let jpg;
  if (req.query.selfie) {
    const f = ctx.formularios.find((x) => x.id === String(req.query.selfie));
    if (!f?.selfie_id) throw error(404, 'Este formulario no tiene selfie');
    jpg = (await descargar(f.selfie_id)).bytes;
  } else if (req.query.conteo) {
    const c = ctx.conteos.find((x) => x.id === String(req.query.conteo));
    const id = req.query.sector != null ? parseJson(c?.detalle, {}).sectores?.[Number(req.query.sector)]?.captura : c?.captura;
    if (!id) throw error(404, 'Esta parte no tiene captura');
    const a = await descargar(id);
    res.setHeader('Content-Type', a.mime || 'image/jpeg');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    return res.status(200).send(Buffer.from(a.bytes));
  } else {
    jpg = (await capturaDeRespuesta(ctx, String(req.query.respuesta || ''))).jpg;
  }
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.status(200).send(Buffer.from(jpg));
});
