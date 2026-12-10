import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { dataPath, readLocalJson, writeLocalJson } from './local-store.mjs';

const reviewFolder = agreement => join(dataPath, 'reviews', agreement.id, agreement.packVersion);

export async function saveReview(agreement, facts, result) {
  const prefix = new Date().toISOString().replaceAll(':', '');
  const record = {
    savedAt: new Date().toISOString(),
    facts: { decision: facts.decision, start: facts.start, end: facts.end, agreementStart: facts.agreementStart,
      agreementEnd: facts.agreementEnd, total: facts.total, count: facts.count, priceList: facts.priceList,
      quoteStart: facts.quoteStart, quoteEnd: facts.quoteEnd, priorTotal: facts.priorTotal,
      type: facts.priorTotal === undefined ? 'server-rental' : 'platform-outsourcing' },
    result: { id: result.id, status: result.status, cards: result.cards, reviewDraft: result.reviewDraft,
      route: '저장한 검토', toVendor: result.toVendor, toAgency: result.toAgency, agencyTitle: result.agencyTitle },
  };
  await writeLocalJson(join(reviewFolder(agreement), `${prefix}-${result.id}.json`), record);
}

export async function recentReviews(agreement) {
  if (agreement.simulation) return [];
  const folder = reviewFolder(agreement);
  const entries = await readdir(folder).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
  return (await Promise.all(entries.filter(name => name.endsWith('.json')).sort().reverse().slice(0, 8)
    .map(name => readLocalJson(join(folder, name))))).filter(Boolean);
}
