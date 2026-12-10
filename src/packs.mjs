import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { basename, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { dataPath as work, readLocalJson, writeLocalJson } from './local-store.mjs';

const indexVersion = '2.16.1';
const documentIds = ['doc_01', 'doc_02', 'doc_03', 'doc_04', 'doc_05'];
const officialDomains = ['mss.go.kr', 'kised.or.kr', 'k-startup.go.kr'];
const packs = new Map();
const pending = new Map();
const hex = value => createHash('sha256').update(value).digest('hex');
const registrationPath = id => join(work, 'registrations', `${hex(id)}.json`);
const currentPrograms = {
  'packs/startup-2026': { label: '2026 초기창업패키지 (일반형)', notice: '제2026-38호', publishedOn: '2026-01-23',
    noticeUrl: 'https://www.mss.go.kr/site/smba/ex/bbs/View.do?bcIdx=1065015&cbIdx=310', manualYear: 2025 },
  'packs/scale-up-2026': { label: '2026 창업도약패키지 (일반형)', notice: '제2026-39호', publishedOn: '2026-01-23',
    noticeUrl: 'https://www.mss.go.kr/site/smba/ex/bbs/View.do?bcIdx=1065016&cbIdx=310', manualYear: 2025 },
};
const tsv = text => {
  const [columns, ...rows] = text.trimEnd().split(/\r?\n/).map(line => line.split('\t'));
  return rows.map(row => Object.fromEntries(columns.map((column, i) => [column, row[i] ?? ''])));
};
const linesOf = text => text.replace(/\r\n/g, '\n').split('\n');
const fail = message => { throw new Error(message); };
if (process.env.AUTORAG_SDK_ROOT) {
  process.env.PATH = `${resolve(process.env.AUTORAG_SDK_ROOT, 'runtime/bin')}:${process.env.PATH ?? ''}`;
}

export const sdk = await import(process.env.AUTORAG_SDK_ROOT
  ? pathToFileURL(resolve(process.env.AUTORAG_SDK_ROOT,
    'packages/node_modules/@autorag/librarian/dist/index.js')).href
  : '@autorag/librarian');

async function candidates() {
  const result = [{ id: 'pack', label: '2025 초기창업패키지', historical: true }];
  const entries = await readdir('packs', { withFileTypes: true }).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return [];
  });
  for (const entry of entries) {
    if (entry.isDirectory() && /^[a-z0-9-]+$/.test(entry.name)) {
      const id = `packs/${entry.name}`;
      const root = resolve(id);
      const preview = await verifiedFile(root, 'sources.tsv').catch(() => null);
      const label = preview && tsv(preview.toString('utf8')).find(row => row.정제파일 === 'doc_01.md')?.문서명;
      result.push({ id, label: label?.slice(0, 140) || entry.name, historical: id === 'packs/scale-up', ...currentPrograms[id] });
    }
  }
  return result;
}

export async function listPacks() {
  return (await candidates()).map(candidate => ({ ...packs.get(candidate.id)?.registration, ...candidate,
    status: packs.has(candidate.id) ? '검색 가능' : '등록 전' }))
    .sort((a, b) => Number(a.historical) - Number(b.historical) || b.id.localeCompare(a.id));
}

async function verifiedFile(root, relative) {
  const path = await realpath(join(root, relative));
  if (!path.startsWith(`${root}${sep}`)) fail('검수 팩 밖의 파일은 열 수 없습니다.');
  return readFile(path);
}

