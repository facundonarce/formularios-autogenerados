// Agente evaluador: manda el video de una toma a Gemini con las preguntas que cubre
// y recibe una respuesta por pregunta, con confianza, motivo y segundo del video.
import { POSICIONES, POSICION_NO_DEFINIDA, SECTOR_RESERVAS, almacenDe, cajaEnL, PAPEL, elegirLectura, elegirPapel, resumirCajas, resumirPapel } from '../../shared/stock.js';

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
// fps: cuadros por segundo que mira la IA (por defecto Gemini mira 1).
async function partesDe(lista, key, { fps } = {}) {
  const total = lista.reduce((s, v) => s + v.bytes.byteLength, 0);
  const partes = [];
  for (const [i, v] of lista.entries()) {
    const tipo = (v.mime || 'video/webm').split(';')[0];
    if (lista.length > 1) partes.push({ text: `Video ${i + 1}:` });
    const parte = total <= INLINE_MAX
      ? { inline_data: { mime_type: tipo, data: Buffer.from(v.bytes).toString('base64') } }
      : await subirArchivo(v.bytes, tipo, key);
    partes.push(fps ? { ...parte, video_metadata: { fps } } : parte);
  }
  return partes;
}

// Llama a Gemini con reintentos: hasta 3 intentos por modelo con espera creciente si está saturado.
async function generar(partes, prompt, schema, key, { resolucion } = {}) {
  const body = JSON.stringify({
    contents: [{ role: 'user', parts: [...partes, { text: prompt }] }],
    generationConfig: { temperature: 0.1, responseMimeType: 'application/json', responseSchema: schema, ...(resolucion ? { mediaResolution: resolucion } : {}) },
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
  const almacen = almacenDe(conteo);
  const sinCaja = almacen?.sinCaja ? `

Este conteo es del almacén "${almacen.nombre}": las unidades pueden estar armadas, sin caja o con la caja abierta. En ese caso cada producto cuenta como una "caja" de la lista, y vale como su etiqueta cualquier cartel de precio, etiqueta o planilla pegada donde se lea qué producto es.` : '';
  const exhibicion = almacen?.salon ? `
Al encargado se le pidió recorrer el salón de ventas y filmar cada unidad exhibida con su etiqueta o cartel de precio: no están juntas ni en el piso. El "grupo" son todas las unidades exhibidas de este producto que muestra el video, y no hace falta que estén en el depósito.` : '';
  const p = almacen?.papel;
  const pedidoPapel = p ? `
   - "papel": en el almacén "${almacen.nombre}" cada unidad tiene que estar acompañada de un ${p.nombre} donde se lea ${p.detalle}. La etiqueta de fábrica y el cartel de precio no son ese ${p.nombre}. Respondé para esa unidad:
     "Corresponde": se muestra su ${p.nombre}, se lee ${p.detalle}, y es de este producto.
     "No se mostró": en ningún momento del video se ve su ${p.nombre}.
     "Sin detalle": se ve el ${p.nombre}, pero le falta algo de ese detalle o no se llega a leer.
     "Otro producto": se lee, pero es de otro producto u otro color.${p.compartido ? `
     Un mismo ${p.nombre} puede ser de varios productos y estar pegado en uno solo, incluso de otro SKU, o mostrarse aparte. Si en ese ${p.nombre} figura este producto, vale para todas sus unidades: "Corresponde".` : ''}
   - "papel_dice": lo que dice sobre el producto (${p.detalle}), corto. Vacío si no se lee. No copies nombres, documentos, teléfonos ni direcciones de clientes, tampoco en los motivos.` : '';
  return `Sos auditor de stock de Carestino (productos para bebés). Recibís ${cantidad > 1 ? `${cantidad} videos grabados` : 'un video grabado'} en ${almacen?.salon ? 'el salón' : 'el depósito'} de "${tienda.nombre}" para contar un producto. ${textoDuracion(duraciones)}
Producto a contar: ${[conteo.producto, conteo.color].filter(Boolean).join(' ') || 'el que corresponde al código'} (SKU ${conteo.sku}).${cajaEnL(conteo) ? '\nLa caja de este producto tiene forma de L y se guarda encastrada de a dos.' : ''}

${exhibicion ? exhibicion.trim() : `Al encargado se le pidió bajar todas las unidades, ponerlas juntas en el piso, filmarlas en una misma imagen y después enfocar la etiqueta de cada una.
Es un depósito lleno: alrededor hay otras cajas, muchas veces iguales, sobre pallets, apiladas, en estanterías o contra las paredes. Esas NO son parte del conteo, aunque sean del mismo producto.`}${sinCaja}

Qué tenés que hacer:
1) "cajas": ${almacen?.salon ? 'la lista de las unidades exhibidas de este producto, un elemento por unidad.' : 'la lista de las cajas bajadas para el conteo, un elemento por caja. Son las que están apoyadas directamente en el piso, en el grupo que se armó para contar, y las que el encargado recorre enfocando su etiqueta. No incluyas las que están sobre pallets, apiladas, en estanterías o al fondo o a los costados del grupo.'}
   Armala siguiendo el recorrido de las etiquetas, caja por caja. Si la cámara vuelve a una caja que ya está en la lista${cantidad > 1 ? ', también en otro video,' : ''} no la agregues de nuevo: fijate en su lugar dentro del grupo. Para cada caja:
   - "ubicacion": dónde está dentro del grupo (por ejemplo "adelante a la izquierda").
   - "etiqueta_leida": true si en algún momento del video se llega a leer la etiqueta de esa caja, aunque esté al revés, de costado o se vea solo unos instantes. Antes de poner false, buscala en todo el video, también en las cajas de más abajo y de más arriba.
   - "codigo": el código que dice su etiqueta, tal como figura (vacío si no se leyó).
   - "es_del_producto": true si su etiqueta corresponde a este SKU o producto y color. Si no se leyó, false.
   Después volvé a la imagen donde se ven todas juntas y agregá las que estén ${almacen?.salon ? '' : 'en el piso, '}dentro del grupo y no se hayan enfocado, con "etiqueta_leida" en false. Ante la duda de si una caja es del grupo o del resto del depósito, no la agregues.
   - "caja_completa": true si se distingue como una caja entera y separada, con sus propios bordes. false si puede ser otra cara o un tramo de una caja que ya está en la lista.
   Hay cajas en forma de L, que se apilan encastradas de a dos: el tramo vertical y el horizontal de una L son UNA sola caja, aunque parezcan dos. Antes de agregar una caja sin etiqueta, seguí el cartón: si continúa sin un corte ni una separación hasta una caja que ya está en la lista, es la misma y no va.${pedidoPapel}
${reglas.length ? `2) Revisá cada regla y respondé "Si", "No" o "No se puede relevar", con un motivo corto y concreto:
${reglas.map((r) => `   - ${r.id}: ${r.texto}`).join('\n')}` : '2) "reglas": una lista vacía.'}
3) "motivo": en una frase, dónde está el grupo de cajas, qué dicen las etiquetas y si hay alguna de otro producto.
   En los motivos no escribas cantidades de cajas ni de etiquetas: el total se saca de la lista.
4) "confianza" (0 a 100): qué tan seguro estás de la lista. Bajala si hay cajas tapadas, si no se ven todas juntas o si cuesta separar el grupo del resto del depósito.
5) "segundo": el segundo del video donde mejor se ven todas las cajas del grupo juntas (o -1); "video": el número de video.
No inventes: listá solo lo que se ve.`;
}

const schemaStock = (conPapel) => ({
  type: 'OBJECT',
  properties: {
    cajas: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { ubicacion: { type: 'STRING' }, etiqueta_leida: { type: 'BOOLEAN' }, codigo: { type: 'STRING' }, es_del_producto: { type: 'BOOLEAN' }, caja_completa: { type: 'BOOLEAN' }, ...(conPapel ? { papel: { type: 'STRING', enum: PAPEL }, papel_dice: { type: 'STRING' } } : {}) },
        required: ['ubicacion', 'etiqueta_leida', 'codigo', 'es_del_producto', 'caja_completa', ...(conPapel ? ['papel', 'papel_dice'] : [])],
      },
    },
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
  required: ['cajas', 'reglas', 'motivo', 'confianza', 'segundo'],
});

