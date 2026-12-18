// Control de stock: formulario aparte de la auditoría. Se arma por tienda con los productos marcados
// en la base de stock, se manda el link a mano y la IA cuenta cada producto (foto o video, al azar).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Boxes, Link2, Download, Send, Image as ImageIcon, RefreshCw, Camera, Video } from 'lucide-react';
import { useDatos } from '../lib/datos.jsx';
import { api } from '../lib/api.js';
import { Card, CardTitle, Tabla, Boton, Badge, Guion, Drawer, LinkCopiable, Aviso, Spinner } from '../components/ui.jsx';
import { fechaHora, hace, TONO_ESTADO, nombreEstado } from '../lib/format.js';
import { REGLAS_STOCK } from '../../shared/stock.js';

export default function Stock() {
  const { data, d, recargar } = useDatos();
  const [base, setBase] = useState(null);
  const [errorBase, setErrorBase] = useState(null);
  const [generando, setGenerando] = useState(null);
  const [generado, setGenerado] = useState(null);
  const [sel, setSel] = useState(null);
  const puede = ['admin', 'responsable'].includes(data.usuario?.rol);

  const cargarBase = useCallback(async () => {
    setErrorBase(null);
    try { setBase(await api.accion({ accion: 'stock_resumen' })); } catch (e) { setErrorBase(e.message); }
  }, []);
  useEffect(() => { cargarBase(); }, [cargarBase]);

  async function generar(tiendaId) {
    setGenerando(tiendaId);
    setGenerado(null);
    try {
      const r = await api.accion({ accion: 'control_stock', tienda: tiendaId });
      setGenerado({ ...r, tienda_id: tiendaId });
      await recargar();
    } catch (e) {
      setGenerado({ error: e.message, tienda_id: tiendaId });
    } finally {
      setGenerando(null);
    }
  }

  const enCurso = useMemo(() => new Set(d.controlesStock.filter((c) => ['enviado', 'abierto'].includes(c.estado)).map((c) => c.tienda_id)), [d]);
  const filasBase = useMemo(() => (base?.tiendas || [])
    .map((t) => ({ ...t, tienda: d.tiendaPorId[t.tienda_id] }))
    .filter((t) => t.tienda)
    .sort((a, b) => b.marcados - a.marcados || a.tienda.nombre.localeCompare(b.tienda.nombre)), [base, d]);

  const columnasBase = [
    { key: 'tienda', titulo: 'Tienda', valor: (t) => t.tienda.nombre, render: (t) => <div><div className="font-semibold text-tx">{t.tienda.nombre}</div><div className="text-[10px] text-muted">{t.tienda.pais}</div></div> },
    { key: 'productos', titulo: 'Productos en la base', num: true },
    { key: 'marcados', titulo: 'Marcados para contar', num: true, render: (t) => t.marcados ? <b className="text-marca">{t.marcados}</b> : <Guion /> },
    { key: 'actualizado_at', titulo: 'Actualizado', render: (t) => (t.actualizado_at ? hace(t.actualizado_at) : <Guion />) },
    {
      key: 'accion', titulo: '', render: (t) => (enCurso.has(t.tienda_id)
        ? <Badge tono="marca">En curso</Badge>
        : <Boton icon={Link2} variante="primario" disabled={!puede || !t.marcados} cargando={generando === t.tienda_id} onClick={(e) => { e.stopPropagation(); generar(t.tienda_id); }}>Generar link</Boton>),
    },
  ];

  const columnasControles = [
    { key: 'tienda', titulo: 'Tienda', valor: (f) => f.tienda.nombre, render: (f) => <div><div className="font-semibold text-tx">{f.tienda.nombre}</div><div className="text-[10px] text-muted">{f.id}</div></div> },
    { key: 'fechaRef', titulo: 'Enviado (local)', valor: (f) => f.fechaRef, render: (f) => <span className="tabular-nums">{fechaHora(f.fechaRef, f.tienda.timezone)}</span> },
    { key: 'estado', titulo: 'Estado', render: (f) => <Badge tono={TONO_ESTADO[f.estado]}>{nombreEstado(f.estado)}</Badge> },
    { key: 'productos', titulo: 'Productos', num: true, valor: (f) => f.conteos.length, render: (f) => `${f.evaluados} / ${f.conteos.length}` },
    { key: 'conDiferencia', titulo: 'Con diferencia', num: true, render: (f) => (f.evaluados ? <span className={f.conDiferencia ? 'text-mal font-bold' : 'text-ok font-bold'}>{f.conDiferencia}</span> : <Guion />) },
  ];
  const controles = [...d.controlesStock].sort((a, b) => String(b.fechaRef).localeCompare(a.fechaRef));

  return (
    <div className="space-y-4">
      <Card>
        <CardTitle icon={Boxes} extra={<Boton icon={RefreshCw} onClick={cargarBase}>Actualizar base</Boton>}>Productos para contar</CardTitle>
        <p className="text-xs text-tx2 mb-3">Sale de la base de stock: cada tienda cuenta los productos marcados (hasta {data.config.max_productos_stock || 8} por control). Cada producto se pide como foto o como video, al azar, y la tablet no muestra cuántos hay en sistema.</p>
        {generado && (generado.error
          ? <div className="mb-3"><Aviso tono="mal">{generado.error}</Aviso></div>
          : (
            <div className="mb-3 rounded-xl border border-ok/30 bg-ok-bg p-3 space-y-2">
              <div className="text-sm text-tx"><b>{d.tiendaPorId[generado.tienda_id]?.nombre}:</b> control listo con {generado.productos} productos{generado.quedaron_afuera ? ` (quedaron ${generado.quedaron_afuera} para el próximo)` : ''}. Copiá el link y mandalo a la tienda.</div>
              <LinkCopiable url={generado.link} />
            </div>
          ))}
        {errorBase ? <Aviso tono="mal">No se pudo leer la base de stock: {errorBase}</Aviso>
          : !base ? <Spinner texto="Leyendo la base de stock…" />
            : <Tabla columnas={columnasBase} filas={filasBase} densa vacio="La base de stock está vacía." />}
      </Card>

      <Card>
        <CardTitle icon={Boxes}>Controles de stock</CardTitle>
        <Tabla columnas={columnasControles} filas={controles} onFila={setSel} vacio="Todavía no se mandó ningún control de stock." />
      </Card>

      {sel && <DetalleControl control={d.controlesStock.find((c) => c.id === sel.id)} puede={puede} onCerrar={() => setSel(null)} />}
    </div>
  );
}

