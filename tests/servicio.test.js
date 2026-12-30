// Prueba de punta a punta del servicio con un Sheet en memoria (sin Google, Slack ni Gemini reales).
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { SHEET_SCHEMA, PREGUNTAS, TIENDAS, TOMAS, USUARIOS, CONFIG_DEFAULT } from '../shared/catalog.js';
import { esNegativa } from '../shared/logic.js';

const db = {
  Config: Object.entries({ ...CONFIG_DEFAULT, envio_automatico: 'SI' }).map(([clave, valor]) => ({ clave, valor: String(valor) })),
  Tiendas: TIENDAS.slice(0, 3).map((t) => ({ ...t, activa: 'SI' })),
  Preguntas: PREGUNTAS.map((p) => ({ ...p, num: String(p.num) })),
  Tomas: TOMAS.map((t) => ({ ...t, segundos_min: String(t.segundos_min), solo: t.solo || '' })),
  Formularios: [], Evidencias: [], Respuestas: [], Usuarios: USUARIOS, Stock: [], Conteos: [],
};
const filas = (t) => db[t].map((o, i) => ({ ...Object.fromEntries(SHEET_SCHEMA[t].map((h) => [h, o[h] == null ? '' : typeof o[h] === 'object' ? JSON.stringify(o[h]) : String(o[h])])), _row: i + 2 }));

mock.module('../api/_lib/sheets.js', {
  namedExports: {
    leerTablas: async (n) => Object.fromEntries(n.map((t) => [t, filas(t)])),
    agregarFilas: async (t, objs) => { db[t].push(...objs.map((o) => ({ ...o }))); },
    actualizarFilas: async (t, cambios) => { for (const { _row, ...c } of cambios) Object.assign(db[t][_row - 2], c); },
    parseJson: (v, f) => { if (!v) return f; try { return JSON.parse(v); } catch { return f; } },
    configDesde: (fs, d) => { const c = { ...d }; for (const f of fs || []) c[f.clave] = f.valor; return c; },
    preguntasDesde: (fs) => fs.map((p) => ({ ...p, num: Number(p.num) })),
    tomasDesde: (fs) => fs.map((t) => ({ ...t, segundos_min: Number(t.segundos_min) })),
  },
});
const llamadasGemini = [];
const llamadasStock = [];
const llamadasDuraciones = [];
mock.module('../api/_lib/gemini.js', {
  namedExports: {
    contarStock: async (args) => {
      llamadasStock.push(args);
      return { contado: 3, etiquetas_leidas: 3, codigos: ['BEV-V3-NM'], etiqueta_coincide: true, reglas: args.reglas.map((r) => ({ id: r.id, cumple: 'Si', motivo: 'visto' })), motivo: '3 cajas juntas', confianza: 88, segundo: 2, video: 1 };
    },
    evaluarSectores: async ({ sectores }) => sectores.map((sector, i) => ({ sector, cartel: i ? 'No' : 'Si', posicion: i ? 'Sin definir' : 'Izquierda', corresponde: 'Si', motivo: 'visto', confianza: 90, segundo: i ? -1 : 4, video: 1 })),
    evaluarToma: async ({ videos, preguntas, duraciones }) => {
      llamadasDuraciones.push(duraciones);
      llamadasGemini.push({ videos: videos.length });
      return {
        respuestas: preguntas.map((p, i) => ({ pregunta: p.num, respuesta: p.tipo_respuesta === 'escala' ? (i === 0 ? 'Regular' : 'Buena') : (i === 0) === (String(p.positivo).toUpperCase() === 'SI') ? 'No' : 'Si', confianza: i === 1 ? 50 : 90, motivo: 'x', segundo: 3, video: videos.length })),
      };
    },
  },
});

mock.module('../api/_lib/drive.js', {
  namedExports: {
    descargar: async (id) => ({ bytes: new Uint8Array(String(id).startsWith('CAP') ? [0xff, 0xd8] : [1, 2, 3]), mime: 'video/webm' }),
    subirChico: async ({ nombre }) => { capturasSubidas.push(nombre); return `CAP${capturasSubidas.length}`; },
    hacerPublico: async (id) => { compartidos.add(id); return true; },
    linkPublico: (id) => `https://drive.google.com/file/d/${id}/view`,
  },
});
const capturasSubidas = [];
const compartidos = new Set();
mock.module('../api/_lib/captura.js', {
  namedExports: {
    extraerCuadro: async (bytes, seg) => Buffer.from(`jpg@${seg}`),
    videoDelMotivo: (m) => Number((String(m || '').match(/^Video (\d+):/) || [])[1] || 1),
  },
});

const archivosSlack = [];
mock.module('../api/_lib/slack.js', {
  namedExports: {
    avisarFormulario: async ({ canal }) => ({ ok: true, ts: `sim-${Date.now()}`, channel: canal }),
    recordar: async () => ({ ok: true }),
    actualizarAviso: async () => ({ ok: true }),
    enHilo: async () => ({ ok: true }),
    avisarAuditoria: async () => ({ ok: true }),
    subirArchivo: async (a) => { archivosSlack.push(a); return { ok: true }; },
  },
});
// JPG falso (encabezado válido) para la selfie.
const selfieB64 = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(3000, 7)]).toString('base64');

