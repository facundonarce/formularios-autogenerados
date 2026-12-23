// Agente evaluador: manda el video de una toma a Gemini con las preguntas que cubre
// y recibe una respuesta por pregunta, con confianza, motivo y segundo del video.
import { POSICIONES, POSICION_NO_DEFINIDA } from '../../shared/stock.js';

const BASE = 'https://generativelanguage.googleapis.com';
// GEMINI_MODEL puede tener varios modelos separados por coma: si el primero está saturado se prueba el siguiente.
const MODELOS = () => String(process.env.GEMINI_MODEL || 'gemini-3.8-flash').split(',').map((m) => m.trim()).filter(Boolean);
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const esTemporal = (status, msg) => [429, 500, 502, 503, 504].includes(status) || /high demand|overloaded|unavailable|try again|rate limit|quota/i.test(msg || '');
const INLINE_MAX = 18 * 1024 * 1024;

function opcionesDe(p) {
  return p.tipo_respuesta === 'escala' ? ['Buena', 'Regular', 'Mala', 'No se puede relevar'] : ['Si', 'No', 'No se puede relevar'];
}

export function armarPrompt({ toma, preguntas, productos, tienda, cantidad = 1, duraciones = [], mostrar = [] }) {
  const lista = preguntas.map((p) => {
    const esperada = p.tipo_respuesta === 'escala' ? 'Buena' : (p.positivo === 'SI' ? 'Si' : 'No');
    const criterio = String(p.criterio || '').trim();
    return `- [${p.num}] ${p.texto}\n  Opciones: ${opcionesDe(p).join(' / ')}. Respuesta esperada si todo está bien: ${esperada}.\n  Ejemplo de incidencia: "${p.texto_incidencia}"${criterio ? `\n  Criterio: ${criterio}` : ''}`;
  }).join('\n');
  const durs = duraciones.filter((d) => Number(d) > 0);
  const duracion = durs.length
    ? (cantidad > 1 ? durs.map((d, i) => `video ${i + 1}: ${d} s`).join(', ') : `${durs[0]} s`)
    : '';
  return `Sos auditor de tiendas de Carestino (productos para bebés). Evaluás ${cantidad > 1 ? 'videos grabados' : 'un video grabado'} en vivo por el encargado de "${tienda.nombre}".

Toma: ${toma.nombre}. Instrucción que recibió el encargado: "${toma.instruccion}"
${productos?.length && toma.id === 'T3' ? `Productos solicitados (tenía que mostrar todos): ${productos.join('; ')}.` : ''}
${mostrar?.length ? `Lista de lo que el encargado tenía que mostrar (la vio en la pantalla antes de grabar):\n${mostrar.map((m) => `  - ${m}`).join('\n')}` : ''}
${cantidad > 1 ? `Recibís ${cantidad} videos de esta misma toma, en el orden en que se grabaron (video 1, video 2, ...). Evaluá la toma considerando todos juntos.\n` : ''}${duracion ? `Duración: ${duracion}.\n` : ''}
Reglas:
1) Respondé cada pregunta SOLO con lo que se ve con claridad en ${cantidad > 1 ? 'los videos' : 'el video'}. No supongas ni completes lo que no se ve: por ejemplo, no describas el pantalón o el calzado si la toma no los muestra.
2) Marcá una incidencia SOLO cuando el problema se ve claramente y no tiene otra explicación. Si hay dudas (reflejos del vidrio, distancia, poca luz, imagen movida o algo que podría ser otra cosa), NO es incidencia: si el sector se ve, respondé la opción esperada; si no se llega a ver, respondé "No se puede relevar".
3) Ejemplos de lo que NO alcanza para marcar incidencia: un brillo o reflejo en la vidriera que "parece" un film o un plástico; una sombra o un tono más oscuro en un inodoro o un piso que "parece" una mancha; un objeto que no se distingue bien sobre las cajas. Sí son incidencias cuando se ven sin dudas: una caja abollada o rota, un cinturón o arnés desabrochado, un producto sin precio, suciedad o polvo evidentes.
4) Si un mismo problema afecta a varias preguntas, marcalo en cada una que corresponda.
${mostrar?.length ? `5) Lo de la lista de arriba era obligatorio mostrarlo. Si algo de la lista no aparece en el video, en la pregunta que depende de eso respondé la opción de incidencia y decilo en el motivo ("No se mostró ..."). Esto vale solo para lo que está en la lista; para el resto sigue la regla 2.` : ''}
6) Si una pregunta tiene "Criterio", seguilo al pie de la letra.
7) El motivo tiene que ser evidencia concreta, también cuando todo está bien: nombrá qué viste y cuántos. Por ejemplo "Se ven 3 empleados, los 3 con credencial oficial", "Trapo de piso y escobillón sanos; no se mostraron microfibras", "Mostrador con caja registradora, posnet y folletos; sin objetos personales". No uses frases genéricas como "se encuentra en buen estado" o "todo correcto" sin decir qué se vio. Si no viste lo suficiente para afirmarlo, bajá la confianza.
8) no_mostrado: true solo cuando la respuesta es una incidencia porque algo no aparece en el video (no se mostró o no se ve); en ese caso segundo = -1.
9) motivo: una frase corta y concreta. confianza: 0 a 100 (bajala si hay dudas). segundo: segundo del video donde se ve${duracion ? ', dentro de la duración del video' : ''} (o -1).${cantidad > 1 ? ' video: número del video donde se ve (1 a ' + cantidad + ').' : ''}

Preguntas:
${lista}`;
}

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    respuestas: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          pregunta: { type: 'INTEGER' },
          respuesta: { type: 'STRING' },
          confianza: { type: 'INTEGER' },
          motivo: { type: 'STRING' },
          segundo: { type: 'NUMBER' },
          video: { type: 'INTEGER' },
          no_mostrado: { type: 'BOOLEAN' },
        },
        required: ['pregunta', 'respuesta', 'confianza', 'motivo'],
      },
    },
  },
  required: ['respuestas'],
};

