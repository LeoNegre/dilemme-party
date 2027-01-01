'use strict';

window.Dilemme = (() => {
  const TOKEN_KEY = 'dilemme_player_token';
  const NAME_KEY = 'dilemme_player_name';
  const PIN_KEY = 'dilemme_host_pin';

  const MODE_META = {
    classic: {
      key: 'classic',
      label: 'Le Panel',
      short: 'Classique',
      badgeClass: 'badge-classic',
      calloutClass: 'callout-classic',
      desc: 'Votez secrètement, puis devinez combien ont choisi A ou B.',
    },
    interrogation: {
      key: 'interrogation',
      label: "L'Interrogatoire",
      short: 'La Cible',
      badgeClass: 'badge-interrogation',
      calloutClass: 'callout-interrogation',
      desc: 'Posez des questions Oui/Non à la Cible et pariez sur son choix !',
    },
    minority: {
      key: 'minority',
      label: 'Démasque la Minorité',
      short: 'Minorité',
      badgeClass: 'badge-minority',
      calloutClass: 'callout-minority',
      desc: 'Les minoritaires bluffent. Démasquez qui s’est écarté du groupe !',
    },
    debate: {
      key: 'debate',
      label: 'Duel d’Influence',
      short: 'Duel',
      badgeClass: 'badge-debate',
      calloutClass: 'callout-debate',
      desc: '2 avocats défendent A et B pour faire changer d’avis le jury !',
    },
  };

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getModeMeta(mode) {
    return MODE_META[mode] || MODE_META.classic;
  }

  function formatDelta(n) {
    if (n === null || n === undefined) return '';
    if (n > 0) return `+${n}`;
    if (n < 0) return `−${Math.abs(n)}`;
    return '0';
  }

  function getToken() {
    try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; }
  }

  function setToken(token) {
    try {
      if (token) localStorage.setItem(TOKEN_KEY, token);
      else localStorage.removeItem(TOKEN_KEY);
    } catch { /* ignore */ }
  }

  function getSavedName() {
    try { return localStorage.getItem(NAME_KEY) || ''; } catch { return ''; }
  }

  function setSavedName(name) {
    try {
      if (name) localStorage.setItem(NAME_KEY, name);
      else localStorage.removeItem(NAME_KEY);
    } catch { /* ignore */ }
  }

  function getHostPin() {
    try { return localStorage.getItem(PIN_KEY) || ''; } catch { return ''; }
  }

  function setHostPin(pin) {
    try {
      if (pin) localStorage.setItem(PIN_KEY, pin);
      else localStorage.removeItem(PIN_KEY);
    } catch { /* ignore */ }
  }

  let toastTimer = null;
  function showToast(message, kind = 'info') {
    let el = document.getElementById('dilemme-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'dilemme-toast';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    el.className = `toast ${kind === 'error' ? 'error' : kind === 'ok' ? 'ok' : ''}`;
    el.textContent = message;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.add('hidden');
    }, 3200);
  }

  async function api(url, options = {}) {
    const headers = {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    };
    const token = options.token !== undefined ? options.token : getToken();
    if (token) headers['X-Player-Token'] = token;
    if (options.hostPin) headers['X-Host-Pin'] = options.hostPin;

    let controller = null;
    let timeoutId = null;
    if (typeof options.timeoutMs === 'number' && options.timeoutMs > 0 && typeof AbortController === 'function') {
      controller = new AbortController();
      timeoutId = setTimeout(() => controller.abort(), options.timeoutMs);
    }

    let res;
    try {
      res = await fetch(url, {
        method: options.method || 'GET',
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        cache: 'no-store',
        signal: options.signal || (controller ? controller.signal : undefined),
      });
    } catch (fetchErr) {
      if (fetchErr && fetchErr.name === 'AbortError') {
        throw new Error('Délai dépassé — vérifiez votre connexion au Wi-Fi local.');
      }
      throw new Error('Impossible de joindre le serveur local (vérifiez le Wi-Fi).');
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }

    let data = null;
    try {
      data = await res.json();
    } catch {
      throw new Error(`Réponse invalide du serveur (${res.status}).`);
    }
    if (!res.ok || (data && data.ok === false)) {
      const err = new Error((data && data.error) || `Erreur serveur (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  // Resilient SSE stream with initial snapshot, revision guard, jingle broadcast/fallback,
  // and adaptive polling fallback (keeps mobile clients and proxy-buffered browsers in sync).
  function connectStream({ getParams, onState, onConnection, onKicked, onJingle }) {
    const JINGLE_MAX_AGE_MS = 8000;
    let es = null;
    let closed = false;
    let retryMs = 1000;
    let reconnectTimer = null;
    let fallbackTimer = null;
    let lastSseMessageAt = 0;
    let lastSnapshotAt = 0;
    let snapshotInFlight = false;
    let lastRevision = -1;
    let lastHadMe = null;
    const seenJingleIds = new Set();

    function rememberJingleId(id) {
      seenJingleIds.add(id);
      if (seenJingleIds.size > 80) {
        const oldest = seenJingleIds.values().next().value;
        if (oldest !== undefined) seenJingleIds.delete(oldest);
      }
    }

    function emitJingle(jingle) {
      if (!jingle || typeof jingle !== 'object') return;
      const name = typeof jingle.name === 'string' ? jingle.name.trim() : '';
      if (!name) return;
      const id =
        jingle.id !== undefined && jingle.id !== null
          ? String(jingle.id)
          : `${name}:${jingle.ts || ''}`;
      if (seenJingleIds.has(id)) return;
      if (typeof jingle.ts === 'number' && Number.isFinite(jingle.ts)) {
        if (Date.now() - jingle.ts > JINGLE_MAX_AGE_MS) {
          rememberJingleId(id);
          return;
        }
      }
      rememberJingleId(id);
      try {
        window.dispatchEvent(new CustomEvent('dilemme:jingle', { detail: jingle }));
      } catch {
        // Ignore dispatch errors in restricted environments.
      }
      if (onJingle) {
        try {
          onJingle(jingle);
        } catch {
          // Ignore listener error.
        }
      }
    }

    function buildUrl() {
      const params = new URLSearchParams(getParams() || {});
      const qs = params.toString();
      return qs ? `/api/events?${qs}` : '/api/events';
    }

    function applyState(state, fromSse = false) {
      if (!state || typeof state !== 'object') return;
      if (fromSse) lastSseMessageAt = Date.now();
      if (state.lastJingle) {
        emitJingle(state.lastJingle);
      }
      const rev = typeof state.revision === 'number' ? state.revision : -1;
      const hasMe = Boolean(state.me);
      if (rev !== -1 && lastRevision !== -1 && rev < lastRevision && hasMe === lastHadMe) {
        return;
      }
      if (rev !== -1) lastRevision = rev;
      lastHadMe = hasMe;
      onState(state);
    }

    async function fetchSnapshot() {
      if (closed || snapshotInFlight) return;
      snapshotInFlight = true;
      lastSnapshotAt = Date.now();
      try {
        const params = getParams() || {};
        const data = await api('/api/state', {
          token: params.token || '',
          hostPin: params.pin || '',
          timeoutMs: 8000,
        });
        if (data && data.state) {
          applyState(data.state, false);
          if (onConnection) onConnection(true);
        }
      } catch {
        const sseOpen = Boolean(es && es.readyState === EventSource.OPEN);
        const sseRecent = lastSseMessageAt > 0 && (Date.now() - lastSseMessageAt) < 12000;
        if ((!sseOpen || !sseRecent) && onConnection) onConnection(false);
      } finally {
        snapshotInFlight = false;
      }
    }

    function startFallbackPolling() {
      clearInterval(fallbackTimer);
      fallbackTimer = setInterval(() => {
        if (closed || document.hidden) return;
        const now = Date.now();
        const sseOpen = Boolean(es && es.readyState === EventSource.OPEN);
        const sseDelivered = lastSseMessageAt > 0;
        if (!sseOpen || !sseDelivered) {
          // Fast polling while SSE is reconnecting or proxy-buffered.
          fetchSnapshot();
        } else if ((now - lastSseMessageAt) >= 10000 && (now - lastSnapshotAt) >= 10000) {
          // Gentle safety-net poll if SSE has been silent for 10s.
          fetchSnapshot();
        }
      }, 1500);
    }

    function open() {
      if (closed) return;
      clearTimeout(reconnectTimer);
      if (es) {
        try { es.close(); } catch { /* ignore */ }
      }

      es = new EventSource(buildUrl());

      es.onopen = () => {
        retryMs = 1000;
        if (onConnection) onConnection(true);
      };

      es.onmessage = (evt) => {
        try {
          const state = JSON.parse(evt.data);
          applyState(state, true);
          if (onConnection) onConnection(true);
        } catch {
          // Ignore malformed event.
        }
      };

      es.addEventListener('jingle', (evt) => {
        lastSseMessageAt = Date.now();
        try {
          const jingle = JSON.parse(evt.data);
          emitJingle(jingle);
          if (onConnection) onConnection(true);
        } catch {
          // Ignore malformed jingle payload.
        }
      });

      es.addEventListener('kicked', () => {
        if (onKicked) onKicked();
      });

      es.onerror = () => {
        try { es.close(); } catch { /* ignore */ }
        es = null;
        if (!closed) {
          fetchSnapshot();
          reconnectTimer = setTimeout(open, retryMs);
          retryMs = Math.min(8000, Math.round(retryMs * 1.5));
        }
      };
    }

    const onVisible = () => {
      if (!document.hidden && !closed) {
        fetchSnapshot();
        if (!es || es.readyState === EventSource.CLOSED) {
          retryMs = 500;
          open();
        }
      }
    };

    const onOnline = () => {
      if (!closed) {
        retryMs = 500;
        open();
        fetchSnapshot();
      }
    };

    const onOffline = () => {
      if (!closed && onConnection) {
        onConnection(false);
      }
    };

    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    // Always render immediately from /api/state without waiting on SSE buffering.
    fetchSnapshot();
    open();
    startFallbackPolling();

    return {
      restart() {
        lastRevision = -1;
        retryMs = 500;
        fetchSnapshot();
        open();
      },
      refresh() {
        return fetchSnapshot();
      },
      close() {
        closed = true;
        clearTimeout(reconnectTimer);
        clearInterval(fallbackTimer);
        document.removeEventListener('visibilitychange', onVisible);
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', onOffline);
        if (es) {
          try { es.close(); } catch { /* ignore */ }
        }
      },
    };
  }

  function renderSplitBar(counts, dilemma, extraTrackClass = '') {
    const a = counts ? counts.A : 0;
    const b = counts ? counts.B : 0;
    const total = a + b;
    const pctA = total > 0 ? Math.round((a / total) * 100) : 50;
    const pctB = total > 0 ? 100 - pctA : 50;

    return `
      <div class="split-bar-wrap">
        <div class="split-bar-labels">
          <span style="color: var(--opt-a-dark);">A · ${esc(a)} (${pctA}%)</span>
          <span style="color: var(--opt-b-dark);">${pctB}% (${esc(b)}) · B</span>
        </div>
        <div class="split-bar-track ${esc(extraTrackClass)}">
          <div class="split-seg a" style="width:${pctA}%">${a > 0 ? `${a} A` : ''}</div>
          <div class="split-seg b" style="width:${pctB}%">${b > 0 ? `${b} B` : ''}</div>
        </div>
        ${dilemma ? `
          <div class="split-bar-labels" style="margin-top:6px;font-size:0.8rem;font-weight:600;color:var(--ink-secondary);">
            <span style="max-width:48%;">${esc(dilemma.optionA)}</span>
            <span style="max-width:48%;text-align:right;">${esc(dilemma.optionB)}</span>
          </div>
        ` : ''}
      </div>
    `;
  }

  function renderVotersByOption(votersByOption) {
    if (!votersByOption) return '';
    return `
      <div class="voters-reveal-grid">
        <div class="voters-col a">
          <strong style="color:var(--opt-a-dark);">Ont voté A (${votersByOption.A.length})</strong>
          ${votersByOption.A.length ? votersByOption.A.map(esc).join(', ') : '<em>Personne</em>'}
        </div>
        <div class="voters-col b">
          <strong style="color:var(--opt-b-dark);">Ont voté B (${votersByOption.B.length})</strong>
          ${votersByOption.B.length ? votersByOption.B.map(esc).join(', ') : '<em>Personne</em>'}
        </div>
      </div>
    `;
  }

  function renderLeaderboard(leaderboard, myId = null, maxItems = null) {
    const items = maxItems ? leaderboard.slice(0, maxItems) : leaderboard;
    if (!items.length) {
      return '<p class="card-subtitle" style="margin:0;">Aucun joueur pour le moment.</p>';
    }
    return `
      <div class="list-stack">
        ${items.map((p, idx) => {
          const rankClass = idx === 0 ? 'r1' : idx === 1 ? 'r2' : idx === 2 ? 'r3' : '';
          const delta = p.lastDelta;
          const deltaBadge =
            delta === null || delta === undefined
              ? ''
              : delta > 0
                ? `<span class="badge badge-ok tabular">+${delta}</span>`
                : delta < 0
                  ? `<span class="badge badge-danger tabular">−${Math.abs(delta)}</span>`
                  : `<span class="badge badge-neutral tabular">0</span>`;
          return `
            <div class="list-row ${myId && p.id === myId ? 'is-me' : ''}">
              <div class="list-row-left">
                <span class="rank-num ${rankClass}">${idx + 1}</span>
                <span class="list-row-name">${esc(p.name)}${myId && p.id === myId ? ' (toi)' : ''}</span>
              </div>
              <div class="inline-row" style="gap:6px;">
                ${deltaBadge}
                <strong class="tabular" style="min-width:44px;text-align:right;">${p.score} pt${p.score > 1 ? 's' : ''}</strong>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  function renderPodium(leaderboard) {
    if (!leaderboard.length) return '';
    const slots = [
      { idx: 0, cls: 'p1', medal: '1er' },
      { idx: 1, cls: 'p2', medal: '2e' },
      { idx: 2, cls: 'p3', medal: '3e' },
    ];
    return `
      <div class="podium">
        ${slots.map((s) => {
          const p = leaderboard[s.idx];
          if (!p) {
            return `<div class="podium-slot ${s.cls}" style="opacity:0.35;"><div class="podium-medal">${s.medal}</div><div class="podium-name">—</div></div>`;
          }
          return `
            <div class="podium-slot ${s.cls}">
              <div class="podium-medal">${s.medal}</div>
              <div class="podium-name">${esc(p.name)}</div>
              <div class="podium-score">${p.score} pt${p.score > 1 ? 's' : ''}</div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  function renderAwards(awards) {
    if (!awards || !awards.length) return '';
    return `
      <div style="margin-top:16px;">
        <p class="section-label">Titres honorifiques</p>
        <div class="awards-grid">
          ${awards.map((a) => `
            <div class="award-card">
              <div class="award-title">${esc(a.title)}</div>
              <div class="award-winner">${esc(a.playerName)}</div>
              <div class="award-detail">${esc(a.detail)}</div>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }

  function renderStageBar(show) {
    if (!show || !show.active) return '';
    const sub =
      show.stageSubIndex > 0 && show.stageTotal > 0
        ? `${show.stageSubIndex} / ${show.stageTotal}`
        : show.stage === 2
          ? `${show.submittedCount || 0} / ${show.stageTotal || 0} écrits`
          : '';
    return `
      <div class="stage-bar">
        <span>Manche ${esc(show.stage)} / 4 · ${esc(show.stageTitle)}</span>
        ${sub ? `<span class="stage-bar-sub">${esc(sub)}</span>` : ''}
      </div>
    `;
  }

  function renderDualSplitBars(countsBefore, countsAfter, dilemma, extraTrackClass = '') {
    return `
      <div class="dual-bar-block">
        <span class="dual-bar-tag">Avant les plaidoyers</span>
        ${renderSplitBar(countsBefore, null, extraTrackClass)}
      </div>
      <div class="dual-bar-block">
        <span class="dual-bar-tag">Après les plaidoyers</span>
        ${renderSplitBar(countsAfter, dilemma, extraTrackClass)}
      </div>
    `;
  }

  function renderBreakdown(round, myId = null) {
    if (!round || !round.results || !Array.isArray(round.results.breakdown)) return '';
    const rows = round.results.breakdown;
    return `
      <div class="list-stack">
        ${rows.map((item) => {
          const isMe = myId && item.playerId === myId;
          const badgeClass =
            item.delta > 0 ? 'badge-ok' : item.delta < 0 ? 'badge-danger' : 'badge-neutral';
          let sub = item.label || '';
          if (round.mode === 'classic' && item.predictionA !== null && item.predictionA !== undefined) {
            sub = `Pari : ${item.predictionA} A · ${item.predictionB} B — ${item.label}`;
          } else if (round.mode === 'interrogation' && item.isTarget) {
            sub = `Cible (choix ${item.choice || '?'}) — ${item.label}`;
          } else if (round.mode === 'interrogation' && item.choice) {
            sub = `Pari : ${item.choice}${item.banco ? ' (Banco)' : ''} — ${item.label}`;
          } else if (round.mode === 'minority' && item.role === 'minority') {
            sub = `Minorité — ${item.label}`;
          } else if (round.mode === 'debate' && item.isAdvocate) {
            sub = `Avocat du camp ${item.side} — ${item.label}`;
          }
          return `
            <div class="list-row ${isMe ? 'is-me' : ''}">
              <div class="list-row-left" style="flex-direction:column;align-items:flex-start;gap:2px;">
                <span class="list-row-name">
                  ${esc(item.name)}${isMe ? ' (toi)' : ''}
                  ${round.mode === 'interrogation' && item.isTarget ? ' <span class="badge badge-interrogation">Cible</span>' : ''}
                  ${round.mode === 'minority' && item.role === 'minority' ? ' <span class="badge badge-minority">Minorité</span>' : ''}
                  ${round.mode === 'debate' && item.isAdvocate ? ` <span class="badge ${item.side === 'A' ? 'badge-a' : 'badge-b'}">Camp ${esc(item.side)}</span>` : ''}
                </span>
                <span class="list-row-sub">${esc(sub)}</span>
              </div>
              <span class="badge ${badgeClass} tabular">${formatDelta(item.delta)} pt${Math.abs(item.delta) > 1 ? 's' : ''}</span>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  return {
    MODE_META,
    esc,
    getModeMeta,
    formatDelta,
    getToken,
    setToken,
    getSavedName,
    setSavedName,
    getHostPin,
    setHostPin,
    showToast,
    api,
    connectStream,
    renderStageBar,
    renderSplitBar,
    renderDualSplitBars,
    renderVotersByOption,
    renderLeaderboard,
    renderPodium,
    renderAwards,
    renderBreakdown,
  };
})();
