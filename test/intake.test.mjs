import assert from 'node:assert/strict';
import test from 'node:test';
import { checkIntake } from '../src/intake.mjs';

function extractDates(evidence, candidates) {
  return checkIntake(evidence, Object.fromEntries(Object.entries(candidates)
    .map(([field, value]) => [field, { value, evidence }])));
}

test('keeps a quotation expiry out of the service period', () => {
  const result = extractDates('이용 시작일: 2026.06.01. 견적 만료일: 2026.06.30.', {
    start: '2026-06-01', end: '2026-06-30', quoteEnd: '2026-06-30',
  });
  assert.equal(result.start, '2026-06-01');
  assert.equal(result.end, null);
  assert.equal(result.quoteEnd, null);
});

test('accepts a labeled end date even when a separate quotation expiry is present', () => {
  const result = extractDates('이용 시작일: 2026.06.01. 견적 만료일: 2026.06.30. 이용 종료일: 2027.01.31.', {
    start: '2026-06-01', end: '2027-01-31',
  });
  assert.equal(result.start, '2026-06-01');
  assert.equal(result.end, '2027-01-31');
  assert.equal(result.quoteEnd, null);
});

test('verifies a quotation that states an explicit service range', () => {
  const result = extractDates('견적 적용 이용기간: 2026.06.01 ~ 2027.01.31.', {
    start: '2026-06-01', end: '2027-01-31', quoteStart: '2026-06-01', quoteEnd: '2027-01-31',
  });
  assert.equal(result.start, '2026-06-01');
  assert.equal(result.end, '2027-01-31');
  assert.equal(result.quoteStart, '2026-06-01');
  assert.equal(result.quoteEnd, '2027-01-31');
});

test('accepts partial evidence only when its date falls inside a labeled service range', () => {
  const result = checkIntake('견적 적용 이용기간: 2026.06.01 ~ 2027.01.31. 견적 만료일: 2026.05.30.', {
    start: { value: '2026-06-01', evidence: '견적 적용 이용기간: 2026.06.01' },
    end: { value: '2027-01-31', evidence: '~ 2027.01.31' },
    quoteEnd: { value: '2026-05-30', evidence: '견적 만료일: 2026.05.30' },
  });
  assert.equal(result.start, '2026-06-01');
  assert.equal(result.end, '2027-01-31');
  assert.equal(result.quoteEnd, null);
});
