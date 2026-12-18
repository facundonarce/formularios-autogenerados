// Cliente de datos. En modo demo (VITE_DEMO=true) todo corre en memoria con datos de ejemplo.
import { generarDemo } from '../demo/mock.js';
import { TOMAS, CONFIG_DEFAULT, PRODUCTOS_T3, UBICACIONES_T3, SECTORES_DEPOSITO, SECTORES_STOCK } from '../../shared/catalog.js';
import { elegirTomas, elegirProductos, elegirSectores, proximaFranja } from '../../shared/logic.js';

export const DEMO = import.meta.env.VITE_DEMO === 'true';

let tokenGoogle = null;

function aBase64(blob) {
  return new Promise((ok, mal) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(',')[1] || '');
    r.onerror = () => mal(new Error('No se pudo leer el video'));
    r.readAsDataURL(blob);
  });
}
export function setTokenGoogle(t) { tokenGoogle = t; }

async function pedir(url, opts = {}) {
  const r = await fetch(url, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(tokenGoogle ? { Authorization: `Bearer ${tokenGoogle}` } : {}), ...(opts.headers || {}) },
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(data.error || `Error ${r.status}`);
    e.status = r.status;
    throw e;
  }
  return data;
}

/* ---------------- Demo en memoria ---------------- */
let demo = null;
const demoDb = () => (demo ||= generarDemo(new Date()));
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const clonar = (x) => JSON.parse(JSON.stringify(x));
const USUARIO_DEMO = { email: 'facundoarce@biamex.com', nombre: 'Facundo Arce', rol: 'admin' };

async function accionDemo(b) {
  await espera(350);
  const db = demoDb();
  if (b.accion === 'stock_resumen') {
    return { total: 120, sin_tienda: [], tiendas: db.tiendas.slice(0, 6).map((t, i) => ({ tienda_id: t.id, productos: 20, unidades: [64, 51, 80, 47, 33, 58][i] })) };
  }
  if (b.accion === 'stock_productos') {
    return { productos: [['BEV-V3-NM', 'Cochecito Beverly V3 Negro melange', 5, 'Cochecitos'], ['BUT-X1-GR', 'Butaca X1 Gris', 3, 'Butacas'], ['CUN-Z-BL', 'Cuna Z Blanca', 2, 'Cunas'],
      ['MOC-P-AZ', 'Mochila Porteo Azul', 7, 'Porteo'], ['SIL-C-RO', 'Silla de comer C Roja', 4, 'Sillas de comer'], ['MEC-M-BE', 'Mecedora M Beige', 1, 'Mecedoras']]
      .map(([sku, nombre, stock, categoria]) => ({ sku, nombre, stock, categoria })) };
  }
  if (b.accion === 'control_stock') {
    return { ok: true, id: 'S-DEMO-2', link: `${location.origin}${location.pathname}?stock=1#/conteo/demo`, productos: (b.skus || []).length };
  }
  const f = db.formularios.find((x) => x.id === b.formulario);
  if (b.accion === 'reenviar') {
    const raiz = f.origen_id || f.id;
    const cadena = db.formularios.filter((x) => x.id === raiz || x.origen_id === raiz);
    const n = Math.max(...cadena.map((x) => Number(x.reenvio_n || 0)));
    if (n >= Number(CONFIG_DEFAULT.max_reenvios)) throw new Error(`Ya se usaron los ${CONFIG_DEFAULT.max_reenvios} reenvíos de este formulario`);
    const tienda = db.tiendas.find((t) => t.id === f.tienda_id);
    const cuando = b.cuando === 'ahora' ? new Date() : proximaFranja({ tienda, config: CONFIG_DEFAULT, ahora: new Date() });
    const excluir = cadena.flatMap((x) => String(x.tomas).split(','));
    const tomas = elegirTomas({ tomas: TOMAS, n: 4, excluir, forzarT3: !excluir.includes('T3') });
    const nuevo = {
      id: `F-R${Date.now() % 100000}`, tienda_id: f.tienda_id, tipo: f.tipo, origen_id: raiz, reenvio_n: n + 1,
      reenviado_por: USUARIO_DEMO.email, programado_para: cuando.toISOString(),
      estado: b.cuando === 'ahora' ? 'enviado' : 'programado', enviado_at: b.cuando === 'ahora' ? new Date().toISOString() : '',
      tomas: tomas.join(','), productos: tomas.includes('T3') ? elegirProductos({ productos: PRODUCTOS_T3, ubicaciones: UBICACIONES_T3 }) : [],
      sectores: tomas.includes('T6') ? elegirSectores({ sectores: SECTORES_DEPOSITO }) : [],
      sectores_stock: tomas.includes('T6') ? elegirSectores({ sectores: SECTORES_STOCK, n: 3 }) : [],
    };
    db.formularios.push(nuevo);
    return { ok: true, id: nuevo.id };
  }
  if (b.accion === 'no_realizado') { f.estado = 'no_realizado'; return { ok: true }; }
  if (b.accion === 'revisar') {
    const r = db.respuestas.find((x) => x.id === b.respuesta);
    Object.assign(r, { revision: 'revisada', respuesta_final: b.valor, revisado_por: USUARIO_DEMO.email });
    return { ok: true };
  }
  if (b.accion === 'cruce') {
    Object.assign(f, { cruce_resultado: b.coincide ? 'coincide' : 'no_coincide', cruce_por: USUARIO_DEMO.email });
    if (!b.coincide) f.estado = 'anulado';
    return { ok: true };
  }
  if (b.accion === 'reevaluar') return { ok: true, evaluadas: 0, errores: [] };
  if (b.accion === 'programar_ahora') return { ok: true, id: 'demo', link: `${location.origin}${location.pathname}#/f/demo` };
  throw new Error('Acción desconocida');
}

