// PDF con el resultado de un formulario, para mandar a Slack y descargar desde el panel.
// Arriba: tienda, fecha, DNI y selfie de quien lo completó; después el puntaje por módulo y una tabla por toma
// (igual que el detalle del panel), con la captura de cada incidencia.
// Recibe los datos ya armados (armarDatosReporte en servicio.js) y devuelve un Buffer.
import PDFDocument from 'pdfkit';

const C = {
  marca: '#F15A24', marcaBg: '#FFF2ED', sec: '#F4F4F6', borde: '#E7E7EA', tx: '#1F2226', tx2: '#4A4F57', muted: '#8A8F98',
  ok: '#10B981', okBg: '#ECFDF5', mal: '#EF4444', malBg: '#FEF2F2', medio: '#F59E0B', medioBg: '#FFFBEB',
};
const colorPct = (v) => (v == null ? C.muted : v >= 0.95 ? C.ok : v >= 0.85 ? C.medio : C.mal);
const fmtPct = (v) => (v == null ? '-' : `${(v * 100).toFixed(1).replace('.', ',')}%`);

export function generarPdf(d) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true, info: { Title: d.titulo, Author: 'Carestino · Auditoría autogestionada' } });
    const partes = [];
    doc.on('data', (b) => partes.push(b));
    doc.on('end', () => resolve(Buffer.concat(partes)));
    doc.on('error', reject);
    try {
      dibujar(doc, d);
      doc.end();
    } catch (e) {
      reject(e);
    }
  });
}

