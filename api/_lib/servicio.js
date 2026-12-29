// Servicio central: programación, envío, apertura, tomas, cierre, cancelación y reenvío de formularios.
import { CONFIG_DEFAULT, PRODUCTOS_T3, UBICACIONES_T3, SECTORES_DEPOSITO, SECTORES_STOCK, sectoresDeTienda, MODULOS } from '../../shared/catalog.js';
import {
  elegirTomas, elegirProductos, elegirSectores, programarSemana, proximaFranja, partesLocales, lunesDe, sumarDias,
  randomToken, randomCode, vencioSinAbrir, esNegativa, calcularPuntaje, pct, aplicaATienda, norm, NO_RELEVABLE,
} from '../../shared/logic.js';
import { leerTablas, agregarFilas, actualizarFilas, parseJson, configDesde, preguntasDesde, tomasDesde } from './sheets.js';
import * as slack from './slack.js';
import { evaluarToma } from './gemini.js';
import { descargar, subirChico, hacerPublico, linkPublico } from './drive.js';
import { extraerCuadro, videoDelMotivo } from './captura.js';
import { generarPdf } from './reporte.js';
import { error } from './http.js';
import { esStock, crearControlStock, partesDe, tomasStock, evaluarParte, datosReporteStock } from './stock.js';

const TABLAS = ['Config', 'Tiendas', 'Preguntas', 'Tomas', 'Formularios', 'Evidencias', 'Respuestas', 'Usuarios', 'Conteos'];

export async function cargar(tablas = TABLAS) {
  const t = await leerTablas(tablas);
  return {
    config: configDesde(t.Config, CONFIG_DEFAULT),
    tiendas: (t.Tiendas || []).filter((x) => String(x.activa).toUpperCase() !== 'NO'),
    preguntas: preguntasDesde(t.Preguntas || []),
    tomas: tomasDesde(t.Tomas || []),
    formularios: t.Formularios || [],
    evidencias: t.Evidencias || [],
    respuestas: t.Respuestas || [],
    usuarios: t.Usuarios || [],
    conteos: t.Conteos || [],
  };
}

const nuevoId = (pref) => `${pref}-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomToken(5)}`;
const iso = (d) => (d instanceof Date ? d : new Date(d)).toISOString();

function tiendaDe(ctx, id) {
  const t = ctx.tiendas.find((x) => x.id === id);
  if (!t) throw error(404, `Tienda ${id} no encontrada`);
  return t;
}

/* ---------------- Armado de formularios ---------------- */

// Incumplimiento ponderado de una tienda por toma en los últimos 90 días.
function fallasPorToma(ctx, tiendaId) {
  const desde = Date.now() - 90 * 86400000;
  const porNum = Object.fromEntries(ctx.preguntas.map((p) => [p.num, p]));
  const acc = {};
  for (const r of ctx.respuestas) {
    if (r.tienda_id !== tiendaId || Date.parse(r.fecha) < desde) continue;
    const p = porNum[Number(r.pregunta)];
    if (!p?.toma) continue;
    const a = (acc[p.toma] ||= { n: 0, f: 0 });
    a.n += 1;
    if (esNegativa(p, r.respuesta_final || r.respuesta)) a.f += 1;
  }
  return Object.fromEntries(Object.entries(acc).map(([k, v]) => [k, v.n ? v.f / v.n : 0]));
}

function tomasUsadasEnMes(ctx, tiendaId, mes) {
  return ctx.formularios
    .filter((f) => f.tienda_id === tiendaId && String(f.enviado_at).slice(0, 7) === mes && f.estado === 'completado')
    .flatMap((f) => String(f.tomas).split(',').filter(Boolean));
}

// Cadena de un formulario: el original y sus reenvíos.
export function cadena(ctx, form) {
  const raiz = form.origen_id || form.id;
  return ctx.formularios.filter((f) => f.id === raiz || f.origen_id === raiz);
}

export function nuevoFormulario({ tienda, tipo, cuando, origen = null, reenvioN = 0, reenviadoPor = '', tomas = '', productos = '', motivoEnvio = '', sectores = '', sectoresStock = '' }) {
  return {
    tomas,
    productos,
    sectores,
    sectores_stock: sectoresStock,
    motivo_envio: motivoEnvio,
    id: nuevoId('F'),
    token: '',
    tienda_id: tienda.id,
    tipo,
    estado: 'programado',
    programado_para: iso(cuando),
    origen_id: origen ? (origen.origen_id || origen.id) : '',
    reenvio_n: reenvioN,
    reenviado_por: reenviadoPor,
  };
}

// Al despachar se eligen tomas, productos, token y código: hasta ese momento nadie los conoce.
export async function despachar(ctx, form, baseUrl) {
  const tienda = tiendaDe(ctx, form.tienda_id);
  const ahora = new Date();
  let tomas;
  let productos = [];
  let sectores = [];
  let sectoresStock = [];
  if (form.motivo_envio === 'pendientes' && form.tomas) {
    // Reenvío de las tomas que faltaron: van las mismas (y los mismos productos y sectores si faltan T3 o T6).
    tomas = tomasDe(form);
    productos = parseJson(form.productos, []);
    sectores = parseJson(form.sectores, []);
    sectoresStock = parseJson(form.sectores_stock, []);
  } else if (form.tipo === 'mensual') {
    tomas = ctx.tomas.filter((t) => t.tipo === 'mensual' && (!t.solo || t.solo === tienda.tipo)).map((t) => t.id);
  } else {
    const previas = form.origen_id ? cadena(ctx, form).filter((f) => f.id !== form.id) : [];
    const excluir = previas.flatMap((f) => String(f.tomas).split(',').filter(Boolean));
    // Para que no se repita lo mismo de un envío a otro: los últimos formularios semanales de la tienda.
    const recientes = ctx.formularios
      .filter((f) => f.id !== form.id && f.tienda_id === tienda.id && f.tipo === 'semanal' && f.enviado_at)
      .sort((a, b) => String(b.enviado_at).localeCompare(String(a.enviado_at)))
      .slice(0, 2);
    const prodDe = (fs) => fs.flatMap((f) => parseJson(f.productos, [])).map((s) => PRODUCTOS_T3.find((p) => String(s).toLowerCase().includes(p))).filter(Boolean);
    const excluirProd = [...new Set([...prodDe(previas), ...prodDe(recientes.slice(0, 1))])];
    tomas = elegirTomas({
      tomas: ctx.tomas,
      n: Number(ctx.config.tomas_por_formulario),
      fallasPorToma: fallasPorToma(ctx, tienda.id),
      usadasMes: tomasUsadasEnMes(ctx, tienda.id, iso(ahora).slice(0, 7)),
      recientes: recientes.map(tomasDe),
      excluir,
      forzarT3: !excluir.includes('T3') && !(recientes[0] && tomasDe(recientes[0]).includes('T3')),
    });
    if (tomas.includes('T3')) productos = elegirProductos({ productos: PRODUCTOS_T3, ubicaciones: UBICACIONES_T3, excluir: excluirProd });
  }
  if (tomas.includes('T6') && !sectores.length) sectores = elegirSectores({ sectores: sectoresDeTienda(tienda), historial: historialSectores(ctx, tienda.id, form.id) });
  if (tomas.includes('T6') && !sectoresStock.length) {
    sectoresStock = elegirSectores({ sectores: SECTORES_STOCK, historial: historialSectores(ctx, tienda.id, form.id, 'sectores_stock'), n: 3 });
  }
  const token = randomToken(28);
  const codigo = randomCode();
  const canal = tienda.slack_channel || process.env.SLACK_FALLBACK_CHANNEL || '';
  const msg = await slack.avisarFormulario({
    canal, tienda, url: `${baseUrl}/f/${token}`, tipo: form.tipo,
    minutosApertura: ctx.config.ventana_apertura_min, esReenvio: Number(form.reenvio_n) > 0,
  });
  const cambios = {
    _row: form._row, token, codigo, tomas: tomas.join(','), productos, sectores, sectores_stock: sectoresStock, estado: 'enviado',
    enviado_at: iso(ahora), slack_channel: msg.channel || canal, slack_ts: msg.ts || '',
  };
  if (form._row) await actualizarFilas('Formularios', [cambios]);
  Object.assign(form, cambios);
  return form;
}

