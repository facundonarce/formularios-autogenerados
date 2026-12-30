// Arma un control de stock para una tienda: qué SKUs contar, cuántas unidades tiene que haber y qué sectores mostrar.
// Se usa en Programación y en Control de stock.
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Boxes, Link2 } from 'lucide-react';
import { useDatos } from '../lib/datos.jsx';
import { Card, CardTitle, Selector, Boton, Aviso, LinkCopiable } from './ui.jsx';
import { SECTORES_STOCK, sectoresDeTienda } from '../../shared/catalog.js';
import { elegirSectores, vencioSinAbrir } from '../../shared/logic.js';
import { ALMACENES, sectoresParte } from '../../shared/stock.js';

const vacios = (n) => Array.from({ length: n }, () => ({ sku: '', nombre: '', cantidad: '', almacen: '' }));
const campo = 'rounded-xl border border-borde px-3 py-2 text-sm text-tx w-full min-w-0 focus:outline-none focus:border-marca';

export default function GenerarControl() {
  const { data, d, accion } = useDatos();
  const max = Number(data.config.max_productos_stock) || 3;
  const [tiendaId, setTiendaId] = useState(data.tiendas[0]?.id);
  const [productos, setProductos] = useState(() => vacios(max));
  const [cambios, setCambios] = useState({}); // sectores tocados a mano; sin tocar, van los sugeridos
  const [ocupado, setOcupado] = useState(false);
  const [msg, setMsg] = useState(null);
  const tienda = d.tiendaPorId[tiendaId];
  const enCurso = d.controlesStock.some((c) => c.tienda_id === tiendaId && ['enviado', 'abierto'].includes(c.estado) && !vencioSinAbrir(c, data.config));

  // Sugeridos: 3 de cada clase, primero los que la tienda no muestra hace más tiempo en un control de stock.
  const sugeridos = useMemo(() => {
    const previos = d.controlesStock.filter((c) => c.tienda_id === tiendaId).sort((a, b) => String(b.fechaRef).localeCompare(String(a.fechaRef)));
    const historial = (clase) => previos.map((f) => f.conteos.filter((c) => c.clase === clase).flatMap(sectoresParte).map((s) => s.sector));
    return {
      sectores_producto: elegirSectores({ sectores: SECTORES_STOCK, historial: historial('sectores_producto'), n: 3 }),
      sectores_estado: elegirSectores({ sectores: sectoresDeTienda(tienda), historial: historial('sectores_estado'), n: 3 }),
    };
  }, [d, tienda, tiendaId]);
  const elegidos = { ...sugeridos, ...cambios };

  if (!['admin', 'responsable'].includes(data.usuario?.rol) || !tienda) return null;

  const editar = (i, k, v) => setProductos((ps) => ps.map((p, j) => (j === i ? { ...p, [k]: v } : p)));
  const alternar = (clase, s) => setCambios((c) => ({ ...c, [clase]: elegidos[clase].includes(s) ? elegidos[clase].filter((x) => x !== s) : [...elegidos[clase], s] }));
  const cargados = productos.filter((p) => p.sku.trim() || p.nombre.trim() || p.cantidad || p.almacen);
  const listo = cargados.length > 0 && cargados.every((p) => p.sku.trim() && Number(p.cantidad) >= 1 && p.almacen);

  async function generar() {
    setOcupado(true);
    setMsg(null);
    try {
      const r = await accion({ accion: 'control_stock', tienda: tiendaId, productos: cargados, ...elegidos });
      setMsg({ tono: 'ok', texto: `Control listo para ${tienda.nombre}. Aparece en la tablet de la tienda (pantalla de espera) o mandá este link:`, link: r.link });
      setProductos(vacios(max));
      setCambios({});
    } catch (e) { setMsg({ tono: 'mal', texto: e.message }); } finally { setOcupado(false); }
  }

  const chips = (clase, titulo, lista) => (
    <fieldset>
      <legend className="text-xs font-bold text-tx mb-1.5">{titulo}</legend>
      <div className="flex flex-wrap gap-1.5">
        {lista.map((s) => {
          const si = elegidos[clase].includes(s);
          return (
            <button key={s} type="button" aria-pressed={si} onClick={() => alternar(clase, s)}
              className={`rounded-lg border px-2 py-1 text-xs ${si ? 'border-marca bg-marca-bg text-marca font-semibold' : 'border-borde bg-white text-tx2'}`}>{s}</button>
          );
        })}
      </div>
    </fieldset>
  );

  return (
    <Card>
      <CardTitle icon={Boxes}>Generar control de stock</CardTitle>
      <div className="space-y-4">
        <Selector value={tiendaId} onChange={(v) => { setTiendaId(v); setCambios({}); setMsg(null); }} opciones={data.tiendas.map((t) => ({ value: t.id, label: t.nombre }))} />
        <div className="space-y-2">
          <div className="text-xs font-bold text-tx">SKUs a contar</div>
          {productos.map((p, i) => (
            <div key={i} className="grid grid-cols-[1fr_7.5rem] gap-1.5 rounded-xl bg-sec p-2">
              <input className={campo} aria-label={`SKU ${i + 1}`} placeholder={`SKU ${i + 1}`} value={p.sku} onChange={(e) => editar(i, 'sku', e.target.value)} />
              <input className={campo} aria-label={`Cantidad ${i + 1}`} placeholder="Cantidad" type="number" min="1" step="1" inputMode="numeric" value={p.cantidad} onChange={(e) => editar(i, 'cantidad', e.target.value)} />
              <input className={`${campo} col-span-2`} aria-label={`Nombre ${i + 1}`} placeholder="Nombre y color (lo ve la tienda)" value={p.nombre} onChange={(e) => editar(i, 'nombre', e.target.value)} />
              <select className={`${campo} col-span-2 bg-white ${p.almacen ? '' : 'text-muted'}`} aria-label={`Almacén ${i + 1}`} value={p.almacen} onChange={(e) => editar(i, 'almacen', e.target.value)}>
                <option value="">Elegí el almacén</option>
                {ALMACENES.map((a) => <option key={a.codigo} value={a.codigo}>{a.sinCodigo ? a.nombre : `${a.codigo}: ${a.nombre}`}</option>)}
              </select>
            </div>
          ))}
          <p className="text-[11px] text-muted">La tienda ve el producto y el almacén, pero no la cantidad: se usa para avisar si el conteo no coincide.</p>
        </div>
        {chips('sectores_producto', 'Sectores por tipo de producto', SECTORES_STOCK)}
        {chips('sectores_estado', 'Sectores por estado', sectoresDeTienda(tienda))}
        {enCurso && !msg && <Aviso>Esta tienda ya tiene un control de stock en curso. Para mandar otro, cancelalo desde <Link to="/stock" className="text-marca font-semibold">Control de stock</Link>.</Aviso>}
        <Boton variante="primario" icon={Link2} cargando={ocupado} disabled={!listo || enCurso} onClick={generar} className="w-full">Generar link</Boton>
        {msg && <Aviso tono={msg.tono}>{msg.texto}</Aviso>}
        {msg?.link && <LinkCopiable url={msg.link} />}
      </div>
    </Card>
  );
}
