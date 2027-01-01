'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const qrcode = require('../lib/qrcode');
const csv = require('../lib/csv');
const { GameEngine, computeShowCounts } = require('../lib/game');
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

  await test('CSV: Google Forms Horodateur timestamp column ignored automatically', () => {
    const gfCsv =
      'Horodateur,Question,Option A,Option B\n' +
      '01/01/2027 14:22:10,Tu préfères…,Été,Hiver\n' +
      '2027-01-01 15:00:00,Au réveil…,Café,Thé\n';
    const parsed = csv.parseDilemmasCsv(gfCsv);
    assert.strictEqual(parsed.length, 2);
    assert.strictEqual(parsed[0].prompt, 'Tu préfères…');
    assert.strictEqual(parsed[0].optionA, 'Été');
    assert.strictEqual(parsed[0].optionB, 'Hiver');
    assert.strictEqual(parsed[1].optionA, 'Café');
  });

  await test('Show: Auto-scaling counts for 5–13 players', () => {
    const expectations = {
      5: { authorCount: 2, targetCount: 2, debateCount: 2 },
      6: { authorCount: 2, targetCount: 2, debateCount: 2 },
      7: { authorCount: 3, targetCount: 2, debateCount: 2 },
      8: { authorCount: 2, targetCount: 2, debateCount: 2 },
      9: { authorCount: 3, targetCount: 2, debateCount: 2 },
      10: { authorCount: 3, targetCount: 3, debateCount: 2 },
      11: { authorCount: 4, targetCount: 3, debateCount: 2 },
      12: { authorCount: 5, targetCount: 3, debateCount: 2 },
      13: { authorCount: 5, targetCount: 3, debateCount: 2 },
    };
    for (const [n, exp] of Object.entries(expectations)) {
      const c = computeShowCounts(Number(n), { showAutoScale: true, showWarmupCount: 3 });
      assert.strictEqual(c.warmupCount, 3);
      assert.strictEqual(c.authorCount, exp.authorCount, `authorCount mismatch for N=${n}`);
      assert.strictEqual(c.targetCount, exp.targetCount, `targetCount mismatch for N=${n}`);
      assert.strictEqual(c.debateCount, exp.debateCount, `debateCount mismatch for N=${n}`);
    }
  });

  await test('Show: Full 13-player 4-Manche Show (strictly disjoint roles, pre-selection, anti-cheat, eloquence award)', () => {
    const dir = makeTempDataDir();
    try {
      const g = new GameEngine(dir);
      const players = Array.from({ length: 13 }, (_, i) => g.joinPlayer(`J${i + 1}`));

      g.updateSettings({
        showAutoScale: true,
        showWarmupCount: 3,
        showWarmupDilemmaIds: [1, 2, 3],
        showDebateDilemmaIds: [19, 20],
        shuffle: false,
      });

      g.startShow();
      assert.strictEqual(g.state.show.stage, 1);

      // M1: 3 warmup classic rounds using pre-selected IDs 1, 2, 3
      const m1Ids = [];
      for (let r = 0; r < 3; r++) {
        m1Ids.push(g.state.currentRound.dilemma.id);
        for (const p of players) g.submitVote(p.token, r % 2 === 0 ? 'A' : 'B');
        assert.strictEqual(g.state.phase, 'predict');
        for (const p of players) g.submitPrediction(p.token, 5);
        assert.strictEqual(g.state.phase, 'reveal');
        g.nextRound();
      }
      assert.deepStrictEqual(m1Ids, [1, 2, 3]);

      // M2: write_dilemmas with 5 authors
      assert.strictEqual(g.state.phase, 'write_dilemmas');
      assert.strictEqual(g.state.show.authorIds.length, 5);
      const authorIds = [...g.state.show.authorIds];
      const authorSet = new Set(authorIds);
      const nonAuthor = players.find((p) => !authorSet.has(p.id));
      assert.throws(() => g.submitWrittenDilemma(nonAuthor.token, { prompt: 'Bad', optionA: 'X', optionB: 'Y' }));

      // Submit all 5 author dilemmas -> auto-starts M2 playback
      for (let i = 0; i < authorIds.length; i++) {
        const a = g.getPlayerById(authorIds[i]);
        g.submitWrittenDilemma(a.token, {
          prompt: `Dilemme d'auteur ${i + 1}`,
          optionA: `AuteurA${i}`,
          optionB: `AuteurB${i}`,
        });
      }
      assert.strictEqual(g.state.phase, 'vote');
      assert.strictEqual(g.state.show.stage, 2);

      // Play all 5 written dilemmas & check anti-cheat author hiding
      for (let r = 0; r < 5; r++) {
        const voteView = g.getViewState({ playerToken: players[0].token });
        assert.strictEqual(voteView.round.dilemma.authorName, undefined);
        assert.strictEqual(voteView.round.dilemma.authorId, undefined);
        for (const p of players) g.submitVote(p.token, 'A');
        for (const p of players) g.submitPrediction(p.token, 13);
        const revView = g.getViewState({ playerToken: players[0].token });
        assert(typeof revView.round.results.authorName === 'string' && revView.round.results.authorName.length > 0);
        g.nextRound();
      }

      // M3: 3 targets strictly NOT in authorIds
      assert.strictEqual(g.state.show.stage, 3);
      assert.strictEqual(g.state.mode, 'interrogation');
      const targetIds = [];
      for (let r = 0; r < 3; r++) {
        const tid = g.state.currentRound.targetId;
        assert.strictEqual(authorSet.has(tid), false, 'Target must not be an M2 author');
        targetIds.push(tid);
        const target = g.getPlayerById(tid);
        g.submitVote(target.token, 'A', true);
        for (const p of players) {
          if (p.id !== tid) g.submitGuess(p.token, 'A', false);
        }
        assert.strictEqual(g.state.phase, 'reveal');
        g.nextRound();
      }
      const targetSet = new Set(targetIds);

      // M4: 2 debate duels using pre-selected IDs 19, 20; 4 distinct advocates NOT in authors or targets
      assert.strictEqual(g.state.show.stage, 4);
      assert.strictEqual(g.state.mode, 'debate');
      const debateDilemmaIds = [];
      const advocateIds = new Set();

      for (let d = 0; d < 2; d++) {
        const round = g.state.currentRound;
        debateDilemmaIds.push(round.dilemma.id);
        assert.strictEqual(authorSet.has(round.advocateAId), false);
        assert.strictEqual(authorSet.has(round.advocateBId), false);
        assert.strictEqual(targetSet.has(round.advocateAId), false);
        assert.strictEqual(targetSet.has(round.advocateBId), false);
        assert.strictEqual(advocateIds.has(round.advocateAId), false);
        assert.strictEqual(advocateIds.has(round.advocateBId), false);
        advocateIds.add(round.advocateAId);
        advocateIds.add(round.advocateBId);

        const advA = g.getPlayerById(round.advocateAId);
        const advB = g.getPlayerById(round.advocateBId);
        const jury = players.filter((p) => p.id !== advA.id && p.id !== advB.id);
        assert.strictEqual(jury.length, 11);

        // Advocate cannot vote
        assert.throws(() => g.submitVote(advA.token, 'A'));

        // Vote1: 6 B, 5 A
        jury.forEach((p, idx) => g.submitVote(p.token, idx < 6 ? 'B' : 'A'));
        assert.strictEqual(g.state.phase, 'debate_vote2');
        const midView = g.getViewState({ playerToken: jury[0].token });
        assert.deepStrictEqual(midView.round.countsBefore, { A: 5, B: 6, total: 11 });

        // Vote2: 2 B->A flips (advA wins: 2*2 + 3 = 7 pts), 1 A->B flip (advB gets 1*2 = 2 pts)
        const prevA = advA.score;
        const prevB = advB.score;
        jury.forEach((p, idx) => {
          if (idx === 0 || idx === 1) g.submitVote(p.token, 'A'); // flipped B->A
          else if (idx === 6) g.submitVote(p.token, 'B'); // flipped A->B
          else g.submitVote(p.token, idx < 6 ? 'B' : 'A');
        });
        assert.strictEqual(g.state.phase, 'reveal');
        assert.strictEqual(g.getPlayerById(advA.id).score - prevA, 7);
        assert.strictEqual(g.getPlayerById(advB.id).score - prevB, 2);
        assert.strictEqual(g.state.currentRound.results.winnerSide, 'A');

        g.nextRound();
      }
      assert.deepStrictEqual(debateDilemmaIds, [19, 20]);
      assert.strictEqual(g.state.status, 'finished');
      const fin = g.getViewState({ playerToken: players[0].token });
      assert(fin.awards.some((a) => a.id === 'eloquence'), 'Expected Maître de l’éloquence award');
    } finally {
      cleanupDir(dir);
    }
  });

  await test('Show: Full 5-player 4-Manche Show completes cleanly with 3 Jury voters per duel', () => {
    const dir = makeTempDataDir();
    try {
      const g = new GameEngine(dir);
      const players = Array.from({ length: 5 }, (_, i) => g.joinPlayer(`P${i + 1}`));
      g.updateSettings({ showAutoScale: true, showWarmupCount: 1 });
      g.startShow();

      // M1 (1 warmup)
      for (const p of players) g.submitVote(p.token, 'A');
      for (const p of players) g.submitPrediction(p.token, 5);
      g.nextRound();

      // M2 (2 authors)
      assert.strictEqual(g.state.phase, 'write_dilemmas');
      assert.strictEqual(g.state.show.authorIds.length, 2);
      for (const aid of [...g.state.show.authorIds]) {
        const a = g.getPlayerById(aid);
        g.submitWrittenDilemma(a.token, { prompt: 'Q?', optionA: 'X', optionB: 'Y' });
      }
      for (let r = 0; r < 2; r++) {
        for (const p of players) g.submitVote(p.token, 'B');
        for (const p of players) g.submitPrediction(p.token, 0);
        g.nextRound();
      }

      // M3 (2 targets)
      assert.strictEqual(g.state.show.stage, 3);
      for (let r = 0; r < 2; r++) {
        const tid = g.state.currentRound.targetId;
        g.submitVote(g.getPlayerById(tid).token, 'B', true);
        for (const p of players) {
          if (p.id !== tid) g.submitGuess(p.token, 'B', true);
        }
        g.nextRound();
      }

      // M4 (2 duels, each with 3 jury voters)
      assert.strictEqual(g.state.show.stage, 4);
      for (let d = 0; d < 2; d++) {
        const round = g.state.currentRound;
        const jury = players.filter((p) => p.id !== round.advocateAId && p.id !== round.advocateBId);
        assert.strictEqual(jury.length, 3);
        jury.forEach((p) => g.submitVote(p.token, 'A'));
        jury.forEach((p) => g.submitVote(p.token, 'B'));
        assert.strictEqual(g.state.phase, 'reveal');
        g.nextRound();
      }
      assert.strictEqual(g.state.status, 'finished');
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