async function subirArchivo(bytes, mime, key) {
  const start = await fetch(`${BASE}/upload/v1beta/files?key=${key}`, {
    method: 'POST',
    headers: {
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(bytes.byteLength),
      'X-Goog-Upload-Header-Content-Type': mime,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ file: { display_name: `toma-${Date.now()}` } }),
  });
  const uploadUrl = start.headers.get('x-goog-upload-url');
  if (!uploadUrl) throw new Error('Gemini: no se pudo iniciar la subida del video');
  const fin = await fetch(uploadUrl, {
    method: 'POST',
    headers: { 'X-Goog-Upload-Offset': '0', 'X-Goog-Upload-Command': 'upload, finalize', 'Content-Length': String(bytes.byteLength) },
    body: bytes,
  });
  let { file } = await fin.json();
  for (let i = 0; i < 20 && file.state === 'PROCESSING'; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    file = await (await fetch(`${BASE}/v1beta/${file.name}?key=${key}`)).json();
  }
  if (file.state !== 'ACTIVE') throw new Error('Gemini: el video no quedó listo para analizar');
  return { file_data: { mime_type: mime, file_uri: file.uri } };
}

// Arma las partes de la request: si todos los archivos entran en el límite van en la misma request;
// si no, cada uno se sube aparte a Gemini. Si hay varios, cada uno va precedido por "Video 1:", "Video 2:", etc.
async function partesDe(lista, key) {
  const total = lista.reduce((s, v) => s + v.bytes.byteLength, 0);
  const partes = [];
  for (const [i, v] of lista.entries()) {
    const tipo = (v.mime || 'video/webm').split(';')[0];
    if (lista.length > 1) partes.push({ text: `Video ${i + 1}:` });
    partes.push(total <= INLINE_MAX
      ? { inline_data: { mime_type: tipo, data: Buffer.from(v.bytes).toString('base64') } }
      : await subirArchivo(v.bytes, tipo, key));
  }
  return partes;
}

