const select = document.querySelector('#pack');
const button = document.querySelector('#register');
const status = document.querySelector('#pack-state');
const source = document.querySelector('#pack-source');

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
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
    select.disabled = false;
  }
});