// Para leer las etiquetas la IA mira más cuadros por segundo y con más detalle que en el resto de las tomas.
const LECTURA = { fps: 3, resolucion: 'MEDIA_RESOLUTION_HIGH' };

// Una sola lectura puede saltearse una etiqueta: se hacen varias a la vez, sin saber entre ellas, y vale la cantidad que más se repite.
const LECTURAS = 3;

// archivos: [{ bytes, mime }] con los videos del producto. Devuelve el conteo con todas las reglas respondidas.
export async function contarStock({ archivos, conteo, tienda, reglas, duraciones = [], lectura = LECTURA }) {
  const key = claveGemini();
  const prompt = armarPromptStock({ conteo, tienda, reglas, cantidad: archivos.length, duraciones });
  const papel = almacenDe(conteo)?.papel;
  const schema = schemaStock(!!papel);
  const partes = await partesDe(archivos, key, lectura);
  const leer = async (conDetalle) => {
    const r = conDetalle
      ? await generar(partes, prompt, schema, key, lectura)
      : await generar(partes.map(({ video_metadata, ...p }) => p), prompt, schema, key);
    // Sin la lista no hay conteo: se reintenta, en lugar de guardar 0 y dar una alerta falsa.
    if (!Array.isArray(r.cajas)) throw new Error('Gemini: respuesta sin conteo');
    return { out: r, ...resumirCajas(r.cajas), ...(papel ? { papel: resumirPapel(r.cajas, papel) } : {}) };
  };
  const intentos = await Promise.allSettled(Array.from({ length: LECTURAS }, () => leer(true)));
  const buenas = intentos.filter((x) => x.status === 'fulfilled').map((x) => x.value);
  if (!buenas.length) {
    console.error('Conteo con detalle', intentos[0].reason?.message);
    buenas.push(await leer(false)); // por si el modelo configurado no acepta estas opciones
  }
  const elegida = elegirLectura(buenas);
  const { out, regla, papel: _, ...totales } = elegida;
  const resPapel = papel && elegirPapel(elegida, buenas);
  if (new Set(totales.lecturas).size > 1) regla.motivo += ` Cantidades en las lecturas del video: ${totales.lecturas.join(', ')}.`;
  const porId = Object.fromEntries((out.reglas || []).map((r) => [r.id, r]));
  out.reglas = [...reglas.map((r) => porId[r.id] || { id: r.id, cumple: 'No se puede relevar', motivo: 'Sin respuesta del modelo' }), regla, ...(resPapel ? [resPapel.regla] : [])];
  return { ...out, ...totales, papel: resPapel?.problema || '' };
}