process.env.SLACK_BOT_TOKEN = 'xoxb-test';
process.env.SLACK_REPORTES_CHANNEL = 'C-REPORTES';
const s = await import('../api/_lib/servicio.js');
const ctxFresco = () => ({ config: Object.fromEntries(db.Config.map((c) => [c.clave, c.valor])), evidencias: db.Evidencias });
const admin = { email: 'facundoarce@biamex.com', rol: 'admin' };
const semanal = (i) => db.Formularios.filter((f) => f.tipo === 'semanal' && !f.origen_id)[i];

test('tick programa un semanal por tienda y no duplica', async () => {
  const lunes = new Date('2026-11-16T12:00:00Z');
  await s.tick('https://x', lunes);
  assert.equal(db.Formularios.filter((f) => f.tipo === 'semanal').length, 3);
  await s.tick('https://x', new Date(lunes.getTime() + 5 * 60000));
  assert.equal(db.Formularios.filter((f) => f.tipo === 'semanal').length, 3);
});

test('despacho, apertura, toma, cierre y puntaje', async () => {
  const f = semanal(0);
  f.programado_para = new Date(Date.now() - 60000).toISOString();
  await s.tick('https://x', new Date());
  assert.equal(f.estado, 'enviado');
  assert.ok(f.token && f.codigo && f.tomas.split(',').length === 4);
  const p = await s.abrir(f.token);
  assert.equal(f.estado, 'abierto');
  assert.equal(p.tomas.length, 4);
  // Antes del DNI y la selfie no corre el reloj ni se pueden subir videos.
  assert.equal(p.identificado, false);
  assert.equal(p.limite, null);
  await assert.rejects(() => s.registrarToma({ token: f.token, toma: p.tomas[0].id, archivo: { id: 'x' } }), /DNI y la selfie/);
  // El documento no tiene formato fijo (cada país tiene el suyo), pero no puede estar vacío.
  await assert.rejects(() => s.identificar({ token: f.token, dni: ' .- ', selfie: selfieB64 }), /número de documento/);
  await assert.rejects(() => s.identificar({ token: f.token, dni: '35123456', selfie: 'nada' }), /Falta la selfie/);
  const antesSelfie = Date.now();
  const pi = await s.identificar({ token: f.token, dni: '35.123.456', selfie: selfieB64 });
  assert.equal(pi.identificado, true);
  assert.equal(f.dni, '35123456');
  assert.ok(f.selfie_id && f.iniciado_at);
  assert.ok(capturasSubidas.at(-1).endsWith(`_${f.id}_selfie.jpg`));
  // Los minutos corren desde la selfie.
  const minutos = (Date.parse(pi.limite) - Date.parse(f.iniciado_at)) / 60000;
  assert.equal(minutos, Number(CONFIG_DEFAULT.ventana_completar_min));
  assert.ok(Date.parse(f.iniciado_at) >= antesSelfie - 5);
  // Repetirlo (recarga de la tablet) no cambia nada.
  const selfieId = f.selfie_id;
  await s.identificar({ token: f.token, dni: '99999999', selfie: selfieB64 });
  assert.equal(f.dni, '35123456');
  assert.equal(f.selfie_id, selfieId);
  assert.equal((await s.abrir(f.token)).identificado, true);
  const toma = p.tomas[0].id;
  // Registrar la toma no llama a la IA: responde enseguida.
  const r = await s.registrarToma({ token: f.token, toma, archivo: { id: 'drive123', link: 'https://drive/x' }, segundos: 30, mime: 'video/webm' });
  assert.equal(r.evaluacion, 'pendiente');
  assert.equal(llamadasGemini.length, 0);
  assert.equal(db.Respuestas.filter((x) => x.formulario_id === f.id).length, 0);
  assert.equal(db.Evidencias[0].archivo_id, 'drive123');
  assert.equal(db.Evidencias[0].evaluado_at, undefined);
  // La evaluación corre después (en Vercel, con waitUntil).
  const ev = await s.evaluarTomaPendiente(f.id, toma);
  assert.equal(ev.ok, true);
  // Sin código: la revisión depende solo de la confianza.
  assert.equal(db.Evidencias[0].codigo_ok, undefined);
  assert.ok(db.Evidencias[0].evaluado_at);
  const resp = db.Respuestas.filter((x) => x.formulario_id === f.id);
  assert.ok(resp.length > 0);
  assert.ok(resp.some((x) => x.revision === 'pendiente'));
  // Las incidencias con segundo quedan con su captura en Drive; las respuestas positivas no.
  const conCaptura = resp.filter((x) => x.captura);
  assert.ok(conCaptura.length > 0);
  const porNum = Object.fromEntries(db.Preguntas.map((q) => [Number(q.num), q]));
  for (const x of resp) assert.equal(!!x.captura, esNegativa(porNum[Number(x.pregunta)], x.respuesta), `captura de P${x.pregunta}`);
  assert.ok(capturasSubidas.some((n) => n.includes(`_${f.id}_${toma}_P`)));
  // El panel la pide: si ya existe la lee de Drive; si falta (respuestas viejas) la genera y la guarda.
  const ctxP = await s.cargar();
  assert.deepEqual([...(await s.capturaDeRespuesta(ctxP, conCaptura[0].id)).jpg], [0xff, 0xd8]);
  conCaptura[0].captura = '';
  const gen = await s.capturaDeRespuesta(await s.cargar(), conCaptura[0].id);
  assert.equal(String(gen.jpg), `jpg@${conCaptura[0].segundo}`);
  assert.ok(conCaptura[0].captura.startsWith('CAP'));
  const positiva = resp.find((x) => !x.captura);
  await assert.rejects(() => s.capturaDeRespuesta(ctxP, positiva.id), /no tiene captura/);
  // Una segunda llamada no duplica respuestas.
  assert.equal((await s.evaluarTomaPendiente(f.id, toma)).omitida, true);
  assert.equal(db.Respuestas.filter((x) => x.formulario_id === f.id).length, resp.length);
  await assert.rejects(() => s.registrarToma({ token: f.token, toma, archivo: { id: 'x', link: 'u' }, segundos: 30 }), /ya se cargó/);

  // Varios videos en una toma: se guardan todos y la IA los evalúa juntos en una sola llamada.
  const toma2 = p.tomas[1].id;
  await s.registrarToma({ token: f.token, toma: toma2, archivos: [{ id: 'v1', link: 'u1', segundos: 12 }, { id: 'v2', link: 'u2', segundos: 40 }] });
  const evs2 = db.Evidencias.filter((e) => e.formulario_id === f.id && e.toma === toma2);
  assert.deepEqual(evs2.map((e) => [e.archivo_id, e.segundos]), [['v1', 12], ['v2', 40]]);
  const antes = llamadasGemini.length;
  await s.evaluarTomaPendiente(f.id, toma2);
  assert.equal(llamadasGemini.length, antes + 1);
  assert.equal(llamadasGemini.at(-1).videos, 2);
  assert.ok(evs2.every((e) => e.evaluado_at));
  assert.deepEqual(llamadasDuraciones.at(-1), [12, 40]);
  assert.ok(db.Respuestas.some((x) => x.formulario_id === f.id && String(x.motivo).startsWith('Video 2:')));
  await assert.rejects(() => s.registrarToma({ token: f.token, toma: p.tomas[2].id, archivos: [] }), /Falta el video/);

  // Con 2 de 4 tomas hechas el límite sigue en 15 minutos; con 3 de 4 (queda solo la última) pasa a 20.
  const minutosLimite = () => (s.limiteDe(ctxFresco(), f) - Date.parse(f.iniciado_at)) / 60000;
  assert.equal(minutosLimite(), Number(CONFIG_DEFAULT.ventana_completar_min));
  const r3 = await s.registrarToma({ token: f.token, toma: p.tomas[2].id, archivos: [{ id: 'v3', link: 'u3', segundos: 9 }] });
  assert.equal((Date.parse(r3.limite) - Date.parse(f.iniciado_at)) / 60000, Number(CONFIG_DEFAULT.ventana_ultima_toma_min));
  assert.equal(minutosLimite(), 20);
  await s.evaluarTomaPendiente(f.id, p.tomas[2].id);

  await s.terminar(f.token);
  assert.equal(f.estado, 'completado');
  assert.equal(f.token, '');
  await assert.rejects(() => s.abrir(f.token), /no es válido/);
  // Quedó sin la última toma: se registra para la alerta del panel.
  assert.equal(f.tomas_faltantes, p.tomas[3].id);

  // Reporte: como la IA ya evaluó todo, sale el PDF al canal de reportes una sola vez.
  const [r1, r2] = await Promise.all([s.enviarReporteSiCorresponde(f.id), s.enviarReporteSiCorresponde(f.id)]);
  assert.equal([r1, r2].filter((x) => x.enviado).length, 1);
  assert.equal(archivosSlack.length, 1);
  const tienda = db.Tiendas.find((t) => t.id === f.tienda_id);
  assert.equal(archivosSlack[0].titulo, `Resultado de auditoría - ${tienda.nombre}`);
  assert.equal(archivosSlack[0].bytes.subarray(0, 4).toString(), '%PDF');
  assert.equal(archivosSlack[0].canal, 'C-REPORTES');
  // Los videos de las tomas quedan compartidos con link y el PDF tiene los links.
  assert.ok(compartidos.has('drive123') && compartidos.has('v1') && compartidos.has('v2'));
  assert.ok(archivosSlack[0].bytes.toString('latin1').includes('https://drive.google.com/file/d/v2/view'));
  assert.ok(archivosSlack[0].nombre.endsWith('.pdf'));
  assert.ok(!String(f.reporte_at).startsWith('enviando') && Date.parse(f.reporte_at));
  assert.equal((await s.enviarReporteSiCorresponde(f.id)).enviado, false);
  // Los datos del PDF tienen el DNI y las tomas con sus respuestas.
  const datos = await s.armarDatosReporte(await s.cargar(), f, { imagenes: false });
  assert.equal(datos.dni, '35123456');
  assert.equal(datos.tomas.length, 4);
  assert.ok(datos.tomas[0].filas.length > 0);
  assert.deepEqual(datos.tomas[1].videos.map((v) => v.texto), ['Video 1 (12s)', 'Video 2 (40s)']);
  assert.ok(datos.tomas.some((t) => !t.filas.length && t.resumen.startsWith('No se grabó')));
});

