'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MODES = ['classic', 'interrogation', 'minority', 'debate'];
const JINGLE_NAMES = ['drumroll', 'applause', 'gong', 'win', 'lose', 'fanfare', 'start'];
const DEFAULT_SHEET_URL =
  'https://docs.google.com/spreadsheets/d/11pEegbjttm2AitqTTky2ny3uc-mODnawjcZDCtcnHvE/edit';
const MIX_SEQUENCE = [
  'classic',
  'classic',
  'interrogation',
  'interrogation',
  'minority',
  'minority',
  'debate',
];

const STAGE_TITLES = {
  1: 'Échauffement',
  2: 'Vos Dilemmes',
  3: 'La Cible',
  4: 'Duels d’Influence',
};

const DEFAULT_SETTINGS = {
  totalRounds: 10,
  shuffle: true,
  modePlan: 'mix', // 'mix' | 'classic' | 'interrogation' | 'minority' | 'debate'
  classicExact: 5,
  classicOff1: 3,
  classicOff2: 1,
  interrogationCorrect: 3,
  interrogationBancoWin: 5,
  interrogationBancoLoss: -2,
  interrogationTargetPerFooled: 1,
  interrogationTargetMax: 5,
  minorityHunterCorrect: 3,
  minorityBluffZero: 4,
  minorityBluffOne: 2,
  debatePerFlip: 2,
  debateWinBonus: 3,
  debateMaxPoints: 8,
  showAutoScale: true,
  showWarmupCount: 3,
  showAuthorCount: 5,
  showTargetCount: 3,
  showDebateCount: 2,
  showWarmupDilemmaIds: [1, 2, 3],
  showTargetDilemmaIds: [4, 5, 6],
  showDebateDilemmaIds: [7, 8],
};

function computeShowCounts(playerCount, settings = {}) {
  const n = Math.max(0, Number(playerCount) || 0);
  const warmupCount = clampInt(settings.showWarmupCount, DEFAULT_SETTINGS.showWarmupCount, 0, 10);

  if (settings.showAutoScale === false) {
    return {
      warmupCount,
      authorCount: Math.min(n, clampInt(settings.showAuthorCount, DEFAULT_SETTINGS.showAuthorCount, 0, 15)),
      targetCount: n >= 2 ? Math.min(n, clampInt(settings.showTargetCount, DEFAULT_SETTINGS.showTargetCount, 0, 15)) : 0,
      debateCount: n >= 3 ? clampInt(settings.showDebateCount, DEFAULT_SETTINGS.showDebateCount, 0, 10) : 0,
    };
  }

  let authorCount;
  let targetCount;
  let debateCount;

  if (n >= 12) {
    authorCount = 5; targetCount = 3; debateCount = 2;
  } else if (n === 11) {
    authorCount = 4; targetCount = 3; debateCount = 2;
  } else if (n === 10) {
    authorCount = 3; targetCount = 3; debateCount = 2;
  } else if (n === 9) {
    authorCount = 3; targetCount = 2; debateCount = 2;
  } else if (n === 8) {
    authorCount = 2; targetCount = 2; debateCount = 2;
  } else if (n === 7) {
    authorCount = 3; targetCount = 2; debateCount = 2;
  } else if (n === 6) {
    authorCount = 2; targetCount = 2; debateCount = 2;
  } else if (n === 5) {
    authorCount = 2; targetCount = 2; debateCount = 2;
  } else {
    authorCount = Math.min(2, n);
    targetCount = n >= 2 ? Math.min(2, n) : 0;
    debateCount = n >= 3 ? 1 : 0;
  }

  return { warmupCount, authorCount, targetCount, debateCount };
}

function generatePin() {
  if (process.env.HOST_PIN && /^\d{4}$/.test(process.env.HOST_PIN.trim())) {
    return process.env.HOST_PIN.trim();
  }
  return String(crypto.randomInt(1000, 10000));
}