/* ---------------- Tiempos vencidos ---------------- */

// Vence los formularios que no se empezaron a tiempo y cierra, con lo grabado, los que superaron el plazo.
// Corre en la tarea programada y también cada vez que se usa el panel: la tarea puede demorar horas, y mientras tanto
// un formulario vencido seguiría figurando en curso y no dejaría mandar otro.
export async function cerrarVencidos(ctx, ahora = new Date()) {
  const ap = Number(ctx.config.ventana_apertura_min);
  const acciones = [];
  const cerrados = [];
  for (const f of ctx.formularios) {
    const t = ctx.tiendas.find((x) => x.id === f.tienda_id);
    if (!t) continue;
    // Abiertos que superaron el tiempo (contado desde la selfie).
    if (f.estado === 'abierto' && f.iniciado_at && ahora.getTime() >= limiteDe(ctx, f).getTime() + 3 * 60000) {
      await finalizar(ctx, f, { motivo: 'tiempo' });
      cerrados.push(f.id);
      acciones.push(`Cerrado por tiempo ${f.id}`);
      continue;
    }
    // No se abrieron a tiempo, o se abrieron y no se cargó el DNI y la selfie: no empezaron, se pueden reenviar.
    const sinAbrir = vencioSinAbrir(f, ctx.config, ahora);
    const sinIdentificar = f.estado === 'abierto' && !f.iniciado_at && f.abierto_at && ahora - new Date(f.abierto_at) >= (ap + 3) * 60000;
    if (!sinAbrir && !sinIdentificar) continue;
    await actualizarFilas('Formularios', [{ _row: f._row, estado: 'vencido', token: '' }]);
    Object.assign(f, { estado: 'vencido', token: '' });
    acciones.push(`Vencido ${sinAbrir ? '' : 'sin identificar '}${f.id}`);
    await slack.actualizarAviso({ canal: f.slack_channel, ts: f.slack_ts, texto: sinAbrir ? `Formulario vencido sin abrir · ${t.nombre}` : `Formulario vencido: se abrió pero no se cargó el DNI y la selfie · ${t.nombre}` });
    await slack.avisarAuditoria(sinAbrir
      ? `Formulario ${f.id} de ${t.nombre} venció sin abrirse. Queda pendiente de reenvío en el panel.`
      : `Formulario ${f.id} de ${t.nombre} se abrió pero no se identificaron (DNI y selfie) a tiempo. Queda pendiente de reenvío en el panel.`);
  }
  return { acciones, cerrados };
}

/* ---------------- Tarea programada (cada 5 minutos) ---------------- */

export async function tick(baseUrl, ahora = new Date()) {
  const ctx = await cargar();
  const log = [];
  const nuevos = [];

  // 1) Programar el formulario semanal (y el mensual) de cada tienda.
  // Con envio_automatico = NO (pruebas) la tarea programada no programa formularios: solo los manda el panel.
  const automatico = String(ctx.config.envio_automatico || '').toUpperCase() === 'SI';
  for (const tienda of automatico ? ctx.tiendas : []) {
    const hoy = partesLocales(ahora, tienda.timezone);
    const lunes = lunesDe(hoy.fecha);
    const deTienda = ctx.formularios.filter((f) => f.tienda_id === tienda.id && !f.origen_id);
    const enSemana = (f) => {
      const p = partesLocales(new Date(f.programado_para), tienda.timezone).fecha;
      return p >= lunes && p <= sumarDias(lunes, 6);
    };
    const semanales = deTienda.filter((f) => f.tipo === 'semanal');
    const objetivo = Number(ctx.config.formularios_semanales) || 1;
    const yaEnSemana = semanales.filter(enSemana).length;
    if (yaEnSemana < objetivo) {
      const anterior = semanales.map((f) => f.programado_para).sort().pop();
      const cuando = programarSemana({ tienda, config: ctx.config, ahora, anterior });
      if (cuando) {
        nuevos.push(nuevoFormulario({ tienda, tipo: 'semanal', cuando }));
        log.push(`Programado semanal ${tienda.nombre}`);
      }
    }
    // Mensual: una vez por mes, en una semana al azar.
    const mes = hoy.fecha.slice(0, 7);
    const mensualMes = deTienda.some((f) => f.tipo === 'mensual' && String(f.programado_para).slice(0, 7) === mes);
    const yaPlanificadoSemana = deTienda.some((f) => f.tipo === 'mensual' && enSemana(f));
    if (!mensualMes && !yaPlanificadoSemana && hoy.weekday === 1 && hoy.hh < 9) {
      const [y, m] = mes.split('-').map(Number);
      const finMes = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const semanasRestantes = Math.max(1, Math.ceil((finMes - hoy.d + 1) / 7));
      if (Math.random() < 1 / semanasRestantes) {
        const cuando = programarSemana({ tienda, config: ctx.config, ahora });
        if (cuando) nuevos.push(nuevoFormulario({ tienda, tipo: 'mensual', cuando }));
      }
    }
  }
  if (nuevos.length) {
    await agregarFilas('Formularios', nuevos);
    // Recargar para tener _row de los nuevos.
    ctx.formularios = (await leerTablas(['Formularios'])).Formularios;
  }

  // 2) Vencer y cerrar los que se quedaron sin tiempo.
  log.push(...(await cerrarVencidos(ctx, ahora)).acciones);

  const cambios = [];
  const ap = Number(ctx.config.ventana_apertura_min);
  const rec = Number(ctx.config.recordatorio_min);

  for (const f of ctx.formularios) {
    const t = ctx.tiendas.find((x) => x.id === f.tienda_id);
    if (!t) continue;
    // 3) Despachar los que llegaron a su horario.
    if (f.estado === 'programado' && new Date(f.programado_para) <= ahora) {
      await despachar(ctx, f, baseUrl);
      log.push(`Enviado ${f.id} a ${t.nombre}`);
      continue;
    }
    const enviado = f.enviado_at ? new Date(f.enviado_at) : null;
    // 4) Recordatorio.
    if (f.estado === 'enviado' && !f.recordado_at && enviado && ahora - enviado >= rec * 60000) {
      await slack.recordar({ canal: f.slack_channel, ts: f.slack_ts, minutosRestantes: Math.max(1, ap - rec) });
      cambios.push({ _row: f._row, recordado_at: iso(ahora) });
    }
    // 5) Cancelados o vencidos sin reenvío después de 72 h: No realizado.
    if (['cancelado', 'vencido'].includes(f.estado) && enviado && ahora - enviado >= 72 * 3600000) {
      const tieneHijo = ctx.formularios.some((x) => x.origen_id && x.origen_id === (f.origen_id || f.id) && Number(x.reenvio_n) > Number(f.reenvio_n || 0));
      if (!tieneHijo) cambios.push({ _row: f._row, estado: 'no_realizado' });
    }
  }
  await actualizarFilas('Formularios', cambios);
  log.push(...await reintentarPendientes(ctx, ahora.getTime()));
  log.push(...await reportesPendientes(await cargar()));
  return { ok: true, programados: nuevos.length, acciones: log };
}

