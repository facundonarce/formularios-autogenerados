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
  assert.match(TOMAS.find((t) => t.id === 'T5').instruccion, /todos los empleados/);
});
