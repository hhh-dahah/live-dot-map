#!/usr/bin/env node
// 本地云端联调脚本：监听 0.0.0.0:8788（可改），托管静态构建目录，/api/* 复用 EdgeOne 转发模块。
import http from 'node:http';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { forwardApiRequest, jsonErrorResponse } from '../cloud-functions/api/_proxy.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_HOST = '0.0.0.0';
const DEFAULT_PORT = 8788;

const MIME_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.htm', 'text/html; charset=utf-8'],
  ['.js', 'application/javascript; charset=utf-8'],
  ['.mjs', 'application/javascript; charset=utf-8'],
  ['.cjs', 'application/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.webmanifest', 'application/manifest+json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.gif', 'image/gif'],
  ['.webp', 'image/webp'],
  ['.ico', 'image/x-icon'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
  ['.ttf', 'font/ttf'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.xml', 'application/xml; charset=utf-8'],
  ['.map', 'application/json; charset=utf-8'],
]);

/**
 * 解析 .env.local 格式文件（不输出任何密钥值）。
 */
export function parseEnvFile(content) {
  const result = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex < 1) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

/**
 * 按顺序加载本地 env 文件（不覆盖进程已有的环境变量）。
 */
export function loadLocalEnv(targetEnv, filePaths) {
  const loaded = [];
  for (const filePath of filePaths) {
    if (!existsSync(filePath)) continue;
    const parsed = parseEnvFile(readFileSync(filePath, 'utf8'));
    for (const [key, value] of Object.entries(parsed)) {
      if (targetEnv[key] === undefined || targetEnv[key] === '') {
        targetEnv[key] = value;
      }
    }
    loaded.push(filePath);
  }
  return loaded;
}

function splitRawUrl(rawUrl) {
  const str = typeof rawUrl === 'string' && rawUrl ? rawUrl : '/';
  const hashIdx = str.indexOf('#');
  const withoutHash = hashIdx >= 0 ? str.slice(0, hashIdx) : str;
  const queryIdx = withoutHash.indexOf('?');
  return {
    rawPath: queryIdx >= 0 ? withoutHash.slice(0, queryIdx) : withoutHash,
    rawSearch: queryIdx >= 0 ? withoutHash.slice(queryIdx) : '',
  };
}

function isSensitiveSegment(segment) {
  const lower = segment.toLowerCase();
  if (lower === '.git' || lower === '.env' || lower.startsWith('.env.')) return true;
  if (lower.endsWith('.env') || lower.endsWith('.secrets') || lower.endsWith('.credentials')) {
    return true;
  }
  return false;
}

function isInsideRoot(rootReal, targetPath) {
  const rel = relative(rootReal, targetPath);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * 安全解析静态文件路径：严禁目录穿越、反斜杠、编码绕过、符号链接越界与读取敏感 env 文件。
 */
export function resolveStaticFile(staticRootReal, rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.startsWith('/') || rawPath.startsWith('//')) {
    return { status: 400, filePath: null };
  }
  if (
    rawPath.includes('\\') ||
    /[\x00-\x1f\x7f]/.test(rawPath) ||
    /%5c/i.test(rawPath) ||
    /%00/i.test(rawPath)
  ) {
    return { status: 403, filePath: null };
  }

  const rawSegments = rawPath.split('/').slice(1);
  const decodedSegments = [];

  for (const rawSeg of rawSegments) {
    let seg;
    try {
      seg = decodeURIComponent(rawSeg);
    } catch {
      return { status: 400, filePath: null };
    }
    if (seg === '') continue;
    if (
      seg === '.' ||
      seg === '..' ||
      seg.includes('/') ||
      seg.includes('\\') ||
      /[\x00-\x1f\x7f]/.test(seg) ||
      isSensitiveSegment(seg)
    ) {
      return { status: 403, filePath: null };
    }
    decodedSegments.push(seg);
  }

  const candidate =
    decodedSegments.length === 0
      ? join(staticRootReal, 'index.html')
      : join(staticRootReal, ...decodedSegments);

  if (!isInsideRoot(staticRootReal, candidate)) {
    return { status: 403, filePath: null };
  }

  let finalCandidate = candidate;
  try {
    const stat = statSync(finalCandidate);
    if (stat.isDirectory()) {
      finalCandidate = join(finalCandidate, 'index.html');
    }
  } catch {
    return { status: 404, filePath: null };
  }

  let realTarget;
  try {
    realTarget = realpathSync(finalTargetOrCandidate(finalCandidate));
  } catch {
    return { status: 404, filePath: null };
  }

  if (!isInsideRoot(staticRootReal, realTarget)) {
    return { status: 403, filePath: null };
  }

  try {
    const finalStat = statSync(realTarget);
    if (!finalStat.isFile()) {
      return { status: 404, filePath: null };
    }
  } catch {
    return { status: 404, filePath: null };
  }

  const relSegments = relative(staticRootReal, realTarget).split(/[/\\]/);
  if (relSegments.some((seg) => isSensitiveSegment(seg))) {
    return { status: 403, filePath: null };
  }

  return { status: 200, filePath: realTarget };
}

