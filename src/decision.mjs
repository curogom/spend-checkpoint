import { startRun, readQwen } from './remote.mjs';
import { registeredPack } from './packs.mjs';
import { agentSearch, liteSearch } from './retrieval.mjs';
import { outsourcingCards, outsourcedCriteria, outsourcedQueries, verifyOutsourcingRule } from './outsourcing.mjs';

const slots = ['classification', 'period', 'quotes', 'documents'];
const reference = { doc: 'doc_01..doc_05', line: '1-based line', quote: 'literal source text' };
const objectSchema = properties => ({ type: 'object', required: Object.keys(properties), additionalProperties: false, properties });
const nullableReference = extra => ({ anyOf: [objectSchema({
  doc: { type: 'string', enum: ['doc_01', 'doc_02', 'doc_03', 'doc_04', 'doc_05'] },
  line: { type: 'integer' }, quote: { type: 'string' }, ...extra,
}), { type: 'null' }] });
const refSchema = nullableReference();
const editionSchema = objectSchema({ guideline: refSchema, manual: refSchema });
const outsourcedSchema = objectSchema({ supplier: refSchema, platform: refSchema,
  review: nullableReference({ threshold: { type: 'integer' } }) });
const requirementsSchema = objectSchema({ classification: refSchema, period: refSchema,
  quotes: nullableReference({ minimum: { type: 'integer' } }), documents: refSchema });
const criteria = {
  classification: '적용 통합관리지침의 지급수수료 조항에서 개발용 서버 등 장비 임차를 기자재임차비로 정의하는 개별 문장. 서버가 포함되는 정의 문장의 시작 행부터, 뒤 행에 문장이 이어지면 그 문장까지 인용한다. 비목 종류만 나열한 일반 문장·별표는 근거에서 제외한다.',
  period: '서버 임차 등 이용기간이 협약기간을 초과할 때의 이용분과 사업비 집행 범위를 정한 조문',
  quotes: '창업기업에 적용되는 사업별 세부관리기준의 붙임 2, 기자재임차비 유의사항에서 민간업체 복수견적 개수를 명시한 구절. 민간기업 주체와 최소 개수를 같은 문장에 포함하고 minimum 정수를 반환. 대학·연구기관 내부 기준단가 구절 제외',
  documents: '창업기업에 적용되는 사업별 세부관리기준의 붙임 2, 기자재임차비 증빙서류에서 견적서와 기자재기준단가표를 함께 요구하는 행. 통합관리지침에 있는 동일 문구나 주관기관 표에서 고르지 않음',
};
const queries = [
  '창업사업화 지원사업 통합관리지침 일부개정 전부개정 표지 개정 부칙 시행일 체결 협약',
  '중소기업창업 지원사업 통합관리지침 전부개정 부칙 시행일',
  '초기창업패키지 세부관리기준 개정 부칙 시행일',
  '초기창업패키지 창업기업 모집공고 협약기간',
  '서버임차 이용기간 협약기간 초과 이내 이용 사업비 집행',
  '기자재임차비 장비 개발 과제 임차 지급수수료',
  '기자재임차비 붙임 2 창업기업등 지급수수료 증빙서류 견적서 기자재기준단가표',
  '기자재임차비 붙임 2 창업기업등 지급수수료 유의사항 민간기업 2개 이상의 복수견적',
];
const rentalAgentQuery = '이 창업지원사업에서 민간기업 기자재 임차 시 복수견적과 기준단가표는 어떤 원문에 있나요? 창업기업 대상 원문 표 제목과 두 행을 찾아서 인용하세요.';
const normalize = text => text.replace(/\s+/g, ' ').trim();
const isoDate = text => typeof text === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(text)
  && Number.isFinite(Date.parse(text)) && new Date(text).toISOString().slice(0, 10) === text;
const demoReads = new Map();
const demoReadTtlMs = 10 * 60 * 1000;
const positive = value => Number.isSafeInteger(value) && value >= 0 ? value : null;

