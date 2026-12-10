import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { listPacks, originalDocument, registerPack } from './src/packs.mjs';

const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.mjs', ['app.mjs', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
]);
const json = (res, code, value) => res.writeHead(code, {
  'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
}).end(JSON.stringify(value));

export async function readJson(req) {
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
    if (req.method === 'GET' && assets.has(pathname)) {
      const [file, type] = assets.get(pathname);
      const content = await readFile(new URL(`./web/${file}`, import.meta.url));
      return res.writeHead(200, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff' }).end(content);
    }
    if (req.method === 'GET' && pathname === '/api/packs') return json(res, 200, await listPacks());
    if (req.method === 'POST' && pathname === '/api/packs/register') {
      const { id } = await readJson(req);
      return json(res, 200, await registerPack(id));
    }
    if (req.method === 'GET' && pathname === '/api/original') {
      const document = await originalDocument(url.searchParams.get('pack'), url.searchParams.get('doc'));
      const pdf = document.name.endsWith('.pdf');
      return res.writeHead(200, { 'Content-Type': pdf ? 'application/pdf' : 'application/octet-stream',
        'Content-Disposition': `${pdf ? 'inline' : 'attachment'}; filename="${document.name}"`,
        'X-Content-Type-Options': 'nosniff' }).end(document.buffer);
    }
    return json(res, 404, { error: '요청한 페이지가 없습니다.' });
  } catch (error) {
    const message = /^(검수|등록|협약|색인|원본|발췌|출처|승인|알 수|입력이)/.test(error.message)
      ? error.message : '요청을 완료하지 못했습니다. 현장 실행 로그를 확인하세요.';
    console.error('[request]', error.name, message);
    return json(res, 422, { error: message });
  }
});
server.listen(Number(process.env.PORT ?? 8767), '127.0.0.1', () => {
  console.log(`사업비검문소 · http://127.0.0.1:${server.address().port}`);
});
