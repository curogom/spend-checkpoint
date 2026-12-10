import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { dataPath, isIsoDate, readLocalJson, writeLocalJson } from './local-store.mjs';
import { containsPrivateData, privateDataMessage } from './privacy.mjs';
import { appendConfirmation, buildAgencyContact, confirmationMethods } from './review-draft.mjs';

const reviewFolder = agreement => join(dataPath, 'reviews', agreement.id, agreement.packVersion);
const reviewFiles = folder => readdir(folder).catch(error => { if (error.code === 'ENOENT') return []; throw error; });

export async function saveReview(agreement, facts, result) {
  const prefix = new Date().toISOString().replaceAll(':', '');
  const record = {
    savedAt: new Date().toISOString(),
    facts: { decision: facts.decision, start: facts.start, end: facts.end, agreementStart: facts.agreementStart,
      agreementEnd: facts.agreementEnd, total: facts.total, count: facts.count, priceList: facts.priceList,
      quoteStart: facts.quoteStart, quoteEnd: facts.quoteEnd, priorTotal: facts.priorTotal,
      type: facts.priorTotal === undefined ? 'server-rental' : 'platform-outsourcing' },
    result: { id: result.id, status: result.status, cards: result.cards, reviewDraft: result.reviewDraft,
      route: '저장한 검토', toVendor: result.toVendor, toAgency: result.toAgency, agencyTitle: result.agencyTitle,
      agencyContact: result.agencyContact },
  };
  await writeLocalJson(join(reviewFolder(agreement), `${prefix}-${result.id}.json`), record);
}

function restoredReview(agreement, record) {
  const { result, confirmation } = record;
  return { ...record, result: { ...result, saved: true, confirmation,
    agencyContact: result.agencyContact ?? buildAgencyContact(agreement, record.facts, result),
    reviewDraft: appendConfirmation(result.reviewDraft, confirmation) } };
}

export async function recentReviews(agreement) {
  const folder = reviewFolder(agreement);
  const entries = await reviewFiles(folder);
  return (await Promise.all(entries.filter(name => name.endsWith('.json')).sort().reverse().slice(0, 8)
    .map(name => readLocalJson(join(folder, name))))).filter(Boolean).map(record => restoredReview(agreement, record));
}

export async function saveConfirmation(agreement, { reviewId, method, date, note, anonymized }) {
  if (typeof reviewId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(reviewId)) {
    throw new Error('입력한 검토 기록 식별자가 올바르지 않습니다.');
  }
  if (!confirmationMethods.has(method) || !isIsoDate(date)) throw new Error('입력에서 확인 수단과 확인 일자를 지정해 주세요.');
  const memo = typeof note === 'string' ? note.trim() : '';
  if (anonymized !== true || memo.length < 2 || memo.length > 600) {
    throw new Error('입력 메모를 비식별 문구 2~600자로 작성하고 확인란에 표시해 주세요.');
  }
  if (containsPrivateData(memo)) throw new Error(privateDataMessage);
  const folder = reviewFolder(agreement);
  const filename = (await reviewFiles(folder)).find(name => name.endsWith(`-${reviewId}.json`));
  const path = filename && join(folder, filename);
  const record = path && await readLocalJson(path);
  if (record?.result.id !== reviewId || !buildAgencyContact(agreement, record.facts, record.result)) {
    throw new Error('입력한 협약에서 담당자 확인이 필요한 검토 기록을 찾지 못했습니다.');
  }
  const confirmation = { method, date, note: memo };
  await writeLocalJson(path, { ...record, confirmation });
  return { confirmation, reviewDraft: appendConfirmation(record.result.reviewDraft, confirmation) };
}