function validatedFacts(input) {
  if (!input || typeof input !== 'object') throw new Error('입력에서 거래 사실을 확인하세요.');
  const dates = ['decision', 'agreementStart', 'agreementEnd', 'start', 'end'];
  for (const date of dates) {
    if (!isoDate(input[date])) throw new Error('입력에서 판단일·협약기간·이용기간을 확인하세요.');
  }
  if (input.agreementEnd < input.agreementStart || input.end < input.start) throw new Error('입력에서 시작일과 종료일을 확인하세요.');
  const quoteStart = isoDate(input.quoteStart) ? input.quoteStart : null;
  const quoteEnd = isoDate(input.quoteEnd) ? input.quoteEnd : null;
  const validTerm = quoteStart === input.start && quoteEnd === input.end;
  const outsourced = input.type === 'platform-outsourcing';
  return {
    decision: input.decision, agreementStart: input.agreementStart, agreementEnd: input.agreementEnd,
    start: input.start, end: input.end, quoteStart, quoteEnd,
    total: (validTerm || outsourced) && input.total > 0 ? positive(input.total) : null, count: validTerm ? positive(input.count) : null,
    priceList: validTerm && typeof input.priceList === 'boolean' ? input.priceList : null,
    notice: typeof input.notice === 'string' ? input.notice.trim().slice(0, 280) : '',
    subject: outsourced ? '프리랜서 마켓에 등록된 개인' : input.subject === 'private' ? '민간업체' : null,
    transaction: outsourced ? '플랫폼 등록 개인에게 외주용역 의뢰' : input.type === 'server-rental' ? '개발용 서버 기간제 임차' : null,
    stage: '계약 전', payment: outsourced ? '프리랜서 마켓을 통해 지급 예정' : '일시불 단일 청구',
    ...(outsourced ? { priorTotal: positive(input.priorTotal) } : {}),
    purpose: input.planned === true ? '사업화 목적·편성 예산 이내' : '미확인',
    question: typeof input.question === 'string' ? input.question.slice(0, 500) : '',
  };
}

