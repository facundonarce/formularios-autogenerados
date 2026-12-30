// Control de stock: formulario aparte de la auditoría (tipo "stock"). Todo se pide en video y tiene tres clases de partes:
// Las tres se filman en el depósito, nunca en el salón.
//   sectores_producto: el cartel de cada sector y su grupo de productos, para ubicar el cartel (arriba, abajo, izquierda, derecha)
//   sectores_estado:   el cartel de cada sector por estado (esperando partes, outlet, etc.) y lo que hay
//   conteo:            un SKU a contar; la cantidad esperada se carga en el panel y nunca se le muestra a la tienda
export const POSICIONES = ['Arriba', 'Abajo', 'Izquierda', 'Derecha'];
export const POSICION_NO_DEFINIDA = 'Sin definir';

// En este sector, además, cada producto tiene que tener pegado el remito de su reserva.
export const SECTOR_RESERVAS = 'Reservas';

// Almacenes del sistema: cada SKU se cuenta en uno. A la tienda se le muestra el nombre, no el código.
// sinCaja: las unidades pueden estar armadas o con la caja abierta. salon: están exhibidas, no se bajan ni se juntan.
export const ALMACENES = [
  { codigo: 'SD', nombre: 'Stock Disponible' },
  { codigo: 'R', nombre: 'Reservas' },
  { codigo: 'RT', nombre: 'Retira' },
  { codigo: 'E', nombre: 'Exhibición', sinCaja: true, salon: true },
  { codigo: 'O', nombre: 'Outlet', sinCaja: true },
  { codigo: 'EP', nombre: 'Esperando partes', sinCaja: true },
  { codigo: 'S', nombre: 'Scrap', sinCaja: true },
  { codigo: 'ED', nombre: 'Egresos Devoluciones', sinCaja: true },
];
// Almacén de un conteo. Los controles anteriores a este dato no lo tienen.
export const almacenDe = (c) => (esConteo(c) && ALMACENES.find((a) => a.codigo === c.detalle?.almacen)) || null;

const TITULO_SECTORES = { sectores_producto: 'Depósito: sectores por tipo de producto', sectores_estado: 'Depósito: sectores por estado' };
export const esConteo = (c) => c.clase === 'conteo';
export const claseDe = (c) => (esConteo(c) ? 'Conteo' : 'Sectores');

// Reglas que responde la IA en cada producto contado. La de las etiquetas sale de la lista de cajas (ver resumirCajas).
export const REGLAS_STOCK = [
  { id: 'juntos', texto: 'Se bajaron las unidades y se ven todas juntas en una misma imagen' },
];

// En Exhibición las unidades no se juntan.
export const reglasDe = (c) => (almacenDe(c)?.salon ? [] : REGLAS_STOCK);

export const textoRegla = (id) => (id === 'etiquetas' ? 'Se enfocó la etiqueta de cada unidad y se lee' : REGLAS_STOCK.find((x) => x.id === id)?.texto || id);

export const nombreParte = (c) => (esConteo(c) ? [c.producto, c.color].filter(Boolean).join(' ') || `SKU ${c.sku}` : TITULO_SECTORES[c.clase]);

// El SKU, solo si no está ya escrito en el nombre del producto (para no repetirlo).
export const skuAparte = (c) => (c.producto && !String(c.producto).toUpperCase().includes(String(c.sku).toUpperCase()) ? String(c.sku) : '');

export function instruccionParte(c) {
  if (c.clase === 'sectores_producto') {
    return 'Andá al depósito: los productos exhibidos en el salón no sirven para este control. Para cada sector de la lista, parate de frente, a unos pasos, y enfocá el cartel junto con el grupo de productos más cercano, en la misma imagen. Quedate quieto unos segundos y después acercate al cartel para que se lea. No gires el dispositivo mientras filmás.';
  }
  if (c.clase === 'sectores_estado') {
    const reservas = sectoresParte(c).some((s) => s.sector === SECTOR_RESERVAS) ? ' En Reservas, enfocá de cerca el remito pegado en cada producto.' : '';
    return `Andá al depósito. Para cada sector de la lista, enfocá primero su cartel, que se lea y se vea cómo está colocado, y después mostrá todo lo que hay en ese sector. Si está vacío, mostralo vacío.${reservas}`;
  }
  const almacen = almacenDe(c);
  if (almacen) {
    const producto = c.producto ? (skuAparte(c) ? `${c.sku} - ${c.producto}` : c.producto) : c.sku;
    const pedido = `Contame el SKU ${producto}, la cantidad que haya en el almacén de **${almacen.nombre}**.`;
    if (almacen.salon) return `${pedido}\nRecorré el salón y filmá cada unidad exhibida: primero entera y después, sin cortar, su etiqueta o cartel de precio de cerca, que se lea.`;
    return `${pedido}\nBuscá todas las unidades de ese almacén, bajalas y ponelas juntas en el piso, separadas de las demás. No sumes las de otros almacenes. Filmá primero todas en una misma imagen y después, sin cortar, enfocá de cerca la etiqueta de cada una.`;
  }
  return `Buscá todas las unidades de ${nombreParte(c)}${skuAparte(c) ? ` (SKU ${c.sku})` : ''} en el depósito, bajalas y ponelas juntas en el piso, separadas de las demás cajas. Filmá primero todas en una misma imagen y después, sin cortar, enfocá de cerca la etiqueta de cada una.`;
}

