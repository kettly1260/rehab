import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const planCss = readFileSync('css-src/49-plan.css', 'utf8');
const planAiCss = readFileSync('css-src/49-plan-ai.css', 'utf8');

test('plan feedback keeps its five-option grid in a single stylesheet rule', () => {
    assert.doesNotMatch(planCss, /\.plan-feedback-grid(?![\w-])/);
    const rules = [...planAiCss.matchAll(/\.plan-feedback-grid\s*\{([^}]+)\}/g)];
    assert.equal(rules.length, 1);
    const rule = rules[0]?.[1] ?? '';
    assert.match(rule, /display:\s*grid;/);
    assert.match(rule, /grid-template-columns:\s*repeat\(5,\s*minmax\(0,\s*1fr\)\);/);
    assert.match(rule, /gap:\s*8px;/);
});

test('plan equipment keeps the effective chip height and gap without shadowed defaults', () => {
    const rules = [...planCss.matchAll(/\.plan-equipment-chip\s*\{([^}]+)\}/g)];
    assert.equal(rules.length, 1);
    const rule = rules[0]?.[1] ?? '';
    assert.match(rule, /min-height:\s*52px;/);
    assert.match(rule, /gap:\s*8px;/);
});