function finalTargetOrCandidate(p) {
  return p;
}

function normalizeRemoteIp(remoteAddress) {
  if (!remoteAddress) return '127.0.0.1';
  if (remoteAddress.startsWith('::ffff:')) {
    return remoteAddress.slice(7);
  }
  return remoteAddress;
}

function getLanIpv4Addresses() {
  const interfaces = networkInterfaces();
  const ips = [];
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.family === 'IPv4' && !info.internal) {
        ips.push(info.address);
      }
    }
  }
  return ips;
}

function toWebHeaders(rawHeaders) {
  const headers = new Headers();
  for (const [key, value] of Object.entries(rawHeaders)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) headers.append(key, item);
    } else {
      headers.set(key, value);
    }
  }
  return headers;
}

async function writeWebResponse(res, webResponse, headOnly = false) {
  res.statusCode = webResponse.status;
  if (webResponse.status === 413) {
    res.setHeader('connection', 'close');
  }

  const setCookies =
    typeof webResponse.headers.getSetCookie === 'function'
      ? webResponse.headers.getSetCookie()
      : [];

  webResponse.headers.forEach((value, key) => {
    if (key.toLowerCase() === 'set-cookie') return;
    res.setHeader(key, value);
  });

  if (setCookies.length > 0) {
    res.setHeader('set-cookie', setCookies);
  }

  if (headOnly || !webResponse.body || webResponse.status === 204 || webResponse.status === 304) {
    res.end();
    return;
  }

  const buf = Buffer.from(await webResponse.arrayBuffer());
  res.end(buf);
}

/**
 * 创建本地联调 HTTP 服务实例。
 */
export function createCloudDevServer({
  staticDir,
  env,
  fetchImpl,
  timeoutMs,
  maxBodyBytes,
} = {}) {
  const staticRootReal = realpathSync(staticDir);

  return http.createServer(async (req, res) => {
    try {
      const { rawPath, rawSearch } = splitRawUrl(req.url);
      const method = (req.method || 'GET').toUpperCase();

      if (rawPath === '/api' || rawPath.startsWith('/api/')) {
        const hasBody = method !== 'GET' && method !== 'HEAD';
        const safeUrl = `http://127.0.0.1${rawPath}${rawSearch}`;
        const requestInit = {
          method,
          headers: toWebHeaders(req.headers),
        };
        if (hasBody) {
          requestInit.body = Readable.toWeb(req);
          requestInit.duplex = 'half';
        }
        const webRequest = new Request(safeUrl, requestInit);
        const context = {
          request: webRequest,
          env,
          clientIp: normalizeRemoteIp(req.socket?.remoteAddress),
        };
        const webResponse = await forwardApiRequest(context, {
          rawTarget: req.url,
          fetchImpl,
          timeoutMs,
          maxBodyBytes,
        });
        await writeWebResponse(res, webResponse, method === 'HEAD');
        if (webResponse.status === 413 && !req.readableEnded) {
          req.resume();
        }
        return;
      }

      if (method !== 'GET' && method !== 'HEAD') {
        res.statusCode = 405;
        res.setHeader('content-type', 'text/plain; charset=utf-8');
        res.end('Method Not Allowed');
        return;
      }

      const resolved = resolveStaticFile(staticRootReal, rawPath);
      if (resolved.status !== 200 || !resolved.filePath) {
        res.statusCode = resolved.status;
        res.setHeader('content-type', 'text/plain; charset=utf-8');
        res.end(
          resolved.status === 403
            ? 'Forbidden'
            : resolved.status === 400
              ? 'Bad Request'
              : 'Not Found',
        );
        return;
      }

      const ext = extname(resolved.filePath).toLowerCase();
      const contentType = MIME_TYPES.get(ext) || 'application/octet-stream';
      const content = readFileSync(resolved.filePath);
      res.statusCode = 200;
      res.setHeader('content-type', contentType);
      res.setHeader('content-length', String(content.byteLength));
      res.end(method === 'HEAD' ? undefined : content);
    } catch {
      const errResp = jsonErrorResponse(500, 'INTERNAL_ERROR', '本地联调服务内部错误');
      await writeWebResponse(res, errResp, false);
    }
  });
}

function parseCliArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if ((arg === '--port' || arg === '-p') && argv[i + 1]) {
      args.port = argv[i + 1];
      i += 1;
    } else if (arg === '--host' && argv[i + 1]) {
      args.host = argv[i + 1];
      i += 1;
    } else if (arg === '--dir' && argv[i + 1]) {
      args.dir = argv[i + 1];
      i += 1;
    }
  }
  return args;
}

function resolveDefaultStaticDir() {
  const edgeoneOut = join(ROOT, '.edgeone-deploy');
  if (existsSync(edgeoneOut)) return edgeoneOut;
  return join(ROOT, '.deploy');
}

function main() {
  const cli = parseCliArgs(process.argv.slice(2));
  const localEnv = { ...process.env };
  const loadedFiles = loadLocalEnv(localEnv, [
    join(ROOT, '.env.local'),
    join(ROOT, 'server', '.env.local'),
  ]);

  const portRaw = cli.port ?? localEnv.LDM_CLOUD_DEV_PORT ?? String(DEFAULT_PORT);
  const port = Number(portRaw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error(`✖ 无效端口：${portRaw}（需为 1–65535 整数）`);
    process.exit(1);
  }

  const host = cli.host ?? localEnv.LDM_CLOUD_DEV_HOST ?? DEFAULT_HOST;
  const staticDir = resolve(cli.dir ?? localEnv.LDM_STATIC_DIR ?? resolveDefaultStaticDir());
  if (!existsSync(staticDir)) {
    console.error(`✖ 静态输出目录不存在：${staticDir}`);
    console.error('  请先运行 npm run build:edgeone 或用 --dir 指定构建输出目录。');
    process.exit(1);
  }

  const backendPort = localEnv.PORT || '8080';
  const backendUrl = (localEnv.LDM_BACKEND_URL || `http://127.0.0.1:${backendPort}`).replace(/\/+$/, '');
  const proxySecret = (localEnv.LDM_PROXY_SECRET || '').trim();
  if (!proxySecret) {
    console.error('✖ 缺少 LDM_PROXY_SECRET。请在根目录 .env.local 或 server/.env.local 中配置后重试。');
    process.exit(1);
  }

  const proxyEnv = {
    LDM_BACKEND_URL: backendUrl,
    LDM_PROXY_SECRET: proxySecret,
  };

  const server = createCloudDevServer({
    staticDir,
    env: proxyEnv,
  });

  server.on('error', (err) => {
    console.error(`✖ 本地联调服务启动失败：${err.message}`);
    process.exit(1);
  });

  server.listen(port, host, () => {
    const lanIps = getLanIpv4Addresses();
    console.log('\n✔ 活点地图本地云端联调服务已启动');
    console.log(`  电脑访问：http://127.0.0.1:${port}/`);
    if (lanIps.length > 0) {
      for (const ip of lanIps) {
        console.log(`  手机局域网访问：http://${ip}:${port}/`);
      }
    } else {
      console.log('  手机局域网访问：（未检测到可用的局域网 IPv4 地址）');
    }
    console.log(`  静态目录：${staticDir}`);
    console.log(`  /api 转发后端：${backendUrl}`);
    if (loadedFiles.length > 0) {
      console.log(`  已读取本地配置：${loadedFiles.map((f) => relative(ROOT, f) || f).join(', ')}（密钥已隐藏）`);
    }
    console.log('  按 Ctrl+C 停止。\n');
  });

  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      server.close(() => process.exit(0));
    });
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main();
}
