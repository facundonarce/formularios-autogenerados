// Drawer con el detalle de un formulario: datos, cadena de reenvíos, evidencias y respuestas por toma.
import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Video, Mic, CheckCircle2, AlertTriangle, Clock, ExternalLink, Sparkles, Loader2, ImageOff, X, Download, Send } from 'lucide-react';
import { api } from '../lib/api.js';
import { useDatos } from '../lib/datos.jsx';
import { Drawer, Card, CardTitle, Badge, Tabla, Guion, LinkCopiable, Boton, Aviso } from './ui.jsx';
import { fechaHora, pct, colorPct, TONO_ESTADO, nombreEstado } from '../lib/format.js';
import { esNegativa, NO_RELEVABLE, norm } from '../../shared/logic.js';
import { MODULOS } from '../../shared/catalog.js';

export function BadgeRespuesta({ pregunta, valor }) {
  if (!valor) return <Guion />;
  if (norm(valor) === NO_RELEVABLE) return <Badge tono="neutro">No se ve</Badge>;
  return <Badge tono={esNegativa(pregunta, valor) ? 'mal' : 'ok'}>{valor}</Badge>;
}

function Dato({ k, v }) {
  return <div><div className="text-[10px] uppercase font-bold text-muted">{k}</div><div className="text-xs text-tx mt-0.5">{v || <Guion />}</div></div>;
}

