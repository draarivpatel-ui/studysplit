import http from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const args = process.argv.slice(2);
const portFlag = args.indexOf('--port');
const port = Number(portFlag !== -1 ? args[portFlag + 1] : process.env.PORT || 4930);

const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.mp4': 'video/mp4',
  '.wav': 'audio/wav',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json'
};

export function resolveRequestPath(baseRoot, requestUrl) {
  const base = resolve(baseRoot);
  let pathname;
  try {
    const raw = String(requestUrl || '/');
    const queryAt = raw.indexOf('?');
    const hashAt = raw.indexOf('#');
    let end = raw.length;
    if (queryAt !== -1) end = Math.min(end, queryAt);
    if (hashAt !== -1) end = Math.min(end, hashAt);
    const rawPath = raw.slice(0, end);
    if (!rawPath.startsWith('/')) return null;
    pathname = decodeURIComponent(rawPath);
  } catch {
    return null;
  }
  if (pathname.includes('\0') || pathname.includes('\\')) return null;
  if (pathname.endsWith('/')) pathname += 'index.html';
  const file = resolve(base, `.${pathname}`);
  const boundary = base.endsWith(sep) ? base : `${base}${sep}`;
  if (file !== base && !file.startsWith(boundary)) return null;
  return file;
}

export function createStaticServer(baseRoot = root) {
  const base = resolve(baseRoot);
  return http.createServer((req, res) => {
    const file = resolveRequestPath(base, req.url);
    if (!file || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('not found');
      return;
    }
    res.writeHead(200, {
      'content-type': types[extname(file).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-store'
    });
    createReadStream(file).pipe(res);
  });
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isDirectRun) {
  const server = createStaticServer(root);
  server.listen(port, '127.0.0.1', () => {
    console.log(`StudySplit serving at http://127.0.0.1:${server.address().port}/`);
  });
}
