import assert from 'node:assert/strict';
import test from 'node:test';

import { serviceSize, sizesOfServices, withoutServiceSize } from './service-size';

test('whom a service is for, as a company\'s profile writes it', () => {
  const payroll = 'Nómina: externalización de la nómina para empresas de 100 a 500 colaboradores, integrada con tu reloj control';
  assert.deepEqual(serviceSize(payroll), [100, 500]);
  assert.equal(withoutServiceSize(payroll), 'Nómina: externalización de la nómina, integrada con tu reloj control');
  assert.deepEqual(serviceSize('Mesa de ayuda, pensada para organizaciones con entre 1.000 y 5.000 trabajadores'), [1000, 5000]);
  for (const other of ['Bolsas de 25 a 400 informes', 'Aula móvil para 15 personas', 'Turnos de 8 a 12 horas para empresas', 'Selección']) assert.equal(serviceSize(other), null, other);
});

test('the sizes to look for: the ones of everything the person sells, and none when some of it is for any company', () => {
  assert.deepEqual(sizesOfServices(['Nómina para empresas de 100 a 500 trabajadores', 'Asistencia para empresas de 100 a 500 personas']), ['100,500']);
  assert.deepEqual(sizesOfServices(['Nómina para empresas de 100 a 500 trabajadores', 'Selección']), []);
  assert.deepEqual(sizesOfServices([]), []);
});
