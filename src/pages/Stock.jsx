// Control de stock: formulario aparte de la auditoría. Se cargan los SKUs y la cantidad esperada, se manda el link a mano
// y la IA cuenta cada producto en el video y ubica los carteles de los sectores.
import { useEffect, useState } from 'react';
import { Boxes, Download, Send, Sparkles, RotateCcw, XCircle, Image as ImageIcon } from 'lucide-react';
import { useDatos } from '../lib/datos.jsx';
import { api } from '../lib/api.js';
import { Card, CardTitle, Tabla, Boton, Badge, Guion, Drawer, LinkCopiable, Aviso, Modal } from '../components/ui.jsx';
import GenerarControl from '../components/GenerarControl.jsx';
import { fechaHora, TONO_ESTADO, nombreEstado } from '../lib/format.js';
import { almacenDe, skuAparte, textoRegla as nombreRegla, motivoSector, esConteo, claseDe, nombreParte, resultadoConteo, resultadoSector, sectoresParte } from '../../shared/stock.js';

export default function Stock() {
  const { data, d, accion } = useDatos();
  const [sel, setSel] = useState(null);
  const [cancelar, setCancelar] = useState(null); // control a confirmar
  const [ocupado, setOcupado] = useState(null); // id del control
  const [msg, setMsg] = useState(null);
  const puede = ['admin', 'responsable'].includes(data.usuario?.rol);

  async function hacer(f, cual) {
    setOcupado(f.id); setMsg(null);
    try {
      const r = await accion({ accion: cual, formulario: f.id });
      setMsg(cual === 'cancelar_control'
        ? { tono: 'ok', texto: `Control de ${f.tienda.nombre} cancelado: el link ya no funciona. Podés mandarle otro.` }
        : { tono: 'ok', texto: `Control enviado de nuevo a ${f.tienda.nombre}, con los mismos SKUs y sectores. Aparece en la tablet de la tienda o mandá este link:`, link: r.link });
    } catch (e) { setMsg({ tono: 'mal', texto: e.message }); } finally { setOcupado(null); setCancelar(null); }
  }

  const columnasControles = [
    { key: 'tienda', titulo: 'Tienda', valor: (f) => f.tienda.nombre, render: (f) => <div><div className="font-semibold text-tx">{f.tienda.nombre}</div><div className="text-[10px] text-muted">{f.id}</div></div> },
    { key: 'fechaRef', titulo: 'Enviado (local)', valor: (f) => f.fechaRef, render: (f) => <span className="tabular-nums">{fechaHora(f.fechaRef, f.tienda.timezone)}</span> },
    { key: 'estado', titulo: 'Estado', render: (f) => <Badge tono={TONO_ESTADO[f.estado]}>{nombreEstado(f.estado)}</Badge> },
    { key: 'productos', titulo: 'Productos', num: true, valor: (f) => f.contar, render: (f) => `${f.evaluados} / ${f.contar}` },
    { key: 'alertas', titulo: 'Alertas', num: true, render: (f) => (f.evaluados ? <><span className={f.alertas ? 'text-mal font-bold' : 'text-ok font-bold'}>{f.alertas}</span>{f.revisar > 0 && <div className="text-[10px] text-muted">{f.revisar} para revisar</div>}</> : <Guion />) },
    {
      key: 'acciones', titulo: '', render: (f) => (
        <div className="flex justify-end" onClick={(e) => e.stopPropagation()}>
          {['enviado', 'abierto'].includes(f.estado) && <Boton variante="peligro" icon={XCircle} disabled={!puede || !!ocupado} onClick={() => setCancelar(f)}>Cancelar</Boton>}
          {['cancelado', 'vencido', 'no_realizado'].includes(f.estado) && <Boton icon={RotateCcw} disabled={!puede || !!ocupado} cargando={ocupado === f.id} onClick={() => hacer(f, 'reenviar_control')}>Volver a enviar</Boton>}
        </div>
      ),
    },
  ];
  const controles = [...d.controlesStock].sort((a, b) => String(b.fechaRef).localeCompare(a.fechaRef));

  return (
    <div className="grid lg:grid-cols-3 gap-4 items-start">
      <Card className="lg:col-span-2">
        <CardTitle icon={Boxes}>Controles de stock</CardTitle>
        {msg && <div className="mb-3 space-y-2"><Aviso tono={msg.tono}>{msg.texto}</Aviso>{msg.link && <LinkCopiable url={msg.link} />}</div>}
        <Tabla columnas={columnasControles} filas={controles} onFila={setSel} vacio="Todavía no se mandó ningún control de stock." />
      </Card>
      <GenerarControl />
      <Modal abierto={!!cancelar} onCerrar={() => setCancelar(null)} titulo="Cancelar control de stock">
        {cancelar && (
          <div className="space-y-4">
            <p className="text-xs text-tx2">
              {cancelar.estado === 'abierto'
                ? `${cancelar.tienda.nombre} ya lo abrió. Si lo cancelás, no va a poder seguir grabando y lo que falta se pierde.`
                : `El link que recibió ${cancelar.tienda.nombre} deja de funcionar.`} No se puede deshacer, pero después podés mandarle otro.
            </p>
            <div className="flex justify-end gap-2">
              <Boton onClick={() => setCancelar(null)}>Volver</Boton>
              <Boton variante="peligro" cargando={!!ocupado} onClick={() => hacer(cancelar, 'cancelar_control')}>Cancelar control</Boton>
            </div>
          </div>
        )}
      </Modal>
      {sel && <DetalleControl control={d.controlesStock.find((c) => c.id === sel.id)} puede={puede} umbral={data.config.umbral_confianza} onCerrar={() => setSel(null)} />}
    </div>
  );
}

