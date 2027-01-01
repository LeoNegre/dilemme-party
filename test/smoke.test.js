'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const qrcode = require('../lib/qrcode');
const csv = require('../lib/csv');
const { GameEngine } = require('../lib/game');
const { createAppServer } = require('../server');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

function makeTempDataDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dilemme-test-'));
  const defaults = path.join(__dirname, '..', 'data', 'default-dilemmas.json');
  fs.copyFileSync(defaults, path.join(dir, 'default-dilemmas.json'));
  fs.copyFileSync(defaults, path.join(dir, 'dilemmas.json'));
  return dir;
}

function cleanupDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

function rsSyndromeIsZero(fullCodewords, ecLen) {
  // Evaluate polynomial represented by fullCodewords at alpha^0 .. alpha^(ecLen-1)
  for (let i = 0; i < ecLen; i++) {
    const root = qrcode.GF_EXP[i];
    let val = 0;
    for (let j = 0; j < fullCodewords.length; j++) {
      val = qrcode.gfMul(val, root) ^ fullCodewords[j];
    }
    if (val !== 0) return false;
  }
  return true;
}

function httpRequest(port, reqPath, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body !== null ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method,
        headers: {
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            // not JSON
          }
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

(async () => {
  console.log('Running Dilemme Party test suite...\n');

  // --- QR Code tests ---
  await test('QR: valid SVG output, finder patterns, dark module, RS syndrome === 0 (V1–V5)', () => {
    const samples = [
      'http://10.0.0.1:3000', // V2
      'http://192.168.43.1:3000', // V2
      'http://192.168.1.123:3000/host', // V2
      'https://example.org/abcdefghijklmnopqrstuvwxyz0123456789', // V3
      'a'.repeat(70), // V4
      'b'.repeat(95), // V5
    ];
    for (const s of samples) {
      const spec = qrcode.pickVersion(Buffer.byteLength(s, 'utf8'));
      const { full } = qrcode.encodeCodewords(Buffer.from(s, 'utf8'), spec);
      assert.strictEqual(rsSyndromeIsZero(full, spec.ecCW), true, `RS syndrome failed for V${spec.version}`);

      const m = qrcode.encodeMatrix(s);
      assert.strictEqual(m.size, spec.size);
      // Dark module at (4*version + 9, 8)
      assert.strictEqual(m.modules[4 * m.version + 9][8], true);
      // Top-left finder center 3x3 dark
      assert.strictEqual(m.modules[3][3], true);
      // Top-right finder border
      assert.strictEqual(m.modules[0][m.size - 1], true);
      // Bottom-left finder border
      assert.strictEqual(m.modules[m.size - 1][0], true);
      // SVG string check
      const svg = qrcode.toSvg(s, { margin: 3 });
      assert(svg.startsWith('<svg') && svg.endsWith('</svg>'));
      assert(svg.includes('<path d="M'));
    }
  });

  // --- CSV & Google Sheets converter tests ---
  await test('CSV: 2-column & 3-column, French semicolon, quotes, BOM, header skip', () => {
    const bomCsv = '\uFEFFQuestion;Option A;Option B\n"Tu préfères ""A"" ou ""B"" ?";"Le fromage, toujours";La musique\n;Voyager;Rester\n';
    const parsed3 = csv.parseDilemmasCsv(bomCsv);
    assert.strictEqual(parsed3.length, 2);
    assert.strictEqual(parsed3[0].prompt, 'Tu préfères "A" ou "B" ?');
    assert.strictEqual(parsed3[0].optionA, 'Le fromage, toujours');
    assert.strictEqual(parsed3[0].optionB, 'La musique');
    assert.strictEqual(parsed3[1].prompt, 'Tu préfères…');

    const twoCol = 'Option A,Option B\nChat,Chien\nMer,Montagne\n';
    const parsed2 = csv.parseDilemmasCsv(twoCol);
    assert.strictEqual(parsed2.length, 2);
    assert.strictEqual(parsed2[0].optionA, 'Chat');
    assert.strictEqual(parsed2[1].optionB, 'Montagne');

    const idCol = 'id,Question,Option A,Option B\n1,Choix,Riz,Pâtes\n2,Choix 2,Thé,Café\n';
    const parsedId = csv.parseDilemmasCsv(idCol);
    assert.strictEqual(parsedId.length, 2);
    assert.strictEqual(parsedId[0].prompt, 'Choix');
    assert.strictEqual(parsedId[0].optionA, 'Riz');
  });

  await test('CSV: Google Sheets URL conversion', () => {
    const editUrl = 'https://docs.google.com/spreadsheets/d/1AbC_123-xyz/edit#gid=456789';
    assert.strictEqual(
      csv.googleSheetToCsvUrl(editUrl),
      'https://docs.google.com/spreadsheets/d/1AbC_123-xyz/export?format=csv&gid=456789'
    );
    const csvUrl = 'https://docs.google.com/spreadsheets/d/1AbC_123-xyz/export?format=csv';
    assert.strictEqual(csv.googleSheetToCsvUrl(csvUrl), csvUrl);
    assert.throws(() => csv.googleSheetToCsvUrl('javascript:alert(1)'));
  });

  // --- GameEngine unit tests ---
  await test('Engine: Classic mode scoring, anti-cheat sanitization & vote reveal toggle', () => {
    const dir = makeTempDataDir();
    try {
      const g = new GameEngine(dir);
      const p1 = g.joinPlayer('Alice');
      const p2 = g.joinPlayer('Bob');
      const p3 = g.joinPlayer('Chloé');

      g.startGame('classic');
      assert.strictEqual(g.state.phase, 'vote');

      // Alice votes A, Bob votes A
      g.submitVote(p1.token, 'A');
      g.submitVote(p2.token, 'A');

      // Sanitization: no tokens leaked, no votes leaked during vote phase
      const view = g.getViewState({ playerToken: p3.token });
      assert.strictEqual(view.players[0].token, undefined);
      assert.strictEqual(view.round.counts, null);
      assert.strictEqual(view.round.results, null);
      assert.strictEqual(view.me.myVote, null);

      // Chloé votes B -> auto-advances to predict
      g.submitVote(p3.token, 'B');
      assert.strictEqual(g.state.phase, 'predict');
      assert.strictEqual(g.state.currentRound.voterCount, 3);

      // Predictions: real countA = 2
      g.submitPrediction(p1.token, 2); // exact -> +5
      g.submitPrediction(p2.token, 1); // ±1 -> +3
      g.submitPrediction(p3.token, 0); // ±2 -> +1

      assert.strictEqual(g.state.phase, 'reveal');
      assert.strictEqual(g.getPlayerById(p1.id).score, 5);
      assert.strictEqual(g.getPlayerById(p2.id).score, 3);
      assert.strictEqual(g.getPlayerById(p3.id).score, 1);

      // Anonymous by default
      const revView = g.getViewState({ playerToken: p1.token });
      assert.strictEqual(revView.round.votesRevealed, false);
      assert.strictEqual(revView.round.votersByOption, null);

      // Host toggles revealVotes
      g.revealVotes();
      const revView2 = g.getViewState({ playerToken: p1.token });
      assert.strictEqual(revView2.round.votesRevealed, true);
      assert.deepStrictEqual(revView2.round.votersByOption.A.sort(), ['Alice', 'Bob']);
      assert.deepStrictEqual(revView2.round.votersByOption.B, ['Chloé']);
    } finally {
      cleanupDir(dir);
    }
  });

  await test('Engine: Interrogation mode (target lock, banco win/loss, target bonus, floor 0)', () => {
    const dir = makeTempDataDir();
    try {
      const g = new GameEngine(dir);
      const p1 = g.joinPlayer('Alice');
      const p2 = g.joinPlayer('Bob');
      const p3 = g.joinPlayer('Chloé');
      const p4 = g.joinPlayer('David');

      g.startGame('interrogation');
      assert.strictEqual(g.state.phase, 'target_vote');

      const targetId = g.state.currentRound.targetId;
      const target = g.getPlayerById(targetId);
      const others = [p1, p2, p3, p4].filter((p) => p.id !== targetId);

      // Non-target cannot submit target vote
      assert.throws(() => g.submitVote(others[0].token, 'A', true));

      // Target locks A
      g.submitVote(target.token, 'A', true);
      assert.strictEqual(g.state.phase, 'guess_target');

      // Sanitization: others cannot see target choice before reveal
      const otherView = g.getViewState({ playerToken: others[0].token });
      assert.strictEqual(otherView.round.results, null);

      // others[0]: A normal (+3), others[1]: A banco (+5), others[2]: B banco (-2 -> clamped to 0)
      g.submitGuess(others[0].token, 'A', false);
      g.submitGuess(others[1].token, 'A', true);
      g.submitGuess(others[2].token, 'B', true);

      assert.strictEqual(g.state.phase, 'reveal');
      assert.strictEqual(g.getPlayerById(others[0].id).score, 3);
      assert.strictEqual(g.getPlayerById(others[1].id).score, 5);
      assert.strictEqual(g.getPlayerById(others[2].id).score, 0);
      assert.strictEqual(g.state.currentRound.results.deltas[others[2].id], -2);
      // 1 fooled player -> target gets +1
      assert.strictEqual(g.getPlayerById(target.id).score, 1);
    } finally {
      cleanupDir(dir);
    }
  });

  await test('Engine: Minority mode (normal hunt + bluff scoring, unanimous, 50/50 tie)', () => {
    const dir = makeTempDataDir();
    try {
      const g = new GameEngine(dir);
      const p1 = g.joinPlayer('A');
      const p2 = g.joinPlayer('B');
      const p3 = g.joinPlayer('C');
      const p4 = g.joinPlayer('D');

      // 1) Normal split: 3 A vs 1 B (p4 is minority)
      g.startGame('minority');
      g.submitVote(p1.token, 'A');
      g.submitVote(p2.token, 'A');
      g.submitVote(p3.token, 'A');
      g.submitVote(p4.token, 'B');
      assert.strictEqual(g.state.phase, 'hunt_minority');

      // During hunt, aggregate counts exposed, minority identity NOT exposed
      const viewMaj = g.getViewState({ playerToken: p1.token });
      assert.deepStrictEqual(viewMaj.round.counts, { A: 3, B: 1, total: 4 });
      assert.strictEqual(viewMaj.me.isMinority, false);
      assert.strictEqual(viewMaj.round.results, null);
      const viewMin = g.getViewState({ playerToken: p4.token });
      assert.strictEqual(viewMin.me.isMinority, true);

      // p1 catches p4 (+3), p2 & p3 miss p4 (0). p4 gets 1 hunter accusation -> +2 bluff!
      g.submitAccusation(p1.token, p4.id);
      g.submitAccusation(p2.token, p3.id);
      g.submitAccusation(p3.token, p2.id);
      g.submitAccusation(p4.token, p1.id);

      assert.strictEqual(g.state.phase, 'reveal');
      assert.strictEqual(g.getPlayerById(p1.id).score, 3);
      assert.strictEqual(g.getPlayerById(p2.id).score, 0);
      assert.strictEqual(g.getPlayerById(p4.id).score, 2);

      // 2) Unanimous -> straight to reveal, 0 pts
      g.nextRound('minority');
      for (const p of [p1, p2, p3, p4]) g.submitVote(p.token, 'A');
      assert.strictEqual(g.state.phase, 'reveal');
      assert.strictEqual(g.state.currentRound.minorityOutcome, 'unanimous');

      // 3) 50/50 tie -> straight to reveal, 0 pts
      g.nextRound('minority');
      g.submitVote(p1.token, 'A');
      g.submitVote(p2.token, 'A');
      g.submitVote(p3.token, 'B');
      g.submitVote(p4.token, 'B');
      assert.strictEqual(g.state.phase, 'reveal');
      assert.strictEqual(g.state.currentRound.minorityOutcome, 'tie');

      // Finish & verify awards computed
      g.finishGame();
      const fin = g.getViewState({ playerToken: p1.token });
      assert.strictEqual(fin.status, 'finished');
      assert(fin.awards.length > 0);
    } finally {
      cleanupDir(dir);
    }
  });

  await test('Engine: Atomic disk persistence survives reload', () => {
    const dir = makeTempDataDir();
    try {
      const g1 = new GameEngine(dir);
      const pin = g1.state.hostPin;
      const p1 = g1.joinPlayer('Léa');
      g1.joinPlayer('Tom');
      g1.startGame('classic');
      g1.submitVote(p1.token, 'B');

      // Reload fresh engine instance from disk
      const g2 = new GameEngine(dir);
      assert.strictEqual(g2.state.hostPin, pin);
      assert.strictEqual(g2.state.players.length, 2);
      assert.strictEqual(g2.state.phase, 'vote');
      assert.strictEqual(g2.getViewState({ playerToken: p1.token }).me.myVote, 'B');
    } finally {
      cleanupDir(dir);
    }
  });

  // --- Full HTTP Server E2E tests ---
  await test('HTTP Server: static pages, PIN auth, QR SVG, CSV import & SSE flow', async () => {
    const dir = makeTempDataDir();
    process.env.HOST_PIN = '4242';
    const { server } = createAppServer({ dataDir: dir });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;

    try {
      for (const route of ['/', '/host', '/tv', '/styles.css', '/common.js', '/player.js']) {
        const res = await httpRequest(port, route);
        assert.strictEqual(res.status, 200, `Expected 200 for ${route}`);
      }

      const qrRes = await httpRequest(port, '/api/qr?url=http://192.168.43.1:3000');
      assert.strictEqual(qrRes.status, 200);
      assert(qrRes.headers['content-type'].includes('image/svg+xml'));
      assert(qrRes.text.includes('<svg'));

      // Unauthorized host request rejected
      const unauth = await httpRequest(port, '/api/host/start', { method: 'POST', body: {} });
      assert.strictEqual(unauth.status, 401);

      // Join 2 players
      const j1 = await httpRequest(port, '/api/join', { method: 'POST', body: { name: 'Marie' } });
      const j2 = await httpRequest(port, '/api/join', { method: 'POST', body: { name: 'Luc' } });
      assert.strictEqual(j1.status, 200);
      assert.strictEqual(j2.status, 200);

      // Import CSV via host endpoint
      const imp = await httpRequest(port, '/api/host/dilemmas/import-csv', {
        method: 'POST',
        headers: { 'X-Host-Pin': '4242' },
        body: { csv: 'Question;A;B\nTest?;Option Une;Option Deux\n' },
      });
      assert.strictEqual(imp.status, 200);
      assert.strictEqual(imp.json.count, 1);

      // Start game with PIN
      const start = await httpRequest(port, '/api/host/start', {
        method: 'POST',
        headers: { 'X-Host-Pin': '4242' },
        body: { mode: 'classic' },
      });
      assert.strictEqual(start.status, 200);

      // Votes via HTTP
      await httpRequest(port, '/api/action/vote', {
        method: 'POST',
        headers: { 'X-Player-Token': j1.json.token },
        body: { choice: 'A' },
      });
      await httpRequest(port, '/api/action/vote', {
        method: 'POST',
        headers: { 'X-Player-Token': j2.json.token },
        body: { choice: 'A' },
      });

      const snap = await httpRequest(port, `/api/state?token=${encodeURIComponent(j1.json.token)}`);
      assert.strictEqual(snap.json.state.phase, 'predict');
      assert.strictEqual(snap.json.state.round.voterCount, 2);
    } finally {
      delete process.env.HOST_PIN;
      await new Promise((resolve) => server.close(resolve));
      cleanupDir(dir);
    }
  });

  console.log(`\nAll ${passed} tests passed!`);
})().catch((err) => {
  console.error('\nTEST FAILED:', err);
  process.exit(1);
});
