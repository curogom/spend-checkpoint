import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { listPacks, originalDocument, registerPack, restoreRegistrations } from './src/packs.mjs';
import { agreementFor, createAgreement, factsForAgreement, listAgreements } from './src/agreements.mjs';
import { evaluate } from './src/decision.mjs';
import { buildAgencyContact, buildReviewDraft } from './src/review-draft.mjs';
import { QwenReadError } from './src/remote.mjs';
import { readQuoteText } from './src/intake.mjs';
import { recentReviews, saveConfirmation, saveReview } from './src/reviews.mjs';

const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.mjs', ['app.mjs', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/fonts/PretendardVariable.woff2', ['fonts/PretendardVariable.woff2', 'font/woff2']],
]);
const json = (res, code, value) => res.writeHead(code, {
  'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
}).end(JSON.stringify(value));
const active = new Map();
const publicError = error => /^(검수|등록|협약|색인|원본|발췌|출처|승인|알 수|입력|배정 Qwen)/.test(error.message)
  ? error.message : '요청을 완료하지 못했습니다. 현장 실행 로그를 확인하세요.';

export async function readJson(req) {
  if (!String(req.headers['content-type']).startsWith('application/json')) throw new Error('입력이 JSON 형식이어야 합니다.');
  const parts = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 40_000) throw new Error('입력이 너무 깁니다.');
    parts.push(chunk);
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const { pathname } = url;
    if (req.method === 'POST' && req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) {
      return json(res, 403, { error: '서비스 화면에서 점검을 실행하세요.' });
    }
    if (req.method === 'GET' && assets.has(pathname)) {
      const [file, type] = assets.get(pathname);
      const content = await readFile(new URL(`./web/${file}`, import.meta.url));
      return res.writeHead(200, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff' }).end(content);
    }
    if (req.method === 'GET' && pathname === '/api/packs') return json(res, 200, await listPacks());
    if (req.method === 'GET' && pathname === '/api/agreements') return json(res, 200, await listAgreements());
    if (req.method === 'GET' && pathname === '/api/reviews') {
      const agreement = await agreementFor(url.searchParams.get('agreement'));
      return json(res, 200, await recentReviews(agreement));
    }
    if (req.method === 'POST' && pathname === '/api/reviews/confirmation') {
      const { agreementId, ...input } = await readJson(req);
      return json(res, 200, await saveConfirmation(await agreementFor(agreementId), input));
    }
    if (req.method === 'POST' && pathname === '/api/agreements') return json(res, 201, await createAgreement(await readJson(req)));
    if (req.method === 'POST' && pathname === '/api/packs/register') {
      const { id } = await readJson(req);
      return json(res, 200, await registerPack(id));
    }
    if (req.method === 'POST' && pathname === '/api/quote/intake') {
      const { text, synthetic } = await readJson(req);
      if (synthetic !== true) return json(res, 400, { error: '공개·합성 견적 문구만 전송할 수 있습니다.' });
      if (active.size) return json(res, 409, { error: '다른 견적을 점검하고 있습니다.' });
      active.set('intake', { id: null, events: [] });
      try { return json(res, 200, await readQuoteText(text)); }
      finally { active.delete('intake'); }
    }
    if (req.method === 'POST' && pathname === '/api/evaluate') {
      const { agreementId, input, useAgent, ticket, synthetic, reuseId } = await readJson(req);
      if (typeof ticket !== 'string' || !/^[0-9a-f-]{36}$/.test(ticket)) return json(res, 400, { error: '실행 식별자 오류' });
      if (synthetic !== true) return json(res, 400, { error: '이 출품판에서는 공개·합성 거래만 점검할 수 있습니다.' });
      if (active.size) return json(res, 409, { error: '다른 거래를 점검하고 있습니다.' });
      active.set(ticket, { id: null, events: [] });
      try {
        const agreement = await agreementFor(agreementId);
        const { facts, ...result } = await evaluate({ id: agreement.packId, input: factsForAgreement(agreement, input), useAgent: useAgent === true,
          allowDemoRecheck: agreement.simulation === true, reuseId,
          onRun: run => active.set(ticket, run) });
        const response = { ...result, reviewDraft: buildReviewDraft(agreement, facts, result),
          agencyContact: buildAgencyContact(agreement, facts, result) };
        if (!agreement.simulation || response.agencyContact) {
          try { await saveReview(agreement, facts, response); response.saved = true; }
          catch (error) { console.warn('[save-review]', error.name); response.saved = false; }
        }
        return json(res, 200, response);
      } catch (error) {
        const run = active.get(ticket);
        const message = publicError(error);
        console.error('[evaluate]', error.name, message);
        return json(res, 422, { error: message, run: { id: run.id, events: run.events },
          failure: error instanceof QwenReadError ? error.failure : undefined });
      } finally { active.delete(ticket); }
    }
    if (req.method === 'GET' && pathname === '/api/progress') {
      const run = active.get(url.searchParams.get('ticket'));
      return json(res, 200, run ? { id: run.id, events: run.events } : { id: null, events: [] });
    }
    if (req.method === 'GET' && pathname === '/api/original') {
      const document = await originalDocument(url.searchParams.get('pack'), url.searchParams.get('doc'));
      const pdf = document.name.endsWith('.pdf');
      const documentType = pdf ? 'application/pdf' : document.name.endsWith('.hwpx') ? 'application/hwp+zip' : 'application/octet-stream';
      return res.writeHead(200, { 'Content-Type': documentType,
        'Content-Disposition': `${pdf ? 'inline' : 'attachment'}; filename="${document.name}"`,
        'X-Content-Type-Options': 'nosniff' }).end(document.buffer);
    }
    return json(res, 404, { error: '요청한 페이지가 없습니다.' });
  } catch (error) {
    const message = publicError(error);
    console.error('[request]', error.name, message);
    return json(res, 422, { error: message });
  }
});
await restoreRegistrations();
server.listen(Number(process.env.PORT ?? 8767), '127.0.0.1', () => {
  console.log(`사업비검문소 · http://127.0.0.1:${server.address().port}`);
});
