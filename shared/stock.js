// Control de stock: formulario aparte de la auditoría (tipo "stock").
// Auditoría marca en la base qué productos contar; cada producto es una "toma" del formulario,
// que se pide como foto o como video al azar para comparar después qué formato funciona mejor.

// Reglas que la IA revisa en cada producto contado. "solo_video": no se puede ver en una foto.
export const REGLAS_STOCK = [
  { id: 'sectorizado', texto: 'El producto está en su sector, junto al cartel de su categoría' },
  { id: 'apilamiento', texto: 'Las cajas respetan el apilamiento (misma orientación, sin cajas aplastadas ni inclinadas)' },
  { id: 'colores', texto: 'Colores unificados: cada pila tiene un solo producto y color' },
  { id: 'etiquetas', texto: 'Las etiquetas con el código se ven en todas las cajas' },
  { id: 'frente_movido', texto: 'Se movió la pila de adelante para mostrar las cajas de atrás', solo_video: true },
];

export const reglasDe = (modo) => REGLAS_STOCK.filter((r) => modo === 'video' || !r.solo_video);

export const MAX_FOTOS = 6;

// Foto o video, al azar por producto.
export const elegirModo = (rng = Math.random) => (rng() < 0.5 ? 'foto' : 'video');

export const nombreProducto = (c) => [c.producto, c.color].filter(Boolean).join(' ');

export function instruccionConteo(c) {
  const cartel = c.categoria ? `cartel del sector ${c.categoria}` : 'cartel de su sector';
  return c.modo === 'foto'
    ? `Contá todas las cajas de ${nombreProducto(c)}. Sacá primero una foto del ${cartel} con el producto al lado. Después sacá fotos donde se vean todas las cajas y sus etiquetas. Si hay pilas atrás, mové la de adelante y sacá otra foto. Hasta ${MAX_FOTOS} fotos.`
    : `Contá todas las cajas de ${nombreProducto(c)}. Enfocá primero el ${cartel} y después el producto. Filmá cada caja de cerca, que se lea su etiqueta. Si hay pilas atrás, mové la de adelante para mostrar las de atrás.`;
}

export function mostrarConteo(c) {
  const cartel = c.categoria ? `Cartel del sector ${c.categoria}, con el producto al lado` : 'Cartel del sector, con el producto al lado';
  return c.modo === 'foto'
    ? [cartel, 'Todas las cajas del producto', 'La etiqueta de cada caja, que se lea el código', 'Las pilas de atrás (mové la de adelante y sacá otra foto)']
    : [cartel, 'Cada caja del producto, de cerca', 'La etiqueta de cada caja, que se lea el código', 'Las pilas de atrás (mové la de adelante)'];
}

// Arma los conteos de un control a partir de las filas marcadas de la base (una por producto).
export function armarConteos(filas, { formularioId, tiendaId, rng = Math.random, nuevoId }) {
  return filas.map((s) => ({
    id: nuevoId('C'),
    formulario_id: formularioId,
    tienda_id: tiendaId,
    sku: String(s.sku || '').trim(),
    producto: String(s.producto || '').trim(),
    color: String(s.color || '').trim(),
    categoria: String(s.categoria || '').trim(),
    stock_sistema: Number(s.stock_sistema) || 0,
    modo: elegirModo(rng),
  }));
}

// Una fila de la base cuenta si la columna "contar" dice SI (o X, o 1).
export const marcadaParaContar = (s) => /^(si|sí|x|1|true)$/i.test(String(s.contar || '').trim());
