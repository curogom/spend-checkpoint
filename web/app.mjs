const select = document.querySelector('#pack');
const button = document.querySelector('#register');
const status = document.querySelector('#pack-state');
const source = document.querySelector('#pack-source');
const el = id => document.getElementById(id);
const knownActions = ['baseline', 'quotes', 'shorten', 'fill-synthetic', 'apply-quote'];
const names = { count: ['새 견적 업체 수', 'quote-count'], validity: ['새 견적의 이용 유효기간', 'quote-start'],
  total: ['현재 견적 총액', 'quote-total'], priorTotal: ['같은 협약에서 동일인과 이미 계약한 금액', 'manual-prior'], priceList: ['새 견적의 기준단가표 포함 여부', 'quote-sheet'] };
const manualTargets = { count: 'manual-count', validity: 'manual-quote-start', total: 'manual-total', priceList: 'manual-sheet', priorTotal: 'manual-prior' };
const quoteFields = ['manual-type', 'manual-decision', 'manual-start', 'manual-end', 'manual-total',
  'manual-count', 'manual-quote-start', 'manual-quote-end', 'manual-sheet'];
let activePack;
let activeAgreement;
let agreements = [];
let programs = [];
let reviews = [];
let manualFlow = false;
let evaluating = false;
let extracting = false;
let retryReview = null;
let step = 0;
let previousReadingId = null;
let selectedSourceButton = null;
let agencyReviewId = null;
let data = initial();

function initial() {
  return { decision: '2025-06-01', agreementStart: '2025-05-01', agreementEnd: '2026-01-31',
    start: '2025-06-01', end: '2026-05-31', quoteStart: '2025-06-01', quoteEnd: '2026-05-31',
    total: 4_800_000, count: 1, priceList: true, subject: 'private', type: 'server-rental', planned: true,
    notice: '별도 교부본을 제출하지 않았다. 판단일에 공개된 기준으로 점검한다.',
    question: '민간 업체의 개발 서버를 기간제로 임차할 때 사업비로 결제할 수 있나요?',
  };
}

function node(tag, text, type) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (type) element.className = type;
  return element;
}

function showFacts(facts = data) {
  const summary = el('facts');
  summary.hidden = !facts.type;
  if (summary.hidden) return;
  const outsourced = facts.type === 'platform-outsourcing';
  const money = value => value == null ? '미확인' : `${value.toLocaleString('ko-KR')}원`;
  const amount = node('dl', '', 'quote-amount');
  amount.append(node('dt', '견적 총액'), node('dd', money(facts.total), 'quote-total'),
    node('dt', outsourced ? '동일인 누계(기존 계약액)' : '비교견적'),
    node('dd', outsourced ? money(facts.priorTotal) : facts.count == null ? '미확인' : `${facts.count}곳`));
  summary.replaceChildren(amount, showPeriods(facts, outsourced ? '과업기간' : '이용기간'));
}

function showPeriods(facts, quotedLabel) {
  const periods = node('div', '', 'periods');
  const day = 86_400_000;
  const [agreementStart, start] = [facts.agreementStart, facts.start].map(Date.parse);
  const [agreementEnd, end] = [facts.agreementEnd, facts.end].map(date => Date.parse(date) + day);
  const first = Math.min(agreementStart, start);
  const last = Math.max(agreementEnd, end);
  const scale = last - first;
  function period(label, from, through, segments) {
    const row = node('div', '', 'period-row');
    row.append(node('span', label, 'period-label'), node('span', `${from} – ${through}`, 'period-date'));
    if (Number.isFinite(scale) && scale > 0) {
      const track = node('div', '', 'period-track');
      track.setAttribute('aria-hidden', 'true');
      for (const [startAt, endAt, tone] of segments) {
        if (endAt <= startAt) continue;
        const segment = node('span', '', `period-segment ${tone}`);
        segment.style.setProperty('--start', `${(startAt - first) * 100 / scale}%`);
        segment.style.setProperty('--length', `${(endAt - startAt) * 100 / scale}%`);
        track.append(segment);
      }
      row.append(track);
    }
    periods.append(row);
  }
  period('협약기간', facts.agreementStart, facts.agreementEnd, [[agreementStart, agreementEnd, 'agreement']]);
  period(quotedLabel, facts.start, facts.end, [
    [start, Math.min(end, agreementStart), 'outside'],
    [Math.max(start, agreementStart), Math.min(end, agreementEnd), 'within'],
    [Math.max(start, agreementEnd), end, 'outside'],
  ]);
  if (start < agreementStart || end > agreementEnd) {
    periods.append(node('p', '협약 밖 기간 포함', 'outside-note'));
  }
  return periods;
}

