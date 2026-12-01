// Saca un cuadro real con el ffmpeg de ffmpeg-static de un webm generado en el momento.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import { extraerCuadro, videoDelMotivo } from '../api/_lib/captura.js';

test('extraerCuadro saca un JPG en el segundo pedido y el último cuadro si se pasa del final', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'capt-'));
  try {
    const webm = path.join(dir, 'v.webm');
    const r = spawnSync(ffmpegPath, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=360x640:rate=10', '-t', '4', '-c:v', 'libvpx', '-y', webm]);
    assert.equal(r.status, 0, String(r.stderr));
    const bytes = readFileSync(webm);
    for (const seg of [2, 99]) {
      const jpg = await extraerCuadro(bytes, seg);
      assert.ok(jpg && jpg[0] === 0xff && jpg[1] === 0xd8, `JPG en seg ${seg}`);
    }
    assert.equal(await extraerCuadro(Buffer.from('no es un video'), 1), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('videoDelMotivo', () => {
  assert.equal(videoDelMotivo('Video 2: caja en el piso'), 2);
  assert.equal(videoDelMotivo('caja en el piso'), 1);
});