async function inspectPack(id) {
  if (!(await candidates()).some(candidate => candidate.id === id)) fail('등록할 검수 팩이 없습니다.');
  const root = await realpath(id);
  if (root !== resolve(id)) fail('검수 팩 디렉터리는 직접 배치해주세요.');
  const text = async path => (await verifiedFile(root, path)).toString('utf8');
  const sourceFile = await text('sources.tsv');
  const sources = tsv(sourceFile);
  const editionFile = await text('editions.tsv');
  const locationFile = await text('locations.tsv');
  const editions = tsv(editionFile);
  const locations = tsv(locationFile);
  const mappingFile = await text('comparison-input/source-lines.tsv');
  const mapping = tsv(mappingFile);
  const full = new Map();
  const excerpt = new Map();
  if (sources.length !== documentIds.length) fail('출처 대장 문서 수가 다릅니다.');

  for (const doc of documentIds) {
    const row = sources.find(source => source.정제파일 === `${doc}.md`);
    if (!row || ![`${doc}.pdf`, `${doc}.hwp`, `${doc}.hwpx`].includes(row.원본파일)) fail(`출처 대장 오류 — ${doc}`);
    const url = new URL(row.공식URL);
    if (url.protocol !== 'https:' || !officialDomains.some(domain => url.hostname === domain || url.hostname.endsWith(`.${domain}`))) {
      fail(`승인 출처 확인 실패 — ${doc}`);
    }
    const [original, corpus, clipped] = await Promise.all([
      verifiedFile(root, `originals/${row.원본파일}`),
      verifiedFile(root, `corpus/${doc}.md`),
      verifiedFile(root, `comparison-input/corpus/${doc}.md`),
    ]);
    if (original.length !== Number(row.원본바이트) || hex(original) !== row.원본SHA256 || hex(corpus) !== row.정제SHA256) {
      fail(`원본 또는 정제본 해시 불일치 — ${doc}`);
    }
    const fullLines = linesOf(corpus.toString('utf8'));
    const shortLines = linesOf(clipped.toString('utf8'));
    const mapped = new Map();
    for (const part of mapping.filter(part => part.정제파일 === `${doc}.md`)) {
      const [start, end, from, to] = [part.발췌시작줄, part.발췌끝줄, part.전체정제시작줄, part.전체정제끝줄].map(Number);
      if (![start, end, from, to].every(Number.isSafeInteger) || start < 1 || from < 1 || end < start || to < from || end - start !== to - from || end > shortLines.length || to > fullLines.length) {
        fail(`발췌본 위치 오류 — ${doc}`);
      }
      for (let local = start; local <= end; local++) {
        const line = from + local - start;
        if (mapped.has(local) || shortLines[local - 1] !== fullLines[line - 1]) fail(`발췌 원문 불일치 — ${doc}:${local}`);
        mapped.set(local, line);
      }
    }
    if (!mapped.size || shortLines.some((line, i) => line.trim() && !mapped.has(i + 1))) fail(`발췌본 미등록 행 — ${doc}`);
    full.set(doc, { buffer: corpus, lines: fullLines, row });
    excerpt.set(doc, { buffer: clipped, lines: shortLines, mapped });
  }

  const version = hex([sourceFile, editionFile, locationFile, mappingFile, ...[...excerpt.values()].map(doc => hex(doc.buffer))].join('\n'));
  return { id, root, version, editions, locations, scopes: { full, excerpt }, indexes: new Map() };
}