function dibujar(doc, d) {
  const X = doc.page.margins.left;
  const W = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const bajo = () => doc.page.height - doc.page.margins.bottom;
  const lugar = (alto) => { if (doc.y + alto > bajo()) doc.addPage(); };

  // Encabezado
  doc.rect(X, 40, 4, 34).fill(C.marca);
  doc.fillColor(C.tx).font('Helvetica-Bold').fontSize(17).text(d.titulo, X + 12, 40, { width: W - 12 });
  doc.fillColor(C.muted).font('Helvetica').fontSize(9)
    .text(`${d.tipo} · ${d.formularioId} · hora local de la tienda (${d.zona})`, X + 12, doc.y + 2, { width: W - 12 });
  doc.y += 14;

  // Identificación: selfie + datos
  const yId = doc.y;
  const altoId = 120;
  doc.roundedRect(X, yId, W, altoId, 10).lineWidth(1).strokeColor(C.borde).stroke();
  let xDatos = X + 16;
  if (d.selfie) {
    try {
      doc.save().roundedRect(X + 12, yId + 12, 96, 96, 8).clip();
      doc.image(d.selfie, X + 12, yId + 12, { cover: [96, 96], align: 'center', valign: 'center' });
      doc.restore();
      xDatos = X + 124;
    } catch { doc.restore(); }
  }
  const fila = (etiqueta, valor, y) => {
    doc.fillColor(C.muted).font('Helvetica-Bold').fontSize(8).text(etiqueta.toUpperCase(), xDatos, y);
    doc.fillColor(C.tx).font('Helvetica').fontSize(11).text(valor || '-', xDatos, y + 10, { width: X + W - xDatos - 12 });
  };
  fila('DNI de quien completó', d.dni, yId + 14);
  fila('Tienda', d.tienda, yId + 44);
  fila('Inicio · fin', `${d.inicio} · ${d.fin}${d.cerradoPorTiempo ? ' (cerrado por tiempo)' : ''}`, yId + 74);
  doc.y = yId + altoId + 14;

  // Puntaje total y por módulo (o, en el control de stock, las tarjetas de resumen que vienen armadas)
  lugar(110);
  const yP = doc.y;
  const tarjetas = d.tarjetas || d.modulos.map((m) => ({
    nombre: m.nombre, valor: fmtPct(m.pct), color: colorPct(m.pct), detalle: m.evaluadas ? `${m.incidencias} inc. / ${m.evaluadas}` : 'sin evaluar',
  }));
  doc.fillColor(C.tx).font('Helvetica-Bold').fontSize(13).text(d.tituloTarjetas || 'Puntaje por módulo', X, yP);
  if (!d.tarjetas) {
    doc.fillColor(colorPct(d.total)).font('Helvetica-Bold').fontSize(13)
      .text(`Total ${fmtPct(d.total)}`, X, yP, { width: W, align: 'right' });
  }
  const yC = yP + 24;
  const n = tarjetas.length;
  const gap = 6;
  const cw = (W - gap * (n - 1)) / n;
  tarjetas.forEach((m, i) => {
    const cx = X + i * (cw + gap);
    doc.roundedRect(cx, yC, cw, 62, 8).lineWidth(1).strokeColor(C.borde).stroke();
    doc.fillColor(C.muted).font('Helvetica-Bold').fontSize(7).text(m.nombre.toUpperCase(), cx + 8, yC + 9, { width: cw - 16 });
    doc.fillColor(m.color || C.tx).font('Helvetica-Bold').fontSize(15).text(m.valor, cx + 8, yC + 22, { width: cw - 16 });
    doc.fillColor(C.muted).font('Helvetica').fontSize(7.5).text(m.detalle || '', cx + 8, yC + 44, { width: cw - 16 });
  });
  doc.y = yC + 62 + 8;
  if (d.pendientes) {
    doc.fillColor(C.medio).font('Helvetica').fontSize(8.5)
      .text(`${d.pendientes} respuesta${d.pendientes === 1 ? '' : 's'} con baja confianza ${d.pendientes === 1 ? 'queda' : 'quedan'} pendiente${d.pendientes === 1 ? '' : 's'} de revisión y todavía no ${d.pendientes === 1 ? 'suma' : 'suman'} al puntaje.`, X, doc.y, { width: W });
  }
  doc.y += 10;

  // Tomas
  const cols = [
    { k: 'num', t: 'Nº', w: 26 },
    { k: 'pregunta', t: 'Pregunta', w: 170 },
    { k: 'ia', t: 'IA', w: 62 },
    { k: 'conf', t: 'Conf.', w: 34, align: 'right' },
    { k: 'final', t: 'Final', w: 62 },
    { k: 'motivo', t: 'Motivo', w: 0 },
  ];
  cols[5].w = W - cols.slice(0, 5).reduce((s, c) => s + c.w, 0);

  if (d.columnas) {
    cols[1].t = d.columnas.pregunta;
    cols[2].t = d.columnas.ia;
    cols[4].t = d.columnas.final;
  }
  for (const t of d.tomas) {
    // Título + botones de video + encabezado de la tabla + al menos una fila: si no entra, la toma pasa a la hoja siguiente.
    lugar(t.videos?.length ? 165 : 125);
    doc.y += 6;
    const yT = doc.y;
    doc.fillColor(C.tx).font('Helvetica-Bold').fontSize(12).text(`${t.id} · ${t.nombre}`, X, yT, { width: W * 0.6 });
    const finTitulo = doc.y; // el nombre puede ocupar dos renglones
    doc.fillColor(t.estadoColor === 'mal' ? C.mal : C.muted).font('Helvetica').fontSize(8.5).text(t.resumen, X, yT + 2, { width: W, align: 'right' });
    doc.y = Math.max(doc.y, finTitulo + 2, yT + 18);
    if (t.videos?.length) botonesVideo(doc, t.videos, X, W, d.compartirIntentado);
    if (!t.filas.length) {
      doc.fillColor(C.muted).font('Helvetica').fontSize(9).text(t.vacio, X, doc.y + 2, { width: W });
      doc.y += 10;
      continue;
    }
    encabezado(doc, cols, X, W);
    for (const r of t.filas) filaTabla(doc, cols, r, X, W, bajo, () => encabezado(doc, cols, X, W));
    doc.y += 6;
  }

  // Pie en cada página
  const rango = doc.bufferedPageRange();
  for (let i = rango.start; i < rango.start + rango.count; i++) {
    doc.switchToPage(i);
    // Sin margen inferior mientras se escribe el pie, para que no abra una página nueva.
    const margen = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    const yPie = doc.page.height - 30;
    doc.fillColor(C.muted).font('Helvetica').fontSize(7.5)
      .text(`Carestino · ${d.pie || 'Auditoría autogestionada'} · generado ${d.generado}`, X, yPie, { width: W, lineBreak: false });
    doc.text(`Página ${i + 1} de ${rango.count}`, X, yPie, { width: W, align: 'right', lineBreak: false });
    doc.page.margins.bottom = margen;
  }
}

