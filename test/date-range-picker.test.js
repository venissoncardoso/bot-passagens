import test from 'node:test';
import assert from 'node:assert/strict';
import { applyDatePick, formatBrDate, monthMatrix, parseIsoDate } from '../web/date-range-picker.js';

test('formata e valida datas ISO para exibição em pt-BR', () => {
  assert.equal(formatBrDate('2027-01-05'), '05/01/2027');
  assert.equal(formatBrDate('2028-02-29'), '29/02/2028');
  assert.equal(parseIsoDate('2027-02-29'), null);
  assert.equal(formatBrDate('invalida'), '');
});

test('gera matriz mensal alinhada em semanas de 7 dias', () => {
  const jan2027 = monthMatrix(2027, 0);
  assert.equal(jan2027.length % 7, 0);
  const days = jan2027.filter(Boolean);
  assert.equal(days.length, 31);
  assert.equal(days[0], '2027-01-01');
  assert.equal(days.at(-1), '2027-01-31');
  // 2027-01-01 é sexta-feira (índice 5)
  assert.equal(jan2027.indexOf('2027-01-01'), 5);
});

test('selecionar ida avança automaticamente para a volta e fecha após escolher a volta', () => {
  const afterStart = applyDatePick(
    { startDate: '', endDate: '', activeField: 'start', pickedInSession: new Set() },
    '2027-01-10'
  );
  assert.equal(afterStart.startDate, '2027-01-10');
  assert.equal(afterStart.endDate, '');
  assert.equal(afterStart.activeField, 'end');
  assert.equal(afterStart.open, true);

  const afterEnd = applyDatePick(afterStart, '2027-01-20');
  assert.equal(afterEnd.startDate, '2027-01-10');
  assert.equal(afterEnd.endDate, '2027-01-20');
  assert.equal(afterEnd.open, false);
});

test('selecionar ida posterior à volta existente limpa a volta e abre seleção da volta', () => {
  const res = applyDatePick(
    { startDate: '2027-01-05', endDate: '2027-01-12', activeField: 'start', pickedInSession: new Set() },
    '2027-01-15'
  );
  assert.equal(res.startDate, '2027-01-15');
  assert.equal(res.endDate, '');
  assert.equal(res.activeField, 'end');
  assert.equal(res.open, true);
});

test('selecionar volta primeiro quando ida está vazia avança para ida e fecha sem loop', () => {
  const afterEnd = applyDatePick(
    { startDate: '', endDate: '', activeField: 'end', pickedInSession: new Set() },
    '2027-01-25'
  );
  assert.equal(afterEnd.startDate, '');
  assert.equal(afterEnd.endDate, '2027-01-25');
  assert.equal(afterEnd.activeField, 'start');
  assert.equal(afterEnd.open, true);

  const afterStart = applyDatePick(afterEnd, '2027-01-18');
  assert.equal(afterStart.startDate, '2027-01-18');
  assert.equal(afterStart.endDate, '2027-01-25');
  assert.equal(afterStart.open, false);
});

test('clicar data anterior à ida durante seleção da volta reinicia a ida mantendo volta aberta', () => {
  const res = applyDatePick(
    { startDate: '2027-01-15', endDate: '', activeField: 'end', pickedInSession: new Set(['start']) },
    '2027-01-10'
  );
  assert.equal(res.startDate, '2027-01-10');
  assert.equal(res.endDate, '');
  assert.equal(res.activeField, 'end');
  assert.equal(res.open, true);
});

test('permite selecionar o mesmo dia para ida e volta (busca de data única)', () => {
  const afterStart = applyDatePick(
    { startDate: '', endDate: '', activeField: 'start', pickedInSession: new Set() },
    '2027-01-10'
  );
  const afterSameDay = applyDatePick(afterStart, '2027-01-10');
  assert.equal(afterSameDay.startDate, '2027-01-10');
  assert.equal(afterSameDay.endDate, '2027-01-10');
  assert.equal(afterSameDay.open, false);
});