// Llama a Gemini con reintentos: hasta 3 intentos por modelo con espera creciente si está saturado.
async function generar(partes, prompt, schema, key) {
  const body = JSON.stringify({
    contents: [{ role: 'user', parts: [...partes, { text: prompt }] }],
    generationConfig: { temperature: 0.1, responseMimeType: 'application/json', responseSchema: schema },
  });
  let data;
  let ultimoError = '';
  fuera: for (const modelo of MODELOS()) {
    for (let intento = 0; intento < 3; intento++) {
      const res = await fetch(`${BASE}/v1beta/models/${modelo}:generateContent?key=${key}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
      const json = await res.json().catch(() => ({}));
      if (res.ok) { data = json; break fuera; }
      ultimoError = json?.error?.message || `HTTP ${res.status}`;
      if (!esTemporal(res.status, ultimoError)) throw new Error(`Gemini: ${ultimoError}`);
      await espera(2000 * 2 ** intento); // 2 s, 4 s, 8 s
    }
  }
  if (!data) throw new Error(`Gemini: ${ultimoError}`);
  const texto = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '{}';
  return JSON.parse(texto);
}

// videos: [{ bytes, mime }] con todos los clips de la toma, en orden. (Acepta también { bytes, mime } sueltos.)
export async function evaluarToma({ videos, bytes, mime, toma, preguntas, productos, tienda, duraciones = [], mostrar = [] }) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('Falta GEMINI_API_KEY');
  const lista = videos?.length ? videos : [{ bytes, mime }];
  const partes = await partesDe(lista, key);
  const out = await generar(partes, armarPrompt({ toma, preguntas, productos, tienda, cantidad: lista.length, duraciones, mostrar }), SCHEMA, key);
  const validas = new Set(preguntas.map((p) => p.num));
  out.respuestas = (out.respuestas || []).filter((x) => validas.has(Number(x.pregunta)));
  for (const p of preguntas) {
    if (!out.respuestas.find((x) => Number(x.pregunta) === p.num)) {
      out.respuestas.push({ pregunta: p.num, respuesta: 'No se puede relevar', confianza: 0, motivo: 'Sin respuesta del modelo', segundo: -1 });
    }
  }
  return out;
}

/* ---------------- Control de stock ---------------- */

const claveGemini = () => {
  if (!process.env.GEMINI_API_KEY) throw new Error('Falta GEMINI_API_KEY');
  return process.env.GEMINI_API_KEY;
};

function textoDuracion(duraciones) {
  const durs = duraciones.filter((d) => Number(d) > 0);
  if (!durs.length) return '';
  return `Duración: ${durs.map((d, i) => (durs.length > 1 ? `video ${i + 1}: ${d} s` : `${d} s`)).join(', ')}.`;
}

// La cantidad esperada NO va en el prompt: la IA tiene que contar sin saber cuánto debería dar.
export function armarPromptStock({ conteo, tienda, reglas, cantidad = 1, duraciones = [] }) {
  return `Sos auditor de stock de Carestino (productos para bebés). Recibís ${cantidad > 1 ? `${cantidad} videos grabados` : 'un video grabado'} en el depósito de "${tienda.nombre}" para contar un producto. ${textoDuracion(duraciones)}
Producto a contar: ${[conteo.producto, conteo.color].filter(Boolean).join(' ') || 'el que corresponde al código'} (SKU ${conteo.sku}).

Al encargado se le pidió bajar todas las unidades, filmarlas juntas en una misma imagen y después enfocar la etiqueta de cada una.

Qué tenés que hacer:
1) "contado": cuántas unidades distintas de ESTE producto se ven. Cada caja cuenta como una unidad. Contá primero en la imagen donde se ven todas juntas y después verificá con el recorrido de las etiquetas. No cuentes dos veces la misma unidad aunque aparezca en varias partes ${cantidad > 1 ? 'o en varios videos' : 'del video'}. No cuentes unidades cuya etiqueta sea de otro producto o color.
2) "etiquetas_leidas": en cuántas unidades distintas se enfocó la etiqueta y se llega a leer. "codigos": los códigos que leíste, sin repetir, tal como figuran.
3) "etiqueta_coincide": true solo si todas las etiquetas que se leen corresponden a este SKU o producto. Si alguna es de otro producto o color, o si no se lee ninguna, es false; decí cuál en el motivo.
4) Revisá cada regla y respondé "Si", "No" o "No se puede relevar", con un motivo corto y concreto:
${reglas.map((r) => `   - ${r.id}: ${r.texto}`).join('\n')}
5) "motivo": la evidencia en una o dos frases: cuántas unidades se ven juntas, cuántas etiquetas se enfocaron y qué dicen.
6) "confianza" (0 a 100): qué tan seguro estás del conteo. Bajala si hay unidades tapadas, si no se ven todas juntas o si el número de unidades y el de etiquetas no coinciden.
7) "segundo": el segundo del video donde mejor se ven todas las unidades juntas (o -1); "video": el número de video.
No inventes: contá solo lo que se ve.`;
}

const SCHEMA_STOCK = {
  type: 'OBJECT',
  properties: {
    contado: { type: 'INTEGER' },
    etiquetas_leidas: { type: 'INTEGER' },
    codigos: { type: 'ARRAY', items: { type: 'STRING' } },
    etiqueta_coincide: { type: 'BOOLEAN' },
    reglas: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { id: { type: 'STRING' }, cumple: { type: 'STRING', enum: ['Si', 'No', 'No se puede relevar'] }, motivo: { type: 'STRING' } },
        required: ['id', 'cumple', 'motivo'],
      },
    },
    motivo: { type: 'STRING' },
    confianza: { type: 'INTEGER' },
    segundo: { type: 'NUMBER' },
    video: { type: 'INTEGER' },
  },
  required: ['contado', 'etiquetas_leidas', 'codigos', 'etiqueta_coincide', 'reglas', 'motivo', 'confianza', 'segundo'],
};

// archivos: [{ bytes, mime }] con los videos del producto. Devuelve el conteo con todas las reglas respondidas.
export async function contarStock({ archivos, conteo, tienda, reglas, duraciones = [] }) {
  const key = claveGemini();
  const partes = await partesDe(archivos, key);
  const out = await generar(partes, armarPromptStock({ conteo, tienda, reglas, cantidad: archivos.length, duraciones }), SCHEMA_STOCK, key);
  // Sin un número no hay conteo: se reintenta, en lugar de guardar 0 y dar una alerta falsa.
  if (!Number.isInteger(out.contado) || out.contado < 0) throw new Error('Gemini: respuesta sin conteo');
  const porId = Object.fromEntries((out.reglas || []).map((r) => [r.id, r]));
  out.reglas = reglas.map((r) => porId[r.id] || { id: r.id, cumple: 'No se puede relevar', motivo: 'Sin respuesta del modelo' });
  return out;
}

export function armarPromptSectores({ clase, sectores, tienda, cantidad = 1, duraciones = [] }) {
  const porProducto = clase === 'sectores_producto';
  return `Sos auditor de depósitos de Carestino (productos para bebés). Recibís ${cantidad > 1 ? `${cantidad} videos grabados` : 'un video grabado'} en el depósito de "${tienda.nombre}". ${textoDuracion(duraciones)}