export async function openIndex(pack, scope) {
  if (!pack.scopes[scope]) fail('알 수 없는 원문 범위입니다.');
  if (pack.indexes.has(scope)) return pack.indexes.get(scope);
  const build = async () => {
    const workspace = join(work, 'packs', hex(pack.id).slice(0, 12), pack.version.slice(0, 16), scope);
    const corpus = join(workspace, 'corpus');
    await mkdir(corpus, { recursive: true });
    const configPath = join(workspace, 'autorag.json');
    await Promise.all([...pack.scopes[scope]].map(([doc, data]) => writeFile(join(corpus, `${doc}.md`), data.buffer)));
    await writeFile(configPath, JSON.stringify({
      searchPaths: [corpus], workspacePath: workspace, memoryPath: join(workspace, 'memory.json'),
      languages: ['ko', 'en'], jikji: false, fsearch: false, webSearch: { enabled: false },
      minSync: { enabled: true, autoInstall: !process.env.WOMBAT_MINSYNC_BIN && !process.env.AUTORAG_SDK_ROOT,
        embedder: { id: 'none' }, sparse: { id: 'none' }, bm25: { enabled: true, language: 'ko' } },
    }));
    const env = { ...process.env, AUTORAG_HOME: join(workspace, 'home'), AUTORAG_NO_UPDATE_CHECK: '1' };
    const config = sdk.resolveConfigReadOnly({ flags: { config: configPath }, env, cwd: workspace });
    const lite = new sdk.AutoRAGLite(config);
    const result = await lite.refresh(true, { methods: ['minsync'], signal: AbortSignal.timeout(30_000) });
    if (!result.minsync?.ok || result.minsync.synced !== documentIds.length) fail(`색인 문서 수 확인 실패 — ${scope} (${result.minsync?.synced ?? 0})`);
    return { lite, config, workspace, count: result.minsync.synced };
  };
  const task = build().catch(error => { pack.indexes.delete(scope); throw error; });
  pack.indexes.set(scope, task);
  return task;
}

export function hitLocation(source) {
  const doc = basename(String(source ?? '')).match(/^(doc_0[1-5])\.md(?:$|[#:])/);
  return doc?.[1] ?? null;
}

export async function registerPack(id, expectedVersion) {
  if (packs.has(id)) return packs.get(id).registration;
  if (pending.has(id)) return pending.get(id);
  const task = (async () => {
    const pack = await inspectPack(id);
    if (expectedVersion && expectedVersion !== pack.version) fail('검수 팩 내용이 바뀌었습니다. 원본 대조 후 다시 등록하세요.');
    const index = await openIndex(pack, 'full');
    const candidates = await Promise.all(documentIds.map(async doc => {
      const distinctive = pack.scopes.full.get(doc).row.문서명;
      const query = distinctive.split(/\s+/).slice(0, 7).join(' ');
      return (await index.lite.retrieve(query, { topK: 3, signal: AbortSignal.timeout(10_000) })).results;
    }));
    const hits = candidates.flat().filter(hit => hitLocation(hit.source) && hit.content?.trim());
    if (!hits.length) fail('색인에서 검수 원문을 회수하지 못했습니다.');
    const evidence = hits[0];
    pack.registration = {
      id, label: pack.scopes.full.get('doc_01').row.문서명,
      version: pack.version.slice(0, 16), status: '검색 가능', originals: documentIds.length,
      normalized: documentIds.length, indexed: index.count, sdkVersion: indexVersion, route: 'AutoRAGLite',
      evidence: { doc: hitLocation(evidence.source), excerpt: evidence.content.trim().slice(0, 450),
        firstLine: evidence.metadata.lineNumber, lastLine: evidence.metadata.lineEnd, method: evidence.metadata.method },
    };
    await writeLocalJson(registrationPath(id), { version: pack.version });
    packs.set(id, pack);
    return pack.registration;
  })().finally(() => pending.delete(id));
  pending.set(id, task);
  return task;
}

export async function restoreRegistrations() {
  for (const { id } of await candidates()) {
    try {
      const receipt = await readLocalJson(registrationPath(id));
      if (receipt?.version) await registerPack(id, receipt.version);
    } catch (error) {
      console.warn('[restore-pack]', id, error.name);
    }
  }
}

export function registeredPack(id) {
  return packs.get(id) ?? fail('협약의 검수 팩을 먼저 등록하세요.');
}

export async function originalDocument(id, doc) {
  const pack = registeredPack(id);
  const row = pack.scopes.full.get(doc)?.row;
  if (!row) fail('등록된 원문 문서가 아닙니다.');
  const buffer = await verifiedFile(pack.root, `originals/${row.원본파일}`);
  if (hex(buffer) !== row.원본SHA256) fail('원본 해시가 등록 당시와 다릅니다.');
  return { name: row.원본파일, buffer };
}
