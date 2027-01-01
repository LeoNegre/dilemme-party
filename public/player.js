'use strict';

// Reusable Player UI renderer & interaction controller.
// Used standalone on / and embedded inside the "Jouer" panel on /host.

window.DilemmePlayer = (() => {
  const D = window.Dilemme;

  function createController({ container, onAfterJoin, onAction }) {
    let draft = {
      roundKey: '',
      predA: null,
      guessChoice: null,
      guessBanco: false,
      targetChoice: null,
      accusedId: null,
      submitting: false,
    };

    function notifyAction() {
      if (onAction) onAction();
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
          submitting: false,
        };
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

    function renderJoinCard(state) {
      const savedName = D.getSavedName();
      return `
        <div class="card">
          <h1 class="card-title" style="font-size:1.5rem;">Rejoindre la partie</h1>
          <p class="card-subtitle">
            Entrez votre pseudo — ou un nom d’équipe si vous jouez à plusieurs sur ce téléphone (1 téléphone = 1 vote).
          </p>
          <form id="player-join-form">
            <div class="field">
              <label for="player-name-input">Pseudo ou binôme</label>
              <input
                id="player-name-input"
                class="input"
                type="text"
                maxlength="28"
                placeholder="Ex. Léa & Tom"
                value="${D.esc(savedName)}"
                autocomplete="nickname"
                required
              />
            </div>
            <button id="player-join-btn" class="btn btn-accent btn-block" type="submit">
              Entrer dans le jeu
            </button>
          </form>
          ${state && state.players.length > 0 ? `
            <div style="margin-top:18px;border-top:1px solid var(--border);padding-top:14px;">
              <p class="section-label">Déjà présents (${state.players.length})</p>
              <div class="chips-wrap">
                ${state.players.map((p) => `<span class="player-chip"><span class="chip-dot ${p.connected ? '' : 'offline'}"></span>${D.esc(p.name)}</span>`).join('')}
              </div>
            </div>
          ` : ''}
        </div>
      `;
    }

    function renderLobby(state) {
      const upcoming = D.getModeMeta(state.upcomingMode);
      return `
        <div class="card">
          <div class="round-header">
            <span class="badge ${upcoming.badgeClass}">Mode prévu : ${D.esc(upcoming.label)}</span>
            <span class="badge badge-neutral tabular">${state.totalRounds} manche${state.totalRounds > 1 ? 's' : ''}</span>
          </div>
          <h1 class="card-title" style="font-size:1.4rem;">Bienvenue, ${D.esc(state.me.name)} !</h1>
          <p class="card-subtitle">En attente que l’hôte lance la partie…</p>

          <div class="callout ${upcoming.calloutClass}">
            <strong>${state.settings.modePlan === 'mix' ? 'Mode Soirée — 4 modes' : upcoming.label}</strong>
            Le Panel, Vos Dilemmes, L’Interrogatoire (Oui/Non façon Squeezie), Minorité (bluff) et Duel d’Influence !
          </div>

          <p class="section-label">Joueurs connectés (${state.players.length})</p>
          <div class="chips-wrap">
            ${state.players.map((p) => `
              <span class="player-chip ${p.id === state.me.id ? 'acted' : ''} ${p.connected ? '' : 'offline'}">
                <span class="chip-dot ${p.connected ? '' : 'offline'}"></span>
                ${D.esc(p.name)}${p.id === state.me.id ? ' (toi)' : ''}
              </span>
            `).join('')}
          </div>
        </div>
      `;
    }

    function renderWaitingProgress(round) {
      const pct = round.expectedCount > 0 ? Math.min(100, Math.round((round.actedCount / round.expectedCount) * 100)) : 0;
      return `
        <div style="margin-top:16px;">
          <div class="inline-row" style="justify-content:space-between;font-size:0.84rem;font-weight:700;color:var(--ink-secondary);margin-bottom:6px;">
            <span>Progression du groupe</span>
            <span class="tabular">${round.actedCount} / ${round.expectedCount}</span>
          </div>
          <div class="progress-track">
            <div class="progress-fill" style="width:${pct}%"></div>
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
              ${myVote === 'A' ? '<span class="option-check">✓</span>' : ''}
            </button>
            <button type="button" class="option-card opt-b ${myVote === 'B' ? 'selected' : ''}" data-action="vote" data-choice="B">
              <span class="option-letter">B</span>
              <span class="option-text">${D.esc(round.dilemma.optionB)}</span>
              ${myVote === 'B' ? '<span class="option-check">✓</span>' : ''}
            </button>
          </div>
          ${myVote ? `<p class="card-subtitle" style="margin:14px 0 0;text-align:center;font-weight:700;color:var(--ok);">Vote enregistré (${myVote}) — tu peux encore le modifier.</p>` : ''}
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
          ${state.me.myVote ? `
            <div style="margin-bottom:14px;">
              <span class="badge ${state.me.myVote === 'A' ? 'badge-a' : 'badge-b'}">
                Rappel : tu as voté ${state.me.myVote}
              </span>
            </div>
          ` : ''}

          <div class="mirror-readout">
            <div class="mirror-side a">
              <div class="mirror-num" id="mirror-num-a">${valA}</div>
              <div class="mirror-label">pour A</div>
              <div style="font-size:0.74rem;margin-top:4px;opacity:0.85;">${D.esc(round.dilemma.optionA)}</div>
            </div>
            <div class="mirror-sep">·</div>
            <div class="mirror-side b">
              <div class="mirror-num" id="mirror-num-b">${valB}</div>
              <div class="mirror-label">pour B</div>
              <div style="font-size:0.74rem;margin-top:4px;opacity:0.85;">${D.esc(round.dilemma.optionB)}</div>
            </div>
          </div>

          <div class="slider-row">
            <button type="button" class="step-btn" id="pred-minus" aria-label="Retirer 1 à A">−</button>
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
            />
            <button type="button" class="step-btn" id="pred-plus" aria-label="Ajouter 1 à A">+</button>
          </div>

          <button type="button" id="pred-submit-btn" class="btn btn-accent btn-block">
            ${confirmed ? `Mettre à jour (${valA} A · ${valB} B)` : `Valider (${valA} A · ${valB} B)`}
          </button>
          <p class="card-subtitle" style="margin:10px 0 0;font-size:0.8rem;text-align:center;">
            Pile poil +${s.classicExact} · ±1 → +${s.classicOff1} · ±2 → +${s.classicOff2}
          </p>
          ${confirmed ? `<p style="margin:8px 0 0;text-align:center;font-weight:700;font-size:0.88rem;color:var(--ok);">Prédiction enregistrée (${state.me.myPrediction} A · ${total - state.me.myPrediction} B)</p>` : ''}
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
              <span class="badge badge-interrogation">L’Interrogatoire · Tu es la Cible !</span>
              <span class="badge badge-neutral tabular">Manche ${round.roundNumber} / ${state.totalRounds}</span>
            </div>
            <div class="callout callout-interrogation">
              <strong>Ne montre pas ton écran !</strong>
              Choisis secrètement A ou B et verrouille ton choix. Ensuite, réponds uniquement par <strong>Oui ou Non</strong> aux questions du groupe.
            </div>
            <h2 class="dilemma-prompt">${D.esc(round.dilemma.prompt)}</h2>
            <div class="options-stack">
              <button type="button" class="option-card opt-a ${chosen === 'A' ? 'selected' : ''}" data-action="target-pick" data-choice="A">
                <span class="option-letter">A</span>
                <span class="option-text">${D.esc(round.dilemma.optionA)}</span>
                ${chosen === 'A' ? '<span class="option-check">✓</span>' : ''}
              </button>
              <button type="button" class="option-card opt-b ${chosen === 'B' ? 'selected' : ''}" data-action="target-pick" data-choice="B">
                <span class="option-letter">B</span>
                <span class="option-text">${D.esc(round.dilemma.optionB)}</span>
                ${chosen === 'B' ? '<span class="option-check">✓</span>' : ''}
              </button>
            </div>
            <button type="button" id="target-lock-btn" class="btn btn-accent btn-block" style="margin-top:14px;" ${chosen ? '' : 'disabled'}>
              Verrouiller mon choix secret (${chosen || '…'})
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
            <strong>La Cible est ${D.esc(round.targetName || '…')}</strong>
            Attends qu’elle verrouille son choix secret, puis posez-lui vos questions (elle ne répond que par <strong>Oui ou Non</strong>) !
          </div>
          <h2 class="dilemma-prompt">${D.esc(round.dilemma.prompt)}</h2>
          <div class="options-stack">
            <div class="option-card opt-a" style="cursor:default;">
              <span class="option-letter">A</span>
              <span class="option-text">${D.esc(round.dilemma.optionA)}</span>
            </div>
            <div class="option-card opt-b" style="cursor:default;">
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
        return `
          <div class="card">
            <div class="round-header">
              <span class="badge badge-interrogation">Tu es la Cible</span>
              <span class="badge badge-neutral tabular">Manche ${round.roundNumber} / ${state.totalRounds}</span>
            </div>
            <h2 class="dilemma-prompt">Choix verrouillé !</h2>
            <div class="callout callout-interrogation">
              <strong>Règle d’or : Oui ou Non uniquement !</strong>
              Garde ton poker face pendant que les autres essaient de deviner ton choix.
              Tu gagnes <strong>+${s.interrogationTargetPerFooled} pt par joueur piégé</strong> (max +${s.interrogationTargetMax}).
            </div>
            ${state.me.myVote ? `<p style="text-align:center;"><span class="badge ${state.me.myVote === 'A' ? 'badge-a' : 'badge-b'}">Ton choix secret : ${state.me.myVote}</span></p>` : ''}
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
              ${chosen === 'A' ? '<span class="option-check">✓</span>' : ''}
            </button>
            <button type="button" class="option-card opt-b ${chosen === 'B' ? 'selected' : ''}" data-action="guess-pick" data-choice="B">
              <span class="option-letter">B</span>
              <span class="option-text">${D.esc(round.dilemma.optionB)}</span>
              ${chosen === 'B' ? '<span class="option-check">✓</span>' : ''}
            </button>
          </div>

          <button type="button" id="banco-toggle-btn" class="banco-toggle ${banco ? 'active' : ''}">
            <div>
              <strong>Banco — Sûr à 100 % ?</strong>
              <span style="font-size:0.82rem;opacity:0.88;">Juste : +${s.interrogationBancoWin} pts · Faux : ${D.formatDelta(s.interrogationBancoLoss)} pts</span>
            </div>
            <span class="badge ${banco ? 'badge-interrogation' : 'badge-neutral'}">${banco ? 'ACTIF' : 'OFF'}</span>
          </button>

          <button type="button" id="guess-submit-btn" class="btn btn-accent btn-block" style="margin-top:12px;" ${chosen ? '' : 'disabled'}>
            ${saved ? 'Mettre à jour mon pari' : 'Valider mon pari'}${chosen ? ` (${chosen}${banco ? ' · Banco' : ''})` : ''}
          </button>
          ${saved ? `<p style="margin:8px 0 0;text-align:center;font-weight:700;font-size:0.88rem;color:var(--ok);">Pari enregistré : ${saved.choice}${saved.banco ? ' (Banco)' : ''}</p>` : ''}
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
              ${myVote === 'A' ? '<span class="option-check">✓</span>' : ''}
            </button>
            <button type="button" class="option-card opt-b ${myVote === 'B' ? 'selected' : ''}" data-action="vote" data-choice="B">
              <span class="option-letter">B</span>
              <span class="option-text">${D.esc(round.dilemma.optionB)}</span>
              ${myVote === 'B' ? '<span class="option-check">✓</span>' : ''}
            </button>
          </div>
          ${myVote ? `<p class="card-subtitle" style="margin:14px 0 0;text-align:center;font-weight:700;color:var(--ok);">Vote secret enregistré (${myVote}).</p>` : ''}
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
            ${isMinority ? `
              <strong>Chut… Tu fais partie de la minorité (${minChoice}) !</strong>
              Bluffe à l’oral et désigne quelqu’un pour donner le change.
              0 soupçon : <strong>+${s.minorityBluffZero} pts</strong> · 1 soupçon : <strong>+${s.minorityBluffOne} pts</strong>.
            ` : `
              <strong>Chasse à la minorité !</strong>
              ${minCount} joueur${minCount > 1 ? 's ont' : ' a'} voté <strong>${minChoice}</strong>.
              Débattez à l’oral et désigne 1 joueur que tu soupçonnes (<strong>+${s.minorityHunterCorrect} pts</strong> si juste).
            `}
          </div>

          <div class="suspect-grid">
            ${suspects.map((p) => `
              <button
                type="button"
                class="suspect-chip ${draft.accusedId === p.id ? 'selected' : ''}"
                data-action="accuse-pick"
                data-player-id="${D.esc(p.id)}"
              >
                ${D.esc(p.name)}
              </button>
            `).join('')}
          </div>

          <button type="button" id="accuse-submit-btn" class="btn btn-accent btn-block" ${draft.accusedId ? '' : 'disabled'}>
            ${saved ? 'Modifier mon soupçon' : 'Désigner ce joueur'}
          </button>
          ${saved ? `<p style="margin:8px 0 0;text-align:center;font-weight:700;font-size:0.88rem;color:var(--ok);">Soupçon enregistré.</p>` : ''}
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
              <span class="badge badge-classic">Tu es auteur !</span>
              <span class="badge badge-neutral tabular">${submittedCount} / ${total} écrits</span>
            </div>
            <h2 class="dilemma-prompt" style="font-size:1.25rem;margin-bottom:8px;">
              Invente ton pire dilemme !
            </h2>
            <p class="card-subtitle">
              Il restera anonyme jusqu’à la révélation des votes.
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
            ${saved ? '<p style="margin:10px 0 0;text-align:center;font-weight:700;font-size:0.88rem;color:var(--ok);">Dilemme envoyé ! En attente des autres auteurs…</p>' : ''}
            <div style="margin-top:14px;">
              <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
            </div>
          </div>
        `;
      }

      return `
        <div class="card">
          ${D.renderStageBar(show)}
          <div class="round-header">
            <span class="badge badge-classic">Écriture en cours</span>
            <span class="badge badge-neutral tabular">${submittedCount} / ${total} écrits</span>
          </div>
          <h2 class="dilemma-prompt" style="font-size:1.25rem;margin-bottom:8px;">
            Les auteurs inventent vos prochains dilemmes…
          </h2>
          <p class="card-subtitle">
            Chaque dilemme sera joué anonymement juste après !
          </p>
          <div class="chips-wrap" style="margin-bottom:14px;">
            ${authors.map((a) => `
              <span class="player-chip ${a.submitted ? 'acted' : ''}">
                ${a.submitted ? '✓ ' : ''}${D.esc(a.name)}
              </span>
            `).join('')}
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
              <span class="badge badge-debate">Duel d’Influence · Avocat du camp ${D.esc(side)}</span>
            </div>
            <div class="callout callout-debate">
              <strong>Tu défends l’option ${D.esc(side)} !</strong>
              Le jury vote une première fois en secret. Prépare ton meilleur plaidoyer pour retourner le maximum de personnes !
              (+${s.debatePerFlip} pts par vote retourné · +${s.debateWinBonus} victoire, max ${s.debateMaxPoints})
            </div>
            <h2 class="dilemma-prompt">${D.esc(round.dilemma.prompt)}</h2>
            <div class="options-stack">
              <div class="option-card opt-${side.toLowerCase()} selected">
                <span class="option-letter">${D.esc(side)}</span>
                <span class="option-text">${D.esc(side === 'A' ? round.dilemma.optionA : round.dilemma.optionB)}</span>
              </div>
              <div class="option-card opt-${side === 'A' ? 'b' : 'a'}" style="opacity:0.65;">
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
            <span class="badge badge-debate">Duel d’Influence · 1er vote (avant débat)</span>
          </div>
          <p class="card-subtitle" style="margin-bottom:8px;">
            Avocat A : <strong>${D.esc(round.advocateAName || '—')}</strong> · Avocat B : <strong>${D.esc(round.advocateBName || '—')}</strong>
          </p>
          <h2 class="dilemma-prompt">${D.esc(round.dilemma.prompt)}</h2>
          <div class="options-stack">
            <button type="button" class="option-card opt-a ${myVote === 'A' ? 'selected' : ''}" data-action="vote" data-choice="A">
              <span class="option-letter">A</span>
              <span class="option-text">${D.esc(round.dilemma.optionA)}</span>
              ${myVote === 'A' ? '<span class="option-check">✓</span>' : ''}
            </button>
            <button type="button" class="option-card opt-b ${myVote === 'B' ? 'selected' : ''}" data-action="vote" data-choice="B">
              <span class="option-letter">B</span>
              <span class="option-text">${D.esc(round.dilemma.optionB)}</span>
              ${myVote === 'B' ? '<span class="option-check">✓</span>' : ''}
            </button>
          </div>
          ${myVote ? `<p class="card-subtitle" style="margin:12px 0 0;text-align:center;font-weight:700;color:var(--ok);">1er vote enregistré (${myVote}) — écoute ensuite les plaidoyers !</p>` : ''}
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
              <span class="badge badge-debate">Duel · C’est le moment des plaidoyers !</span>
            </div>
            ${round.countsBefore ? D.renderSplitBar(round.countsBefore, null) : ''}
            <div class="callout callout-debate">
              <strong>Défends l’option ${D.esc(side)} à l’oral !</strong>
              Convaincs le jury de voter <strong>${D.esc(side)}</strong> au vote final.
            </div>
            <p class="card-subtitle" style="margin-bottom:6px;font-weight:700;">${D.esc(round.dilemma.prompt)}</p>
            <p style="margin:0;font-weight:700;">${D.esc(side === 'A' ? round.dilemma.optionA : round.dilemma.optionB)}</p>
            ${renderWaitingProgress(round)}
          </div>
        `;
      }

      const myVote = state.me.myVote;
      return `
        <div class="card">
          ${D.renderStageBar(state.show)}
          <div class="round-header">
            <span class="badge badge-debate">Duel · Vote final (après débat)</span>
          </div>
          ${round.countsBefore ? `<span class="dual-bar-tag">Score initial avant plaidoyers</span>${D.renderSplitBar(round.countsBefore, null)}` : ''}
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
              ${myVote === 'A' ? '<span class="option-check">✓</span>' : ''}
            </button>
            <button type="button" class="option-card opt-b ${myVote === 'B' ? 'selected' : ''}" data-action="vote" data-choice="B">
              <span class="option-letter">B</span>
              <span class="option-text">${D.esc(round.dilemma.optionB)}</span>
              ${myVote === 'B' ? '<span class="option-check">✓</span>' : ''}
            </button>
          </div>
          ${myVote ? `<p class="card-subtitle" style="margin:12px 0 0;text-align:center;font-weight:700;color:var(--ok);">Vote final enregistré (${myVote}).</p>` : ''}
          ${renderWaitingProgress(round)}
        </div>
      `;
    }

    function renderReveal(state) {
      const round = state.round;
      const results = round.results || {};
      const meta = D.getModeMeta(round.mode);
      const myDelta = results.deltas ? results.deltas[state.me.id] : 0;
      const myItem = (results.breakdown || []).find((b) => b.playerId === state.me.id);
      const heroClass = myDelta > 0 ? 'positive' : myDelta < 0 ? 'negative' : '';

      let headline = '';
      if (round.mode === 'classic') {
        headline = D.renderSplitBar(results.counts, round.dilemma);
      } else if (round.mode === 'interrogation') {
        const tc = results.targetChoice;
        headline = `
          <div class="callout callout-interrogation" style="text-align:center;">
            <strong>${D.esc(round.targetName || 'La Cible')} avait choisi ${D.esc(tc || '?')} !</strong>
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
          <div class="callout callout-debate" style="text-align:center;">
            ${winnerName ? `
              <strong>${D.esc(winnerName)} (camp ${D.esc(results.winnerSide)}) remporte le duel !</strong>
              ${winFlips} vote${winFlips > 1 ? 's' : ''} retourné${winFlips > 1 ? 's' : ''} en sa faveur.
            ` : `
              <strong>Égalité !</strong>
              ${results.flippedToA || 0} vers A · ${results.flippedToB || 0} vers B.
            `}
          </div>
          ${D.renderDualSplitBars(results.countsBefore, results.countsAfter || results.counts, round.dilemma)}
        `;
      }

      const showHero = round.mode !== 'debate' || myItem;

      return `
        <div class="card">
          ${D.renderStageBar(state.show)}
          <div class="round-header">
            <span class="badge ${meta.badgeClass}">${D.esc(meta.label)} · Révélation</span>
            <span class="badge badge-neutral tabular">Manche ${round.roundNumber} / ${state.totalRounds}</span>
          </div>

          <p class="card-subtitle" style="margin-bottom:6px;font-weight:700;">${D.esc(round.dilemma.prompt)}</p>
          ${results.authorName ? `<div style="margin-bottom:10px;"><span class="badge badge-classic">Écrit par ${D.esc(results.authorName)}</span></div>` : ''}

          ${showHero ? `
            <div class="delta-hero ${heroClass}">
              <div>
                <div style="font-size:0.8rem;opacity:0.85;font-weight:700;">Ton résultat</div>
                <div style="font-size:1.05rem;font-weight:800;">${D.esc(myItem ? myItem.label : '—')}</div>
              </div>
              <div class="points">${D.formatDelta(myDelta)} pt${Math.abs(myDelta) > 1 ? 's' : ''}</div>
            </div>
          ` : ''}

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
      return `
        <div class="card">
          <div class="round-header">
            <span class="badge badge-ok">Partie terminée</span>
            <span class="badge badge-neutral tabular">${state.roundIndex} manche${state.roundIndex > 1 ? 's' : ''}</span>
          </div>
          <h1 class="card-title" style="font-size:1.55rem;text-align:center;">Podium final</h1>
          ${D.renderPodium(state.leaderboard)}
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
          const choice = btn.getAttribute('data-choice');
          try {
            await D.api('/api/action/vote', {
              method: 'POST',
              body: { choice },
            });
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
        slider.addEventListener('input', () => updateMirror(slider.value));
        const minus = container.querySelector('#pred-minus');
        const plus = container.querySelector('#pred-plus');
        if (minus) minus.addEventListener('click', () => updateMirror((draft.predA ?? 0) - 1));
        if (plus) plus.addEventListener('click', () => updateMirror((draft.predA ?? 0) + 1));

        const submit = container.querySelector('#pred-submit-btn');
        if (submit) {
          submit.addEventListener('click', async () => {
            submit.disabled = true;
            try {
              await D.api('/api/action/predict', {
                method: 'POST',
                body: { countForA: draft.predA ?? 0 },
              });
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
          draft.targetChoice = btn.getAttribute('data-choice');
          render(state);
          try {
            await D.api('/api/action/vote', {
              method: 'POST',
              body: { choice: draft.targetChoice, lock: false },
            });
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
          lockBtn.disabled = true;
          try {
            await D.api('/api/action/vote', {
              method: 'POST',
              body: { choice: draft.targetChoice, lock: true },
            });
            D.showToast('Choix verrouillé ! Place à l’interrogatoire.', 'ok');
            notifyAction();
          } catch (err) {
            D.showToast(err.message, 'error');
            lockBtn.disabled = false;
          }
        });
      }

      container.querySelectorAll('[data-action="guess-pick"]').forEach((btn) => {
        btn.addEventListener('click', () => {
          draft.guessChoice = btn.getAttribute('data-choice');
          render(state);
        });
      });

      const bancoBtn = container.querySelector('#banco-toggle-btn');
      if (bancoBtn) {
        bancoBtn.addEventListener('click', () => {
          draft.guessBanco = !draft.guessBanco;
          render(state);
        });
      }

      const guessSubmit = container.querySelector('#guess-submit-btn');
      if (guessSubmit) {
        guessSubmit.addEventListener('click', async () => {
          if (!draft.guessChoice) return;
          guessSubmit.disabled = true;
          try {
            await D.api('/api/action/guess-target', {
              method: 'POST',
              body: { choice: draft.guessChoice, banco: draft.guessBanco },
            });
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
          draft.accusedId = btn.getAttribute('data-player-id');
          render(state);
        });
      });

      const accuseSubmit = container.querySelector('#accuse-submit-btn');
      if (accuseSubmit) {
        accuseSubmit.addEventListener('click', async () => {
          if (!draft.accusedId) return;
          accuseSubmit.disabled = true;
          try {
            await D.api('/api/action/accuse', {
              method: 'POST',
              body: { accusedPlayerId: draft.accusedId },
            });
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
            D.showToast('Dilemme secret envoyé !', 'ok');
            notifyAction();
          } catch (err) {
            D.showToast(err.message, 'error');
            if (btn) btn.disabled = false;
          }
        });
      }
    }

    function render(state) {
      if (!state) {
        container.innerHTML = '<div class="card"><p class="card-subtitle" style="margin:0;text-align:center;">Connexion au serveur…</p></div>';
        return;
      }

      syncDraft(state);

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
        const countBadge = container.querySelector('.round-header .badge-neutral');
        if (countBadge) {
          countBadge.textContent = `${show.submittedCount || 0} / ${(show.authors || []).length} écrits`;
        }
        return;
      }

      if (!state.me) {
        container.innerHTML = renderJoinCard(state);
      } else if (state.status === 'lobby') {
        container.innerHTML = renderLobby(state);
      } else if (state.status === 'finished') {
        container.innerHTML = renderFinished(state);
      } else if (state.phase === 'write_dilemmas') {
        container.innerHTML = renderWriteDilemmas(state);
      } else if (state.round) {
        const { mode, phase } = state.round;
        let html = '';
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
        container.innerHTML = html;
      }

      bindEvents(state);
    }

    return { render };
  }

  return { createController };
})();
