
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, 'dist');
const port = Number(process.env.PORT) || 4173;

const API_TARGET = new URL(
  process.env.API_PROXY_TARGET || 'https://bantu-api-production.up.railway.app'
);

const proxyTransport = API_TARGET.protocol === 'https:' ? https : http;

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2'
};

function isProxyPath(pathname) {
  return pathname === '/api' ||
    pathname.startsWith('/api/') ||
    pathname === '/socket.io' ||
    pathname.startsWith('/socket.io/');
}

function proxyHeaders(req) {
  return {
    ...req.headers,
    host: API_TARGET.host,
    'x-forwarded-host': req.headers.host || '',
    'x-forwarded-proto': req.headers['x-forwarded-proto'] || 'https'
  };
}

const server = http.createServer((req, res) => {
  let pathname;

  try {
    pathname = new URL(req.url, 'http://localhost').pathname;
  } catch {
    res.writeHead(400);
    return res.end('Bad Request');
  }

  // Forward API and Socket.IO requests to the Railway API.
  if (isProxyPath(pathname)) {
    const proxyReq = proxyTransport.request({
      protocol: API_TARGET.protocol,
      hostname: API_TARGET.hostname,
      port: API_TARGET.port || undefined,
      path: req.url,
      method: req.method,
      headers: proxyHeaders(req)
    }, (proxyRes) => {
      res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
      proxyRes.pipe(res);
    });

    proxyReq.setTimeout(120000, () => {
      proxyReq.destroy(new Error('API request timed out'));
    });

    proxyReq.on('error', (error) => {
      console.error('API proxy error:', error.message);
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'text/plain' });
      }
      res.end('API temporarily unavailable');
    });

    req.pipe(proxyReq);
    return;
  }

  // Serve the existing frontend.
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405);
    return res.end('Method Not Allowed');
  }

  let filePath = path.resolve(distDir, `.${pathname}`);

  if (!filePath.startsWith(distDir + path.sep) && filePath !== distDir) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
    filePath = path.join(filePath, 'index.html');
  }

  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    if (path.extname(pathname)) {
      res.writeHead(404);
      return res.end('Not Found');
    }
    filePath = path.join(distDir, 'index.html');
  }

  const contentType =
    mimeTypes[path.extname(filePath).toLowerCase()] ||
    'application/octet-stream';

  res.writeHead(200, { 'Content-Type': contentType });

  if (req.method === 'HEAD') return res.end();

  fs.createReadStream(filePath).pipe(res);
});

// Forward Socket.IO WebSocket upgrades too.
server.on('upgrade', (req, socket, head) => {
  let pathname;

  try {
    pathname = new URL(req.url, 'http://localhost').pathname;
  } catch {
    socket.destroy();
    return;
  }

  if (!pathname.startsWith('/socket.io/')) {
    socket.destroy();
    return;
  }

  const proxyReq = proxyTransport.request({
    protocol: API_TARGET.protocol,
    hostname: API_TARGET.hostname,
    port: API_TARGET.port || undefined,
    path: req.url,
    method: 'GET',
    headers: proxyHeaders(req)
  });

  proxyReq.on('upgrade', (proxyRes, proxySocket, proxyHead) => {
    socket.write(
      `HTTP/1.1 ${proxyRes.statusCode} ${proxyRes.statusMessage}\r\n`
    );

    for (let i = 0; i < proxyRes.rawHeaders.length; i += 2) {
      socket.write(
        `${proxyRes.rawHeaders[i]}: ${proxyRes.rawHeaders[i + 1]}\r\n`
      );
    }

    socket.write('\r\n');

    if (proxyHead.length) socket.write(proxyHead);

    proxySocket.pipe(socket);
    socket.pipe(proxySocket);

    socket.on('error', () => proxySocket.destroy());
    proxySocket.on('error', () => socket.destroy());
  });

  proxyReq.on('response', (proxyRes) => {
    socket.write(
      `HTTP/1.1 ${proxyRes.statusCode} ${proxyRes.statusMessage}\r\n`
    );

    for (let i = 0; i < proxyRes.rawHeaders.length; i += 2) {
      socket.write(
        `${proxyRes.rawHeaders[i]}: ${proxyRes.rawHeaders[i + 1]}\r\n`
      );
    }

    socket.write('\r\n');
    proxyRes.pipe(socket);
  });

  proxyReq.on('error', (error) => {
    console.error('Socket.IO proxy error:', error.message);
    socket.destroy();
  });

  proxyReq.end();
});

server.listen(port, '0.0.0.0', () => {
  console.log(`Bebantu web server listening on port ${port}`);
  console.log(`API proxy target: ${API_TARGET.origin}`);
});
