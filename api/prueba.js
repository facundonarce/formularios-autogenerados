// Solo para previews: repite el conteo de una parte con su video real, sin guardar nada. No va a producción.
import { json, manejar, error } from './_lib/http.js';
import { cargar } from './_lib/servicio.js';
import { descargar } from './_lib/drive.js';
import { contarStock } from './_lib/gemini.js';
import { REGLAS_STOCK } from '../shared/stock.js';

export default manejar(async (req, res) => {
  if (process.env.VERCEL_ENV !== 'preview') throw error(404, 'No encontrado');
  const { id, n = '3', fps, res: r } = req.query;
  const ctx = await cargar(['Conteos', 'Evidencias', 'Tiendas', 'Config']);
  const c = ctx.conteos.find((x) => x.id === id);
  const evs = ctx.evidencias.filter((e) => e.toma === id && e.archivo_id);
  if (!c || !evs.length) throw error(404, 'Sin videos');
  const tienda = ctx.tiendas.find((t) => t.id === c.tienda_id) || { nombre: c.tienda_id };
  const archivos = await Promise.all(evs.map((e) => descargar(e.archivo_id)));
  const lectura = { fps: Number(fps) || undefined, resolucion: r ? `MEDIA_RESOLUTION_${r}` : undefined };
  const corridas = await Promise.all(Array.from({ length: Math.min(Number(n), 5) }, async () => {
    const t = Date.now();
    try {
      const x = await contarStock({ archivos, conteo: c, tienda, reglas: REGLAS_STOCK, duraciones: evs.map((e) => Number(e.segundos) || 0), lectura });
      return { s: Math.round((Date.now() - t) / 1000), contado: x.contado, leidas: x.etiquetas_leidas, sin_leer: x.sin_leer, conf: x.confianza, cajas: x.cajas.map((k) => `${k.ubicacion}|${k.etiqueta_leida}|${k.codigo}|${k.es_del_producto}|${k.caja_completa}`) };
    } catch (e) { return { error: e.message }; }
  }));
  json(res, 200, { esperado: c.stock_sistema, mb: archivos.map((a) => +(a.bytes.byteLength / 1e6).toFixed(1)), modelo: process.env.GEMINI_MODEL || 'por defecto', corridas });
});