const tonoRegla = (v) => (String(v).toLowerCase() === 'si' ? 'ok' : String(v).toLowerCase() === 'no' ? 'mal' : 'neutro');
const textoRegla = (v) => (String(v).toLowerCase() === 'si' ? 'Cumple' : String(v).toLowerCase() === 'no' ? 'No cumple' : 'No se ve');

function DetalleControl({ control: f, puede, onCerrar }) {
  const [msg, setMsg] = useState(null);
  const [ocupado, setOcupado] = useState(null);
  if (!f) return null;
  async function hacer(cual, fn) {
    setOcupado(cual); setMsg(null);
    try { await fn(); setMsg({ tono: 'ok', texto: cual === 'slack' ? 'Reporte enviado a Slack.' : 'PDF descargado.' }); } catch (e) { setMsg({ tono: 'mal', texto: e.message }); } finally { setOcupado(null); }
  }
  return (
    <Drawer abierto onCerrar={onCerrar} titulo={`Control de stock · ${f.tienda.nombre}`} subtitulo={`${f.id} · ${fechaHora(f.fechaRef, f.tienda.timezone)}${f.dni ? ` · documento ${f.dni}` : ''}`}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tono={TONO_ESTADO[f.estado]}>{nombreEstado(f.estado)}</Badge>
          {f.estado === 'completado' && (
            <>
              <Boton icon={Download} cargando={ocupado === 'pdf'} onClick={() => hacer('pdf', () => api.descargarReporte(f.id))}>Descargar PDF</Boton>
              <Boton icon={Send} disabled={!puede} cargando={ocupado === 'slack'} onClick={() => hacer('slack', () => api.reporteSlack(f.id))}>{f.reporte_at && !String(f.reporte_at).startsWith('enviando') ? 'Reenviar a Slack' : 'Enviar a Slack'}</Boton>
            </>
          )}
        </div>
        {msg && <Aviso tono={msg.tono}>{msg.texto}</Aviso>}
        {f.link && <div><div className="text-[10px] uppercase font-bold text-muted mb-1">Link del control (un solo uso)</div><LinkCopiable url={f.link} /></div>}
        {f.conteos.map((c, i) => {
          const evs = f.evidencias.filter((e) => e.toma === c.id);
          const dif = Number(c.diferencia);
          return (
            <Card key={c.id}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="text-[10px] uppercase font-bold text-muted">Producto {i + 1}{c.categoria ? ` · ${c.categoria}` : ''}</div>
                  <div className="font-bold text-tx">{[c.producto, c.color].filter(Boolean).join(' ')}</div>
                  <div className="text-[11px] text-muted">{c.sku}</div>
                </div>
                <Badge tono="neutro">{c.modo === 'foto' ? <span className="inline-flex items-center gap-1"><Camera className="w-3 h-3" />Foto</span> : <span className="inline-flex items-center gap-1"><Video className="w-3 h-3" />Video</span>}</Badge>
              </div>
              {!evs.length ? <p className="text-xs text-muted mt-2">{f.estado === 'completado' ? 'No se cargó.' : 'Todavía no se cargó.'}</p>
                : !c.evaluado_at ? <p className="text-xs text-muted mt-2">{evs.some((e) => e.error) ? 'La IA no pudo contarlo; se reintenta solo.' : 'Contando con IA…'}</p>
                  : (
                    <div className="mt-3 grid sm:grid-cols-[1fr_auto] gap-3">
                      <div className="space-y-2">
                        <div className="flex flex-wrap gap-4 text-sm">
                          <div><div className="text-[10px] uppercase font-bold text-muted">Sistema</div><div className="font-bold tabular-nums">{c.stock_sistema}</div></div>
                          <div><div className="text-[10px] uppercase font-bold text-muted">Contadas</div><div className="font-bold tabular-nums">{c.contado}</div></div>
                          <div><div className="text-[10px] uppercase font-bold text-muted">Diferencia</div><div className={`font-bold tabular-nums ${dif === 0 ? 'text-ok' : 'text-mal'}`}>{dif === 0 ? 'Coincide' : `${dif > 0 ? '+' : ''}${dif}`}</div></div>
                          <div><div className="text-[10px] uppercase font-bold text-muted">Confianza</div><div className="tabular-nums">{c.confianza}</div></div>
                          <div><div className="text-[10px] uppercase font-bold text-muted">Etiquetas</div><Badge tono={c.etiqueta_coincide === 'SI' ? 'ok' : 'mal'}>{c.etiqueta_coincide === 'SI' ? 'Corresponden' : 'No corresponden'}</Badge></div>
                        </div>
                        <p className="text-xs text-tx2">{c.motivo}</p>
                        <ul className="space-y-1">
                          {(c.reglas || []).map((r) => (
                            <li key={r.id} className="text-xs flex gap-2 items-start">
                              <Badge tono={tonoRegla(r.cumple)}>{textoRegla(r.cumple)}</Badge>
                              <span><span className="text-tx">{REGLAS_STOCK.find((x) => x.id === r.id)?.texto || r.id}</span>{r.motivo ? <span className="text-muted"> · {r.motivo}</span> : null}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                      {c.captura && <FotoConteo id={c.id} />}
                    </div>
                  )}
            </Card>
          );
        })}
      </div>
    </Drawer>
  );
}

function FotoConteo({ id }) {
  const [url, setUrl] = useState(null);
  const [falla, setFalla] = useState(false);
  useEffect(() => { api.capturaConteo(id).then(setUrl).catch(() => setFalla(true)); }, [id]);
  if (falla) return null;
  return url
    ? <a href={url} target="_blank" rel="noreferrer"><img src={url} alt="" className="w-40 h-28 object-cover rounded-lg border border-borde" /></a>
    : <div className="w-40 h-28 rounded-lg bg-sec flex items-center justify-center text-muted"><ImageIcon className="w-5 h-5" /></div>;
}