El depósito está dividido en sectores ${porProducto ? 'por tipo de producto' : 'por estado del producto'}, cada uno con su cartel. Al encargado se le pidió mostrar estos sectores: ${sectores.join('; ')}.

Para CADA sector de esa lista, devolvé un elemento con:
- "sector": el nombre tal como figura en la lista.
- "cartel": "Si" si se ve y se lee el cartel de ese sector; "No" si no se mostró o no hay cartel; "No se puede relevar" si se ve un cartel pero no se lee.
${porProducto ? `- "posicion": dónde está el cartel respecto del grupo de productos más cercano de ese sector, visto de frente y desde la cámara: "Arriba", "Abajo", "Izquierda" o "Derecha" (del grupo). Usá la imagen donde se ven el cartel y los productos juntos; si nunca aparecen juntos, seguí el movimiento de la cámara entre uno y otro. Si no se puede saber, "Sin definir". Si está en diagonal, elegí la dirección que más se nota y aclaralo en el motivo.
- "corresponde": "Si" si los productos de ese grupo son del tipo que dice el cartel; "No" si hay productos de otro tipo mezclados; "No se puede relevar" si no se distinguen.` : `- "corresponde": "Si" si se ve el sector con sus productos separados del resto, o el sector vacío; "No" si no se mostró lo que hay, o si se ve algo que claramente no corresponde a ese estado; "No se puede relevar" si no se distingue. No supongas el estado de un producto si no hay nada que lo indique.`}
- "motivo": una frase con la evidencia: qué dice el cartel, qué productos hay${porProducto ? ' y dónde está el cartel respecto de ellos' : ' (o si está vacío)'}.
- "confianza": 0 a 100.
- "segundo": el segundo del video donde mejor se ve el cartel${porProducto ? ' junto con los productos' : ''} (o -1 si no se mostró); "video": el número de video.
No inventes: respondé solo con lo que se ve.`;
}

const SCHEMA_SECTORES = (sectores) => ({
  type: 'OBJECT',
  properties: {
    sectores: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          sector: { type: 'STRING', enum: sectores },
          cartel: { type: 'STRING', enum: ['Si', 'No', 'No se puede relevar'] },
          posicion: { type: 'STRING', enum: [...POSICIONES, POSICION_NO_DEFINIDA] },
          corresponde: { type: 'STRING', enum: ['Si', 'No', 'No se puede relevar'] },
          motivo: { type: 'STRING' },
          confianza: { type: 'INTEGER' },
          segundo: { type: 'NUMBER' },
          video: { type: 'INTEGER' },
        },
        required: ['sector', 'cartel', 'corresponde', 'motivo', 'confianza', 'segundo'],
      },
    },
  },
  required: ['sectores'],
});

// Devuelve un resultado por sector pedido, en el mismo orden.
export async function evaluarSectores({ archivos, clase, sectores, tienda, duraciones = [] }) {
  const key = claveGemini();
  const partes = await partesDe(archivos, key);
  const out = await generar(partes, armarPromptSectores({ clase, sectores, tienda, cantidad: archivos.length, duraciones }), SCHEMA_SECTORES(sectores), key);
  if (!out.sectores?.length) throw new Error('Gemini: respuesta sin sectores');
  return sectores.map((sector) => {
    const s = out.sectores.find((x) => x.sector === sector)
      || { sector, cartel: 'No se puede relevar', corresponde: 'No se puede relevar', motivo: 'Sin respuesta del modelo', confianza: 0, segundo: -1 };
    return clase === 'sectores_producto' ? { ...s, posicion: POSICIONES.includes(s.posicion) && s.cartel !== 'No' ? s.posicion : POSICION_NO_DEFINIDA } : s;
  });
}