export function armarPromptSectores({ clase, sectores, tienda, cantidad = 1, duraciones = [] }) {
  const porProducto = clase === 'sectores_producto';
  return `Sos auditor de depósitos de Carestino (productos para bebés). Recibís ${cantidad > 1 ? `${cantidad} videos grabados` : 'un video grabado'} por el encargado de "${tienda.nombre}", que tenía que filmar en el depósito. ${textoDuracion(duraciones)}
El depósito está dividido en sectores ${porProducto ? 'por tipo de producto' : 'por estado del producto'}, cada uno con su cartel. Al encargado se le pidió mostrar estos sectores: ${sectores.join('; ')}.

Para CADA sector de esa lista, devolvé un elemento con:
- "sector": el nombre tal como figura en la lista.
- "en_deposito": "Si" si lo que se filmó para ese sector está en el depósito (cajas, pallets, estanterías de guardado); "No" si se filmó en otro lugar, como el salón de ventas con productos exhibidos y carteles de precio; "No se puede relevar" si ese sector no se mostró o no se distingue.
- "cartel": "Si" si se ve y se lee el cartel de ese sector (un cartel de precio no cuenta); "No" si no se mostró o no hay cartel; "No se puede relevar" si se ve un cartel pero no se lee.
- "colocado": "Si" si el cartel está pegado o colgado, fijo en la pared, la estantería o una estructura, y bien visible; "No" si está apoyado o tirado sobre productos o cajas, suelto, caído, despegado, doblado, roto o tapado, aunque se lea; "No se puede relevar" si no hay cartel o no se ve cómo está sujeto.
${porProducto ? `- "posicion": dónde está el cartel respecto del grupo de productos más cercano de ese sector, visto de frente y desde la cámara: "Arriba", "Abajo", "Izquierda" o "Derecha" (del grupo). Usá la imagen donde se ven el cartel y los productos juntos; si nunca aparecen juntos, seguí el movimiento de la cámara entre uno y otro. Si no se puede saber, "Sin definir". Si está en diagonal, elegí la dirección que más se nota y aclaralo en el motivo.
- "corresponde": "Si" si los productos de ese grupo son del tipo que dice el cartel; "No" si hay productos de otro tipo mezclados; "No se puede relevar" si no se distinguen.` : `- "corresponde": "Si" si se ve el sector con sus productos separados del resto, o el sector vacío; "No" si no se mostró lo que hay, o si se ve algo que claramente no corresponde a ese estado; "No se puede relevar" si no se distingue. No supongas el estado de un producto si no hay nada que lo indique.${sectores.includes(SECTOR_RESERVAS) ? `
- "remito" (solo para el sector ${SECTOR_RESERVAS}): cada producto reservado tiene que tener pegado un remito, la hoja con los datos de la reserva. La etiqueta de fábrica de la caja no es un remito. Un mismo remito puede ser de varios productos y estar pegado en uno solo: si figuran en él, vale para todos. "Si" si todos los productos del sector tienen el suyo o figuran en uno; "No" si a alguno le falta, y decí a cuál en el motivo; "No se puede relevar" si no se llega a ver; "No aplica" si el sector está vacío.` : ''}`}
- "motivo": una o dos frases con la evidencia: qué dice el cartel, cómo está colocado, qué productos hay${porProducto ? ' y dónde está el cartel respecto de ellos' : ' (o si está vacío)'}.
- "confianza": 0 a 100.
- "segundo": el segundo del video donde mejor se ve el cartel${porProducto ? ' junto con los productos' : ''} (o -1 si no se mostró); "video": el número de video.
No inventes: respondé solo con lo que se ve.`;
}

