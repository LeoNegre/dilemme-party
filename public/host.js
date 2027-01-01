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
  const soundSlot = document.getElementById('host-sound-slot');

  const tabControl = document.getElementById('tab-control');
  const tabPlay = document.getElementById('tab-play');
  const tabControlBadge = document.getElementById('tab-control-badge');
  const tabPlayBadge = document.getElementById('tab-play-badge');
  const panelControl = document.getElementById('panel-control');
  const panelPlay = document.getElementById('panel-play');

  const actionCard = document.getElementById('host-action-card');
  const soundboardCard = document.getElementById('host-soundboard-card');
  const rosterEl = document.getElementById('host-roster');
  const rosterCountEl = document.getElementById('roster-count');
  const rosterProgressBadge = document.getElementById('roster-progress-badge');
  const qrDetails = document.getElementById('qr-details');
  const qrSummaryUrl = document.getElementById('qr-summary-url');
  const qrContainer = document.getElementById('qr-container');
  const joinUrlDisplay = document.getElementById('join-url-display');
  const ipSelectorWrap = document.getElementById('ip-selector-wrap');
  const ipSelect = document.getElementById('ip-select');
  const copyUrlBtn = document.getElementById('copy-url-btn');

  const dilemmaCountLabel = document.getElementById('dilemma-count-label');
  const dilemmaSourceBadge = document.getElementById('dilemma-source-badge');
  const dilemmaUpdatedLabel = document.getElementById('dilemma-updated-label');
  const sheetNetPill = document.getElementById('sheet-net-pill');
  const dilemmaPreviewList = document.getElementById('dilemma-preview-list');
  const sheetUrlInput = document.getElementById('sheet-url-input');
  const sheetSyncForm = document.getElementById('sheet-sync-form');
  const sheetSyncBtn = document.getElementById('sheet-sync-btn');
  const sheetSyncError = document.getElementById('sheet-sync-error');
  const csvFileInput = document.getElementById('csv-file-input');
  const restoreBtn = document.getElementById('restore-dilemmas-btn');
  const addDilemmaForm = document.getElementById('add-dilemma-form');
  const settingsForm = document.getElementById('settings-form');

  const preselectSummaryEl = document.getElementById('preselect-summary');
  const preselectActiveList = document.getElementById('preselect-active-list');
  const preselectStageHint = document.getElementById('preselect-stage-hint');
  const clearPreselectStageBtn = document.getElementById('clear-preselect-stage-btn');
  const savePreselectBtn = document.getElementById('save-preselect-btn');

  let hostPin = D.getHostPin();
  let stream = null;
  let currentState = null;
  let currentJoinUrl = '';
  let networkInfo = null;
  let settingsHydrated = false;
  let lastHydratedSheetUrl = '';
  let lastStatusForQr = null;
  let qrUserToggled = false;
  let prevAudioSnap = null;

  // Jingle deduplication state (prevents local + SSE echo double-play)
  const handledJingleIds = new Set();
  let lastLocalJingle = null;

  // Pre-selection state for Mode Soirée (M1 Échauffement, M3 La Cible, M4 Duels)
  const PRESELECT_STAGES = {
    m1: {
      key: 'm1',
      short: 'M1',
      title: 'Manche 1 — Échauffement',
      settingKey: 'showWarmupDilemmaIds',
      badgeClass: 'badge-classic',
      hint: 'Dilemmes joués en priorité pendant l’échauffement (Le Panel).',
    },
    m3: {
      key: 'm3',
      short: 'M3',
      title: 'Manche 3 — La Cible',
      settingKey: 'showTargetDilemmaIds',
      badgeClass: 'badge-interrogation',
      hint: 'Dilemmes réservés en priorité pour L’Interrogatoire (La Cible).',
    },
    m4: {
      key: 'm4',
      short: 'M4',
      title: 'Manche 4 — Duels d’Influence',
      settingKey: 'showDebateDilemmaIds',
      badgeClass: 'badge-debate',
      hint: 'Dilemmes réservés en priorité pour les Duels d’Influence.',
    },
  };

  let activePreselectTab = 'm1';
  let preselectDirty = false;
  let preselectRenderKey = '';
  let draftPreselect = {
    m1: new Set(),
    m3: new Set(),
    m4: new Set(),
  };

  // Safe DilemmeFX wrappers
  function getFX() {
    return window.DilemmeFX || null;
  }

  function fxUnlock() {
    const fx = getFX();
    if (fx && typeof fx.unlock === 'function') fx.unlock();
  }

  function fxPlay(name) {
    const fx = getFX();
    if (fx && typeof fx.play === 'function') fx.play(name);
  }

  function fxVibrate(pattern) {
    const fx = getFX();
    if (fx && typeof fx.vibrate === 'function') fx.vibrate(pattern);
  }

  function fxConfetti(options) {
    const fx = getFX();
    if (fx && typeof fx.confetti === 'function') fx.confetti(options);
  }

  function rememberHandledJingle(id) {
    if (id === undefined || id === null) return;
    const key = String(id);
    handledJingleIds.add(key);
    if (handledJingleIds.size > 80) {
      const oldest = handledJingleIds.values().next().value;
      if (oldest !== undefined) handledJingleIds.delete(oldest);
    }
  }

  // Initialize DilemmeFX and mount compact sound toggle in header
  function initSoundControl() {
    const fx = getFX();
    if (fx && typeof fx.init === 'function') {
      fx.init();
    }
    if (!soundSlot) return;
    soundSlot.innerHTML = '';

    if (fx && typeof fx.createSoundButton === 'function') {
      const btn = fx.createSoundButton({ compact: true });
      if (btn && btn.nodeType === 1) {
        soundSlot.appendChild(btn);
        return;
      }
    }

    // Fallback toggle if DilemmeFX.createSoundButton is unavailable
    const fallbackBtn = document.createElement('button');
    fallbackBtn.type = 'button';
    fallbackBtn.className = 'btn btn-secondary btn-sm';
    fallbackBtn.style.minWidth = '36px';
    fallbackBtn.style.padding = '0 8px';

    const syncFallback = () => {
      const muted = Boolean(fx && typeof fx.isMuted === 'function' && fx.isMuted());
      fallbackBtn.textContent = muted ? '🔇' : '🔊';
      fallbackBtn.title = muted ? 'Activer le son' : 'Couper le son';
      fallbackBtn.setAttribute('aria-label', fallbackBtn.title);
      fallbackBtn.setAttribute('aria-pressed', String(!muted));
    };

    fallbackBtn.addEventListener('click', () => {
      const curFx = getFX();
      if (curFx && typeof curFx.toggleMute === 'function') {
        const nowMuted = curFx.toggleMute();
        if (!nowMuted) {
          fxUnlock();
          fxPlay('vote');
        }
      }
      syncFallback();
    });

    window.addEventListener('dilemme:mute-changed', syncFallback);
    syncFallback();
    soundSlot.appendChild(fallbackBtn);
  }

  // Embedded player controller (enablePhaseFx: false so host controls cues without double-play)
  const playerController = window.DilemmePlayer.createController({
    container: document.getElementById('host-player-root'),
    enablePhaseFx: false,
    onAfterJoin: (res) => {
      if (stream) stream.restart();
      if (res && res.state) {
        // Preserve existing host metadata until host-authenticated snapshot refreshes
        const merged = currentState && currentState.host && !res.state.host
          ? { ...res.state, host: currentState.host }
          : res.state;
        handleState(merged);
      }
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

  // Soundboard clicks -> play immediately locally + broadcast to TV & other clients
  if (soundboardCard) {
    soundboardCard.querySelectorAll('[data-jingle]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const name = btn.getAttribute('data-jingle');
        if (!name || !hostPin) return;

        btn.classList.add('is-firing');
        setTimeout(() => btn.classList.remove('is-firing'), 320);

        fxUnlock();
        fxPlay(name);
        fxVibrate(18);
        lastLocalJingle = { name, at: Date.now() };

        try {
          const res = await D.api('/api/host/jingle', {
            method: 'POST',
            body: { name },
            hostPin,
            timeoutMs: 6000,
          });
          const jingleId =
            res && res.jingle && res.jingle.id !== undefined
              ? res.jingle.id
              : res && res.id !== undefined
                ? res.id
                : null;
          if (jingleId !== null) {
            rememberHandledJingle(jingleId);
          }
        } catch (err) {
          D.showToast(err.message || 'Impossible de diffuser le jingle vers /tv.', 'error');
        }
      });
    });
  }

  // Receive jingle broadcasts from common.js (SSE or polling fallback) without double-playing own clicks
  window.addEventListener('dilemme:jingle', (evt) => {
    const jingle = evt && evt.detail;
    if (!jingle || !jingle.name) return;
    const id =
      jingle.id !== undefined && jingle.id !== null
        ? String(jingle.id)
        : `${jingle.name}:${jingle.ts || ''}`;
    if (handledJingleIds.has(id)) return;

    if (
      lastLocalJingle &&
      lastLocalJingle.name === jingle.name &&
      (Date.now() - lastLocalJingle.at) < 3000
    ) {
      rememberHandledJingle(id);
      lastLocalJingle = null;
      return;
    }

    rememberHandledJingle(id);
    fxPlay(jingle.name);
  });

  // Tasteful automatic audio cues on key game transitions
  function triggerHostAudioCues(state) {
    const roundKey = state.round
      ? `${state.round.roundNumber}:${state.round.phase}`
      : state.phase || state.status;
    const nextSnap = {
      status: state.status,
      phase: state.phase,
      playerCount: Array.isArray(state.players) ? state.players.length : 0,
      roundKey,
    };

    if (!prevAudioSnap) {
      prevAudioSnap = nextSnap;
      return;
    }

    const prev = prevAudioSnap;
    prevAudioSnap = nextSnap;

    if (prev.status === 'lobby' && nextSnap.status === 'lobby' && nextSnap.playerCount > prev.playerCount) {
      fxPlay('join');
      return;
    }
    if (prev.status === 'lobby' && nextSnap.status === 'playing') {
      fxPlay('start');
      return;
    }
    if (prev.phase !== 'reveal' && nextSnap.phase === 'reveal') {
      fxPlay('reveal');
      return;
    }
    if (prev.status !== 'finished' && nextSnap.status === 'finished') {
      fxPlay('fanfare');
      fxConfetti({ intensity: 'medium' });
    }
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

  function hostNeedsToAct(state) {
    if (!state || !state.me || state.status !== 'playing') return false;
    const me = state.me;
    if (state.phase === 'write_dilemmas') {
      return Boolean(me.isAuthor && !me.myWrittenDilemma);
    }
    const round = state.round;
    if (!round || round.phase === 'reveal') return false;
    const actedSet = new Set(round.actedPlayerIds || []);
    if (actedSet.has(me.id)) return false;

    if (round.phase === 'target_vote') return Boolean(me.isTarget);
    if (round.phase === 'guess_target') return !me.isTarget;
    if (round.phase === 'hunt_minority') return !me.isMinority;
    if (round.phase === 'debate_vote1' || round.phase === 'debate_vote2') {
      return !me.advocateSide;
    }
    return true;
  }

  function updateMobileTabBadges(state) {
    if (tabPlayBadge) {
      if (hostNeedsToAct(state)) {
        tabPlayBadge.textContent = 'À toi !';
        tabPlayBadge.className = 'tab-pill tab-pill-alert';
      } else if (!state.me && state.status === 'lobby') {
        tabPlayBadge.textContent = 'Rejoindre';
        tabPlayBadge.className = 'tab-pill';
      } else {
        tabPlayBadge.className = 'tab-pill hidden';
      }
    }

    if (tabControlBadge) {
      const round = state.round;
      const sh = state.show;
      if (state.phase === 'reveal') {
        tabControlBadge.textContent = 'Suivant';
        tabControlBadge.className = 'tab-pill tab-pill-ready';
      } else if (state.phase === 'write_dilemmas' && sh) {
        tabControlBadge.textContent = `${sh.submittedCount}/${sh.stageTotal}`;
        tabControlBadge.className = 'tab-pill';
      } else if (state.status === 'playing' && round) {
        tabControlBadge.textContent = `${round.actedCount}/${round.expectedCount}`;
        tabControlBadge.className = 'tab-pill';
      } else if (state.status === 'lobby' && state.players.length > 0) {
        tabControlBadge.textContent = `${state.players.length} j.`;
        tabControlBadge.className = 'tab-pill';
      } else {
        tabControlBadge.className = 'tab-pill hidden';
      }
    }
  }

  // Network & QR loader
  if (qrDetails) {
    qrDetails.addEventListener('toggle', () => {
      if (currentState) qrUserToggled = true;
    });
  }

  function syncQrCollapse(state) {
    if (!qrDetails) return;
    if (lastStatusForQr !== state.status) {
      lastStatusForQr = state.status;
      qrUserToggled = false;
      qrDetails.open = state.status === 'lobby';
    } else if (!qrUserToggled) {
      qrDetails.open = state.status === 'lobby';
    }
  }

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
    if (qrSummaryUrl) {
      qrSummaryUrl.textContent = url.replace(/^https?:\/\//i, '');
    }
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

  // Online / offline status badge for Google Sheet Sync
  function updateSheetNetStatus() {
    if (!sheetNetPill) return;
    const online = navigator.onLine !== false;
    sheetNetPill.textContent = online ? 'Internet : connecté' : 'Hors-ligne (cache actif)';
    sheetNetPill.classList.toggle('is-offline', !online);
  }
  window.addEventListener('online', updateSheetNetStatus);
  window.addEventListener('offline', updateSheetNetStatus);
  updateSheetNetStatus();

  function showSheetSyncError(message) {
    if (!sheetSyncError) return;
    if (!message) {
      sheetSyncError.textContent = '';
      sheetSyncError.classList.add('hidden');
      return;
    }
    sheetSyncError.textContent = `${message} Astuce : vous pouvez aussi importer un fichier .csv local juste en dessous.`;
    sheetSyncError.classList.remove('hidden');
  }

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

  function getForceAdvanceLabel(round) {
    if (!round) return 'Phase suivante →';
    const allDone = round.expectedCount > 0 && round.actedCount >= round.expectedCount;
    switch (round.phase) {
      case 'vote':
        if (round.mode === 'minority') return allDone ? 'Passer à l’enquête →' : 'Passer à l’enquête →';
        return 'Passer aux prédictions →';
      case 'target_vote':
        return 'Passer aux questions & paris →';
      case 'debate_vote1':
        return 'Lancer les plaidoyers →';
      case 'predict':
      case 'guess_target':
      case 'hunt_minority':
      case 'debate_vote2':
        return 'Révéler les résultats →';
      default:
        return 'Phase suivante →';
    }
  }

  function renderActionCard(state) {
    const round = state.round;
    const sh = state.show;
    // Preserve open state of "Mode libre" details across live lobby updates
    const prevFreeDetails = actionCard.querySelector('#host-free-mode-details');
    const keepFreeOpen = Boolean(prevFreeDetails && prevFreeDetails.open);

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
          ${state.dilemmaCount} dilemme${state.dilemmaCount > 1 ? 's' : ''} prêts hors-ligne.
        </p>

        <div class="show-summary-pill tabular">
          Pour ${state.players.length || '…'} joueur${state.players.length > 1 ? 's' : ''} :
          ${pv.warmupCount} échauffement → ${pv.authorCount} auteurs → ${pv.targetCount} cibles → ${pv.debateCount} duel${pv.debateCount > 1 ? 's' : ''}
        </div>
        <button id="host-start-show-btn" class="btn btn-accent btn-block host-cta-primary" ${canStart ? '' : 'disabled'}>
          Lancer la Soirée en 4 Manches
        </button>

        <details id="host-free-mode-details" class="panel-details" ${keepFreeOpen ? 'open' : ''}>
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
          <button id="host-restart-btn" class="btn btn-accent btn-block host-cta-primary">Rejouer avec les mêmes joueurs</button>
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
          <button id="host-force-btn" class="btn btn-accent btn-block host-cta-primary" ${sh.submittedCount > 0 ? '' : 'disabled'}>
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
          : 'Manche suivante →';
      const forceLabel = getForceAdvanceLabel(round);
      const pct = round.expectedCount > 0
        ? Math.min(100, Math.round((round.actedCount / round.expectedCount) * 100))
        : 0;
      const isRevealAction = forceLabel.startsWith('Révéler');

      actionCard.innerHTML = `
        ${D.renderStageBar(sh)}
        <div class="round-header" style="margin-bottom:8px;">
          <span class="badge ${meta.badgeClass}">${D.esc(meta.label)} · ${D.esc(phaseNames[round.phase] || round.phase)}</span>
          <span class="badge badge-neutral tabular">Manche ${round.roundNumber} / ${state.totalRounds}</span>
        </div>

        <p style="font-weight:800;margin:0 0 8px;font-size:0.98rem;line-height:1.3;">
          ${D.esc(round.dilemma.prompt)}
        </p>

        <div class="host-dilemma-mini">
          <div class="host-dilemma-opt a"><strong>A ·</strong> ${D.esc(round.dilemma.optionA)}</div>
          <div class="host-dilemma-opt b"><strong>B ·</strong> ${D.esc(round.dilemma.optionB)}</div>
        </div>

        ${round.phase !== 'reveal' ? `
          <div class="inline-row" style="justify-content:space-between;font-size:0.86rem;font-weight:700;margin-bottom:6px;">
            <span>Réponses reçues</span>
            <span class="tabular">${round.actedCount} / ${round.expectedCount}</span>
          </div>
          <div class="progress-track" style="margin-bottom:12px;">
            <div class="progress-fill" style="width:${pct}%"></div>
          </div>

          <div class="options-stack" style="gap:8px;">
            <button id="host-force-btn" class="btn ${isRevealAction ? 'btn-accent' : 'btn-primary'} btn-block host-cta-primary">
              ${D.esc(forceLabel)}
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
            <button id="host-next-btn" class="btn btn-accent btn-block host-cta-primary">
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
        fxUnlock();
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
        fxUnlock();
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
        fxUnlock();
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
        fxUnlock();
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
        fxUnlock();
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
        fxUnlock();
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
        fxUnlock();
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
    if (rosterProgressBadge) {
      if (state.status === 'playing' && state.phase === 'write_dilemmas' && state.show) {
        rosterProgressBadge.textContent = `${state.show.submittedCount}/${state.show.stageTotal} écrits`;
        rosterProgressBadge.classList.remove('hidden');
      } else if (state.status === 'playing' && state.round && state.round.phase !== 'reveal') {
        rosterProgressBadge.textContent = `${state.round.actedCount}/${state.round.expectedCount} prêts`;
        rosterProgressBadge.classList.remove('hidden');
      } else {
        rosterProgressBadge.classList.add('hidden');
      }
    }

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
          const isMe = state.me && p.id === state.me.id;
          return `
            <div class="list-row ${isMe ? 'is-me' : ''}">
              <div class="list-row-left">
                <span class="chip-dot ${p.connected ? '' : 'offline'}" title="${p.connected ? 'Connecté' : 'Hors ligne'}"></span>
                <span class="list-row-name">${D.esc(p.name)}${isMe ? ' (toi)' : ''}</span>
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

  // Mode Soirée Pre-selection (Manche 1, Manche 3, Manche 4)
  function formatPreselectNumbers(idSet, dilemmas) {
    if (!idSet || idSet.size === 0) return 'Auto';
    const indexById = new Map(dilemmas.map((d, i) => [d.id, i + 1]));
    const nums = [...idSet]
      .filter((id) => indexById.has(id))
      .sort((a, b) => indexById.get(a) - indexById.get(b))
      .map((id) => `#${indexById.get(id)}`);
    if (!nums.length) return 'Auto';
    return nums.join(', ');
  }

  function updatePreselectControls(dilemmas) {
    const m1CountEl = document.getElementById('preselect-m1-count');
    const m3CountEl = document.getElementById('preselect-m3-count');
    const m4CountEl = document.getElementById('preselect-m4-count');
    if (m1CountEl) m1CountEl.textContent = String(draftPreselect.m1.size);
    if (m3CountEl) m3CountEl.textContent = String(draftPreselect.m3.size);
    if (m4CountEl) m4CountEl.textContent = String(draftPreselect.m4.size);

    if (preselectSummaryEl) {
      const pills = ['m1', 'm3', 'm4'].map((stageKey) => {
        const meta = PRESELECT_STAGES[stageKey];
        const summary = formatPreselectNumbers(draftPreselect[stageKey], dilemmas);
        return `<span class="badge ${meta.badgeClass} tabular">${meta.short} : ${D.esc(summary)}</span>`;
      });
      preselectSummaryEl.innerHTML = pills.join('');
    }

    if (savePreselectBtn) {
      savePreselectBtn.classList.toggle('btn-accent', preselectDirty);
      savePreselectBtn.classList.toggle('btn-secondary', !preselectDirty);
      savePreselectBtn.textContent = preselectDirty
        ? 'Enregistrer les modifications (M1 · M3 · M4)'
        : 'Enregistrer la pré-sélection (M1 · M3 · M4)';
    }

    const activeMeta = PRESELECT_STAGES[activePreselectTab];
    if (preselectStageHint && activeMeta) {
      preselectStageHint.textContent = activeMeta.hint;
    }

    document.querySelectorAll('[data-preselect-tab]').forEach((btn) => {
      const isAct = btn.getAttribute('data-preselect-tab') === activePreselectTab;
      btn.classList.toggle('active', isAct);
      btn.setAttribute('aria-selected', String(isAct));
    });
  }

  function renderPreselectActiveList(dilemmas) {
    if (!preselectActiveList) return;
    const activeSet = draftPreselect[activePreselectTab];
    if (!dilemmas.length) {
      preselectActiveList.innerHTML = '<p class="card-subtitle" style="margin:6px 0;">Aucun dilemme chargé.</p>';
      return;
    }

    preselectActiveList.innerHTML = dilemmas
      .slice(0, 120)
      .map((d, i) => {
        const checked = activeSet.has(d.id);
        const otherTags = ['m1', 'm3', 'm4']
          .filter((k) => k !== activePreselectTab && draftPreselect[k].has(d.id))
          .map((k) => `<span class="badge ${PRESELECT_STAGES[k].badgeClass}" style="padding:1px 6px;font-size:0.68rem;">${PRESELECT_STAGES[k].short}</span>`)
          .join(' ');
        return `
          <label class="preselect-item ${checked ? 'is-checked' : ''}">
            <input type="checkbox" value="${d.id}" ${checked ? 'checked' : ''} />
            <span>
              <strong>#${i + 1}</strong> ${otherTags} ${D.esc(d.prompt)} —
              <span style="color:var(--opt-a-dark);">${D.esc(d.optionA)}</span> /
              <span style="color:var(--opt-b-dark);">${D.esc(d.optionB)}</span>
            </span>
          </label>
        `;
      })
      .join('');

    preselectActiveList.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const id = Number(cb.value);
        if (cb.checked) activeSet.add(id);
        else activeSet.delete(id);
        cb.closest('.preselect-item')?.classList.toggle('is-checked', cb.checked);
        preselectDirty = true;
        updatePreselectControls(dilemmas);
      });
    });
  }

  function renderPreselectLists(state) {
    if (!state.host || !Array.isArray(state.host.dilemmas)) return;
    const dilemmas = state.host.dilemmas;
    const validIds = new Set(dilemmas.map((d) => d.id));

    const s = state.settings || {};
    const m1Ids = (s.showWarmupDilemmaIds || []).map(Number).filter((id) => validIds.has(id));
    const m3Ids = (s.showTargetDilemmaIds || []).map(Number).filter((id) => validIds.has(id));
    const m4Ids = (s.showDebateDilemmaIds || []).map(Number).filter((id) => validIds.has(id));

    const nextKey = [
      dilemmas.map((d) => d.id).join(','),
      m1Ids.join(','),
      m3Ids.join(','),
      m4Ids.join(','),
      activePreselectTab,
    ].join('|');

    if (!preselectDirty) {
      draftPreselect.m1 = new Set(m1Ids);
      draftPreselect.m3 = new Set(m3Ids);
      draftPreselect.m4 = new Set(m4Ids);
    } else {
      // Prune deleted dilemma IDs if dilemma list changed underneath
      for (const k of ['m1', 'm3', 'm4']) {
        for (const id of [...draftPreselect[k]]) {
          if (!validIds.has(id)) draftPreselect[k].delete(id);
        }
      }
    }

    if (preselectRenderKey !== nextKey && !preselectDirty) {
      preselectRenderKey = nextKey;
      renderPreselectActiveList(dilemmas);
    } else if (!preselectActiveList.children.length) {
      renderPreselectActiveList(dilemmas);
    }

    updatePreselectControls(dilemmas);
  }

  document.querySelectorAll('[data-preselect-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.getAttribute('data-preselect-tab');
      if (!PRESELECT_STAGES[tab]) return;
      activePreselectTab = tab;
      preselectRenderKey = '';
      if (currentState && currentState.host && Array.isArray(currentState.host.dilemmas)) {
        renderPreselectActiveList(currentState.host.dilemmas);
        updatePreselectControls(currentState.host.dilemmas);
      }
    });
  });

  if (clearPreselectStageBtn) {
    clearPreselectStageBtn.addEventListener('click', () => {
      draftPreselect[activePreselectTab].clear();
      preselectDirty = true;
      if (currentState && currentState.host && Array.isArray(currentState.host.dilemmas)) {
        renderPreselectActiveList(currentState.host.dilemmas);
        updatePreselectControls(currentState.host.dilemmas);
      }
    });
  }

  function formatUpdatedTime(isoStr) {
    if (!isoStr) return '';
    try {
      const dt = new Date(isoStr);
      if (Number.isNaN(dt.getTime())) return '';
      return dt.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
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

    if (dilemmaUpdatedLabel) {
      const updatedTime = state.host ? formatUpdatedTime(state.host.lastDilemmasUpdatedAt) : '';
      dilemmaUpdatedLabel.textContent = updatedTime
        ? `Cache local prêt · maj ${updatedTime}`
        : 'Cache local prêt (100% hors-ligne)';
    }

    if (state.host && state.host.lastSheetUrl) {
      const serverUrl = state.host.lastSheetUrl;
      const isFocused = document.activeElement === sheetUrlInput;
      if (!lastHydratedSheetUrl || (!isFocused && serverUrl !== lastHydratedSheetUrl)) {
        sheetUrlInput.value = serverUrl;
        lastHydratedSheetUrl = serverUrl;
      }
    }

    renderPreselectLists(state);

    if (state.host && Array.isArray(state.host.dilemmas)) {
      const m1Set = new Set((state.settings.showWarmupDilemmaIds || []).map(Number));
      const m3Set = new Set((state.settings.showTargetDilemmaIds || []).map(Number));
      const m4Set = new Set((state.settings.showDebateDilemmaIds || []).map(Number));
      dilemmaPreviewList.innerHTML = state.host.dilemmas
        .slice(0, 80)
        .map((d, i) => {
          const tags = [];
          if (m1Set.has(d.id)) tags.push('<span class="badge badge-classic" style="padding:1px 6px;font-size:0.68rem;">M1</span>');
          if (m3Set.has(d.id)) tags.push('<span class="badge badge-interrogation" style="padding:1px 6px;font-size:0.68rem;">M3</span>');
          if (m4Set.has(d.id)) tags.push('<span class="badge badge-debate" style="padding:1px 6px;font-size:0.68rem;">M4</span>');
          return `
            <div class="dilemma-preview-item">
              <strong>#${i + 1}</strong> ${tags.join(' ')} <strong>${D.esc(d.prompt)}</strong><br/>
              <span style="color:var(--opt-a-dark);">A: ${D.esc(d.optionA)}</span> ·
              <span style="color:var(--opt-b-dark);">B: ${D.esc(d.optionB)}</span>
            </div>
          `;
        })
        .join('');
    }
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
    triggerHostAudioCues(state);
    if (state.me) {
      scoreBadge.textContent = `${state.me.score} pt${state.me.score > 1 ? 's' : ''}`;
      scoreBadge.classList.remove('hidden');
    } else {
      scoreBadge.classList.add('hidden');
    }
    syncQrCollapse(state);
    updateMobileTabBadges(state);
    renderActionCard(state);
    renderRoster(state);
    renderDilemmasMeta(state);
    hydrateSettings(state);
    playerController.render(state);
  }

  function enterWorkspace(initialState) {
    pinGate.classList.add('hidden');
    workspace.classList.remove('hidden');
    prevAudioSnap = null;
    loadNetworkInfo();
    if (initialState) handleState(initialState);
    if (stream) stream.close();
    stream = D.connectStream({
      getParams: () => ({ token: D.getToken(), pin: hostPin }),
      onState: handleState,
      onConnection: (ok) => {
        connDot.classList.toggle('offline', !ok);
        connDot.title = ok ? 'Connecté' : 'Hors ligne / Reconnexion…';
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
      if (!silent) {
        D.showToast(err.message, 'error');
        pinInput.select();
      }
      D.setHostPin('');
      hostPin = '';
      pinGate.classList.remove('hidden');
      workspace.classList.add('hidden');
    }
  }

  pinInput.addEventListener('input', () => {
    const digits = pinInput.value.replace(/\D+/g, '').slice(0, 4);
    if (pinInput.value !== digits) pinInput.value = digits;
  });

  pinForm.addEventListener('submit', (e) => {
    e.preventDefault();
    fxUnlock();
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
    if (!url) {
      showSheetSyncError('Collez d’abord le lien de votre Google Sheet.');
      return;
    }
    showSheetSyncError('');
    if (navigator.onLine === false) {
      showSheetSyncError('Votre appareil semble hors-ligne : la synchronisation Google Sheets nécessite Internet.');
      D.showToast('Appareil hors-ligne — utilisez le cache local ou un .csv.', 'error');
      return;
    }
    sheetSyncBtn.disabled = true;
    sheetSyncBtn.textContent = '…';
    try {
      const res = await hostApi('/api/host/dilemmas/sync-sheet', { url });
      preselectDirty = false;
      preselectRenderKey = '';
      lastHydratedSheetUrl = url;
      showSheetSyncError('');
      D.showToast(`${res.count} dilemmes synchronisés et mis en cache !`, 'ok');
    } catch (err) {
      showSheetSyncError(err.message || 'Échec de synchronisation Google Sheets.');
      D.showToast(err.message, 'error');
    } finally {
      sheetSyncBtn.disabled = false;
      sheetSyncBtn.textContent = 'Sync';
    }
  });

  // Manual CSV file import (100% offline fallback)
  csvFileInput.addEventListener('change', async () => {
    const file = csvFileInput.files && csvFileInput.files[0];
    if (!file) return;
    showSheetSyncError('');
    try {
      const text = await file.text();
      const res = await hostApi('/api/host/dilemmas/import-csv', { csv: text });
      preselectDirty = false;
      preselectRenderKey = '';
      D.showToast(`${res.count} dilemmes importés depuis le CSV !`, 'ok');
    } catch (err) {
      showSheetSyncError(err.message || 'Impossible de lire ce fichier CSV.');
      D.showToast(err.message, 'error');
    } finally {
      csvFileInput.value = '';
    }
  });

  restoreBtn.addEventListener('click', async () => {
    if (!confirm('Remplacer la liste actuelle par les 20 dilemmes par défaut ?')) return;
    showSheetSyncError('');
    try {
      const res = await hostApi('/api/host/dilemmas/restore', {});
      preselectDirty = false;
      preselectRenderKey = '';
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
      preselectRenderKey = '';
      D.showToast('Dilemme ajouté !', 'ok');
    } catch (err) {
      D.showToast(err.message, 'error');
    }
  });

  if (savePreselectBtn) {
    savePreselectBtn.addEventListener('click', async () => {
      savePreselectBtn.disabled = true;
      try {
        await hostApi('/api/host/settings', {
          showWarmupDilemmaIds: [...draftPreselect.m1],
          showTargetDilemmaIds: [...draftPreselect.m3],
          showDebateDilemmaIds: [...draftPreselect.m4],
        });
        preselectDirty = false;
        preselectRenderKey = '';
        D.showToast('Pré-sélection Manche 1, Manche 3 & Manche 4 enregistrée !', 'ok');
      } catch (err) {
        D.showToast(err.message, 'error');
      } finally {
        savePreselectBtn.disabled = false;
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

  initSoundControl();

  // Auto-verify cached PIN on load
  if (hostPin && /^\d{4}$/.test(hostPin)) {
    tryVerifyPin(hostPin, true);
  } else if (pinInput) {
    pinInput.focus();
  }
})();
