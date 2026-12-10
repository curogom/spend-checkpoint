const statusLabels = { pass: '확인', warn: '보완 필요', ask: '입력 확인 필요', hold: '원문 재확인 필요' };
const questionLabels = {
  count: '견적 업체 수', validity: '견적 이용기간', total: '견적 총액',
  priceList: '기자재기준단가표 포함 여부', priorTotal: '이 협약에서 동일인과 이미 계약한 금액',
};
const won = value => value === null ? '미확인' : `${value.toLocaleString('ko-KR')}원`;

export function buildReviewDraft(agreement, facts, result) {
  const rental = facts.priorTotal === undefined;
  const checks = result.cards.flatMap(card => {
    const evidence = card.status === 'hold' ? null : card.evidence;
    const location = evidence && [...new Set([evidence.location, evidence.title].filter(Boolean))].join(' · ');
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
    `적용 문서 ${result.editions.guideline.name ?? '통합관리지침 판본 미확인'} · ${result.editions.manual.name ?? '사업별 세부관리기준 판본 미확인'}`,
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