function expose(documents, ranges) {
  const output = new Map();
  for (const { doc, first, last } of ranges) {
    const document = documents.get(doc);
    if (!document) continue;
    const rows = output.get(doc) ?? new Map();
    for (let line = first; line <= last && line <= document.lines.length; line++) {
      rows.set(line, document.lines[line - 1]);
    }
    const anchor = document.lines.slice(0, first - 1).findLastIndex(line => /^#{2,} /.test(line));
    if (anchor >= 0 && first - anchor < 100) rows.set(anchor + 1, document.lines[anchor]);
    output.set(doc, rows);
  }
  return output;
}

function editionRows(documents, recalled) {
  const selected = new Map();
  for (const [doc, document] of documents) {
    const rows = new Map();
    const allowed = recalled?.get(doc);
    const anchors = document.lines.flatMap((line, i) =>
      (i < 42 || /시행일|부\s*칙|체결되는\s*협약|본 관리기준은.+시행/.test(line)) ? [i + 1] : []);
    for (const anchor of anchors) {
      for (let n = Math.max(1, anchor - 1); n <= Math.min(document.lines.length, anchor + 3); n++) {
        if (!recalled || allowed?.has(n)) rows.set(n, document.lines[n - 1]);
      }
    }
    if (rows.size) selected.set(doc, rows);
  }
  return selected;
}

function allRows(documents) {
  return new Map([...documents].map(([doc, source]) => [doc, new Map(source.lines.map((text, i) => [i + 1, text]))]));
}

function format(rows) {
  return [...rows].sort(([a], [b]) => a.localeCompare(b)).map(([doc, lines]) =>
    `# ${doc}\n${[...lines].sort(([a], [b]) => a - b).map(([number, text]) => `${number} | ${text}`).join('\n')}`).join('\n\n');
}

function checkReference(candidate, exposed, documents, reconcile = false) {
  const { doc, line, quote } = candidate ?? {};
  if (!documents.has(doc) || !Number.isSafeInteger(line) || typeof quote !== 'string' || quote.length < 12 || quote.length > 420) {
    return { code: 'missing-or-invalid-reference' };
  }
  if (!exposed.get(doc)?.has(line)) return { code: 'line-not-exposed' };
  const source = documents.get(doc);
  const needle = normalize(quote);
  const find = first => {
    const firstText = normalize(source.lines[first - 1] ?? '');
    if (!firstText) return null;
    for (let end = first; end <= first + 4 && exposed.get(doc).has(end); end++) {
      const raw = source.lines.slice(first - 1, end).join('\n');
      const offset = normalize(raw).indexOf(needle);
      if (offset >= 0 && offset < firstText.length) return { doc, line: first, end, raw, quote };
    }
    return null;
  };
  const direct = find(line);
  if (direct) return direct;
  if (reconcile) {
    const nearby = [line - 1, line + 1].map(find).filter(Boolean);
    if (nearby.length === 1) return { ...nearby[0], proposedLine: line };
  }
  return { code: 'literal-mismatch' };
}

function checkEdition(candidate, family, facts, pack, exposed, documents) {
  const found = checkReference(candidate, exposed, documents);
  if (found.code) return found;
  const edition = pack.editions.find(row => row.문서ID === found.doc);
  if (!edition?.문서계열.includes(family)) return { code: 'edition-family-mismatch' };
  if (!/시행|개정|관리기준|관리지침|부칙/.test(found.quote)) return { code: 'edition-evidence-mismatch' };
  const official = pack.editions.filter(row => row.문서계열 === edition.문서계열
    && row.원문개정일 && row.원문개정일 <= facts.decision
    && row.부칙시행일표기 && row.부칙시행일표기 <= facts.decision
    && (!row.게시일표시값 || row.게시일표시값 <= facts.decision));
  official.sort((a, b) => b.원문개정일.localeCompare(a.원문개정일));
  if (official[0]?.문서ID !== edition.문서ID) return { code: 'edition-date-mismatch' };
  if (family === '세부관리기준' && facts.priorTotal !== undefined) {
    const [year, month, day] = edition.부칙시행일표기.split('-').map(Number);
    const text = found.quote.replace(/\s+/g, '');
    const written = new RegExp(`${year}년0?${month}월0?${day}일`);
    if (!written.test(text) || !text.includes('시행')) return { code: 'edition-effective-date-unconfirmed' };
  }
  if (facts.agreementStart < edition.원문개정일 && family.includes('통합관리지침')) return { code: 'edition-agreement-unconfirmed' };
  return { ...found, name: edition.판본, dateNote: edition.시행일판독상태 };
}

function sourceFor(pack, scope, found) {
  const document = pack.scopes[scope].get(found.doc);
  const line = document.mapped ? document.mapped.get(found.line) : found.line;
  if (!line) return null;
  const full = pack.scopes.full.get(found.doc);
  const location = pack.locations.find(row => row.정제파일 === `${found.doc}.md` && Number(row.시작줄) <= line && line <= Number(row.끝줄));
  const title = full.lines.slice(0, line).findLast(text => /^#{2,} /.test(text))?.replace(/^#+\s+/, '') ?? '';
  return { ...found, title, fullLine: line, location: location?.원본위치 ?? '', name: full.row.문서명,
    original: full.row.원본파일, officialUrl: full.row.공식URL };
}

function checkRequirement(slot, proposed, editions, pack, scope, exposed, documents) {
  const ref = checkReference(proposed, exposed, documents, Object.hasOwn(outsourcedCriteria, slot));
  if (ref.code) return ref;
  const isManual = ['quotes', 'documents', 'platform', 'review'].includes(slot);
  const edition = isManual ? editions.manual : editions.guideline;
  if (edition.code || ref.doc !== edition.doc) return { code: 'edition-mismatch' };
  const evidence = sourceFor(pack, scope, ref);
  if (!evidence) return { code: 'source-location-unavailable' };
  if (Object.hasOwn(outsourcedCriteria, slot)) return verifyOutsourcingRule(slot, evidence, proposed);
  const text = normalize(ref.quote);
  if (slot === 'period' && !(/서버\s*임차/.test(text) && /협약기간.*초과.*이내.*집행/.test(text))) return { code: 'period-rule-mismatch' };
  if (slot === 'classification' && !(/기자재\s*임차비/.test(text) && /서버/.test(text) && /경비/.test(text))) return { code: 'classification-mismatch' };
  if (isManual && !(/붙임\s*2.*창업기업.*지급수수료/.test(evidence.title) && /기자재\s*임차비/.test(text))) {
    return { code: 'attachment-subject-mismatch' };
  }
  if (slot === 'documents' && !(/증빙서류/.test(evidence.title) && /견적서/.test(text) && /기준\s*단가표/.test(text))) {
    return { code: 'attachment-document-mismatch' };
  }
  if (slot === 'quotes') {
    const minimum = /민간기업.*?(\d+)개\s*이상.*?복수견적/.exec(text)?.[1];
    if (!/유의사항/.test(evidence.title) || !minimum || Number(minimum) !== proposed.minimum) return { code: 'attachment-operator-mismatch' };
    return { ...evidence, minimum: Number(minimum) };
  }
  return evidence;
}

function resultCards(facts, rules) {
  const outside = facts.start < facts.agreementStart || facts.end > facts.agreementEnd;
  const boundary = new Date(`${facts.agreementEnd}T00:00:00Z`);
  boundary.setUTCDate(boundary.getUTCDate() + 1);
  const outsideStart = [boundary.toISOString().slice(0, 10), facts.start].sort().at(-1);
  const trailingStart = new Date(`${outsideStart}T00:00:00Z`);
  const end = new Date(`${facts.end}T00:00:00Z`);
  const differenceDays = Math.round((end.getTime() - trailingStart.getTime()) / 86_400_000) + 1;
  const monthEnd = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0));
  const outsideMonths = trailingStart.getUTCDate() === 1 && end.getUTCDate() === monthEnd.getUTCDate()
    ? (end.getUTCFullYear() - trailingStart.getUTCFullYear()) * 12 + end.getUTCMonth() - trailingStart.getUTCMonth() + 1 : null;
  const startsEarly = facts.start < facts.agreementStart;
  const outsideLabel = facts.end > facts.agreementEnd
    ? `협약 밖 ${outsideMonths === null ? `${differenceDays}일` : `${outsideMonths}개월`} (${outsideStart}~${facts.end})을 포함합니다.${startsEarly ? ' 협약 시작일 전 이용기간도 있습니다.' : ''}`
    : '협약 시작일 전 이용기간을 포함합니다.';
  const cards = [];
  const add = (id, label, ok, warn) => {
    const evidence = rules[id];
    const content = evidence.code ? ['hold', '검색 근거 미확보', []] : warn ?? ok;
    cards.push({ id, label, status: content[0], message: content[1], questions: content[2] ?? [],
      evidence: evidence.code ? null : evidence, code: evidence.code ?? null });
  };
  const ask = (message, questions) => ['ask', message, questions];
  add('classification', '지출 비목', ['pass', '기자재 임차비 검토 대상']);
  add('period', '협약기간', ['pass', '협약 밖 이용분이 없습니다.'], outside
    ? ['warn', `${outsideLabel} 전액 사업비 계상 요청을 보류하세요.`] : null);
  add('quotes', '복수견적', ['pass', '현재 기간의 민간 복수견적 조건을 확인했습니다.'],
    facts.count === null ? ask('변경 기간에 맞는 견적을 확인하세요.', ['count', 'validity'])
      : facts.count < rules.quotes.minimum ? ['warn', `같은 이용기간의 서로 다른 민간업체 견적 ${rules.quotes.minimum - facts.count}곳이 더 필요합니다.`] : null);
  add('documents', '견적 증빙', ['pass', '현재 견적 총액과 기준단가표가 확인됐습니다.'],
    facts.total === null || facts.priceList === null
      ? ask('현재 이용기간의 총액과 기준단가표를 확인하세요.', [facts.total === null ? 'total' : null, facts.priceList === null ? 'priceList' : null].filter(Boolean))
      : !facts.priceList ? ['warn', '현재 견적에 기자재기준단가표를 추가 요청하세요.'] : null);
  const done = cards.every(card => card.status === 'pass');
  const revisedStart = startsEarly || facts.start > facts.agreementEnd ? facts.agreementStart : facts.start;
  const revisedEnd = facts.end < facts.agreementStart || facts.end > facts.agreementEnd ? facts.agreementEnd : facts.end;
  const toVendor = outside && !rules.period.code
    ? `협약기간 안의 이용 조건(${revisedStart}~${revisedEnd})으로 재견적을 부탁드립니다.${rules.documents.code ? '' : ' 기자재기준단가표를 함께 보내 주세요.'}` : null;
  const overlaps = facts.start <= facts.agreementEnd && facts.end >= facts.agreementStart;
  const toAgency = outside && overlaps && !rules.period.code
    ? `총액 ${facts.total === null ? '미확인' : `${facts.total.toLocaleString('ko-KR')}원`}인 단일 청구 견적입니다. 협약 안 이용분만 분리 집행할 수 있는지, 가능하면 적용 산식과 필요한 증빙, 월별 계약·청구 변경 필요 여부를 확인 부탁드립니다.` : null;
  return { cards, status: done ? '주관기관 사전검토 요청 준비' : '추가 확인 필요', toVendor, toAgency };
}

