const statusLabels = { pass: '확인', warn: '보완 필요', ask: '입력 확인 필요', hold: '원문 재확인 필요' };
const questionLabels = {
  count: '견적 업체 수', validity: '견적 이용기간', total: '견적 총액',
  priceList: '기자재기준단가표 포함 여부', priorTotal: '이 협약에서 동일인과 이미 계약한 금액',
};
const won = value => value == null ? '미확인' : `${value.toLocaleString('ko-KR')}원`;
const agencyChecks = ['집행 가부', '적용 산식·예외 조건', '추가 필요 서류'];
export const confirmationMethods = new Map([['phone', '유선 통화'], ['email', '이메일']]);

function editionNames(result) {
  const { editions } = result;
  if (!editions) return /^적용 문서 (.+)$/m.exec(result.reviewDraft ?? '')?.[1] ?? '적용 판본 미확인';
  return `${editions.guideline.name ?? '통합관리지침 판본 미확인'} · ${editions.manual.name ?? '사업별 세부관리기준 판본 미확인'}`;
}

function locationOf(evidence) {
  return [...new Set([evidence.location, evidence.title].filter(Boolean))].join(' · ');
}

export function buildAgencyContact(agreement, facts, result) {
  const held = result.cards.filter(card => card.status === 'hold');
  if (!result.toAgency && !held.length) return null;
  const label = agreement.label.replace(/\s+/g, ' ');
  const outsourcing = facts.type === 'platform-outsourcing' || facts.priorTotal !== undefined;
  const transaction = outsourcing ? '개인 프리랜서 플랫폼 외주' : '개발용 서버 임차';
  const term = `${facts.start} ~ ${facts.end}`;
  const editions = editionNames(result);
  const verified = result.cards.filter(card => card.status !== 'hold' && card.evidence);
  const keySource = verified.find(card => ['period', 'review', 'platform'].includes(card.id))?.evidence ?? verified[0]?.evidence;
  const holdText = held.length ? `${held.map(card => card.label).join('·')} 기준을 원문에서 확인하지 못했습니다.` : '';
  const sourcePosition = keySource ? locationOf(keySource) || '상세 위치 미확인' : '원문 위치 미확보';
  const phoneQuestion = result.toAgency && !outsourcing
    ? '협약 안 이용분을 분리 집행할 수 있나요? 적용 산식과 월별 계약 변경이 필요한지 알려 주세요.'
    : '이 거래를 집행할 수 있나요? 적용 예외나 사전 절차가 있으면 알려 주세요.';
  const checklist = agencyChecks.map(item => `□ ${item}`).join('\n');
  return {
    phone: [
      `안녕하세요. ${label} 사업비로 ${transaction}(${won(facts.total)}, ${term})를 준비 중입니다.`,
      `확인 자료는 ${editions}입니다. 원문 위치 ${sourcePosition}.`,
      ...[holdText, phoneQuestion].filter(Boolean),
      '',
      '통화 중 체크',
      checklist,
    ].join('\n'),
    subject: `[사업비 사전 문의] ${label} · ${transaction}`,
    body: [
      '안녕하세요. 아래 거래의 집행 기준을 사전에 확인하고 싶습니다.',
      '',
      `협약 ${label} (${facts.agreementStart} ~ ${facts.agreementEnd})`,
      `거래 ${transaction} · 판단일 ${facts.decision} · 기간 ${term} · 총액 ${won(facts.total)}`,
      `적용 문서 ${editions}`,
      ...(keySource ? [`확인한 원문 ${keySource.name} · ${sourcePosition}`, keySource.officialUrl].filter(Boolean) : ['검색 근거 미확보']),
      '',
      ...(holdText ? [holdText] : []),
      result.toAgency ?? '위 항목에 적용할 원문 기준과 처리 방법을 알려 주세요.',
      '집행 가부, 적용 산식·예외 조건, 추가 필요 서류를 회신 부탁드립니다.',
    ].join('\n'),
  };
}

export function appendConfirmation(draft, confirmation) {
  if (!confirmation) return draft;
  return `${draft}\n\n[담당자 사전 확인 기록]\n확인 수단 ${confirmationMethods.get(confirmation.method)} · 확인 일자 ${confirmation.date}\n${confirmation.note}`;
}

export function buildReviewDraft(agreement, facts, result) {
  const rental = facts.priorTotal === undefined;
  const checks = result.cards.flatMap(card => {
    const evidence = card.status === 'hold' ? null : card.evidence;
    const location = evidence && locationOf(evidence);
    const page = evidence && /PDF (\d+)면/.exec(evidence.location)?.[1];
    const source = evidence && `${evidence.officialUrl}${page ? `#page=${page}` : ''}`;
    const questions = card.questions.map(code => questionLabels[code]).filter(Boolean);
    return [
      `- [${statusLabels[card.status]}] ${card.label} / ${card.message}`,
      ...(questions.length ? [`  확인할 입력 ${questions.join(', ')}`] : []),
      ...(evidence ? [`  근거 ${[evidence.name, location, `정제본 ${evidence.fullLine}행`].filter(Boolean).join(' · ')}`, `  ${source}`] : []),
    ];
  });
  return [
    '[사업비 사전검토 요청 초안]',
    `협약 ${agreement.label.replace(/\s+/g, ' ')} (${facts.agreementStart} ~ ${facts.agreementEnd})`,
    `거래 ${facts.transaction} / ${facts.stage} / ${facts.payment}`,
    `판단일 ${facts.decision} · ${rental ? '이용기간' : '과업기간'} ${facts.start} ~ ${facts.end}`,
    `견적 총액 ${won(facts.total)}`,
    `적용 문서 ${editionNames(result)}`,
    `사전점검 상태 ${result.status}`,
    '',
    '첨부 준비',
    ...(rental ? [
      `- 견적서: 입력 기준 ${facts.count === null ? '견적 수·현 기간 적용 여부 미확인' : `유효 견적 ${facts.count}곳`}`,
      `- 기자재기준단가표: 입력 기준 ${facts.priceList === null ? '미확인' : facts.priceList ? '포함' : '미포함'}`,
    ] : [`- 외주 견적 및 과업 자료 준비 · 이 협약의 동일인 기존 계약액 ${won(facts.priorTotal)}`]),
    '',
    '점검 결과',
    ...checks,
    '',
    '주관기관 확인 요청',
    result.toAgency ?? '위 거래 조건과 첨부 목록을 바탕으로 집행 전 사전검토 및 추가 필요 서류 안내를 부탁드립니다.',
  ].join('\n');
}
