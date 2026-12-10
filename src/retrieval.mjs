import { basename, join } from 'node:path';
import { hitLocation, openIndex, sdk } from './packs.mjs';
import { qwenSettings } from './remote.mjs';

const maxDocuments = 5;
const clean = line => line.replace(/\s+/g, '').trim();

export function findDocument(source) {
  const match = basename(String(source ?? '')).match(/^(doc_0[1-5])(?:\.md)?(?:$|[.:#\s])/);
  return match?.[1] ?? hitLocation(source);
}

function provider(settings) {
  return {
    id: settings.model, name: settings.model, api: 'openai-completions', provider: 'dashscope',
    baseUrl: settings.baseUrl, reasoning: true, contextWindow: 1_000_000, maxTokens: 2048,
    input: ['text'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    compat: { supportsStore: false, supportsDeveloperRole: false, supportsReasoningEffort: false,
      supportsUsageInStreaming: false, maxTokensField: 'max_tokens', supportsStrictMode: false,
      thinkingFormat: 'qwen' },
  };
}

function locate(pack, scope, doc, first, last, excerpt) {
  const target = pack.scopes[scope].get(doc)?.lines;
  if (!target) return null;
  if (Number.isSafeInteger(first) && first >= 1 && first <= target.length) {
    const end = Math.min(Number.isSafeInteger(last) && last >= first ? last : first + 5, target.length);
    if (target.slice(first - 1, end).some(line => line.trim() && clean(excerpt).includes(clean(line)))) {
      return { doc, first, last: end };
    }
  }
  const excerptLines = String(excerpt).split('\n').map(clean).filter(line => line.length >= 15);
  const literal = excerptLines.find(needle => target.some(line => clean(line).includes(needle)));
  if (!literal) return null;
  const index = target.findIndex(line => clean(line).includes(literal));
  return { doc, first: index + 1, last: Math.min(index + 8, target.length) };
}

export async function agentSearch(pack, scope, query, run) {
  const settings = qwenSettings();
  const index = await openIndex(pack, scope);
  const model = provider(settings);
  const agent = new sdk.AutoRAGAgent({
    ...sdk.buildAgentOptions(index.config), model, apiKey: settings.key,
    queryDecomposition: { model, apiKey: settings.key },
    jev: { backend: 'sllm', sllm: { model, apiKey: settings.key } },
    webSearch: false, filee: false, selfConfig: undefined, memoryEmbedder: false,
    memoryPath: join(index.workspace, `agent-${run.id}.json`), rankingLog: false,
    permissionMode: 'full', thinking: { fast: 'off', final: 'off' },
  });
  run.event('AutoRAG Agent', '원문 검색', '호출', { model: settings.model });
  const start = performance.now();
  try {
    const signal = AbortSignal.timeout(85_000);
    const cutoff = new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    const response = await Promise.race([cutoff,
      agent.searchDocuments(query, { routeOverride: 'local', topK: maxDocuments, signal })]);
    const ranges = [];
    for (const result of response.results ?? []) {
      const doc = findDocument(result.source) ?? findDocument(result.title);
      if (!doc) continue;
      for (const evidence of result.evidence ?? []) {
        const hit = locate(pack, scope, doc, evidence.lineNumber, evidence.lineEnd, evidence.excerpt);
        if (hit) ranges.push(hit);
      }
    }
    for (const step of response.retrievalTrace ?? []) {
      for (const evidence of step.results ?? []) {
        const doc = findDocument(evidence.source);
        const hit = doc && locate(pack, scope, doc, undefined, undefined, evidence.excerpt);
        if (hit) ranges.push(hit);
      }
    }
    const elapsedMs = Math.round(performance.now() - start);
    const codes = [...new Set((response.diagnostics ?? []).map(item => item.code))];
    await run.persist('agent-retrieval', { sessionId: response.sessionId, searched: response.searched, codes, ranges, elapsedMs });
    run.event('AutoRAG Agent', '원문 검색', ranges.length ? '검증 가능한 원문 회수' : '검증 가능한 원문 없음', {
      sessionId: response.sessionId, elapsedMs, ranges: ranges.slice(0, 8), codes,
    });
    return ranges;
  } catch (error) {
    const code = typeof error.code === 'string' && /^[\w-]+$/.test(error.code) ? error.code : error.name;
    await run.persist('agent-retrieval', { error: code });
    run.event('AutoRAG Agent', '원문 검색', '미완료', { code, elapsedMs: Math.round(performance.now() - start) });
    return [];
  } finally {
    agent.abort();
    agent.stopAutoRefresh();
  }
}

export async function liteSearch(pack, scope, queries, run) {
  const index = await openIndex(pack, scope);
  const summaries = [];
  const ranges = [];
  for (const query of queries) {
    const reply = await index.lite.retrieve(query, { topK: 12, signal: AbortSignal.timeout(12_000) });
    const sources = [];
    for (const result of reply.results) {
      const doc = findDocument(result.metadata.virtualPath) ?? findDocument(result.source);
      const hit = doc && locate(pack, scope, doc, result.metadata.lineNumber, result.metadata.lineEnd, result.content);
      if (hit) { ranges.push(hit); sources.push(hit); }
    }
    summaries.push({ query, sources, diagnostics: reply.diagnostics.map(item => item.code) });
  }
  await run.persist('lite-retrieval', summaries);
  run.event('AutoRAG Lite', '원문 검색', ranges.length ? '검증 가능한 원문 회수' : '검증 가능한 원문 없음', { count: ranges.length });
  return ranges;
}