/* ---------------- Flujo en la tablet ---------------- */

// Sectores del depósito pedidos en los formularios anteriores de la tienda, del más reciente al más viejo.
export function historialSectores(ctx, tiendaId, sinId = '', campo = 'sectores') {
  return ctx.formularios
    .filter((f) => f.id !== sinId && f.tienda_id === tiendaId && f.enviado_at && parseJson(f[campo], []).length)
    .sort((a, b) => String(b.enviado_at).localeCompare(String(a.enviado_at)))
    .map((f) => parseJson(f[campo], []));
}

// Sectores a mostrar en T6. Los formularios enviados antes de la rotación no los tienen: ahí van todos.
export function sectoresDe(f) {
  const s = parseJson(f?.sectores, []);
  return s.length ? s : SECTORES_DEPOSITO;
}
export function sectoresStockDe(f) {
  const s = parseJson(f?.sectores_stock, []);
  return s.length ? s : SECTORES_STOCK;
}

// Lo que hay que filmar en una toma (columna "mostrar" de Tomas, separado por ";"). En T3 se suman los productos sorteados.
export function listaMostrar(t, f) {
  const base = String(t.mostrar || '').split(';').map((s) => s.trim()).filter(Boolean);
  if (t.id === 'T3') {
    const prods = parseJson(f?.productos, []).map((s) => `${s.charAt(0).toUpperCase()}${s.slice(1)}, con su precio`);
    return [...prods, ...base];
  }
  if (t.id === 'T6') {
    return [...base,
      ...sectoresDe(f).map((x) => `Sector "${x}": su cartel de cerca y lo que hay en el sector`),
      ...sectoresStockDe(f).map((x) => `Sector de ${x} del stock: su cartel y los productos que hay`)];
  }
  return base;
}

function porToken(ctx, token) {
  const f = token && ctx.formularios.find((x) => x.token === token);
  if (!f) throw error(404, 'Este link no es válido o ya se usó.');
  return f;
}

const tomasDe = (f) => String(f.tomas || '').split(',').filter(Boolean);
const tomasHechas = (ctx, f) => new Set(ctx.evidencias.filter((e) => e.formulario_id === f.id).map((e) => e.toma));

// Los minutos para completar corren desde la selfie (iniciado_at), no desde que se abre el link.
// Cuando solo falta la última toma, el tiempo total pasa a ventana_ultima_toma_min (20).
export function limiteDe(ctx, f) {
  if (!f.iniciado_at) return null;
  // Control de stock: un solo plazo, sin la extensión de la última toma.
  if (esStock(f)) return new Date(new Date(f.iniciado_at).getTime() + (Number(ctx.config.ventana_stock_min) || 30) * 60000);
  const hechas = tomasHechas(ctx, f);
  const faltan = tomasDe(f).filter((id) => !hechas.has(id)).length;
  const min = faltan <= 1
    ? Math.max(Number(ctx.config.ventana_completar_min), Number(ctx.config.ventana_ultima_toma_min) || 0)
    : Number(ctx.config.ventana_completar_min);
  return new Date(new Date(f.iniciado_at).getTime() + min * 60000);
}

function payloadTablet(ctx, f) {
  const tienda = tiendaDe(ctx, f.tienda_id);
  const ids = tomasDe(f);
  const hechas = tomasHechas(ctx, f);
  const limite = limiteDe(ctx, f);
  return {
    id: f.id,
    tienda: { nombre: tienda.nombre, pais: tienda.pais },
    tipo: f.tipo,
    codigo: f.codigo,
    limite: limite ? iso(limite) : null,
    identificado: !!f.iniciado_at,
    minutos: esStock(f) ? Number(ctx.config.ventana_stock_min) || 30 : Number(ctx.config.ventana_completar_min),
    minutos_ultima: esStock(f) ? Number(ctx.config.ventana_stock_min) || 30 : Math.max(Number(ctx.config.ventana_completar_min), Number(ctx.config.ventana_ultima_toma_min) || 0),
    max_video_seg: Number(ctx.config.max_video_seg) || 120,
    productos: parseJson(f.productos, []), sectores: parseJson(f.sectores, []), sectores_stock: parseJson(f.sectores_stock, []),
    tomas: esStock(f) ? tomasStock(ctx, f, hechas) : ids.map((id) => {
      const t = ctx.tomas.find((x) => x.id === id) || { id, nombre: id, instruccion: '' };
      return { id, nombre: t.nombre, instruccion: t.instruccion, mostrar: listaMostrar(t, f), hecha: hechas.has(id) };
    }),
  };
}

export async function abrir(token) {
  const ctx = await cargar(['Config', 'Tiendas', 'Tomas', 'Formularios', 'Evidencias', 'Conteos']);
  const f = porToken(ctx, token);
  const ahora = new Date();
  if (f.estado === 'enviado') {
    const vence = new Date(new Date(f.enviado_at).getTime() + Number(ctx.config.ventana_apertura_min) * 60000);
    if (ahora > vence) throw error(410, 'El tiempo para empezar este formulario terminó.');
    await actualizarFilas('Formularios', [{ _row: f._row, estado: 'abierto', abierto_at: iso(ahora) }]);
    f.estado = 'abierto';
    f.abierto_at = iso(ahora);
    await slack.actualizarAviso({ canal: f.slack_channel, ts: f.slack_ts, texto: `Formulario en curso · empezado ${ahora.toISOString().slice(11, 16)} UTC` });
  }
  if (f.estado !== 'abierto') throw error(410, 'Este formulario ya no está disponible.');
  const p = payloadTablet(ctx, f);
  if (p.limite && ahora > new Date(new Date(p.limite).getTime() + 3 * 60000)) throw error(410, 'Se terminó el tiempo de este formulario.');
  if (!p.limite && ahora > venceIdentificacion(ctx, f)) throw error(410, 'El tiempo para empezar este formulario terminó.');
  return p;
}

// Una vez abierto el link, hay ventana_apertura_min para cargar el DNI y la selfie.
const venceIdentificacion = (ctx, f) => new Date(new Date(f.abierto_at).getTime() + Number(ctx.config.ventana_apertura_min) * 60000);

const limpiarDni = (v) => String(v || '').replace(/[.\s-]/g, '').toUpperCase();

// Paso 1 y 2 en la tablet: DNI y selfie. Con la selfie guardada empiezan a correr los minutos para completar.
// Si se vuelve a llamar (recarga de la tablet), devuelve el formulario sin cambiar nada.
export async function identificar({ token, dni, selfie }) {
  const ctx = await cargar(['Config', 'Tiendas', 'Tomas', 'Formularios', 'Evidencias', 'Conteos']);
  const f = porToken(ctx, token);
  if (f.estado !== 'abierto') throw error(410, 'Este formulario ya no está disponible.');
  if (f.iniciado_at) return payloadTablet(ctx, f);
  if (new Date() > venceIdentificacion(ctx, f)) throw error(410, 'El tiempo para empezar este formulario terminó.');
  // Sin formato fijo (cada país tiene el suyo). Más adelante se validará contra una planilla de empleados.
  const doc = limpiarDni(dni);
  if (!/^[0-9A-Za-z]{3,20}$/.test(doc)) throw error(400, 'Ingresá tu número de documento (solo números y letras).');
  const b64 = String(selfie || '').replace(/^data:image\/\w+;base64,/, '');
  const jpg = Buffer.from(b64, 'base64');
  if (jpg.length < 2000 || jpg[0] !== 0xff || jpg[1] !== 0xd8) throw error(400, 'Falta la selfie.');
  if (jpg.length > 3_000_000) throw error(400, 'La selfie es demasiado grande.');
  const selfieId = await subirChico({ nombre: `${String(f.enviado_at || iso(new Date())).slice(0, 10)}_${f.tienda_id}_${f.id}_selfie.jpg`, mime: 'image/jpeg', bytes: jpg });
  const inicio = iso(new Date());
  await actualizarFilas('Formularios', [{ _row: f._row, dni: doc, selfie_id: selfieId, iniciado_at: inicio }]);
  Object.assign(f, { dni: doc, selfie_id: selfieId, iniciado_at: inicio });
  return payloadTablet(ctx, f);
}

