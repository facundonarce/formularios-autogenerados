// Bot de Slack: publica el aviso con botón en el canal de cada tienda, recuerda en el hilo
// y actualiza el mensaje. Necesita SLACK_BOT_TOKEN (scope chat:write) y el bot invitado a cada canal.
async function slack(metodo, body) {
  // Sin canal no se publica nada (por ejemplo, tiendas sin canal cargado): el bot puede estar configurado
  // solo para el canal de reportes.
  if (!body.channel) return { ok: true, ts: '', channel: '' };
  const token = process.env.SLACK_BOT_TOKEN;
  if (!token) {
    console.log(`[slack simulado] ${metodo}`, JSON.stringify(body).slice(0, 300));
    return { ok: true, ts: `sim-${Date.now()}`, channel: body.channel };
  }
  const r = await fetch(`https://slack.com/api/${metodo}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const data = await r.json();
  if (!data.ok) console.error(`Slack ${metodo}:`, data.error);
  return data;
}

export async function avisarFormulario({ canal, tienda, url, tipo, minutosApertura, esReenvio }) {
  const titulo = tipo === 'mensual' ? 'Relevamiento mensual' : 'Auditoría autogestionada';
  const texto = `${esReenvio ? 'Nuevo formulario (reenvío)' : titulo} para ${tienda.nombre}. Tenés ${minutosApertura} minutos para empezarlo desde la tablet.`;
  return slack('chat.postMessage', {
    channel: canal,
    text: texto,
    blocks: [
      { type: 'section', text: { type: 'mrkdwn', text: `<!here> *${esReenvio ? 'Nuevo formulario (reenvío)' : titulo}* · ${tienda.nombre}\nTenés *${minutosApertura} minutos* para empezarlo desde la tablet. Una vez abierto, hay que terminarlo.` } },
      { type: 'actions', elements: [{ type: 'button', style: 'primary', text: { type: 'plain_text', text: 'Empezar auditoría' }, url }] },
    ],
  });
}

export async function recordar({ canal, ts, minutosRestantes }) {
  return slack('chat.postMessage', { channel: canal, thread_ts: ts, text: `Recordatorio: quedan ${minutosRestantes} minutos para empezar el formulario.` });
}

export async function actualizarAviso({ canal, ts, texto }) {
  if (!ts || String(ts).startsWith('sim-')) return { ok: true };
  return slack('chat.update', { channel: canal, ts, text: texto, blocks: [{ type: 'section', text: { type: 'mrkdwn', text: texto } }] });
}

export async function enHilo({ canal, ts, texto }) {
  return slack('chat.postMessage', { channel: canal, thread_ts: ts && !String(ts).startsWith('sim-') ? ts : undefined, text: texto });
}

export async function avisarAuditoria(texto) {
  const canal = process.env.SLACK_AUDIT_CHANNEL;
  if (!canal) return console.log('[auditoría]', texto);
  return slack('chat.postMessage', { channel: canal, text: texto });
}

// Sube un archivo (el PDF del reporte) a un canal con un mensaje. Necesita el scope files:write
// y el bot invitado al canal. canal: ID del canal (C0123...).
export async function subirArchivo({ canal, nombre, titulo, bytes, comentario }) {
  const token = process.env.SLACK_BOT_TOKEN;
  if (!token || !canal) {
    console.log(`[slack simulado] archivo ${nombre} (${bytes.length} bytes) → ${canal || 'sin canal'}: ${titulo}`);
    return { ok: true, simulado: true };
  }
  const auth = { Authorization: `Bearer ${token}` };
  const paso1 = await fetch('https://slack.com/api/files.getUploadURLExternal', {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ filename: nombre, length: String(bytes.length) }),
  }).then((r) => r.json());
  if (!paso1.ok) return { ok: false, error: `getUploadURLExternal: ${paso1.error}` };
  const subida = await fetch(paso1.upload_url, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes });
  if (!subida.ok) return { ok: false, error: `subida: HTTP ${subida.status}` };
  const paso3 = await fetch('https://slack.com/api/files.completeUploadExternal', {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ files: [{ id: paso1.file_id, title: titulo }], channel_id: canal, initial_comment: comentario }),
  }).then((r) => r.json());
  if (!paso3.ok) return { ok: false, error: `completeUploadExternal: ${paso3.error}` };
  return { ok: true };
}
