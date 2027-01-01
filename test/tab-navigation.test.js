import test from 'node:test';
import assert from 'node:assert/strict';
import { getTabNavigationTarget } from '../web/tab-navigation.js';

test('navega entre abas com setas e salta para a primeira ou última', () => {
  assert.equal(getTabNavigationTarget('ArrowRight', 0, 3), 1);
  assert.equal(getTabNavigationTarget('ArrowRight', 2, 3), 0);
  assert.equal(getTabNavigationTarget('ArrowLeft', 0, 3), 2);
  assert.equal(getTabNavigationTarget('Home', 2, 3), 0);
  assert.equal(getTabNavigationTarget('End', 0, 3), 2);
  assert.equal(getTabNavigationTarget('Enter', 1, 3), null);
});

test('ignora listas de abas inválidas ou vazias', () => {
  assert.equal(getTabNavigationTarget('ArrowRight', 0, 0), null);
  assert.equal(getTabNavigationTarget('ArrowLeft', -1, 3), null);
});
