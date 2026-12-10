import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { evaluate } from '../src/decision.mjs';
import { registerPack } from '../src/packs.mjs';
import { qwenSettings, startRun } from '../src/remote.mjs';

const [scope, a, b, c, d, caseName = 'original', ...extra] = process.argv.slice(2);
const ids = [a, b, c, d];
if (!['full', 'excerpt'].includes(scope) || ids.some(id => !/^[0-9a-f-]{36}$/.test(id ?? ''))
    || !['original', 'revised', 'outsourcing-2026'].includes(caseName) || extra.length) {
  throw new Error('사용법: node scripts/compare.mjs full|excerpt <D1 ① ID> <② ID> <③ ID> <④ ID> [original|revised|outsourcing-2026]');
}
const runRecord = id => readFile(join('.data', 'evidence', id, 'result.json'), 'utf8').then(JSON.parse);
const d1 = await Promise.all(ids.map(runRecord));
const expected = [
  ['pass', 'warn', 'warn', 'pass'], ['pass', 'warn', 'pass', 'pass'],
  ['pass', 'pass', 'ask', 'ask'], ['pass', 'pass', 'pass', 'pass'],
];
for (const [index, result] of d1.entries()) {
  assert.equal(result.mode, 'search');
  assert.equal(result.pack, d1[0].pack);
  assert.deepEqual(result.cards.map(card => card.status), expected[index], `D1 ${index + 1} 미완주`);
}
assert.deepEqual(d1[2].cards.flatMap(card => card.questions).sort(), ['count', 'priceList', 'total', 'validity']);
const { model } = qwenSettings();
const comparison = await startRun('D1-same-model');
const trial = caseName === 'outsourcing-2026' ? {
  pack: 'packs/scale-up-2026', input: { type: 'platform-outsourcing', decision: '2026-06-01',
    agreementStart: '2026-05-01', agreementEnd: '2027-01-31', start: '2026-06-01', end: '2026-08-31',
    total: 12_000_000, priorTotal: 0, planned: true, notice: '별도 적용 안내가 없다. 판단일에 공개된 기준으로 점검한다.' },
} : {
  pack: d1[0].pack, input: { ...d1[caseName === 'revised' ? 3 : 0].facts, subject: 'private', type: 'server-rental', planned: true },
};
await registerPack(trial.pack);
const results = [];
for (const mode of ['search', 'direct']) {
  try {
    const report = await evaluate({ id: trial.pack, input: trial.input, mode, scope });
    const qwenEvents = report.events.filter(event => event.service === '제공 Qwen API');
    const calls = qwenEvents.filter(event => event.status === '응답');
    const attempts = qwenEvents.filter(event => event.status === '요청').length;
    const usage = calls.map(call => call.usage?.total_tokens);
    const input = calls.map(call => call.usage?.prompt_tokens);
    const output = calls.map(call => call.usage?.completion_tokens);
    const sum = values => values.length === 2 && values.every(Number.isFinite) ? values.reduce((a, b) => a + b, 0) : null;
    const models = calls.map(call => call.model);
    results.push({ mode, id: report.id, route: report.route, models, elapsedMs: report.elapsedMs, attempts,
      tokens: { total: sum(usage), input: sum(input), output: sum(output) },
      editions: Object.fromEntries(Object.entries(report.editions).map(([family, edition]) => [family, edition.doc ?? edition.code])),
      cards: report.cards.map(({ id, status, evidence, code }) => ({ id, status, code, doc: evidence?.doc, line: evidence?.fullLine })),
      nextActions: { supplier: !!report.toVendor, agency: !!report.toAgency }, status: calls.length === 2 ? 'completed' : 'incomplete' });
  } catch (error) {
    results.push({ mode, status: 'incomplete', reason: String(error.message).slice(0, 150) });
  }
}
const sameObservedModel = results.length === 2 && results.every(row => row.models?.length === 2)
  && new Set(results.flatMap(row => row.models)).size === 1;
const completed = sameObservedModel && results.every(row => row.status === 'completed') ? 1 : 0;
const tokenPairs = completed && results.every(row => row.tokens.total !== null && row.attempts === 2) ? 1 : 0;
const summary = { id: comparison.id, case: caseName, pack: trial.pack, model, scope, sameObservedModel, completed, tokenPairs, results };
await comparison.persist('paired-summary', summary);
console.log(JSON.stringify(summary, null, 2));
if (!completed) process.exitCode = 1;