const tonoRegla = (v) => (String(v).toLowerCase() === 'si' ? 'ok' : String(v).toLowerCase() === 'no' ? 'mal' : 'neutro');
const textoRegla = (v) => (String(v).toLowerCase() === 'si' ? 'Cumple' : String(v).toLowerCase() === 'no' ? 'No cumple' : 'No se ve');

function DetalleControl({ control: f, puede, umbral, onCerrar }) {
  const { accion } = useDatos();
  const [msg, setMsg] = useState(null);
  const [ocupado, setOcupado] = useState(null);
  if (!f) return null;
  async function hacer(cual, fn) {
    setOcupado(cual); setMsg(null);
    try { await fn(); setMsg({ tono: 'ok', texto: cual === 'slack' ? 'Reporte enviado a Slack.' : 'PDF descargado.' }); } catch (e) { setMsg({ tono: 'mal', texto: e.message }); } finally { setOcupado(null); }
  }
  // Usa los mismos videos y reemplaza el resultado anterior de esa parte.
  async function reevaluar(c) {
    setOcupado(c.id); setMsg(null);
    try {
      const r = await accion({ accion: 'reevaluar', formulario: f.id, toma: c.id });
      setMsg(r.errores.length ? { tono: 'mal', texto: `La IA no pudo reevaluar: ${r.errores.join('; ')}` } : { tono: 'ok', texto: `${nombreParte(c)}: resultado actualizado.` });
    } catch (e) { setMsg({ tono: 'mal', texto: e.message }); } finally { setOcupado(null); }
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
          const res = esConteo(c) && c.evaluado_at ? resultadoConteo(c, umbral) : null;
          return (
            <Card key={c.id}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="text-[10px] uppercase font-bold text-muted">Parte {i + 1} · {claseDe(c)}</div>
                  <div className="font-bold text-tx">{nombreParte(c)}</div>
                  {skuAparte(c) && <div className="text-[11px] text-muted">{c.sku}</div>}
                  {almacenDe(c) && <div className="text-xs text-tx2 mt-0.5">Almacén: <b className="text-tx">{almacenDe(c).nombre}</b></div>}
                </div>
                <div className="flex items-center gap-2">
                  {res && <Badge tono={res.tono}>{res.texto}</Badge>}
                  {res && c.detalle?.papel && c.detalle.papel !== res.texto && <Badge tono="mal">{c.detalle.papel}</Badge>}
                  {f.estado === 'completado' && c.evaluado_at && evs.length > 0 && (
                    <Boton icon={Sparkles} disabled={!puede || !!ocupado} cargando={ocupado === c.id} onClick={() => reevaluar(c)}>Reevaluar con IA</Boton>
                  )}
                </div>
              </div>
              {!evs.length ? <p className="text-xs text-muted mt-2">{f.estado === 'completado' ? 'No se cargó.' : 'Todavía no se cargó.'}</p>
                : !c.evaluado_at ? <p className="text-xs text-muted mt-2">{evs.some((e) => e.error) ? 'La IA no pudo evaluarlo; se reintenta solo.' : 'Evaluando con IA…'}</p>
                  : esConteo(c) ? <Conteo c={c} /> : <Sectores c={c} />}
            </Card>
          );
        })}
      </div>
    </Drawer>
  );
}

