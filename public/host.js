'use strict';

(() => {
  const D = window.Dilemme;
  const pinGate = document.getElementById('pin-gate');
  const pinForm = document.getElementById('pin-form');
  const pinInput = document.getElementById('pin-input');
  const workspace = document.getElementById('host-workspace');
  const scoreBadge = document.getElementById('host-score-badge');
  const connDot = document.getElementById('conn-dot');
  const connBanner = document.getElementById('conn-banner');

  const tabControl = document.getElementById('tab-control');
  const tabPlay = document.getElementById('tab-play');
  const panelControl = document.getElementById('panel-control');
  const panelPlay = document.getElementById('panel-play');

  const actionCard = document.getElementById('host-action-card');
  const rosterEl = document.getElementById('host-roster');
  const rosterCountEl = document.getElementById('roster-count');
  const qrContainer = document.getElementById('qr-container');
  const joinUrlDisplay = document.getElementById('join-url-display');
  const ipSelectorWrap = document.getElementById('ip-selector-wrap');
  const ipSelect = document.getElementById('ip-select');
  const copyUrlBtn = document.getElementById('copy-url-btn');

  const dilemmaCountLabel = document.getElementById('dilemma-count-label');
  const dilemmaSourceBadge = document.getElementById('dilemma-source-badge');
  const dilemmaPreviewList = document.getElementById('dilemma-preview-list');
  const sheetUrlInput = document.getElementById('sheet-url-input');
  const sheetSyncForm = document.getElementById('sheet-sync-form');
  const sheetSyncBtn = document.getElementById('sheet-sync-btn');
  const csvFileInput = document.getElementById('csv-file-input');
  const restoreBtn = document.getElementById('restore-dilemmas-btn');
  const addDilemmaForm = document.getElementById('add-dilemma-form');
  const settingsForm = document.getElementById('settings-form');

  let hostPin = D.getHostPin();
  let stream = null;
  let currentState = null;
  let currentJoinUrl = '';
  let networkInfo = null;
  let settingsHydrated = false;
  let sheetUrlHydrated = false;

  const playerController = window.DilemmePlayer.createController({
    container: document.getElementById('host-player-root'),
    onAfterJoin: (res) => {
      if (stream) stream.restart();
      if (res && res.state) handleState(res.state);
    },
    onAction: () => {
      if (stream) stream.refresh();
    },
  });

  async function hostApi(url, body = undefined, method = 'POST') {
    const res = await D.api(url, { method, body, hostPin });
    if (stream && method !== 'GET') stream.refresh();
    return res;
  }

  // Mobile segmented tabs
  function setMobileTab(tab) {
    const isPlay = tab === 'play';
    tabControl.classList.toggle('active', !isPlay);
    tabPlay.classList.toggle('active', isPlay);
    panelControl.classList.toggle('hidden-mobile', isPlay);
    panelPlay.classList.toggle('hidden-mobile', !isPlay);
  }
  tabControl.addEventListener('click', () => setMobileTab('control'));
  tabPlay.addEventListener('click', () => setMobileTab('play'));

  // Network & QR loader
  async function loadNetworkInfo() {
    try {
      const info = await D.api('/api/info');
      networkInfo = info;
      if (info.ips && info.ips.length > 1) {
        ipSelectorWrap.classList.remove('hidden');
        ipSelect.innerHTML = info.ips
          .map((item) => `<option value="${D.esc(item.address)}">${D.esc(item.address)} (${D.esc(item.name)})</option>`)
          .join('');
      } else {
        ipSelectorWrap.classList.add('hidden');
      }
      const chosenIp = info.ips && info.ips.length > 0 ? info.ips[0].address : '';
      updateQr(chosenIp);
    } catch {
      updateQr('');
    }
  }

  async function updateQr(ip) {
    const port = networkInfo && networkInfo.port ? networkInfo.port : window.location.port || 80;
    const url = ip ? `http://${ip}:${port}` : window.location.origin;
    currentJoinUrl = url;
    joinUrlDisplay.textContent = url;
    try {
      const res = await fetch(`/api/qr?url=${encodeURIComponent(url)}`, { cache: 'no-store' });
      const svg = await res.text();
      qrContainer.innerHTML = svg;
    } catch {
      qrContainer.innerHTML = '<p class="card-subtitle" style="margin:0;">QR indisponible</p>';
    }
  }

  ipSelect.addEventListener('change', () => updateQr(ipSelect.value));

  copyUrlBtn.addEventListener('click', async () => {
    if (!currentJoinUrl) return;
    try {
      await navigator.clipboard.writeText(currentJoinUrl);
      D.showToast('Lien copié !', 'ok');
    } catch {
      D.showToast(currentJoinUrl);
    }
  });

  function renderModeSelector(state, labelText) {
    const override = state.nextModeOverride;
    const activeAuto = !override ? 'active-auto' : '';
    return `
      <div style="margin-top:10px;">
        <p class="section-label" style="margin-bottom:4px;">${D.esc(labelText)}</p>
        <div class="mode-pills">
          <button type="button" class="mode-pill ${activeAuto}" data-host-next-mode="auto">
            Auto (${state.settings.modePlan === 'mix' ? 'Mix' : D.getModeMeta(state.settings.modePlan).short})
          </button>
          <button type="button" class="mode-pill ${override === 'classic' ? 'active-classic' : ''}" data-host-next-mode="classic">
            Le Panel
          </button>
          <button type="button" class="mode-pill ${override === 'interrogation' ? 'active-interrogation' : ''}" data-host-next-mode="interrogation">
            Interrogatoire
          </button>
          <button type="button" class="mode-pill ${override === 'minority' ? 'active-minority' : ''}" data-host-next-mode="minority">
            Minorité
          </button>
          <button type="button" class="mode-pill ${override === 'debate' ? 'active-debate' : ''}" data-host-next-mode="debate">
            Duel
          </button>
        </div>
      </div>
    `;
  }

  function renderActionCard(state) {
    const round = state.round;
    const sh = state.show;
    if (state.status === 'lobby') {
      const canStart = state.players.length >= 1;
      const pv = state.showPreview || { warmupCount: 3, authorCount: 5, targetCount: 3, debateCount: 2 };
      const upcoming = D.getModeMeta(state.upcomingMode);
      actionCard.innerHTML = `
        <div class="round-header" style="margin-bottom:8px;">
          <span class="badge badge-neutral">Lobby</span>
          <span class="badge badge-ok tabular">${state.players.length} joueur${state.players.length > 1 ? 's' : ''}</span>
        </div>
        <h2 class="card-title">Prêt à démarrer ?</h2>
        <p class="card-subtitle" style="margin-bottom:10px;">
          ${state.dilemmaCount} dilemmes prêts hors-ligne.
        </p>

        <div class="show-summary-pill tabular">
          Pour ${state.players.length || '…'} joueur${state.players.length > 1 ? 's' : ''} :
          ${pv.warmupCount} échauffement → ${pv.authorCount} auteurs → ${pv.targetCount} cibles → ${pv.debateCount} duel${pv.debateCount > 1 ? 's' : ''}
        </div>
        <button id="host-start-show-btn" class="btn btn-accent btn-block" ${canStart ? '' : 'disabled'}>
          Lancer la Soirée en 4 Manches
        </button>

        <details class="panel-details">
          <summary>Mode libre (Mix / choix manuel : ${D.esc(upcoming.label)})</summary>
          ${renderModeSelector(state, 'Mode de la première manche')}
          <button id="host-start-btn" class="btn btn-secondary btn-block btn-sm" ${canStart ? '' : 'disabled'}>
            Lancer en mode libre (${state.settings.totalRounds} manche${state.settings.totalRounds > 1 ? 's' : ''})
          </button>
        </details>
      `;
    } else if (state.status === 'finished') {
      actionCard.innerHTML = `
        <div class="round-header" style="margin-bottom:8px;">
          <span class="badge badge-ok">Partie terminée</span>
        </div>
        <h2 class="card-title">Bravo à tous !</h2>
        <p class="card-subtitle">Le podium et les titres honorifiques sont affichés sur tous les écrans.</p>
        <div class="inline-row" style="flex-wrap:wrap;">
          <button id="host-restart-btn" class="btn btn-accent" style="flex:1;">Rejouer avec les mêmes joueurs</button>
        </div>
      `;
    } else if (state.phase === 'write_dilemmas' && sh) {
      const pct = sh.stageTotal > 0 ? Math.min(100, Math.round((sh.submittedCount / sh.stageTotal) * 100)) : 0;
      actionCard.innerHTML = `
        ${D.renderStageBar(sh)}
        <div class="round-header" style="margin-bottom:8px;">
          <span class="badge badge-classic">Écriture des dilemmes</span>
          <span class="badge badge-neutral tabular">${sh.submittedCount} / ${sh.stageTotal}</span>
        </div>
        <p style="font-weight:700;margin:0 0 8px;font-size:0.93rem;">
          Auteurs tirés : ${(sh.authors || []).map((a) => `${a.submitted ? '✓ ' : ''}${D.esc(a.name)}`).join(', ')}
        </p>
        <div class="progress-track" style="margin-bottom:12px;">
          <div class="progress-fill" style="width:${pct}%"></div>
        </div>
        <div class="options-stack" style="gap:8px;">
          <button id="host-force-btn" class="btn btn-primary btn-block" ${sh.submittedCount > 0 ? '' : 'disabled'}>
            Démarrer avec les dilemmes reçus (${sh.submittedCount})
          </button>
          <button id="host-reroll-authors-btn" class="btn btn-secondary btn-block btn-sm">
            Relancer le tirage des auteurs
          </button>
          <button id="host-finish-btn" class="btn btn-ghost btn-block btn-sm">
            Terminer et afficher le podium
          </button>
        </div>
      `;
    } else if (round) {
      const meta = D.getModeMeta(round.mode);
      const phaseNames = {
        vote: 'Vote secret',
        predict: 'Prédictions',
        target_vote: 'Choix de la Cible',
        guess_target: 'Paris sur la Cible',
        hunt_minority: 'Enquête Minorité',
        debate_vote1: '1er vote (avant débat)',
        debate_vote2: 'Plaidoyers & Vote final',
        reveal: 'Révélation',
      };
      const isShow = Boolean(sh && sh.active);
      const isLast = isShow
        ? Boolean(sh.nextActionLabel === 'Afficher le podium final')
        : state.roundIndex >= state.totalRounds;
      const upcoming = D.getModeMeta(state.upcomingMode);
      const nextBtnText = isShow && sh.nextActionLabel
        ? sh.nextActionLabel
        : isLast
          ? 'Afficher le podium final'
          : 'Dilemme suivant →';

      actionCard.innerHTML = `
        ${D.renderStageBar(sh)}
        <div class="round-header" style="margin-bottom:8px;">
          <span class="badge ${meta.badgeClass}">${D.esc(meta.label)} · ${D.esc(phaseNames[round.phase] || round.phase)}</span>
          <span class="badge badge-neutral tabular">Manche ${round.roundNumber} / ${state.totalRounds}</span>
        </div>

        <p style="font-weight:700;margin:0 0 8px;font-size:0.95rem;">
          ${D.esc(round.dilemma.prompt)}
        </p>

        ${round.phase !== 'reveal' ? `
          <div class="inline-row" style="justify-content:space-between;font-size:0.86rem;font-weight:700;margin-bottom:6px;">
            <span>Réponses reçues</span>
            <span class="tabular">${round.actedCount} / ${round.expectedCount}</span>
          </div>
          <div class="progress-track" style="margin-bottom:12px;">
            <div class="progress-fill" style="width:${round.expectedCount > 0 ? Math.min(100, Math.round((round.actedCount / round.expectedCount) * 100)) : 0}%"></div>
          </div>

          <div class="options-stack" style="gap:8px;">
            <button id="host-force-btn" class="btn btn-primary btn-block">
              Forcer l’étape suivante
            </button>
            ${round.mode === 'interrogation' && round.phase === 'target_vote' ? `
              <button id="host-reroll-btn" class="btn btn-secondary btn-block btn-sm">
                Changer de cible (actuelle : ${D.esc(round.targetName || '—')})
              </button>
            ` : ''}
            ${round.mode === 'debate' && round.phase === 'debate_vote1' ? `
              <button id="host-reroll-adv-btn" class="btn btn-secondary btn-block btn-sm">
                Changer les 2 avocats (${D.esc(round.advocateAName || '—')} vs ${D.esc(round.advocateBName || '—')})
              </button>
            ` : ''}
            <button id="host-finish-btn" class="btn btn-ghost btn-block btn-sm">
              Terminer et afficher le podium
            </button>
          </div>
        ` : `
          ${!isShow ? renderModeSelector(state, isLast ? 'Mode si vous prolongez d’une manche' : `Prochain mode (défaut : ${upcoming.label})`) : ''}
          <div class="options-stack" style="gap:8px;">
            <button id="host-next-btn" class="btn btn-accent btn-block">
              ${D.esc(nextBtnText)}
            </button>
            ${isLast && !isShow ? `
              <button id="host-bonus-round-btn" class="btn btn-secondary btn-block btn-sm">
                +1 manche bonus
              </button>
            ` : ''}
            <button id="host-reveal-votes-btn" class="btn btn-secondary btn-block btn-sm">
              ${round.votesRevealed ? 'Masquer qui a voté quoi' : 'Révéler qui a voté quoi'}
            </button>
          </div>
        `}
      `;
    }

    // Bind action card controls
    actionCard.querySelectorAll('[data-host-next-mode]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const mode = btn.getAttribute('data-host-next-mode');
        try {
          await hostApi('/api/host/next-mode', { mode });
        } catch (err) {
          D.showToast(err.message, 'error');
        }
      });
    });

    const startShowBtn = actionCard.querySelector('#host-start-show-btn');
    if (startShowBtn) {
      startShowBtn.addEventListener('click', async () => {
        startShowBtn.disabled = true;
        try {
          await hostApi('/api/host/start-show', {});
        } catch (err) {
          D.showToast(err.message, 'error');
          startShowBtn.disabled = false;
        }
      });
    }

    const startBtn = actionCard.querySelector('#host-start-btn');
    if (startBtn) {
      startBtn.addEventListener('click', async () => {
        startBtn.disabled = true;
        try {
          await hostApi('/api/host/start', {});
        } catch (err) {
          D.showToast(err.message, 'error');
          startBtn.disabled = false;
        }
      });
    }

    const forceBtn = actionCard.querySelector('#host-force-btn');
    if (forceBtn) {
      forceBtn.addEventListener('click', async () => {
        forceBtn.disabled = true;
        try {
          await hostApi('/api/host/force-advance', {});
        } catch (err) {
          D.showToast(err.message, 'error');
          forceBtn.disabled = false;
        }
      });
    }

    const rerollAuthorsBtn = actionCard.querySelector('#host-reroll-authors-btn');
    if (rerollAuthorsBtn) {
      rerollAuthorsBtn.addEventListener('click', async () => {
        if (!confirm('Tirer au sort de nouveaux auteurs ? Les dilemmes déjà envoyés seront réinitialisés.')) return;
        try {
          await hostApi('/api/host/reroll-authors', {});
          D.showToast('Nouveaux auteurs tirés au sort !', 'ok');
        } catch (err) {
          D.showToast(err.message, 'error');
        }
      });
    }

    const rerollBtn = actionCard.querySelector('#host-reroll-btn');
    if (rerollBtn) {
      rerollBtn.addEventListener('click', async () => {
        try {
          await hostApi('/api/host/reroll-target', {});
          D.showToast('Nouvelle cible tirée au sort !', 'ok');
        } catch (err) {
          D.showToast(err.message, 'error');
        }
      });
    }

    const rerollAdvBtn = actionCard.querySelector('#host-reroll-adv-btn');
    if (rerollAdvBtn) {
      rerollAdvBtn.addEventListener('click', async () => {
        try {
          await hostApi('/api/host/reroll-advocates', {});
          D.showToast('Nouveaux avocats tirés au sort !', 'ok');
        } catch (err) {
          D.showToast(err.message, 'error');
        }
      });
    }

    const revealVotesBtn = actionCard.querySelector('#host-reveal-votes-btn');
    if (revealVotesBtn) {
      revealVotesBtn.addEventListener('click', async () => {
        try {
          await hostApi('/api/host/reveal-votes', {});
        } catch (err) {
          D.showToast(err.message, 'error');
        }
      });
    }

    const nextBtn = actionCard.querySelector('#host-next-btn');
    if (nextBtn) {
      nextBtn.addEventListener('click', async () => {
        nextBtn.disabled = true;
        try {
          await hostApi('/api/host/next', {});
        } catch (err) {
          D.showToast(err.message, 'error');
          nextBtn.disabled = false;
        }
      });
    }

    const bonusBtn = actionCard.querySelector('#host-bonus-round-btn');
    if (bonusBtn) {
      bonusBtn.addEventListener('click', async () => {
        bonusBtn.disabled = true;
        try {
          await hostApi('/api/host/next', { mode: state.upcomingMode });
        } catch (err) {
          D.showToast(err.message, 'error');
          bonusBtn.disabled = false;
        }
      });
    }

    const finishBtn = actionCard.querySelector('#host-finish-btn');
    if (finishBtn) {
      finishBtn.addEventListener('click', async () => {
        if (!confirm('Terminer la partie maintenant et afficher le podium ?')) return;
        try {
          await hostApi('/api/host/finish', {});
        } catch (err) {
          D.showToast(err.message, 'error');
        }
      });
    }

    const restartBtn = actionCard.querySelector('#host-restart-btn');
    if (restartBtn) {
      restartBtn.addEventListener('click', async () => {
        try {
          await hostApi('/api/host/reset', { keepPlayers: true });
          D.showToast('Nouvelle partie prête !', 'ok');
        } catch (err) {
          D.showToast(err.message, 'error');
        }
      });
    }
  }

  function renderRoster(state) {
    rosterCountEl.textContent = String(state.players.length);
    if (!state.players.length) {
      rosterEl.innerHTML = '<p class="card-subtitle" style="margin:0;">Scannez le QR code pour rejoindre.</p>';
      return;
    }
    const actedSet = new Set(state.round ? state.round.actedPlayerIds || [] : []);
    const targetId = state.round ? state.round.targetId : null;
    const sorted = state.players.slice().sort((a, b) => b.score - a.score);
    const authorSet = new Set(
      state.show && state.phase === 'write_dilemmas'
        ? (state.show.authors || []).map((a) => a.id)
        : []
    );
    const submittedAuthorSet = new Set(
      state.show && state.phase === 'write_dilemmas'
        ? (state.show.authors || []).filter((a) => a.submitted).map((a) => a.id)
        : []
    );
    const advAId = state.round && state.round.mode === 'debate' ? state.round.advocateAId : null;
    const advBId = state.round && state.round.mode === 'debate' ? state.round.advocateBId : null;

    rosterEl.innerHTML = `
      <div class="list-stack">
        ${sorted.map((p) => {
          const isTarget = state.round && state.round.mode === 'interrogation' && p.id === targetId;
          const isAuthor = authorSet.has(p.id);
          const isAdvA = p.id === advAId;
          const isAdvB = p.id === advBId;
          const acted = state.phase === 'write_dilemmas' ? submittedAuthorSet.has(p.id) : actedSet.has(p.id);
          return `
            <div class="list-row">
              <div class="list-row-left">
                <span class="chip-dot ${p.connected ? '' : 'offline'}" title="${p.connected ? 'Connecté' : 'Hors ligne'}"></span>
                <span class="list-row-name">${D.esc(p.name)}</span>
                ${isAuthor ? '<span class="badge badge-classic">Auteur</span>' : ''}
                ${isTarget ? '<span class="badge badge-interrogation">Cible</span>' : ''}
                ${isAdvA ? '<span class="badge badge-a">Avocat A</span>' : ''}
                ${isAdvB ? '<span class="badge badge-b">Avocat B</span>' : ''}
                ${state.status === 'playing' && state.phase !== 'reveal' && acted ? '<span class="badge badge-ok">✓</span>' : ''}
              </div>
              <div class="inline-row" style="gap:6px;">
                <strong class="tabular">${p.score}</strong>
                <button type="button" class="btn btn-ghost btn-sm" data-kick-id="${D.esc(p.id)}" data-kick-name="${D.esc(p.name)}" title="Retirer" style="min-height:30px;padding:2px 8px;color:var(--danger);">✕</button>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;

    rosterEl.querySelectorAll('[data-kick-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-kick-id');
        const name = btn.getAttribute('data-kick-name');
        if (!confirm(`Retirer « ${name} » de la partie ?`)) return;
        try {
          await hostApi('/api/host/kick', { playerId: id });
        } catch (err) {
          D.showToast(err.message, 'error');
        }
      });
    });
  }

  let preselectHydratedKey = '';
  let draftWarmupIds = new Set();
  let draftDebateIds = new Set();

  function renderPreselectLists(state) {
    const m1List = document.getElementById('preselect-m1-list');
    const m4List = document.getElementById('preselect-m4-list');
    const m1Count = document.getElementById('preselect-m1-count');
    const m4Count = document.getElementById('preselect-m4-count');
    if (!m1List || !m4List || !state.host || !Array.isArray(state.host.dilemmas)) return;

    const dilemmas = state.host.dilemmas;
    const key = `${dilemmas.length}:${dilemmas.map((d) => d.id).join(',')}`;
    if (preselectHydratedKey !== key) {
      draftWarmupIds = new Set((state.settings.showWarmupDilemmaIds || []).map(Number));
      draftDebateIds = new Set((state.settings.showDebateDilemmaIds || []).map(Number));
      preselectHydratedKey = key;

      const buildItems = (targetSet, groupName) =>
        dilemmas
          .slice(0, 100)
          .map(
            (d, i) => `
              <label class="preselect-item">
                <input type="checkbox" data-preselect-group="${groupName}" value="${d.id}" ${targetSet.has(d.id) ? 'checked' : ''} />
                <span><strong>#${i + 1}</strong> ${D.esc(d.prompt)} — <span style="color:var(--opt-a-dark);">${D.esc(d.optionA)}</span> / <span style="color:var(--opt-b-dark);">${D.esc(d.optionB)}</span></span>
              </label>
            `
          )
          .join('');

      m1List.innerHTML = buildItems(draftWarmupIds, 'm1');
      m4List.innerHTML = buildItems(draftDebateIds, 'm4');

      m1List.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
        cb.addEventListener('change', () => {
          const id = Number(cb.value);
          if (cb.checked) draftWarmupIds.add(id);
          else draftWarmupIds.delete(id);
          if (m1Count) m1Count.textContent = String(draftWarmupIds.size);
        });
      });
      m4List.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
        cb.addEventListener('change', () => {
          const id = Number(cb.value);
          if (cb.checked) draftDebateIds.add(id);
          else draftDebateIds.delete(id);
          if (m4Count) m4Count.textContent = String(draftDebateIds.size);
        });
      });
    }

    if (m1Count) m1Count.textContent = String(draftWarmupIds.size);
    if (m4Count) m4Count.textContent = String(draftDebateIds.size);
  }

  function renderDilemmasMeta(state) {
    dilemmaCountLabel.textContent = `${state.dilemmaCount} dilemme${state.dilemmaCount > 1 ? 's' : ''}`;
    const sourceLabels = {
      default: 'Par défaut',
      google_sheet: 'Google Sheet (en cache)',
      csv: 'CSV importé',
      custom: 'Personnalisé',
    };
    const src = state.host ? state.host.lastDilemmasSource : 'default';
    dilemmaSourceBadge.textContent = sourceLabels[src] || src;

    if (state.host && !sheetUrlHydrated && state.host.lastSheetUrl) {
      sheetUrlInput.value = state.host.lastSheetUrl;
      sheetUrlHydrated = true;
    }

    if (state.host && Array.isArray(state.host.dilemmas)) {
      dilemmaPreviewList.innerHTML = state.host.dilemmas
        .slice(0, 80)
        .map((d, i) => `
          <div class="dilemma-preview-item">
            <strong>#${i + 1} ${D.esc(d.prompt)}</strong><br/>
            <span style="color:var(--opt-a-dark);">A: ${D.esc(d.optionA)}</span> ·
            <span style="color:var(--opt-b-dark);">B: ${D.esc(d.optionB)}</span>
          </div>
        `).join('');
    }
    renderPreselectLists(state);
  }

  function hydrateSettings(state) {
    if (settingsHydrated || !state.settings) return;
    const s = state.settings;
    document.getElementById('set-show-autoscale').checked = s.showAutoScale !== false;
    document.getElementById('set-show-m1').value = s.showWarmupCount ?? 3;
    document.getElementById('set-show-m2').value = s.showAuthorCount ?? 5;
    document.getElementById('set-show-m3').value = s.showTargetCount ?? 3;
    document.getElementById('set-show-m4').value = s.showDebateCount ?? 2;
    document.getElementById('set-total-rounds').value = s.totalRounds;
    document.getElementById('set-mode-plan').value = s.modePlan;
    document.getElementById('set-shuffle').checked = Boolean(s.shuffle);
    document.getElementById('set-c-exact').value = s.classicExact;
    document.getElementById('set-c-off1').value = s.classicOff1;
    document.getElementById('set-c-off2').value = s.classicOff2;
    document.getElementById('set-i-correct').value = s.interrogationCorrect;
    document.getElementById('set-i-bwin').value = s.interrogationBancoWin;
    document.getElementById('set-i-bloss').value = s.interrogationBancoLoss;
    document.getElementById('set-i-tmax').value = s.interrogationTargetMax;
    document.getElementById('set-m-hit').value = s.minorityHunterCorrect;
    document.getElementById('set-m-b0').value = s.minorityBluffZero;
    document.getElementById('set-m-b1').value = s.minorityBluffOne;
    document.getElementById('set-d-flip').value = s.debatePerFlip ?? 2;
    document.getElementById('set-d-win').value = s.debateWinBonus ?? 3;
    document.getElementById('set-d-max').value = s.debateMaxPoints ?? 8;
    settingsHydrated = true;
  }

  function handleState(state) {
    currentState = state;
    if (state.me) {
      scoreBadge.textContent = `${state.me.score} pt${state.me.score > 1 ? 's' : ''}`;
      scoreBadge.classList.remove('hidden');
    } else {
      scoreBadge.classList.add('hidden');
    }
    renderActionCard(state);
    renderRoster(state);
    renderDilemmasMeta(state);
    hydrateSettings(state);
    playerController.render(state);
  }

  function enterWorkspace(initialState) {
    pinGate.classList.add('hidden');
    workspace.classList.remove('hidden');
    loadNetworkInfo();
    if (initialState) handleState(initialState);
    if (stream) stream.close();
    stream = D.connectStream({
      getParams: () => ({ token: D.getToken(), pin: hostPin }),
      onState: handleState,
      onConnection: (ok) => {
        connDot.classList.toggle('offline', !ok);
        connBanner.classList.toggle('hidden', ok);
      },
      onKicked: () => {
        D.setToken('');
        if (stream) stream.refresh();
      },
    });
  }

  async function tryVerifyPin(pin, silent = false) {
    try {
      const res = await D.api('/api/host/verify', {
        method: 'POST',
        body: { pin, token: D.getToken() || undefined },
      });
      hostPin = pin;
      D.setHostPin(pin);
      enterWorkspace(res.state);
    } catch (err) {
      if (!silent) D.showToast(err.message, 'error');
      D.setHostPin('');
      hostPin = '';
      pinGate.classList.remove('hidden');
      workspace.classList.add('hidden');
    }
  }

  pinForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = pinInput.value.trim();
    if (!/^\d{4}$/.test(val)) {
      D.showToast('Entrez exactement 4 chiffres.', 'error');
      return;
    }
    tryVerifyPin(val, false);
  });

  // Google Sheets sync
  sheetSyncForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const url = sheetUrlInput.value.trim();
    if (!url) return;
    sheetSyncBtn.disabled = true;
    sheetSyncBtn.textContent = '…';
    try {
      const res = await hostApi('/api/host/dilemmas/sync-sheet', { url });
      preselectHydratedKey = '';
      D.showToast(`${res.count} dilemmes synchronisés et mis en cache !`, 'ok');
    } catch (err) {
      D.showToast(err.message, 'error');
    } finally {
      sheetSyncBtn.disabled = false;
      sheetSyncBtn.textContent = 'Sync';
    }
  });

  // Manual CSV file import
  csvFileInput.addEventListener('change', async () => {
    const file = csvFileInput.files && csvFileInput.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const res = await hostApi('/api/host/dilemmas/import-csv', { csv: text });
      preselectHydratedKey = '';
      D.showToast(`${res.count} dilemmes importés depuis le CSV !`, 'ok');
    } catch (err) {
      D.showToast(err.message, 'error');
    } finally {
      csvFileInput.value = '';
    }
  });

  restoreBtn.addEventListener('click', async () => {
    if (!confirm('Remplacer la liste actuelle par les 20 dilemmes par défaut ?')) return;
    try {
      const res = await hostApi('/api/host/dilemmas/restore', {});
      preselectHydratedKey = '';
      D.showToast(`${res.count} dilemmes par défaut restaurés.`, 'ok');
    } catch (err) {
      D.showToast(err.message, 'error');
    }
  });

  addDilemmaForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const prompt = document.getElementById('add-prompt').value.trim();
    const optionA = document.getElementById('add-opt-a').value.trim();
    const optionB = document.getElementById('add-opt-b').value.trim();
    try {
      await hostApi('/api/host/dilemmas/add', { prompt, optionA, optionB });
      document.getElementById('add-prompt').value = '';
      document.getElementById('add-opt-a').value = '';
      document.getElementById('add-opt-b').value = '';
      preselectHydratedKey = '';
      D.showToast('Dilemme ajouté !', 'ok');
    } catch (err) {
      D.showToast(err.message, 'error');
    }
  });

  const savePreselectBtn = document.getElementById('save-preselect-btn');
  if (savePreselectBtn) {
    savePreselectBtn.addEventListener('click', async () => {
      try {
        await hostApi('/api/host/settings', {
          showWarmupDilemmaIds: [...draftWarmupIds],
          showDebateDilemmaIds: [...draftDebateIds],
        });
        D.showToast('Pré-sélection Manche 1 & Manche 4 enregistrée !', 'ok');
      } catch (err) {
        D.showToast(err.message, 'error');
      }
    });
  }

  settingsForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const patch = {
      showAutoScale: document.getElementById('set-show-autoscale').checked,
      showWarmupCount: Number(document.getElementById('set-show-m1').value),
      showAuthorCount: Number(document.getElementById('set-show-m2').value),
      showTargetCount: Number(document.getElementById('set-show-m3').value),
      showDebateCount: Number(document.getElementById('set-show-m4').value),
      totalRounds: Number(document.getElementById('set-total-rounds').value),
      modePlan: document.getElementById('set-mode-plan').value,
      shuffle: document.getElementById('set-shuffle').checked,
      classicExact: Number(document.getElementById('set-c-exact').value),
      classicOff1: Number(document.getElementById('set-c-off1').value),
      classicOff2: Number(document.getElementById('set-c-off2').value),
      interrogationCorrect: Number(document.getElementById('set-i-correct').value),
      interrogationBancoWin: Number(document.getElementById('set-i-bwin').value),
      interrogationBancoLoss: Number(document.getElementById('set-i-bloss').value),
      interrogationTargetMax: Number(document.getElementById('set-i-tmax').value),
      minorityHunterCorrect: Number(document.getElementById('set-m-hit').value),
      minorityBluffZero: Number(document.getElementById('set-m-b0').value),
      minorityBluffOne: Number(document.getElementById('set-m-b1').value),
      debatePerFlip: Number(document.getElementById('set-d-flip').value),
      debateWinBonus: Number(document.getElementById('set-d-win').value),
      debateMaxPoints: Number(document.getElementById('set-d-max').value),
    };
    try {
      await hostApi('/api/host/settings', patch);
      settingsHydrated = false;
      D.showToast('Paramètres enregistrés !', 'ok');
    } catch (err) {
      D.showToast(err.message, 'error');
    }
  });

  document.getElementById('reset-keep-btn').addEventListener('click', async () => {
    if (!confirm('Réinitialiser les scores et revenir au lobby (les joueurs restent inscrits) ?')) return;
    try {
      await hostApi('/api/host/reset', { keepPlayers: true });
      D.showToast('Partie réinitialisée.', 'ok');
    } catch (err) {
      D.showToast(err.message, 'error');
    }
  });

  document.getElementById('reset-all-btn').addEventListener('click', async () => {
    if (!confirm('Tout effacer (scores et liste des joueurs) ?')) return;
    try {
      await hostApi('/api/host/reset', { keepPlayers: false });
      D.showToast('Lobby entièrement vidé.', 'ok');
    } catch (err) {
      D.showToast(err.message, 'error');
    }
  });

  // Auto-verify cached PIN on load
  if (hostPin && /^\d{4}$/.test(hostPin)) {
    tryVerifyPin(hostPin, true);
  }
})();