/* ---------------- API pública ---------------- */
// Capturas de incidencias: se piden de a 2 por vez para no saturar el servidor.
let capturasActivas = 0;
const colaCapturas = [];
async function turnoCaptura(fn) {
  if (capturasActivas >= 2) await new Promise((ok) => colaCapturas.push(ok));
  capturasActivas += 1;
  try { return await fn(); } finally { capturasActivas -= 1; colaCapturas.shift()?.(); }
}
const cacheCapturas = new Map();

export const api = {
  // Selfie de quien completó un formulario (object URL, o null en el demo).
  async selfie(formId) {
    if (DEMO) return null;
    const r = await fetch(`/api/captura?selfie=${encodeURIComponent(formId)}`, { headers: tokenGoogle ? { Authorization: `Bearer ${tokenGoogle}` } : {} });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `Error ${r.status}`);
    return URL.createObjectURL(await r.blob());
  },
  async reporteSlack(formId) {
    if (DEMO) { await espera(600); return { ok: true }; }
    return pedir('/api/admin', { method: 'POST', body: JSON.stringify({ accion: 'reporte_slack', formulario: formId }) });
  },
  // Descarga el PDF del resultado (el mismo que se manda a Slack).
  async descargarReporte(formId) {
    if (DEMO) throw new Error('En el modo demo no se genera el PDF.');
    const r = await fetch(`/api/reporte?formulario=${encodeURIComponent(formId)}`, { headers: tokenGoogle ? { Authorization: `Bearer ${tokenGoogle}` } : {} });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `Error ${r.status}`);
    const nombre = (r.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/)?.[1] || `Auditoria_${formId}.pdf`;
    const url = URL.createObjectURL(await r.blob());
    const a = Object.assign(document.createElement('a'), { href: url, download: nombre });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  },
  // Devuelve un object URL con el JPG de la captura de una incidencia (o null en el demo).
  captura(respuestaId) {
    if (DEMO) return Promise.resolve(null);
    if (!cacheCapturas.has(respuestaId)) {
      const p = turnoCaptura(async () => {
        const r = await fetch(`/api/captura?respuesta=${encodeURIComponent(respuestaId)}`, { headers: tokenGoogle ? { Authorization: `Bearer ${tokenGoogle}` } : {} });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `Error ${r.status}`);
        return URL.createObjectURL(await r.blob());
      });
      p.catch(() => cacheCapturas.delete(respuestaId));
      cacheCapturas.set(respuestaId, p);
    }
    return cacheCapturas.get(respuestaId);
  },

  // Foto o captura de un producto contado en un control de stock (object URL, o null en el demo).
  async capturaConteo(conteoId) {
    if (DEMO) return null;
    const r = await fetch(`/api/captura?conteo=${encodeURIComponent(conteoId)}`, { headers: tokenGoogle ? { Authorization: `Bearer ${tokenGoogle}` } : {} });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `Error ${r.status}`);
    return URL.createObjectURL(await r.blob());
  },
  async dataset() {
    if (DEMO) { await espera(600); return { ...clonar(demoDb()), sincronizado: new Date().toISOString(), usuario: USUARIO_DEMO }; }
    return pedir('/api/admin');
  },
  async accion(body) {
    if (DEMO) return accionDemo(body);
    return pedir('/api/admin', { method: 'POST', body: JSON.stringify(body) });
  },
  // Tablet
  async abrir(token) {
    if (DEMO) {
      await espera(500);
      // En el demo, ?minutos= y ?max= acortan los tiempos para probar el cierre y el corte de los videos.
      const q = new URLSearchParams(location.search);
      // ?stock=1: control de stock de ejemplo (un producto con fotos y otro con video).
      if (q.get('stock')) {
        const { instruccionConteo, mostrarConteo, nombreProducto } = await import('../../shared/stock.js');
        const cs = [
          { id: 'C-1', producto: 'Cochecito Beverly V3', color: 'Negro melange', categoria: 'Cochecitos', modo: 'foto' },
          { id: 'C-2', producto: 'Butaca X1', color: 'Gris', categoria: 'Butacas', modo: 'video' },
        ];
        return {
          id: 'S-DEMO', tienda: { nombre: 'Tienda Recoleta', pais: 'Argentina' }, tipo: 'stock', limite: null, identificado: false,
          minutos: Number(q.get('minutos')) || 30, minutos_ultima: 30, max_video_seg: Number(q.get('max')) || 120, productos: [],
          tomas: cs.map((c) => ({ id: c.id, nombre: nombreProducto(c), modo: c.modo, instruccion: instruccionConteo(c), mostrar: mostrarConteo(c), hecha: false })),
        };
      }
      const productos = ['El cochecito exhibido más cerca de la caja', 'La butaca para auto exhibida en la tarima principal', 'La cuna exhibida más cerca del espejo'];
      const tomas = ['T3', 'T1', 'T6', 'T5'].map((id) => {
        const t = TOMAS.find((x) => x.id === id);
        const base = String(t.mostrar || '').split(';').map((s) => s.trim()).filter(Boolean);
        const sectores = [...['Esperando partes', 'Scrap', 'Reservas', 'Zona de control y descarga'].map((x) => `Cartel del sector "${x}", de cerca`),
          ...['Cunas', 'Porteo', 'Lactancia'].map((x) => `Sector de ${x} dentro del stock`)];
        return { ...t, mostrar: id === 'T3' ? [...productos.map((p) => `${p}, con su precio`), ...base] : id === 'T6' ? [...base, ...sectores] : base, hecha: false };
      });
      return {
        id: 'F-DEMO', tienda: { nombre: 'Tienda Recoleta', pais: 'Argentina' }, tipo: 'semanal', codigo: '4821',
        limite: null, identificado: false, minutos: Number(q.get('minutos')) || 15, minutos_ultima: 20, max_video_seg: Number(q.get('max')) || 120,
        productos,
        tomas,
      };
    }
    return pedir(`/api/form?token=${encodeURIComponent(token)}`);
  },
  // Sube los videos de una toma a Google Drive en partes (vía /api/upload) y después registra la toma.
  // La evaluación con IA corre en el servidor después de responder: la tablet no la espera.
  // clips: [{ blob, segundos, mime }]
  async enviarToma({ token, toma, clips, onProgreso }) {
    const totalBytes = clips.reduce((s, c) => s + (c.blob?.size || 0), 0) || 1;
    if (DEMO) {
      for (let p = 0; p <= 100; p += 25) { onProgreso?.(p); await espera(250); }
      console.log(`[demo] toma ${toma} enviada con ${clips.length} video(s)`);
      return { ok: true, videos: clips.length, evaluacion: 'pendiente' };
    }
    let subidos = 0;
    const archivos = [];
    for (const [i, c] of clips.entries()) {
      const tipo = (c.mime || c.blob.type || 'video/webm').split(';')[0];
      const { ticket, parte } = await pedir('/api/upload', { method: 'POST', body: JSON.stringify({ accion: 'iniciar', token, toma, clip: clips.length > 1 ? i + 1 : 0, mime: tipo, size: c.blob.size }) });
      let archivo = null;
      for (let inicio = 0; inicio < c.blob.size; inicio += parte) {
        const trozo = c.blob.slice(inicio, Math.min(inicio + parte, c.blob.size));
        const datos = await aBase64(trozo);
        let r;
        for (let intento = 0; ; intento++) {
          try {
            r = await pedir('/api/upload', { method: 'POST', body: JSON.stringify({ accion: 'parte', ticket, inicio, total: c.blob.size, datos }) });
            break;
          } catch (e) {
            if (intento >= 2) throw e;
            await espera(1500 * (intento + 1));
          }
        }
        subidos += trozo.size;
        onProgreso?.(Math.min(100, Math.round((subidos / totalBytes) * 100)));
        if (r.completo) archivo = r.archivo;
      }
      if (!archivo) throw new Error(`El video ${i + 1} no terminó de subirse`);
      archivos.push({ ...archivo, segundos: c.segundos });
    }
    const mime = (clips[0].mime || 'video/webm').split(';')[0];
    return pedir('/api/form', { method: 'POST', body: JSON.stringify({ token, accion: 'toma', toma, archivos, mime }) });
  },
  // Pantalla de espera de la tablet de una tienda.
  async pendiente(clave) {
    if (DEMO) {
      await espera(400);
      return { tienda: { nombre: 'Tienda Recoleta' }, pendiente: { token: 'demo', tipo: 'semanal', estado: 'enviado', vence: new Date(Date.now() + 12 * 60000).toISOString() }, consultado: new Date().toISOString() };
    }
    return pedir(`/api/form?tienda=${encodeURIComponent(clave)}`);
  },
  // Paso de identificación: DNI + selfie (JPG en base64). Devuelve el formulario con el reloj ya corriendo.
  async identificar({ token, dni, selfie, form }) {
    if (DEMO) { await espera(600); return { ...form, identificado: true, limite: new Date(Date.now() + (form.minutos || 15) * 60000).toISOString() }; }
    return pedir('/api/form', { method: 'POST', body: JSON.stringify({ token, accion: 'identificar', dni, selfie }) });
  },
  async terminar(token) {
    if (DEMO) { await espera(500); return { ok: true }; }
    return pedir('/api/form', { method: 'POST', body: JSON.stringify({ token, accion: 'terminar' }) });
  },
  async cancelar(token, motivo) {
    if (DEMO) { await espera(500); return { ok: true }; }
    return pedir('/api/form', { method: 'POST', body: JSON.stringify({ token, accion: 'cancelar', motivo }) });
  },
};
