import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { dataPath, isIsoDate, readLocalJson, writeLocalJson } from './local-store.mjs';
import { listPacks, registerPack } from './packs.mjs';

const directory = join(dataPath, 'agreements');
const safeId = /^[0-9a-f-]{36}$/;
export const demoId = 'demo-initial';

function stateFor(agreement, packs) {
  const current = packs.find(candidate => candidate.id === agreement.packId);
  const official = current?.noticeUrl ? { label: current.label, notice: current.notice, url: current.noticeUrl } : undefined;
  return { ...agreement, official, publishedOn: current?.publishedOn,
    ready: current?.status === '검색 가능' && current.version === agreement.packVersion };
}

export async function listAgreements() {
  const [entries, packs] = await Promise.all([
    readdir(directory).catch(error => { if (error.code === 'ENOENT') return []; throw error; }),
    listPacks(),
  ]);
  const saved = (await Promise.all(entries.filter(name => name.endsWith('.json') && safeId.test(name.slice(0, -5)))
    .map(name => readLocalJson(join(directory, name))))).filter(Boolean);
  saved.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const initial = packs.find(pack => pack.id === 'pack');
  if (initial?.status === '검색 가능') saved.unshift({
    id: demoId, label: '2025 초기창업패키지 · 시연 협약', packId: initial.id, packVersion: initial.version,
    agreementStart: '2025-05-01', agreementEnd: '2026-01-31', noticeMode: 'published', notice: '',
    simulation: true,
  });
  return saved.map(agreement => stateFor(agreement, packs));
}

export async function createAgreement(input) {
  const { packId, agreementStart, agreementEnd, noticeMode } = input ?? {};
  const selected = (await listPacks()).find(pack => pack.id === packId && !pack.historical);
  if (!selected) throw new Error('등록할 지원사업을 선택하세요.');
  const label = String(input?.label ?? '').trim() || selected.label;
  const notice = String(input?.notice ?? '').trim();
  if (!label || label.length > 80 || !isIsoDate(agreementStart) || !isIsoDate(agreementEnd) || agreementStart > agreementEnd) {
    throw new Error('협약 이름과 시작·종료일을 확인하세요.');
  }
  if (selected.publishedOn && agreementStart < selected.publishedOn) throw new Error('협약 시작일이 선택한 사업 공고일보다 앞섭니다. 사업연도를 확인하세요.');
  if (!['published', 'specified', 'unknown'].includes(noticeMode) || notice.length > 240) {
    throw new Error('협약에 별도로 안내된 기준이 있는지 확인하세요.');
  }
  const pack = await registerPack(packId);
  const agreement = {
    id: randomUUID(), label, packId, packVersion: pack.version, agreementStart, agreementEnd,
    noticeMode, notice: noticeMode === 'specified' ? notice : '', createdAt: new Date().toISOString(),
  };
  await writeLocalJson(join(directory, `${agreement.id}.json`), agreement);
  return { ...agreement, ready: true };
}

export async function agreementFor(id) {
  const agreement = (await listAgreements()).find(candidate => candidate.id === id);
  if (!agreement?.ready) throw new Error('협약을 선택하고 연결된 규정 팩을 확인하세요.');
  return agreement;
}

export function factsForAgreement(agreement, input) {
  const draft = input ?? {};
  if (agreement.publishedOn && isIsoDate(draft.decision) && draft.decision < agreement.publishedOn) {
    throw new Error('입력한 점검 기준일이 선택한 사업 공고일보다 앞섭니다.');
  }
  if (agreement.noticeMode === 'specified') throw new Error('협약에 별도 기준이 안내되었습니다. 해당 판본과 적용 조건을 먼저 대조하세요.');
  if (agreement.noticeMode === 'unknown') throw new Error('협약에 별도 적용 기준이 안내되었는지 확인하세요.');
  const notice = '별도 적용 안내가 없다. 판단일에 공개된 기준으로 점검한다.';
  return { ...draft, agreementStart: agreement.agreementStart, agreementEnd: agreement.agreementEnd, notice };
}
