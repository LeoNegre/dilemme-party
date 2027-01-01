'use strict';

(() => {
  const D = window.Dilemme;
  const root = document.getElementById('tv-root');
  const stageSlot = document.getElementById('tv-stage-slot');
  const soundSlot = document.getElementById('tv-sound-slot');
  const audioHint = document.getElementById('tv-audio-hint');
  const connDot = document.getElementById('conn-dot');
  const connBanner = document.getElementById('tv-conn-banner');
  const jinglePulse = document.getElementById('tv-jingle-pulse');

  let cachedQrSvg = '';
  let cachedJoinUrl = '';
  let lastViewKey = '';
  let jinglePulseTimer = null;
  let revealWinTimer = null;
  let tickInterval = null;
  let activeDeadlineMs = null;

  const fxState = {
    initialized: false,
    status: null,
    phase: null,
    roundNumber: 0,
    stage: 0,
    playerCount: 0,
    revealKey: '',
    finishedFired: false,
    lastTickSec: null,
  };

  const JINGLE_META = {
    drumroll: { icon: '🥁', text: 'Roulement de tambour !', tone: 'gold' },
    applause: { icon: '👏', text: 'Applaudissements !', tone: 'win' },
    gong: { icon: '🔔', text: 'GONG !', tone: 'debate' },
    win: { icon: '✨', text: 'Bravo !', tone: 'win', confetti: 'small' },
    lose: { icon: '🎺', text: 'Aïe… Couac !', tone: 'lose' },
    fanfare: { icon: '🏆', text: 'Fanfare !', tone: 'gold', confetti: 'medium' },
    start: { icon: '🎬', text: 'C’est parti !', tone: 'gold' },
    reveal: { icon: '✨', text: 'Révélation !', tone: 'gold' },
  };

  const SHOW_STAGES = [
    { num: 1, title: 'Échauffement' },
    { num: 2, title: 'Vos Dilemmes' },
    { num: 3, title: 'La Cible' },
    { num: 4, title: 'Duels' },
  ];

  function getFX() {
    return window.DilemmeFX || null;
  }

  function playSfx(name) {
    const f = getFX();
    if (f && typeof f.play === 'function') f.play(name);
  }

  function showTvPulse(icon, text, tone = 'gold', durationMs = 2300) {
    if (!jinglePulse) return;
    jinglePulse.className = `tv-jingle-pulse tone-${tone}`;
    jinglePulse.innerHTML = `<span class="tv-jingle-icon" aria-hidden="true">${icon}</span><span>${D.esc(text)}</span>`;
    jinglePulse.classList.remove('hidden');
    // Force reflow so rapid consecutive jingles re-trigger pulse animation cleanly.
    void jinglePulse.offsetWidth;
    jinglePulse.classList.add('active');
    clearTimeout(jinglePulseTimer);
    jinglePulseTimer = setTimeout(() => {
      jinglePulse.classList.remove('active');
      jinglePulse.classList.add('hidden');
    }, durationMs);
  }

  function syncAudioHint() {
    if (!audioHint) return;
    const f = getFX();
    if (!f) {
      audioHint.classList.add('hidden');
      return;
    }
    const unlocked = typeof f.isUnlocked === 'function' ? f.isUnlocked() : true;
    const muted = typeof f.isMuted === 'function' ? f.isMuted() : false;
    audioHint.classList.toggle('hidden', unlocked || muted);
  }

  function initAudioUi() {
    const f = getFX();
    if (!f) return;
    if (typeof f.init === 'function') f.init();
    if (soundSlot && typeof f.createSoundButton === 'function') {
      soundSlot.appendChild(f.createSoundButton({ compact: false }));
    }
    syncAudioHint();

    if (audioHint) {
      audioHint.addEventListener('click', () => {
        if (typeof f.unlock === 'function') f.unlock();
        playSfx('join');
        syncAudioHint();
        showTvPulse('🔊', 'Jingles activés sur la TV !', 'win', 1800);
      });
    }

    const onGesture = () => setTimeout(syncAudioHint, 40);
    window.addEventListener('pointerdown', onGesture, { passive: true });
    window.addEventListener('keydown', onGesture, { passive: true });
    window.addEventListener('dilemme:mute-changed', syncAudioHint);
    window.addEventListener('dilemme:audio-unlocked', syncAudioHint);
  }

  // Listen to Host Soundboard Jingle broadcasts (dispatched by common.js)
  window.addEventListener('dilemme:jingle', (e) => {
    const detail = (e && e.detail) || {};
    const name = detail.name;
    if (!name) return;
    const f = getFX();
    playSfx(name);
    const meta = JINGLE_META[name] || { icon: '🎵', text: 'Jingle !', tone: 'gold' };
    showTvPulse(meta.icon, meta.text, meta.tone, 2400);
    if (meta.confetti && f && typeof f.confetti === 'function') {
      f.confetti({ intensity: meta.confetti, originY: 0.58 });
    }
    syncAudioHint();
  });

  function stopTickTimer() {
    if (tickInterval) {
      clearInterval(tickInterval);
      tickInterval = null;
    }
    activeDeadlineMs = null;
  }

  function syncCountdownTicks(state) {
    if (!state || state.status !== 'playing') {
      stopTickTimer();
      fxState.lastTickSec = null;
      return;
    }
    const round = state.round || {};
    const deadline = round.timerEndsAt || round.endsAt || state.timerEndsAt || null;
    const directRem =
      typeof round.remainingSeconds === 'number'
        ? round.remainingSeconds
        : typeof round.remainingSec === 'number'
          ? round.remainingSec
          : null;

    if (directRem !== null) {
      const sec = Math.ceil(directRem);
      if (sec >= 1 && sec <= 5 && sec !== fxState.lastTickSec) {
        fxState.lastTickSec = sec;
        playSfx('tick');
      }
    }

    if (deadline && typeof deadline === 'number') {
      if (activeDeadlineMs !== deadline) {
        stopTickTimer();
        activeDeadlineMs = deadline;
        fxState.lastTickSec = null;
        tickInterval = setInterval(() => {
          const remSec = Math.ceil((activeDeadlineMs - Date.now()) / 1000);
          if (remSec <= 0) {
            stopTickTimer();
            return;
          }
          if (remSec <= 5 && remSec !== fxState.lastTickSec) {
            fxState.lastTickSec = remSec;
            playSfx('tick');
          }
        }, 250);
      }
    } else {
      stopTickTimer();
    }
  }

  function getRevealHighlight(round) {
    if (!round || !round.results) return null;
    const results = round.results;
    const breakdown = results.breakdown || [];

    if (round.mode === 'classic') {
      const exacts = breakdown.filter((b) => b.error === 0 && b.delta > 0);
      if (exacts.length > 0) {
        return {
          celebrate: true,
          tone: 'gold',
          icon: '🎯',
          title: exacts.length > 1 ? 'Scores PILE POIL !' : 'Score PILE POIL !',
          names: exacts.map((b) => b.name).join(', '),
          detail: `+${exacts[0].delta} pts — Lecture parfaite du groupe !`,
        };
      }
      const best = breakdown.filter((b) => b.delta > 0 && b.delta === (breakdown[0] ? breakdown[0].delta : 0));
      if (best.length > 0 && best[0].delta > 0) {
        return {
          celebrate: false,
          tone: 'win',
          icon: '⭐',
          title: best.length > 1 ? 'Meilleurs pronostics' : 'Meilleur pronostic',
          names: best.map((b) => b.name).join(', '),
          detail: `${best[0].label} (+${best[0].delta} pts)`,
        };
      }
      return null;
    }

    if (round.mode === 'interrogation') {
      const bancos = breakdown.filter((b) => !b.isTarget && b.banco && b.correct);
      if (bancos.length > 0) {
        return {
          celebrate: true,
          tone: 'banco',
          icon: '🔥',
          title: bancos.length > 1 ? 'BANCOS RÉUSSIS !' : 'BANCO RÉUSSI !',
          names: bancos.map((b) => b.name).join(', '),
          detail: `+${bancos[0].delta} pts ! Coup de maître !`,
        };
      }
      const targetRow = breakdown.find((b) => b.isTarget);
      if (targetRow && targetRow.fooledCount >= 2 && targetRow.delta > 0) {
        return {
          celebrate: true,
          tone: 'gold',
          icon: '🎭',
          title: 'Poker face de la Cible !',
          names: targetRow.name,
          detail: `${targetRow.fooledCount} joueurs piégés (+${targetRow.delta} pts)`,
        };
      }
      return null;
    }

    if (round.mode === 'minority') {
      const perfectBluffs = breakdown.filter(
        (b) => b.role === 'minority' && b.hunterAccusations === 0 && b.delta > 0
      );
      if (perfectBluffs.length > 0) {
        return {
          celebrate: true,
          tone: 'gold',
          icon: '🥷',
          title: perfectBluffs.length > 1 ? 'Bluffs parfaits !' : 'Bluff parfait !',
          names: perfectBluffs.map((b) => b.name).join(', '),
          detail: `0 soupçon · +${perfectBluffs[0].delta} pts !`,
        };
      }
      return null;
    }

    if (round.mode === 'debate') {
      if (results.winnerSide === 'A' || results.winnerSide === 'B') {
        const winnerName = results.winnerSide === 'A' ? results.advocateAName : results.advocateBName;
        const winFlips = results.winnerSide === 'A' ? results.flippedToA : results.flippedToB;
        const winnerRow = breakdown.find((b) => b.side === results.winnerSide);
        return {
          celebrate: true,
          tone: 'debate',
          icon: '🏆',
          title: `Victoire du camp ${results.winnerSide} !`,
          names: winnerName || `Camp ${results.winnerSide}`,
          detail: `${winFlips} vote${winFlips > 1 ? 's' : ''} retourné${winFlips > 1 ? 's' : ''}${winnerRow ? ` · +${winnerRow.delta} pts` : ''}`,
        };
      }
      return null;
    }

    return null;
  }

  function handlePhaseTransitions(state) {
    const f = getFX();
    const status = state.status;
    const round = state.round || null;
    const phase = round ? round.phase : state.phase || null;
    const roundNumber = round ? Number(round.roundNumber || 0) : 0;
    const stage = state.show && state.show.active ? Number(state.show.stage || 0) : 0;
    const playerCount = Array.isArray(state.players) ? state.players.length : 0;
    const revealKey = phase === 'reveal' ? `${roundNumber}:reveal` : '';

    syncCountdownTicks(state);

    if (!fxState.initialized) {
      fxState.initialized = true;
      fxState.status = status;
      fxState.phase = phase;
      fxState.roundNumber = roundNumber;
      fxState.stage = stage;
      fxState.playerCount = playerCount;
      fxState.revealKey = revealKey;
      fxState.finishedFired = status === 'finished';
      return;
    }

    const prevStatus = fxState.status;
    const prevPhase = fxState.phase;
    const prevRound = fxState.roundNumber;
    const prevStage = fxState.stage;
    const prevPlayers = fxState.playerCount;

    if (status !== 'finished') {
      fxState.finishedFired = false;
    }

    // Lobby join pop when new player arrives
    if (status === 'lobby' && prevStatus === 'lobby' && playerCount > prevPlayers) {
      playSfx('join');
    }

    // 1. Final podium celebration
    if (status === 'finished' && !fxState.finishedFired) {
      fxState.finishedFired = true;
      clearTimeout(revealWinTimer);
      playSfx('fanfare');
      if (f && typeof f.confetti === 'function') {
        f.confetti({ intensity: 'grand', originY: 0.6 });
      }
      if (f && typeof f.fireworks === 'function') {
        f.fireworks(3200);
      }
    }
    // 2. Round reveal sting + highlight celebration
    else if (phase === 'reveal' && revealKey && revealKey !== fxState.revealKey) {
      fxState.revealKey = revealKey;
      clearTimeout(revealWinTimer);
      playSfx('reveal');
      const highlight = getRevealHighlight(round);
      if (highlight && highlight.celebrate) {
        const expectedRevealKey = revealKey;
        revealWinTimer = setTimeout(() => {
          if (fxState.revealKey !== expectedRevealKey) return;
          playSfx('win');
          if (f && typeof f.confetti === 'function') {
            f.confetti({ intensity: 'medium', originY: 0.56 });
          }
        }, 450);
      }
    }
    // 3. Duel d'Influence gong
    else if (
      (phase === 'debate_vote1' || phase === 'debate_vote2') &&
      (phase !== prevPhase || roundNumber !== prevRound)
    ) {
      playSfx('gong');
      if (stage > 0 && stage !== prevStage && state.show) {
        showTvPulse('⚖️', `Manche ${stage} / 4 · ${state.show.stageTitle}`, 'debate', 2600);
      } else if (phase === 'debate_vote2') {
        showTvPulse('🔔', 'GONG ! Place aux plaidoyers !', 'debate', 2200);
      }
    }
    // 4. Game start or stage change (1 -> 2 -> 3 -> 4)
    else if (
      (prevStatus === 'lobby' && status === 'playing') ||
      (stage > 0 && stage !== prevStage)
    ) {
      playSfx('start');
      if (state.show && state.show.active) {
        showTvPulse('🎬', `Manche ${stage} / 4 · ${state.show.stageTitle}`, 'gold', 2600);
      }
    }

    fxState.status = status;
    fxState.phase = phase;
    fxState.roundNumber = roundNumber;
    fxState.stage = stage;
    fxState.playerCount = playerCount;
  }

  async function ensureQr() {
    if (cachedQrSvg && cachedJoinUrl) return;
    try {
      const info = await D.api('/api/info');
      cachedJoinUrl = info.defaultUrl || window.location.origin;
      const res = await fetch(`/api/qr?url=${encodeURIComponent(cachedJoinUrl)}`, { cache: 'no-store' });
      cachedQrSvg = await res.text();
    } catch {
      cachedJoinUrl = window.location.origin;
    }
  }

  function renderShowStepper(show) {
    if (!show || !show.active) return '';
    const sub =
      show.stageSubIndex > 0 && show.stageTotal > 0
        ? `${show.stageSubIndex} / ${show.stageTotal}`
        : show.stage === 2
          ? `${show.submittedCount || 0} / ${show.stageTotal || 0} écrits`
          : '';
    return `
      <div class="tv-stage-stepper" aria-label="Progression du show">
        ${SHOW_STAGES.map((st) => {
          const stateClass =
            st.num < show.stage ? 'done' : st.num === show.stage ? 'current' : 'upcoming';
          return `
            <div class="tv-stage-step ${stateClass}">
              <span class="tv-stage-num">${st.num < show.stage ? '✓' : st.num}</span>
              <span class="tv-stage-name">${D.esc(st.title)}</span>
              ${st.num === show.stage && sub ? `<span class="tv-stage-sub tabular">${D.esc(sub)}</span>` : ''}
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  function renderLobby(state) {
    const upcoming = D.getModeMeta(state.upcomingMode);
    const isMix = state.settings && state.settings.modePlan === 'mix';
    return `
      <div class="tv-hero-grid">
        <div class="card tv-lobby-qr-card">
          <span class="badge ${upcoming.badgeClass}" style="font-size:0.95rem;padding:6px 14px;margin-bottom:14px;">
            ${isMix ? '🎬 Mode Soirée — 4 Manches' : D.esc(upcoming.label)}
          </span>
          <h1 class="tv-lobby-title">Scannez pour jouer !</h1>
          <p class="card-subtitle" style="font-size:1.12rem;margin-bottom:20px;">
            Connectez-vous au Wi-Fi local, puis ouvrez :
          </p>
          <div class="qr-box tv-qr" style="border:0;padding:8px;">
            <div id="tv-qr-slot">${cachedQrSvg}</div>
            <div class="url-mono tv-url-pill">${D.esc(cachedJoinUrl || window.location.origin)}</div>
          </div>
          ${
            isMix
              ? `
            <div class="tv-roadmap-strip">
              <span>1. Échauffement</span>
              <span>2. Vos Dilemmes</span>
              <span>3. La Cible</span>
              <span>4. Duels</span>
            </div>
          `
              : ''
          }
        </div>

        <div class="card tv-lobby-players-card">
          <div class="round-header">
            <h2 class="card-title" style="font-size:1.65rem;margin:0;">Joueurs prêts</h2>
            <span class="badge badge-score tabular" style="font-size:1.05rem;padding:7px 16px;">${state.players.length}</span>
          </div>
          ${
            state.players.length === 0
              ? `
            <div class="tv-empty-lobby">
              <p class="card-subtitle" style="font-size:1.2rem;margin:0;">En attente du premier joueur…</p>
              <p class="card-subtitle" style="font-size:0.96rem;margin:8px 0 0;opacity:0.8;">Solo ou en binôme — 1 téléphone = 1 vote !</p>
            </div>
          `
              : `
            <div class="chips-wrap" style="margin-top:16px;gap:12px;">
              ${state.players
                .map(
                  (p) => `
                <span class="player-chip tv-player-chip ${p.connected ? '' : 'offline'}">
                  <span class="chip-dot ${p.connected ? '' : 'offline'}" style="width:10px;height:10px;"></span>
                  ${D.esc(p.name)}
                </span>
              `
                )
                .join('')}
            </div>
          `
          }
        </div>
      </div>
    `;
  }

  function renderWriteDilemmas(state) {
    const sh = state.show || {};
    const authors = sh.authors || [];
    const submitted = sh.submittedCount || 0;
    const total = authors.length;
    const pct = total > 0 ? Math.min(100, Math.round((submitted / total) * 100)) : 0;

    return `
      <div class="card tv-center-card">
        ${renderShowStepper(sh)}
        <span class="badge badge-classic" style="font-size:1rem;padding:7px 18px;margin-bottom:16px;">✍️ Écriture secrète</span>
        <h1 class="tv-prompt" style="margin-bottom:14px;">Les auteurs inventent vos prochains dilemmes !</h1>
        <p class="card-subtitle" style="font-size:1.28rem;margin-bottom:26px;">
          <strong class="tabular">${submitted} / ${total}</strong> dilemme${total > 1 ? 's' : ''} envoyé${submitted > 1 ? 's' : ''} — ils resteront anonymes jusqu’à la révélation !
        </p>
        <div class="progress-track" style="height:18px;max-width:740px;width:100%;margin-bottom:26px;">
          <div class="progress-fill" style="width:${pct}%"></div>
        </div>
        <div class="chips-wrap" style="justify-content:center;gap:14px;">
          ${authors
            .map(
              (a) => `
            <span class="player-chip tv-author-chip ${a.submitted ? 'acted' : ''}">
              ${a.submitted ? '✓ ' : '✍️ '}${D.esc(a.name)}
            </span>
          `
            )
            .join('')}
        </div>
      </div>
    `;
  }

  function renderActiveRound(state) {
    const round = state.round;
    const meta = D.getModeMeta(round.mode);
    const actedSet = new Set(round.actedPlayerIds || []);
    const pct =
      round.expectedCount > 0 ? Math.min(100, Math.round((round.actedCount / round.expectedCount) * 100)) : 0;

    const phaseLabels = {
      vote: 'Votez secrètement sur votre téléphone',
      predict: `Devinez la répartition sur ${round.voterCount} votant${round.voterCount > 1 ? 's' : ''} !`,
      target_vote: `La Cible (${round.targetName || '…'}) fait son choix secret`,
      guess_target: `Posez des questions Oui/Non à ${round.targetName || 'la Cible'}, puis pariez !`,
      hunt_minority: 'Débattez et démasquez la minorité !',
      debate_vote1: '1er vote secret du jury (avant les plaidoyers)',
      debate_vote2: 'Plaidoyers en cours ! Votez ensuite pour le camp le plus convaincant',
    };

    const showCounts =
      (round.mode === 'minority' && round.phase === 'hunt_minority' && round.counts) ||
      (round.mode === 'debate' && round.phase === 'debate_vote2' && round.countsBefore);
    const barCounts = round.mode === 'debate' ? round.countsBefore : round.counts;

    let modeSpotlight = '';
    if (round.mode === 'interrogation' && round.targetName) {
      modeSpotlight = `
        <div class="tv-spotlight-pill tone-interrogation">
          🎯 Cible : <strong>${D.esc(round.targetName)}</strong>
          ${round.phase === 'guess_target' ? ' · Répond uniquement par Oui ou Non !' : ' · Choix secret en cours…'}
        </div>
      `;
    } else if (round.mode === 'minority' && round.phase === 'hunt_minority' && round.counts) {
      const minCount = round.minorityChoice === 'A' ? round.counts.A : round.counts.B;
      modeSpotlight = `
        <div class="tv-spotlight-pill tone-minority">
          🔎 <strong>${minCount} joueur${minCount > 1 ? 's' : ''}</strong> en minorité (camp ${D.esc(round.minorityChoice)}) à démasquer !
        </div>
      `;
    }

    const isDebate = round.mode === 'debate';

    return `
      <div class="card tv-stage-card">
        ${state.show && state.show.active ? renderShowStepper(state.show) : ''}
        <div class="round-header" style="justify-content:center;gap:12px;margin-bottom:16px;">
          <span class="badge ${meta.badgeClass}" style="font-size:1rem;padding:7px 16px;">${D.esc(meta.label)}</span>
          <span class="badge badge-neutral tabular" style="font-size:1rem;padding:7px 16px;">Manche ${round.roundNumber} / ${state.totalRounds}</span>
        </div>

        ${modeSpotlight}

        <h1 class="tv-prompt">${D.esc(round.dilemma.prompt)}</h1>

        ${
          showCounts
            ? `
          <div style="max-width:920px;width:100%;margin:0 auto 22px;">
            ${isDebate ? '<span class="dual-bar-tag">Score initial avant plaidoyers</span>' : ''}
            ${D.renderSplitBar(barCounts, null, 'tv-split-track')}
          </div>
        `
            : ''
        }

        <div class="tv-options-row ${isDebate ? 'is-duel' : ''}">
          <div class="tv-option a">
            <div class="inline-row" style="justify-content:space-between;flex-wrap:wrap;gap:8px;">
              <span class="tv-option-letter">A</span>
              ${isDebate && round.advocateAName ? `<span class="advocate-tag a">Avocat : ${D.esc(round.advocateAName)}</span>` : ''}
            </div>
            <div class="tv-option-text">${D.esc(round.dilemma.optionA)}</div>
          </div>
          ${isDebate ? '<div class="tv-duel-vs" aria-hidden="true">VS</div>' : ''}
          <div class="tv-option b">
            <div class="inline-row" style="justify-content:space-between;flex-wrap:wrap;gap:8px;">
              <span class="tv-option-letter">B</span>
              ${isDebate && round.advocateBName ? `<span class="advocate-tag b">Avocat : ${D.esc(round.advocateBName)}</span>` : ''}
            </div>
            <div class="tv-option-text">${D.esc(round.dilemma.optionB)}</div>
          </div>
        </div>

        <div class="tv-progress-footer">
          <div class="inline-row" style="justify-content:space-between;font-size:1.18rem;font-weight:800;margin-bottom:10px;gap:12px;">
            <span>${D.esc(phaseLabels[round.phase] || '')}</span>
            <span class="tabular tv-count-pill">${round.actedCount} / ${round.expectedCount}</span>
          </div>
          <div class="progress-track" style="height:15px;margin-bottom:18px;">
            <div class="progress-fill" style="width:${pct}%"></div>
          </div>
          <div class="chips-wrap" style="justify-content:center;">
            ${state.players
              .map((p) => {
                const isTarget = round.mode === 'interrogation' && p.id === round.targetId;
                const isAdv = isDebate && (p.id === round.advocateAId || p.id === round.advocateBId);
                const acted = actedSet.has(p.id);
                const prefix = isTarget
                  ? '🎯 Cible : '
                  : isAdv
                    ? p.id === round.advocateAId
                      ? '⚖️ Avocat A : '
                      : '⚖️ Avocat B : '
                    : acted
                      ? '✓ '
                      : '';
                return `
                <span class="player-chip ${isTarget ? 'target' : isAdv ? 'acted' : acted ? 'acted' : ''} ${p.connected ? '' : 'offline'}" style="font-size:1rem;padding:8px 14px;">
                  ${prefix}${D.esc(p.name)}
                </span>
              `;
              })
              .join('')}
          </div>
        </div>
      </div>
    `;
  }

  function renderReveal(state) {
    const round = state.round;
    const results = round.results || {};
    const meta = D.getModeMeta(round.mode);
    const highlight = getRevealHighlight(round);

    let mainResult = '';
    if (round.mode === 'interrogation') {
      const tc = results.targetChoice;
      mainResult = `
        <div class="callout callout-interrogation tv-reveal-callout">
          <strong>🎯 ${D.esc(round.targetName || 'La Cible')} avait choisi ${D.esc(tc || '?')} !</strong>
          <div class="tv-reveal-choice-text">
            ${tc === 'A' ? D.esc(round.dilemma.optionA) : tc === 'B' ? D.esc(round.dilemma.optionB) : '—'}
          </div>
        </div>
      `;
    } else if (round.mode === 'minority') {
      const banner =
        results.minorityOutcome === 'unanimous'
          ? '<div class="callout callout-ok" style="font-size:1.15rem;text-align:center;"><strong>Unanimité !</strong> Tout le monde a pensé pareil.</div>'
          : results.minorityOutcome === 'tie'
            ? '<div class="callout callout-classic" style="font-size:1.15rem;text-align:center;"><strong>Égalité parfaite 50/50 !</strong></div>'
            : `<div class="callout callout-minority" style="font-size:1.25rem;text-align:center;"><strong>La minorité (camp ${D.esc(results.minorityChoice)}) était :</strong> ${(results.minorityPlayers || []).map((p) => D.esc(p.name)).join(', ')}</div>`;
      mainResult = `${D.renderSplitBar(results.counts, round.dilemma, 'tv-split-track')}${banner}`;
    } else if (round.mode === 'debate') {
      const winnerName =
        results.winnerSide === 'A'
          ? results.advocateAName
          : results.winnerSide === 'B'
            ? results.advocateBName
            : null;
      const winFlips =
        results.winnerSide === 'A'
          ? results.flippedToA
          : results.winnerSide === 'B'
            ? results.flippedToB
            : 0;
      mainResult = `
        <div class="callout callout-debate" style="text-align:center;font-size:1.25rem;padding:18px;">
          ${
            winnerName
              ? `
            <strong>🏆 ${D.esc(winnerName)} (camp ${D.esc(results.winnerSide)}) remporte le duel !</strong>
            ${winFlips} vote${winFlips > 1 ? 's' : ''} retourné${winFlips > 1 ? 's' : ''} en sa faveur.
          `
              : `
            <strong>Égalité !</strong> ${results.flippedToA || 0} vers A · ${results.flippedToB || 0} vers B.
          `
          }
        </div>
        ${D.renderDualSplitBars(results.countsBefore, results.countsAfter || results.counts, round.dilemma, 'tv-split-track')}
      `;
    } else {
      mainResult = D.renderSplitBar(results.counts, round.dilemma, 'tv-split-track');
    }

    const highlightCard = highlight
      ? `
      <div class="round-highlight-card tone-${highlight.tone} ${highlight.celebrate ? 'fx-winner-pulse' : ''}">
        <span class="round-highlight-icon" aria-hidden="true">${highlight.icon}</span>
        <div class="round-highlight-body">
          <div class="round-highlight-title">${D.esc(highlight.title)}</div>
          <div class="round-highlight-names">${D.esc(highlight.names)}</div>
          <div class="round-highlight-detail">${D.esc(highlight.detail)}</div>
        </div>
      </div>
    `
      : '';

    return `
      <div class="tv-reveal-cols">
        <div class="card" style="padding:30px;">
          ${state.show && state.show.active ? renderShowStepper(state.show) : ''}
          <div class="round-header">
            <span class="badge ${meta.badgeClass}" style="font-size:0.95rem;">${D.esc(meta.label)} · Révélation</span>
            <span class="badge badge-neutral tabular">Manche ${round.roundNumber} / ${state.totalRounds}</span>
          </div>
          <h1 style="font-size:clamp(1.5rem,2.5vw,2.3rem);font-weight:900;margin:0 0 12px;line-height:1.18;">
            ${D.esc(round.dilemma.prompt)}
          </h1>
          ${
            results.authorName
              ? `<div class="author-reveal-badge tv-author-reveal">✍️ Dilemme secret écrit par <strong>${D.esc(results.authorName)}</strong> !</div>`
              : ''
          }
          ${highlightCard}
          ${mainResult}
          ${round.votesRevealed && round.votersByOption ? D.renderVotersByOption(round.votersByOption) : ''}
          <div style="margin-top:18px;">
            <p class="section-label">Points de la manche</p>
            ${D.renderBreakdown(round)}
          </div>
        </div>

        <div class="card" style="padding:28px;">
          <h2 class="card-title" style="font-size:1.55rem;margin-bottom:14px;">🏆 Classement général</h2>
          ${D.renderLeaderboard(state.leaderboard, null, 10)}
        </div>
      </div>
    `;
  }

  function renderFinished(state) {
    const lb = state.leaderboard || [];
    const topScore = lb.length ? lb[0].score : 0;
    const champions = lb.filter((p) => p.score === topScore);
    const champLine =
      champions.length > 0
        ? champions.length > 1
          ? `🏆 Co-champions : ${champions.map((c) => c.name).join(' & ')} (${topScore} pt${topScore > 1 ? 's' : ''})`
          : `🏆 Champion de la soirée : ${champions[0].name} (${topScore} pt${topScore > 1 ? 's' : ''})`
        : '';

    return `
      <div class="card tv-finished-card">
        <div style="text-align:center;margin-bottom:10px;">
          <span class="badge badge-ok" style="font-size:0.95rem;padding:6px 16px;">🎉 Fin de la partie</span>
        </div>
        <h1 class="tv-podium-title">Podium final</h1>
        ${champLine ? `<div class="champion-banner tv-champion-banner fx-winner-pulse fx-podium-glow">${D.esc(champLine)}</div>` : ''}
        <div style="max-width:860px;margin:0 auto;">
          <div class="podium-wrap fx-podium-glow podium-animate tv-podium">
            ${D.renderPodium(state.leaderboard)}
          </div>
          ${D.renderLeaderboard(state.leaderboard)}
          ${D.renderAwards(state.awards)}
        </div>
      </div>
    `;
  }

  function computeViewKey(state) {
    if (!state) return 'empty';
    if (state.status === 'lobby') return 'lobby';
    if (state.status === 'finished') return 'finished';
    if (state.phase === 'write_dilemmas') return 'write_dilemmas';
    if (state.round) return `round:${state.round.roundNumber}:${state.round.mode}:${state.round.phase}`;
    return state.status || 'other';
  }

  function updateHeader(state) {
    if (!stageSlot) return;
    if (state.status === 'playing' && state.show && state.show.active) {
      stageSlot.innerHTML = `<span class="badge badge-neutral tabular">Manche ${state.show.stage} / 4 · ${D.esc(state.show.stageTitle)}</span>`;
    } else if (state.status === 'playing' && state.round) {
      stageSlot.innerHTML = `<span class="badge badge-neutral tabular">Manche ${state.roundIndex} / ${state.totalRounds}</span>`;
    } else if (state.status === 'finished') {
      stageSlot.innerHTML = '<span class="badge badge-ok">🏆 Podium final</span>';
    } else {
      stageSlot.innerHTML = '';
    }
  }

  async function render(state) {
    if (!state) return;
    updateHeader(state);
    handlePhaseTransitions(state);

    const nextViewKey = computeViewKey(state);
    const shouldAnimate = Boolean(lastViewKey && nextViewKey !== lastViewKey);
    lastViewKey = nextViewKey;

    let html = '';
    if (state.status === 'lobby') {
      await ensureQr();
      html = renderLobby(state);
    } else if (state.status === 'finished') {
      html = renderFinished(state);
    } else if (state.phase === 'write_dilemmas') {
      html = renderWriteDilemmas(state);
    } else if (state.round && state.round.phase === 'reveal') {
      html = renderReveal(state);
    } else if (state.round) {
      html = renderActiveRound(state);
    }

    if (shouldAnimate && html) {
      html = `<div class="phase-enter tv-phase-wrap">${html}</div>`;
    }
    root.innerHTML = html;
  }

  initAudioUi();

  ensureQr().then(() => {
    D.connectStream({
      getParams: () => ({}),
      onState: (state) => {
        render(state);
      },
      onConnection: (ok) => {
        if (connDot) {
          connDot.classList.toggle('offline', !ok);
          connDot.title = ok ? 'Connecté' : 'Reconnexion en cours…';
        }
        if (connBanner) {
          connBanner.classList.toggle('hidden', ok);
        }
      },
    });
  });
})();