export default function DetalleFormulario({ form, onCerrar }) {
  const { d, data, accion } = useDatos();
  const [reev, setReev] = useState({ cargando: false, msg: null });
  if (!form) return null;
  // Tomas (no videos) con error de la IA o que quedaron sin evaluar más de 6 minutos.
  const conError = new Set(form.evidencias.filter((e) => e.error || (!e.evaluado_at && Date.now() - Date.parse(e.creado_at || 0) > 6 * 60000)).map((e) => e.toma)).size;
  const puede = ['admin', 'responsable'].includes(data.usuario?.rol);
  async function reevaluar() {
    setReev({ cargando: true, msg: null });
    try {
      const r = await accion({ accion: 'reevaluar', formulario: form.id });
      setReev({ cargando: false, msg: { tono: r.errores?.length ? 'mal' : 'ok', texto: r.errores?.length ? `Evaluadas ${r.evaluadas}. Errores: ${r.errores.join(' · ')}` : `Listo: ${r.evaluadas} tomas evaluadas.` } });
    } catch (e) {
      setReev({ cargando: false, msg: { tono: 'mal', texto: e.message } });
    }
  }
  const umbral = Number(data.config.umbral_confianza);
  const tz = form.tienda.timezone;
  const tomas = String(form.tomas || '').split(',').filter(Boolean);

  return (
    <Drawer abierto onCerrar={onCerrar} titulo={`${form.tienda.nombre} · ${form.tipo === 'mensual' ? 'Relevamiento mensual' : 'Formulario semanal'}`}
      subtitulo={`${form.id} · hora local de la tienda (${tz.replace('America/', '').replace(/_/g, ' ')})`}>
      <Card>
        <div className="flex flex-wrap items-center gap-2 mb-4">
          <Badge tono={TONO_ESTADO[form.estado]}>{nombreEstado(form.estado)}</Badge>
          {Number(form.reenvio_n) > 0 && <Badge tono="marca">Reenvío {form.reenvio_n}</Badge>}
          {form.cruce_camaras === 'SI' && <Badge tono={form.cruce_resultado === 'no_coincide' ? 'mal' : form.cruce_resultado ? 'ok' : 'medio'}>Cruce cámaras: {form.cruce_resultado ? form.cruce_resultado.replace('_', ' ') : 'pendiente'}</Badge>}
          {form.puntaje?.total != null && <span className={`ml-auto text-xl font-bold tabular-nums ${colorPct(form.puntaje.total)}`}>{pct(form.puntaje.total)}</span>}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Dato k="Programado" v={fechaHora(form.programado_para, tz)} />
          <Dato k="Enviado" v={fechaHora(form.enviado_at, tz)} />
          <Dato k="Abierto" v={fechaHora(form.abierto_at, tz)} />
          <Dato k="Completado" v={fechaHora(form.completado_at, tz)} />
          {form.cancel_motivo && <Dato k="Motivo de cancelación" v={form.cancel_motivo} />}
          {form.reenviado_por && <Dato k="Reenviado por" v={form.reenviado_por} />}
          <Dato k="Reenvíos usados" v={`${form.reenviosUsados} de ${d.max}`} />
        </div>
        {(form.dni || form.selfie_id || form.estado === 'completado') && <Identificacion form={form} tz={tz} puedeEnviar={puede} />}
        {form.link && (
          <div className="mt-4">
            <div className="text-[10px] uppercase font-bold text-muted mb-1">Link del formulario (un solo uso)</div>
            <LinkCopiable url={form.link} />
          </div>
        )}
        {form.productos?.length > 0 && (
          <div className="mt-4">
            <div className="text-[10px] uppercase font-bold text-muted mb-1">Productos pedidos en T3</div>
            <ul className="text-xs text-tx2 list-disc pl-4 space-y-0.5">{form.productos.map((p) => <li key={p}>{p}</li>)}</ul>
          </div>
        )}
        {form.sectores?.length > 0 && (
          <div className="mt-4">
            <div className="text-[10px] uppercase font-bold text-muted mb-1">Sectores del depósito pedidos en T6</div>
            <div className="text-xs text-tx2">{form.sectores.join(' · ')}</div>
          </div>
        )}
        {form.sectores_stock?.length > 0 && (
          <div className="mt-4">
            <div className="text-[10px] uppercase font-bold text-muted mb-1">Sectores de producto pedidos en T6</div>
            <div className="text-xs text-tx2">{form.sectores_stock.join(' · ')}</div>
          </div>
        )}
      </Card>

      {conError > 0 && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-tx2"><b className="text-mal">{conError} {conError === 1 ? 'toma quedó' : 'tomas quedaron'} sin evaluar</b> por un error o una demora de la IA. Los videos están guardados en Drive y se reintentan solos cada 5 minutos (hasta 6 veces), o podés reintentar ahora.</div>
            <Boton variante="primario" icon={Sparkles} cargando={reev.cargando} disabled={!puede} onClick={reevaluar}>Reevaluar con IA</Boton>
          </div>
          {reev.msg && <div className="mt-3"><Aviso tono={reev.msg.tono}>{reev.msg.texto}</Aviso></div>}
        </Card>
      )}

      {form.puntaje && (
        <Card>
          <CardTitle>Puntaje por módulo</CardTitle>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {MODULOS.map((m) => {
              const x = form.puntaje.modulos[m];
              return (
                <div key={m} className="rounded-xl border border-borde p-2.5" title={x.pct != null ? `En juego: ${x.enJuego.toFixed(1)} | Descuento: ${x.descuento.toFixed(1)}` : ''}>
                  <div className="text-[10px] text-muted uppercase font-bold">{m}</div>
                  <div className={`text-base font-bold tabular-nums ${colorPct(x.pct)}`}>{pct(x.pct)}</div>
                  <div className="text-[10px] text-muted tabular-nums">{x.evaluadas ? `${x.incidencias} inc. / ${x.evaluadas}` : 'sin evaluar'}</div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {form.cadena.length > 1 && (
        <Card>
          <CardTitle>Cadena de reenvíos</CardTitle>
          <div className="space-y-1.5">
            {[...form.cadena].sort((a, b) => Number(a.reenvio_n || 0) - Number(b.reenvio_n || 0)).map((x) => (
              <div key={x.id} className={`flex items-center gap-2 text-xs ${x.id === form.id ? 'font-bold text-tx' : 'text-tx2'}`}>
                <span className="w-20">{Number(x.reenvio_n) ? `Reenvío ${x.reenvio_n}` : 'Original'}</span>
                <Badge tono={TONO_ESTADO[x.estado]}>{nombreEstado(x.estado)}</Badge>
                <span className="text-muted tabular-nums">{fechaHora(x.enviado_at || x.programado_para, tz)}</span>
                <span className="text-muted">· {String(x.tomas).replace(/,/g, ', ')}</span>
              </div>
            ))}
          </div>
        </Card>
      )}

      {tomas.map((tid) => {
        const toma = d.tomaPorId[tid] || { nombre: tid };
        const evs = form.evidencias.filter((e) => e.toma === tid);
        // Formulario terminado sin esta toma: si duró todo el tiempo disponible, fue porque se terminó el tiempo.
        const duro = (Date.parse(form.completado_at) - Date.parse(form.abierto_at)) / 60000;
        const sinEvidencia = form.estado !== 'completado' ? 'Sin evidencia'
          : duro >= Number(data.config?.ventana_completar_min || 10) - 0.2 ? 'No se grabó: se terminó el tiempo' : 'No se grabó';
        const ev = evs[0];
        const segs = evs.reduce((acc, e) => acc + (Number(e.segundos) || 0), 0);
        const analizando = evs.length > 0 && evs.every((e) => !e.evaluado_at && !e.error);
        const resp = form.respuestas.filter((r) => d.preguntaPorNum[Number(r.pregunta)]?.toma === tid && d.preguntaPorNum[Number(r.pregunta)]?.tratamiento !== 'excluida');
        return (
          <Card key={tid}>
            <CardTitle icon={Video} extra={ev ? (
              <span className="flex items-center gap-2 text-[11px] text-muted">
                {evs.length > 1 && <span>{evs.length} videos</span>}
                <span className="tabular-nums">{segs}s</span>
                {analizando && <Badge tono="medio"><Loader2 className="w-3 h-3 mr-0.5 girar" />Analizando con IA</Badge>}
              </span>
            ) : <Badge tono={form.estado === 'completado' ? 'mal' : 'neutro'}>{sinEvidencia}</Badge>}>{tid} · {toma.nombre}</CardTitle>
            {evs.some((e) => e.url) ? (
              <div className={`grid gap-2 mb-3 ${evs.length > 1 ? 'grid-cols-2 sm:grid-cols-3' : ''}`}>
                {evs.filter((e) => e.url).map((e, i) => (
                  <a key={e.id} href={e.url} target="_blank" rel="noreferrer" className={`flex items-center justify-center gap-2 rounded-xl border border-borde bg-sec ${evs.length > 1 ? 'h-14' : 'h-20'} text-xs font-semibold text-marca hover:bg-marca-bg`}>
                    <Video className="w-4 h-4" /> {evs.length > 1 ? `Video ${i + 1}${e.segundos ? ` · ${e.segundos}s` : ''}` : 'Ver video en Google Drive'} <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                ))}
              </div>
            ) : ev ? (
              <div className="rounded-xl border border-dashed border-borde bg-sec h-28 mb-3 flex items-center justify-center text-[11px] text-muted">
                <Video className="w-4 h-4 mr-1.5" /> Video de la toma (en el modo demo no hay archivos)
              </div>
            ) : null}
            {ev?.error && <div className="text-[11px] text-mal mb-2">Error al evaluar{/^\[(\d+)\]/.test(ev.error) ? ` (intento ${ev.error.match(/^\[(\d+)\]/)[1]})` : ''}: {ev.error.replace(/^\[\d+\]\s*/, '')}</div>}
            {resp.length > 0 && (
              <Tabla densa columnas={[
                { key: 'pregunta', titulo: 'N°', render: (r) => r.pregunta },
                { key: 'texto', titulo: 'Pregunta', ancho: 260, render: (r) => <span className="text-tx">{d.preguntaPorNum[Number(r.pregunta)]?.texto}</span> },
                { key: 'respuesta', titulo: 'IA', render: (r) => <BadgeRespuesta pregunta={d.preguntaPorNum[Number(r.pregunta)]} valor={r.respuesta} /> },
                { key: 'confianza', titulo: 'Conf.', num: true, render: (r) => <span className={Number(r.confianza) < umbral ? 'text-medio font-semibold' : ''}>{r.confianza}</span> },
                { key: 'final', titulo: 'Final', render: (r) => r.revision === 'pendiente'
                  ? <Badge tono="medio"><Clock className="w-3 h-3 mr-0.5" />Revisar</Badge>
                  : <BadgeRespuesta pregunta={d.preguntaPorNum[Number(r.pregunta)]} valor={r.respuesta_final || r.respuesta} /> },
                { key: 'motivo', titulo: 'Motivo', ancho: 200, render: (r) => (
                  <div>
                    <span className="text-[11px]">{r.motivo}{Number(r.segundo) >= 0 ? <span className="text-muted"> · seg. {r.segundo}</span> : ''}</span>
                    {Number(r.segundo) >= 0 && esNegativa(d.preguntaPorNum[Number(r.pregunta)] || {}, r.respuesta) && (
                      <Captura respuesta={r} pregunta={d.preguntaPorNum[Number(r.pregunta)]} />
                    )}
                  </div>
                ) },
              ]} filas={resp} />
            )}
          </Card>
        );
      })}
    </Drawer>
  );
}

/* ---------------- Captura de una incidencia ---------------- */
// Miniatura del cuadro del video en el segundo que marcó la IA. Al tocarla se ve en grande.
function Captura({ respuesta, pregunta }) {
  const [url, setUrl] = useState(null);
  const [estado, setEstado] = useState('cargando'); // cargando | lista | error | sin
  const [grande, setGrande] = useState(false);

  useEffect(() => {
    let vivo = true;
    api.captura(respuesta.id)
      .then((u) => { if (!vivo) return; if (u) { setUrl(u); setEstado('lista'); } else setEstado('sin'); })
      .catch(() => vivo && setEstado('error'));
    return () => { vivo = false; };
  }, [respuesta.id]);

  useEffect(() => {
    if (!grande) return;
    const esc = (e) => e.key === 'Escape' && setGrande(false);
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [grande]);

  if (estado === 'sin') return null;
  if (estado === 'cargando') {
    return <div className="mt-1.5 w-28 h-16 rounded-lg bg-sec border border-borde flex items-center justify-center"><Loader2 className="w-4 h-4 text-muted girar" /></div>;
  }
  if (estado === 'error') {
    return <div className="mt-1.5 inline-flex items-center gap-1 text-[10px] text-muted"><ImageOff className="w-3.5 h-3.5" />Sin captura</div>;
  }
  return (
    <>
      <button type="button" onClick={() => setGrande(true)} className="mt-1.5 block rounded-lg overflow-hidden border border-borde hover:border-marca bg-tx" title="Ver captura">
        <img src={url} alt={`Captura en el segundo ${respuesta.segundo}`} className="h-16 max-w-[8rem] object-contain" />
      </button>
      {grande && createPortal(
        <div className="fixed inset-0 z-[100] bg-tx/80 flex items-center justify-center p-4" onClick={() => setGrande(false)}>
          <div className="relative max-w-4xl w-full" onClick={(e) => e.stopPropagation()}>
            <button type="button" onClick={() => setGrande(false)} className="absolute -top-10 right-0 text-white/80 hover:text-white" aria-label="Cerrar"><X className="w-6 h-6" /></button>
            <img src={url} alt="" className="mx-auto max-h-[75vh] rounded-xl object-contain bg-black" />
            <div className="mt-3 text-center text-sm text-white">
              <div className="font-semibold">{pregunta?.texto_incidencia || pregunta?.texto}</div>
              <div className="text-white/75 text-xs mt-1">{respuesta.motivo} · seg. {respuesta.segundo}</div>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

/* ---------------- Identificación (DNI + selfie) y PDF ---------------- */
function Identificacion({ form, tz, puedeEnviar }) {
  const [url, setUrl] = useState(null);
  const [grande, setGrande] = useState(false);
  const [pdf, setPdf] = useState({ cargando: false, error: null });
  useEffect(() => {
    let vivo = true;
    if (form.selfie_id) api.selfie(form.id).then((u) => vivo && setUrl(u)).catch(() => {});
    return () => { vivo = false; };
  }, [form.id, form.selfie_id]);
  async function bajar() {
    setPdf({ cargando: true, error: null });
    try { await api.descargarReporte(form.id); setPdf({ cargando: false, error: null }); } catch (e) { setPdf({ cargando: false, error: e.message }); }
  }
  const [envio, setEnvio] = useState({ cargando: false, msg: null, cuando: null });
  async function mandar() {
    setEnvio({ cargando: true, msg: null, cuando: null });
    try { await api.reporteSlack(form.id); setEnvio({ cargando: false, msg: { tono: 'ok', texto: 'Enviado al canal de reportes.' }, cuando: new Date().toISOString() }); } catch (e) { setEnvio({ cargando: false, msg: { tono: 'mal', texto: e.message }, cuando: null }); }
  }
  const reporteAt = envio.cuando || form.reporte_at;
  const enviado = reporteAt && !String(reporteAt).startsWith('enviando:');
  return (
    <div className="mt-4 flex flex-wrap items-center gap-4 rounded-xl border border-borde p-3">
      {form.selfie_id && (url
        ? <button type="button" onClick={() => setGrande(true)} title="Ver selfie"><img src={url} alt="Selfie" className="w-16 h-16 rounded-full object-cover border border-borde" /></button>
        : <div className="w-16 h-16 rounded-full bg-sec border border-borde" />)}
      <div className="grid grid-cols-2 gap-x-6 gap-y-1">
        {form.dni && <Dato k="DNI" v={form.dni} />}
        {form.iniciado_at && <Dato k="Empezó (selfie)" v={fechaHora(form.iniciado_at, tz)} />}
        <Dato k="Reporte en Slack" v={enviado ? fechaHora(reporteAt, tz) : form.estado === 'completado' && form.iniciado_at ? 'Cuando termine la IA' : 'No enviado'} />
      </div>
      {form.estado === 'completado' && (
        <div className="ml-auto flex flex-col items-end gap-1">
          <div className="flex gap-2">
            <Boton variante="secundario" icon={Download} cargando={pdf.cargando} onClick={bajar}>Descargar PDF</Boton>
            {puedeEnviar && <Boton variante="secundario" icon={Send} cargando={envio.cargando} onClick={mandar}>{enviado ? 'Reenviar a Slack' : 'Enviar a Slack'}</Boton>}
          </div>
          {pdf.error && <span className="text-[11px] text-mal">{pdf.error}</span>}
          {envio.msg && <span className={`text-[11px] ${envio.msg.tono === 'ok' ? 'text-ok' : 'text-mal'}`}>{envio.msg.texto}</span>}
        </div>
      )}
      {grande && url && createPortal(
        <div className="fixed inset-0 z-[100] bg-tx/80 flex items-center justify-center p-4" onClick={() => setGrande(false)}>
          <img src={url} alt="Selfie" className="max-h-[80vh] max-w-full rounded-xl" />
        </div>,
        document.body,
      )}
    </div>
  );
}