test('el reporte espera a que la IA termine y no sale para formularios sin selfie', async () => {
  const base = { tienda_id: db.Tiendas[0].id, tipo: 'semanal', estado: 'completado', tomas: 'T1', programado_para: new Date().toISOString(), completado_at: new Date().toISOString() };
  db.Formularios.push({ ...base, id: 'F-viejo' }); // anterior al DNI y la selfie
  db.Formularios.push({ ...base, id: 'F-espera', dni: '30111222', iniciado_at: new Date().toISOString() });
  db.Evidencias.push({ id: 'E-espera', formulario_id: 'F-espera', toma: 'T1', archivo_id: 'zz', creado_at: new Date().toISOString() });
  const antes = archivosSlack.length;
  // Mientras la IA no terminó, espera.
  assert.equal((await s.enviarReporteSiCorresponde('F-espera')).esperando, true);
  // Sin Slack configurado no sale ni se marca.
  const token = process.env.SLACK_BOT_TOKEN;
  delete process.env.SLACK_BOT_TOKEN;
  await s.evaluarTomaPendiente('F-espera', 'T1');
  assert.equal(archivosSlack.length, antes);
  assert.equal(db.Formularios.find((x) => x.id === 'F-espera').reporte_at, undefined);
  process.env.SLACK_BOT_TOKEN = token;
  assert.equal((await s.enviarReporteSiCorresponde('F-viejo')).enviado, false);
  // Ya evaluada: sale al llamarlo (o en la próxima corrida de la tarea programada).
  assert.equal((await s.enviarReporteSiCorresponde('F-espera')).enviado, true);
  assert.equal(archivosSlack.length, antes + 1);
  assert.ok(db.Formularios.find((x) => x.id === 'F-espera').reporte_at);
});

