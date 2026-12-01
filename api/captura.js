// Captura (JPG) de una incidencia, para el panel.
//   GET /api/captura?respuesta=<id>   (cualquier usuario del panel)
// Si la captura todavía no existe la genera desde el video, así que la primera vez puede tardar unos segundos.
import { manejar, error } from './_lib/http.js';
import { usuarioDesde } from './_lib/auth.js';
import { cargar, capturaDeRespuesta } from './_lib/servicio.js';

export default manejar(async (req, res) => {
  if (req.method !== 'GET') throw error(405, 'Método no permitido');
  const ctx = await cargar(['Config', 'Preguntas', 'Formularios', 'Evidencias', 'Respuestas', 'Usuarios']);
  await usuarioDesde(req, ctx.usuarios);
  const { jpg } = await capturaDeRespuesta(ctx, String(req.query.respuesta || ''));
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.status(200).send(Buffer.from(jpg));
});