// Pantalla de espera de la tablet: devuelve el formulario pendiente de la tienda, si hay.
export async function pendienteDeTienda(clave) {
  const ctx = await cargar(['Config', 'Tiendas', 'Formularios', 'Evidencias']);
  const tienda = clave && ctx.tiendas.find((t) => t.clave && t.clave === clave);
  if (!tienda) throw error(404, 'Link de tienda inválido');
  const ahora = Date.now();
  const ap = Number(ctx.config.ventana_apertura_min) * 60000;
  const f = ctx.formularios.find((x) => x.tienda_id === tienda.id && x.token && (
    (x.estado === 'enviado' && ahora - new Date(x.enviado_at) < ap)
    || (x.estado === 'abierto' && (x.iniciado_at ? ahora < limiteDe(ctx, x).getTime() + 3 * 60000 : ahora - new Date(x.abierto_at) < ap))));
  return {
    tienda: { nombre: tienda.nombre },
    pendiente: f ? { token: f.token, tipo: f.tipo, estado: f.estado, vence: iso(new Date(new Date(f.enviado_at).getTime() + ap)) } : null,
    consultado: iso(new Date()),
  };
}

export function validarSubida(ctx, token) {
  const f = porToken(ctx, token);
  if (f.estado !== 'abierto') throw error(410, 'Este formulario ya no acepta videos.');
  if (!f.iniciado_at) throw error(409, 'Primero cargá el DNI y la selfie.');
  return f;
}

// Registra los videos de una toma (uno o varios clips ya subidos a Drive) SIN evaluarlos:
// la tablet sigue enseguida y la IA corre después (evaluarTomaPendiente, o la tarea programada como respaldo).
export async function registrarToma({ token, toma, archivos, archivo, segundos }) {
  const ctx = await cargar(['Config', 'Tiendas', 'Tomas', 'Formularios', 'Evidencias', 'Conteos']);
  const f = validarSubida(ctx, token);
  const tomaDef = esStock(f) || ctx.tomas.find((t) => t.id === toma);
  if (!tomaDef || !String(f.tomas).split(',').includes(toma)) throw error(400, 'Toma inválida');
  if (ctx.evidencias.some((e) => e.formulario_id === f.id && e.toma === toma)) throw error(409, 'Esta toma ya se cargó');

  const clips = (Array.isArray(archivos) && archivos.length ? archivos : archivo ? [{ ...archivo, segundos }] : [])
    .filter((a) => a?.id);
  if (!clips.length) throw error(400, 'Falta el video');
  if (clips.length > MAX_CLIPS) throw error(400, `Máximo ${MAX_CLIPS} videos por toma`);
  const ahora = iso(new Date());
  const evs = clips.map((a) => ({
    id: nuevoId('E'), formulario_id: f.id, toma, archivo_id: a.id, url: a.link || '', segundos: Number(a.segundos) || '', creado_at: ahora,
  }));
  await agregarFilas('Evidencias', evs);
  ctx.evidencias.push(...evs);
  // Si con esta toma queda solo la última, el límite se estira (la tablet actualiza el reloj).
  const limite = limiteDe(ctx, f);
  return { ok: true, formulario_id: f.id, toma, videos: evs.length, evaluacion: 'pendiente', limite: limite ? iso(limite) : null };
}

export const MAX_CLIPS = 6;

/* ---------------- Evaluación con IA (en segundo plano) ---------------- */

// Intento guardado en el error: "[2] Gemini: ...".
const intentosDe = (ev) => Number((String(ev.error || '').match(/^\[(\d+)\]/) || [])[1] || 1);
// Una evidencia sin evaluar y sin error: la está evaluando el envío de la tablet o quedó colgada.
const sinEvaluar = (e) => !e.evaluado_at && !e.error;
// Pasado este tiempo, una toma sin evaluar se considera colgada y la retoma la tarea programada o el panel.
const ESPERA_SEGUNDO_PLANO_MS = 6 * 60000; // más que el maxDuration (300 s) de la función que evalúa
const colgada = (e, ahora = Date.now()) => sinEvaluar(e) && ahora - Date.parse(e.creado_at || 0) >= ESPERA_SEGUNDO_PLANO_MS;

// Grupos { formulario_id, toma, evs } con todos los clips de cada toma, en orden de carga.
function agrupar(evidencias) {
  const g = new Map();
  for (const e of evidencias) {
    if (!e.archivo_id) continue;
    const k = `${e.formulario_id}|${e.toma}`;
    if (!g.has(k)) g.set(k, { formulario_id: e.formulario_id, toma: e.toma, evs: [] });
    g.get(k).evs.push(e);
  }
  return [...g.values()];
}

// Una pregunta con "producto" (p. ej. "butaca para auto") se evalúa solo si ese producto está entre los sorteados.
export function aplicaAProductos(p, productos) {
  const req = String(p.producto || '').trim().toLowerCase();
  if (!req) return true;
  return (productos || []).some((s) => String(s).toLowerCase().includes(req));
}

// La IA a veces da un segundo que se pasa del largo del video: en ese caso no se usa (sin segundo ni captura).
function segundoValido(x, evs) {
  const seg = Number(x.segundo);
  if (!Number.isFinite(seg) || seg < 0) return -1;
  const ev = evs[(Number(x.video) || 1) - 1] || evs[0];
  const dur = Number(ev?.segundos);
  return dur > 0 && seg > dur + 1 ? -1 : Math.round(seg);
}

