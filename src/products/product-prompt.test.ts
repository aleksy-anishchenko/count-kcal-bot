import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildEstimatePrompt } from './product-prompt.ts';
import { productWithoutNutrition } from './test-fixtures.ts';

test('название, вес, состав и просьба оценить на 100 г', () => {
  const prompt = buildEstimatePrompt(productWithoutNutrition);
  assert.match(prompt, /Талицкий/);
  assert.match(prompt, /125 г/);
  assert.match(prompt, /Состав: Молоко, закваска/);
  assert.match(prompt, /на 100 г/);
  assert.match(prompt, /amount — «100 г»/);
});

test('для напитка с известной основой запрашиваем значения на 100 мл', () => {
  const prompt = buildEstimatePrompt({ ...productWithoutNutrition, basisUnit: 'ml', quantity: '1 л' });
  assert.match(prompt, /на 100 мл/);
  assert.match(prompt, /amount — «100 мл»/);
  assert.doesNotMatch(prompt, /100 г/);
});
