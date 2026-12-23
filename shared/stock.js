// Control de stock: formulario aparte de la auditoría (tipo "stock"). Todo se pide en video y tiene tres clases de partes:
//   sectores_producto: el cartel de cada sector y su grupo de productos, para ubicar el cartel (arriba, abajo, izquierda, derecha)
//   sectores_estado:   el cartel de cada sector por estado (esperando partes, outlet, etc.) y lo que hay
//   conteo:            un SKU a contar; la cantidad esperada se carga en el panel y nunca se le muestra a la tienda
export const POSICIONES = ['Arriba', 'Abajo', 'Izquierda', 'Derecha'];
export const POSICION_NO_DEFINIDA = 'Sin definir';

const TITULO_SECTORES = { sectores_producto: 'Sectores por tipo de producto', sectores_estado: 'Sectores por estado' };
export const esConteo = (c) => c.clase === 'conteo';
export const claseDe = (c) => (esConteo(c) ? 'Conteo' : 'Sectores');

// Reglas que la IA revisa en cada producto contado.
export const REGLAS_STOCK = [
  { id: 'juntos', texto: 'Se bajaron las unidades y se ven todas juntas en una misma imagen' },
  { id: 'etiquetas', texto: 'Se enfocó la etiqueta de cada unidad y se lee' },
];

export const nombreParte = (c) => (esConteo(c) ? [c.producto, c.color].filter(Boolean).join(' ') || `SKU ${c.sku}` : TITULO_SECTORES[c.clase]);

export function instruccionParte(c) {
  if (c.clase === 'sectores_producto') {
    return 'Para cada sector de la lista, parate de frente, a unos pasos, y enfocá el cartel junto con el grupo de productos más cercano, en la misma imagen. Quedate quieto unos segundos y después acercate al cartel para que se lea. No gires el dispositivo mientras filmás.';
  }
  if (c.clase === 'sectores_estado') {
    return 'Para cada sector de la lista, enfocá primero su cartel, que se lea, y después mostrá todo lo que hay en ese sector. Si está vacío, mostralo vacío.';
  }
  return `Buscá todas las unidades de ${nombreParte(c)}${c.producto ? ` (SKU ${c.sku})` : ''} en el depósito, bajalas y ponelas juntas. Filmá primero todas en una misma imagen y después, sin cortar, enfocá de cerca la etiqueta de cada una.`;
}

export function mostrarParte(c) {
  if (c.clase === 'sectores_producto') return sectoresParte(c).map((s) => `${s.sector}: el cartel y el grupo de productos, juntos en la imagen`);
  if (c.clase === 'sectores_estado') return sectoresParte(c).map((s) => `${s.sector}: el cartel y lo que hay en el sector`);
  return ['Todas las unidades del producto, abajo y juntas', 'La etiqueta de cada unidad, de cerca y que se lea'];
}

// Sectores de una parte: [{ sector, cartel, posicion, corresponde, motivo, ... }] (solo { sector } hasta que la IA evalúa).
export const sectoresParte = (c) => c.detalle?.sectores || [];

// Cómo salió un sector: el cartel se tiene que ver y los productos tienen que corresponder.
export function resultadoSector(s) {
  if (s.cartel === 'No') return { tono: 'mal', texto: 'Sin cartel' };
  if (s.corresponde === 'No') return { tono: 'mal', texto: 'No cumple' };
  if (s.cartel !== 'Si' || s.corresponde !== 'Si') return { tono: 'medio', texto: 'Revisar' };
  return { tono: 'ok', texto: 'Cumple' };
}

// Compara lo que contó la IA con la cantidad esperada. "Revisar": la cantidad da bien, pero el video no alcanza para confirmarlo.
export function resultadoConteo(c, umbral = 70) {
  const dif = Number(c.diferencia) || 0;
  const leidas = Number(c.detalle?.etiquetas_leidas) || 0;
  if (dif) return { tono: 'mal', texto: dif < 0 ? `Faltan ${-dif}` : `Sobran ${dif}` };
  if (c.etiqueta_coincide !== 'SI') return { tono: 'mal', texto: 'Otra etiqueta' };
  if (Number(c.confianza) < Number(umbral) || leidas < Number(c.contado)) return { tono: 'medio', texto: 'Revisar' };
  return { tono: 'ok', texto: 'OK' };
}