// Evalúa (o reevalúa) todos los videos de una toma juntos y carga sus respuestas.
// Si falla, deja el error con el número de intento en cada clip de la toma.
async function evaluarGrupo(ctx, f, evs) {
  if (esStock(f)) return evaluarParte(ctx, f, evs);
  const tienda = tiendaDe(ctx, f.tienda_id);
  const toma = evs[0].toma;
  const tomaDef = ctx.tomas.find((t) => t.id === toma) || { id: toma, nombre: toma, instruccion: '' };
  // Las preguntas "excluida" (fuera de la auditoría) no se mandan a la IA, y las de un producto puntual
  // (columna "producto", p. ej. la butaca) solo si ese producto salió sorteado.
  const productos = parseJson(f.productos, []);
  // En el criterio, {sectores} y {sectores_stock} se reemplazan por los sectores del depósito pedidos en este formulario.
  const sectores = sectoresDe(f).join(', ');
  const sectoresStock = sectoresStockDe(f).join(', ');
  const preguntas = ctx.preguntas.filter((p) => p.toma === toma && p.tratamiento !== 'excluida' && aplicaATienda(p, tienda.tipo)
    && aplicaAProductos(p, productos))
    .map((p) => (String(p.criterio || '').includes('{sectores') ? { ...p, criterio: p.criterio.replaceAll('{sectores_stock}', sectoresStock).replaceAll('{sectores}', sectores) } : p));
  const umbral = Number(ctx.config.umbral_confianza);
  try {
    const videos = [];
    for (const ev of evs) videos.push(await descargar(ev.archivo_id));
    const duraciones = evs.map((ev) => Number(ev.segundos) || 0);
    const r = await evaluarToma({ videos, duraciones, toma: tomaDef, preguntas, productos, mostrar: listaMostrar(tomaDef, f), tienda });
    const filas = r.respuestas.map((x) => ({
      id: nuevoId('R'), formulario_id: f.id, tienda_id: tienda.id, fecha: evs[0].creado_at || iso(new Date()),
      pregunta: x.pregunta, respuesta: x.respuesta, confianza: x.confianza,
      motivo: evs.length > 1 && Number(x.video) > 0 ? `Video ${x.video}: ${x.motivo}` : x.motivo,
      // Una incidencia por algo que no se mostró no tiene momento ni captura que la pruebe.
      segundo: x.no_mostrado ? -1 : segundoValido(x, evs),
      revision: Number(x.confianza) < umbral ? 'pendiente' : 'ok',
    }));
    await capturarIncidencias(filas, preguntas, (fila) => videos[videoDelMotivo(fila.motivo) - 1] || videos[0], f, toma);
    await agregarFilas('Respuestas', filas);
    const cuando = iso(new Date());
    await actualizarFilas('Evidencias', evs.map((ev) => ({ _row: ev._row, error: '', evaluado_at: cuando })));
    return { ok: true };
  } catch (e) {
    const msg = String(e.message).replace(/^\[\d+\]\s*/, '');
    const n = Math.max(...evs.map((ev) => (ev.error ? intentosDe(ev) + 1 : 1)));
    await actualizarFilas('Evidencias', evs.map((ev) => ({ _row: ev._row, error: `[${n}] ${msg}` })));
    return { ok: false, error: msg };
  }
}

/* ---------------- Capturas de las incidencias ---------------- */

const lleva_captura = (fila, pregunta) => pregunta && Number(fila.segundo) >= 0 && esNegativa(pregunta, fila.respuesta);
const nombreCaptura = (f, toma, fila) => `${String(f.enviado_at || iso(new Date())).slice(0, 10)}_${f.tienda_id}_${f.id}_${toma}_P${fila.pregunta}_s${Math.round(Number(fila.segundo))}.jpg`;

async function generarCaptura(video, fila, f, toma) {
  const jpg = await extraerCuadro(video.bytes, fila.segundo);
  if (!jpg) return null;
  return { id: await subirChico({ nombre: nombreCaptura(f, toma, fila), mime: 'image/jpeg', bytes: jpg }), jpg };
}

// Al evaluar: saca la captura de cada incidencia en el segundo que indicó la IA y la deja en Drive.
// Hasta 10 por toma y ~20 s en total; si algo falla, la captura se genera después al abrirla en el panel.
async function capturarIncidencias(filas, preguntas, videoDe, f, toma) {
  const porNum = Object.fromEntries(preguntas.map((p) => [Number(p.num), p]));
  const inicio = Date.now();
  for (const fila of filas.filter((x) => lleva_captura(x, porNum[Number(x.pregunta)])).slice(0, 10)) {
    if (Date.now() - inicio > 20000) break;
    try {
      const c = await generarCaptura(videoDe(fila), fila, f, toma);
      if (c) fila.captura = c.id;
    } catch (e) {
      console.error('Captura', f.id, toma, fila.pregunta, e.message);
    }
  }
}

// Panel: devuelve el JPG de la captura de una respuesta. Si no existe (respuestas anteriores a esta función
// o una captura que falló), la genera en el momento desde el video y la guarda.
export async function capturaDeRespuesta(ctx, respuestaId) {
  const fila = ctx.respuestas.find((x) => x.id === respuestaId);
  if (!fila) throw error(404, 'Respuesta no encontrada');
  if (fila.captura) return { jpg: (await descargar(fila.captura)).bytes };
  const p = ctx.preguntas.find((x) => Number(x.num) === Number(fila.pregunta));
  if (!lleva_captura(fila, p)) throw error(404, 'Esta respuesta no tiene captura');
  const f = ctx.formularios.find((x) => x.id === fila.formulario_id);
  const evs = ctx.evidencias.filter((e) => e.formulario_id === fila.formulario_id && e.toma === p.toma && e.archivo_id);
  const ev = evs[videoDelMotivo(fila.motivo) - 1] || evs[0];
  if (!f || !ev) throw error(404, 'No se encontró el video de esta toma');
  const c = await generarCaptura(await descargar(ev.archivo_id), fila, f, p.toma);
  if (!c) throw error(422, 'No se pudo sacar la captura del video');
  await actualizarFilas('Respuestas', [{ _row: fila._row, captura: c.id }]);
  return { jpg: c.jpg };
}

// Se llama justo después de registrar una toma, en segundo plano (la tablet no espera).
export async function evaluarTomaPendiente(formId, toma) {
  const ctx = await cargar();
  const f = ctx.formularios.find((x) => x.id === formId);
  if (!f) return { ok: false, error: 'Formulario no encontrado' };
  const evs = ctx.evidencias.filter((e) => e.formulario_id === formId && e.toma === toma && e.archivo_id);
  if (!evs.length || !evs.some(sinEvaluar)) return { ok: true, omitida: true };
  const r = await evaluarGrupo(ctx, f, evs);
  // Si era la última toma pendiente de un formulario ya terminado, sale el reporte a Slack.
  await enviarReporteSiCorresponde(formId).catch((e) => console.error('Reporte', formId, e.message));
  return r;
}

// Vuelve a evaluar con IA las tomas de un formulario que quedaron con error o colgadas (botón del panel).
// En un control de stock se puede pedir una parte puntual (toma), aunque ya esté evaluada: el resultado nuevo reemplaza al anterior.
// Corta a los ~45 s para no pasarse del límite de la función; lo que falte se puede volver a intentar.
export async function reevaluar(ctx, formId, toma) {
  const f = ctx.formularios.find((x) => x.id === formId);
  if (!f) throw error(404, 'Formulario no encontrado');
  const grupos = agrupar(ctx.evidencias.filter((e) => e.formulario_id === f.id))
    .filter((g) => (toma && esStock(f) ? g.toma === toma && !g.evs.every((e) => sinEvaluar(e) && !colgada(e)) : g.evs.some((e) => e.error || colgada(e))));
  if (!grupos.length) throw error(400, 'No hay tomas con error para reevaluar');
  const inicio = Date.now();
  let ok = 0;
  const errores = [];
  for (const g of grupos) {
    if (Date.now() - inicio > 45000) { errores.push(`${g.toma}: quedó para el próximo intento`); continue; }
    const r = await evaluarGrupo(ctx, f, g.evs);
    if (r.ok) ok += 1; else errores.push(`${g.toma}: ${r.error}`);
  }
  await enviarReporteSiCorresponde(f.id).catch((e) => console.error('Reporte', f.id, e.message));
  return { ok: true, evaluadas: ok, errores };
}

// Respaldo desde la tarea programada: evalúa las tomas que quedaron colgadas y reintenta las que dieron error
// (máximo 6 intentos cada una). Hasta 3 tomas por corrida y ~40 s, para no pasarse del límite de la función.
async function reintentarPendientes(ctx, ahora = Date.now()) {
  const grupos = agrupar(ctx.evidencias).filter((g) => g.evs.some((e) => colgada(e, ahora))
    || g.evs.some((e) => e.error && intentosDe(e) < 6));
  const log = [];
  const inicio = Date.now();
  for (const g of grupos.slice(0, 3)) {
    if (Date.now() - inicio > 40000) break;
    const f = ctx.formularios.find((x) => x.id === g.formulario_id);
    if (!f || f.estado === 'anulado') continue;
    const nueva = g.evs.every(sinEvaluar);
    const r = await evaluarGrupo(ctx, f, g.evs);
    log.push(`${nueva ? 'Evaluación IA' : 'Reintento IA'} ${f.id} ${g.toma}: ${r.ok ? 'OK' : 'falló'}`);
  }
  return log;
}