function demoReadingKey(pack, scope, facts) {
  const { decision, agreementStart, agreementEnd, start, end, subject, transaction, stage, payment, purpose, notice, question } = facts;
  return JSON.stringify([pack.version, scope, decision, agreementStart, agreementEnd,
    start, end, subject, transaction, stage, payment, purpose, notice, question]);
}

export async function evaluate({ id, input, mode = 'search', useAgent = false, scope = 'excerpt', onRun,
  allowDemoRecheck = false, reuseId }) {
  const pack = registeredPack(id);
  const facts = validatedFacts(input);
  if (!facts.subject || !facts.transaction || !facts.notice) throw new Error('입력에서 거래 종류·공급 주체·교부 조건을 확인하세요.');
  if (facts.purpose === '미확인') throw new Error('입력에서 사업 목적과 편성 예산 범위를 먼저 확인하세요.');
  if (!['search', 'direct'].includes(mode) || !pack.scopes[scope]) throw new Error('알 수 없는 평가 경로입니다.');
  const outsourced = input.type === 'platform-outsourcing';
  const transactionSchema = outsourced ? outsourcedSchema : requirementsSchema;
  const run = await startRun(mode);
  onRun?.(run);
  const start = performance.now();
  const documents = pack.scopes[scope];
  const memoKey = allowDemoRecheck && !outsourced && mode === 'search' ? demoReadingKey(pack, scope, facts) : null;
  try {
    const memo = memoKey && !useAgent && demoReads.get(reuseId);
    if (memo && memo.key === memoKey && memo.until > Date.now()) {
      run.event('검증된 원문', '동일 조건 재점검', '이전 독해 근거 사용', { sourceRunId: reuseId });
      const report = { id: run.id, pack: id, scope, route: '검증된 원문 재점검', mode,
        editions: memo.editions, ...resultCards(facts, memo.rules), reusedFrom: reuseId,
        events: run.events, elapsedMs: Math.round(performance.now() - start) };
      await run.persist('result', { ...report, facts, rules: memo.rules });
      return { ...report, facts };
    }
    const searchStart = performance.now();
    if (mode === 'search') run.event('원문 검색', '근거 회수', '시작');
    const agentRows = mode === 'search' && useAgent ? await agentSearch(pack, scope,
      outsourced ? outsourcedQueries.join(' / ') : rentalAgentQuery, run) : [];
    const liteRows = mode === 'search' ? await liteSearch(pack, scope, outsourced ? [...queries.slice(0, 2), '사업별 세부관리기준 개정 부칙 시행일',
      '창업기업 모집공고 협약기간', '창업도약패키지 초기창업패키지 세부관리기준 표지', ...outsourcedQueries] : queries, run) : [];
    if (mode === 'search') run.event('원문 검색', '근거 회수', '완료', { elapsedMs: Math.round(performance.now() - searchStart) });
    const route = mode === 'direct' ? '원문 직접 전달'
      : agentRows.length ? 'AutoRAG Agent + Lite' : 'AutoRAG Lite';
    const exposed = mode === 'direct' ? allRows(documents) : expose(documents, [...agentRows, ...liteRows]);
    const versionRows = editionRows(documents, mode === 'direct' ? null : exposed);
    const common = { reference, case: facts };
    const ask = (phase, instruction, expected, rows, extra = {}) => {
      const keys = expected.required.join(', ');
      const template = JSON.stringify(Object.fromEntries(expected.required.map(key => [key, null])));
      return readQwen(run, phase, [
        { role: 'system', content: `당신은 창업지원사업 결제 전 원문 독해 도우미다. 출력할 JSON의 최상위 키는 정확히 ${keys}이다. 다른 최상위 키나 래퍼를 쓰지 않는다. 아래 형식은 비어 있는 예시다. ${template} 각 값을 원문 참조 객체로 채운다. 근거 부족이면 null로 둔다. 참조에는 doc, line, quote를 사용한다. 인용은 원문 그대로의 구절이며 line은 구절이 시작하는 표시 줄번호다. 한 문서의 후보를 다른 문서의 줄과 섞지 않는다. 산술이나 승인 여부는 작성하지 않는다.` },
        { role: 'user', content: `${instruction}\n[입력과 판단 기준]\n${JSON.stringify({ ...common, ...extra })}\n\n[원문]\n${format(rows)}\n\n${instruction}\n최상위 키 ${keys}에 참조 객체 또는 null을 담은 JSON만 반환하세요.` },
      ], expected);
    };
    const editionRaw = await ask('edition', '판단일과 교부 조건에 맞게 적용할 통합관리지침과 사업별 세부관리기준을 각각 선택하세요. 시행 이전 신판을 적용하지 말고 원문의 개정·부칙 근거를 literal quote로 인용하세요. 13차 첫 면과 부칙의 연도 차이는 유지하세요.'
      + (outsourced ? ' 문서의 제명이나 표지가 회수되지 않아도 부칙의 본 관리기준 시행 문구로 사업별 세부관리기준을 구별할 수 있습니다. 각 후보 문서의 가장 마지막 부칙을 비교하고, 그 문서의 최종 시행일이 판단일 전에 해당하는 경우 시행일 한 줄 전체를 인용하세요.' : ''), editionSchema, versionRows);
    const editions = {
      guideline: checkEdition(editionRaw?.guideline, '통합관리지침', facts, pack, versionRows, documents),
      manual: checkEdition(editionRaw?.manual, '세부관리기준', facts, pack, versionRows, documents),
    };
    const eligibility = `이 거래의 앞선 판본 독해는 통합관리지침 ${editionRaw?.guideline?.doc ?? '미확인'}, 사업별 세부관리기준 ${editionRaw?.manual?.doc ?? '미확인'}으로 제안했습니다. 인용하기 전 해당 문서의 줄번호를 다시 대조하세요. 다른 문서에 문장이 같게 나오더라도 일치하는 적용 판본의 줄을 고르세요. 적용 원문이 없으면 null로 남깁니다. ${outsourced
      ? 'supplier는 적용 통합관리지침에서, platform과 review는 적용 사업별 세부관리기준에서 찾아야 합니다. review에만 원 단위 threshold 필드를 추가하세요.'
      : 'classification과 period는 적용 지침에서, quotes와 documents는 적용 세부관리기준에서 찾아야 합니다. quotes에만 minimum 필드를 추가하세요.'}`;
    const requirementRaw = await ask('requirements', eligibility, transactionSchema, exposed,
      { criteria: outsourced ? outsourcedCriteria : criteria, proposed: { guideline: editionRaw?.guideline?.doc ?? null, manual: editionRaw?.manual?.doc ?? null } });
    const verificationStart = performance.now();
    run.event('원문 검증', '판본·인용·계산 대조', '시작');
    const rules = Object.fromEntries((outsourced ? Object.keys(outsourcedCriteria) : slots).map(slot => {
      const checked = checkRequirement(slot, requirementRaw?.[slot], editions, pack, scope, exposed, documents);
      if (!checked.code && agentRows.some(row => row.doc === checked.doc && row.first <= checked.line && row.last >= checked.end)) {
        checked.agentEvidence = true;
      }
      return [slot, checked];
    }));
    const outcome = outsourced ? outsourcingCards(facts, rules) : resultCards(facts, rules);
    run.event('원문 검증', '판본·인용·계산 대조', '완료', {
      held: outcome.cards.filter(card => card.status === 'hold').length,
      elapsedMs: Math.round(performance.now() - verificationStart),
    });
    const report = { id: run.id, pack: id, scope, route, mode, editions, ...outcome,
      events: run.events, elapsedMs: Math.round(performance.now() - start) };
    await run.persist('result', { ...report, facts, editionRaw, requirementRaw, rules });
    if (memoKey && Object.values(rules).every(rule => !rule.code)) {
      while (demoReads.size >= 12) demoReads.delete(demoReads.keys().next().value);
      demoReads.set(run.id, { key: memoKey, editions, rules, until: Date.now() + demoReadTtlMs });
    }
    return { ...report, facts };
  } catch (error) {
    await run.persist('incomplete', { id: run.id, mode, places: run.events, reason: error.message, elapsedMs: Math.round(performance.now() - start) });
    throw error;
  }
}
