import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const directory = resolve('.data', 'evidence');

export function qwenSettings() {
  const { QWEN_API_KEY: key, QWEN_BASE_URL: endpoint, QWEN_MODEL: model } = process.env;
  if (!key || !endpoint || !model) throw new Error('배정 Qwen 실행 환경이 비어 있습니다.');
  const url = new URL(endpoint);
  if (url.protocol !== 'https:' || url.username || url.password || url.search) {
    throw new Error('배정 Qwen HTTPS 설정을 확인하세요.');
  }
  return { key, baseUrl: endpoint.replace(/\/$/, '').replace(/\/chat\/completions$/, ''), model };
}

export async function startRun(kind) {
  const id = randomUUID();
  const location = join(directory, id);
  await mkdir(location, { recursive: true, mode: 0o700 });
  const events = [];
  const persist = (name, value) => writeFile(join(location, `${name}.json`), JSON.stringify(value, null, 2), { mode: 0o600 });
  return {
    id, kind, events, persist,
    event(service, phase, status, extra = {}) {
      const observed = { service, phase, status, at: new Date().toISOString(), ...extra };
      events.push(observed);
      return observed;
    },
  };
}

function isRetryable(status) {
  return status === 429 || (status >= 500 && status <= 599);
}

export class QwenReadError extends Error {
  constructor(message, phase, reason, retryable = false) {
    super(message);
    this.failure = { phase, reason, retryable };
  }
}

export async function readQwen(run, phase, messages, schema) {
  const { key, baseUrl, model } = qwenSettings();
  const payload = {
    model, messages, response_format: { type: 'json_schema', json_schema: {
      name: `${phase}_reading`, strict: true, schema,
    } },
    enable_thinking: false, temperature: 0, max_tokens: 1400,
  };
  const body = JSON.stringify(payload);
  const hash = createHash('sha256').update(body).digest('hex');
  for (let attempt = 1; attempt <= 2; attempt++) {
    const artifact = `${phase}-${attempt}`;
    const startedAt = new Date().toISOString();
    await run.persist(`${artifact}-request`, { runId: run.id, startedAt, hash, schema, payload });
    run.event('제공 Qwen API', phase, '요청', { model });
    const start = performance.now();
    const signal = AbortSignal.timeout(55_000);
    let transport = null;
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST', redirect: 'error', signal,
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Connection: 'close' }, body,
    }).catch(error => {
      const code = error.cause?.code ?? error.name;
      transport = typeof code === 'string' && /^[\w-]+$/.test(code) ? code : 'transport-error';
      return null;
    });
    const data = response?.ok ? await response.json().catch(() => null) : null;
    if (!data && signal.aborted) transport = 'TimeoutError';
    const elapsedMs = Math.round(performance.now() - start);
    const choice = data?.choices?.[0];
    const summary = { model: data?.model ?? model, http: response?.status ?? null, elapsedMs, transport,
      finish: choice?.finish_reason ?? null, usage: data?.usage ?? null };
    const complete = response?.ok && typeof choice?.message?.content === 'string' && choice.finish_reason !== 'length';
    if (complete) {
      try {
        const parsed = JSON.parse(choice.message.content);
        await run.persist(`${artifact}-response`, { ...summary, raw: choice.message.content });
        run.event('제공 Qwen API', phase, '응답', summary);
        return parsed;
      } catch {
        await run.persist(`${artifact}-response`, { ...summary, raw: choice.message.content, error: 'invalid-json' });
        run.event('제공 Qwen API', phase, 'JSON 오류', summary);
        throw new QwenReadError('배정 Qwen 응답 형식을 확인할 수 없습니다.', phase, 'invalid-json');
      }
    }
    await run.persist(`${artifact}-response`, { ...summary, error: 'request-incomplete' });
    run.event('제공 Qwen API', phase, '미완료', summary);
    const reconnect = isRetryable(response?.status) || ['ECONNRESET', 'UND_ERR_SOCKET'].includes(transport);
    if (attempt === 1 && reconnect) {
      await new Promise(resolve => setTimeout(resolve, 1300));
    } else {
      const reason = transport ?? response?.status ?? '응답 미확인';
      throw new QwenReadError(`배정 Qwen 응답 미완료 (${reason})`, phase, reason,
        reconnect || transport === 'TimeoutError');
    }
  }
}