export async function finalizar(ctx, f, { motivo = 'completo' } = {}) {
  const tienda = tiendaDe(ctx, f.tienda_id);
  const cruce = !esStock(f) && Math.random() < Number(ctx.config.cruce_camaras) ? 'SI' : 'NO';
  const hechas = tomasHechas(ctx, f);
  const faltantes = tomasDe(f).filter((id) => !hechas.has(id));
  // Si lo cierra la tarea programada por tiempo, el fin es cuando se terminó el tiempo (no cuando corrió la tarea).
  const limite = motivo === 'tiempo' ? limiteDe(ctx, f) : null;
  const fin = limite && limite < new Date() ? limite : new Date();
  await actualizarFilas('Formularios', [{ _row: f._row, estado: 'completado', completado_at: iso(fin), token: '', cruce_camaras: cruce, tomas_faltantes: faltantes.join(',') }]);
  Object.assign(f, { estado: 'completado', completado_at: iso(fin), tomas_faltantes: faltantes.join(',') });
  if (faltantes.length && esStock(f)) {
    await slack.avisarAuditoria(`${tienda.nombre} terminó el control de stock ${f.id} sin cargar ${faltantes.length} de ${tomasDe(f).length} partes${motivo === 'tiempo' ? ' (se terminó el tiempo)' : ''}.`);
  } else if (faltantes.length) {
    await slack.avisarAuditoria(`${tienda.nombre} terminó el formulario ${f.id} sin las tomas ${faltantes.join(', ')}${motivo === 'tiempo' ? ' (se terminó el tiempo)' : ''}. Se pueden reenviar desde el panel.`);
  }
  await slack.actualizarAviso({ canal: f.slack_channel, ts: f.slack_ts, texto: `Formulario completado${motivo === 'tiempo' ? ' (cerrado por tiempo)' : ''} · ${tienda.nombre}` });
  const porNum = Object.fromEntries(ctx.preguntas.map((p) => [p.num, p]));
  const resp = ctx.respuestas.filter((r) => r.formulario_id === f.id);
  const { total } = calcularPuntaje(resp, porNum, tienda.tipo);
  const inc = resp.filter((r) => r.revision !== 'pendiente' && esNegativa(porNum[Number(r.pregunta)] || {}, r.respuesta)).length;
  if (resp.length) {
    await slack.enHilo({ canal: f.slack_channel, ts: f.slack_ts, texto: `Resultado preliminar: ${pct(total)} · ${inc} incidencias. Lo vas a ver completo en el panel.` });
  }
}

export async function terminar(token) {
  const ctx = await cargar();
  const f = porToken(ctx, token);
  if (f.estado !== 'abierto') throw error(410, 'Este formulario ya no está abierto.');
  await finalizar(ctx, f);
  return { ok: true, formulario_id: f.id };
}

export async function cancelar(token, motivo) {
  const ctx = await cargar(['Config', 'Tiendas', 'Formularios']);
  const f = porToken(ctx, token);
  if (!['enviado', 'abierto'].includes(f.estado)) throw error(410, 'Este formulario ya no se puede cancelar.');
  const tienda = tiendaDe(ctx, f.tienda_id);
  await actualizarFilas('Formularios', [{ _row: f._row, estado: 'cancelado', cancel_motivo: motivo || 'Atendiendo clientes', token: '' }]);
  await slack.actualizarAviso({ canal: f.slack_channel, ts: f.slack_ts, texto: `Formulario cancelado por la tienda · ${motivo || 'Atendiendo clientes'}` });
  await slack.avisarAuditoria(`${tienda.nombre} canceló el formulario ${f.id} (${motivo || 'atendiendo clientes'}). Queda pendiente de reenvío en el panel.`);
  return { ok: true };
}


/* ---------------- Reporte PDF y envío a Slack ---------------- */

const fechaLocal = (v, tz) => (v ? new Intl.DateTimeFormat('es-AR', { timeZone: tz, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(v)) : '-');
const mayus = (v) => String(v ?? '').toUpperCase();

function chipRespuesta(p, valor) {
  if (norm(valor) === NO_RELEVABLE) return { texto: 'NO SE VE', tono: 'neutro' };
  return { texto: mayus(valor), tono: esNegativa(p || {}, valor) ? 'mal' : 'ok' };
}

// Arma todo lo que va en el PDF (los mismos números y tablas que el detalle del panel).
// Con imagenes=true baja de Drive la selfie y las capturas de las incidencias.
export async function armarDatosReporte(ctx, f, { imagenes = true } = {}) {
  const tienda = tiendaDe(ctx, f.tienda_id);
  const tz = tienda.timezone || 'America/Argentina/Buenos_Aires';
  const porNum = Object.fromEntries(ctx.preguntas.map((p) => [Number(p.num), p]));
  const resp = ctx.respuestas.filter((r) => r.formulario_id === f.id);
  const { modulos, total } = calcularPuntaje(resp, porNum, tienda.tipo);
  const bajar = async (id) => {
    if (!imagenes || !id) return null;
    try { return Buffer.from((await descargar(id)).bytes); } catch (e) { console.error('Reporte: imagen', id, e.message); return null; }
  };
  const duro = (Date.parse(f.completado_at) - Date.parse(f.iniciado_at || f.abierto_at)) / 60000;
  const tomas = [];
  for (const tid of String(f.tomas).split(',').filter(Boolean)) {
    const def = ctx.tomas.find((t) => t.id === tid) || { id: tid, nombre: tid };
    const evs = ctx.evidencias.filter((e) => e.formulario_id === f.id && e.toma === tid);
    const filas = [];
    for (const r of resp.filter((x) => porNum[Number(x.pregunta)]?.toma === tid && porNum[Number(x.pregunta)]?.tratamiento !== 'excluida').sort((a, b) => Number(a.pregunta) - Number(b.pregunta))) {
      const p = porNum[Number(r.pregunta)];
      const ia = chipRespuesta(p, r.respuesta);
      const pendiente = r.revision === 'pendiente';
      const fin = pendiente ? { texto: 'REVISAR', tono: 'medio' } : chipRespuesta(p, r.respuesta_final || r.respuesta);
      const incidencia = !pendiente && esNegativa(p || {}, r.respuesta_final || r.respuesta);
      filas.push({
        num: r.pregunta, pregunta: p?.texto || `Pregunta ${r.pregunta}`, ia: ia.texto, iaTono: ia.tono, conf: String(r.confianza ?? ''),
        final: fin.texto, finalTono: fin.tono, incidencia,
        motivo: `${r.motivo || ''}${Number(r.segundo) >= 0 ? ` · seg. ${r.segundo}` : ''}`,
        captura: r.captura ? await bajar(r.captura) : null,
      });
    }
    // Links a los videos: con imagenes=true (PDF real) se comparten como "cualquiera con el link".
    const videos = [];
    for (const [i, e] of evs.filter((x) => x.archivo_id).entries()) {
      let publico = false;
      if (imagenes) {
        try { publico = await hacerPublico(e.archivo_id); } catch (err) { console.error('Reporte: compartir video', e.archivo_id, err.message); }
      }
      videos.push({ texto: `Video ${i + 1}${e.segundos ? ` (${e.segundos}s)` : ''}`, url: linkPublico(e.archivo_id), publico });
    }
    const segs = evs.reduce((a, e) => a + (Number(e.segundos) || 0), 0);
    const resumen = !evs.length
      ? (duro >= Number(ctx.config.ventana_completar_min) - 0.2 ? 'No se grabó: se terminó el tiempo' : 'No se grabó')
      : `${evs.length > 1 ? `${evs.length} videos · ` : ''}${segs}s`;
    tomas.push({
      id: tid, nombre: def.nombre, resumen, estadoColor: evs.length ? '' : 'mal', filas, videos,
      vacio: evs.length ? (evs.some((e) => e.error) ? 'La IA no pudo evaluar esta toma. Se puede reevaluar desde el panel.' : 'Sin respuestas de la IA.') : 'No hay videos de esta toma.',
    });
  }
  return {
    titulo: `Resultado de auditoría - ${tienda.nombre}`,
    tienda: tienda.nombre,
    tipo: f.tipo === 'mensual' ? 'Relevamiento mensual' : 'Formulario semanal',
    formularioId: f.id,
    zona: tz.replace('America/', '').replace(/_/g, ' '),
    dni: f.dni || '-',
    selfie: await bajar(f.selfie_id),
    inicio: fechaLocal(f.iniciado_at || f.abierto_at, tz),
    fin: fechaLocal(f.completado_at, tz),
    cerradoPorTiempo: duro >= Number(ctx.config.ventana_completar_min) - 0.2,
    total,
    modulos: MODULOS.map((m) => ({ nombre: m, ...modulos[m] })),
    pendientes: resp.filter((r) => r.revision === 'pendiente').length,
    tomas,
    compartirIntentado: imagenes,
    generado: fechaLocal(new Date(), tz),
  };
}

export async function pdfDeFormulario(ctx, formId) {
  const f = ctx.formularios.find((x) => x.id === formId);
  if (!f) throw error(404, 'Formulario no encontrado');
  if (esStock(f)) {
    const datos = await datosReporteStock(ctx, f, { fechaLocal });
    return { pdf: await generarPdf(datos), nombre: `ControlStock_${f.tienda_id}_${String(f.completado_at || f.enviado_at || '').slice(0, 10)}_${f.id}.pdf`, titulo: datos.titulo, resumen: datos.resumen };
  }
  const datos = await armarDatosReporte(ctx, f);
  return { pdf: await generarPdf(datos), nombre: `Auditoria_${f.tienda_id}_${String(f.completado_at || f.enviado_at || '').slice(0, 10)}_${f.id}.pdf`, titulo: datos.titulo };
}

// ¿Ya terminó todo lo de la IA? Cada toma con videos tiene que estar evaluada o haber agotado los reintentos.
function iaTerminada(ctx, f) {
  return agrupar(ctx.evidencias.filter((e) => e.formulario_id === f.id))
    .every((g) => g.evs.every((e) => e.evaluado_at) || g.evs.some((e) => e.error && intentosDe(e) >= 6));
}

const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));
// Una marca "enviando" de más de 10 minutos es de un proceso que se cortó: se puede volver a intentar.
const marcaColgada = (v) => {
  const m = String(v || '').match(/^enviando:([^:]+:[^:]+:[^:]+):/);
  return !!m && Date.now() - Date.parse(m[1]) > 10 * 60000;
};
const MAX_HORAS_REPORTE = 48;