// Videos de la toma como botones: recuadro naranja con ícono de play; todo el recuadro es un link a Drive.
function botonesVideo(doc, videos, X, W, compartirIntentado) {
  const alto = 24;
  const gap = 8;
  doc.font('Helvetica-Bold').fontSize(9);
  const botones = videos.map((v) => {
    const texto = `Ver ${v.texto.replace(/^Video (\d+) \((\d+)s\)$/, 'video $1 · $2s').replace(/^Video (\d+)$/, 'video $1').replace(/^Foto (\d+)$/, 'foto $1')}`;
    return { ...v, texto, ancho: doc.widthOfString(texto) + 40 };
  });
  let x = X;
  let y = doc.y + 4;
  if (y + alto + 20 > doc.page.height - doc.page.margins.bottom) { doc.addPage(); y = doc.y; }
  for (const b of botones) {
    if (x + b.ancho > X + W) {
      x = X; y += alto + gap;
      if (y + alto + 20 > doc.page.height - doc.page.margins.bottom) { doc.addPage(); y = doc.y; }
    }
    doc.roundedRect(x, y, b.ancho, alto, 6).fill(C.marca);
    // Triángulo de play dentro de un círculo blanco
    const cx = x + 14;
    const cy = y + alto / 2;
    doc.circle(cx, cy, 7).fill('#FFFFFF');
    doc.polygon([cx - 2.2, cy - 3.6], [cx - 2.2, cy + 3.6], [cx + 3.8, cy]).fill(C.marca);
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(9).text(b.texto, x + 27, y + 8, { lineBreak: false });
    doc.link(x, y, b.ancho, alto, b.url);
    x += b.ancho + gap;
  }
  y += alto + 4;
  const aviso = videos.some((v) => v.publico === false) && compartirIntentado
    ? 'Tocá un botón para abrirlo en Google Drive. Algunos archivos no se pudieron hacer públicos: se ven solo con acceso a la unidad de Drive.'
    : 'Tocá un botón para abrirlo en Google Drive.';
  doc.fillColor(C.muted).font('Helvetica').fontSize(7.5).text(aviso, X, y, { width: W });
  doc.y += 8;
}

function encabezado(doc, cols, X, W) {
  // Encabezado + una fila mínima; si no entra, hoja nueva (nunca un encabezado solo al pie).
  if (doc.y + 18 + 40 > doc.page.height - doc.page.margins.bottom) doc.addPage();
  const y = doc.y;
  doc.rect(X, y, W, 18).fill(C.sec);
  let cx = X;
  doc.fillColor(C.muted).font('Helvetica-Bold').fontSize(7);
  for (const c of cols) {
    doc.text(c.t.toUpperCase(), cx + 5, y + 6, { width: c.w - 10, align: c.align || 'left', lineBreak: false });
    cx += c.w;
  }
  doc.y = y + 18;
}

function chip(doc, texto, x, y, ancho, tono) {
  if (!texto) return;
  const col = { ok: [C.okBg, C.ok], mal: [C.malBg, C.mal], medio: [C.medioBg, C.medio], neutro: [C.sec, C.tx2] }[tono] || [C.sec, C.tx2];
  doc.font('Helvetica-Bold').fontSize(7);
  const w = Math.min(ancho - 10, doc.widthOfString(texto) + 10);
  doc.roundedRect(x + 5, y - 1, w, 13, 3).fill(col[0]);
  doc.fillColor(col[1]).text(texto, x + 5, y + 2.5, { width: w, align: 'center', lineBreak: false });
}

function filaTabla(doc, cols, r, X, W, bajo, otraVez) {
  const [cNum, cPreg, cIa, cConf, cFinal, cMot] = cols;
  doc.font('Helvetica').fontSize(8.5);
  const hPreg = doc.heightOfString(r.pregunta, { width: cPreg.w - 10 });
  doc.fontSize(8);
  const hMot = doc.heightOfString(r.motivo, { width: cMot.w - 10 });
  const capH = r.captura ? 78 : 0;
  const alto = Math.max(hPreg, hMot + (capH ? capH + 4 : 0), 14) + 12;
  if (doc.y + alto > bajo()) { doc.addPage(); otraVez(); }
  const y = doc.y;
  const yc = y + 6;
  if (r.incidencia) doc.rect(X, y, 2, alto).fill(C.mal);
  doc.fillColor(C.tx).font('Helvetica').fontSize(8.5);
  doc.text(String(r.num), X + 5, yc, { width: cNum.w - 10 });
  doc.text(r.pregunta, X + cNum.w + 5, yc, { width: cPreg.w - 10 });
  const xIa = X + cNum.w + cPreg.w;
  chip(doc, r.ia, xIa, yc, cIa.w, r.iaTono);
  doc.fillColor(C.tx).font('Helvetica').fontSize(8.5).text(r.conf, xIa + cIa.w + 5, yc, { width: cConf.w - 10, align: 'right' });
  const xFin = xIa + cIa.w + cConf.w;
  chip(doc, r.final, xFin, yc, cFinal.w, r.finalTono);
  const xMot = xFin + cFinal.w;
  doc.fillColor(C.tx2).font('Helvetica').fontSize(8).text(r.motivo, xMot + 5, yc, { width: cMot.w - 10 });
  if (r.captura) {
    try {
      doc.image(r.captura, xMot + 5, yc + hMot + 4, { fit: [cMot.w - 10, capH], align: 'left' });
    } catch { /* imagen dañada: se omite */ }
  }
  doc.moveTo(X, y + alto).lineTo(X + W, y + alto).lineWidth(0.5).strokeColor(C.borde).stroke();
  doc.y = y + alto;
}
