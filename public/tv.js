'use strict';

(() => {
  const D = window.Dilemme;
  const root = document.getElementById('tv-root');
  const topMeta = document.getElementById('tv-top-meta');
  const connDot = document.getElementById('conn-dot');

  let cachedQrSvg = '';
  let cachedJoinUrl = '';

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

  function renderLobby(state) {
    const upcoming = D.getModeMeta(state.upcomingMode);
    return `
      <div class="tv-hero-grid">
        <div class="card" style="text-align:center;padding:34px;">
          <span class="badge ${upcoming.badgeClass}" style="font-size:0.9rem;margin-bottom:14px;">
            ${state.settings.modePlan === 'mix' ? 'Mode Soirée — 4 jeux' : D.esc(upcoming.label)}
          </span>
          <h1 style="font-size:clamp(2.2rem,4vw,3.4rem);font-weight:900;letter-spacing:-0.03em;margin:0 0 12px;">
            Scannez pour jouer !
          </h1>
          <p class="card-subtitle" style="font-size:1.1rem;margin-bottom:22px;">
            Connectez-vous au Wi-Fi local, puis ouvrez :
          </p>
          <div class="qr-box tv-qr" style="border:0;padding:8px;">
            <div id="tv-qr-slot">${cachedQrSvg}</div>
            <div class="url-mono" style="font-size:1.15rem;padding:8px 16px;">${D.esc(cachedJoinUrl || window.location.origin)}</div>
          </div>
        </div>

        <div class="card" style="padding:32px;min-height:360px;">
          <div class="round-header">
            <h2 class="card-title" style="font-size:1.6rem;margin:0;">Joueurs prêts</h2>
            <span class="badge badge-score tabular" style="font-size:1rem;padding:6px 14px;">${state.players.length}</span>
          </div>
          ${state.players.length === 0 ? `
            <p class="card-subtitle" style="font-size:1.15rem;margin-top:24px;">En attente du premier joueur…</p>
          ` : `
            <div class="chips-wrap" style="margin-top:16px;gap:12px;">
              ${state.players.map((p) => `
                <span class="player-chip ${p.connected ? '' : 'offline'}" style="font-size:1.15rem;padding:10px 18px;">
                  <span class="chip-dot ${p.connected ? '' : 'offline'}" style="width:10px;height:10px;"></span>
                  ${D.esc(p.name)}
                </span>
              `).join('')}
            </div>
          `}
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
      <div class="card" style="padding:38px;flex:1;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;">
        <div style="width:100%;max-width:700px;margin-bottom:18px;">${D.renderStageBar(sh)}</div>
        <span class="badge badge-classic" style="font-size:1rem;padding:6px 16px;margin-bottom:16px;">Écriture secrète</span>
        <h1 class="tv-prompt" style="margin-bottom:14px;">Les auteurs inventent vos prochains dilemmes !</h1>
        <p class="card-subtitle" style="font-size:1.25rem;margin-bottom:26px;">
          ${submitted} / ${total} dilemmes envoyés — ils resteront anonymes jusqu’à la révélation.
        </p>
        <div class="progress-track" style="height:16px;max-width:720px;width:100%;margin-bottom:26px;">
          <div class="progress-fill" style="width:${pct}%"></div>
        </div>
        <div class="chips-wrap" style="justify-content:center;gap:12px;">
          ${authors.map((a) => `
            <span class="player-chip ${a.submitted ? 'acted' : ''}" style="font-size:1.2rem;padding:12px 22px;">
              ${a.submitted ? '✓ ' : '✎ '}${D.esc(a.name)}
            </span>
          `).join('')}
        </div>
      </div>
    `;
  }

  function renderActiveRound(state) {
    const round = state.round;
    const meta = D.getModeMeta(round.mode);
    const actedSet = new Set(round.actedPlayerIds || []);
    const pct = round.expectedCount > 0 ? Math.min(100, Math.round((round.actedCount / round.expectedCount) * 100)) : 0;

    const phaseLabels = {
      vote: 'Votez secrètement sur votre téléphone',
      predict: `Devinez la répartition sur ${round.voterCount} votants !`,
      target_vote: `La Cible (${round.targetName || '…'}) fait son choix secret`,
      guess_target: `Posez des questions Oui/Non à ${round.targetName || 'la Cible'} puis pariez !`,
      hunt_minority: 'Débattez et démasquez la minorité !',
      debate_vote1: '1er vote du jury (avant les plaidoyers)',
      debate_vote2: 'Plaidoyers en cours ! Votez ensuite pour le vainqueur',
    };

    const showCounts =
      (round.mode === 'minority' && round.phase === 'hunt_minority' && round.counts) ||
      (round.mode === 'debate' && round.phase === 'debate_vote2' && round.countsBefore);
    const barCounts = round.mode === 'debate' ? round.countsBefore : round.counts;

    return `
      <div class="card" style="padding:36px;flex:1;display:flex;flex-direction:column;justify-content:center;">
        ${state.show && state.show.active ? `<div style="max-width:720px;width:100%;margin:0 auto 14px;">${D.renderStageBar(state.show)}</div>` : ''}
        <div class="round-header" style="justify-content:center;gap:12px;margin-bottom:20px;">
          <span class="badge ${meta.badgeClass}" style="font-size:0.95rem;padding:6px 14px;">${D.esc(meta.label)}</span>
          <span class="badge badge-neutral tabular" style="font-size:0.95rem;padding:6px 14px;">Manche ${round.roundNumber} / ${state.totalRounds}</span>
        </div>

        <h1 class="tv-prompt">${D.esc(round.dilemma.prompt)}</h1>

        ${showCounts ? `
          <div style="max-width:900px;width:100%;margin:0 auto 24px;">
            ${round.mode === 'debate' ? '<span class="dual-bar-tag">Score initial avant plaidoyers</span>' : ''}
            ${D.renderSplitBar(barCounts, null, 'tv-split-track')}
          </div>
        ` : ''}

        <div class="tv-options-row">
          <div class="tv-option a">
            <div class="inline-row" style="justify-content:space-between;flex-wrap:wrap;">
              <span class="tv-option-letter">A</span>
              ${round.mode === 'debate' && round.advocateAName ? `<span class="advocate-tag a">Avocat : ${D.esc(round.advocateAName)}</span>` : ''}
            </div>
            <div class="tv-option-text">${D.esc(round.dilemma.optionA)}</div>
          </div>
          <div class="tv-option b">
            <div class="inline-row" style="justify-content:space-between;flex-wrap:wrap;">
              <span class="tv-option-letter">B</span>
              ${round.mode === 'debate' && round.advocateBName ? `<span class="advocate-tag b">Avocat : ${D.esc(round.advocateBName)}</span>` : ''}
            </div>
            <div class="tv-option-text">${D.esc(round.dilemma.optionB)}</div>
          </div>
        </div>

        <div style="margin-top:32px;max-width:960px;width:100%;margin-left:auto;margin-right:auto;">
          <div class="inline-row" style="justify-content:space-between;font-size:1.15rem;font-weight:800;margin-bottom:10px;">
            <span>${D.esc(phaseLabels[round.phase] || '')}</span>
            <span class="tabular">${round.actedCount} / ${round.expectedCount}</span>
          </div>
          <div class="progress-track" style="height:14px;margin-bottom:18px;">
            <div class="progress-fill" style="width:${pct}%"></div>
          </div>
          <div class="chips-wrap" style="justify-content:center;">
            ${state.players.map((p) => {
              const isTarget = round.mode === 'interrogation' && p.id === round.targetId;
              const isAdv = round.mode === 'debate' && (p.id === round.advocateAId || p.id === round.advocateBId);
              const acted = actedSet.has(p.id);
              const prefix = isTarget ? 'Cible : ' : isAdv ? (p.id === round.advocateAId ? 'Avocat A : ' : 'Avocat B : ') : acted ? '✓ ' : '';
              return `
                <span class="player-chip ${isTarget ? 'target' : isAdv ? 'acted' : acted ? 'acted' : ''}" style="font-size:1rem;padding:8px 14px;">
                  ${prefix}${D.esc(p.name)}
                </span>
              `;
            }).join('')}
          </div>
        </div>
      </div>
    `;
  }

  function renderReveal(state) {
    const round = state.round;
    const results = round.results || {};
    const meta = D.getModeMeta(round.mode);

    let mainResult = '';
    if (round.mode === 'interrogation') {
      const tc = results.targetChoice;
      mainResult = `
        <div class="callout callout-interrogation" style="text-align:center;padding:24px;font-size:1.25rem;">
          <strong>${D.esc(round.targetName || 'La Cible')} avait choisi ${D.esc(tc || '?')} !</strong>
          <div style="font-size:clamp(1.4rem,2.4vw,2.1rem);font-weight:900;margin-top:8px;">
            ${tc === 'A' ? D.esc(round.dilemma.optionA) : tc === 'B' ? D.esc(round.dilemma.optionB) : '—'}
          </div>
        </div>
      `;
    } else if (round.mode === 'minority') {
      const banner =
        results.minorityOutcome === 'unanimous'
          ? `<div class="callout callout-ok" style="font-size:1.15rem;text-align:center;"><strong>Unanimité !</strong> Tout le monde a pensé pareil.</div>`
          : results.minorityOutcome === 'tie'
            ? `<div class="callout callout-classic" style="font-size:1.15rem;text-align:center;"><strong>Égalité parfaite 50/50 !</strong></div>`
            : `<div class="callout callout-minority" style="font-size:1.25rem;text-align:center;"><strong>La minorité (${D.esc(results.minorityChoice)}) était :</strong> ${(results.minorityPlayers || []).map((p) => D.esc(p.name)).join(', ')}</div>`;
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
          ${winnerName ? `
            <strong>${D.esc(winnerName)} (camp ${D.esc(results.winnerSide)}) remporte le duel !</strong>
            ${winFlips} vote${winFlips > 1 ? 's' : ''} retourné${winFlips > 1 ? 's' : ''} en sa faveur.
          ` : `
            <strong>Égalité !</strong> ${results.flippedToA || 0} vers A · ${results.flippedToB || 0} vers B.
          `}
        </div>
        ${D.renderDualSplitBars(results.countsBefore, results.countsAfter || results.counts, round.dilemma, 'tv-split-track')}
      `;
    } else {
      mainResult = D.renderSplitBar(results.counts, round.dilemma, 'tv-split-track');
    }

    return `
      <div class="tv-reveal-cols">
        <div class="card" style="padding:30px;">
          ${D.renderStageBar(state.show)}
          <div class="round-header">
            <span class="badge ${meta.badgeClass}" style="font-size:0.9rem;">${D.esc(meta.label)} · Révélation</span>
            <span class="badge badge-neutral tabular">Manche ${round.roundNumber} / ${state.totalRounds}</span>
          </div>
          <h1 style="font-size:clamp(1.5rem,2.5vw,2.3rem);font-weight:900;margin:0 0 12px;">
            ${D.esc(round.dilemma.prompt)}
          </h1>
          ${results.authorName ? `<div style="margin-bottom:14px;"><span class="badge badge-classic" style="font-size:0.95rem;padding:6px 14px;">Écrit par ${D.esc(results.authorName)}</span></div>` : ''}
          ${mainResult}
          ${round.votesRevealed && round.votersByOption ? D.renderVotersByOption(round.votersByOption) : ''}
          <div style="margin-top:18px;">
            <p class="section-label">Points de la manche</p>
            ${D.renderBreakdown(round)}
          </div>
        </div>

        <div class="card" style="padding:28px;">
          <h2 class="card-title" style="font-size:1.5rem;margin-bottom:14px;">Classement général</h2>
          ${D.renderLeaderboard(state.leaderboard, null, 10)}
        </div>
      </div>
    `;
  }

  function renderFinished(state) {
    return `
      <div class="card" style="padding:36px;">
        <h1 style="text-align:center;font-size:clamp(2.2rem,4vw,3.4rem);font-weight:900;margin:0 0 8px;">
          Podium final
        </h1>
        <div style="max-width:760px;margin:0 auto;">
          ${D.renderPodium(state.leaderboard)}
          ${D.renderLeaderboard(state.leaderboard)}
          ${D.renderAwards(state.awards)}
        </div>
      </div>
    `;
  }

  async function render(state) {
    if (state.status === 'lobby') {
      await ensureQr();
      root.innerHTML = renderLobby(state);
    } else if (state.status === 'finished') {
      root.innerHTML = renderFinished(state);
    } else if (state.phase === 'write_dilemmas') {
      root.innerHTML = renderWriteDilemmas(state);
    } else if (state.round && state.round.phase === 'reveal') {
      root.innerHTML = renderReveal(state);
    } else if (state.round) {
      root.innerHTML = renderActiveRound(state);
    }
  }

  ensureQr().then(() => {
    D.connectStream({
      getParams: () => ({}),
      onState: (state) => {
        if (state.status === 'playing' && state.show && state.show.active) {
          topMeta.innerHTML = `<span class="badge badge-neutral tabular">Manche ${state.show.stage} / 4 · ${D.esc(state.show.stageTitle)}</span>`;
          topMeta.appendChild(connDot);
        } else if (state.status === 'playing' && state.round) {
          topMeta.innerHTML = `<span class="badge badge-neutral tabular">Manche ${state.roundIndex} / ${state.totalRounds}</span>`;
          topMeta.appendChild(connDot);
        } else {
          topMeta.innerHTML = '';
          topMeta.appendChild(connDot);
        }
        render(state);
      },
      onConnection: (ok) => {
        connDot.classList.toggle('offline', !ok);
      },
    });
  });
})();