const SI_NO = { type: 'STRING', enum: ['Si', 'No', 'No se puede relevar'] };
const SCHEMA_SECTORES = (clase, sectores) => ({
  type: 'OBJECT',
  properties: {
    sectores: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          sector: { type: 'STRING', enum: sectores },
          en_deposito: SI_NO,
          cartel: SI_NO,
          colocado: SI_NO,
          ...(clase === 'sectores_producto' ? { posicion: { type: 'STRING', enum: [...POSICIONES, POSICION_NO_DEFINIDA] } } : {}),
          corresponde: SI_NO,
          ...(sectores.includes(SECTOR_RESERVAS) ? { remito: { type: 'STRING', enum: [...SI_NO.enum, 'No aplica'] } } : {}),
          motivo: { type: 'STRING' },
          confianza: { type: 'INTEGER' },
          segundo: { type: 'NUMBER' },
          video: { type: 'INTEGER' },
        },
        required: ['sector', 'en_deposito', 'cartel', 'colocado', 'corresponde', 'motivo', 'confianza', 'segundo'],
      },
    },
  },
  required: ['sectores'],
});

// Devuelve un resultado por sector pedido, en el mismo orden.
export async function evaluarSectores({ archivos, clase, sectores, tienda, duraciones = [] }) {
  const key = claveGemini();
  const partes = await partesDe(archivos, key);
  const out = await generar(partes, armarPromptSectores({ clase, sectores, tienda, cantidad: archivos.length, duraciones }), SCHEMA_SECTORES(clase, sectores), key);
  if (!out.sectores?.length) throw new Error('Gemini: respuesta sin sectores');
  return sectores.map((sector) => {
    const s = out.sectores.find((x) => x.sector === sector)
      || { sector, cartel: 'No se puede relevar', corresponde: 'No se puede relevar', motivo: 'Sin respuesta del modelo', confianza: 0, segundo: -1 };
    // El remito es solo de Reservas: ahí, si la IA no contestó, queda para revisar.
    const { remito = 'No se puede relevar', ...resto } = s;
    if (clase === 'sectores_producto') return { ...resto, posicion: POSICIONES.includes(s.posicion) && s.cartel !== 'No' ? s.posicion : POSICION_NO_DEFINIDA };
    return sector === SECTOR_RESERVAS ? { ...resto, remito } : resto;
  });
}
