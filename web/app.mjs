const select = document.querySelector('#pack');
const button = document.querySelector('#register');
const status = document.querySelector('#pack-state');
const source = document.querySelector('#pack-source');
const el = id => document.getElementById(id);
const knownActions = ['baseline', 'quotes', 'shorten', 'fill-synthetic', 'apply-quote'];
const names = { count: ['새 견적 업체 수', 'quote-count'], validity: ['새 견적의 이용 유효기간', 'quote-start'],
  total: ['새 견적 총액', 'quote-total'], priceList: ['새 견적의 기준단가표 포함 여부', 'quote-sheet'] };
let activePack;
let progress;
let step = 0;
let selectedSourceButton = null;
let data = initial();

function initial() {
  return { decision: '2025-06-01', agreementStart: '2025-05-01', agreementEnd: '2026-01-31',
    start: '2025-06-01', end: '2026-05-31', quoteStart: '2025-06-01', quoteEnd: '2026-05-31',
    total: 4_800_000, count: 1, priceList: true, subject: 'private', type: 'server-rental',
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

function showFacts() {
  const values = [
    ['이용기간', `${data.start} ~ ${data.end}`], ['협약 종료', data.agreementEnd],
    ['견적 총액', data.total === null ? '새 견적 미확인' : `${data.total.toLocaleString('ko-KR')}원`],
    ['비교견적', data.count === null ? '새 견적 미확인' : `${data.count}곳`],
  ];
  el('facts').replaceChildren(...values.map(([label, value]) => {
    const box = node('div');
    box.append(node('span', label), node('strong', value));
    return box;
  }));
}

function renderTrace({ id, events }) {
  if (!id || !Array.isArray(events) || !events.length) return;
  el('trace-id').textContent = `· ${id.slice(0, 8)}`;
  el('trace-events').replaceChildren(...events.map(event => node('li', [
    event.service, event.phase, event.status, event.model,
    event.http ? `HTTP ${event.http}` : '',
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
  const mobile = matchMedia('(max-width: 700px)').matches;
  const pane = mobile ? node('div', '', 'inline-source') : el('source-pane');
  if (mobile) card.append(pane);
  pane.hidden = false;
  pane.replaceChildren(node('h3', evidence.name), node('p', `${evidence.title} · ${evidence.location} · 정제본 ${evidence.fullLine}행${evidence.agentEvidence ? ' · Agent 회수 확인' : ''}`, 'muted'),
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

function renderResult(result) {
  renderTrace(result);
  el('eval-status').textContent = `${result.status} · ${result.route} · 실행 ${result.id.slice(0, 8)}`;
  el('cards').replaceChildren(...result.cards.map(value => {
    const card = node('article', '', `decision ${value.status}`);
    const label = { pass: '확인', warn: '보완 필요', ask: '재질문', hold: '원문 재확인' }[value.status];
    card.append(node('span', label, 'state'), node('h3', value.label), node('p', value.message));
    if (value.questions.length) {
      const items = node('ul');
      for (const code of value.questions) {
        const item = node('li');
        const link = node('button', names[code][0], 'text-action');
        link.type = 'button';
        link.addEventListener('click', () => el(names[code][1]).focus());
        item.append(link);
        items.append(item);
      }
      card.append(items);
    }
    if (value.evidence) {
      const button = node('button', `${value.label} 원문`, 'secondary');
      button.setAttribute('aria-expanded', 'false');
      button.addEventListener('click', () => showEvidence(card, button, value.evidence));
      card.append(button);
    }
    return card;
  }));
  const letters = [['업체 재견적 요청', result.toVendor], ['주관기관 분리 집행 문의', result.toAgency]];
  el('followups').replaceChildren(...letters.filter(([, text]) => text).map(([title, text]) => {
    const item = node('details');
    item.append(node('summary', title), node('p', text));
    return item;
  }));
}

async function request(path, options) {
  const response = await fetch(path, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

try {
  for (const pack of await request('/api/packs')) {
    select.add(new Option(pack.label, pack.id));
  }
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
    const value = await request('/api/packs/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: select.value }),
    });
    status.textContent = `${value.status} · 원본 ${value.originals}개 · 정제본 ${value.normalized}개 · 색인 ${value.indexed}개`;
    source.textContent = `${value.evidence.doc}\n${value.evidence.excerpt}`;
    source.hidden = false;
    activePack = select.value;
    el('agreement-label').textContent = select.selectedOptions[0].textContent;
    el('transaction').hidden = false;
    step = 0;
    data = initial();
    clearEvidence();
    el('cards').replaceChildren();
    el('followups').replaceChildren();
    el('trace-events').replaceChildren();
    el('trace-id').textContent = '';
    el('eval-status').textContent = '';
    el('baseline').hidden = false;
    for (const part of ['quotes', 'shorten', 'requote']) el(part).hidden = true;
    showFacts();
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
    select.disabled = false;
  }
});

async function evaluate(next, nextData, useAgent = false) {
  const ticket = crypto.randomUUID();
  const previous = data;
  data = nextData;
  showFacts();
  clearEvidence();
  el('cards').replaceChildren();
  el('eval-status').textContent = '선택한 협약 팩에서 원문을 확인하고 있습니다.';
  el('trace').open = useAgent;
  el('trace-events').replaceChildren();
  el('trace-id').textContent = '';
  knownActions.forEach(id => { el(id).disabled = true; });
  button.disabled = true;
  select.disabled = true;
  progress = setInterval(() => request(`/api/progress?ticket=${ticket}`).then(renderTrace).catch(() => {}), 850);
  try {
    const result = await request('/api/evaluate', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: activePack, input: data, useAgent, ticket }) });
    step = next;
    renderResult(result);
  } catch (error) {
    data = previous;
    showFacts();
    el('eval-status').textContent = error.message;
  } finally {
    clearInterval(progress);
    knownActions.forEach(id => { el(id).disabled = false; });
    button.disabled = false;
    select.disabled = false;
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
el('requote').addEventListener('submit', event => {
  event.preventDefault();
  evaluate(4, { ...data, count: Number(el('quote-count').value), quoteStart: el('quote-start').value,
    quoteEnd: el('quote-end').value, total: Number(el('quote-total').value), priceList: el('quote-sheet').value === 'yes' });
});