function Dato({ titulo, children }) {
  return <div><div className="text-[10px] uppercase font-bold text-muted">{titulo}</div><div className="font-bold tabular-nums">{children}</div></div>;
}

function Conteo({ c }) {
  const codigos = c.detalle?.codigos || [];
  return (
    <div className="mt-3 grid sm:grid-cols-[1fr_auto] gap-3">
      <div className="space-y-2">
        <div className="flex flex-wrap gap-4 text-sm">
          <Dato titulo="Esperadas">{c.stock_sistema}</Dato>
          <Dato titulo="Contadas">{c.contado}</Dato>
          <Dato titulo="Etiquetas leídas">{c.detalle?.etiquetas_leidas ?? '-'}</Dato>
          <Dato titulo="Confianza">{c.confianza}</Dato>
          <Dato titulo="Etiquetas"><Badge tono={c.etiqueta_coincide === 'SI' ? 'ok' : 'mal'}>{c.etiqueta_coincide === 'SI' ? 'Corresponden' : 'No corresponden'}</Badge></Dato>
        </div>
        <p className="text-xs text-tx2">{c.motivo}{codigos.length > 0 && <span className="text-muted"> · Códigos leídos: {codigos.join(', ')}</span>}</p>
        <ul className="space-y-1">
          {(c.reglas || []).map((r) => (
            <li key={r.id} className="text-xs flex gap-2 items-start">
              <Badge tono={tonoRegla(r.cumple)}>{textoRegla(r.cumple)}</Badge>
              <span><span className="text-tx">{nombreRegla(r.id)}</span>{r.motivo ? <span className="text-muted"> · {r.motivo}</span> : null}</span>
            </li>
          ))}
        </ul>
      </div>
      {c.captura && <FotoConteo id={c.id} />}
    </div>
  );
}

function Sectores({ c }) {
  return (
    <ul className="mt-3 divide-y divide-borde">
      {sectoresParte(c).map((s, i) => {
        const res = resultadoSector(s);
        return (
          <li key={s.sector} className="py-2 flex flex-wrap justify-between gap-3">
            <div className="flex-1 min-w-52 space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-semibold text-tx">{s.sector}</span>
                <Badge tono={res.tono}>{res.texto}</Badge>
                {c.clase === 'sectores_producto' && s.posicion && <Badge tono="neutro">Cartel: {s.posicion.toLowerCase()}</Badge>}
              </div>
              <p className="text-xs text-tx2">{motivoSector(s)}<span className="text-muted"> · confianza {s.confianza}</span></p>
            </div>
            {s.captura && <FotoConteo id={c.id} sector={i} />}
          </li>
        );
      })}
    </ul>
  );
}

function FotoConteo({ id, sector }) {
  const [url, setUrl] = useState(null);
  const [falla, setFalla] = useState(false);
  useEffect(() => { api.capturaConteo(id, sector).then(setUrl).catch(() => setFalla(true)); }, [id, sector]);
  if (falla) return null;
  return url
    ? <a href={url} target="_blank" rel="noreferrer"><img src={url} alt="" className="w-40 h-28 object-cover rounded-lg border border-borde" /></a>
    : <div className="w-40 h-28 rounded-lg bg-sec flex items-center justify-center text-muted"><ImageIcon className="w-5 h-5" /></div>;
}