test('abierto sin DNI ni selfie: vence pasada la ventana de apertura', async () => {
  const hace = (m) => new Date(Date.now() - m * 60000).toISOString();
  db.Formularios.push({ id: 'F-sinid', tienda_id: db.Tiendas[0].id, tipo: 'semanal', estado: 'abierto', token: 'tok-sinid', programado_para: hace(25), enviado_at: hace(25), abierto_at: hace(20), tomas: 'T1,T2', codigo: '1234' });
  await assert.rejects(() => s.identificar({ token: 'tok-sinid', dni: '30111222', selfie: selfieB64 }), /terminó/);
  const r = await s.tick('https://x', new Date());
  assert.ok(r.acciones.includes('Vencido sin identificar F-sinid'));
  assert.equal(db.Formularios.find((x) => x.id === 'F-sinid').estado, 'vencido');
});

test('pantalla de espera de la tablet', async () => {
  db.Tiendas.forEach((t, i) => { t.clave = `clave${i}`; });
  const f = semanal(1);
  f.programado_para = new Date(Date.now() - 60000).toISOString();
  await s.tick('https://x', new Date());
  const tienda = db.Tiendas.find((t) => t.id === f.tienda_id);
  const r = await s.pendienteDeTienda(tienda.clave);
  assert.equal(r.pendiente.token, f.token);
  await assert.rejects(() => s.pendienteDeTienda('nada'), /inválido/);
});

test('cancelar y reenviar hasta 2 veces con tomas distintas', async () => {
  const f = semanal(1);
  const tomas1 = f.tomas.split(',');
  await s.cancelar(f.token, 'Entró un cliente');
  assert.equal(f.estado, 'cancelado');

  let ctx = await s.cargar();
  await s.reenviar(ctx, f.id, admin, 'ahora', 'https://x');
  const r1 = db.Formularios.find((x) => x.origen_id === f.id && Number(x.reenvio_n) === 1);
  assert.equal(r1.estado, 'enviado');
  const solapadas = r1.tomas.split(',').filter((t) => tomas1.includes(t));
  assert.equal(solapadas.length, 0, `reenvío repite tomas: ${solapadas}`);

  ctx = await s.cargar();
  await assert.rejects(() => s.reenviar(ctx, f.id, admin, 'ahora', 'https://x'), /Solo se reenvían|activo/);

  await s.cancelar(r1.token, 'Entró un cliente');
  ctx = await s.cargar();
  await s.reenviar(ctx, r1.id, admin, 'franja', 'https://x');
  const r2 = db.Formularios.find((x) => x.origen_id === f.id && Number(x.reenvio_n) === 2);
  assert.equal(r2.estado, 'programado');

  r2.estado = 'vencido';
  ctx = await s.cargar();
  await assert.rejects(() => s.reenviar(ctx, r2.id, admin, 'ahora', 'https://x'), /2 reenvíos/);
});

test('vencido sin abrir a los 15 minutos', async () => {
  const f = semanal(2);
  f.programado_para = new Date(Date.now() - 60000).toISOString();
  await s.tick('https://x', new Date());
  assert.equal(f.estado, 'enviado');
  await s.tick('https://x', new Date(Date.now() + 11 * 60000));
  assert.ok(f.recordado_at);
  await s.tick('https://x', new Date(Date.now() + 16 * 60000));
  assert.equal(f.estado, 'vencido');
});

