'use strict';

// Reusable Player UI renderer & interaction controller.
// Used standalone on / and embedded inside the "Jouer" panel on /host.

window.DilemmePlayer = (() => {
  const D = window.Dilemme;

  function getFX() {
    return window.DilemmeFX || null;
  }

  function unlockFX() {
    const f = getFX();
    if (f && typeof f.unlock === 'function') f.unlock();
  }

  function playSfx(name) {
    const f = getFX();
    if (f && typeof f.play === 'function') f.play(name);
  }

  function vibrateFX(pattern) {
    const f = getFX();
    if (f && typeof f.vibrate === 'function') f.vibrate(pattern);
  }

  function createController({ container, onAfterJoin, onAction, enablePhaseFx = false }) {
    let draft = {
      roundKey: '',
      predA: null,
      guessChoice: null,
      guessBanco: false,
      targetChoice: null,
      accusedId: null,
      revealMySecret: false,
      submitting: false,
    };

    let isDraggingSlider = false;
    let lastScreenKey = '';
    let tickInterval = null;
    let activeDeadlineMs = null;

    const fxState = {
      initialized: false,
      status: null,
      phase: null,
      roundNumber: 0,
      stage: 0,
      revealKey: '',
      finishedFired: false,
      lastTickSec: null,
    };

    function notifyAction() {
      if (onAction) onAction();
    }

    function stopTickTimer() {
      if (tickInterval) {
        clearInterval(tickInterval);
        tickInterval = null;
      }
      activeDeadlineMs = null;
    }

    function syncCountdownTicks(state) {
      if (!enablePhaseFx || !state || state.status !== 'playing') {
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

    function isPlayerChampion(state) {
      if (!state || !state.me) return { isChampion: false, isTied: false };
      const lb = state.leaderboard || [];
      if (!lb.length) return { isChampion: false, isTied: false };
      const topScore = lb[0].score;
      const leaders = lb.filter((p) => p.score === topScore);
      const isLeader = leaders.some((p) => p.id === state.me.id);
      const isChampion = isLeader && (topScore > 0 || lb.length === 1);
      return { isChampion, isTied: leaders.length > 1 };
    }

    function evaluatePlayerReveal(state) {
      const round = state.round;
      const results = (round && round.results) || {};
      const breakdown = results.breakdown || [];
      const myItem = breakdown.find((b) => b.playerId === state.me.id) || null;
      const myDelta = results.deltas && state.me.id in results.deltas ? results.deltas[state.me.id] : 0;
      const maxDelta = breakdown.reduce((m, item) => Math.max(m, Number(item.delta || 0)), 0);

      if (round.mode === 'classic' && myItem) {
        if (myItem.error === 0 && myDelta > 0) {
          return {
            kind: 'big_win',
            title: '🎯 PILE POIL !',
            subtitle: `+${myDelta} pts · Lecture parfaite du groupe !`,
            tone: 'gold',
            confetti: 'medium',
          };
        }
        if (myDelta > 0 && myDelta === maxDelta && maxDelta >= 3) {
          return {
            kind: 'win',
            title: '✨ TOP SCORE !',
            subtitle: `${myItem.label} · +${myDelta} pts`,
            tone: 'win',
            confetti: 'small',
          };
        }
        if (myItem.predictionA !== null && myDelta === 0) {
          return { kind: 'lose' };
        }
      }

      if (round.mode === 'interrogation' && myItem) {
        if (myItem.banco && myItem.correct) {
          return {
            kind: 'big_win',
            title: '🔥 BANCO RÉUSSI !',
            subtitle: `+${myDelta} pts · Quelle intuition !`,
            tone: 'banco',
            confetti: 'medium',
          };
        }
        if (myItem.banco && !myItem.correct) {
          return {
            kind: 'banco_lose',
            title: '💥 BANCO RATÉ !',
            subtitle: `${D.formatDelta(myDelta)} pts… La Cible t’a eu !`,
            tone: 'lose',
          };
        }
        if (myItem.isTarget) {
          if (myItem.fooledCount >= 2 && myDelta > 0) {
            return {
              kind: 'big_win',
              title: '🎭 POKER FACE !',
              subtitle: `${myItem.fooledCount} joueurs piégés · +${myDelta} pts`,
              tone: 'gold',
              confetti: 'medium',
            };
          }
          if (myItem.fooledCount === 0) {
            return { kind: 'lose' };
          }
          if (myDelta > 0) {
            return {
              kind: 'win',
              title: '😏 BIEN BLUFFÉ !',
              subtitle: `${myItem.label} · +${myDelta} pts`,
              tone: 'win',
              confetti: 'small',
            };
          }
        } else if (myItem.correct && myDelta > 0) {
          return {
            kind: 'win',
            title: '✨ BIEN VU !',
            subtitle: `Tu as percé la Cible · +${myDelta} pts`,
            tone: 'win',
            confetti: 'small',
          };
        } else if (myItem.choice && !myItem.correct) {
          return { kind: 'lose' };
        }
      }

      if (round.mode === 'minority' && myItem) {
        if (myItem.role === 'minority') {
          if (myItem.hunterAccusations === 0 && myDelta > 0) {
            return {
              kind: 'big_win',
              title: '🥷 BLUFF PARFAIT !',
              subtitle: `0 soupçon · +${myDelta} pts !`,
              tone: 'gold',
              confetti: 'medium',
            };
          }
          if (myDelta > 0) {
            return {
              kind: 'win',
              title: '🕵️ BIEN CACHÉ !',
              subtitle: `${myItem.label} · +${myDelta} pts`,
              tone: 'win',
              confetti: 'small',
            };
          }
          if (results.minorityOutcome === 'normal') {
            return { kind: 'lose' };
          }
        } else if (myItem.role === 'majority' && myDelta > 0) {
          return {
            kind: 'win',
            title: '🔎 MINORITÉ DÉMASQUÉE !',
            subtitle: `${myItem.label} · +${myDelta} pts`,
            tone: 'win',
            confetti: 'small',
          };
        }
      }

      if (round.mode === 'debate' && myItem && myItem.isAdvocate) {
        if (myItem.won) {
          return {
            kind: 'big_win',
            title: '⚖️ DUEL REMPORTÉ !',
            subtitle: `+${myDelta} pts · ${myItem.flipped} vote${myItem.flipped > 1 ? 's' : ''} retourné${myItem.flipped > 1 ? 's' : ''} !`,
            tone: 'debate',
            confetti: 'medium',
          };
        }
        if (results.winnerSide && results.winnerSide !== 'tie') {
          return { kind: 'lose' };
        }
      }

      if (myDelta < 0) return { kind: 'lose' };
      return { kind: 'neutral' };
    }

    function handlePhaseTransitions(state) {
      if (!enablePhaseFx || !state || !state.me) return;

      const f = getFX();
      const status = state.status;
      const round = state.round || null;
      const phase = round ? round.phase : state.phase || null;
      const roundNumber = round ? Number(round.roundNumber || 0) : 0;
      const stage = state.show && state.show.active ? Number(state.show.stage || 0) : 0;
      const revealKey = phase === 'reveal' ? `${roundNumber}:reveal` : '';

      syncCountdownTicks(state);

      if (!fxState.initialized) {
        fxState.initialized = true;
        fxState.status = status;
        fxState.phase = phase;
        fxState.roundNumber = roundNumber;
        fxState.stage = stage;
        fxState.revealKey = revealKey;
        fxState.finishedFired = status === 'finished';
        return;
      }

      const prevStatus = fxState.status;
      const prevPhase = fxState.phase;
      const prevRound = fxState.roundNumber;
      const prevStage = fxState.stage;

      if (status !== 'finished') {
        fxState.finishedFired = false;
      }

      // 1. Entering final podium
      if (status === 'finished' && !fxState.finishedFired) {
        fxState.finishedFired = true;
        const { isChampion, isTied } = isPlayerChampion(state);
        if (isChampion && f && typeof f.celebrate === 'function') {
          f.celebrate({
            title: isTied ? '🏆 CO-CHAMPION !' : '🏆 CHAMPION DE LA SOIRÉE !',
            subtitle: `${state.me.score} pt${state.me.score > 1 ? 's' : ''} — Bravo ${state.me.name} !`,
            sound: 'fanfare',
            confetti: 'grand',
            fireworks: true,
            tone: 'gold',
            duration: 5000,
          });
        } else {
          playSfx('fanfare');
          if (f && typeof f.confetti === 'function') {
            f.confetti({ intensity: 'medium', originY: 0.62 });
          }
          if (f && typeof f.fireworks === 'function') {
            f.fireworks(2600);
          }
        }
      }
      // 2. Entering reveal (once per round)
      else if (phase === 'reveal' && revealKey && revealKey !== fxState.revealKey) {
        fxState.revealKey = revealKey;
        const verdict = evaluatePlayerReveal(state);
        if (verdict.kind === 'big_win' || verdict.kind === 'win') {
          if (f && typeof f.celebrate === 'function') {
            f.celebrate({
              title: verdict.title,
              subtitle: verdict.subtitle,
              sound: 'win',
              confetti: verdict.confetti,
              fireworks: false,
              tone: verdict.tone,
              duration: verdict.kind === 'big_win' ? 3400 : 2500,
            });
          } else {
            playSfx('win');
          }
        } else if (verdict.kind === 'banco_lose') {
          if (f && typeof f.celebrate === 'function') {
            f.celebrate({
              title: verdict.title,
              subtitle: verdict.subtitle,
              sound: 'lose',
              confetti: false,
              fireworks: false,
              tone: 'lose',
              duration: 2800,
            });
          } else {
            playSfx('lose');
          }
        } else if (verdict.kind === 'lose') {
          playSfx('lose');
          vibrateFX([35, 30, 35]);
        } else {
          playSfx('reveal');
          vibrateFX(20);
        }
      }
      // 3. Entering Duel d'Influence debate phases -> resonant gong!
      else if (
        (phase === 'debate_vote1' || phase === 'debate_vote2') &&
        (phase !== prevPhase || roundNumber !== prevRound)
      ) {
        playSfx('gong');
        vibrateFX([30, 40, 60]);
      }
      // 4. Game start (lobby -> playing) or new Show stage (1->2->3->4)
      else if (
        (prevStatus === 'lobby' && status === 'playing') ||
        (stage > 0 && stage !== prevStage)
      ) {
        playSfx('start');
        vibrateFX([20, 30, 20]);
      }

      fxState.status = status;
      fxState.phase = phase;
      fxState.roundNumber = roundNumber;
      fxState.stage = stage;
    }

    function syncDraft(state) {
      const round = state && state.round;
      const key = round ? `${round.roundNumber}:${round.phase}:${round.targetId || ''}` : 'none';
      if (draft.roundKey !== key) {
        draft = {
          roundKey: key,
          predA: null,
          guessChoice: null,
          guessBanco: false,
          targetChoice: null,
          accusedId: null,
          revealMySecret: false,
          submitting: false,
        };
        isDraggingSlider = false;
      }
      if (!state || !state.me || !round) return;
      if (round.phase === 'predict' && draft.predA === null) {
        if (state.me.myPrediction !== null && state.me.myPrediction !== undefined) {
          draft.predA = state.me.myPrediction;
        } else {
          draft.predA = Math.round((round.voterCount || 0) / 2);
        }
      }
      if (round.phase === 'target_vote' && state.me.isTarget && draft.targetChoice === null && state.me.myVote) {
        draft.targetChoice = state.me.myVote;
      }
      if (round.phase === 'guess_target' && state.me.myGuess && draft.guessChoice === null) {
        draft.guessChoice = state.me.myGuess.choice;
        draft.guessBanco = Boolean(state.me.myGuess.banco);
      }
      if (round.phase === 'hunt_minority' && state.me.myAccusation && draft.accusedId === null) {
        draft.accusedId = state.me.myAccusation;
      }
    }

    function renderJoinPlayersList(state) {
      if (!state || !state.players || state.players.length === 0) return '';
      return `
        <div class="join-existing-wrap">
          <p class="section-label">Déjà présents (${state.players.length})</p>
          <div class="chips-wrap">
            ${state.players
              .map(
                (p) =>
                  `<span class="player-chip"><span class="chip-dot ${p.connected ? '' : 'offline'}"></span>${D.esc(p.name)}</span>`
              )
              .join('')}
          </div>
        </div>
      `;
    }

    function renderJoinCard(state) {
      const savedName = D.getSavedName();
      return `
        <div class="card">
          <div class="round-header">
            <span class="badge badge-classic">Salon local</span>
            <span class="badge badge-neutral">1 téléphone = 1 vote</span>
          </div>
          <h1 class="card-title join-title">Rejoindre la partie</h1>
          <p class="card-subtitle">
            Entre ton pseudo — ou un nom d’équipe si vous jouez en binôme sur ce téléphone.
          </p>
          <form id="player-join-form">
            <div class="field">
              <label for="player-name-input">Pseudo ou binôme</label>
              <input
                id="player-name-input"
                class="input"
                type="text"
                maxlength="28"
                placeholder="Ex. Léa ou Léa & Tom"
                value="${D.esc(savedName)}"
                autocomplete="nickname"
                enterkeyhint="go"
                required
              />
            </div>
            <button id="player-join-btn" class="btn btn-accent btn-block" type="submit">
              Entrer dans le jeu
            </button>
          </form>
          <div id="join-existing-slot">${renderJoinPlayersList(state)}</div>
        </div>
      `;
    }

    function renderLobby(state) {
      const upcoming = D.getModeMeta(state.upcomingMode);
      const isShowMix = state.settings && state.settings.modePlan === 'mix';
      const showPreview = state.showPreview || null;
      return `
        <div class="card">
          <div class="round-header">
            <span class="badge ${upcoming.badgeClass}">
              ${isShowMix ? 'Mode Soirée · 4 Manches' : `Mode : ${D.esc(upcoming.label)}`}
            </span>
            <span class="badge badge-neutral tabular">${state.totalRounds} manche${state.totalRounds > 1 ? 's' : ''}</span>
          </div>
          <h1 class="card-title" style="font-size:1.42rem;">Bienvenue, ${D.esc(state.me.name)} !</h1>
          <p class="card-subtitle">Tu es prêt ! Regarde la TV en attendant que l’hôte lance la partie…</p>

          <div class="callout ${upcoming.calloutClass}">
            ${
              isShowMix
                ? `
                  <strong>Programme de la soirée (4 Manches)</strong>
                  <div class="lobby-stages-mini">
                    <span class="stage-mini-pill">1. Échauffement</span>
                    <span class="stage-mini-pill">2. Vos Dilemmes</span>
                    <span class="stage-mini-pill">3. La Cible (Oui/Non)</span>
                    <span class="stage-mini-pill">4. Duels d’Influence</span>
                  </div>
                  ${showPreview && showPreview.summary ? `<div class="lobby-preview-note">${D.esc(showPreview.summary)}</div>` : ''}
                `
                : `
                  <strong>${D.esc(upcoming.label)}</strong>
                  ${D.esc(upcoming.desc)}
                `
            }
          </div>

          <p class="section-label">Joueurs connectés (${state.players.length})</p>
          <div class="chips-wrap">
            ${state.players
              .map(
                (p) => `
              <span class="player-chip ${p.id === state.me.id ? 'acted' : ''} ${p.connected ? '' : 'offline'}">
                <span class="chip-dot ${p.connected ? '' : 'offline'}"></span>
                ${D.esc(p.name)}${p.id === state.me.id ? ' (toi)' : ''}
              </span>
            `
              )
              .join('')}
          </div>
        </div>
      `;
    }

    function renderWaitingProgress(round) {
      const pct =
        round.expectedCount > 0 ? Math.min(100, Math.round((round.actedCount / round.expectedCount) * 100)) : 0;
      return `
        <div class="waiting-progress-wrap" data-progress-slot="1">
          <div class="inline-row waiting-progress-head">
            <span>Progression du groupe</span>
            <span class="tabular" data-progress-count="1">${round.actedCount} / ${round.expectedCount}</span>
          </div>
          <div class="progress-track">
            <div class="progress-fill" data-progress-fill="1" style="width:${pct}%"></div>
          </div>
        </div>
      `;
    }

    function renderClassicVote(state) {
      const round = state.round;
      const myVote = state.me.myVote;
      return `
        <div class="card">
          <div class="round-header">
            <span class="badge badge-classic">Le Panel · Vote secret</span>
            <span class="badge badge-neutral tabular">Manche ${round.roundNumber} / ${state.totalRounds}</span>
          </div>
          <h2 class="dilemma-prompt">${D.esc(round.dilemma.prompt)}</h2>
          <div class="options-stack">
            <button type="button" class="option-card opt-a ${myVote === 'A' ? 'selected' : ''}" data-action="vote" data-choice="A">
              <span class="option-letter">A</span>
              <span class="option-text">${D.esc(round.dilemma.optionA)}</span>
              ${myVote === 'A' ? '<span class="option-check" aria-hidden="true">✓</span>' : ''}
            </button>
            <button type="button" class="option-card opt-b ${myVote === 'B' ? 'selected' : ''}" data-action="vote" data-choice="B">
              <span class="option-letter">B</span>
              <span class="option-text">${D.esc(round.dilemma.optionB)}</span>
              ${myVote === 'B' ? '<span class="option-check" aria-hidden="true">✓</span>' : ''}
            </button>
          </div>
          ${
            myVote
              ? `<p class="vote-confirm-msg">✓ Vote enregistré (${myVote}) — tu peux encore le modifier.</p>`
              : ''
          }
          ${renderWaitingProgress(round)}
        </div>
      `;
    }

    function renderClassicPredict(state) {
      const round = state.round;
      const total = Math.max(0, round.voterCount || 0);
      const valA = Math.max(0, Math.min(total, draft.predA ?? Math.round(total / 2)));
      const valB = total - valA;
      const pct = total > 0 ? Math.round((valA / total) * 100) : 50;
      const confirmed = state.me.myPrediction !== null && state.me.myPrediction !== undefined;
      const s = state.settings;

      return `
        <div class="card">
          <div class="round-header">
            <span class="badge badge-classic">Le Panel · Prédiction</span>
            <span class="badge badge-neutral tabular">Manche ${round.roundNumber} / ${state.totalRounds}</span>
          </div>
          <p class="card-subtitle" style="margin-bottom:8px;">${D.esc(round.dilemma.prompt)}</p>
          <h2 class="dilemma-prompt" style="font-size:1.18rem;margin-bottom:12px;">
            Sur ${total} votant${total > 1 ? 's' : ''}, combien ont choisi A ou B ?
          </h2>
          ${
            state.me.myVote
              ? `
            <div style="margin-bottom:14px;">
              <span class="badge ${state.me.myVote === 'A' ? 'badge-a' : 'badge-b'}">
                Rappel : tu as voté ${state.me.myVote}
              </span>
            </div>
          `
              : ''
          }

          <div class="mirror-readout">
            <div class="mirror-side a">
              <div class="mirror-num" id="mirror-num-a">${valA}</div>
              <div class="mirror-label">pour A</div>
              <div class="mirror-opt-preview">${D.esc(round.dilemma.optionA)}</div>
            </div>
            <div class="mirror-sep">·</div>
            <div class="mirror-side b">
              <div class="mirror-num" id="mirror-num-b">${valB}</div>
              <div class="mirror-label">pour B</div>
              <div class="mirror-opt-preview">${D.esc(round.dilemma.optionB)}</div>
            </div>
          </div>

          <div class="slider-row">
            <button type="button" class="step-btn" id="pred-minus" aria-label="Retirer 1 à A" ${total === 0 ? 'disabled' : ''}>−</button>
            <input
              type="range"
              id="pred-slider"
              class="range-input"
              min="0"
              max="${total}"
              step="1"
              value="${valA}"
              style="--pct:${pct}%"
              aria-label="Nombre de votes pour A"
              ${total === 0 ? 'disabled' : ''}
            />
            <button type="button" class="step-btn" id="pred-plus" aria-label="Ajouter 1 à A" ${total === 0 ? 'disabled' : ''}>+</button>
          </div>

          <button type="button" id="pred-submit-btn" class="btn btn-accent btn-block">
            ${confirmed ? `Mettre à jour (${valA} A · ${valB} B)` : `Valider (${valA} A · ${valB} B)`}
          </button>
          <p class="card-subtitle" style="margin:10px 0 0;font-size:0.8rem;text-align:center;">
            Pile poil +${s.classicExact} · ±1 → +${s.classicOff1} · ±2 → +${s.classicOff2}
          </p>
          ${
            confirmed
              ? `<p class="vote-confirm-msg">✓ Prédiction enregistrée (${state.me.myPrediction} A · ${total - state.me.myPrediction} B)</p>`
              : ''
          }
          ${renderWaitingProgress(round)}
        </div>
      `;
    }

    function renderTargetVote(state) {
      const round = state.round;
      if (state.me.isTarget) {
        const chosen = draft.targetChoice;
        return `
          <div class="card">
            <div class="round-header">
              <span class="badge badge-interrogation">🎯 Tu es la Cible !</span>
              <span class="badge badge-neutral tabular">Manche ${round.roundNumber} / ${state.totalRounds}</span>
            </div>
            <div class="callout callout-interrogation">
              <strong>Cache ton écran !</strong>
              Choisis secrètement A ou B et verrouille ton choix. Ensuite, réponds uniquement par <strong>Oui ou Non</strong> aux questions du groupe.
            </div>
            <h2 class="dilemma-prompt">${D.esc(round.dilemma.prompt)}</h2>
            <div class="options-stack">
              <button type="button" class="option-card opt-a ${chosen === 'A' ? 'selected' : ''}" data-action="target-pick" data-choice="A">
                <span class="option-letter">A</span>
                <span class="option-text">${D.esc(round.dilemma.optionA)}</span>
                ${chosen === 'A' ? '<span class="option-check" aria-hidden="true">✓</span>' : ''}
              </button>
              <button type="button" class="option-card opt-b ${chosen === 'B' ? 'selected' : ''}" data-action="target-pick" data-choice="B">
                <span class="option-letter">B</span>
                <span class="option-text">${D.esc(round.dilemma.optionB)}</span>
                ${chosen === 'B' ? '<span class="option-check" aria-hidden="true">✓</span>' : ''}
              </button>
            </div>
            <button type="button" id="target-lock-btn" class="btn btn-accent btn-block" style="margin-top:14px;" ${chosen ? '' : 'disabled'}>
              🔒 Verrouiller mon choix secret (${chosen || '…'})
            </button>
          </div>
        `;
      }

      return `
        <div class="card">
          <div class="round-header">
            <span class="badge badge-interrogation">L’Interrogatoire</span>
            <span class="badge badge-neutral tabular">Manche ${round.roundNumber} / ${state.totalRounds}</span>
          </div>
          <div class="callout callout-interrogation">
            <strong>🎯 La Cible est ${D.esc(round.targetName || '…')}</strong>
            Attends qu’elle verrouille son choix secret, puis posez-lui vos questions (elle ne répond que par <strong>Oui ou Non</strong>) !
          </div>
          <h2 class="dilemma-prompt">${D.esc(round.dilemma.prompt)}</h2>
          <div class="options-stack">
            <div class="option-card opt-a option-readonly">
              <span class="option-letter">A</span>
              <span class="option-text">${D.esc(round.dilemma.optionA)}</span>
            </div>
            <div class="option-card opt-b option-readonly">
              <span class="option-letter">B</span>
              <span class="option-text">${D.esc(round.dilemma.optionB)}</span>
            </div>
          </div>
        </div>
      `;
    }

    function renderGuessTarget(state) {
      const round = state.round;
      const s = state.settings;
      if (state.me.isTarget) {
        const myChoice = state.me.myVote;
        return `
          <div class="card">
            <div class="round-header">
              <span class="badge badge-interrogation">🎯 Tu es la Cible</span>
              <span class="badge badge-neutral tabular">Manche ${round.roundNumber} / ${state.totalRounds}</span>
            </div>
            <h2 class="dilemma-prompt">Choix verrouillé !</h2>
            <div class="callout callout-interrogation">
              <strong>Règle d’or : Oui ou Non uniquement !</strong>
              Garde ton poker face pendant que les autres essaient de deviner ton choix.
              Tu gagnes <strong>+${s.interrogationTargetPerFooled} pt par joueur piégé</strong> (max +${s.interrogationTargetMax}).
            </div>
            ${
              myChoice
                ? `
              <div class="secret-choice-wrap">
                <button type="button" id="toggle-secret-choice-btn" class="secret-choice-pill ${draft.revealMySecret ? (myChoice === 'A' ? 'revealed-a' : 'revealed-b') : ''}">
                  ${
                    draft.revealMySecret
                      ? `👁️ Ton choix secret : <strong>${D.esc(myChoice)}</strong> (toucher pour masquer)`
                      : '🔒 Ton choix secret : ••• (toucher pour vérifier)'
                  }
                </button>
              </div>
            `
                : ''
            }
            ${renderWaitingProgress(round)}
          </div>
        `;
      }

      const chosen = draft.guessChoice;
      const banco = draft.guessBanco;
      const saved = state.me.myGuess;

      return `
        <div class="card">
          <div class="round-header">
            <span class="badge badge-interrogation">Interrogatoire · Pariez !</span>
            <span class="badge badge-neutral tabular">Manche ${round.roundNumber} / ${state.totalRounds}</span>
          </div>
          <p class="card-subtitle" style="margin-bottom:6px;">
            Qu’a choisi <strong>${D.esc(round.targetName || 'la Cible')}</strong> ?
          </p>
          <h2 class="dilemma-prompt">${D.esc(round.dilemma.prompt)}</h2>
          <div class="options-stack">
            <button type="button" class="option-card opt-a ${chosen === 'A' ? 'selected' : ''}" data-action="guess-pick" data-choice="A">
              <span class="option-letter">A</span>
              <span class="option-text">${D.esc(round.dilemma.optionA)}</span>
              ${chosen === 'A' ? '<span class="option-check" aria-hidden="true">✓</span>' : ''}
            </button>
            <button type="button" class="option-card opt-b ${chosen === 'B' ? 'selected' : ''}" data-action="guess-pick" data-choice="B">
              <span class="option-letter">B</span>
              <span class="option-text">${D.esc(round.dilemma.optionB)}</span>
              ${chosen === 'B' ? '<span class="option-check" aria-hidden="true">✓</span>' : ''}
            </button>
          </div>

          <button type="button" id="banco-toggle-btn" class="banco-toggle ${banco ? 'active' : ''}" aria-pressed="${banco ? 'true' : 'false'}">
            <div>
              <strong>🔥 Banco — Sûr à 100 % ?</strong>
              <span style="font-size:0.82rem;opacity:0.88;">Juste : +${s.interrogationBancoWin} pts · Faux : ${D.formatDelta(s.interrogationBancoLoss)} pts</span>
            </div>
            <span class="badge ${banco ? 'badge-interrogation' : 'badge-neutral'}">${banco ? 'ACTIF' : 'OFF'}</span>
          </button>

          <button type="button" id="guess-submit-btn" class="btn btn-accent btn-block" style="margin-top:12px;" ${chosen ? '' : 'disabled'}>
            ${saved ? 'Mettre à jour mon pari' : 'Valider mon pari'}${chosen ? ` (${chosen}${banco ? ' · Banco' : ''})` : ''}
          </button>
          ${
            saved
              ? `<p class="vote-confirm-msg">✓ Pari enregistré : ${saved.choice}${saved.banco ? ' (Banco 🔥)' : ''}</p>`
              : ''
          }
          ${renderWaitingProgress(round)}
        </div>
      `;
    }

    function renderMinorityVote(state) {
      const round = state.round;
      const myVote = state.me.myVote;
      return `
        <div class="card">
          <div class="round-header">
            <span class="badge badge-minority">Démasque la Minorité · Vote</span>
            <span class="badge badge-neutral tabular">Manche ${round.roundNumber} / ${state.totalRounds}</span>
          </div>
          <p class="card-subtitle" style="margin-bottom:10px;">
            Réponds sincèrement. Si tu es dans la minorité, il faudra ensuite <strong>bluffer</strong> pour passer inaperçu !
          </p>
          <h2 class="dilemma-prompt">${D.esc(round.dilemma.prompt)}</h2>
          <div class="options-stack">
            <button type="button" class="option-card opt-a ${myVote === 'A' ? 'selected' : ''}" data-action="vote" data-choice="A">
              <span class="option-letter">A</span>
              <span class="option-text">${D.esc(round.dilemma.optionA)}</span>
              ${myVote === 'A' ? '<span class="option-check" aria-hidden="true">✓</span>' : ''}
            </button>
            <button type="button" class="option-card opt-b ${myVote === 'B' ? 'selected' : ''}" data-action="vote" data-choice="B">
              <span class="option-letter">B</span>
              <span class="option-text">${D.esc(round.dilemma.optionB)}</span>
              ${myVote === 'B' ? '<span class="option-check" aria-hidden="true">✓</span>' : ''}
            </button>
          </div>
          ${myVote ? `<p class="vote-confirm-msg">✓ Vote secret enregistré (${myVote}).</p>` : ''}
          ${renderWaitingProgress(round)}
        </div>
      `;
    }

    function renderHuntMinority(state) {
      const round = state.round;
      const counts = round.counts || { A: 0, B: 0 };
      const minChoice = round.minorityChoice;
      const minCount = minChoice === 'A' ? counts.A : counts.B;
      const isMinority = state.me.isMinority;
      const suspects = state.players.filter((p) => p.id !== state.me.id);
      const saved = state.me.myAccusation;
      const s = state.settings;

      return `
        <div class="card">
          <div class="round-header">
            <span class="badge badge-minority">Démasque la Minorité · Enquête</span>
            <span class="badge badge-neutral tabular">Manche ${round.roundNumber} / ${state.totalRounds}</span>
          </div>

          ${D.renderSplitBar(counts, round.dilemma)}

          <div class="callout ${isMinority ? 'callout-interrogation' : 'callout-minority'}">
            ${
              isMinority
                ? `
              <strong>🤫 Chut… Tu fais partie de la minorité (${minChoice}) !</strong>
              Bluffe à l’oral et désigne quelqu’un pour donner le change.
              0 soupçon : <strong>+${s.minorityBluffZero} pts</strong> · 1 soupçon : <strong>+${s.minorityBluffOne} pts</strong>.
            `
                : `
              <strong>🔎 Chasse à la minorité !</strong>
              ${minCount} joueur${minCount > 1 ? 's ont' : ' a'} voté <strong>${minChoice}</strong>.
              Débattez à l’oral et désigne 1 joueur que tu soupçonnes (<strong>+${s.minorityHunterCorrect} pts</strong> si juste).
            `
            }
          </div>

          ${
            suspects.length > 0
              ? `
            <div class="suspect-grid">
              ${suspects
                .map(
                  (p) => `
                <button
                  type="button"
                  class="suspect-chip ${draft.accusedId === p.id ? 'selected' : ''}"
                  data-action="accuse-pick"
                  data-player-id="${D.esc(p.id)}"
                >
                  ${D.esc(p.name)}
                </button>
              `
                )
                .join('')}
            </div>

            <button type="button" id="accuse-submit-btn" class="btn btn-accent btn-block" ${draft.accusedId ? '' : 'disabled'}>
              ${saved ? 'Modifier mon soupçon' : 'Désigner ce joueur'}
            </button>
            ${saved ? '<p class="vote-confirm-msg">✓ Soupçon enregistré.</p>' : ''}
          `
              : '<p class="card-subtitle" style="text-align:center;">Aucun autre joueur à désigner.</p>'
          }
          ${renderWaitingProgress(round)}
        </div>
      `;
    }

    function renderWriteDilemmas(state) {
      const show = state.show || {};
      const authors = show.authors || [];
      const submittedCount = show.submittedCount || 0;
      const total = authors.length;
      const pct = total > 0 ? Math.min(100, Math.round((submittedCount / total) * 100)) : 0;

      if (state.me.isAuthor) {
        const saved = state.me.myWrittenDilemma;
        return `
          <div class="card">
            ${D.renderStageBar(show)}
            <div class="round-header">
              <span class="badge badge-classic">✍️ Tu es auteur !</span>
              <span class="badge badge-neutral tabular" data-write-count="1">${submittedCount} / ${total} écrits</span>
            </div>
            <h2 class="dilemma-prompt" style="font-size:1.25rem;margin-bottom:8px;">
              Invente ton pire dilemme !
            </h2>
            <p class="card-subtitle">
              Il restera <strong>100 % anonyme</strong> jusqu’à la révélation des votes.
            </p>
            <form id="write-dilemma-form">
              <div class="field">
                <label for="write-prompt">Question / contexte (optionnel)</label>
                <input id="write-prompt" class="input" type="text" maxlength="180" placeholder="Tu préfères…" value="${D.esc(saved ? saved.prompt : '')}" />
              </div>
              <div class="field">
                <label for="write-opt-a" style="color:var(--opt-a-dark);">Option A</label>
                <input id="write-opt-a" class="input" type="text" maxlength="140" placeholder="Première option…" value="${D.esc(saved ? saved.optionA : '')}" required />
              </div>
              <div class="field">
                <label for="write-opt-b" style="color:var(--opt-b-dark);">Option B</label>
                <input id="write-opt-b" class="input" type="text" maxlength="140" placeholder="Deuxième option…" value="${D.esc(saved ? saved.optionB : '')}" required />
              </div>
              <button id="write-submit-btn" class="btn btn-accent btn-block" type="submit">
                ${saved ? 'Mettre à jour mon dilemme' : 'Envoyer mon dilemme secret'}
              </button>
            </form>
            ${
              saved
                ? '<p class="vote-confirm-msg">✓ Dilemme envoyé ! En attente des autres auteurs…</p>'
                : ''
            }
            <div style="margin-top:14px;">
              <div class="progress-track"><div class="progress-fill" data-write-fill="1" style="width:${pct}%"></div></div>
            </div>
          </div>
        `;
      }

      return `
        <div class="card">
          ${D.renderStageBar(show)}
          <div class="round-header">
            <span class="badge badge-classic">✍️ Écriture en cours</span>
            <span class="badge badge-neutral tabular">${submittedCount} / ${total} écrits</span>
          </div>
          <h2 class="dilemma-prompt" style="font-size:1.25rem;margin-bottom:8px;">
            Les auteurs inventent vos prochains dilemmes…
          </h2>
          <p class="card-subtitle">
            Chaque dilemme sera joué anonymement juste après, puis son auteur sera révélé par surprise !
          </p>
          <div class="chips-wrap" style="margin-bottom:14px;">
            ${authors
              .map(
                (a) => `
              <span class="player-chip ${a.submitted ? 'acted' : ''}">
                ${a.submitted ? '✓ ' : '✍️ '}${D.esc(a.name)}
              </span>
            `
              )
              .join('')}
          </div>
          <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
        </div>
      `;
    }

    function renderDebateVote1(state) {
      const round = state.round;
      const side = state.me.advocateSide;
      const s = state.settings;
      if (side) {
        return `
          <div class="card">
            ${D.renderStageBar(state.show)}
            <div class="round-header">
              <span class="badge badge-debate">⚖️ Duel · Avocat du camp ${D.esc(side)}</span>
            </div>
            <div class="callout callout-debate">
              <strong>Tu défends l’option ${D.esc(side)} !</strong>
              Le jury vote une première fois en secret. Prépare ton meilleur plaidoyer pour retourner le maximum de personnes !
              (+${s.debatePerFlip} pts par vote retourné · +${s.debateWinBonus} victoire, max ${s.debateMaxPoints})
            </div>
            <h2 class="dilemma-prompt">${D.esc(round.dilemma.prompt)}</h2>
            <div class="options-stack">
              <div class="option-card opt-${side.toLowerCase()} selected option-readonly">
                <span class="option-letter">${D.esc(side)}</span>
                <span class="option-text">${D.esc(side === 'A' ? round.dilemma.optionA : round.dilemma.optionB)}</span>
              </div>
              <div class="option-card opt-${side === 'A' ? 'b' : 'a'} option-readonly" style="opacity:0.65;">
                <span class="option-letter">${side === 'A' ? 'B' : 'A'}</span>
                <span class="option-text">${D.esc(side === 'A' ? round.dilemma.optionB : round.dilemma.optionA)}</span>
              </div>
            </div>
            ${renderWaitingProgress(round)}
          </div>
        `;
      }

      const myVote = state.me.myVote;
      return `
        <div class="card">
          ${D.renderStageBar(state.show)}
          <div class="round-header">
            <span class="badge badge-debate">⚖️ Duel · 1er vote (avant débat)</span>
          </div>
          <div class="inline-row" style="flex-wrap:wrap;gap:6px;margin-bottom:10px;">
            <span class="advocate-tag a">A · ${D.esc(round.advocateAName || '—')}</span>
            <span class="advocate-tag b">B · ${D.esc(round.advocateBName || '—')}</span>
          </div>
          <h2 class="dilemma-prompt">${D.esc(round.dilemma.prompt)}</h2>
          <div class="options-stack">
            <button type="button" class="option-card opt-a ${myVote === 'A' ? 'selected' : ''}" data-action="vote" data-choice="A">
              <span class="option-letter">A</span>
              <span class="option-text">${D.esc(round.dilemma.optionA)}</span>
              ${myVote === 'A' ? '<span class="option-check" aria-hidden="true">✓</span>' : ''}
            </button>
            <button type="button" class="option-card opt-b ${myVote === 'B' ? 'selected' : ''}" data-action="vote" data-choice="B">
              <span class="option-letter">B</span>
              <span class="option-text">${D.esc(round.dilemma.optionB)}</span>
              ${myVote === 'B' ? '<span class="option-check" aria-hidden="true">✓</span>' : ''}
            </button>
          </div>
          ${
            myVote
              ? `<p class="vote-confirm-msg">✓ 1er vote enregistré (${myVote}) — écoute ensuite les plaidoyers !</p>`
              : ''
          }
          ${renderWaitingProgress(round)}
        </div>
      `;
    }

    function renderDebateVote2(state) {
      const round = state.round;
      const side = state.me.advocateSide;
      if (side) {
        return `
          <div class="card">
            ${D.renderStageBar(state.show)}
            <div class="round-header">
              <span class="badge badge-debate">🎤 Duel · Place aux plaidoyers !</span>
            </div>
            ${round.countsBefore ? D.renderSplitBar(round.countsBefore, null) : ''}
            <div class="callout callout-debate">
              <strong>Défends l’option ${D.esc(side)} à l’oral !</strong>
              Convaincs le jury de voter <strong>${D.esc(side)}</strong> au vote final.
            </div>
            <p class="card-subtitle" style="margin-bottom:6px;font-weight:700;">${D.esc(round.dilemma.prompt)}</p>
            <div class="option-card opt-${side.toLowerCase()} selected option-readonly" style="margin-bottom:4px;">
              <span class="option-letter">${D.esc(side)}</span>
              <span class="option-text">${D.esc(side === 'A' ? round.dilemma.optionA : round.dilemma.optionB)}</span>
            </div>
            ${renderWaitingProgress(round)}
          </div>
        `;
      }

      const myVote = state.me.myVote;
      return `
        <div class="card">
          ${D.renderStageBar(state.show)}
          <div class="round-header">
            <span class="badge badge-debate">⚖️ Duel · Vote final (après débat)</span>
          </div>
          ${
            round.countsBefore
              ? `<span class="dual-bar-tag">Score initial avant plaidoyers</span>${D.renderSplitBar(round.countsBefore, null)}`
              : ''
          }
          <div class="inline-row" style="flex-wrap:wrap;gap:6px;margin-bottom:10px;">
            <span class="advocate-tag a">A · ${D.esc(round.advocateAName || '—')}</span>
            <span class="advocate-tag b">B · ${D.esc(round.advocateBName || '—')}</span>
            ${state.me.myVoteBefore ? `<span class="badge badge-neutral">Ton 1er vote : ${D.esc(state.me.myVoteBefore)}</span>` : ''}
          </div>
          <h2 class="dilemma-prompt" style="font-size:1.15rem;margin-bottom:12px;">
            Après les plaidoyers, quel camp choisis-tu ?
          </h2>
          <div class="options-stack">
            <button type="button" class="option-card opt-a ${myVote === 'A' ? 'selected' : ''}" data-action="vote" data-choice="A">
              <span class="option-letter">A</span>
              <span class="option-text">${D.esc(round.dilemma.optionA)}</span>
              ${myVote === 'A' ? '<span class="option-check" aria-hidden="true">✓</span>' : ''}
            </button>
            <button type="button" class="option-card opt-b ${myVote === 'B' ? 'selected' : ''}" data-action="vote" data-choice="B">
              <span class="option-letter">B</span>
              <span class="option-text">${D.esc(round.dilemma.optionB)}</span>
              ${myVote === 'B' ? '<span class="option-check" aria-hidden="true">✓</span>' : ''}
            </button>
          </div>
          ${myVote ? `<p class="vote-confirm-msg">✓ Vote final enregistré (${myVote}).</p>` : ''}
          ${renderWaitingProgress(round)}
        </div>
      `;
    }

    function renderReveal(state) {
      const round = state.round;
      const results = round.results || {};
      const meta = D.getModeMeta(round.mode);
      const myDelta = results.deltas && state.me.id in results.deltas ? results.deltas[state.me.id] : 0;
      const myItem = (results.breakdown || []).find((b) => b.playerId === state.me.id);
      const verdict = evaluatePlayerReveal(state);
      const heroClass =
        verdict.kind === 'big_win'
          ? 'positive jackpot'
          : myDelta > 0
            ? 'positive'
            : myDelta < 0
              ? 'negative'
              : '';

      let headline = '';
      if (round.mode === 'classic') {
        headline = D.renderSplitBar(results.counts, round.dilemma);
      } else if (round.mode === 'interrogation') {
        const tc = results.targetChoice;
        headline = `
          <div class="callout callout-interrogation" style="text-align:center;">
            <strong>🎯 ${D.esc(round.targetName || 'La Cible')} avait choisi ${D.esc(tc || '?')} !</strong>
            <div style="font-size:1.08rem;font-weight:800;margin-top:4px;">
              ${tc === 'A' ? D.esc(round.dilemma.optionA) : tc === 'B' ? D.esc(round.dilemma.optionB) : '—'}
            </div>
          </div>
        `;
      } else if (round.mode === 'minority') {
        if (results.minorityOutcome === 'unanimous') {
          headline = `
            ${D.renderSplitBar(results.counts, round.dilemma)}
            <div class="callout callout-ok"><strong>Unanimité !</strong> Tout le monde a voté pareil — pas de minorité à démasquer.</div>
          `;
        } else if (results.minorityOutcome === 'tie') {
          headline = `
            ${D.renderSplitBar(results.counts, round.dilemma)}
            <div class="callout callout-classic"><strong>Égalité parfaite 50/50 !</strong> Deux camps égaux — manche neutre.</div>
          `;
        } else {
          const names = (results.minorityPlayers || []).map((p) => p.name).join(', ');
          headline = `
            ${D.renderSplitBar(results.counts, round.dilemma)}
            <div class="callout callout-minority">
              <strong>La minorité (camp ${D.esc(results.minorityChoice)}) était :</strong>
              <span style="font-size:1.06rem;font-weight:800;">${D.esc(names || '—')}</span>
            </div>
          `;
        }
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
        headline = `
          <div class="callout callout-debate ${winnerName ? 'fx-winner-pulse' : ''}" style="text-align:center;">
            ${
              winnerName
                ? `
              <strong>🏆 ${D.esc(winnerName)} (camp ${D.esc(results.winnerSide)}) remporte le duel !</strong>
              ${winFlips} vote${winFlips > 1 ? 's' : ''} retourné${winFlips > 1 ? 's' : ''} en sa faveur.
            `
                : `
              <strong>Égalité !</strong>
              ${results.flippedToA || 0} vers A · ${results.flippedToB || 0} vers B.
            `
            }
          </div>
          ${D.renderDualSplitBars(results.countsBefore, results.countsAfter || results.counts, round.dilemma)}
        `;
      }

      const showHero = round.mode !== 'debate' || Boolean(myItem);

      return `
        <div class="card">
          ${D.renderStageBar(state.show)}
          <div class="round-header">
            <span class="badge ${meta.badgeClass}">${D.esc(meta.label)} · Révélation</span>
            <span class="badge badge-neutral tabular">Manche ${round.roundNumber} / ${state.totalRounds}</span>
          </div>

          <p class="card-subtitle" style="margin-bottom:8px;font-weight:700;color:var(--ink);">${D.esc(round.dilemma.prompt)}</p>
          ${
            results.authorName
              ? `<div class="author-reveal-badge">✍️ Dilemme secret écrit par <strong>${D.esc(results.authorName)}</strong> !</div>`
              : ''
          }

          ${
            showHero
              ? `
            <div class="delta-hero ${heroClass}">
              <div>
                <div style="font-size:0.8rem;opacity:0.88;font-weight:700;">Ton résultat</div>
                <div style="font-size:1.05rem;font-weight:800;">${D.esc(myItem ? myItem.label : '—')}</div>
              </div>
              <div class="points ${myDelta > 0 ? 'fx-score-pop' : ''}">${D.formatDelta(myDelta)} pt${Math.abs(myDelta) > 1 ? 's' : ''}</div>
            </div>
          `
              : ''
          }

          ${headline}
          ${round.votesRevealed && round.votersByOption ? D.renderVotersByOption(round.votersByOption) : ''}

          <div style="margin-top:16px;">
            <p class="section-label">Détail de la manche</p>
            ${D.renderBreakdown(round, state.me.id)}
          </div>

          <div style="margin-top:18px;">
            <p class="section-label">Classement général</p>
            ${D.renderLeaderboard(state.leaderboard, state.me.id)}
          </div>
          <p class="card-subtitle" style="margin:14px 0 0;text-align:center;font-size:0.86rem;">
            En attente que l’hôte lance l’étape suivante…
          </p>
        </div>
      `;
    }

    function renderFinished(state) {
      const { isChampion, isTied } = isPlayerChampion(state);
      return `
        <div class="card">
          <div class="round-header">
            <span class="badge badge-ok">🎉 Partie terminée</span>
            <span class="badge badge-neutral tabular">${state.roundIndex} manche${state.roundIndex > 1 ? 's' : ''}</span>
          </div>
          ${
            isChampion
              ? `
            <div class="champion-banner fx-winner-pulse fx-podium-glow">
              <div class="champion-banner-title">${isTied ? '🏆 CO-CHAMPION DE LA SOIRÉE !' : '🏆 CHAMPION DE LA SOIRÉE !'}</div>
              <div class="champion-banner-sub">Bravo ${D.esc(state.me.name)} · ${state.me.score} pt${state.me.score > 1 ? 's' : ''}</div>
            </div>
          `
              : ''
          }
          <h1 class="card-title" style="font-size:1.55rem;text-align:center;">Podium final</h1>
          <div class="podium-wrap fx-podium-glow podium-animate">
            ${D.renderPodium(state.leaderboard)}
          </div>
          ${D.renderLeaderboard(state.leaderboard, state.me.id)}
          ${D.renderAwards(state.awards)}
        </div>
      `;
    }

    function bindEvents(state) {
      const joinForm = container.querySelector('#player-join-form');
      if (joinForm) {
        joinForm.addEventListener('submit', async (e) => {
          e.preventDefault();
          unlockFX();
          const input = container.querySelector('#player-name-input');
          const btn = container.querySelector('#player-join-btn');
          const name = input ? input.value.trim() : '';
          if (!name) return;
          if (btn) btn.disabled = true;
          try {
            const res = await D.api('/api/join', {
              method: 'POST',
              body: { name, token: D.getToken() || undefined },
            });
            D.setToken(res.token);
            D.setSavedName(res.name);
            playSfx('join');
            vibrateFX(20);
            D.showToast(`Bienvenue ${res.name} !`, 'ok');
            if (onAfterJoin) onAfterJoin(res);
          } catch (err) {
            D.showToast(err.message, 'error');
            if (btn) btn.disabled = false;
          }
        });
        return;
      }

      container.querySelectorAll('[data-action="vote"]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          unlockFX();
          const choice = btn.getAttribute('data-choice');
          try {
            await D.api('/api/action/vote', {
              method: 'POST',
              body: { choice },
            });
            playSfx('vote');
            vibrateFX(15);
            notifyAction();
          } catch (err) {
            D.showToast(err.message, 'error');
          }
        });
      });

      const slider = container.querySelector('#pred-slider');
      if (slider && state.round) {
        const total = Math.max(0, state.round.voterCount || 0);
        const updateMirror = (val) => {
          const v = Math.max(0, Math.min(total, Number(val)));
          draft.predA = v;
          const pct = total > 0 ? Math.round((v / total) * 100) : 50;
          slider.value = String(v);
          slider.style.setProperty('--pct', `${pct}%`);
          const elA = container.querySelector('#mirror-num-a');
          const elB = container.querySelector('#mirror-num-b');
          const sub = container.querySelector('#pred-submit-btn');
          if (elA) elA.textContent = String(v);
          if (elB) elB.textContent = String(total - v);
          if (sub) {
            const confirmed = state.me.myPrediction !== null && state.me.myPrediction !== undefined;
            sub.textContent = confirmed
              ? `Mettre à jour (${v} A · ${total - v} B)`
              : `Valider (${v} A · ${total - v} B)`;
          }
        };
        const endDrag = () => {
          isDraggingSlider = false;
        };
        slider.addEventListener('pointerdown', () => {
          isDraggingSlider = true;
          unlockFX();
        });
        slider.addEventListener('touchstart', () => {
          isDraggingSlider = true;
          unlockFX();
        }, { passive: true });
        slider.addEventListener('pointerup', endDrag);
        slider.addEventListener('pointercancel', endDrag);
        slider.addEventListener('touchend', endDrag);
        slider.addEventListener('change', endDrag);
        slider.addEventListener('input', () => updateMirror(slider.value));

        const minus = container.querySelector('#pred-minus');
        const plus = container.querySelector('#pred-plus');
        if (minus) {
          minus.addEventListener('click', () => {
            unlockFX();
            vibrateFX(8);
            updateMirror((draft.predA ?? 0) - 1);
          });
        }
        if (plus) {
          plus.addEventListener('click', () => {
            unlockFX();
            vibrateFX(8);
            updateMirror((draft.predA ?? 0) + 1);
          });
        }

        const submit = container.querySelector('#pred-submit-btn');
        if (submit) {
          submit.addEventListener('click', async () => {
            unlockFX();
            submit.disabled = true;
            try {
              await D.api('/api/action/predict', {
                method: 'POST',
                body: { countForA: draft.predA ?? 0 },
              });
              playSfx('vote');
              vibrateFX(18);
              D.showToast('Prédiction enregistrée !', 'ok');
              notifyAction();
            } catch (err) {
              D.showToast(err.message, 'error');
              submit.disabled = false;
            }
          });
        }
      }

      container.querySelectorAll('[data-action="target-pick"]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          unlockFX();
          draft.targetChoice = btn.getAttribute('data-choice');
          vibrateFX(12);
          render(state);
          try {
            await D.api('/api/action/vote', {
              method: 'POST',
              body: { choice: draft.targetChoice, lock: false },
            });
            playSfx('vote');
            notifyAction();
          } catch (err) {
            D.showToast(err.message, 'error');
          }
        });
      });

      const lockBtn = container.querySelector('#target-lock-btn');
      if (lockBtn) {
        lockBtn.addEventListener('click', async () => {
          if (!draft.targetChoice) return;
          unlockFX();
          lockBtn.disabled = true;
          try {
            await D.api('/api/action/vote', {
              method: 'POST',
              body: { choice: draft.targetChoice, lock: true },
            });
            playSfx('vote');
            vibrateFX([18, 25, 25]);
            D.showToast('Choix verrouillé ! Place à l’interrogatoire.', 'ok');
            notifyAction();
          } catch (err) {
            D.showToast(err.message, 'error');
            lockBtn.disabled = false;
          }
        });
      }

      const secretToggleBtn = container.querySelector('#toggle-secret-choice-btn');
      if (secretToggleBtn) {
        secretToggleBtn.addEventListener('click', () => {
          draft.revealMySecret = !draft.revealMySecret;
          vibrateFX(10);
          render(state);
        });
      }

      container.querySelectorAll('[data-action="guess-pick"]').forEach((btn) => {
        btn.addEventListener('click', () => {
          unlockFX();
          draft.guessChoice = btn.getAttribute('data-choice');
          vibrateFX(10);
          render(state);
        });
      });

      const bancoBtn = container.querySelector('#banco-toggle-btn');
      if (bancoBtn) {
        bancoBtn.addEventListener('click', () => {
          unlockFX();
          draft.guessBanco = !draft.guessBanco;
          vibrateFX(draft.guessBanco ? [15, 20, 15] : 10);
          render(state);
        });
      }

      const guessSubmit = container.querySelector('#guess-submit-btn');
      if (guessSubmit) {
        guessSubmit.addEventListener('click', async () => {
          if (!draft.guessChoice) return;
          unlockFX();
          guessSubmit.disabled = true;
          try {
            await D.api('/api/action/guess-target', {
              method: 'POST',
              body: { choice: draft.guessChoice, banco: draft.guessBanco },
            });
            playSfx('vote');
            vibrateFX(18);
            D.showToast('Pari enregistré !', 'ok');
            notifyAction();
          } catch (err) {
            D.showToast(err.message, 'error');
            guessSubmit.disabled = false;
          }
        });
      }

      container.querySelectorAll('[data-action="accuse-pick"]').forEach((btn) => {
        btn.addEventListener('click', () => {
          unlockFX();
          draft.accusedId = btn.getAttribute('data-player-id');
          vibrateFX(10);
          render(state);
        });
      });

      const accuseSubmit = container.querySelector('#accuse-submit-btn');
      if (accuseSubmit) {
        accuseSubmit.addEventListener('click', async () => {
          if (!draft.accusedId) return;
          unlockFX();
          accuseSubmit.disabled = true;
          try {
            await D.api('/api/action/accuse', {
              method: 'POST',
              body: { accusedPlayerId: draft.accusedId },
            });
            playSfx('vote');
            vibrateFX(18);
            D.showToast('Soupçon enregistré !', 'ok');
            notifyAction();
          } catch (err) {
            D.showToast(err.message, 'error');
            accuseSubmit.disabled = false;
          }
        });
      }

      const writeForm = container.querySelector('#write-dilemma-form');
      if (writeForm) {
        writeForm.addEventListener('submit', async (e) => {
          e.preventDefault();
          unlockFX();
          const btn = container.querySelector('#write-submit-btn');
          const prompt = container.querySelector('#write-prompt').value.trim();
          const optionA = container.querySelector('#write-opt-a').value.trim();
          const optionB = container.querySelector('#write-opt-b').value.trim();
          if (!optionA || !optionB) return;
          if (btn) btn.disabled = true;
          try {
            await D.api('/api/action/write-dilemma', {
              method: 'POST',
              body: { prompt, optionA, optionB },
            });
            playSfx('vote');
            vibrateFX([15, 20, 15]);
            D.showToast('Dilemme secret envoyé !', 'ok');
            notifyAction();
          } catch (err) {
            D.showToast(err.message, 'error');
            if (btn) btn.disabled = false;
          }
        });
      }
    }

    function computeScreenKey(state) {
      if (!state || !state.me) return 'join';
      if (state.status === 'lobby') return 'lobby';
      if (state.status === 'finished') return 'finished';
      if (state.phase === 'write_dilemmas') return `write_dilemmas:${state.me.isAuthor ? 'author' : 'wait'}`;
      if (state.round) {
        return `round:${state.round.roundNumber}:${state.round.mode}:${state.round.phase}:${state.me.isTarget ? 't' : ''}:${state.me.advocateSide || ''}`;
      }
      return 'other';
    }

    function render(state) {
      if (!state) {
        container.innerHTML =
          '<div class="card"><p class="card-subtitle" style="margin:0;text-align:center;">Connexion au serveur…</p></div>';
        return;
      }

      syncDraft(state);
      handlePhaseTransitions(state);

      // Preserve focus when joining and typing pseudo while other players connect.
      if (!state.me && container.querySelector('#player-join-form')) {
        const joinInput = container.querySelector('#player-name-input');
        const joinSlot = container.querySelector('#join-existing-slot');
        if (joinInput && (document.activeElement === joinInput || joinInput.value.trim() !== D.getSavedName())) {
          if (joinSlot) joinSlot.innerHTML = renderJoinPlayersList(state);
          return;
        }
      }

      // Preserve focus when an author is actively typing their dilemma during write_dilemmas.
      if (
        state.phase === 'write_dilemmas' &&
        state.me &&
        state.me.isAuthor &&
        container.querySelector('#write-dilemma-form') &&
        document.activeElement &&
        container.querySelector('#write-dilemma-form').contains(document.activeElement)
      ) {
        const show = state.show || {};
        const total = (show.authors || []).length;
        const submitted = show.submittedCount || 0;
        const pct = total > 0 ? Math.min(100, Math.round((submitted / total) * 100)) : 0;
        const countBadge = container.querySelector('[data-write-count="1"]');
        const fill = container.querySelector('[data-write-fill="1"]');
        if (countBadge) countBadge.textContent = `${submitted} / ${total} écrits`;
        if (fill) fill.style.width = `${pct}%`;
        return;
      }

      // Preserve active range slider drag in Classic predict phase.
      if (
        isDraggingSlider &&
        state.round &&
        state.round.phase === 'predict' &&
        container.querySelector('#pred-slider')
      ) {
        const countEl = container.querySelector('[data-progress-count="1"]');
        const fillEl = container.querySelector('[data-progress-fill="1"]');
        const pct =
          state.round.expectedCount > 0
            ? Math.min(100, Math.round((state.round.actedCount / state.round.expectedCount) * 100))
            : 0;
        if (countEl) countEl.textContent = `${state.round.actedCount} / ${state.round.expectedCount}`;
        if (fillEl) fillEl.style.width = `${pct}%`;
        return;
      }

      const nextScreenKey = computeScreenKey(state);
      const shouldAnimate = Boolean(lastScreenKey && nextScreenKey !== lastScreenKey);
      lastScreenKey = nextScreenKey;

      let html = '';
      if (!state.me) {
        html = renderJoinCard(state);
      } else if (state.status === 'lobby') {
        html = renderLobby(state);
      } else if (state.status === 'finished') {
        html = renderFinished(state);
      } else if (state.phase === 'write_dilemmas') {
        html = renderWriteDilemmas(state);
      } else if (state.round) {
        const { mode, phase } = state.round;
        if (phase === 'reveal') html = renderReveal(state);
        else if (mode === 'classic' && phase === 'vote') html = renderClassicVote(state);
        else if (mode === 'classic' && phase === 'predict') html = renderClassicPredict(state);
        else if (mode === 'interrogation' && phase === 'target_vote') html = renderTargetVote(state);
        else if (mode === 'interrogation' && phase === 'guess_target') html = renderGuessTarget(state);
        else if (mode === 'minority' && phase === 'vote') html = renderMinorityVote(state);
        else if (mode === 'minority' && phase === 'hunt_minority') html = renderHuntMinority(state);
        else if (mode === 'debate' && phase === 'debate_vote1') html = renderDebateVote1(state);
        else if (mode === 'debate' && phase === 'debate_vote2') html = renderDebateVote2(state);
        else html = renderLobby(state);

        // Prepend show stage banner inside active non-debate/non-reveal cards when Show mode is active.
        if (
          state.show &&
          state.show.active &&
          phase !== 'reveal' &&
          phase !== 'debate_vote1' &&
          phase !== 'debate_vote2'
        ) {
          html = html.replace('<div class="card">', `<div class="card">${D.renderStageBar(state.show)}`);
        }
      }

      if (shouldAnimate && html.includes('<div class="card">')) {
        html = html.replace('<div class="card">', '<div class="card phase-enter">');
      }

      container.innerHTML = html;
      bindEvents(state);
    }

    return { render };
  }

  return { createController };
})();
