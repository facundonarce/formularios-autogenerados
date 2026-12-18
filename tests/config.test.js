import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG_DEFAULT } from '../shared/catalog.js';

test('config: los números con coma decimal de la planilla se leen bien', async () => {
  const { configDesde } = await import('../api/_lib/sheets.js');
  const c = configDesde([{ clave: 'cruce_camaras', valor: '0,25' }, { clave: 'dias_habiles', valor: '1,2' }, { clave: 'umbral_confianza', valor: '70' }], CONFIG_DEFAULT);
  assert.equal(c.cruce_camaras, 0.25);
  assert.equal(c.dias_habiles, '1,2', 'los textos con coma no se tocan');
});