test('reevaluar tomas que quedaron con error', async () => {
  const f = semanal(0);
  const toma = String(f.tomas).split(',')[1];
  db.Evidencias.push({ id: 'E-err', formulario_id: f.id, toma, archivo_id: 'drive999', url: 'https://drive/y', error: 'Gemini caído' });
  const antes = db.Respuestas.length;
  const ctx = await s.cargar();
  const r = await s.reevaluar(ctx, f.id);
  assert.equal(r.evaluadas, 1);
  assert.ok(db.Respuestas.length > antes);
  assert.equal(db.Evidencias.find((e) => e.id === 'E-err').error, '');
  await assert.rejects(async () => s.reevaluar(await s.cargar(), f.id), /No hay tomas/);
});

test('la tarea programada evalúa las tomas que quedaron sin evaluar', async () => {
  const f = semanal(0);
  const toma = String(f.tomas).split(',')[3];
  const hace10 = new Date(Date.now() - 10 * 60000).toISOString();
  db.Evidencias.push({ id: 'E-colg1', formulario_id: f.id, toma, archivo_id: 'c1', url: 'u', creado_at: hace10 });
  db.Evidencias.push({ id: 'E-colg2', formulario_id: f.id, toma, archivo_id: 'c2', url: 'u', creado_at: hace10 });
  // Una recién subida no se toca: la está evaluando el envío de la tablet.
  db.Evidencias.push({ id: 'E-nueva', formulario_id: f.id, toma: 'TX', archivo_id: 'c3', url: 'u', creado_at: new Date().toISOString() });
  const r = await s.tick('https://x', new Date());
  assert.ok(r.acciones.some((a) => a.startsWith('Evaluación IA') && a.includes(toma) && a.includes('OK')));
  assert.equal(llamadasGemini.at(-1).videos, 2);
  assert.ok(db.Evidencias.find((e) => e.id === 'E-colg2').evaluado_at);
  assert.equal(db.Evidencias.find((e) => e.id === 'E-nueva').evaluado_at, undefined);
  db.Evidencias.splice(db.Evidencias.findIndex((e) => e.id === 'E-nueva'), 1);
});

test('la tarea programada reintenta sola las tomas con error', async () => {
  const f = semanal(0);
  const toma = String(f.tomas).split(',')[2];
  db.Evidencias.push({ id: 'E-auto', formulario_id: f.id, toma, archivo_id: 'drive777', url: 'https://drive/z', error: '[2] Gemini: high demand' });
  db.Evidencias.push({ id: 'E-agotada', formulario_id: f.id, toma: 'TX', archivo_id: 'drive778', url: 'u', error: '[6] Gemini: high demand' });
  const r = await s.tick('https://x', new Date());
  assert.ok(r.acciones.some((a) => a.includes('Reintento IA') && a.includes('OK')));
  assert.equal(db.Evidencias.find((e) => e.id === 'E-auto').error, '');
  assert.equal(db.Evidencias.find((e) => e.id === 'E-agotada').error, '[6] Gemini: high demand');
});

test('reporte manual desde el panel, también para formularios anteriores a la selfie', async () => {
  const antes = archivosSlack.length;
  await assert.rejects(async () => s.enviarReporteManual(await s.cargar(), 'F-sinid', admin), /completados/);
  const r = await s.enviarReporteManual(await s.cargar(), 'F-viejo', admin);
  assert.equal(r.ok, true);
  assert.equal(archivosSlack.length, antes + 1);
  assert.equal(archivosSlack.at(-1).canal, 'C-REPORTES');
  assert.ok(db.Formularios.find((x) => x.id === 'F-viejo').reporte_at);
});


test('cierre por tiempo: el fin es cuando se terminó el tiempo, no cuando corrió la tarea', async () => {
  const hace = (m) => new Date(Date.now() - m * 60000).toISOString();
  db.Formularios.push({ id: 'F-tarde', tienda_id: db.Tiendas[0].id, tipo: 'semanal', estado: 'abierto', token: 'tok-tarde', programado_para: hace(3000), enviado_at: hace(3000), abierto_at: hace(2990), iniciado_at: hace(2985), tomas: 'T1,T2,T4,T5', codigo: '1' });
  await s.tick('https://x', new Date());
  const f = db.Formularios.find((x) => x.id === 'F-tarde');
  assert.equal(f.estado, 'completado');
  assert.equal((Date.parse(f.completado_at) - Date.parse(f.iniciado_at)) / 60000, Number(CONFIG_DEFAULT.ventana_completar_min));
  assert.equal(f.tomas_faltantes, 'T1,T2,T4,T5');
});

test('reenviar pendientes: manda solo las tomas que faltaron y una sola vez', async () => {
  const f = db.Formularios.find((x) => x.estado === 'completado' && x.tomas_faltantes);
  assert.ok(f, 'hay un formulario incompleto del test de flujo');
  const r = await s.reenviarPendientes(await s.cargar(), f.id, admin, 'https://x');
  const nuevo = db.Formularios.find((x) => x.id === r.id);
  assert.equal(nuevo.tomas, f.tomas_faltantes);
  assert.equal(nuevo.motivo_envio, 'pendientes');
  assert.equal(nuevo.origen_id, f.id);
  assert.equal(nuevo.estado, 'enviado');
  assert.ok(nuevo.token);
  assert.equal(Number(nuevo.reenvio_n || 0), 0, 'no cuenta como reenvío');
  await assert.rejects(async () => s.reenviarPendientes(await s.cargar(), f.id, admin, 'https://x'), /ya se reenviaron/);
  const completo = db.Formularios.find((x) => x.estado === 'completado' && !x.tomas_faltantes && x.tomas);
  if (completo) await assert.rejects(async () => s.reenviarPendientes(await s.cargar(), completo.id, admin, 'https://x'), /no tiene tomas pendientes/);
});

