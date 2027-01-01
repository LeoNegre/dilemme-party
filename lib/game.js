'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MODES = ['classic', 'interrogation', 'minority'];
const MIX_SEQUENCE = [
  'classic',
  'classic',
  'interrogation',
  'interrogation',
  'minority',
  'minority',
];

const DEFAULT_SETTINGS = {
  totalRounds: 10,
  shuffle: true,
  modePlan: 'mix', // 'mix' | 'classic' | 'interrogation' | 'minority'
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
};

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
  };
}

function createFreshState(hostPin, existingSettings = null) {
  return {
    hostPin: hostPin || generatePin(),
    status: 'lobby', // 'lobby' | 'playing' | 'finished'
    phase: 'lobby', // 'lobby' | 'vote' | 'predict' | 'target_vote' | 'guess_target' | 'hunt_minority' | 'reveal' | 'finished'
    mode: 'classic',
    nextModeOverride: null,
    roundIndex: 0, // 1-based while playing
    settings: { ...DEFAULT_SETTINGS, ...(existingSettings || {}) },
    players: [],
    deckIds: [],
    targetHistory: [],
    currentRound: null,
    history: [],
    lastSheetUrl: '',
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

    // Ensure state.json exists immediately so restarts preserve the generated PIN.
    this.save();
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
        existing.name = name;
        this.save();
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

    if (this.state.currentRound) {
      const round = this.state.currentRound;
      delete round.votes[removed.id];
      delete round.predictions[removed.id];
      delete round.guesses[removed.id];
      delete round.accusations[removed.id];

      if (round.mode === 'interrogation' && round.targetId === removed.id && round.phase !== 'reveal') {
        if (this.state.players.length >= 2) {
          round.targetId = this._pickTargetPlayerId();
          round.phase = 'target_vote';
          round.targetVoteLocked = false;
          round.votes = {};
          round.guesses = {};
          this.state.phase = 'target_vote';
        } else {
          // Not enough players left for interrogation: switch to classic cleanly.
          round.mode = 'classic';
          this.state.mode = 'classic';
          round.phase = 'vote';
          this.state.phase = 'vote';
          round.votes = {};
          round.predictions = {};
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

  _buildDeck() {
    const ids = this.dilemmas.map((d) => d.id);
    this.state.deckIds = this.state.settings.shuffle ? shuffleArray(ids) : ids;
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
    return desired;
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

  _startRound(overrideMode = null) {
    if (overrideMode && MODES.includes(overrideMode)) {
      this.state.nextModeOverride = overrideMode;
    }
    const roundNumber = this.state.roundIndex + 1;
    const mode = this._resolveNextMode(roundNumber);
    const dilemma = this._getNextDilemma();

    const initialPhase = mode === 'interrogation' ? 'target_vote' : 'vote';
    const targetId = mode === 'interrogation' ? this._pickTargetPlayerId() : null;

    this.state.roundIndex = roundNumber;
    this.state.status = 'playing';
    this.state.mode = mode;
    this.state.phase = initialPhase;
    this.state.currentRound = {
      roundNumber,
      mode,
      phase: initialPhase,
      dilemma,
      votes: {}, // playerId -> 'A' | 'B'
      voterCount: 0,
      predictions: {}, // playerId -> number (count for A)
      targetId,
      targetVoteLocked: false,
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
    this.state.roundIndex = 0;
    this.state.history = [];
    this.state.targetHistory = [];
    this._buildDeck();
    return this._startRound(overrideMode);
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
    }
    this.save();
  }

  rerollTarget(optionalPlayerId = null) {
    const round = this.state.currentRound;
    if (!round || round.mode !== 'interrogation' || round.phase !== 'target_vote') {
      throw new Error('Impossible de changer la cible à cette étape.');
    }
    if (optionalPlayerId) {
      const target = this.getPlayerById(optionalPlayerId);
      if (!target) throw new Error('Cible introuvable.');
      round.targetId = target.id;
      if (!this.state.targetHistory.includes(target.id)) {
        this.state.targetHistory.push(target.id);
      }
    } else {
      round.targetId = this._pickTargetPlayerId(round.targetId);
    }
    round.votes = {};
    round.targetVoteLocked = false;
    this.save();
    return round.targetId;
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

  _countVotes(round) {
    let A = 0;
    let B = 0;
    for (const p of this.state.players) {
      const v = round.votes[p.id];
      if (v === 'A') A++;
      else if (v === 'B') B++;
    }
    return { A, B, total: A + B };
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
    }
  }

  forceAdvance() {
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

          if (!minorityIds.has(p.id) && minorityIds.has(accusedId)) {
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
    }

    round.results = {
      counts,
      deltas,
      breakdown,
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
      dilemma: round.dilemma,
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

    // Fin psychologue (Interrogation guesser)
    const psyCandidates = players.filter((p) => p.stats.interrogationGuesses > 0);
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
    const leaderboard = this.getLeaderboard();

    const previewNextMode =
      this.state.nextModeOverride ||
      (this.state.settings.modePlan === 'mix'
        ? MIX_SEQUENCE[this.state.roundIndex % MIX_SEQUENCE.length]
        : this.state.settings.modePlan);

    const view = {
      revision: this.state.revision,
      status: this.state.status,
      phase: this.state.phase,
      mode: this.state.mode,
      nextModeOverride: this.state.nextModeOverride,
      upcomingMode: previewNextMode,
      roundIndex: this.state.roundIndex,
      totalRounds: this.state.settings.totalRounds,
      dilemmaCount: this.dilemmas.length,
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
        shuffle: this.state.settings.shuffle,
      },
      me: null,
      round: null,
      awards: this.state.status === 'finished' ? this._computeAwards() : [],
    };

    if (mePlayer) {
      view.me = {
        id: mePlayer.id,
        name: mePlayer.name,
        score: mePlayer.score,
        myVote: round ? round.votes[mePlayer.id] || null : null,
        myVoteLocked: round && round.mode === 'interrogation' && round.targetId === mePlayer.id ? Boolean(round.targetVoteLocked) : false,
        myPrediction:
          round && round.predictions[mePlayer.id] !== undefined
            ? round.predictions[mePlayer.id]
            : null,
        myGuess: round ? round.guesses[mePlayer.id] || null : null,
        myAccusation: round ? round.accusations[mePlayer.id] || null : null,
        isTarget: round ? round.mode === 'interrogation' && round.targetId === mePlayer.id : false,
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
      const actedIds = this._getActedPlayerIds(round);
      const expectedCount =
        round.phase === 'target_vote'
          ? 1
          : round.phase === 'guess_target'
            ? Math.max(0, this.state.players.length - (round.targetId ? 1 : 0))
            : this.state.players.length;

      const publicRound = {
        roundNumber: round.roundNumber,
        mode: round.mode,
        phase: round.phase,
        dilemma: round.dilemma,
        actedPlayerIds: actedIds,
        actedCount: actedIds.length,
        expectedCount,
        voterCount: round.voterCount,
        targetId: round.targetId,
        targetName: targetPlayer ? targetPlayer.name : null,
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
            if (round.votes[p.id] === 'A') optA.push(p.name);
            else if (round.votes[p.id] === 'B') optB.push(p.name);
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
          round &&
          round.phase !== 'reveal',
        historyCount: this.state.history.length,
      };
    }

    return view;
  }
}

module.exports = {
  GameEngine,
  MODES,
  MIX_SEQUENCE,
  DEFAULT_SETTINGS,
};