// Manda el PDF al canal de reportes de Slack una sola vez por formulario, cuando está completado y la IA terminó.
// Solo para formularios con DNI y selfie (los anteriores a esta función no se mandan).
// Para que dos procesos no lo manden a la vez, se reserva con una marca y se confirma releyendo el Sheet.
export async function enviarReporteSiCorresponde(formId, { ctx: ctxDado } = {}) {
  let ctx = ctxDado || await cargar();
  let f = ctx.formularios.find((x) => x.id === formId);
  if (!f || f.estado !== 'completado' || !f.iniciado_at || (f.reporte_at && !marcaColgada(f.reporte_at))) return { enviado: false };
  if (Date.now() - Date.parse(f.completado_at) > MAX_HORAS_REPORTE * 3600000) return { enviado: false };
  if (!iaTerminada(ctx, f)) return { enviado: false, esperando: true };
  // Sin bot o sin canal no se marca nada: el reporte sale cuando se configure (dentro de las 48 h).
  const canal = process.env.SLACK_REPORTES_CHANNEL;
  if (!process.env.SLACK_BOT_TOKEN || !canal) return { enviado: false, sinSlack: true };

  const marca = `enviando:${iso(new Date())}:${randomToken(8)}`;
  await actualizarFilas('Formularios', [{ _row: f._row, reporte_at: marca }]);
  await espera(1200 + Math.random() * 800);
  ctx = await cargar();
  f = ctx.formularios.find((x) => x.id === formId);
  if (f?.reporte_at !== marca) return { enviado: false, otro: true };

  try {
    const { pdf, nombre, titulo, resumen } = await pdfDeFormulario(ctx, formId);
    const r = await slack.subirArchivo({ canal, nombre, titulo, bytes: pdf, comentario: `*${titulo}*${resumen ? `\n${resumen}` : ''}` });
    if (!r.ok) throw new Error(r.error || 'Slack no aceptó el archivo');
    await actualizarFilas('Formularios', [{ _row: f._row, reporte_at: iso(new Date()) }]);
    return { enviado: true };
  } catch (e) {
    console.error('Reporte', formId, e.message);
    // Se libera para que la tarea programada lo reintente.
    await actualizarFilas('Formularios', [{ _row: f._row, reporte_at: '' }]);
    return { enviado: false, error: e.message };
  }
}

// Desde el panel: manda (o vuelve a mandar) el PDF de un formulario completado, aunque sea anterior al DNI y la selfie.
export async function enviarReporteManual(ctx, formId, usuario) {
  const f = ctx.formularios.find((x) => x.id === formId);
  if (!f) throw error(404, 'Formulario no encontrado');
  if (f.estado !== 'completado') throw error(400, 'Solo se mandan reportes de formularios completados');
  const canal = process.env.SLACK_REPORTES_CHANNEL;
  if (!process.env.SLACK_BOT_TOKEN || !canal) throw error(400, 'Falta configurar SLACK_BOT_TOKEN o SLACK_REPORTES_CHANNEL');
  const { pdf, nombre, titulo, resumen } = await pdfDeFormulario(ctx, formId);
  const r = await slack.subirArchivo({ canal, nombre, titulo, bytes: pdf, comentario: `*${titulo}*${resumen ? `\n${resumen}` : ''}` });
  if (!r.ok) throw error(502, `Slack no aceptó el archivo: ${r.error}`);
  await actualizarFilas('Formularios', [{ _row: f._row, reporte_at: iso(new Date()) }]);
  console.log('Reporte manual', formId, usuario?.email);
  return { ok: true };
}

// Respaldo desde la tarea programada: reportes que quedaron sin mandar (o con una marca colgada de más de 10 min).
async function reportesPendientes(ctx) {
  const log = [];
  for (const f of ctx.formularios) {
    if (f.estado !== 'completado' || !f.iniciado_at || (f.reporte_at && !marcaColgada(f.reporte_at))) continue;
    if (Date.now() - Date.parse(f.completado_at) > MAX_HORAS_REPORTE * 3600000) continue;
    if (!iaTerminada(ctx, f)) continue;
    if (!process.env.SLACK_BOT_TOKEN || !process.env.SLACK_REPORTES_CHANNEL) break;
    const r = await enviarReporteSiCorresponde(f.id);
    if (r.enviado || r.error) log.push(`Reporte ${f.id}: ${r.enviado ? 'enviado a Slack' : `falló (${r.error})`}`);
  }
  return log;
}