test('las preguntas de un producto puntual solo aplican si ese producto salió sorteado', () => {
  const p108 = { num: 108, producto: 'butaca para auto' };
  assert.equal(s.aplicaAProductos(p108, ['la bañera exhibida más cerca del espejo', 'la cuna exhibida en la tarima principal']), false);
  assert.equal(s.aplicaAProductos(p108, ['La butaca para auto exhibida más cerca de la caja']), true);
  assert.equal(s.aplicaAProductos({ num: 44 }, []), true);
});

test('la lista de lo que hay que mostrar en T3 incluye los productos sorteados', () => {
  const t3 = { id: 'T3', mostrar: 'Cartel de precio de cada producto' };
  const l = s.listaMostrar(t3, { productos: JSON.stringify(['la cuna exhibida más cerca del espejo']) });
  assert.deepEqual(l, ['La cuna exhibida más cerca del espejo, con su precio', 'Cartel de precio de cada producto']);
});

test('con envio_automatico en NO la tarea programada no programa formularios', async () => {
  const fila = db.Config.find((c) => c.clave === 'envio_automatico');
  fila.valor = 'NO';
  const antes = db.Formularios.length;
  const r = await s.tick('https://x', new Date());
  assert.ok(!r.acciones.some((a) => a.startsWith('Programado')));
  assert.equal(db.Formularios.filter((x) => x.estado === 'programado').length >= 0, true);
  assert.equal(db.Formularios.length, antes);
  fila.valor = 'SI';
});

test('depósito: se piden 3 o 4 sectores y rotan para que en dos auditorías se vean todos', async () => {
  const { elegirSectores, mulberry32 } = await import('../shared/logic.js');
  const { SECTORES_DEPOSITO } = await import('../shared/catalog.js');
  assert.equal(SECTORES_DEPOSITO.length, 7);
  for (let seed = 1; seed <= 200; seed++) {
    const rng = mulberry32(seed);
    const a = elegirSectores({ sectores: SECTORES_DEPOSITO, rng });
    const b = elegirSectores({ sectores: SECTORES_DEPOSITO, historial: [a], rng });
    assert.ok(a.length === 3 || a.length === 4);
    assert.ok(b.length === 3 || b.length === 4);
    // Lo de la segunda sale primero de lo que no se mostró en la primera.
    const nuevos = SECTORES_DEPOSITO.filter((x) => !a.includes(x));
    assert.ok(b.filter((x) => nuevos.includes(x)).length === Math.min(b.length, nuevos.length));
    if (a.length + b.length >= 7) assert.equal(new Set([...a, ...b]).size, 7);
    // La tercera arranca por lo que hace más tiempo que no se pide.
    const c = elegirSectores({ sectores: SECTORES_DEPOSITO, historial: [b, a], rng });
    const nunca = SECTORES_DEPOSITO.filter((x) => !a.includes(x) && !b.includes(x));
    const soloA = a.filter((x) => !b.includes(x));
    assert.equal(c.filter((x) => nunca.includes(x)).length, Math.min(c.length, nunca.length));
    assert.equal(c.filter((x) => soloA.includes(x)).length, Math.min(c.length - Math.min(c.length, nunca.length), soloA.length));
  }
});

test('T6 muestra solo los carteles de los sectores pedidos y el criterio de la 132 los nombra', () => {
  const t6 = { id: 'T6', mostrar: 'Escaleras; Sector de insumos' };
  const l = s.listaMostrar(t6, { sectores: JSON.stringify(['Outlet', 'Scrap', 'Reservas']) });
  assert.deepEqual(l.slice(0, 5), ['Escaleras', 'Sector de insumos', 'Sector "Outlet": su cartel de cerca y lo que hay en el sector', 'Sector "Scrap": su cartel de cerca y lo que hay en el sector', 'Sector "Reservas": su cartel de cerca y lo que hay en el sector']);
  const l2 = s.listaMostrar(t6, { sectores: JSON.stringify(['Outlet']), sectores_stock: JSON.stringify(['Cunas', 'Porteo', 'Lactancia']) });
  assert.deepEqual(l2.slice(3), ['Sector de Cunas del stock: su cartel y los productos que hay', 'Sector de Porteo del stock: su cartel y los productos que hay', 'Sector de Lactancia del stock: su cartel y los productos que hay']);
  assert.ok(PREGUNTAS.find((p) => p.num === 131).criterio.includes('{sectores_stock}'));
  const p201 = PREGUNTAS.find((p) => p.num === 201);
  assert.equal(p201.toma, 'T9');
  assert.match(p201.criterio, /No se mostró debajo del pallet/);
  // Formularios de antes de la rotación: se piden todos.
  assert.equal(s.listaMostrar(t6, {}).length, 2 + 7 + 10);
  const p132 = PREGUNTAS.find((p) => p.num === 132);
  assert.ok(p132.criterio.includes('{sectores}'));
  assert.ok(!/Reintegros/.test(p132.texto));
});