function renderTrace({ id, events }) {
  if (!id || !Array.isArray(events) || !events.length) return;
  el('trace-id').textContent = `· ${id.slice(0, 8)}`;
  const agent = events.findLast(event => event.service === 'AutoRAG Agent');
  const lite = events.findLast(event => event.service === 'AutoRAG Lite');
  const searchEvent = events.findLast(event => event.service === '원문 검색');
  const qwen = events.filter(event => event.service === '제공 Qwen API');
  const responses = qwen.filter(event => event.status === '응답');
  const attempts = qwen.filter(event => event.status === '요청');
  const lastQwen = qwen.at(-1);
  const verified = events.findLast(event => event.service === '원문 검증');
  const reused = events.some(event => event.service === '검증된 원문');
  const qwenStatus = responses.length === 2 ? '두 단계 응답 완료'
    : lastQwen?.status === '미완료' || lastQwen?.status === 'JSON 오류' ? '응답 미완료'
      : attempts.length ? '응답 대기' : '대기';
  const usage = responses.length === 2 && attempts.length === 2 && responses.every(x => Number.isFinite(x.usage?.total_tokens))
    ? ` · ${responses.reduce((sum, x) => sum + x.usage.total_tokens, 0).toLocaleString('ko-KR')}토큰` : '';
  const agentStatus = agent?.status === '검증 가능한 원문 회수' ? 'Agent 회수 확인'
    : agent?.status === '호출' ? 'Agent 검색 중'
      : agent ? 'Agent 근거 미확보' : '';
  const search = [agentStatus, lite ? `Lite ${lite.status}` : ''].filter(Boolean).join(' · ');
  const time = ms => Number.isFinite(ms) ? ` · ${ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}초`}` : '';
  const readingTimes = qwen.filter(event => Number.isFinite(event.elapsedMs));
  const readingTime = readingTimes.length ? time(readingTimes.reduce((sum, event) => sum + event.elapsedMs, 0)) : '';
  el('trace-steps').replaceChildren(...(reused ? [['원문 검증', '이전 실행의 검증 근거 사용']]
    : [
      ['원문 검색', `${search || (searchEvent ? '원문 찾는 중' : '대기')}${time(searchEvent?.elapsedMs)}`],
      ['Qwen 독해', `${qwenStatus}${readingTime}${usage}`],
      ['원문 검증', verified?.status === '완료' ? `대조 완료 · 근거 미확보 ${verified.held}건${time(verified.elapsedMs)}` : verified ? '대조 중' : '대기'],
    ]).map(([phase, description]) => {
    const row = node('li');
    row.append(node('strong', phase), node('span', description));
    return row;
  }));
  el('trace-events').replaceChildren(...events.map(event => node('li', [
    event.service, event.phase, event.status, event.model,
    event.http ? `HTTP ${event.http}` : '',
    event.sourceRunId ? `원래 실행 ${event.sourceRunId.slice(0, 8)}` : '',
    event.ranges?.length ? event.ranges.map(r => `${r.doc}:${r.first}`).join(', ') : '',
    Number.isFinite(event.elapsedMs) ? `${(event.elapsedMs / 1000).toFixed(2)}초` : '',
  ].filter(Boolean).join(' · '))));
}

function clearEvidence(restore = false) {
  el('source-pane').hidden = true;
  document.querySelectorAll('.inline-source').forEach(panel => panel.remove());
  if (selectedSourceButton) {
    selectedSourceButton.setAttribute('aria-expanded', 'false');
    if (restore) selectedSourceButton.focus();
    selectedSourceButton = null;
  }
}

function showEvidence(card, button, evidence) {
  if (selectedSourceButton === button) return clearEvidence(true);
  clearEvidence();
  selectedSourceButton = button;
  button.setAttribute('aria-expanded', 'true');
  const mobile = matchMedia('(max-width: 760px)').matches;
  const pane = mobile ? node('div', '', 'inline-source') : el('source-pane');
  if (mobile) card.append(pane);
  pane.hidden = false;
  const heading = [...new Set([evidence.title, evidence.location].filter(Boolean))].join(' · ');
  pane.replaceChildren(node('h3', evidence.name), node('p', `${heading} · 정제본 ${evidence.fullLine}행${evidence.agentEvidence ? ' · Agent 회수 확인' : ''}`, 'muted'),
    node('blockquote', evidence.raw));
  const original = node('a', evidence.original.endsWith('.pdf') ? '원본 PDF 해당 면 열기' : '원본 HWP 내려받기');
  const page = /PDF (\d+)면/.exec(evidence.location)?.[1];
  original.href = `/api/original?pack=${encodeURIComponent(activePack)}&doc=${encodeURIComponent(evidence.doc)}${page ? `#page=${page}` : ''}`;
  original.target = '_blank';
  original.rel = 'noopener';
  const close = node('button', '원문 닫기', 'secondary');
  close.type = 'button';
  close.addEventListener('click', () => clearEvidence(true));
  pane.addEventListener('keydown', event => { if (event.key === 'Escape') clearEvidence(true); }, { once: true });
  pane.append(original, close);
  close.focus();
}

function showReviewDraft(text = '') {
  const panel = el('review-draft');
  panel.hidden = !text;
  if (!text) panel.open = false;
  el('draft-text').textContent = text;
  el('draft-status').textContent = '';
}

for (const [buttonId, statusId, text] of [
  ['copy-draft', 'draft-status', () => el('draft-text').textContent],
  ['copy-phone', 'phone-status', () => el('phone-text').textContent],
  ['copy-email', 'email-status', () => `제목 ${el('email-subject').textContent}\n\n${el('email-body').textContent}`],
]) {
  el(buttonId).addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(text());
      el(statusId).textContent = '복사했습니다.';
    } catch {
      el(statusId).textContent = '문안을 선택해 직접 복사하세요.';
    }
  });
}

function showConfirmation(confirmation) {
  el('confirmation-method').value = confirmation?.method ?? '';
  el('confirmation-date').value = confirmation?.date ?? '';
  el('confirmation-note').value = confirmation?.note ?? '';
  el('confirmation-anonymized').checked = false;
  el('confirmation-saved').hidden = !confirmation;
}

function showAgencyContact(result = {}) {
  const { agencyContact, saved, id, confirmation } = result;
  agencyReviewId = agencyContact && saved ? id : null;
  el('agency-confirmation').hidden = !agencyContact;
  el('agency-memo').hidden = !agencyReviewId;
  for (const id of ['agency-phone', 'agency-email', 'agency-memo']) el(id).open = false;
  for (const id of ['phone-status', 'email-status', 'confirmation-error']) el(id).textContent = '';
  el('save-confirmation').disabled = false;
  showConfirmation(confirmation);
  el('phone-text').textContent = agencyContact?.phone ?? '';
  el('email-subject').textContent = agencyContact?.subject ?? '';
  el('email-body').textContent = agencyContact?.body ?? '';
  if (agencyContact) {
    const subject = encodeURIComponent(agencyContact.subject);
    const body = encodeURIComponent(agencyContact.body.replaceAll('\n', '\r\n'));
    el('open-email').href = `mailto:?subject=${subject}&body=${body}`;
  } else {
    el('open-email').removeAttribute('href');
  }
}

el('confirmation-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!agencyReviewId || !activeAgreement || el('save-confirmation').disabled) return;
  const agreement = activeAgreement;
  const reviewId = agencyReviewId;
  const stillOpen = () => activeAgreement?.id === agreement.id && agencyReviewId === reviewId;
  el('save-confirmation').disabled = true;
  el('confirmation-error').textContent = '';
  try {
    const result = await post('/api/reviews/confirmation', {
      agreementId: agreement.id, reviewId,
      method: el('confirmation-method').value, date: el('confirmation-date').value,
      note: el('confirmation-note').value, anonymized: el('confirmation-anonymized').checked,
    });
    if (stillOpen()) {
      showConfirmation(result.confirmation);
      showReviewDraft(result.reviewDraft);
    }
    if (activeAgreement?.id === agreement.id) await loadHistory(agreement);
  } catch (error) {
    if (stillOpen()) el('confirmation-error').textContent = error.message;
  } finally {
    if (stillOpen()) el('save-confirmation').disabled = false;
  }
});

function renderResult(result) {
  renderTrace(result);
  showReviewDraft(result.reviewDraft);
  showAgencyContact(result);
  el('eval-status').textContent = `${result.status} · ${result.route} · 실행 ${result.id.slice(0, 8)}`;
  el('cards').replaceChildren(...result.cards.map(value => {
    const card = node('article', '', `decision ${value.status}`);
    const label = { pass: '확인', warn: '보완 필요', ask: '재질문', hold: '원문 재확인' }[value.status];
    const body = node('div', '', 'decision-body');
    body.append(node('h3', value.label), node('p', value.message));
    card.append(node('span', label, 'state'), body);
    if (value.questions.length) {
      const items = node('ul');
      for (const code of value.questions) {
        const item = node('li');
        const link = node('button', names[code][0], 'text-action');
        link.type = 'button';
        link.addEventListener('click', () => el(manualFlow ? manualTargets[code] : names[code][1]).focus());
        item.append(link);
        items.append(item);
      }
      body.append(items);
    }
    if (value.evidence) {
      const button = node('button', `${value.label} 원문`, 'secondary');
      button.setAttribute('aria-expanded', 'false');
      button.addEventListener('click', () => showEvidence(card, button, value.evidence));
      card.append(button);
    }
    return card;
  }));
  const letters = [['업체 재견적 요청', result.toVendor]];
  el('followups').replaceChildren(...letters.filter(([, text]) => text).map(([title, text]) => {
    const item = node('details');
    const copy = node('button', '문의 문안 복사', 'secondary');
    copy.type = 'button';
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(text); copy.textContent = '복사됨'; }
      catch { copy.textContent = '문안을 선택해 직접 복사하세요'; }
    });
    item.append(node('summary', title), node('p', text), copy);
    return item;
  }));
}

async function request(path, options) {
  const response = await fetch(path, options);
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error);
    if (data.run?.id) error.run = data.run;
    error.failure = data.failure;
    throw error;
  }
  return data;
}

function post(path, body) {
  return request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

function showManualType() {
  const type = el('manual-type').value;
  const outsourced = type === 'platform-outsourcing';
  for (const field of document.querySelectorAll('[data-rental], [data-outsourcing]')) {
    field.hidden = !type || (field.hasAttribute('data-rental') ? outsourced : !outsourced);
  }
  el('platform-note').hidden = !outsourced;
}
el('manual-type').addEventListener('change', showManualType);

function clearRetry() {
  retryReview = null;
  el('retry-review').hidden = true;
}

el('retry-review').addEventListener('click', () => {
  if (retryReview) evaluate(...retryReview);
});
for (const form of [el('manual'), el('requote')]) {
  form.addEventListener('input', clearRetry);
}

function chooseAgreement() {
  const form = el('manual');
  const details = el('manual-details');
  const keepDraft = Boolean(activeAgreement && details.open && el('carry-quote').checked);
  const draft = keepDraft ? quoteFields.map(id => [id, el(id).value]) : [];
  clearRetry();
  clearEvidence();
  showReviewDraft();
  showAgencyContact();
  el('cards').replaceChildren();
  el('followups').replaceChildren();
  el('trace-events').replaceChildren();
  el('trace-steps').replaceChildren();
  el('trace-id').textContent = '';
  el('trace').open = false;
  el('eval-status').textContent = '';
  form.reset();
  el('intake-form').reset();
  el('intake-status').textContent = '';
  reviews = [];
  el('review-history').hidden = true;
  el('review-history').open = false;
  for (const [id, value] of draft) el(id).value = value;
  showManualType();
  el('requote').reset();
  details.open = false;
  activeAgreement = agreements.find(item => item.id === el('agreement').value && item.ready);
  const agreementSource = el('agreement-source');
  agreementSource.hidden = !activeAgreement?.official;
  agreementSource.replaceChildren();
  if (activeAgreement?.official) {
    const official = node('a', `${activeAgreement.official.label} 공고 ${activeAgreement.official.notice}`);
    official.href = activeAgreement.official.url;
    official.target = '_blank';
    official.rel = 'noopener';
    agreementSource.append(official);
  }
  el('transaction').hidden = !activeAgreement;
  el('paste-quote').hidden = !activeAgreement || activeAgreement.simulation === true;
  el('paste-quote').open = !el('paste-quote').hidden;
  el('start-review').hidden = Boolean(activeAgreement);
  el('carry-quote-label').hidden = agreements.filter(item => !item.simulation && item.ready).length < 2;
  if (!activeAgreement) {
    activePack = undefined;
    el('agreement-note').textContent = '선정된 지원사업을 추가하면 목록에 표시됩니다.';
    return;
  }
  activePack = activeAgreement.packId;
  el('agreement-label').textContent = activeAgreement.label;
  const refreshCumulative = keepDraft && el('manual-type').value === 'platform-outsourcing';
  el('agreement-note').textContent = `사업비 사용 기간 ${activeAgreement.agreementStart} ~ ${activeAgreement.agreementEnd}`
    + (refreshCumulative ? ' · 선택한 협약의 동일인 거래 누계를 새로 확인하세요.' : '')
    + (activeAgreement.noticeMode !== 'published' ? ' · 기관이 안내한 기준을 먼저 확인하세요.' : '');
  if (!activeAgreement.simulation && !el('manual-decision').value) {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' });
    const parts = Object.fromEntries(today.formatToParts().map(part => [part.type, part.value]));
    el('manual-decision').value = `${parts.year}-${parts.month}-${parts.day}`;
  }
  step = 0;
  previousReadingId = null;
  manualFlow = !activeAgreement.simulation;
  data = activeAgreement.simulation ? initial() : {
    agreementEnd: activeAgreement.agreementEnd, start: '—', end: '—', total: null, count: null,
  };
  el('demo-controls').hidden = !activeAgreement.simulation;
  details.open = keepDraft;
  el('baseline').hidden = false;
  for (const part of ['quotes', 'shorten', 'requote']) el(part).hidden = true;
  showFacts();
  void loadHistory(activeAgreement);
}

async function loadHistory(agreement) {
  try {
    const saved = await request(`/api/reviews?agreement=${encodeURIComponent(agreement.id)}`);
    if (activeAgreement?.id !== agreement.id) return;
    reviews = saved;
    el('previous-review').replaceChildren(new Option('지난 거래 선택', ''), ...reviews.map(record => {
      const total = record.facts.total === null ? '금액 미확인' : `${record.facts.total.toLocaleString('ko-KR')}원`;
      return new Option(`${record.facts.decision} · ${total} · ${record.result.status}`, record.result.id);
    }));
    el('review-history').hidden = !reviews.length;
  } catch {
    if (activeAgreement?.id === agreement.id) el('review-history').hidden = true;
  }
}

function showProgramSource() {
  const program = programs.find(pack => pack.id === el('agreement-pack').value);
  const panel = el('program-source');
  panel.hidden = !program?.noticeUrl;
  panel.replaceChildren();
  if (panel.hidden) return;
  const link = node('a', `공식 공고 ${program.notice}`);
  link.href = program.noticeUrl;
  link.target = '_blank';
  link.rel = 'noopener';
  panel.append(link, document.createTextNode(` · 최신 공개 세부기준 ${program.manualYear}년판`));
}

async function loadWorkspace(preferred) {
  const [packs, saved] = await Promise.all([request('/api/packs'), request('/api/agreements')]);
  agreements = saved;
  programs = packs.filter(pack => !pack.historical);
  const pickedPack = select.value;
  select.replaceChildren(...programs.map(pack => new Option(`${pack.label} · ${pack.status === '검색 가능' ? '확인됨' : '확인 전'}`, pack.id)));
  if (programs.some(pack => pack.id === pickedPack)) select.value = pickedPack;
  el('pack-summary').textContent = `${programs.length}개 사업`;
  el('workspace').hidden = false;
  const programSelect = el('agreement-pack');
  const selectedProgram = programSelect.value;
  programSelect.replaceChildren(new Option('지원사업 선택', ''), ...programs.map(pack => new Option(pack.label, pack.id)));
  if (programs.some(pack => pack.id === selectedProgram)) programSelect.value = selectedProgram;
  showProgramSource();
  const choices = el('agreement');
  const visible = agreements.filter(item => !item.simulation || item.id === preferred);
  choices.replaceChildren(new Option(visible.length ? '지원사업 선택' : '추가한 지원사업 없음', ''), ...visible.map(item => {
    const label = item.simulation ? '서버 견적 예시 (2025년 사업)' : item.label;
    const option = new Option(item.ready ? label : `${label} (규정 원문 확인 필요)`, item.id);
    option.disabled = !item.ready;
    return option;
  }));
  const target = preferred ?? visible.find(item => item.ready)?.id;
  choices.value = visible.some(item => item.id === target && item.ready) ? target : '';
  chooseAgreement();
}

try {
  await loadWorkspace();
  el('pack-settings').open = false;
} catch (error) {
  status.textContent = error.message;
  button.disabled = true;
}

button.addEventListener('click', async () => {
  button.disabled = true;
  select.disabled = true;
  source.hidden = true;
  status.textContent = '공식 문서를 대조하고 있습니다.';
  try {
    const candidate = select.value;
    const value = await post('/api/packs/register', { id: candidate });
    status.textContent = `공식 원문 ${value.originals}개 확인 완료`;
    source.textContent = `${value.evidence.doc}\n${value.evidence.excerpt}`;
    source.hidden = false;
    await loadWorkspace(activeAgreement?.id);
    el('agreement-pack').value = candidate;
    showProgramSource();
    el('agreement-details').open = true;
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
    select.disabled = false;
  }
});

el('agreement').addEventListener('change', chooseAgreement);
el('agreement-pack').addEventListener('change', showProgramSource);
el('start-agreement').addEventListener('click', () => {
  el('agreement-details').open = true;
  el('agreement-pack').focus();
});
el('load-example').addEventListener('click', async event => {
  const example = event.currentTarget;
  example.disabled = true;
  try {
    await post('/api/packs/register', { id: 'pack' });
    await loadWorkspace('demo-initial');
    el('agreement-details').open = false;
  } catch (error) { el('agreement-note').textContent = error.message; }
  finally { example.disabled = false; }
});
el('notice-mode').addEventListener('change', () => {
  const show = el('notice-mode').value === 'specified';
  el('notice-label').hidden = !show;
});
el('agreement-form').addEventListener('submit', async event => {
  event.preventDefault();
  const submit = event.submitter;
  submit.disabled = true;
  try {
    const saved = await post('/api/agreements', {
      label: el('agreement-name').value, packId: el('agreement-pack').value,
      agreementStart: el('agreement-start').value, agreementEnd: el('agreement-end').value,
      noticeMode: el('notice-mode').value, notice: el('agreement-notice').value,
    });
    await loadWorkspace(saved.id);
    el('agreement-details').open = false;
    el('quote-text').focus();
    el('agreement-state').textContent = '지원사업을 추가했습니다.';
  } catch (error) { el('agreement-state').textContent = error.message; }
  finally { submit.disabled = false; }
});

const intakeTargets = {
  type: 'manual-type', start: 'manual-start', end: 'manual-end', quoteStart: 'manual-quote-start',
  quoteEnd: 'manual-quote-end', count: 'manual-count', total: 'manual-total', priceList: 'manual-sheet',
};
function fillQuoteFields(fields) {
  for (const [field, target] of Object.entries(intakeTargets)) {
    const value = fields[field];
    el(target).value = value == null ? '' : field === 'priceList' ? (value ? 'yes' : 'no') : String(value);
  }
  showManualType();
}

el('previous-review').addEventListener('change', () => {
  const review = reviews.find(record => record.result.id === el('previous-review').value);
  if (!review || evaluating || extracting) return;
  clearRetry();
  clearEvidence();
  el('trace-id').textContent = '';
  el('trace-events').replaceChildren();
  el('trace-steps').replaceChildren();
  el('trace').open = false;
  data = review.facts;
  manualFlow = true;
  fillQuoteFields(data);
  el('manual-decision').value = data.decision;
  el('manual-prior').value = data.priorTotal ?? '';
  el('manual-planned').checked = false;
  el('manual-synthetic').checked = false;
  el('manual-details').open = !activeAgreement.simulation;
  if (activeAgreement.simulation) {
    step = 0;
    previousReadingId = null;
    el('baseline').hidden = false;
    for (const id of ['quotes', 'shorten', 'requote']) el(id).hidden = true;
  }
  showFacts();
  renderResult(review.result);
});
el('paste-example').addEventListener('click', () => {
  el('quote-text').value = '개발용 서버 임차 견적입니다. 견적 적용 이용기간: 2026.06.01 ~ 2027.01.31. 총 견적 금액: 315만 원. 비교 견적: 2곳. 기자재기준단가표: 포함.';
});
el('intake-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (extracting || evaluating || !activeAgreement) return;
  const agreementId = activeAgreement.id;
  const submit = event.submitter;
  extracting = true;
  submit.disabled = true;
  el('intake-status').textContent = '견적에 적힌 조건을 찾고 있습니다.';
  try {
    const result = await post('/api/quote/intake', { text: el('quote-text').value, synthetic: el('intake-synthetic').checked });
    if (activeAgreement?.id !== agreementId) return;
    clearRetry();
    clearEvidence();
    showReviewDraft();
    showAgencyContact();
    el('cards').replaceChildren();
    el('followups').replaceChildren();
    el('eval-status').textContent = '';
    el('facts').hidden = true;
    el('trace').open = false;
    el('trace-events').replaceChildren();
    el('trace-steps').replaceChildren();
    el('trace-id').textContent = '';
    fillQuoteFields(result.fields);
    el('manual-prior').value = '';
    el('manual-planned').checked = false;
    el('manual-synthetic').checked = false;
    el('manual-details').open = true;
    const count = Object.values(result.fields).filter(value => value !== null).length;
    el('intake-status').textContent = count
      ? `${count}개 항목을 채웠습니다. 값과 빈칸을 확인한 뒤 점검하세요.`
      : '명확한 조건을 찾지 못했습니다. 필요한 내용을 직접 입력하세요.';
  } catch (error) {
    if (activeAgreement?.id === agreementId) el('intake-status').textContent = error.message;
  } finally {
    extracting = false;
    submit.disabled = false;
  }
});

async function evaluate(next, nextData, useAgent = false, manual = false) {
  if (!activeAgreement || evaluating || extracting) return;
  evaluating = true;
  clearRetry();
  const ticket = crypto.randomUUID();
  const previous = data;
  manualFlow = manual;
  data = nextData;
  showFacts();
  clearEvidence();
  showReviewDraft();
  showAgencyContact();
  el('cards').replaceChildren();
  el('followups').replaceChildren();
  el('eval-status').textContent = '선택한 지원사업의 규정에서 근거를 찾고 있습니다.';
  el('trace').open = next === 1 || useAgent || el('trace').open;
  el('trace-events').replaceChildren();
  el('trace-steps').replaceChildren();
  el('trace-id').textContent = '';
  knownActions.forEach(id => { el(id).disabled = true; });
  button.disabled = true;
  select.disabled = true;
  el('agreement').disabled = true;
  el('load-example').disabled = true;
  el('intake-form').inert = true;
  el('review-history').inert = true;
  el('manual').inert = true;
  el('requote').inert = true;
  el('agreement-form').querySelector('button').disabled = true;
  let polling = true;
  const progress = setInterval(() => request(`/api/progress?ticket=${ticket}`).then(run => {
    if (polling) renderTrace(run);
  }).catch(() => {}), 850);
  try {
    const reuseVerifiedReading = !manual && !useAgent && (next === 2 || next === 4);
    const result = await post('/api/evaluate', { agreementId: activeAgreement.id, input: data,
      synthetic: !manual || el('manual-synthetic').checked, useAgent, ticket,
      reuseId: reuseVerifiedReading ? previousReadingId : undefined });
    polling = false;
    if (!result.reusedFrom) previousReadingId = result.id;
    step = next;
    renderResult(result);
    if (result.saved) void loadHistory(activeAgreement);
    if (result.saved === false) el('eval-status').append(document.createTextNode(' · 검토 기록 저장 실패'));
  } catch (error) {
    polling = false;
    data = previous;
    if (error.run) renderTrace(error.run);
    const phase = { edition: '판본 확인', requirements: '지출 요건 확인' }[error.failure?.phase];
    const execution = error.run ? `실행 ${error.run.id.slice(0, 8)}` : '';
    const message = error.failure?.reason === 'TimeoutError' ? '배정 Qwen 응답 시간 초과' : error.message;
    if (error.failure?.retryable) {
      retryReview = [next, nextData, useAgent, manual];
      el('retry-review').hidden = false;
      el('trace').open = true;
    }
    showFacts(retryReview ? nextData : previous);
    el('eval-status').textContent = [message, phase, execution].filter(Boolean).join(' · ');
  } finally {
    clearInterval(progress);
    evaluating = false;
    knownActions.forEach(id => { el(id).disabled = false; });
    button.disabled = false;
    select.disabled = false;
    el('agreement').disabled = false;
    el('load-example').disabled = false;
    el('intake-form').inert = false;
    el('review-history').inert = false;
    el('manual').inert = false;
    el('requote').inert = false;
    el('agreement-form').querySelector('button').disabled = false;
    el('baseline').hidden = step !== 0;
    el('quotes').hidden = step !== 1;
    el('shorten').hidden = step !== 2;
    el('requote').hidden = step < 3;
  }
}

el('baseline').addEventListener('click', () => evaluate(1, initial()));
el('quotes').addEventListener('click', () => evaluate(2, { ...data, count: 2 }));
el('shorten').addEventListener('click', () => evaluate(3, { ...data, end: data.agreementEnd,
  total: null, count: null, quoteStart: null, quoteEnd: null, priceList: null }, true));
el('fill-synthetic').addEventListener('click', () => {
  el('quote-count').value = '2';
  el('quote-start').value = data.start;
  el('quote-end').value = data.end;
  el('quote-total').value = '3150000';
  el('quote-sheet').value = 'yes';
});

el('manual').addEventListener('submit', event => {
  event.preventDefault();
  const number = id => el(id).value ? Number(el(id).value) : null;
  const state = el('manual-sheet').value;
  evaluate(0, {
    type: el('manual-type').value, subject: 'private',
    priorTotal: number('manual-prior'),
    decision: el('manual-decision').value, start: el('manual-start').value, end: el('manual-end').value,
    quoteStart: el('manual-quote-start').value, quoteEnd: el('manual-quote-end').value,
    total: number('manual-total'), count: number('manual-count'), priceList: state ? state === 'yes' : null,
    agreementStart: activeAgreement.agreementStart, agreementEnd: activeAgreement.agreementEnd,
    planned: el('manual-planned').checked,
  }, el('manual-agent').checked, true);
});
el('requote').addEventListener('submit', event => {
  event.preventDefault();
  evaluate(4, { ...data, count: Number(el('quote-count').value), quoteStart: el('quote-start').value,
    quoteEnd: el('quote-end').value, total: Number(el('quote-total').value), priceList: el('quote-sheet').value === 'yes' });
});
