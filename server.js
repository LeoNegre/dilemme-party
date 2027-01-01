'use strict';

const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const { parseDilemmasCsv, googleSheetToCsvUrl } = require('./lib/csv');
const { GameEngine } = require('./lib/game');
const qrcode = require('./lib/qrcode');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, 'data');
const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const PAGE_ROUTES = {
  '/': 'index.html',
  '/index.html': 'index.html',
  '/host': 'host.html',
  '/host/': 'host.html',
  '/tv': 'tv.html',
  '/tv/': 'tv.html',
};

function getLanIps() {
  const interfaces = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(interfaces)) {
    for (const info of interfaces[name] || []) {
      const family = typeof info.family === 'number' ? `IPv${info.family}` : info.family;
      if (family !== 'IPv4' || info.internal) continue;
      ips.push({ name, address: info.address });
    }
  }
  const rank = (ip) => {
    if (ip.startsWith('192.168.')) return 0;
    if (ip.startsWith('10.')) return 1;
    if (ip.startsWith('172.')) return 2;
    return 3;
  };
  ips.sort((a, b) => rank(a.address) - rank(b.address));
  return ips;
}

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

function sendJson(res, statusCode, payload) {
  if (res.headersSent || res.writableEnded) return;
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendError(res, statusCode, message) {
  sendJson(res, statusCode, { ok: false, error: message });
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let settled = false;
    const chunks = [];

    const fail = (message, statusCode = 400) => {
      if (settled) return;
      settled = true;
      const err = new Error(message);
      err.statusCode = statusCode;
      reject(err);
    };

    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        req.pause();
        fail('Requête trop volumineuse (max 2 Mo).', 413);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      const raw = Buffer.concat(chunks).toString('utf8');
      if (raw.trim() === '') {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        resolve(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {});
      } catch {
        const err = new Error('Corps JSON invalide.');
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function serveStaticFile(res, filePath) {
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Accès interdit');
    return;
  }
  fs.readFile(resolved, (err, content) => {
    if (err) {
      res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Page introuvable');
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'no-store',
    });
    res.end(content);
  });
}

function createAppServer(options = {}) {
  const dataDir = options.dataDir || DATA_DIR;
  const game = new GameEngine(dataDir);
  const clients = new Map(); // res -> { playerToken, isHost, playerId, cleanup }

  function broadcast() {
    for (const [res, meta] of Array.from(clients.entries())) {
      if (res.writableEnded || res.destroyed) {
        meta.cleanup();
        continue;
      }
      try {
        const view = game.getViewState({
          playerToken: meta.playerToken,
          isHost: meta.isHost,
        });
        res.write(`data: ${JSON.stringify(view)}\n\n`);
      } catch {
        meta.cleanup();
      }
    }
  }

  function broadcastJingle(jingle) {
    const payload = `event: jingle\ndata: ${JSON.stringify(jingle)}\n\n`;
    for (const [res, meta] of Array.from(clients.entries())) {
      if (res.writableEnded || res.destroyed) {
        meta.cleanup();
        continue;
      }
      try {
        res.write(payload);
      } catch {
        meta.cleanup();
      }
    }
  }

  function extractToken(req, url, body) {
    const header = req.headers['x-player-token'];
    if (typeof header === 'string' && header.trim()) return header.trim();
    const query = url.searchParams.get('token');
    if (query && query.trim()) return query.trim();
    if (body && typeof body.token === 'string' && body.token.trim()) return body.token.trim();
    return null;
  }

  function extractHostPin(req, url) {
    const header = req.headers['x-host-pin'];
    if (typeof header === 'string' && header.trim()) return header.trim();
    const query = url.searchParams.get('pin');
    if (query && query.trim()) return query.trim();
    return '';
  }

  function requireHost(req, res, url) {
    const pin = extractHostPin(req, url);
    if (!game.verifyHostPin(pin)) {
      sendError(res, 401, 'Code PIN hôte invalide.');
      return false;
    }
    return true;
  }

  function getJoinBaseUrl(req, preferredIp = null) {
    const port = server.address() && typeof server.address() === 'object'
      ? server.address().port
      : PORT;
    if (preferredIp && /^[0-9a-fA-F.:]+$/.test(preferredIp)) {
      return `http://${preferredIp}:${port}`;
    }
    const lanIps = getLanIps();
    if (lanIps.length > 0) {
      return `http://${lanIps[0].address}:${port}`;
    }
    const hostHeader = req.headers.host;
    if (hostHeader) return `http://${hostHeader}`;
    return `http://127.0.0.1:${port}`;
  }

  const server = http.createServer(async (req, res) => {
    const method = (req.method || 'GET').toUpperCase();

    try {
      const url = new URL(req.url || '/', 'http://localhost');
      const pathname = url.pathname;

      // Static HTML routes
      if (method === 'GET' && Object.prototype.hasOwnProperty.call(PAGE_ROUTES, pathname)) {
        serveStaticFile(res, path.join(PUBLIC_DIR, PAGE_ROUTES[pathname]));
        return;
      }

      // Avoid 404 noise for favicon requests
      if (method === 'GET' && pathname === '/favicon.ico') {
        res.writeHead(204, SECURITY_HEADERS);
        res.end();
        return;
      }

      // Health / network info
      if (method === 'GET' && pathname === '/api/info') {
        const lanIps = getLanIps();
        const port = server.address() && typeof server.address() === 'object'
          ? server.address().port
          : PORT;
        sendJson(res, 200, {
          ok: true,
          port,
          ips: lanIps,
          defaultUrl: lanIps.length > 0 ? `http://${lanIps[0].address}:${port}` : getJoinBaseUrl(req),
        });
        return;
      }

      // Offline SVG QR code
      if (method === 'GET' && pathname === '/api/qr') {
        const ip = url.searchParams.get('ip');
        const customUrl = url.searchParams.get('url');
        const target = customUrl && /^https?:\/\//i.test(customUrl)
          ? customUrl
          : getJoinBaseUrl(req, ip);
        const svg = qrcode.toSvg(target, { margin: 3 });
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          'Content-Type': 'image/svg+xml; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(svg);
        return;
      }

      // Snapshot state (fallback / initial fetch)
      if (method === 'GET' && pathname === '/api/state') {
        const token = extractToken(req, url);
        const isHost = game.verifyHostPin(extractHostPin(req, url));
        sendJson(res, 200, {
          ok: true,
          state: game.getViewState({ playerToken: token, isHost }),
        });
        return;
      }

      // SSE real-time stream
      if (method === 'GET' && pathname === '/api/events') {
        const token = extractToken(req, url);
        const isHost = game.verifyHostPin(extractHostPin(req, url));
        const player = game.getPlayerByToken(token);
        const playerId = player ? player.id : null;

        res.writeHead(200, {
          ...SECURITY_HEADERS,
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        if (typeof res.flushHeaders === 'function') res.flushHeaders();
        res.write('retry: 2000\n\n');

        let cleaned = false;
        let pingInterval = null;
        const meta = { playerToken: token, isHost, playerId, cleanup: () => {} };

        const cleanup = (skipBroadcast = false) => {
          if (cleaned) return;
          cleaned = true;
          if (pingInterval) {
            clearInterval(pingInterval);
            pingInterval = null;
          }
          clients.delete(res);
          const pid = meta.playerId;
          meta.playerId = null;
          if (pid) {
            const changed = game.setPlayerConnection(pid, -1);
            if (changed && !skipBroadcast) broadcast();
          }
        };
        meta.cleanup = cleanup;
        clients.set(res, meta);

        if (playerId) {
          const changed = game.setPlayerConnection(playerId, +1);
          if (changed) {
            broadcast();
          } else {
            res.write(`data: ${JSON.stringify(game.getViewState({ playerToken: token, isHost }))}\n\n`);
          }
        } else {
          res.write(`data: ${JSON.stringify(game.getViewState({ playerToken: token, isHost }))}\n\n`);
        }

        pingInterval = setInterval(() => {
          if (res.writableEnded || res.destroyed) {
            cleanup();
            return;
          }
          try {
            res.write(': ping\n\n');
          } catch {
            cleanup();
          }
        }, 15000);
        if (typeof pingInterval.unref === 'function') pingInterval.unref();

        req.on('close', () => cleanup());
        res.on('close', () => cleanup());
        res.on('error', () => cleanup());
        return;
      }

      // Player join / reconnect
      if (method === 'POST' && pathname === '/api/join') {
        const body = await readJsonBody(req);
        const token = extractToken(req, url, body);
        const player = game.joinPlayer(body.name, token);
        broadcast();
        sendJson(res, 200, {
          ok: true,
          token: player.token,
          playerId: player.id,
          name: player.name,
          state: game.getViewState({ playerToken: player.token }),
        });
        return;
      }

      // Player actions
      if (method === 'POST' && pathname === '/api/action/vote') {
        const body = await readJsonBody(req);
        const token = extractToken(req, url, body);
        game.submitVote(token, body.choice, Boolean(body.lock));
        broadcast();
        sendJson(res, 200, { ok: true });
        return;
      }

      if (method === 'POST' && pathname === '/api/action/predict') {
        const body = await readJsonBody(req);
        const token = extractToken(req, url, body);
        game.submitPrediction(token, body.countForA);
        broadcast();
        sendJson(res, 200, { ok: true });
        return;
      }

      if (method === 'POST' && pathname === '/api/action/guess-target') {
        const body = await readJsonBody(req);
        const token = extractToken(req, url, body);
        game.submitGuess(token, body.choice, Boolean(body.banco));
        broadcast();
        sendJson(res, 200, { ok: true });
        return;
      }

      if (method === 'POST' && pathname === '/api/action/accuse') {
        const body = await readJsonBody(req);
        const token = extractToken(req, url, body);
        game.submitAccusation(token, body.accusedPlayerId);
        broadcast();
        sendJson(res, 200, { ok: true });
        return;
      }

      if (method === 'POST' && pathname === '/api/action/write-dilemma') {
        const body = await readJsonBody(req);
        const token = extractToken(req, url, body);
        game.submitWrittenDilemma(token, {
          prompt: body.prompt,
          optionA: body.optionA,
          optionB: body.optionB,
        });
        broadcast();
        sendJson(res, 200, { ok: true });
        return;
      }

      // Host authentication check
      if (method === 'POST' && pathname === '/api/host/verify') {
        const body = await readJsonBody(req);
        const pin = typeof body.pin === 'string' ? body.pin : extractHostPin(req, url);
        if (!game.verifyHostPin(pin)) {
          sendError(res, 401, 'Code PIN incorrect.');
          return;
        }
        sendJson(res, 200, {
          ok: true,
          state: game.getViewState({
            playerToken: extractToken(req, url, body),
            isHost: true,
          }),
        });
        return;
      }

      // Host controls
      if (pathname.startsWith('/api/host/')) {
        if (!requireHost(req, res, url)) return;

        if (method === 'POST' && pathname === '/api/host/start') {
          const body = await readJsonBody(req);
          game.startGame(body.mode || null);
          broadcast();
          sendJson(res, 200, { ok: true });
          return;
        }

        if (method === 'POST' && pathname === '/api/host/start-show') {
          game.startShow();
          broadcast();
          sendJson(res, 200, { ok: true });
          return;
        }

        if (method === 'POST' && pathname === '/api/host/reroll-authors') {
          const authorIds = game.rerollAuthors();
          broadcast();
          sendJson(res, 200, { ok: true, authorIds });
          return;
        }

        if (method === 'POST' && pathname === '/api/host/reroll-advocates') {
          const advocateIds = game.rerollAdvocates();
          broadcast();
          sendJson(res, 200, { ok: true, advocateIds });
          return;
        }

        if (method === 'POST' && pathname === '/api/host/next') {
          const body = await readJsonBody(req);
          game.nextRound(body.mode || null);
          broadcast();
          sendJson(res, 200, { ok: true });
          return;
        }

        if (method === 'POST' && pathname === '/api/host/next-mode') {
          const body = await readJsonBody(req);
          const nextMode = game.setNextMode(body.mode);
          broadcast();
          sendJson(res, 200, { ok: true, nextModeOverride: nextMode });
          return;
        }

        if (method === 'POST' && pathname === '/api/host/force-advance') {
          game.forceAdvance();
          broadcast();
          sendJson(res, 200, { ok: true });
          return;
        }

        if (method === 'POST' && pathname === '/api/host/reroll-target') {
          const body = await readJsonBody(req);
          const targetId = game.rerollTarget(body.playerId || null);
          broadcast();
          sendJson(res, 200, { ok: true, targetId });
          return;
        }

        if (method === 'POST' && pathname === '/api/host/reveal-votes') {
          const votesRevealed = game.revealVotes();
          broadcast();
          sendJson(res, 200, { ok: true, votesRevealed });
          return;
        }

        if (method === 'POST' && pathname === '/api/host/finish') {
          game.finishGame();
          broadcast();
          sendJson(res, 200, { ok: true });
          return;
        }

        if (method === 'POST' && pathname === '/api/host/reset') {
          const body = await readJsonBody(req);
          game.resetGame({ keepPlayers: body.keepPlayers !== false });
          broadcast();
          sendJson(res, 200, { ok: true });
          return;
        }

        if (method === 'POST' && pathname === '/api/host/kick') {
          const body = await readJsonBody(req);
          game.kickPlayer(body.playerId);
          // Disconnect kicked player SSE streams gracefully
          for (const [clientRes, meta] of clients.entries()) {
            if (meta.playerId === body.playerId) {
              meta.playerId = null;
              meta.playerToken = null;
              try {
                clientRes.write(`event: kicked\ndata: {}\n\n`);
              } catch {
                // ignore
              }
            }
          }
          broadcast();
          sendJson(res, 200, { ok: true });
          return;
        }

        if (method === 'POST' && pathname === '/api/host/settings') {
          const body = await readJsonBody(req);
          const settings = game.updateSettings(body);
          broadcast();
          sendJson(res, 200, { ok: true, settings });
          return;
        }

        if (method === 'POST' && pathname === '/api/host/dilemmas/add') {
          const body = await readJsonBody(req);
          const dilemma = game.addDilemma(body);
          broadcast();
          sendJson(res, 200, { ok: true, dilemma, count: game.dilemmas.length });
          return;
        }

        if (method === 'POST' && pathname === '/api/host/dilemmas/restore') {
          const count = game.restoreDefaultDilemmas();
          broadcast();
          sendJson(res, 200, { ok: true, count });
          return;
        }

        if (method === 'POST' && pathname === '/api/host/dilemmas/import-csv') {
          const body = await readJsonBody(req);
          const dilemmas = parseDilemmasCsv(body.csv || '');
          const count = game.saveDilemmas(dilemmas, 'csv');
          broadcast();
          sendJson(res, 200, { ok: true, count });
          return;
        }

        if (method === 'POST' && pathname === '/api/host/jingle') {
          const body = await readJsonBody(req);
          const jingle = game.triggerJingle(body.name);
          broadcastJingle(jingle);
          sendJson(res, 200, { ok: true, jingle });
          return;
        }

        if (method === 'POST' && pathname === '/api/host/dilemmas/sync-sheet') {
          const body = await readJsonBody(req);
          const csvUrl = googleSheetToCsvUrl(body.url);
          let response;
          try {
            response = await fetch(csvUrl, {
              redirect: 'follow',
              signal: AbortSignal.timeout(10000),
              headers: {
                'User-Agent': 'DilemmeParty-OfflineServer/1.0',
                Accept: 'text/csv,text/plain,*/*',
              },
            });
          } catch (fetchErr) {
            sendError(
              res,
              502,
              `Impossible de contacter Google Sheets (hors-ligne ou délai dépassé). Utilisez l’import .csv local en secours. (${fetchErr.message})`
            );
            return;
          }

          if (!response.ok) {
            sendError(
              res,
              502,
              `Google Sheets a répondu avec le code ${response.status}. Vérifiez que la feuille est partagée en « Tous les utilisateurs disposant du lien (Lecteur) ».`
            );
            return;
          }

          const contentType = (response.headers.get('content-type') || '').toLowerCase();
          const text = await response.text();
          if (
            contentType.includes('text/html') ||
            /^\s*(<!doctype html|<html)/i.test(text)
          ) {
            sendError(
              res,
              400,
              'Cette Google Sheet semble privée (page de connexion reçue). Partagez-la en « Tous les utilisateurs disposant du lien (Lecteur) », puis réessayez.'
            );
            return;
          }

          const dilemmas = parseDilemmasCsv(text);
          const count = game.saveDilemmas(dilemmas, 'google_sheet', body.url);
          broadcast();
          sendJson(res, 200, { ok: true, count, exportUrl: csvUrl });
          return;
        }
      }

      // Static assets in /public
      if (method === 'GET' && !pathname.startsWith('/api/')) {
        let rel;
        try {
          rel = decodeURIComponent(pathname.replace(/^\/+/, ''));
        } catch {
          sendError(res, 400, 'URL invalide.');
          return;
        }
        if (!rel || rel.includes('..') || rel.includes('\0')) {
          res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Introuvable');
          return;
        }
        serveStaticFile(res, path.join(PUBLIC_DIR, rel));
        return;
      }

      sendError(res, 404, 'Route introuvable.');
    } catch (err) {
      const code = err && Number.isInteger(err.statusCode) ? err.statusCode : 400;
      sendError(res, code, err && err.message ? err.message : 'Erreur inattendue.');
    }
  });

  server.on('close', () => {
    for (const [clientRes, meta] of Array.from(clients.entries())) {
      meta.cleanup(true);
      try {
        if (!clientRes.writableEnded && !clientRes.destroyed) clientRes.end();
      } catch {
        // ignore
      }
    }
  });

  return { server, game, broadcast, broadcastJingle, getLanIps };
}

if (require.main === module) {
  const { server, game, getLanIps } = createAppServer();
  server.listen(PORT, HOST, () => {
    const lanIps = getLanIps();
    const primaryUrl = lanIps.length > 0
      ? `http://${lanIps[0].address}:${PORT}`
      : `http://localhost:${PORT}`;

    console.log('');
    console.log('╔══════════════════════════════════════════════════╗');
    console.log('║           🎲  DILEMME PARTY — EN LIGNE           ║');
    console.log('╠══════════════════════════════════════════════════╣');
    console.log(`║  Code PIN Hôte : ${game.state.hostPin}                            ║`);
    console.log(`║  Dilemmes      : ${String(game.dilemmas.length).padEnd(3)} prêts (hors-ligne)        ║`);
    console.log('╠══════════════════════════════════════════════════╣');
    console.log(`║  Joueurs (QR)  : ${primaryUrl.padEnd(31)} ║`);
    console.log(`║  Hôte + Joueur : ${(primaryUrl + '/host').padEnd(31)} ║`);
    console.log(`║  Écran géant   : ${(primaryUrl + '/tv').padEnd(31)} ║`);
    if (lanIps.length > 1) {
      console.log('╠──────────────────────────────────────────────────╣');
      console.log('║  Autres adresses détectées :                     ║');
      for (const ip of lanIps.slice(1, 5)) {
        const u = `http://${ip.address}:${PORT}`;
        console.log(`║   • ${u.padEnd(44)} ║`);
      }
    }
    console.log('╚══════════════════════════════════════════════════╝');
    console.log('');
  });
}

module.exports = { createAppServer, getLanIps };