/* ---------------- Acciones del panel ---------------- */

export async function reenviar(ctx, formId, usuario, cuando, baseUrl) {
  const f = ctx.formularios.find((x) => x.id === formId);
  if (!f) throw error(404, 'Formulario no encontrado');
  if (esStock(f)) throw error(400, 'Un control de stock se vuelve a enviar desde Control de stock');
  if (!['cancelado', 'vencido'].includes(f.estado)) throw error(400, 'Solo se reenvían formularios cancelados o vencidos');
  const ch = cadena(ctx, f);
  const n = Math.max(...ch.map((x) => Number(x.reenvio_n || 0)));
  if (n >= Number(ctx.config.max_reenvios)) throw error(400, `Ya se usaron los ${ctx.config.max_reenvios} reenvíos de este formulario`);
  if (ch.some((x) => ['programado', 'enviado', 'abierto', 'completado'].includes(x.estado))) throw error(400, 'Este formulario ya tiene un reenvío activo o completado');
  const tienda = tiendaDe(ctx, f.tienda_id);
  const fecha = cuando === 'ahora' ? new Date() : proximaFranja({ tienda, config: ctx.config, ahora: new Date() });
  const nuevo = nuevoFormulario({ tienda, tipo: f.tipo, cuando: fecha, origen: f, reenvioN: n + 1, reenviadoPor: usuario.email });
  await agregarFilas('Formularios', [nuevo]);
  if (cuando === 'ahora') {
    ctx.formularios = (await leerTablas(['Formularios'])).Formularios;
    const fila = ctx.formularios.find((x) => x.id === nuevo.id);
    await despachar(ctx, fila, baseUrl);
  }
  return { ok: true, id: nuevo.id, programado_para: nuevo.programado_para };
}

// Cancela desde el panel un control de stock que la tienda todavía no terminó. El link deja de funcionar y se puede mandar otro.
export async function cancelarControl(ctx, formId, usuario) {
  const f = ctx.formularios.find((x) => x.id === formId);
  if (!esStock(f)) throw error(404, 'Control de stock no encontrado');
  if (!['enviado', 'abierto'].includes(f.estado)) throw error(400, 'Este control ya no está en curso');
  await actualizarFilas('Formularios', [{ _row: f._row, estado: 'cancelado', cancel_motivo: `Cancelado desde el panel por ${usuario.email}`, token: '' }]);
  return { ok: true };
}

// Manda de nuevo un control de stock que no se hizo: mismos SKUs, cantidades y sectores, con otro link.
export async function reenviarControl(ctx, formId, usuario, baseUrl) {
  const f = ctx.formularios.find((x) => x.id === formId);
  if (!esStock(f)) throw error(404, 'Control de stock no encontrado');
  if (!['cancelado', 'vencido', 'no_realizado'].includes(f.estado)) throw error(400, 'Solo se vuelve a enviar un control cancelado o vencido');
  return crearControlStock(ctx, f.tienda_id, usuario, baseUrl, partesDe(ctx, f));
}

// Reenvía solo las tomas que faltaron de un formulario que se cerró incompleto (botón del panel).
// No cuenta como uno de los reenvíos "con otras tomas": es para completar lo que quedó pendiente.
export async function reenviarPendientes(ctx, formId, usuario, baseUrl) {
  const f = ctx.formularios.find((x) => x.id === formId);
  if (!f) throw error(404, 'Formulario no encontrado');
  if (esStock(f)) throw error(400, 'Un control de stock se vuelve a enviar desde Control de stock');
  const faltantes = tomasDe({ tomas: f.tomas_faltantes });
  if (f.estado !== 'completado' || !faltantes.length) throw error(400, 'Este formulario no tiene tomas pendientes');
  if (ctx.formularios.some((x) => x.origen_id === f.id && x.motivo_envio === 'pendientes' && x.estado !== 'cancelado' && x.estado !== 'vencido' && x.estado !== 'no_realizado')) {
    throw error(400, 'Las tomas pendientes de este formulario ya se reenviaron');
  }
  const tienda = tiendaDe(ctx, f.tienda_id);
  const nuevo = nuevoFormulario({
    tienda, tipo: f.tipo, cuando: new Date(), reenviadoPor: usuario.email,
    tomas: faltantes.join(','), productos: faltantes.includes('T3') ? parseJson(f.productos, []) : [], motivoEnvio: 'pendientes',
    sectores: faltantes.includes('T6') ? parseJson(f.sectores, []) : [],
    sectoresStock: faltantes.includes('T6') ? parseJson(f.sectores_stock, []) : [],
  });
  nuevo.origen_id = f.id;
  await agregarFilas('Formularios', [nuevo]);
  ctx.formularios = (await leerTablas(['Formularios'])).Formularios;
  await despachar(ctx, ctx.formularios.find((x) => x.id === nuevo.id), baseUrl);
  return { ok: true, id: nuevo.id, tomas: faltantes };
}

export async function marcarNoRealizado(ctx, formId) {
  const f = ctx.formularios.find((x) => x.id === formId);
  if (!f || !['cancelado', 'vencido'].includes(f.estado)) throw error(400, 'Solo para formularios cancelados o vencidos');
  await actualizarFilas('Formularios', [{ _row: f._row, estado: 'no_realizado' }]);
  return { ok: true };
}

export async function revisar(ctx, respuestaId, respuestaFinal, usuario) {
  const r = ctx.respuestas.find((x) => x.id === respuestaId);
  if (!r) throw error(404, 'Respuesta no encontrada');
  await actualizarFilas('Respuestas', [{ _row: r._row, revision: 'revisada', respuesta_final: respuestaFinal, revisado_por: usuario.email, revisado_at: iso(new Date()) }]);
  return { ok: true };
}

export async function registrarCruce(ctx, formId, coincide, usuario) {
  const f = ctx.formularios.find((x) => x.id === formId);
  if (!f) throw error(404, 'Formulario no encontrado');
  await actualizarFilas('Formularios', [{
    _row: f._row, cruce_resultado: coincide ? 'coincide' : 'no_coincide', cruce_por: usuario.email,
    ...(coincide ? {} : { estado: 'anulado' }),
  }]);
  return { ok: true };
}

// Datos para el panel (sin tokens ni códigos).
export function dataset(ctx, baseUrl = '') {
  return {
    config: ctx.config,
    preguntas: ctx.preguntas,
    tomas: ctx.tomas,
    formularios: ctx.formularios.map(({ token, codigo, _row, ...f }) => ({
      ...f, productos: parseJson(f.productos, []), sectores: parseJson(f.sectores, []), sectores_stock: parseJson(f.sectores_stock, []),
      link: token && ['enviado', 'abierto'].includes(f.estado) ? `${baseUrl}/${f.tipo === 'stock' ? 'conteo' : 'f'}/${token}` : '',
    })),
    tiendas: ctx.tiendas.map(({ _row, ...t }) => ({ ...t, link_tablet: t.clave ? `${baseUrl}/t/${t.clave}` : '' })),
    evidencias: ctx.evidencias.map(({ _row, ...e }) => e),
    respuestas: ctx.respuestas.map(({ _row, ...r }) => r),
    usuarios: ctx.usuarios.map(({ _row, ...u }) => u),
    conteos: ctx.conteos.map(({ _row, ...c }) => ({ ...c, reglas: parseJson(c.reglas, []), detalle: parseJson(c.detalle, {}) })),
    sincronizado: new Date().toISOString(),
  };
}
