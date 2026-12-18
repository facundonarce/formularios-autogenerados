// Ajustes del 15/12: sin código hablado, preguntas fuera de la auditoría y reglas para no marcar incidencias dudosas.
import test from 'node:test';
import assert from 'node:assert/strict';
import { armarPrompt } from '../api/_lib/gemini.js';
import { calcularPuntaje } from '../shared/logic.js';
import { PREGUNTAS, TOMAS } from '../shared/catalog.js';

test('el prompt ya no pide el código y exige ver el problema con claridad', () => {
  const t1 = TOMAS.find((t) => t.id === 'T1');
  const preguntas = PREGUNTAS.filter((p) => p.toma === 'T1' && p.tratamiento !== 'excluida');
  const txt = armarPrompt({ toma: t1, preguntas, productos: [], tienda: { nombre: 'Tienda X' }, cantidad: 2, duraciones: [41, 20] });
  assert.ok(!/código/i.test(txt));
  assert.match(txt, /SOLO cuando el problema se ve claramente/);
  assert.match(txt, /reflejo/);
  assert.match(txt, /video 1: 41 s, video 2: 20 s/);
  assert.ok(!txt.includes('[18]'), 'la pregunta 18 no se manda');
});

test('la pregunta 18 (cartelería en vidriera) queda fuera de la auditoría y no suma', () => {
  const p18 = PREGUNTAS.find((p) => p.num === 18);
  assert.equal(p18.tratamiento, 'excluida');
  const porNum = Object.fromEntries(PREGUNTAS.map((p) => [Number(p.num), p]));
  const base = PREGUNTAS.filter((p) => p.toma === 'T1' && p.num !== 18).map((p) => ({ pregunta: p.num, respuesta: p.tipo_respuesta === 'escala' ? 'Buena' : (p.positivo === 'SI' ? 'Si' : 'No'), revision: 'ok' }));
  const sin = calcularPuntaje(base, porNum, 'oficial');
  const con = calcularPuntaje([...base, { pregunta: 18, respuesta: 'No', revision: 'ok' }], porNum, 'oficial');
  assert.deepEqual(con, sin);
});

test('la toma Equipo pide todas las credenciales', () => {
  assert.match(TOMAS.find((t) => t.id === 'T5').instruccion, /credenciales de todos/);
});

test('rotación: lo que salió en el último envío casi no se repite', async () => {
  const { elegirTomas } = await import('../shared/logic.js');
  let prev = []; let prev2 = []; let rep = 0; let tot = 0;
  let semilla = 7;
  const rng = () => { semilla = (semilla * 48271) % 2147483647; return semilla / 2147483647; };
  for (let i = 0; i < 500; i++) {
    const t = elegirTomas({ tomas: TOMAS, n: 4, recientes: [prev, prev2], forzarT3: !prev.includes('T3'), rng });
    assert.equal(new Set(t).size, 4);
    rep += t.filter((x) => prev.includes(x)).length; tot += 4; prev2 = prev; prev = t;
  }
  assert.ok(rep / tot < 0.25, `se repite ${(100 * rep / tot).toFixed(1)}%`);
});

test('pregunta nueva de productos solicitados y criterio detallado del depósito', () => {
  const p200 = PREGUNTAS.find((p) => p.num === 200);
  assert.equal(p200.toma, 'T3');
  assert.match(p200.criterio, /falta alguno/);
  assert.match(PREGUNTAS.find((p) => p.num === 132).criterio, /CADA UNO de los sectores pedidos/);
  assert.equal(PREGUNTAS.find((p) => p.num === 108).producto, 'butaca para auto');
  for (const t of TOMAS) assert.ok(t.mostrar, `${t.id} tiene lista de lo que hay que mostrar`);
});

test('el prompt incluye la lista obligatoria y los criterios', () => {
  const t7 = TOMAS.find((t) => t.id === 'T7');
  const txt = armarPrompt({ toma: t7, preguntas: PREGUNTAS.filter((p) => p.toma === 'T7'), productos: [], tienda: { nombre: 'X' }, mostrar: t7.mostrar.split(';').map((x) => x.trim()) });
  assert.match(txt, /Desodorante de ambiente/);
  assert.match(txt, /No se mostró/);
  assert.match(txt, /Criterio: Cada insumo/);
});

test('el prompt pide evidencia concreta y marca lo que no se mostró sin segundo', () => {
  const t5 = TOMAS.find((t) => t.id === 'T5');
  const txt = armarPrompt({ toma: t5, preguntas: PREGUNTAS.filter((p) => p.toma === 'T5'), productos: [], tienda: { nombre: 'X' }, mostrar: ['Credenciales'] });
  assert.match(txt, /evidencia concreta, también cuando todo está bien/);
  assert.match(txt, /no_mostrado: true/);
  assert.match(txt, /cuántos empleados se ven y cuántos llevan credencial/);
});

test('T6 ya no lista todos los sectores fijos en la instrucción', () => {
  const t6 = TOMAS.find((t) => t.id === 'T6');
  assert.ok(!/Reintegros|Esperando partes/.test(t6.instruccion + t6.mostrar));
  assert.match(t6.instruccion, /su cartel y lo que hay en ese sector/);
  assert.ok(!/pallet/.test(t6.instruccion), 'el pallet va en su propia toma');
  assert.match(TOMAS.find((t) => t.id === 'T9').instruccion, /levantá el pallet/);
});