function generateId(prefix = 'p') {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function generateToken() {
  return crypto.randomBytes(18).toString('hex');
}

function atomicWriteJson(filePath, data) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function shuffleArray(arr) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

function createEmptyStats() {
  return {
    classicRounds: 0,
    classicTotalError: 0,
    classicExactCount: 0,
    classicPoints: 0,
    interrogationGuesses: 0,
    interrogationCorrect: 0,
    interrogationBancoWins: 0,
    interrogationTargetRounds: 0,
    interrogationFooled: 0,
    minorityRoundsAsMinority: 0,
    minorityZeroAccusations: 0,
    minorityBluffPoints: 0,
    minorityRoundsAsHunter: 0,
    minorityHunterHits: 0,
    timesInMinority: 0,
    totalMajorityVotes: 0,
    debateAdvocateRounds: 0,
    debateFlipsWon: 0,
    debateWins: 0,
  };
}

function createFreshState(hostPin, existingSettings = null) {
  return {
    hostPin: hostPin || generatePin(),
    status: 'lobby', // 'lobby' | 'playing' | 'finished'
    phase: 'lobby', // 'lobby' | 'write_dilemmas' | 'vote' | 'predict' | 'target_vote' | 'guess_target' | 'hunt_minority' | 'debate_vote1' | 'debate_vote2' | 'reveal' | 'finished'
    mode: 'classic',
    nextModeOverride: null,
    roundIndex: 0, // 1-based while playing
    settings: { ...DEFAULT_SETTINGS, ...(existingSettings || {}) },
    players: [],
    deckIds: [],
    targetHistory: [],
    show: null,
    currentRound: null,
    history: [],
    lastSheetUrl: DEFAULT_SHEET_URL,
    lastDilemmasSource: 'default',
    lastDilemmasUpdatedAt: null,
    revision: 1,
  };
}

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

class GameEngine {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.dilemmasPath = path.join(dataDir, 'dilemmas.json');
    this.defaultDilemmasPath = path.join(dataDir, 'default-dilemmas.json');
    this.statePath = path.join(dataDir, 'state.json');

    this.dilemmas = this._loadDilemmas();
    this.state = this._loadState();

    // Runtime-only connection tracking (playerId -> active SSE count).
    this.connectionCounts = new Map();
    // Runtime-only ephemeral host jingle (not persisted to disk).
    this.lastJingle = null;

    // Ensure state.json exists immediately so restarts preserve the generated PIN.
    this.save();
  }

  triggerJingle(name) {
    const clean = typeof name === 'string' ? name.trim() : '';
    if (!JINGLE_NAMES.includes(clean)) {
      throw new Error(`Jingle invalide. Valeurs autorisées : ${JINGLE_NAMES.join(', ')}.`);
    }
    const ts = Date.now();
    const jingle = {
      id: `${ts}_${Math.random().toString(36).slice(2, 6)}`,
      name: clean,
      ts,
    };
    this.lastJingle = jingle;
    return jingle;
  }

  getRecentJingle(now = Date.now()) {
    if (!this.lastJingle) return null;
    if (now - this.lastJingle.ts > 8000) return null;
    return this.lastJingle;
  }

  _loadDilemmas() {
    for (const p of [this.dilemmasPath, this.defaultDilemmasPath]) {
      if (fs.existsSync(p)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
          if (Array.isArray(parsed) && parsed.length > 0) {
            return parsed.map((d, idx) => ({
              id: Number.isInteger(d.id) ? d.id : idx + 1,
              prompt: String(d.prompt || 'Tu préfères…').trim(),
              optionA: String(d.optionA || '').trim(),
              optionB: String(d.optionB || '').trim(),
            })).filter((d) => d.optionA && d.optionB);
          }
        } catch {
          // Fall through to backup/default.
        }
      }
    }
    return [
      {
        id: 1,
        prompt: 'Pour le reste de ta vie, tu préfères…',
        optionA: 'Ne plus jamais manger de fromage',
        optionB: 'Ne plus jamais écouter de musique',
      },
    ];
  }

  _loadState() {
    if (fs.existsSync(this.statePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.statePath, 'utf8'));
        if (parsed && typeof parsed === 'object' && Array.isArray(parsed.players)) {
          const base = createFreshState(parsed.hostPin, parsed.settings);
          const merged = {
            ...base,
            ...parsed,
            settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) },
            players: parsed.players.map((p) => ({
              ...p,
              connected: false,
              stats: { ...createEmptyStats(), ...(p.stats || {}) },
            })),
          };
          if (!merged.lastSheetUrl) {
            merged.lastSheetUrl = DEFAULT_SHEET_URL;
          }
          if (process.env.HOST_PIN && /^\d{4}$/.test(process.env.HOST_PIN.trim())) {
            merged.hostPin = process.env.HOST_PIN.trim();
          }
          return merged;
        }
      } catch {
        // Corrupt state file — start clean.
      }
    }
    return createFreshState(generatePin());
  }

  save() {
    this.state.revision = (this.state.revision || 0) + 1;
    atomicWriteJson(this.statePath, this.state);
  }

  saveDilemmas(dilemmas, source = 'custom', sheetUrl = '') {
    const clean = dilemmas
      .map((d, idx) => ({
        id: idx + 1,
        prompt: String(d.prompt || 'Tu préfères…').trim(),
        optionA: String(d.optionA || '').trim(),
        optionB: String(d.optionB || '').trim(),
      }))
      .filter((d) => d.optionA && d.optionB);

    if (clean.length === 0) {
      throw new Error('La liste de dilemmes ne peut pas être vide.');
    }

    this.dilemmas = clean;
    atomicWriteJson(this.dilemmasPath, this.dilemmas);

    this.state.lastDilemmasSource = source;
    this.state.lastDilemmasUpdatedAt = new Date().toISOString();
    if (sheetUrl) this.state.lastSheetUrl = sheetUrl;

    // Keep totalRounds within bounds if in lobby.
    if (this.state.status === 'lobby') {
      this.state.deckIds = [];
    }
    this.save();
    return this.dilemmas.length;
  }

  restoreDefaultDilemmas() {
    if (!fs.existsSync(this.defaultDilemmasPath)) {
      throw new Error('Fichier de dilemmes par défaut introuvable.');
    }
    const defaults = JSON.parse(fs.readFileSync(this.defaultDilemmasPath, 'utf8'));
    return this.saveDilemmas(defaults, 'default');
  }

  addDilemma({ prompt, optionA, optionB }) {
    const a = String(optionA || '').trim();
    const b = String(optionB || '').trim();
    const q = String(prompt || '').trim() || 'Tu préfères…';
    if (!a || !b) {
      throw new Error("Les options A et B sont obligatoires.");
    }
    const nextId = this.dilemmas.reduce((m, d) => Math.max(m, d.id || 0), 0) + 1;
    const item = { id: nextId, prompt: q, optionA: a, optionB: b };
    this.dilemmas.push(item);
    atomicWriteJson(this.dilemmasPath, this.dilemmas);
    this.state.lastDilemmasUpdatedAt = new Date().toISOString();
    this.state.lastDilemmasSource = 'custom';
    if (this.state.status === 'playing' && !this.state.deckIds.includes(item.id)) {
      this.state.deckIds.push(item.id);
    }
    this.save();
    return item;
  }

  getPlayerByToken(token) {
    if (!token) return null;
    return this.state.players.find((p) => p.token === token) || null;
  }

  getPlayerById(id) {
    if (!id) return null;
    return this.state.players.find((p) => p.id === id) || null;
  }

  setPlayerConnection(playerId, delta) {
    const player = this.getPlayerById(playerId);
    if (!player) return false;
    const prevCount = this.connectionCounts.get(playerId) || 0;
    const nextCount = Math.max(0, prevCount + delta);
    if (nextCount === 0) {
      this.connectionCounts.delete(playerId);
    } else {
      this.connectionCounts.set(playerId, nextCount);
    }
    const isNowConnected = nextCount > 0;
    if (player.connected !== isNowConnected) {
      player.connected = isNowConnected;
      return true;
    }
    return false;
  }

  verifyHostPin(pin) {
    return typeof pin === 'string' && pin.trim() === this.state.hostPin;
  }

  joinPlayer(rawName, existingToken) {
    const name = String(rawName || '').trim().replace(/\s+/g, ' ').slice(0, 28);
    if (name.length < 1) {
      throw new Error('Entrez un pseudo ou nom d’équipe.');
    }

    if (existingToken) {
      const existing = this.getPlayerByToken(existingToken);
      if (existing) {
        const dup = this.state.players.find(
          (p) => p.id !== existing.id && p.name.toLowerCase() === name.toLowerCase()
        );
        if (dup) {
          throw new Error(`Le pseudo « ${name} » est déjà pris.`);
        }
        if (existing.name !== name) {
          existing.name = name;
          this.save();
        }
        return existing;
      }
    }

    // Prevent exact case-insensitive duplicate names among active players.
    const dup = this.state.players.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (dup) {
      throw new Error(`Le pseudo « ${name} » est déjà pris.`);
    }

    const player = {
      id: generateId('p'),
      name,
      token: generateToken(),
      score: 0,
      connected: false,
      joinedAt: Date.now(),
      stats: createEmptyStats(),
    };

    this.state.players.push(player);
    this.save();
    return player;
  }

  kickPlayer(playerId) {
    const idx = this.state.players.findIndex((p) => p.id === playerId);
    if (idx === -1) {
      throw new Error('Joueur introuvable.');
    }
    const [removed] = this.state.players.splice(idx, 1);
    this.connectionCounts.delete(removed.id);
    this.state.targetHistory = this.state.targetHistory.filter((id) => id !== removed.id);

    if (this.state.show) {
      const sh = this.state.show;
      sh.authorIds = sh.authorIds.filter((id) => id !== removed.id);
      if (sh.writtenDilemmas) delete sh.writtenDilemmas[removed.id];
      sh.targetQueue = sh.targetQueue.filter((id) => id !== removed.id);
      sh.usedTargetIds = (sh.usedTargetIds || []).filter((id) => id !== removed.id);
      sh.usedDebateAdvocateIds = (sh.usedDebateAdvocateIds || []).filter((id) => id !== removed.id);

      if (sh.stage === 3) {
        sh.stageTotal = sh.stageSubIndex + sh.targetQueue.length;
        sh.targetTotalPlayed = sh.stageTotal;
      }

      if (this.state.phase === 'write_dilemmas') {
        if (sh.authorIds.length === 0) {
          if (this.state.players.length > 0) {
            sh.authorIds = shuffleArray(this.state.players.map((p) => p.id)).slice(
              0,
              Math.min(sh.authorCount, this.state.players.length)
            );
            sh.stageTotal = sh.authorIds.length;
          } else {
            this.finishGame();
            return removed;
          }
        } else {
          sh.stageTotal = sh.authorIds.length;
          if (sh.authorIds.every((id) => Boolean(sh.writtenDilemmas[id]))) {
            this._startStage2Playback();
          }
        }
      }
    }

    if (this.state.players.length === 0 && this.state.status === 'playing') {
      this.finishGame();
      return removed;
    }

    if (this.state.currentRound) {
      const round = this.state.currentRound;
      delete round.votes[removed.id];
      if (round.votesBefore) delete round.votesBefore[removed.id];
      delete round.predictions[removed.id];
      delete round.guesses[removed.id];
      delete round.accusations[removed.id];
      // Clear any accusations pointing to the kicked player
      for (const [accuserId, targetAccusedId] of Object.entries(round.accusations)) {
        if (targetAccusedId === removed.id) {
          delete round.accusations[accuserId];
        }
      }

      if (round.mode === 'interrogation' && round.targetId === removed.id && round.phase !== 'reveal') {
        if (this.state.players.length >= 2) {
          const sh = this.state.show;
          let newTargetId = null;
          if (sh && sh.active) {
            const picked = this._pickLeastUsedPlayers(1, sh.targetQueue || []);
            if (picked.length > 0) {
              newTargetId = picked[0];
            } else if (sh.targetQueue && sh.targetQueue.length > 0) {
              newTargetId = sh.targetQueue.shift();
              if (sh.stage === 3) {
                sh.stageTotal = sh.stageSubIndex + sh.targetQueue.length;
                sh.targetTotalPlayed = sh.stageTotal;
              }
            } else {
              newTargetId = this._pickTargetPlayerId();
            }
            if (newTargetId && !sh.usedTargetIds.includes(newTargetId)) {
              sh.usedTargetIds.push(newTargetId);
            }
            if (newTargetId && !this.state.targetHistory.includes(newTargetId)) {
              this.state.targetHistory.push(newTargetId);
            }
          } else {
            newTargetId = this._pickTargetPlayerId();
          }
          round.targetId = newTargetId;
          round.phase = 'target_vote';
          round.targetVoteLocked = false;
          round.votes = {};
          round.guesses = {};
          this.state.phase = 'target_vote';
        } else {
          round.mode = 'classic';
          this.state.mode = 'classic';
          round.phase = 'vote';
          this.state.phase = 'vote';
          round.votes = {};
          round.predictions = {};
        }
      } else if (
        round.mode === 'debate' &&
        (round.advocateAId === removed.id || round.advocateBId === removed.id) &&
        round.phase !== 'reveal'
      ) {
        const sh = this.state.show;
        const survivingAdv =
          round.advocateAId === removed.id ? round.advocateBId : round.advocateAId;
        if (sh && sh.active && survivingAdv) {
          const lastIdx = sh.usedDebateAdvocateIds.lastIndexOf(survivingAdv);
          if (lastIdx !== -1) sh.usedDebateAdvocateIds.splice(lastIdx, 1);
        }
        if (this.state.players.length >= 3) {
          const [advA, advB] = this._pickAdvocates();
          round.advocateAId = advA;
          round.advocateBId = advB;
          if (sh && sh.active) {
            if (advA) sh.usedDebateAdvocateIds.push(advA);
            if (advB) sh.usedDebateAdvocateIds.push(advB);
          }
          round.votesBefore = {};
          round.votes = {};
          round.countsBefore = null;
          round.phase = 'debate_vote1';
          this.state.phase = 'debate_vote1';
        } else {
          round.mode = 'classic';
          this.state.mode = 'classic';
          round.phase = 'vote';
          this.state.phase = 'vote';
          round.votes = {};
          round.predictions = {};
        }
      } else if (round.mode === 'classic' && round.phase === 'predict') {
        const counts = this._countVotes(round);
        round.counts = counts;
        round.voterCount = counts.total;
        for (const pid of Object.keys(round.predictions)) {
          if (round.predictions[pid] > counts.total) {
            round.predictions[pid] = counts.total;
          }
        }
        this._checkAutoAdvance();
      } else if (round.mode === 'minority' && round.phase === 'hunt_minority') {
        const counts = this._countVotes(round);
        round.counts = counts;
        round.voterCount = counts.total;
        if (counts.A === 0 || counts.B === 0) {
          round.minorityOutcome = 'unanimous';
          round.minorityChoice = null;
          this._scoreAndReveal();
        } else if (counts.A === counts.B) {
          round.minorityOutcome = 'tie';
          round.minorityChoice = null;
          this._scoreAndReveal();
        } else {
          round.minorityChoice = counts.A < counts.B ? 'A' : 'B';
          this._checkAutoAdvance();
        }
      } else {
        this._checkAutoAdvance();
      }
    }

    this.save();
    return removed;
  }

  updateSettings(patch) {
    const s = this.state.settings;
    if (patch.totalRounds !== undefined) {
      s.totalRounds = clampInt(patch.totalRounds, s.totalRounds, 1, 100);
    }
    if (typeof patch.shuffle === 'boolean') {
      s.shuffle = patch.shuffle;
    }
    if (['mix', ...MODES].includes(patch.modePlan)) {
      s.modePlan = patch.modePlan;
    }
    if (patch.classicExact !== undefined) {
      s.classicExact = clampInt(patch.classicExact, s.classicExact, 0, 50);
    }
    if (patch.classicOff1 !== undefined) {
      s.classicOff1 = clampInt(patch.classicOff1, s.classicOff1, 0, 50);
    }
    if (patch.classicOff2 !== undefined) {
      s.classicOff2 = clampInt(patch.classicOff2, s.classicOff2, 0, 50);
    }
    if (patch.interrogationCorrect !== undefined) {
      s.interrogationCorrect = clampInt(patch.interrogationCorrect, s.interrogationCorrect, 0, 50);
    }
    if (patch.interrogationBancoWin !== undefined) {
      s.interrogationBancoWin = clampInt(patch.interrogationBancoWin, s.interrogationBancoWin, 0, 50);
    }
    if (patch.interrogationBancoLoss !== undefined) {
      s.interrogationBancoLoss = clampInt(patch.interrogationBancoLoss, s.interrogationBancoLoss, -50, 0);
    }
    if (patch.interrogationTargetPerFooled !== undefined) {
      s.interrogationTargetPerFooled = clampInt(
        patch.interrogationTargetPerFooled,
        s.interrogationTargetPerFooled,
        0,
        20
      );
    }
    if (patch.interrogationTargetMax !== undefined) {
      s.interrogationTargetMax = clampInt(patch.interrogationTargetMax, s.interrogationTargetMax, 0, 50);
    }
    if (patch.minorityHunterCorrect !== undefined) {
      s.minorityHunterCorrect = clampInt(patch.minorityHunterCorrect, s.minorityHunterCorrect, 0, 50);
    }
    if (patch.minorityBluffZero !== undefined) {
      s.minorityBluffZero = clampInt(patch.minorityBluffZero, s.minorityBluffZero, 0, 50);
    }
    if (patch.minorityBluffOne !== undefined) {
      s.minorityBluffOne = clampInt(patch.minorityBluffOne, s.minorityBluffOne, 0, 50);
    }
    if (patch.debatePerFlip !== undefined) {
      s.debatePerFlip = clampInt(patch.debatePerFlip, s.debatePerFlip, 0, 20);
    }
    if (patch.debateWinBonus !== undefined) {
      s.debateWinBonus = clampInt(patch.debateWinBonus, s.debateWinBonus, 0, 30);
    }
    if (patch.debateMaxPoints !== undefined) {
      s.debateMaxPoints = clampInt(patch.debateMaxPoints, s.debateMaxPoints, 1, 50);
    }
    if (typeof patch.showAutoScale === 'boolean') {
      s.showAutoScale = patch.showAutoScale;
    }
    if (patch.showWarmupCount !== undefined) {
      s.showWarmupCount = clampInt(patch.showWarmupCount, s.showWarmupCount, 0, 10);
    }
    if (patch.showAuthorCount !== undefined) {
      s.showAuthorCount = clampInt(patch.showAuthorCount, s.showAuthorCount, 0, 15);
    }
    if (patch.showTargetCount !== undefined) {
      s.showTargetCount = clampInt(patch.showTargetCount, s.showTargetCount, 0, 15);
    }
    if (patch.showDebateCount !== undefined) {
      s.showDebateCount = clampInt(patch.showDebateCount, s.showDebateCount, 0, 10);
    }
    if (Array.isArray(patch.showWarmupDilemmaIds)) {
      const validIds = new Set(this.dilemmas.map((d) => d.id));
      s.showWarmupDilemmaIds = [...new Set(patch.showWarmupDilemmaIds.map(Number).filter((id) => validIds.has(id)))].slice(0, 10);
    }
    if (Array.isArray(patch.showTargetDilemmaIds)) {
      const validIds = new Set(this.dilemmas.map((d) => d.id));
      s.showTargetDilemmaIds = [...new Set(patch.showTargetDilemmaIds.map(Number).filter((id) => validIds.has(id)))].slice(0, 10);
    }
    if (Array.isArray(patch.showDebateDilemmaIds)) {
      const validIds = new Set(this.dilemmas.map((d) => d.id));
      s.showDebateDilemmaIds = [...new Set(patch.showDebateDilemmaIds.map(Number).filter((id) => validIds.has(id)))].slice(0, 10);
    }

    this.save();
    return s;
  }

  setNextMode(mode) {
    if (mode === null || mode === '' || mode === 'auto') {
      this.state.nextModeOverride = null;
    } else if (MODES.includes(mode)) {
      this.state.nextModeOverride = mode;
    } else {
      throw new Error('Mode de jeu invalide.');
    }
    this.save();
    return this.state.nextModeOverride;
  }

  _buildDeck(reservedIds = [], priorityIds = []) {
    const reserved = new Set(reservedIds);
    const validPriority = [];
    const seen = new Set();
    for (const id of priorityIds) {
      if (!seen.has(id) && !reserved.has(id) && this.dilemmas.some((d) => d.id === id)) {
        validPriority.push(id);
        seen.add(id);
      }
    }
    const rest = this.dilemmas
      .map((d) => d.id)
      .filter((id) => !seen.has(id) && !reserved.has(id));
    const orderedRest = this.state.settings.shuffle ? shuffleArray(rest) : rest;
    this.state.deckIds = [...validPriority, ...orderedRest];
  }

  _getNextDilemma() {
    if (!this.state.deckIds || this.state.deckIds.length === 0) {
      this._buildDeck();
    }
    const id = this.state.deckIds.shift();
    const found = this.dilemmas.find((d) => d.id === id);
    if (found) return found;
    return this.dilemmas[0];
  }

  _resolveNextMode(roundNumber) {
    const playerCount = this.state.players.length;
    let desired = this.state.nextModeOverride;
    this.state.nextModeOverride = null;

    if (!desired) {
      if (this.state.settings.modePlan === 'mix') {
        desired = MIX_SEQUENCE[(roundNumber - 1) % MIX_SEQUENCE.length];
      } else {
        desired = this.state.settings.modePlan;
      }
    }

    if (desired === 'interrogation' && playerCount < 2) {
      desired = 'classic';
    }
    if (desired === 'debate' && playerCount < 3) {
      desired = 'classic';
    }
    return desired;
  }

  _getRoleCounts() {
    const counts = new Map();
    for (const p of this.state.players) counts.set(p.id, 0);
    const sh = this.state.show;
    if (sh && sh.active) {
      for (const id of sh.authorIds || []) {
        if (counts.has(id)) counts.set(id, counts.get(id) + 1);
      }
      for (const id of sh.usedTargetIds || []) {
        if (counts.has(id)) counts.set(id, counts.get(id) + 1);
      }
      for (const id of sh.usedDebateAdvocateIds || []) {
        if (counts.has(id)) counts.set(id, counts.get(id) + 1);
      }
    } else {
      for (const id of this.state.targetHistory || []) {
        if (counts.has(id)) counts.set(id, counts.get(id) + 1);
      }
    }
    return counts;
  }

  _pickLeastUsedPlayers(count, excludeIds = []) {
    const exclude = new Set(excludeIds.filter(Boolean));
    const eligible = this.state.players.filter((p) => !exclude.has(p.id));
    if (eligible.length === 0 || count <= 0) return [];

    const roleCounts = this._getRoleCounts();
    const tiers = new Map();
    for (const p of eligible) {
      const c = roleCounts.get(p.id) || 0;
      if (!tiers.has(c)) tiers.set(c, []);
      tiers.get(c).push(p.id);
    }

    const sortedKeys = [...tiers.keys()].sort((a, b) => a - b);
    const picked = [];
    for (const key of sortedKeys) {
      const shuffled = shuffleArray(tiers.get(key));
      for (const id of shuffled) {
        if (picked.length >= count) return picked;
        picked.push(id);
      }
    }
    return picked;
  }

  _pickTargetPlayerId(excludeId = null) {
    const players = this.state.players;
    if (players.length === 0) return null;
    if (players.length === 1) return players[0].id;

    let candidates = players.filter(
      (p) => !this.state.targetHistory.includes(p.id) && p.id !== excludeId
    );
    if (candidates.length === 0) {
      this.state.targetHistory = [];
      candidates = players.filter((p) => p.id !== excludeId);
    }
    const picked = candidates[crypto.randomInt(0, candidates.length)];
    this.state.targetHistory.push(picked.id);
    return picked.id;
  }

  _pickAdvocates(excludeIds = []) {
    if (this.state.players.length < 2) return [null, null];
    const picked = this._pickLeastUsedPlayers(2, excludeIds);
    if (picked.length < 2) {
      // Fallback if excludeIds removed too many players
      return this._pickLeastUsedPlayers(2, []);
    }
    return [picked[0], picked[1]];
  }

  _startRound(overrideMode = null, options = {}) {
    if (overrideMode && MODES.includes(overrideMode)) {
      this.state.nextModeOverride = overrideMode;
    }
    const roundNumber = this.state.roundIndex + 1;
    let mode = options.mode || this._resolveNextMode(roundNumber);
    if (mode === 'interrogation' && this.state.players.length < 2) mode = 'classic';
    if (mode === 'debate' && this.state.players.length < 3) mode = 'classic';

    const dilemma = options.dilemma || this._getNextDilemma();

    let initialPhase = 'vote';
    let targetId = null;
    let advocateAId = null;
    let advocateBId = null;

    if (mode === 'interrogation') {
      initialPhase = 'target_vote';
      targetId = options.targetId || this._pickTargetPlayerId();
      if (this.state.show && this.state.show.active && targetId) {
        if (!this.state.show.usedTargetIds.includes(targetId)) {
          this.state.show.usedTargetIds.push(targetId);
        }
        if (!this.state.targetHistory.includes(targetId)) {
          this.state.targetHistory.push(targetId);
        }
      }
    } else if (mode === 'debate') {
      initialPhase = 'debate_vote1';
      if (options.advocateAId && options.advocateBId) {
        advocateAId = options.advocateAId;
        advocateBId = options.advocateBId;
      } else {
        [advocateAId, advocateBId] = this._pickAdvocates();
      }
      if (this.state.show && this.state.show.active) {
        if (advocateAId) this.state.show.usedDebateAdvocateIds.push(advocateAId);
        if (advocateBId) this.state.show.usedDebateAdvocateIds.push(advocateBId);
      }
    }

    this.state.roundIndex = roundNumber;
    this.state.status = 'playing';
    this.state.mode = mode;
    this.state.phase = initialPhase;
    this.state.currentRound = {
      roundNumber,
      mode,
      phase: initialPhase,
      dilemma,
      votes: {}, // playerId -> 'A' | 'B' (final vote in debate mode)
      votesBefore: {}, // playerId -> 'A' | 'B' (initial vote in debate mode)
      countsBefore: null, // { A, B, total } for debate mode
      voterCount: 0,
      predictions: {}, // playerId -> number (count for A)
      targetId,
      targetVoteLocked: false,
      advocateAId,
      advocateBId,
      guesses: {}, // playerId -> { choice: 'A'|'B', banco: boolean }
      counts: null, // { A, B, total }
      minorityOutcome: null, // 'normal' | 'unanimous' | 'tie'
      minorityChoice: null, // 'A' | 'B'
      accusations: {}, // playerId -> accusedPlayerId
      votesRevealed: false,
      results: null,
      scored: false,
      startedAt: Date.now(),
    };
    this.save();
    return this.state.currentRound;
  }

  startGame(overrideMode = null) {
    if (this.state.players.length < 1) {
      throw new Error('Attendez qu’au moins 1 joueur rejoigne la partie.');
    }
    if (this.dilemmas.length === 0) {
      throw new Error('Aucun dilemme chargé.');
    }
    for (const p of this.state.players) {
      p.score = 0;
      p.stats = createEmptyStats();
    }
    this.state.show = null;
    this.state.roundIndex = 0;
    this.state.history = [];
    this.state.targetHistory = [];
    this._buildDeck();
    return this._startRound(overrideMode);
  }

  startShow() {
    if (this.state.players.length < 1) {
      throw new Error('Attendez qu’au moins 1 joueur rejoigne la partie.');
    }
    if (this.dilemmas.length === 0) {
      throw new Error('Aucun dilemme chargé.');
    }
    for (const p of this.state.players) {
      p.score = 0;
      p.stats = createEmptyStats();
    }

    const counts = computeShowCounts(this.state.players.length, this.state.settings);
    const warmupIds = (this.state.settings.showWarmupDilemmaIds || []).filter((id) =>
      this.dilemmas.some((d) => d.id === id)
    );
    const targetIds = (this.state.settings.showTargetDilemmaIds || []).filter((id) =>
      this.dilemmas.some((d) => d.id === id)
    );
    const debateIds = (this.state.settings.showDebateDilemmaIds || []).filter((id) =>
      this.dilemmas.some((d) => d.id === id)
    );
    const targetQueueDilemmas = targetIds
      .map((id) => this.dilemmas.find((d) => d.id === id))
      .filter(Boolean);
    const debateQueueDilemmas = debateIds
      .map((id) => this.dilemmas.find((d) => d.id === id))
      .filter(Boolean);

    this.state.roundIndex = 0;
    this.state.history = [];
    this.state.targetHistory = [];
    const warmupSet = new Set(warmupIds);
    const reservedFromDeck = [...new Set([...targetIds, ...debateIds])].filter(
      (id) => !warmupSet.has(id)
    );
    this._buildDeck(reservedFromDeck, warmupIds);

    this.state.show = {
      active: true,
      stage: 1,
      stageSubIndex: 0,
      stageTotal: counts.warmupCount,
      warmupCount: counts.warmupCount,
      authorCount: counts.authorCount,
      targetCount: counts.targetCount,
      debateCount: counts.debateCount,
      authorIds: [],
      writtenDilemmas: {},
      authorQueue: [],
      authorQueueStarted: false,
      targetQueue: [],
      targetQueueDilemmas,
      usedTargetIds: [],
      usedDebateAdvocateIds: [],
      debateQueueDilemmas,
    };

    if (counts.warmupCount > 0) {
      this.state.show.stageSubIndex = 1;
      return this._startRound(null, { mode: 'classic' });
    }
    return this._enterStage2Writing();
  }

  _enterStage2Writing() {
    const sh = this.state.show;
    if (!sh) return this.finishGame();
    const authorCount = Math.min(sh.authorCount, this.state.players.length);
    if (authorCount <= 0) {
      return this._enterStage3Targets();
    }
    sh.stage = 2;
    sh.stageSubIndex = 0;
    sh.stageTotal = authorCount;
    sh.authorIds = shuffleArray(this.state.players.map((p) => p.id)).slice(0, authorCount);
    sh.writtenDilemmas = {};
    sh.authorQueue = [];
    sh.authorQueueStarted = false;

    this.state.status = 'playing';
    this.state.mode = 'classic';
    this.state.phase = 'write_dilemmas';
    this.state.currentRound = null;
    this.save();
    return null;
  }

  _startStage2Playback() {
    const sh = this.state.show;
    if (!sh) return null;
    const submitted = sh.authorIds
      .map((id) => sh.writtenDilemmas[id])
      .filter(Boolean);
    if (submitted.length === 0) {
      throw new Error('Aucun dilemme écrit pour le moment.');
    }
    sh.authorQueue = shuffleArray(submitted);
    sh.authorQueueStarted = true;
    sh.authorTotalPlayed = sh.authorQueue.length;
    sh.stageTotal = sh.authorQueue.length;
    sh.stageSubIndex = 1;
    const nextDilemma = sh.authorQueue.shift();
    return this._startRound(null, { mode: 'classic', dilemma: nextDilemma });
  }

  _enterStage3Targets() {
    const sh = this.state.show;
    if (!sh) return this.finishGame();
    if (this.state.players.length < 2 || sh.targetCount <= 0) {
      return this._enterStage4Debates();
    }
    const targetCount = Math.min(sh.targetCount, this.state.players.length);
    // Prioritize players NOT in authorIds (lowest role count first).
    sh.targetQueue = this._pickLeastUsedPlayers(targetCount);
    sh.stage = 3;
    sh.stageSubIndex = 1;
    sh.stageTotal = sh.targetQueue.length;
    sh.targetTotalPlayed = sh.stageTotal;
    const nextTargetId = sh.targetQueue.shift();
    const nextDilemma =
      sh.targetQueueDilemmas && sh.targetQueueDilemmas.length > 0
        ? sh.targetQueueDilemmas.shift()
        : this._getNextDilemma();
    return this._startRound(null, {
      mode: 'interrogation',
      targetId: nextTargetId,
      dilemma: nextDilemma,
    });
  }

  _enterStage4Debates() {
    const sh = this.state.show;
    if (!sh) return this.finishGame();
    if (this.state.players.length < 3 || sh.debateCount <= 0) {
      return this.finishGame();
    }
    sh.stage = 4;
    sh.stageSubIndex = 1;
    sh.stageTotal = sh.debateCount;
    const nextDilemma =
      sh.debateQueueDilemmas && sh.debateQueueDilemmas.length > 0
        ? sh.debateQueueDilemmas.shift()
        : this._getNextDilemma();
    return this._startRound(null, { mode: 'debate', dilemma: nextDilemma });
  }

  submitWrittenDilemma(playerToken, { prompt, optionA, optionB }) {
    const player = this.getPlayerByToken(playerToken);
    if (!player) throw new Error('Session joueur invalide.');
    const sh = this.state.show;
    if (!sh || !sh.active || this.state.phase !== 'write_dilemmas') {
      throw new Error('La phase d’écriture des dilemmes n’est pas active.');
    }
    if (!sh.authorIds.includes(player.id)) {
      throw new Error('Tu n’as pas été tiré au sort pour écrire un dilemme.');
    }
    const a = String(optionA || '').trim().slice(0, 140);
    const b = String(optionB || '').trim().slice(0, 140);
    const q = String(prompt || '').trim().slice(0, 180) || 'Tu préfères…';
    if (!a || !b) {
      throw new Error('Les deux options A et B sont obligatoires.');
    }
    sh.writtenDilemmas[player.id] = {
      id: `u_${player.id}`,
      prompt: q,
      optionA: a,
      optionB: b,
      authorId: player.id,
      authorName: player.name,
    };

    if (sh.authorIds.every((id) => Boolean(sh.writtenDilemmas[id]))) {
      this._startStage2Playback();
      return;
    }
    this.save();
  }

  rerollAuthors() {
    const sh = this.state.show;
    if (!sh || !sh.active || this.state.phase !== 'write_dilemmas') {
      throw new Error('Impossible de relancer le tirage des auteurs à cette étape.');
    }
    const count = Math.min(sh.authorCount, this.state.players.length);
    sh.authorIds = shuffleArray(this.state.players.map((p) => p.id)).slice(0, count);
    sh.writtenDilemmas = {};
    sh.stageTotal = sh.authorIds.length;
    this.save();
    return sh.authorIds;
  }

  nextRound(overrideMode = null) {
    if (this.state.status === 'lobby') {
      return this.startGame(overrideMode);
    }
    if (this.state.status !== 'playing') {
      throw new Error('Aucune partie en cours.');
    }
    if (this.state.phase !== 'reveal') {
      throw new Error('Terminez d’abord la manche en cours avant de passer à la suivante.');
    }

    const sh = this.state.show;
    if (sh && sh.active && !overrideMode) {
      if (sh.stage === 1) {
        if (sh.stageSubIndex < sh.warmupCount) {
          sh.stageSubIndex++;
          return this._startRound(null, { mode: 'classic' });
        }
        return this._enterStage2Writing();
      }
      if (sh.stage === 2) {
        if (sh.authorQueue && sh.authorQueue.length > 0) {
          sh.stageSubIndex++;
          const nextDilemma = sh.authorQueue.shift();
          return this._startRound(null, { mode: 'classic', dilemma: nextDilemma });
        }
        return this._enterStage3Targets();
      }
      if (sh.stage === 3) {
        if (sh.targetQueue && sh.targetQueue.length > 0) {
          sh.stageSubIndex++;
          const nextTargetId = sh.targetQueue.shift();
          const nextDilemma =
            sh.targetQueueDilemmas && sh.targetQueueDilemmas.length > 0
              ? sh.targetQueueDilemmas.shift()
              : this._getNextDilemma();
          return this._startRound(null, {
            mode: 'interrogation',
            targetId: nextTargetId,
            dilemma: nextDilemma,
          });
        }
        return this._enterStage4Debates();
      }
      if (sh.stage === 4) {
        if (sh.stageSubIndex < sh.debateCount && this.state.players.length >= 3) {
          sh.stageSubIndex++;
          const nextDilemma =
            sh.debateQueueDilemmas && sh.debateQueueDilemmas.length > 0
              ? sh.debateQueueDilemmas.shift()
              : this._getNextDilemma();
          return this._startRound(null, { mode: 'debate', dilemma: nextDilemma });
        }
        return this.finishGame();
      }
    }

    if (!overrideMode && this.state.roundIndex >= this.state.settings.totalRounds) {
      return this.finishGame();
    }
    return this._startRound(overrideMode);
  }

  finishGame() {
    this.state.status = 'finished';
    this.state.phase = 'finished';
    this.save();
    return true;
  }

  resetGame({ keepPlayers = true } = {}) {
    const oldPlayers = keepPlayers
      ? this.state.players.map((p) => ({
          ...p,
          score: 0,
          stats: createEmptyStats(),
        }))
      : [];
    const oldPin = this.state.hostPin;
    const oldSettings = { ...this.state.settings };
    const oldSource = this.state.lastDilemmasSource;
    const oldSheetUrl = this.state.lastSheetUrl;
    const oldUpdatedAt = this.state.lastDilemmasUpdatedAt;

    this.state = createFreshState(oldPin, oldSettings);
    this.state.players = oldPlayers;
    this.state.lastDilemmasSource = oldSource;
    this.state.lastSheetUrl = oldSheetUrl;
    this.state.lastDilemmasUpdatedAt = oldUpdatedAt;
    if (!keepPlayers) {
      this.connectionCounts.clear();
      this.lastJingle = null;
    }
    this.save();
  }

  rerollTarget(optionalPlayerId = null) {
    const round = this.state.currentRound;
    if (!round || round.mode !== 'interrogation' || round.phase !== 'target_vote') {
      throw new Error('Impossible de changer la cible à cette étape.');
    }
    const prevTargetId = round.targetId;
    if (prevTargetId) {
      this.state.targetHistory = this.state.targetHistory.filter((id) => id !== prevTargetId);
    }
    const sh = this.state.show;
    if (sh && sh.active && prevTargetId) {
      sh.usedTargetIds = sh.usedTargetIds.filter((id) => id !== prevTargetId);
    }

    if (optionalPlayerId) {
      const target = this.getPlayerById(optionalPlayerId);
      if (!target) throw new Error('Cible introuvable.');
      round.targetId = target.id;
    } else if (sh && sh.active) {
      const picked = this._pickLeastUsedPlayers(1, [prevTargetId, ...(sh.targetQueue || [])]);
      const fallback = picked[0] ? picked : this._pickLeastUsedPlayers(1, [prevTargetId]);
      round.targetId = fallback[0] || this._pickTargetPlayerId(prevTargetId);
    } else {
      round.targetId = this._pickTargetPlayerId(prevTargetId);
    }

    if (sh && sh.active && Array.isArray(sh.targetQueue)) {
      const qIdx = sh.targetQueue.indexOf(round.targetId);
      if (qIdx !== -1) {
        const replacements = this._pickLeastUsedPlayers(1, [
          round.targetId,
          prevTargetId,
          ...sh.targetQueue,
        ]);
        if (replacements[0]) {
          sh.targetQueue[qIdx] = replacements[0];
        } else if (prevTargetId && prevTargetId !== round.targetId && this.getPlayerById(prevTargetId)) {
          sh.targetQueue[qIdx] = prevTargetId;
        } else {
          sh.targetQueue.splice(qIdx, 1);
          if (sh.stage === 3) {
            sh.stageTotal = sh.stageSubIndex + sh.targetQueue.length;
            sh.targetTotalPlayed = sh.stageTotal;
          }
        }
      }
    }

    if (!this.state.targetHistory.includes(round.targetId)) {
      this.state.targetHistory.push(round.targetId);
    }
    if (sh && sh.active && !sh.usedTargetIds.includes(round.targetId)) {
      sh.usedTargetIds.push(round.targetId);
    }

    round.votes = {};
    round.targetVoteLocked = false;
    this.save();
    return round.targetId;
  }

  rerollAdvocates() {
    const round = this.state.currentRound;
    if (!round || round.mode !== 'debate' || round.phase !== 'debate_vote1') {
      throw new Error('Impossible de changer les avocats à cette étape.');
    }
    const prevIds = [round.advocateAId, round.advocateBId].filter(Boolean);
    if (this.state.show && this.state.show.active) {
      // Remove only the last occurrence of each previous advocate
      for (const id of prevIds) {
        const idx = this.state.show.usedDebateAdvocateIds.lastIndexOf(id);
        if (idx !== -1) this.state.show.usedDebateAdvocateIds.splice(idx, 1);
      }
    }
    const [advA, advB] = this._pickAdvocates(prevIds);
    round.advocateAId = advA;
    round.advocateBId = advB;
    round.votesBefore = {};
    round.votes = {};
    round.countsBefore = null;
    if (this.state.show && this.state.show.active) {
      if (advA) this.state.show.usedDebateAdvocateIds.push(advA);
      if (advB) this.state.show.usedDebateAdvocateIds.push(advB);
    }
    this.save();
    return [advA, advB];
  }

  revealVotes() {
    const round = this.state.currentRound;
    if (!round || round.phase !== 'reveal') {
      throw new Error('Les votes ne peuvent être révélés qu’à l’étape Révélation.');
    }
    round.votesRevealed = !round.votesRevealed;
    this.save();
    return round.votesRevealed;
  }

  submitVote(playerToken, choice, lock = false) {
    const player = this.getPlayerByToken(playerToken);
    if (!player) throw new Error('Session joueur invalide.');
    const round = this.state.currentRound;
    if (!round || this.state.status !== 'playing') {
      throw new Error('Aucune manche en cours.');
    }
    if (choice !== 'A' && choice !== 'B') {
      throw new Error('Choix invalide (A ou B attendu).');
    }

    if (round.mode === 'interrogation') {
      if (round.phase !== 'target_vote') {
        throw new Error('Le choix de la cible est déjà verrouillé.');
      }
      if (player.id !== round.targetId) {
        throw new Error('Seule la cible désignée répond à cette étape.');
      }
      round.votes[player.id] = choice;
      if (lock) {
        round.targetVoteLocked = true;
        this._advanceToGuessTarget();
      }
      this.save();
      return;
    }

    if (round.mode === 'debate') {
      if (player.id === round.advocateAId || player.id === round.advocateBId) {
        throw new Error('Les deux avocats ne votent pas pendant leur duel !');
      }
      if (round.phase === 'debate_vote1') {
        if (!round.votesBefore) round.votesBefore = {};
        round.votesBefore[player.id] = choice;
        this._checkAutoAdvance();
        this.save();
        return;
      }
      if (round.phase === 'debate_vote2') {
        round.votes[player.id] = choice;
        this._checkAutoAdvance();
        this.save();
        return;
      }
      throw new Error('La phase de vote est terminée.');
    }

    if (round.phase !== 'vote') {
      throw new Error('La phase de vote est terminée.');
    }
    round.votes[player.id] = choice;
    this._checkAutoAdvance();
    this.save();
  }

  submitPrediction(playerToken, countForA) {
    const player = this.getPlayerByToken(playerToken);
    if (!player) throw new Error('Session joueur invalide.');
    const round = this.state.currentRound;
    if (!round || round.mode !== 'classic' || round.phase !== 'predict') {
      throw new Error('La phase de prédiction n’est pas active.');
    }
    const maxCount = Math.max(0, round.voterCount);
    const num = Number(countForA);
    if (!Number.isInteger(num) || num < 0 || num > maxCount) {
      throw new Error(`La prédiction doit être entre 0 et ${maxCount}.`);
    }
    round.predictions[player.id] = num;
    this._checkAutoAdvance();
    this.save();
  }

  submitGuess(playerToken, choice, banco = false) {
    const player = this.getPlayerByToken(playerToken);
    if (!player) throw new Error('Session joueur invalide.');
    const round = this.state.currentRound;
    if (!round || round.mode !== 'interrogation' || round.phase !== 'guess_target') {
      throw new Error('La phase de pari n’est pas active.');
    }
    if (player.id === round.targetId) {
      throw new Error('La cible ne peut pas parier sur elle-même.');
    }
    if (choice !== 'A' && choice !== 'B') {
      throw new Error('Choix invalide (A ou B attendu).');
    }
    round.guesses[player.id] = { choice, banco: Boolean(banco) };
    this._checkAutoAdvance();
    this.save();
  }

  submitAccusation(playerToken, accusedPlayerId) {
    const player = this.getPlayerByToken(playerToken);
    if (!player) throw new Error('Session joueur invalide.');
    const round = this.state.currentRound;
    if (!round || round.mode !== 'minority' || round.phase !== 'hunt_minority') {
      throw new Error('La phase de démasquage n’est pas active.');
    }
    if (accusedPlayerId === player.id) {
      throw new Error('Vous ne pouvez pas vous désigner vous-même.');
    }
    const accused = this.getPlayerById(accusedPlayerId);
    if (!accused) {
      throw new Error('Joueur désigné introuvable.');
    }
    round.accusations[player.id] = accused.id;
    this._checkAutoAdvance();
    this.save();
  }

  _countVotesMap(voteMap, playerList = null) {
    let A = 0;
    let B = 0;
    const list = playerList || this.state.players;
    for (const p of list) {
      const v = voteMap ? voteMap[p.id] : null;
      if (v === 'A') A++;
      else if (v === 'B') B++;
    }
    return { A, B, total: A + B };
  }

  _countVotes(round) {
    return this._countVotesMap(round.votes);
  }

  _checkAutoAdvance() {
    const round = this.state.currentRound;
    if (!round) return;
    const players = this.state.players;
    if (players.length === 0) return;

    if (round.mode === 'classic') {
      if (round.phase === 'vote') {
        if (players.every((p) => round.votes[p.id])) {
          this._advanceToPredict();
        }
      } else if (round.phase === 'predict') {
        if (players.every((p) => round.predictions[p.id] !== undefined)) {
          this._scoreAndReveal();
        }
      }
    } else if (round.mode === 'interrogation') {
      if (round.phase === 'guess_target') {
        const nonTargets = players.filter((p) => p.id !== round.targetId);
        if (nonTargets.length > 0 && nonTargets.every((p) => round.guesses[p.id])) {
          this._scoreAndReveal();
        }
      }
    } else if (round.mode === 'minority') {
      if (round.phase === 'vote') {
        if (players.every((p) => round.votes[p.id])) {
          this._advanceAfterMinorityVote();
        }
      } else if (round.phase === 'hunt_minority') {
        if (players.every((p) => round.accusations[p.id])) {
          this._scoreAndReveal();
        }
      }
    } else if (round.mode === 'debate') {
      const jury = players.filter(
        (p) => p.id !== round.advocateAId && p.id !== round.advocateBId
      );
      if (jury.length === 0) return;
      if (round.phase === 'debate_vote1') {
        if (jury.every((p) => round.votesBefore && round.votesBefore[p.id])) {
          this._advanceToDebateVote2();
        }
      } else if (round.phase === 'debate_vote2') {
        if (jury.every((p) => round.votes[p.id])) {
          this._scoreAndReveal();
        }
      }
    }
  }

  forceAdvance() {
    if (this.state.phase === 'write_dilemmas') {
      const sh = this.state.show;
      if (!sh || !sh.active) throw new Error('Aucune manche en cours.');
      const submittedCount = sh.authorIds.filter((id) => Boolean(sh.writtenDilemmas[id])).length;
      if (submittedCount === 0) {
        throw new Error('Attendez qu’au moins 1 dilemme soit envoyé (ou relancez le tirage).');
      }
      this._startStage2Playback();
      return;
    }

    const round = this.state.currentRound;
    if (!round || this.state.status !== 'playing') {
      throw new Error('Aucune manche en cours.');
    }

    if (round.mode === 'classic') {
      if (round.phase === 'vote') {
        const counts = this._countVotes(round);
        if (counts.total === 0) {
          throw new Error('Il faut au moins 1 vote pour passer aux prédictions.');
        }
        this._advanceToPredict();
      } else if (round.phase === 'predict') {
        this._scoreAndReveal();
      } else {
        throw new Error('Manche déjà révélée.');
      }
    } else if (round.mode === 'interrogation') {
      if (round.phase === 'target_vote') {
        if (!round.votes[round.targetId]) {
          throw new Error('La cible doit d’abord choisir A ou B.');
        }
        round.targetVoteLocked = true;
        this._advanceToGuessTarget();
      } else if (round.phase === 'guess_target') {
        this._scoreAndReveal();
      } else {
        throw new Error('Manche déjà révélée.');
      }
    } else if (round.mode === 'minority') {
      if (round.phase === 'vote') {
        const counts = this._countVotes(round);
        if (counts.total === 0) {
          throw new Error('Il faut au moins 1 vote pour continuer.');
        }
        this._advanceAfterMinorityVote();
      } else if (round.phase === 'hunt_minority') {
        this._scoreAndReveal();
      } else {
        throw new Error('Manche déjà révélée.');
      }
    } else if (round.mode === 'debate') {
      if (round.phase === 'debate_vote1') {
        const jury = this.state.players.filter(
          (p) => p.id !== round.advocateAId && p.id !== round.advocateBId
        );
        const counts = this._countVotesMap(round.votesBefore, jury);
        if (counts.total === 0) {
          throw new Error('Il faut au moins 1 vote du jury pour lancer les plaidoyers.');
        }
        this._advanceToDebateVote2();
      } else if (round.phase === 'debate_vote2') {
        this._scoreAndReveal();
      } else {
        throw new Error('Manche déjà révélée.');
      }
    }

    this.save();
  }

  _advanceToPredict() {
    const round = this.state.currentRound;
    if (!round || round.phase !== 'vote') return;
    const counts = this._countVotes(round);
    round.counts = counts;
    round.voterCount = counts.total;
    round.phase = 'predict';
    this.state.phase = 'predict';
  }

  _advanceToGuessTarget() {
    const round = this.state.currentRound;
    if (!round || round.phase !== 'target_vote') return;
    round.phase = 'guess_target';
    this.state.phase = 'guess_target';
  }

  _advanceToDebateVote2() {
    const round = this.state.currentRound;
    if (!round || round.phase !== 'debate_vote1') return;
    const jury = this.state.players.filter(
      (p) => p.id !== round.advocateAId && p.id !== round.advocateBId
    );
    const countsBefore = this._countVotesMap(round.votesBefore, jury);
    round.countsBefore = countsBefore;
    round.voterCount = countsBefore.total;
    round.phase = 'debate_vote2';
    this.state.phase = 'debate_vote2';
  }

  _advanceAfterMinorityVote() {
    const round = this.state.currentRound;
    if (!round || round.phase !== 'vote') return;
    const counts = this._countVotes(round);
    round.counts = counts;
    round.voterCount = counts.total;

    if (counts.A === 0 || counts.B === 0) {
      round.minorityOutcome = 'unanimous';
      round.minorityChoice = null;
      this._scoreAndReveal();
      return;
    }

    if (counts.A === counts.B) {
      round.minorityOutcome = 'tie';
      round.minorityChoice = null;
      this._scoreAndReveal();
      return;
    }

    round.minorityOutcome = 'normal';
    round.minorityChoice = counts.A < counts.B ? 'A' : 'B';
    round.phase = 'hunt_minority';
    this.state.phase = 'hunt_minority';
  }

  _scoreAndReveal() {
    const round = this.state.currentRound;
    if (!round || round.scored) return;
    round.scored = true;
    round.phase = 'reveal';
    this.state.phase = 'reveal';

    const s = this.state.settings;
    const deltas = {};
    const breakdown = [];
    const counts = this._countVotes(round);
    round.counts = counts;

    if (round.mode === 'classic') {
      const majChoice = counts.A > counts.B ? 'A' : counts.B > counts.A ? 'B' : null;
      for (const p of this.state.players) {
        const vote = round.votes[p.id] || null;
        if (vote && majChoice) {
          p.stats.totalMajorityVotes++;
          if (vote !== majChoice) p.stats.timesInMinority++;
        }

        const pred = round.predictions[p.id];
        let delta = 0;
        let error = null;
        let label = 'Non répondu';

        if (pred !== undefined) {
          error = Math.abs(pred - counts.A);
          if (error === 0) {
            delta = s.classicExact;
            label = 'Pile poil !';
            p.stats.classicExactCount++;
          } else if (error === 1) {
            delta = s.classicOff1;
            label = 'À 1 près';
          } else if (error === 2) {
            delta = s.classicOff2;
            label = 'À 2 près';
          } else {
            delta = 0;
            label = `Écart de ${error}`;
          }
          p.stats.classicRounds++;
          p.stats.classicTotalError += error;
          p.stats.classicPoints += delta;
        }

        p.score = Math.max(0, p.score + delta);
        deltas[p.id] = delta;
        breakdown.push({
          playerId: p.id,
          name: p.name,
          predictionA: pred !== undefined ? pred : null,
          predictionB: pred !== undefined ? counts.total - pred : null,
          error,
          delta,
          label,
        });
      }
      breakdown.sort((a, b) => {
        if (b.delta !== a.delta) return b.delta - a.delta;
        const ea = a.error === null ? 999 : a.error;
        const eb = b.error === null ? 999 : b.error;
        return ea - eb;
      });
    } else if (round.mode === 'interrogation') {
      const target = this.getPlayerById(round.targetId);
      const targetChoice = round.votes[round.targetId] || null;
      let fooledCount = 0;

      for (const p of this.state.players) {
        if (p.id === round.targetId) continue;
        const guess = round.guesses[p.id] || null;
        let delta = 0;
        let correct = false;
        let banco = false;
        let label = 'Non répondu';

        if (guess && targetChoice) {
          banco = Boolean(guess.banco);
          correct = guess.choice === targetChoice;
          p.stats.interrogationGuesses++;
          if (correct) {
            delta = banco ? s.interrogationBancoWin : s.interrogationCorrect;
            label = banco ? 'Banco réussi !' : 'Trouvé !';
            p.stats.interrogationCorrect++;
            if (banco) p.stats.interrogationBancoWins++;
          } else {
            fooledCount++;
            delta = banco ? s.interrogationBancoLoss : 0;
            label = banco ? 'Banco raté' : 'Piégé !';
          }
        }

        const prevScore = p.score;
        p.score = Math.max(0, p.score + delta);
        const effectiveDelta = p.score - prevScore;
        deltas[p.id] = delta;
        breakdown.push({
          playerId: p.id,
          name: p.name,
          isTarget: false,
          choice: guess ? guess.choice : null,
          banco,
          correct,
          delta,
          effectiveDelta,
          label,
        });
      }

      if (target) {
        const targetDelta = Math.min(
          s.interrogationTargetMax,
          fooledCount * s.interrogationTargetPerFooled
        );
        target.score = Math.max(0, target.score + targetDelta);
        target.stats.interrogationTargetRounds++;
        target.stats.interrogationFooled += fooledCount;
        deltas[target.id] = targetDelta;
        breakdown.unshift({
          playerId: target.id,
          name: target.name,
          isTarget: true,
          choice: targetChoice,
          fooledCount,
          delta: targetDelta,
          effectiveDelta: targetDelta,
          label:
            fooledCount === 0
              ? 'Démasqué par tous'
              : `${fooledCount} joueur${fooledCount > 1 ? 's' : ''} piégé${fooledCount > 1 ? 's' : ''}`,
        });
      }
    } else if (round.mode === 'minority') {
      const outcome = round.minorityOutcome || 'normal';
      const minorityChoice = round.minorityChoice;

      if (outcome !== 'normal' || !minorityChoice) {
        for (const p of this.state.players) {
          deltas[p.id] = 0;
          breakdown.push({
            playerId: p.id,
            name: p.name,
            role: 'none',
            delta: 0,
            label: outcome === 'unanimous' ? 'Unanimité' : 'Égalité 50/50',
          });
        }
      } else {
        const minorityIds = new Set();
        const hunterAccusationCounts = {};
        const allAccusedBy = {};

        for (const p of this.state.players) {
          if (round.votes[p.id] === minorityChoice) {
            minorityIds.add(p.id);
            hunterAccusationCounts[p.id] = 0;
          }
        }

        // Count accusations from majority players against minority players.
        for (const p of this.state.players) {
          const accusedId = round.accusations[p.id];
          if (!accusedId) continue;
          if (!allAccusedBy[accusedId]) allAccusedBy[accusedId] = [];
          allAccusedBy[accusedId].push(p.name);

          if (round.votes[p.id] && !minorityIds.has(p.id) && minorityIds.has(accusedId)) {
            hunterAccusationCounts[accusedId]++;
          }
        }

        for (const p of this.state.players) {
          const vote = round.votes[p.id] || null;
          const isMinority = minorityIds.has(p.id);
          const accusedId = round.accusations[p.id] || null;
          const accusedPlayer = accusedId ? this.getPlayerById(accusedId) : null;
          let delta = 0;
          let label = '';

          if (!vote) {
            label = 'Non voté';
          } else if (isMinority) {
            p.stats.totalMajorityVotes++;
            p.stats.timesInMinority++;
            p.stats.minorityRoundsAsMinority++;
            const hits = hunterAccusationCounts[p.id] || 0;
            if (hits === 0) {
              delta = s.minorityBluffZero;
              label = 'Bluff parfait ! (0 soupçon)';
              p.stats.minorityZeroAccusations++;
            } else if (hits === 1) {
              delta = s.minorityBluffOne;
              label = 'Bien caché (1 soupçon)';
            } else {
              delta = 0;
              label = `Grillé (${hits} soupçons)`;
            }
            p.stats.minorityBluffPoints += delta;
          } else {
            p.stats.totalMajorityVotes++;
            p.stats.minorityRoundsAsHunter++;
            if (accusedId && minorityIds.has(accusedId)) {
              delta = s.minorityHunterCorrect;
              label = `Démasqué : ${accusedPlayer ? accusedPlayer.name : '?'}`;
              p.stats.minorityHunterHits++;
            } else if (accusedPlayer) {
              delta = 0;
              label = `Fausse piste (${accusedPlayer.name})`;
            } else {
              delta = 0;
              label = 'Aucun soupçon';
            }
          }

          p.score = Math.max(0, p.score + delta);
          deltas[p.id] = delta;
          breakdown.push({
            playerId: p.id,
            name: p.name,
            role: !vote ? 'none' : isMinority ? 'minority' : 'majority',
            accusedId,
            accusedName: accusedPlayer ? accusedPlayer.name : null,
            hunterAccusations: isMinority ? hunterAccusationCounts[p.id] || 0 : null,
            accusedByNames: allAccusedBy[p.id] || [],
            delta,
            label,
          });
        }

        breakdown.sort((a, b) => {
          if (a.role === 'minority' && b.role !== 'minority') return -1;
          if (b.role === 'minority' && a.role !== 'minority') return 1;
          return b.delta - a.delta;
        });
      }
    } else if (round.mode === 'debate') {
      const jury = this.state.players.filter(
        (p) => p.id !== round.advocateAId && p.id !== round.advocateBId
      );
      const effectiveAfter = {};
      let flippedToA = 0;
      let flippedToB = 0;

      for (const p of jury) {
        const before = round.votesBefore ? round.votesBefore[p.id] || null : null;
        const after = round.votes[p.id] || before || null;
        if (after) effectiveAfter[p.id] = after;
        if (before === 'B' && after === 'A') flippedToA++;
        else if (before === 'A' && after === 'B') flippedToB++;
      }

      const countsBefore = this._countVotesMap(round.votesBefore, jury);
      const countsAfter = this._countVotesMap(effectiveAfter, jury);
      round.countsBefore = countsBefore;
      round.counts = countsAfter;

      const advA = this.getPlayerById(round.advocateAId);
      const advB = this.getPlayerById(round.advocateBId);
      const winnerSide =
        flippedToA > flippedToB ? 'A' : flippedToB > flippedToA ? 'B' : 'tie';

      const scoreAdvocate = (player, side, flipped) => {
        if (!player) return;
        const won = winnerSide === side;
        const tieBonus = winnerSide === 'tie' && flipped > 0 ? 1 : 0;
        const delta = Math.min(
          s.debateMaxPoints,
          flipped * s.debatePerFlip + (won ? s.debateWinBonus : tieBonus)
        );
        player.score = Math.max(0, player.score + delta);
        player.stats.debateAdvocateRounds++;
        player.stats.debateFlipsWon += flipped;
        if (won) player.stats.debateWins++;
        deltas[player.id] = delta;

        let label = '';
        if (won) {
          label = `Victoire ! (${flipped} vote${flipped > 1 ? 's' : ''} retourné${flipped > 1 ? 's' : ''})`;
        } else if (winnerSide === 'tie' && flipped > 0) {
          label = `Égalité (${flipped} vote${flipped > 1 ? 's' : ''} retourné${flipped > 1 ? 's' : ''})`;
        } else {
          label = `${flipped} vote${flipped > 1 ? 's' : ''} retourné${flipped > 1 ? 's' : ''}`;
        }

        breakdown.push({
          playerId: player.id,
          name: player.name,
          side,
          isAdvocate: true,
          flipped,
          won,
          delta,
          label,
        });
      };

      scoreAdvocate(advA, 'A', flippedToA);
      scoreAdvocate(advB, 'B', flippedToB);
      breakdown.sort((a, b) => b.delta - a.delta);

      for (const p of jury) {
        deltas[p.id] = 0;
      }

      round.results = {
        counts: countsAfter,
        countsBefore,
        countsAfter,
        flippedToA,
        flippedToB,
        advocateAId: round.advocateAId,
        advocateAName: advA ? advA.name : null,
        advocateBId: round.advocateBId,
        advocateBName: advB ? advB.name : null,
        winnerSide,
        deltas,
        breakdown,
        authorName: null,
        targetChoice: null,
        minorityOutcome: null,
        minorityChoice: null,
        minorityPlayers: [],
      };

      this.state.history.push({
        roundNumber: round.roundNumber,
        mode: round.mode,
        dilemma: {
          id: round.dilemma.id,
          prompt: round.dilemma.prompt,
          optionA: round.dilemma.optionA,
          optionB: round.dilemma.optionB,
        },
        counts: countsAfter,
        deltas,
      });
      return;
    }

    round.results = {
      counts,
      deltas,
      breakdown,
      authorName: round.dilemma && round.dilemma.authorName ? round.dilemma.authorName : null,
      targetChoice: round.mode === 'interrogation' ? round.votes[round.targetId] || null : null,
      minorityOutcome: round.minorityOutcome,
      minorityChoice: round.minorityChoice,
      minorityPlayers:
        round.mode === 'minority' && round.minorityOutcome === 'normal'
          ? this.state.players
              .filter((p) => round.votes[p.id] === round.minorityChoice)
              .map((p) => ({ id: p.id, name: p.name }))
          : [],
    };

    this.state.history.push({
      roundNumber: round.roundNumber,
      mode: round.mode,
      dilemma: {
        id: round.dilemma.id,
        prompt: round.dilemma.prompt,
        optionA: round.dilemma.optionA,
        optionB: round.dilemma.optionB,
      },
      counts,
      deltas,
    });
  }

  _getActedPlayerIds(round) {
    if (!round) return [];
    const players = this.state.players;
    if (round.phase === 'vote') {
      return players.filter((p) => Boolean(round.votes[p.id])).map((p) => p.id);
    }
    if (round.phase === 'predict') {
      return players.filter((p) => round.predictions[p.id] !== undefined).map((p) => p.id);
    }
    if (round.phase === 'target_vote') {
      return round.targetVoteLocked && round.targetId ? [round.targetId] : [];
    }
    if (round.phase === 'guess_target') {
      return players
        .filter((p) => p.id !== round.targetId && Boolean(round.guesses[p.id]))
        .map((p) => p.id);
    }
    if (round.phase === 'hunt_minority') {
      return players.filter((p) => Boolean(round.accusations[p.id])).map((p) => p.id);
    }
    if (round.phase === 'debate_vote1') {
      return players
        .filter(
          (p) =>
            p.id !== round.advocateAId &&
            p.id !== round.advocateBId &&
            Boolean(round.votesBefore && round.votesBefore[p.id])
        )
        .map((p) => p.id);
    }
    if (round.phase === 'debate_vote2') {
      return players
        .filter(
          (p) =>
            p.id !== round.advocateAId &&
            p.id !== round.advocateBId &&
            Boolean(round.votes[p.id])
        )
        .map((p) => p.id);
    }
    return [];
  }

  _computeAwards() {
    const players = this.state.players;
    if (players.length === 0) return [];
    const awards = [];

    // Meilleur devin (Classic)
    const classicCandidates = players.filter((p) => p.stats.classicRounds > 0);
    if (classicCandidates.length > 0) {
      classicCandidates.sort((a, b) => {
        const avgA = a.stats.classicTotalError / a.stats.classicRounds;
        const avgB = b.stats.classicTotalError / b.stats.classicRounds;
        if (avgA !== avgB) return avgA - avgB;
        return b.stats.classicExactCount - a.stats.classicExactCount;
      });
      const w = classicCandidates[0];
      const avg = (w.stats.classicTotalError / w.stats.classicRounds).toFixed(1).replace('.', ',');
      awards.push({
        id: 'best_guesser',
        title: 'Meilleur devin',
        playerName: w.name,
        detail: `Écart moyen de ${avg} vote${w.stats.classicExactCount > 0 ? ` · ${w.stats.classicExactCount} pile poil` : ''}`,
      });
    }

    // Maître de l'éloquence (Debate)
    const debateCandidates = players.filter(
      (p) => p.stats.debateAdvocateRounds > 0 && p.stats.debateFlipsWon > 0
    );
    if (debateCandidates.length > 0) {
      debateCandidates.sort((a, b) => {
        if (b.stats.debateFlipsWon !== a.stats.debateFlipsWon) {
          return b.stats.debateFlipsWon - a.stats.debateFlipsWon;
        }
        return b.stats.debateWins - a.stats.debateWins;
      });
      const w = debateCandidates[0];
      awards.push({
        id: 'eloquence',
        title: 'Maître de l’éloquence',
        playerName: w.name,
        detail: `${w.stats.debateFlipsWon} vote${w.stats.debateFlipsWon > 1 ? 's' : ''} retourné${w.stats.debateFlipsWon > 1 ? 's' : ''}`,
      });
    }

    // Fin psychologue (Interrogation guesser)
    const psyCandidates = players.filter(
      (p) => p.stats.interrogationGuesses > 0 && p.stats.interrogationCorrect > 0
    );
    if (psyCandidates.length > 0) {
      psyCandidates.sort((a, b) => {
        const rA = a.stats.interrogationCorrect / a.stats.interrogationGuesses;
        const rB = b.stats.interrogationCorrect / b.stats.interrogationGuesses;
        if (rB !== rA) return rB - rA;
        return b.stats.interrogationBancoWins - a.stats.interrogationBancoWins;
      });
      const w = psyCandidates[0];
      awards.push({
        id: 'psychologist',
        title: 'Fin psychologue',
        playerName: w.name,
        detail: `${w.stats.interrogationCorrect}/${w.stats.interrogationGuesses} cibles démasquées`,
      });
    }

    // Roi du bluff (Minority bluff or Target fooled)
    const bluffCandidates = players.filter(
      (p) => p.stats.minorityRoundsAsMinority > 0 || p.stats.interrogationTargetRounds > 0
    );
    if (bluffCandidates.length > 0) {
      bluffCandidates.sort((a, b) => {
        const scoreA = a.stats.minorityBluffPoints + a.stats.interrogationFooled * 2;
        const scoreB = b.stats.minorityBluffPoints + b.stats.interrogationFooled * 2;
        return scoreB - scoreA;
      });
      const w = bluffCandidates[0];
      if (w.stats.minorityBluffPoints > 0 || w.stats.interrogationFooled > 0) {
        const parts = [];
        if (w.stats.minorityZeroAccusations > 0) {
          parts.push(`${w.stats.minorityZeroAccusations} bluff${w.stats.minorityZeroAccusations > 1 ? 's' : ''} parfait${w.stats.minorityZeroAccusations > 1 ? 's' : ''}`);
        }
        if (w.stats.interrogationFooled > 0) {
          parts.push(`${w.stats.interrogationFooled} piégé${w.stats.interrogationFooled > 1 ? 's' : ''} en Cible`);
        }
        awards.push({
          id: 'bluff_king',
          title: 'As du bluff',
          playerName: w.name,
          detail: parts.join(' · ') || 'Insaisissable',
        });
      }
    }

    // Esprit libre (most often in minority)
    const freeCandidates = players.filter((p) => p.stats.totalMajorityVotes > 0 && p.stats.timesInMinority > 0);
    if (freeCandidates.length > 0) {
      freeCandidates.sort((a, b) => {
        const rA = a.stats.timesInMinority / a.stats.totalMajorityVotes;
        const rB = b.stats.timesInMinority / b.stats.totalMajorityVotes;
        if (rB !== rA) return rB - rA;
        return b.stats.timesInMinority - a.stats.timesInMinority;
      });
      const w = freeCandidates[0];
      awards.push({
        id: 'free_spirit',
        title: 'Esprit libre',
        playerName: w.name,
        detail: `${w.stats.timesInMinority}× à contre-courant`,
      });
    }

    return awards;
  }

  getLeaderboard() {
    return this.state.players
      .map((p) => ({
        id: p.id,
        name: p.name,
        score: p.score,
        connected: Boolean(p.connected),
        lastDelta:
          this.state.currentRound &&
          this.state.currentRound.phase === 'reveal' &&
          this.state.currentRound.results
            ? this.state.currentRound.results.deltas[p.id] ?? 0
            : null,
      }))
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return a.name.localeCompare(b.name, 'fr');
      });
  }

  getViewState({ playerToken = null, isHost = false } = {}) {
    const mePlayer = this.getPlayerByToken(playerToken);
    const round = this.state.currentRound;
    const sh = this.state.show;
    const leaderboard = this.getLeaderboard();

    const previewNextMode =
      this.state.nextModeOverride ||
      (this.state.settings.modePlan === 'mix'
        ? MIX_SEQUENCE[this.state.roundIndex % MIX_SEQUENCE.length]
        : this.state.settings.modePlan);

    const showPreview = computeShowCounts(this.state.players.length, this.state.settings);

    let effectiveTotalRounds = this.state.settings.totalRounds;
    let publicShow = null;

    if (sh && sh.active) {
      const m2Total = sh.authorQueueStarted
        ? (sh.authorTotalPlayed ?? sh.stageTotal)
        : sh.stage > 2
          ? 0
          : Math.min(sh.authorCount, this.state.players.length);
      const m3Total =
        sh.stage >= 3 && sh.targetTotalPlayed !== undefined
          ? sh.targetTotalPlayed
          : this.state.players.length >= 2
            ? Math.min(sh.targetCount, this.state.players.length)
            : 0;
      const m4Total = this.state.players.length >= 3 ? sh.debateCount : 0;
      effectiveTotalRounds = sh.warmupCount + m2Total + m3Total + m4Total;

      const authorsStatus = (sh.authorIds || []).map((id) => {
        const p = this.getPlayerById(id);
        return {
          id,
          name: p ? p.name : '—',
          submitted: Boolean(sh.writtenDilemmas && sh.writtenDilemmas[id]),
        };
      });

      let nextActionLabel = null;
      if (this.state.phase === 'reveal') {
        if (sh.stage === 1 && sh.stageSubIndex >= sh.warmupCount) {
          nextActionLabel = 'Passer à la Manche 2 : Écriture !';
        } else if (sh.stage === 2 && (!sh.authorQueue || sh.authorQueue.length === 0)) {
          nextActionLabel = sh.targetCount > 0 && this.state.players.length >= 2
            ? 'Passer à la Manche 3 : La Cible !'
            : sh.debateCount > 0 && this.state.players.length >= 3
              ? 'Passer à la Manche 4 : Les Duels !'
              : 'Afficher le podium final';
        } else if (sh.stage === 3 && (!sh.targetQueue || sh.targetQueue.length === 0)) {
          nextActionLabel = sh.debateCount > 0 && this.state.players.length >= 3
            ? 'Passer à la Manche 4 : Les Duels !'
            : 'Afficher le podium final';
        } else if (sh.stage === 4 && (sh.stageSubIndex >= sh.debateCount || this.state.players.length < 3)) {
          nextActionLabel = 'Afficher le podium final';
        }
      }

      publicShow = {
        active: true,
        stage: sh.stage,
        stageTitle: STAGE_TITLES[sh.stage] || `Manche ${sh.stage}`,
        stageSubIndex: sh.stageSubIndex,
        stageTotal: sh.stageTotal,
        warmupCount: sh.warmupCount,
        authorCount: sh.authorCount,
        targetCount: sh.targetCount,
        debateCount: sh.debateCount,
        authors: authorsStatus,
        submittedCount: authorsStatus.filter((a) => a.submitted).length,
        nextActionLabel,
      };
    }

    const view = {
      revision: this.state.revision,
      status: this.state.status,
      phase: this.state.phase,
      mode: this.state.mode,
      nextModeOverride: this.state.nextModeOverride,
      upcomingMode: previewNextMode,
      roundIndex: this.state.roundIndex,
      totalRounds: effectiveTotalRounds,
      dilemmaCount: this.dilemmas.length,
      lastJingle: this.getRecentJingle(),
      showPreview,
      show: publicShow,
      players: this.state.players.map((p) => ({
        id: p.id,
        name: p.name,
        score: p.score,
        connected: Boolean(p.connected),
      })),
      leaderboard,
      settings: {
        totalRounds: this.state.settings.totalRounds,
        modePlan: this.state.settings.modePlan,
        classicExact: this.state.settings.classicExact,
        classicOff1: this.state.settings.classicOff1,
        classicOff2: this.state.settings.classicOff2,
        interrogationCorrect: this.state.settings.interrogationCorrect,
        interrogationBancoWin: this.state.settings.interrogationBancoWin,
        interrogationBancoLoss: this.state.settings.interrogationBancoLoss,
        interrogationTargetPerFooled: this.state.settings.interrogationTargetPerFooled,
        interrogationTargetMax: this.state.settings.interrogationTargetMax,
        minorityHunterCorrect: this.state.settings.minorityHunterCorrect,
        minorityBluffZero: this.state.settings.minorityBluffZero,
        minorityBluffOne: this.state.settings.minorityBluffOne,
        debatePerFlip: this.state.settings.debatePerFlip,
        debateWinBonus: this.state.settings.debateWinBonus,
        debateMaxPoints: this.state.settings.debateMaxPoints,
        showAutoScale: this.state.settings.showAutoScale,
        showWarmupCount: this.state.settings.showWarmupCount,
        showAuthorCount: this.state.settings.showAuthorCount,
        showTargetCount: this.state.settings.showTargetCount,
        showDebateCount: this.state.settings.showDebateCount,
        showWarmupDilemmaIds: this.state.settings.showWarmupDilemmaIds || [],
        showTargetDilemmaIds: this.state.settings.showTargetDilemmaIds || [],
        showDebateDilemmaIds: this.state.settings.showDebateDilemmaIds || [],
        shuffle: this.state.settings.shuffle,
      },
      me: null,
      round: null,
      awards: this.state.status === 'finished' ? this._computeAwards() : [],
    };

    if (mePlayer) {
      const isAuthor = Boolean(sh && sh.active && this.state.phase === 'write_dilemmas' && sh.authorIds.includes(mePlayer.id));
      const myWritten = isAuthor && sh.writtenDilemmas[mePlayer.id]
        ? {
            prompt: sh.writtenDilemmas[mePlayer.id].prompt,
            optionA: sh.writtenDilemmas[mePlayer.id].optionA,
            optionB: sh.writtenDilemmas[mePlayer.id].optionB,
          }
        : null;
      const advocateSide =
        round && round.mode === 'debate'
          ? round.advocateAId === mePlayer.id
            ? 'A'
            : round.advocateBId === mePlayer.id
              ? 'B'
              : null
          : null;

      view.me = {
        id: mePlayer.id,
        name: mePlayer.name,
        score: mePlayer.score,
        myVote: round ? (round.mode === 'debate' && round.phase === 'debate_vote1' ? (round.votesBefore ? round.votesBefore[mePlayer.id] || null : null) : round.votes[mePlayer.id] || null) : null,
        myVoteBefore: round && round.mode === 'debate' && round.votesBefore ? round.votesBefore[mePlayer.id] || null : null,
        myVoteLocked: round && round.mode === 'interrogation' && round.targetId === mePlayer.id ? Boolean(round.targetVoteLocked) : false,
        myPrediction:
          round && round.predictions[mePlayer.id] !== undefined
            ? round.predictions[mePlayer.id]
            : null,
        myGuess: round ? round.guesses[mePlayer.id] || null : null,
        myAccusation: round ? round.accusations[mePlayer.id] || null : null,
        isTarget: round ? round.mode === 'interrogation' && round.targetId === mePlayer.id : false,
        isAuthor,
        myWrittenDilemma: myWritten,
        advocateSide,
        isMinority:
          round &&
          round.mode === 'minority' &&
          (round.phase === 'hunt_minority' || round.phase === 'reveal') &&
          round.minorityOutcome === 'normal'
            ? round.votes[mePlayer.id] === round.minorityChoice
            : false,
      };
    }

    if (round) {
      const targetPlayer = round.targetId ? this.getPlayerById(round.targetId) : null;
      const advA = round.advocateAId ? this.getPlayerById(round.advocateAId) : null;
      const advB = round.advocateBId ? this.getPlayerById(round.advocateBId) : null;
      const actedIds = this._getActedPlayerIds(round);
      const expectedCount =
        round.phase === 'target_vote'
          ? 1
          : round.phase === 'guess_target'
            ? Math.max(0, this.state.players.length - (round.targetId ? 1 : 0))
            : round.phase === 'debate_vote1' || round.phase === 'debate_vote2'
              ? Math.max(
                  0,
                  this.state.players.filter(
                    (p) => p.id !== round.advocateAId && p.id !== round.advocateBId
                  ).length
                )
              : this.state.players.length;

      // Strip authorId/authorName before reveal so authors stay anonymous during voting/predicting.
      const safeDilemma = round.dilemma
        ? {
            id: round.dilemma.id,
            prompt: round.dilemma.prompt,
            optionA: round.dilemma.optionA,
            optionB: round.dilemma.optionB,
          }
        : null;

      const publicRound = {
        roundNumber: round.roundNumber,
        mode: round.mode,
        phase: round.phase,
        dilemma: safeDilemma,
        actedPlayerIds: actedIds,
        actedCount: actedIds.length,
        expectedCount,
        voterCount: round.voterCount,
        targetId: round.targetId,
        targetName: targetPlayer ? targetPlayer.name : null,
        advocateAId: round.advocateAId || null,
        advocateAName: advA ? advA.name : null,
        advocateBId: round.advocateBId || null,
        advocateBName: advB ? advB.name : null,
        countsBefore:
          round.mode === 'debate' && (round.phase === 'debate_vote2' || round.phase === 'reveal')
            ? round.countsBefore
            : null,
        votesRevealed: Boolean(round.votesRevealed),
        counts: null,
        minorityOutcome: null,
        minorityChoice: null,
        results: null,
        votersByOption: null,
      };

      // Expose aggregate counts ONLY (never individual votes) during minority hunt.
      if (round.mode === 'minority' && round.phase === 'hunt_minority') {
        publicRound.counts = round.counts;
        publicRound.minorityOutcome = round.minorityOutcome;
        publicRound.minorityChoice = round.minorityChoice;
      }

      if (round.phase === 'reveal' && round.results) {
        publicRound.counts = round.results.counts;
        publicRound.minorityOutcome = round.results.minorityOutcome;
        publicRound.minorityChoice = round.results.minorityChoice;
        publicRound.results = round.results;

        if (round.votesRevealed) {
          const optA = [];
          const optB = [];
          for (const p of this.state.players) {
            if (round.mode === 'debate' && (p.id === round.advocateAId || p.id === round.advocateBId)) {
              continue;
            }
            const vote =
              round.mode === 'debate'
                ? round.votes[p.id] || (round.votesBefore && round.votesBefore[p.id]) || null
                : round.votes[p.id] || null;
            if (vote === 'A') optA.push(p.name);
            else if (vote === 'B') optB.push(p.name);
          }
          publicRound.votersByOption = { A: optA, B: optB };
        }
      }

      view.round = publicRound;
    }

    if (isHost) {
      view.host = {
        lastSheetUrl: this.state.lastSheetUrl,
        lastDilemmasSource: this.state.lastDilemmasSource,
        lastDilemmasUpdatedAt: this.state.lastDilemmasUpdatedAt,
        dilemmas: this.dilemmas,
        canForceAdvance:
          this.state.status === 'playing' &&
          (this.state.phase === 'write_dilemmas' || (round && round.phase !== 'reveal')),
        historyCount: this.state.history.length,
      };
    }

    return view;
  }
}

module.exports = {
  GameEngine,
  MODES,
  JINGLE_NAMES,
  MIX_SEQUENCE,
  STAGE_TITLES,
  DEFAULT_SETTINGS,
  computeShowCounts,
};