export function mostrarParte(c) {
  if (c.clase === 'sectores_producto') return sectoresParte(c).map((s) => `${s.sector}, en el depósito: el cartel y el grupo de productos, juntos en la imagen`);
  if (c.clase === 'sectores_estado') return sectoresParte(c).map((s) => `${s.sector}, en el depósito: el cartel y ${s.sector === SECTOR_RESERVAS ? 'cada producto con su remito pegado' : 'lo que hay en el sector'}`);
  const almacen = almacenDe(c);
  if (almacen?.salon) return [`Todas las unidades del almacén de **${almacen.nombre}**, una por una`, 'La etiqueta o el cartel de precio de cada unidad, de cerca y que se lea'];
  if (almacen) return [`Todas las unidades del almacén de **${almacen.nombre}**, juntas en el piso y separadas de las demás`, 'La etiqueta de cada unidad, de cerca y que se lea'];
  return ['Todas las unidades del producto, juntas en el piso y separadas de las demás cajas', 'La etiqueta de cada unidad, de cerca y que se lea'];
}

// Sectores de una parte: [{ sector, cartel, posicion, corresponde, motivo, ... }] (solo { sector } hasta que la IA evalúa).
export const sectoresParte = (c) => c.detalle?.sectores || [];

// Incidencias de un sector, de la más importante a la menos. Las evaluaciones anteriores a estos criterios no traen todos los campos.
export function problemasSector(s) {
  if (s.en_deposito === 'No') return ['Otro lugar'];
  if (s.cartel === 'No') return ['Sin cartel'];
  return [
    s.colocado === 'No' && 'Mal colocado',
    s.remito === 'No' && 'Sin remito',
    s.corresponde === 'No' && 'No cumple',
  ].filter(Boolean);
}

export function resultadoSector(s) {
  const [problema] = problemasSector(s);
  if (problema) return { tono: 'mal', texto: problema };
  const dudas = [s.cartel, s.corresponde, s.en_deposito, s.colocado, s.remito].includes('No se puede relevar');
  return dudas ? { tono: 'medio', texto: 'Revisar' } : { tono: 'ok', texto: 'Cumple' };
}

// Motivo de un sector. Si hay más de una incidencia, adelante van las que no entran en el resultado.
export function motivoSector(s) {
  const otras = problemasSector(s).slice(1);
  return `${otras.length ? `También: ${otras.join(', ').toLowerCase()}. ` : ''}${s.motivo || ''}`;
}

// Productos con la caja en forma de L: encastradas de a dos, una sola caja parece dos. Se le avisa a la IA. Va el modelo, sin el color.
const MODELOS_CAJA_EN_L = ['BT018'];
export const cajaEnL = (c) => MODELOS_CAJA_EN_L.some((m) => new RegExp(`^${m}(-|$)`, 'i').test(String(c.sku || '').trim()));

// Totales a partir de la lista de cajas bajadas que devuelve la IA: [{ etiqueta_leida, es_del_producto, codigo, caja_completa }].
// Se cuentan las cajas con su etiqueta leída: así no suman las cajas del depósito que quedan alrededor.
// Lo que no tiene etiqueta y no es una caja completa es parte de otra (cajas en L): no cuenta como caja sin leer.
export function resumirCajas(cajas) {
  const leidas = cajas.filter((x) => x.etiqueta_leida);
  const sinLeer = cajas.filter((x) => !x.etiqueta_leida && x.caja_completa !== false).length;
  return {
    contado: leidas.filter((x) => x.es_del_producto).length,
    etiquetas_leidas: leidas.length,
    sin_leer: sinLeer,
    codigos: [...new Set(leidas.map((x) => String(x.codigo || '').trim()).filter(Boolean))],
    etiqueta_coincide: leidas.length > 0 && leidas.every((x) => x.es_del_producto),
    regla: {
      id: 'etiquetas', cumple: leidas.length && !sinLeer ? 'Si' : 'No',
      motivo: `Etiquetas leídas: ${leidas.length}.${sinLeer ? ` Cajas que parecen bajadas y sin etiqueta leída: ${sinLeer}; no se cuentan.` : ''}`,
    },
  };
}

// De varias lecturas del mismo video, la de la cantidad que más se repite. A igual cantidad, la que dejó menos cajas sin leer.
// La cantidad esperada no participa. "acuerdo": al menos dos lecturas dieron lo mismo (o hubo una sola).
export function elegirLectura(lecturas) {
  const veces = (l) => lecturas.filter((x) => x.contado === l.contado).length;
  const [mejor] = [...lecturas].sort((a, b) => veces(b) - veces(a) || a.sin_leer - b.sin_leer || b.contado - a.contado);
  return { ...mejor, lecturas: lecturas.map((l) => l.contado), acuerdo: lecturas.length === 1 || veces(mejor) > 1 };
}

// Compara lo que contó la IA con la cantidad esperada. "Revisar": el video no alcanza para confirmar la cantidad.
// Si se ven cajas sin etiqueta leída que cubren la diferencia, no se afirma un faltante: puede ser una etiqueta que la IA no leyó.
export function resultadoConteo(c, umbral = 70) {
  const dif = Number(c.diferencia) || 0;
  const leidas = Number(c.detalle?.etiquetas_leidas) || 0;
  const sinLeer = Number(c.detalle?.sin_leer) || 0;
  if (c.detalle?.acuerdo === false) return { tono: 'medio', texto: 'Revisar' };
  if (dif < 0 && sinLeer >= -dif) return { tono: 'medio', texto: 'Revisar' };
  if (dif) return { tono: 'mal', texto: dif < 0 ? `Faltan ${-dif}` : `Sobran ${dif}` };
  if (c.etiqueta_coincide !== 'SI') return { tono: 'mal', texto: 'Otra etiqueta' };
  if (Number(c.confianza) < Number(umbral) || leidas < Number(c.contado) || sinLeer > 0) return { tono: 'medio', texto: 'Revisar' };
  return { tono: 'ok', texto: 'OK' };
}
