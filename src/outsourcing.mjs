export const outsourcedCriteria = {
  supplier: '적용 통합관리지침 외주용역비의 정의 중 외부 업체와 사업자등록증 요건을 명시한 원문. 표의 증빙 목록은 제외.',
  platform: '해당 사업 세부관리기준에서 프리랜서 마켓에 등록된 개인에게 과업을 맡길 때 해당 플랫폼을 통해서만 대금을 지급할 수 있다는 완전한 문장. 두 줄이면 첫 줄부터 이어 인용. 사업자 거래 문장이나 다른 비목의 플랫폼 설명은 제외.',
  review: '해당 사업 세부관리기준의 외주용역비에서 프리랜서 마켓의 개인과 거래한 총 합계 기준으로, 임계값 초과 시 앞 항의 심의를 적용한다는 완전한 원문. 개인과의 거래 총 금액과 초과 및 심의 근거를 함께 인용하고 threshold에 원 단위 정수로 변환. 단일 거래, 업체 2천만원 또는 선급금 규정은 근거가 아님.',
};

export const outsourcedQueries = [
  '외주용역비 외부 업체 사업자등록증 등록 업체 의뢰 제작',
  '외주용역비 프리랜서 마켓 등록된 개인 과업 해당 플랫폼 대금 지급',
  '외주용역 프리랜서 마켓 개인 거래 총 금액 초과 사업운영위원회 사전심의',
];

export function verifyOutsourcingRule(slot, evidence, proposed) {
  const text = evidence.quote.replace(/\s+/g, '');
  if (slot === 'supplier') {
    return /외부업체.*사업자등록증.*의뢰/.test(text) ? evidence : { code: 'outsourcing-supplier-mismatch' };
  }
  if (slot === 'platform') {
    return /프리랜서마켓에등록된개인.*과업.*플랫폼을통하여서만.*대금지급/.test(text)
      ? evidence : { code: 'outsourcing-platform-mismatch' };
  }
  const limit = /프리랜서마켓.*개인과의거래총금액이(\d+)(천|백|십)?만원을초과.*심의/.exec(text);
  const factors = { 천: 10_000_000, 백: 1_000_000, 십: 100_000 };
  const threshold = limit ? Number(limit[1]) * (factors[limit[2]] ?? 10_000) : null;
  if (threshold === null || !Number.isSafeInteger(threshold) || threshold !== proposed.threshold) {
    return { code: 'outsourcing-threshold-mismatch' };
  }
  return { ...evidence, threshold };
}

const won = amount => `${amount.toLocaleString('ko-KR')}원`;

export function outsourcingCards(facts, rules) {
  const cards = [];
  const add = (id, label, status, message, questions = []) => {
    const rule = rules[id];
    cards.push({ id, label, status, message, questions,
      evidence: rule.code ? null : rule, code: rule.code ?? null });
  };
  add('supplier', '공통 지침의 외주 거래 상대방', rules.supplier.code ? 'hold' : 'pass',
    rules.supplier.code ? '외주업체 요건의 검색 근거 미확보'
      : '공통 지침은 사업자등록 외부 업체를 명시합니다. 등록된 개인과의 플랫폼 거래는 선택한 사업의 세부기준에서 별도로 확인합니다.');
  add('platform', '개인 프리랜서 지급 경로', rules.platform.code ? 'hold' : 'pass',
    rules.platform.code ? '이 사업 팩에서 등록된 개인에게 플랫폼으로 지급할 수 있는 원문을 확인하지 못했습니다. 개인과 계약하기 전에 주관기관에 확인하세요.'
      : '선택한 세부기준은 부득이하게 마켓 등록 개인에게 과업을 맡기는 경우 해당 플랫폼으로만 대금 지급을 허용합니다.');
  let agency = null;
  if (rules.review.code || rules.platform.code) {
    add('review', '동일 개인과의 거래 누계', 'hold', '이 사업의 개인 거래 누계와 심의 조건에 대한 검색 근거 미확보');
    agency = '온라인 프리랜서 마켓에 등록된 개인과 외주 계약을 검토 중입니다. 이 사업에서 거래가 가능한지, 필요한 사전심의와 증빙을 알려 주세요.';
  } else {
    const limit = rules.review.threshold;
    if (facts.total === null || facts.priorTotal === null || !Number.isSafeInteger(facts.priorTotal + facts.total)) {
      add('review', '동일 개인과의 거래 누계', 'ask', '현재 거래와 같은 협약의 동일인 거래액을 합쳐 심의 기준을 확인합니다.',
        [facts.total === null ? 'total' : null, facts.priorTotal === null || facts.total !== null ? 'priorTotal' : null].filter(Boolean));
    } else {
      const combined = facts.priorTotal + facts.total;
      if (combined > limit) {
        add('review', '동일 개인과의 거래 누계', 'warn',
          `합계 ${won(combined)}은 심의 기준 ${won(limit)}을 ${won(combined - limit)} 초과합니다. 계약·결제 전에 사전심의 또는 적용 가능한 예외를 확인하세요.`);
        agency = `협약기간 내 동일 개인과의 거래 누계 ${won(combined)}이 ${won(limit)}을 초과합니다. 사업운영위원회 사전심의 절차와 서류, 원문에 따른 예외 적용 여부를 알려 주세요.`;
      } else {
        add('review', '동일 개인과의 거래 누계', 'pass',
          `합계 ${won(combined)}입니다. ${won(limit)} 초과 요건에 해당하지 않습니다.`);
      }
    }
  }
  const outside = facts.start < facts.agreementStart || facts.end > facts.agreementEnd;
  if (outside) {
    cards.push({ id: 'project-term', label: '협약기간 대조', status: 'warn',
      message: '예정 과업기간 일부가 선택한 협약기간 밖입니다. 기관에 적용 조건을 확인하세요.', questions: [], evidence: null, code: null });
  }
  return { cards, status: cards.every(card => card.status === 'pass') ? '확인한 외주 요건 점검 완료' : '추가 확인 필요',
    toVendor: null, toAgency: agency, agencyTitle: '주관기관 외주 집행 문의' };
}