test('al despachar con T6 se guardan los sectores, evitando los del envío anterior', async () => {
  const ctx = await s.cargar();
  const tienda = { ...ctx.tiendas[0], pais: 'Argentina' };
  let hechos = 0;
  for (let i = 0; i < 40 && hechos < 5; i++) {
    const previo = { id: `F-prev${i}`, tienda_id: tienda.id, tipo: 'semanal', enviado_at: '2026-12-01T10:00:00Z', tomas: 'T1', sectores: JSON.stringify(['Outlet', 'Scrap', 'Reservas', 'Devoluciones']) };
    const f = { id: `F-sect${i}`, tienda_id: tienda.id, tipo: 'semanal', reenvio_n: 0 };
    const c = { ...ctx, tiendas: [tienda], formularios: [previo, f] };
    await s.despachar(c, f, 'https://x');
    if (!f.tomas.includes('T6')) continue;
    hechos++;
    assert.ok(f.sectores.length === 3 || f.sectores.length === 4);
    assert.ok(['Esperando partes', 'Vendidos a retirar', 'Zona de control y descarga'].every((x) => f.sectores.includes(x)));
    assert.equal(f.sectores_stock.length, 3);
    assert.equal(f.sectores.includes('Partes'), false, 'Partes solo en LATAM');
  }
  assert.ok(hechos > 0, 'salió T6 en algún despacho');
});

test('Partes solo para tiendas fuera de Argentina', async () => {
  const { sectoresDeTienda } = await import('../shared/catalog.js');
  assert.equal(sectoresDeTienda({ pais: 'Argentina' }).includes('Partes'), false);
  assert.equal(sectoresDeTienda({ pais: 'Paraguay' }).includes('Partes'), true);
  assert.equal(sectoresDeTienda({ pais: 'Paraguay' }).length, 8);
});

test('ajustes del 18/12: preguntas fuera, Equipo de cuerpo entero y concordancia de los productos', async () => {
  for (const n of [20, 51, 124, 126, 157]) assert.equal(PREGUNTAS.find((p) => p.num === n).tratamiento, 'excluida', `${n} fuera`);
  assert.match(TOMAS.find((t) => t.id === 'T5').mostrar, /cuerpo entero/);
  assert.match(PREGUNTAS.find((p) => p.num === 50).criterio, /un solo precio/);
  const { elegirProductos } = await import('../shared/logic.js');
  const r = elegirProductos({ productos: ['la mochila'], ubicaciones: ['más alejado de la vidriera'], n: 1 });
  assert.equal(r[0], 'La mochila exhibida más alejada de la vidriera');
});

