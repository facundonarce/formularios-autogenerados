// Capturas de pantalla de las incidencias: saca el cuadro del video en el segundo que indicó la IA.
// Usa el ffmpeg que viene con el paquete ffmpeg-static (incluido en la función por vercel.json).
import { spawn } from 'node:child_process';
import { writeFile, readFile, rm, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';

function correr(args, ms) {
  return new Promise((resolve) => {
    const p = spawn(ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    const t = setTimeout(() => p.kill('SIGKILL'), ms);
    p.on('close', (code) => { clearTimeout(t); resolve({ code, err }); });
    p.on('error', (e) => { clearTimeout(t); resolve({ code: -1, err: e.message }); });
  });
}

// Devuelve un JPG (Buffer, ~960 px de ancho) o null si no se pudo sacar el cuadro.
// Los videos de la tablet (webm de MediaRecorder) no traen índice: si el salto rápido falla,
// se decodifica desde el principio hasta ese segundo. Si el segundo se pasa del final, toma el último cuadro.
export async function extraerCuadro(bytes, segundo, { ms = 25000 } = {}) {
  if (!ffmpegPath) return null;
  const dir = await mkdtemp(path.join(tmpdir(), 'cap-'));
  const video = path.join(dir, 'v');
  const jpg = path.join(dir, 'c.jpg');
  const seg = Math.max(0, Number(segundo) || 0);
  const salida = ['-frames:v', '1', '-vf', "scale='min(960,iw)':-2", '-q:v', '4', '-y', jpg];
  try {
    await writeFile(video, Buffer.from(bytes));
    const intentos = [
      ['-ss', String(seg), '-i', video, ...salida], // salto rápido
      ['-i', video, '-ss', String(seg), ...salida], // decodificando desde el principio
      ['-sseof', '-0.5', '-i', video, ...salida], // último cuadro (segundo fuera de rango)
    ];
    for (const args of intentos) {
      await rm(jpg, { force: true });
      await correr(['-hide_banner', '-loglevel', 'error', ...args], ms);
      const buf = await readFile(jpg).catch(() => null);
      if (buf?.length) return buf;
    }
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// "Video 2: motivo..." → 2 (para tomas con varios videos). Sin prefijo → 1.
export function videoDelMotivo(motivo) {
  return Number((String(motivo || '').match(/^Video (\d+):/) || [])[1] || 1);
}
