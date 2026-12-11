// PDF con el resultado de un formulario (el mismo que se manda a Slack).
//   GET /api/reporte?formulario=<id>   (cualquier usuario del panel)
import { manejar, error } from './_lib/http.js';
import { usuarioDesde } from './_lib/auth.js';
import { cargar, pdfDeFormulario } from './_lib/servicio.js';

export default manejar(async (req, res) => {
  if (req.method !== 'GET') throw error(405, 'Método no permitido');
  const ctx = await cargar();
  await usuarioDesde(req, ctx.usuarios);
  const { pdf, nombre } = await pdfDeFormulario(ctx, String(req.query.formulario || ''));
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).send(pdf);
});
