// Minimal static file server for the built SvelteKit SPA (build/).
// Portable: runs under Bun or Node (uses only node: builtins). Serves on $PORT
// (Railway/containers inject it) and falls back to index.html for client-side routes.
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, extname, normalize } from 'node:path';

const ROOT = join(process.cwd(), 'build');
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm'
};

// Hardening headers applied to every response. The full content policy (script/style/img/…)
// is emitted as a <meta> CSP by SvelteKit (vite.config.ts). `frame-ancestors`
// is not honored in <meta>, so clickjacking + MIME-sniffing + referrer leakage are covered
// here at the HTTP layer.
const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'content-security-policy': "frame-ancestors 'none'",
  'referrer-policy': 'strict-origin-when-cross-origin'
};

async function fileAt(p) {
  try {
    const s = await stat(p);
    if (s.isFile()) return p;
  } catch {
    /* not a file */
  }
  return null;
}

// Prefer precompressed files for a bare br or gzip offer.
// An earlier build used in a rollback may have only the original file.
async function representation(file, accept = '') {
  const encodings = accept.toLowerCase().split(',').map(token => token.trim());
  for (const [encoding, suffix] of [['br', '.br'], ['gzip', '.gz']]) {
    if (encodings.includes(encoding) && await fileAt(file + suffix)) {
      return { file: file + suffix, encoding };
    }
  }
  return { file };
}

function pngTag(method, ext, immutable, data) {
  if (immutable || ext !== '.png' || !['GET', 'HEAD'].includes(method)) return null;
  return '"' + createHash('sha256').update(data).digest('base64url') + '"';
}

function matchesIfNoneMatch(value, opaqueTag) {
  if (!value) return false;
  if (/^[ \t]*\*[ \t]*$/.test(value)) return true;

  // Ignore empty list members. A comma inside quotes belongs to the tag.
  const member = /[ \t]*(?:(?:W\/)?("[\x21\x23-\x7e\x80-\xff]*")[ \t]*)?(?:,|$)/y;
  let matched = false;
  while (member.lastIndex < value.length) {
    const item = member.exec(value);
    if (!item) return false;
    if (item[1] === opaqueTag) matched = true;
  }
  return matched;
}

const server = createServer(async (req, res) => {
  try {
    const path = decodeURIComponent((req.url || '/').split('?')[0]);
    // Block path traversal, then resolve within ROOT.
    const safe = normalize(path).replace(/^(\.\.([/\\]|$))+/, '');
    const target = join(ROOT, safe);

    let resolved = (await fileAt(target)) || (await fileAt(join(target, 'index.html')));
    if (!resolved) {
      // Cache.addAll accepts a 200 HTML fallback as a successful download.
      if (safe.startsWith('/_app/') || safe === '/puzzles.bundle.json' || safe === '/service-worker.js') {
        res.writeHead(404, { 'content-type': 'text/plain', 'cache-control': 'no-store', ...SECURITY_HEADERS });
        res.end('Not found');
        return;
      }
      resolved = join(ROOT, 'index.html');
    }

    const { file, encoding } = await representation(resolved, req.headers['accept-encoding']);
    const data = await readFile(file);
    const ext = extname(resolved);
    // Hashed build assets are immutable; HTML should not be cached hard.
    const immutable = resolved.includes('/_app/immutable/');
    const headers = {
      'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      'vary': 'Accept-Encoding',
      ...SECURITY_HEADERS
    };
    const opaqueTag = pngTag(req.method, ext, immutable, data);
    if (opaqueTag) {
      headers.etag = 'W/' + opaqueTag;
      if (matchesIfNoneMatch(req.headers['if-none-match'], opaqueTag)) {
        res.writeHead(304, headers);
        res.end();
        return;
      }
    }
    res.writeHead(200, {
      ...headers,
      'content-type': MIME[ext] || 'application/octet-stream',
      ...(encoding ? { 'content-encoding': encoding } : {})
    });
    res.end(data);
  } catch {
    res.writeHead(500, { 'content-type': 'text/plain' });
    res.end('Internal Server Error');
  }
});

server.listen(PORT, HOST, () => {
  console.log(`multilogic: serving build/ on http://${HOST}:${PORT}`);
});