test('control de stock: SKUs y cantidad del panel, sectores con la posición del cartel, alerta y PDF', async () => {
  const tienda = db.Tiendas[0];
  const { crearControlStock } = await import('../api/_lib/stock.js');
  const crear = async (o) => crearControlStock(await s.cargar(), tienda.id, admin, 'https://x', o);
  const p1 = { sku: 'BEV-V3-NM', nombre: 'Cochecito Beverly V3 Negro melange', cantidad: '7351' };
  await assert.rejects(() => crear({ productos: [] }), /al menos un SKU/);
  await assert.rejects(() => crear({ productos: [{ ...p1, cantidad: '' }] }), /número entero/);
  await assert.rejects(() => crear({ productos: [{ ...p1, cantidad: '2,5' }] }), /número entero/);
  await assert.rejects(() => crear({ productos: [p1, { ...p1, sku: 'bev-v3-nm' }] }), /repetido/);
  await assert.rejects(() => crear({ productos: ['A', 'B', 'C', 'D'].map((sku) => ({ sku, cantidad: 1 })) }), /hasta 3/);
  await assert.rejects(() => crear({ productos: [p1], sectoresProducto: ['Inventado'] }), /no existe/);

  await assert.rejects(() => crear({ productos: [{ ...p1, almacen: 'XX' }] }), /no existe/);
  const r = await crear({ productos: [{ ...p1, almacen: 'O' }, { sku: 'BUT-X1', nombre: '', cantidad: 3 }, { sku: '', nombre: '', cantidad: '' }], sectoresProducto: ['Cochecitos', 'Butacas'], sectoresEstado: ['Outlet'] });
  assert.equal(r.productos, 2);
  assert.match(r.link, /^https:\/\/x\/conteo\//, 'link propio del control de stock');
  await assert.rejects(() => crear({ productos: [p1] }), /en curso/);
  const f = db.Formularios.find((x) => x.id === r.id);
  const partes = db.Conteos.filter((c) => c.formulario_id === f.id);
  assert.deepEqual(partes.map((c) => c.clase), ['sectores_producto', 'sectores_estado', 'conteo', 'conteo']);

  const p = await s.abrir(f.token);
  assert.equal(p.tomas.length, 4);
  assert.match(p.tomas[0].mostrar[0], /^Butacas, en el depósito: el cartel/);
  assert.match(p.tomas[2].instruccion, /^Contame el SKU BEV-V3-NM - Cochecito Beverly V3 Negro melange, la cantidad que haya en el almacén de \*\*Outlet\*\*\./);
  assert.equal(p.tomas[3].nombre, 'SKU BUT-X1', 'sin nombre se muestra el SKU');
  const ident = await s.identificar({ token: f.token, dni: '30111222', selfie: selfieB64 });
  assert.ok(!JSON.stringify([p, ident]).includes('7351'), 'la cantidad esperada no llega a la tablet');

  for (const c of partes.slice(0, 3)) {
    await s.registrarToma({ token: f.token, toma: c.id, archivos: [{ id: `v-${c.id}`, segundos: 30 }] });
    assert.equal((await s.evaluarTomaPendiente(f.id, c.id)).ok, true);
  }
  const [porProducto, , conteo] = partes.map((x) => db.Conteos.find((c) => c.id === x.id));
  assert.equal(porProducto.detalle.sectores[0].posicion, 'Izquierda');
  assert.match(porProducto.detalle.sectores[0].captura, /^CAP/);
  assert.equal(porProducto.detalle.sectores[1].captura, '', 'sin segundo no hay captura');
  assert.equal(Number(conteo.diferencia), 3 - 7351);
  assert.equal(conteo.detalle.almacen, 'O', 'la evaluación no pierde el almacén');

  const antes = llamadasStock.length;
  await assert.rejects(async () => s.reevaluar(await s.cargar(), f.id), /No hay tomas con error/);
  assert.equal((await s.reevaluar(await s.cargar(), f.id, conteo.id)).evaluadas, 1, 'una parte se puede reevaluar aunque ya tenga resultado');
  assert.equal(llamadasStock.length, antes + 1);

  await s.terminar(f.token);
  assert.equal(f.tomas_faltantes, partes[3].id);
  assert.equal(f.cruce_camaras, 'NO');
  await assert.rejects(async () => s.reenviarPendientes(await s.cargar(), f.id, admin, 'https://x'), /se vuelve a enviar desde Control de stock/);
  const { pdf, titulo, resumen } = await s.pdfDeFormulario(await s.cargar(), f.id);
  assert.equal(titulo, `Control de stock - ${tienda.nombre}`);
  assert.ok(pdf.length > 1000);
  assert.match(resumen, /alertas/);
  assert.match(resumen, /Faltan 7348 · esperadas 7351, contadas 3/);
  assert.match(resumen, /Almacén: Outlet: Faltan/);
  assert.match(resumen, /SKU BUT-X1: sin contar/);
  assert.match(resumen, /Sectores a corregir: 1 de 3/);
  const ds = s.dataset(await s.cargar());
  assert.equal(ds.conteos.find((c) => c.id === partes[0].id).detalle.sectores.length, 2);
});

test('control de stock: vencido no bloquea, se vuelve a enviar y se cancela desde el panel', async () => {
  const tienda = db.Tiendas[1];
  const { crearControlStock } = await import('../api/_lib/stock.js');
  const pedido = { productos: [{ sku: 'BT016', nombre: 'Dublin', cantidad: 6, almacen: 'O' }, { sku: 'BT016', nombre: 'Dublin', cantidad: 2, almacen: 'SD' }], sectoresProducto: ['Cunas'], sectoresEstado: ['Reservas'] };
  const a = await crearControlStock(await s.cargar(), tienda.id, admin, 'https://x', pedido);
  const fa = db.Formularios.find((x) => x.id === a.id);
  const min = (n) => new Date(Date.now() - n * 60000).toISOString();

  fa.enviado_at = min(10);
  await s.cerrarVencidos(await s.cargar());
  assert.equal(fa.estado, 'enviado', 'todavía tiene tiempo');
  await assert.rejects(async () => s.reenviarControl(await s.cargar(), a.id, admin, 'https://x'), /cancelado o vencido/);

  fa.enviado_at = min(16);
  const ctx = await s.cargar();
  assert.deepEqual((await s.cerrarVencidos(ctx)).acciones, [`Vencido ${a.id}`]);
  assert.deepEqual([fa.estado, fa.token], ['vencido', '']);
  const b = await s.reenviarControl(ctx, a.id, admin, 'https://x');
  const fb = db.Formularios.find((x) => x.id === b.id);
  const partes = db.Conteos.filter((c) => c.formulario_id === b.id);
  assert.deepEqual(partes.map((c) => c.clase), ['sectores_producto', 'sectores_estado', 'conteo', 'conteo']);
  assert.deepEqual(partes.slice(2).map((c) => c.detalle.almacen), ['O', 'SD'], 'se vuelve a enviar con los mismos almacenes');
  assert.deepEqual([partes[2].sku, partes[2].producto, partes[2].stock_sistema, partes[2].contado], ['BT016', 'Dublin', 6, undefined]);

  await assert.rejects(async () => crearControlStock(await s.cargar(), tienda.id, admin, 'https://x', pedido), /en curso/);
  const token = fb.token;
  await s.cancelarControl(await s.cargar(), b.id, admin);
  assert.equal(fb.estado, 'cancelado');
  await assert.rejects(() => s.abrir(token), /no es válido/);
  await assert.rejects(async () => s.cancelarControl(await s.cargar(), b.id, admin), /ya no está en curso/);

  // Se abrió, se identificaron y lo dejaron por la mitad: se cierra con lo grabado y tampoco bloquea.
  const c = await crearControlStock(await s.cargar(), tienda.id, admin, 'https://x', pedido);
  const fc = db.Formularios.find((x) => x.id === c.id);
  Object.assign(fc, { estado: 'abierto', abierto_at: min(45), iniciado_at: min(40) });
  assert.deepEqual((await s.cerrarVencidos(await s.cargar())).cerrados, [c.id]);
  assert.equal(fc.estado, 'completado');
});
