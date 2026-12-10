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
let manualFlow = false;
let evaluating = false;
let retryReview = null;
let step = 0;
let previousReadingId = null;
let selectedSourceButton = null;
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

el('copy-draft').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(el('draft-text').textContent);
    el('draft-status').textContent = '초안을 복사했습니다.';
  } catch {
    el('draft-status').textContent = '초안 본문을 선택해 직접 복사하세요.';
  }
});

function renderResult(result) {
  renderTrace(result);
  showReviewDraft(result.reviewDraft);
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
  const letters = [['업체 재견적 요청', result.toVendor], [result.agencyTitle ?? '주관기관 분리 집행 문의', result.toAgency]];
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
  const outsourced = el('manual-type').value === 'platform-outsourcing';
  for (const field of document.querySelectorAll('[data-rental], [data-outsourcing]')) {
    field.hidden = field.hasAttribute('data-rental') ? outsourced : !outsourced;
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
  el('cards').replaceChildren();
  el('followups').replaceChildren();
  el('trace-events').replaceChildren();
  el('trace-id').textContent = '';
  el('trace').open = false;
  el('eval-status').textContent = '';
  form.reset();
  for (const [id, value] of draft) el(id).value = value;
  showManualType();
  el('requote').reset();
  details.open = false;
  activeAgreement = agreements.find(item => item.id === el('agreement').value && item.ready);
  el('transaction').hidden = !activeAgreement;
  if (!activeAgreement) {
    activePack = undefined;
    el('agreement-note').textContent = '검색 가능한 규정 팩을 협약에 연결하세요.';
    return;
  }
  activePack = activeAgreement.packId;
  el('agreement-label').textContent = activeAgreement.label;
  const refreshCumulative = keepDraft && el('manual-type').value === 'platform-outsourcing';
  el('agreement-note').textContent = `협약기간 ${activeAgreement.agreementStart} ~ ${activeAgreement.agreementEnd}`
    + (refreshCumulative ? ' · 선택한 협약의 동일인 거래 누계를 새로 확인하세요.' : '');
  step = 0;
  previousReadingId = null;
  manualFlow = !activeAgreement.simulation;
  data = activeAgreement.simulation ? initial() : {
    agreementEnd: activeAgreement.agreementEnd, start: '—', end: '—', total: null, count: null,
  };
  el('demo-controls').hidden = !activeAgreement.simulation;
  details.open = keepDraft || !activeAgreement.simulation;
  el('baseline').hidden = false;
  for (const part of ['quotes', 'shorten', 'requote']) el(part).hidden = true;
  showFacts();
}

async function loadWorkspace(preferred, selectDemo = false) {
  const [packs, saved] = await Promise.all([request('/api/packs'), request('/api/agreements')]);
  agreements = saved;
  const pickedPack = select.value;
  select.replaceChildren(...packs.map(pack => new Option(`${pack.label} · ${pack.status}`, pack.id)));
  if (packs.some(pack => pack.id === pickedPack)) select.value = pickedPack;
  const ready = packs.filter(pack => pack.status === '검색 가능');
  el('pack-summary').textContent = ready.length ? `${ready.length}개 검색 가능` : '';
  el('workspace').hidden = !ready.length && !agreements.length;
  el('agreement-pack').replaceChildren(...ready.map(pack => new Option(pack.label, pack.id)));
  const choices = el('agreement');
  choices.replaceChildren(new Option('협약 선택', ''), ...agreements.map(item => {
    const option = new Option(item.ready ? item.label : `${item.label} (팩 확인 필요)`, item.id);
    option.disabled = !item.ready;
    return option;
  }));
  const target = preferred ?? (selectDemo ? agreements.find(item => item.simulation)?.id : '');
  choices.value = agreements.some(item => item.id === target && item.ready) ? target : '';
  chooseAgreement();
}

try {
  await loadWorkspace(null, true);
  if (agreements.some(item => item.ready)) el('pack-settings').open = false;
} catch (error) {
  status.textContent = error.message;
  button.disabled = true;
}

button.addEventListener('click', async () => {
  button.disabled = true;
  select.disabled = true;
  source.hidden = true;
  status.textContent = '원본 해시를 확인하고 원문을 색인하고 있습니다.';
  try {
    const candidate = select.value;
    const value = await post('/api/packs/register', { id: candidate });
    status.textContent = `${value.status} · 원본 ${value.originals}개 · 정제본 ${value.normalized}개 · 색인 ${value.indexed}개`;
    source.textContent = `${value.evidence.doc}\n${value.evidence.excerpt}`;
    source.hidden = false;
    await loadWorkspace(activeAgreement?.id, candidate === 'pack');
    el('agreement-pack').value = candidate;
    if (candidate !== 'pack') el('agreement-details').open = true;
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
    select.disabled = false;
  }
});

el('agreement').addEventListener('change', chooseAgreement);
el('notice-mode').addEventListener('change', () => {
  const show = el('notice-mode').value === 'specified';
  el('notice-label').hidden = !show;
  el('agreement-notice').required = show;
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
    el('agreement-state').textContent = '규정 팩이 협약에 연결됐습니다.';
  } catch (error) { el('agreement-state').textContent = error.message; }
  finally { submit.disabled = false; }
});

async function evaluate(next, nextData, useAgent = false, manual = false) {
  if (!activeAgreement || evaluating) return;
  evaluating = true;
  clearRetry();
  const ticket = crypto.randomUUID();
  const previous = data;
  manualFlow = manual;
  data = nextData;
  showFacts();
  clearEvidence();
  showReviewDraft();
  el('cards').replaceChildren();
  el('followups').replaceChildren();
  el('eval-status').textContent = '선택한 협약 팩에서 원문을 확인하고 있습니다.';
  el('trace').open = next === 1 || useAgent || el('trace').open;
  el('trace-events').replaceChildren();
  el('trace-id').textContent = '';
  knownActions.forEach(id => { el(id).disabled = true; });
  button.disabled = true;
  select.disabled = true;
  el('agreement').disabled = true;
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
  }, false, true);
});
el('requote').addEventListener('submit', event => {
  event.preventDefault();
  evaluate(4, { ...data, count: Number(el('quote-count').value), quoteStart: el('quote-start').value,
    quoteEnd: el('quote-end').value, total: Number(el('quote-total').value), priceList: el('quote-sheet').value === 'yes' });
});
