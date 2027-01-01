/**
 * Dilemme Party — 100% Offline Audio Jingles & Visual Celebration FX Engine
 * Zero external dependencies, Web Audio API synthesis + 60fps Canvas particles.
 * Public API exposed on window.DilemmeFX.
 */
(function (global) {
  'use strict';

  var STORAGE_KEY = 'dilemme_fx_muted';
  var MASTER_VOLUME = 0.30;
  var DEFAULT_COLORS = [
    '#e04f33', // Option A coral
    '#1d63b8', // Option B royal blue
    '#f59e0b', // Gold amber
    '#10b981', // Emerald win
    '#ec4899', // Festive pink
    '#8b5cf6', // Violet
    '#fbbf24', // Warm yellow
    '#14b8a6'  // Debate teal
  ];

  var TONE_ICONS = {
    gold: '\uD83C\uDFC6',   // 🏆
    win: '\u2728',          // ✨
    banco: '\uD83D\uDD25',  // 🔥
    debate: '\u2694\uFE0F', // ⚔️
    lose: '\uD83C\uDFBA'    // 🎺
  };

  var VALID_TONES = {
    gold: true,
    win: true,
    banco: true,
    debate: true,
    lose: true
  };

  var SUPPORTED_SOUNDS = [
    'join',
    'start',
    'vote',
    'tick',
    'drumroll',
    'reveal',
    'win',
    'lose',
    'gong',
    'fanfare',
    'applause'
  ];

  // ---------------------------------------------------------------------------
  // Internal State
  // ---------------------------------------------------------------------------

  var initialized = false;
  var domReadyBound = false;
  var unlockListenersBound = false;
  var muted = false;
  var unlockedDispatched = false;

  var audioCtx = null;
  var masterGain = null;
  var compressor = null;
  var noiseBuffer = null;

  var tickToggle = false;
  var lastPlayTime = Object.create(null);

  // DOM elements
  var canvas = null;
  var ctx2d = null;
  var toastLayer = null;
  var canvasWidth = 0;
  var canvasHeight = 0;
  var canvasDpr = 1;

  // Particle engine state
  var confettiParticles = [];
  var fireworkSparks = [];
  var fireworkFlashes = [];
  var rafId = null;
  var lastFrameTs = 0;
  var scheduledTimers = [];

  // Banner state
  var activeBanner = null;
  var bannerDismissTimer = null;
  var bannerRemoveTimer = null;

  // Sound buttons registry
  var soundButtons = [];

  // ---------------------------------------------------------------------------
  // Utility Helpers
  // ---------------------------------------------------------------------------

  function safeStorageGet(key) {
    try {
      return global.localStorage ? global.localStorage.getItem(key) : null;
    } catch (_e) {
      return null;
    }
  }

  function safeStorageSet(key, value) {
    try {
      if (global.localStorage) {
        global.localStorage.setItem(key, value);
      }
    } catch (_e) {
      // Ignore storage quota / private mode restrictions
    }
  }

  function prefersReducedMotion() {
    try {
      return Boolean(
        global.matchMedia &&
        global.matchMedia('(prefers-reduced-motion: reduce)').matches
      );
    } catch (_e) {
      return false;
    }
  }

  function dispatchEventSafe(eventName, detail) {
    try {
      if (typeof global.dispatchEvent !== 'function') return;
      var evt;
      if (typeof global.CustomEvent === 'function') {
        evt = new global.CustomEvent(eventName, { detail: detail });
      } else if (global.document && typeof global.document.createEvent === 'function') {
        evt = global.document.createEvent('CustomEvent');
        evt.initCustomEvent(eventName, false, false, detail);
      }
      if (evt) global.dispatchEvent(evt);
    } catch (_e) {
      // Ignore event errors in restricted environments
    }
  }

  function rand(min, max) {
    return min + Math.random() * (max - min);
  }

  function pick(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
  }

  function trackTimer(fn, delayMs) {
    var id = global.setTimeout(function () {
      var idx = scheduledTimers.indexOf(id);
      if (idx !== -1) scheduledTimers.splice(idx, 1);
      fn();
    }, delayMs);
    scheduledTimers.push(id);
    return id;
  }

  // ---------------------------------------------------------------------------
  // Web Audio Core & Unlocking
  // ---------------------------------------------------------------------------

  function getAudioContextCtor() {
    return global.AudioContext || global.webkitAudioContext || null;
  }

  function ensureAudioGraph() {
    if (audioCtx) return audioCtx;
    var Ctor = getAudioContextCtor();
    if (!Ctor) return null;

    try {
      audioCtx = new Ctor();
      masterGain = audioCtx.createGain();
      masterGain.gain.setValueAtTime(muted ? 0 : MASTER_VOLUME, audioCtx.currentTime);

      if (typeof audioCtx.createDynamicsCompressor === 'function') {
        compressor = audioCtx.createDynamicsCompressor();
        compressor.threshold.setValueAtTime(-16, audioCtx.currentTime);
        compressor.knee.setValueAtTime(18, audioCtx.currentTime);
        compressor.ratio.setValueAtTime(6, audioCtx.currentTime);
        compressor.attack.setValueAtTime(0.004, audioCtx.currentTime);
        compressor.release.setValueAtTime(0.16, audioCtx.currentTime);
        masterGain.connect(compressor);
        compressor.connect(audioCtx.destination);
      } else {
        masterGain.connect(audioCtx.destination);
      }

      if (typeof audioCtx.addEventListener === 'function') {
        audioCtx.addEventListener('statechange', handleAudioStateChange);
      }

      return audioCtx;
    } catch (_e) {
      audioCtx = null;
      masterGain = null;
      compressor = null;
      return null;
    }
  }

  function handleAudioStateChange() {
    if (audioCtx && audioCtx.state === 'running') {
      if (!unlockedDispatched) {
        unlockedDispatched = true;
        dispatchEventSafe('dilemme:audio-unlocked', { unlocked: true });
      }
      detachUnlockListeners();
    }
  }

  function getNoiseBuffer(ctx) {
    if (noiseBuffer && noiseBuffer.sampleRate === ctx.sampleRate) {
      return noiseBuffer;
    }
    var length = Math.floor(ctx.sampleRate * 2.5);
    var buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    var data = buffer.getChannelData(0);
    // Slightly softened white noise (gentle pink tilt) for warmer percussion & applause
    var last = 0;
    for (var i = 0; i < length; i++) {
      var white = Math.random() * 2 - 1;
      last = last * 0.18 + white * 0.82;
      data[i] = last;
    }
    noiseBuffer = buffer;
    return buffer;
  }

  function playSilentKick(ctx) {
    try {
      var buf = ctx.createBuffer(1, 1, ctx.sampleRate);
      var src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
    } catch (_e) {
      // Optional iOS unlock nudge
    }
  }

  function isUnlocked() {
    return Boolean(audioCtx && audioCtx.state === 'running');
  }

  function unlock() {
    var ctx = ensureAudioGraph();
    if (!ctx) return false;

    if (ctx.state === 'running') {
      handleAudioStateChange();
      return true;
    }

    try {
      playSilentKick(ctx);
      var res = ctx.resume();
      if (res && typeof res.then === 'function') {
        res.then(function () {
          handleAudioStateChange();
        }).catch(function () {
          // Autoplay still blocked until user gesture
        });
      }
    } catch (_e) {
      // Ignore resume errors
    }

    if (ctx.state === 'running') {
      handleAudioStateChange();
      return true;
    }
    return false;
  }

  function onUserGestureUnlock() {
    if (isUnlocked()) {
      detachUnlockListeners();
      return;
    }
    unlock();
  }

  function attachUnlockListeners() {
    if (unlockListenersBound || !global.document) return;
    unlockListenersBound = true;
    var opts = { passive: true, capture: true };
    try {
      global.document.addEventListener('pointerdown', onUserGestureUnlock, opts);
      global.document.addEventListener('touchstart', onUserGestureUnlock, opts);
      global.document.addEventListener('click', onUserGestureUnlock, opts);
      global.document.addEventListener('keydown', onUserGestureUnlock, opts);
    } catch (_e) {
      // Fallback for older browsers without options object
      global.document.addEventListener('click', onUserGestureUnlock, true);
      global.document.addEventListener('keydown', onUserGestureUnlock, true);
    }
  }

  function detachUnlockListeners() {
    if (!unlockListenersBound || !global.document) return;
    unlockListenersBound = false;
    var opts = { capture: true };
    try {
      global.document.removeEventListener('pointerdown', onUserGestureUnlock, opts);
      global.document.removeEventListener('touchstart', onUserGestureUnlock, opts);
      global.document.removeEventListener('click', onUserGestureUnlock, opts);
      global.document.removeEventListener('keydown', onUserGestureUnlock, opts);
    } catch (_e) {
      // Ignore
    }
  }

  // ---------------------------------------------------------------------------
  // Warm Game-Show Synthesizer Voices
  // ---------------------------------------------------------------------------

  function safeConnectStop(node, stopTime) {
    try {
      node.stop(stopTime);
    } catch (_e) {
      // Ignore double-stop
    }
  }

  /**
   * Warm wooden marimba / vibraphone voice (sine fundamental + quiet 4th overtone)
   */
  function voiceMarimba(ctx, dest, freq, t, duration, volume) {
    var end = t + duration;
    var gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(volume, t + 0.006);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, volume * 0.25), t + duration * 0.38);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    gain.connect(dest);

    var osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t);
    osc.connect(gain);
    osc.start(t);
    safeConnectStop(osc, end + 0.02);

    // Gentle wooden 4th harmonic transient
    var overGain = ctx.createGain();
    var overDur = Math.min(0.075, duration * 0.32);
    overGain.gain.setValueAtTime(0.0001, t);
    overGain.gain.linearRampToValueAtTime(volume * 0.14, t + 0.003);
    overGain.gain.exponentialRampToValueAtTime(0.0001, t + overDur);
    overGain.connect(dest);

    var overOsc = ctx.createOscillator();
    overOsc.type = 'triangle';
    overOsc.frequency.setValueAtTime(freq * 4, t);
    overOsc.connect(overGain);
    overOsc.start(t);
    safeConnectStop(overOsc, t + overDur + 0.02);
  }

  /**
   * Sparkling bell / chime voice (detuned sine + triangle + gentle 2x shimmer)
   */
  function voiceBell(ctx, dest, freq, t, duration, volume) {
    var end = t + duration;
    var gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(volume, t + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    gain.connect(dest);

    var osc1 = ctx.createOscillator();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(freq, t);
    osc1.connect(gain);
    osc1.start(t);
    safeConnectStop(osc1, end + 0.02);

    var osc2 = ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(freq, t);
    osc2.detune.setValueAtTime(4.5, t);
    var g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.28, t);
    osc2.connect(g2);
    g2.connect(gain);
    osc2.start(t);
    safeConnectStop(osc2, end + 0.02);

    // Sparkling octave overtone
    var sparkEnd = t + Math.min(duration * 0.55, 0.35);
    var sparkGain = ctx.createGain();
    sparkGain.gain.setValueAtTime(0.0001, t);
    sparkGain.gain.linearRampToValueAtTime(volume * 0.16, t + 0.005);
    sparkGain.gain.exponentialRampToValueAtTime(0.0001, sparkEnd);
    sparkGain.connect(dest);

    var osc3 = ctx.createOscillator();
    osc3.type = 'sine';
    osc3.frequency.setValueAtTime(freq * 2, t);
    osc3.connect(sparkGain);
    osc3.start(t);
    safeConnectStop(osc3, sparkEnd + 0.02);
  }

  /**
   * Warm game-show synth brass voice (detuned saw pair + triangle body through resonant LPF)
   */
  function voiceBrass(ctx, dest, freq, t, duration, volume, opts) {
    opts = opts || {};
    var attack = opts.attack || 0.028;
    var filterPeak = opts.filterPeak || Math.min(3400, freq * 5.2);
    var filterSustain = opts.filterSustain || Math.min(1800, freq * 2.8);
    var filterStart = opts.filterStart || Math.max(280, freq * 1.15);
    var slideTo = opts.slideTo || null;
    var vibrato = opts.vibrato || 0;
    var end = t + duration;

    var filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.setValueAtTime(opts.Q || 1.6, t);
    filter.frequency.setValueAtTime(filterStart, t);
    filter.frequency.exponentialRampToValueAtTime(Math.max(120, filterPeak), t + attack + 0.025);
    filter.frequency.exponentialRampToValueAtTime(Math.max(120, filterSustain), t + Math.min(duration * 0.65, attack + 0.22));
    if (opts.filterCloseTo) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(120, opts.filterCloseTo), end);
    }

    var env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(volume, t + attack);
    var sustainLevel = Math.max(0.0001, volume * (opts.sustain || 0.72));
    var releaseStart = Math.max(t + attack + 0.01, end - Math.min(0.14, duration * 0.35));
    env.gain.linearRampToValueAtTime(sustainLevel, releaseStart);
    env.gain.exponentialRampToValueAtTime(0.0001, end);

    filter.connect(env);
    env.connect(dest);

    var detunes = [-6, 6];
    for (var i = 0; i < detunes.length; i++) {
      var saw = ctx.createOscillator();
      saw.type = 'sawtooth';
      saw.frequency.setValueAtTime(freq, t);
      if (slideTo) {
        saw.frequency.exponentialRampToValueAtTime(slideTo, end);
      }
      saw.detune.setValueAtTime(detunes[i], t);

      var sawGain = ctx.createGain();
      sawGain.gain.setValueAtTime(0.36, t);
      saw.connect(sawGain);
      sawGain.connect(filter);

      if (vibrato > 0) {
        var lfo = ctx.createOscillator();
        var lfoGain = ctx.createGain();
        lfo.frequency.setValueAtTime(5.6, t);
        lfoGain.gain.setValueAtTime(vibrato, t);
        lfo.connect(lfoGain);
        lfoGain.connect(saw.frequency);
        lfo.start(t);
        safeConnectStop(lfo, end + 0.03);
      }

      saw.start(t);
      safeConnectStop(saw, end + 0.03);
    }

    // Warm triangle core for fullness
    var tri = ctx.createOscillator();
    tri.type = 'triangle';
    tri.frequency.setValueAtTime(freq, t);
    if (slideTo) {
      tri.frequency.exponentialRampToValueAtTime(slideTo, end);
    }
    var triGain = ctx.createGain();
    triGain.gain.setValueAtTime(0.45, t);
    tri.connect(triGain);
    triGain.connect(filter);
    tri.start(t);
    safeConnectStop(tri, end + 0.03);
  }

  /**
   * Filtered noise burst (snare strokes, cymbal swells, crowd claps, woody clicks)
   */
  function voiceNoise(ctx, dest, t, duration, opts) {
    opts = opts || {};
    var end = t + duration;
    var src = ctx.createBufferSource();
    src.buffer = getNoiseBuffer(ctx);
    var offset = opts.offset != null ? opts.offset : Math.random() * 1.2;

    var filter = ctx.createBiquadFilter();
    filter.type = opts.filterType || 'bandpass';
    filter.frequency.setValueAtTime(opts.freq || 1400, t);
    if (opts.freqEnd) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(80, opts.freqEnd), end);
    }
    filter.Q.setValueAtTime(opts.Q || 1.5, t);

    var env = ctx.createGain();
    var vol = opts.volume != null ? opts.volume : 0.25;
    var attack = opts.attack != null ? opts.attack : 0.004;
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(vol, t + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, end);

    src.connect(filter);
    filter.connect(env);
    env.connect(dest);

    src.start(t, offset % 1.4, duration + 0.03);
    safeConnectStop(src, end + 0.03);
  }

  // ---------------------------------------------------------------------------
  // Synthesized Game-Show Jingles & SFX Library
  // ---------------------------------------------------------------------------

  var SOUND_SYNTHS = {
    /**
     * 'join' — Warm two-note pop when a player joins (~0.36s)
     */
    join: function (ctx, dest, t) {
      voiceMarimba(ctx, dest, 659.25, t, 0.22, 0.34);        // E5
      voiceBell(ctx, dest, 880.0, t + 0.075, 0.28, 0.28);    // A5
      voiceMarimba(ctx, dest, 880.0, t + 0.075, 0.22, 0.22);
    },

    /**
     * 'start' — Upbeat TV-show intro fanfare (~1.15s, bright Cmaj9 arpeggio + warm chord)
     */
    start: function (ctx, dest, t) {
      var arp = [523.25, 659.25, 783.99, 987.77, 1174.66]; // C5 E5 G5 B5 D6
      for (var i = 0; i < arp.length; i++) {
        var nt = t + i * 0.078;
        voiceMarimba(ctx, dest, arp[i], nt, 0.32, 0.28);
        voiceBell(ctx, dest, arp[i], nt, 0.26, 0.14);
      }

      // Warm Cmaj9 TV-show brass bloom landing on beat 5
      var chordT = t + 0.36;
      var chord = [261.63, 392.0, 493.88, 587.33, 659.25]; // C4 G4 B4 D5 E5
      for (var c = 0; c < chord.length; c++) {
        voiceBrass(ctx, dest, chord[c], chordT, 0.72, 0.16, {
          attack: 0.03,
          filterPeak: 2600,
          filterSustain: 1500
        });
      }
      // Bright top shimmer + soft splash lift
      voiceBell(ctx, dest, 1046.5, chordT + 0.02, 0.65, 0.22); // C6
      voiceBell(ctx, dest, 1567.98, chordT + 0.09, 0.52, 0.14); // G6
      voiceNoise(ctx, dest, chordT, 0.28, {
        filterType: 'highpass',
        freq: 5200,
        Q: 0.8,
        volume: 0.10,
        attack: 0.015
      });
    },

    /**
     * 'vote' — Crisp, tactile confirmation pop/chime (~0.18s)
     */
    vote: function (ctx, dest, t) {
      voiceMarimba(ctx, dest, 783.99, t, 0.11, 0.30);       // G5
      voiceBell(ctx, dest, 1046.5, t + 0.042, 0.15, 0.22);  // C6
    },

    /**
     * 'tick' — Soft alternating wooden clock tick (~0.06s)
     */
    tick: function (ctx, dest, t) {
      tickToggle = !tickToggle;
      var baseFreq = tickToggle ? 1140 : 940;

      // Woody sine body pitch drop
      var osc = ctx.createOscillator();
      var gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(baseFreq, t);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.72, t + 0.038);

      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.28, t + 0.002);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.048);

      osc.connect(gain);
      gain.connect(dest);
      osc.start(t);
      safeConnectStop(osc, t + 0.06);

      // Soft wooden click transient
      voiceNoise(ctx, dest, t, 0.022, {
        filterType: 'bandpass',
        freq: tickToggle ? 2400 : 1950,
        Q: 3.2,
        volume: 0.16,
        attack: 0.001
      });
    },

    /**
     * 'drumroll' — ~1.3s filtered-noise snare roll rising in tension + crisp cymbal hit
     */
    drumroll: function (ctx, dest, t) {
      var rollDur = 1.18;
      var strokes = 28;
      for (var i = 0; i < strokes; i++) {
        var progress = i / (strokes - 1);
        // Slightly accelerating curve toward the end
        var st = t + Math.pow(progress, 0.92) * rollDur;
        var vol = 0.09 + Math.pow(progress, 1.45) * 0.34;
        var freq = 820 + progress * 950;
        var accent = (i % 4 === 0) ? 1.18 : 0.92;

        // Snare wires burst
        voiceNoise(ctx, dest, st, 0.055, {
          filterType: 'bandpass',
          freq: freq,
          Q: 1.4,
          volume: vol * accent,
          attack: 0.002
        });

        // Subtle snare drum skin tone
        var drumOsc = ctx.createOscillator();
        var drumGain = ctx.createGain();
        drumOsc.type = 'triangle';
        drumOsc.frequency.setValueAtTime(195 + progress * 25, st);
        drumOsc.frequency.exponentialRampToValueAtTime(125, st + 0.036);
        drumGain.gain.setValueAtTime(0.0001, st);
        drumGain.gain.linearRampToValueAtTime(vol * 0.32 * accent, st + 0.002);
        drumGain.gain.exponentialRampToValueAtTime(0.0001, st + 0.042);
        drumOsc.connect(drumGain);
        drumGain.connect(dest);
        drumOsc.start(st);
        safeConnectStop(drumOsc, st + 0.05);
      }

      // Crisp finale rimshot + splash cymbal hit at ~1.22s
      var hitT = t + 1.22;
      voiceNoise(ctx, dest, hitT, 0.09, {
        filterType: 'bandpass',
        freq: 1850,
        Q: 1.1,
        volume: 0.44,
        attack: 0.002
      });
      voiceNoise(ctx, dest, hitT, 0.48, {
        filterType: 'highpass',
        freq: 4600,
        Q: 0.7,
        volume: 0.26,
        attack: 0.004
      });
      // Subtle metallic cymbal shimmer ring
      voiceBell(ctx, dest, 3135.96, hitT, 0.28, 0.07);
    },

    /**
     * 'reveal' — Punchy game-show reveal sting (rising flourish + warm Gadd9 chord, ~0.92s)
     */
    reveal: function (ctx, dest, t) {
      var flourish = [392.0, 493.88, 587.33, 739.99]; // G4 B4 D5 F#5
      for (var i = 0; i < flourish.length; i++) {
        voiceMarimba(ctx, dest, flourish[i], t + i * 0.044, 0.18, 0.26);
      }

      var hitT = t + 0.18;
      var chord = [196.0, 293.66, 392.0, 440.0, 493.88, 587.33]; // G3 D4 G4 A4 B4 D5
      for (var c = 0; c < chord.length; c++) {
        voiceBrass(ctx, dest, chord[c], hitT, 0.68, 0.155, {
          attack: 0.02,
          filterPeak: 2900,
          filterSustain: 1550
        });
      }
      voiceBell(ctx, dest, 783.99, hitT, 0.62, 0.24);    // G5
      voiceBell(ctx, dest, 1174.66, hitT + 0.045, 0.52, 0.16); // D6
      voiceNoise(ctx, dest, hitT, 0.22, {
        filterType: 'highpass',
        freq: 5400,
        Q: 0.8,
        volume: 0.12,
        attack: 0.005
      });
    },

    /**
     * 'win' — Sparkling celebratory major chord / jackpot arpeggio (~1.05s)
     */
    win: function (ctx, dest, t) {
      var cascade = [523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98]; // C5 E5 G5 C6 E6 G6
      for (var i = 0; i < cascade.length; i++) {
        var nt = t + i * 0.062;
        voiceBell(ctx, dest, cascade[i], nt, 0.48 - i * 0.02, 0.22);
        voiceMarimba(ctx, dest, cascade[i], nt, 0.26, 0.18);
      }

      // Warm underlying C major celebratory brass bed
      var bed = [261.63, 329.63, 392.0, 523.25];
      for (var b = 0; b < bed.length; b++) {
        voiceBrass(ctx, dest, bed[b], t + 0.18, 0.72, 0.13, {
          attack: 0.035,
          filterPeak: 2200,
          filterSustain: 1300
        });
      }
      // Extra top sparkle
      voiceBell(ctx, dest, 2093.0, t + 0.42, 0.55, 0.14); // C7
    },

    /**
     * 'lose' — Playful comic descending wah-wah / brass slide (~1.15s, lighthearted)
     */
    lose: function (ctx, dest, t) {
      // D4 -> Db4 -> C4 -> B3 sliding gently down to A#3
      var steps = [
        { freq: 293.66, start: 0.00, dur: 0.23 },
        { freq: 277.18, start: 0.25, dur: 0.23 },
        { freq: 261.63, start: 0.50, dur: 0.23 }
      ];
      for (var i = 0; i < steps.length; i++) {
        voiceBrass(ctx, dest, steps[i].freq, t + steps[i].start, steps[i].dur, 0.28, {
          attack: 0.025,
          filterStart: 320,
          filterPeak: 1350,
          filterSustain: 720,
          filterCloseTo: 360,
          Q: 2.6
        });
      }
      // Playful final descending slide with gentle comic vibrato
      voiceBrass(ctx, dest, 246.94, t + 0.75, 0.46, 0.29, {
        attack: 0.03,
        slideTo: 226.0,
        filterStart: 340,
        filterPeak: 1250,
        filterSustain: 640,
        filterCloseTo: 280,
        Q: 2.4,
        vibrato: 3.8
      });
    },

    /**
     * 'gong' — Resonant metallic arena bell / boxing gong for Duel d'Influence (~2.15s)
     */
    gong: function (ctx, dest, t) {
      var strike = function (st, level, dur) {
        // Metallic mallet impact burst
        voiceNoise(ctx, dest, st, 0.045, {
          filterType: 'bandpass',
          freq: 2600,
          Q: 2.2,
          volume: 0.34 * level,
          attack: 0.001
        });

        // Inharmonic metallic bell/gong partials with shimmering twin-beating
        var base = 220;
        var partials = [
          { ratio: 1.00, amp: 0.34, decay: dur, type: 'sine', detune: 0 },
          { ratio: 1.00, amp: 0.22, decay: dur * 0.92, type: 'triangle', detune: 7 },
          { ratio: 1.51, amp: 0.22, decay: dur * 0.78, type: 'sine', detune: -5 },
          { ratio: 2.02, amp: 0.19, decay: dur * 0.70, type: 'sine', detune: 4 },
          { ratio: 2.76, amp: 0.15, decay: dur * 0.54, type: 'sine', detune: -8 },
          { ratio: 3.58, amp: 0.11, decay: dur * 0.42, type: 'sine', detune: 6 },
          { ratio: 4.41, amp: 0.08, decay: dur * 0.32, type: 'sine', detune: 0 },
          { ratio: 5.83, amp: 0.06, decay: dur * 0.24, type: 'sine', detune: 5 }
        ];

        for (var p = 0; p < partials.length; p++) {
          var part = partials[p];
          var end = st + part.decay;
          var osc = ctx.createOscillator();
          var g = ctx.createGain();
          osc.type = part.type;
          osc.frequency.setValueAtTime(base * part.ratio, st);
          if (part.detune) osc.detune.setValueAtTime(part.detune, st);

          g.gain.setValueAtTime(0.0001, st);
          g.gain.linearRampToValueAtTime(part.amp * level, st + 0.006);
          g.gain.exponentialRampToValueAtTime(0.0001, end);

          osc.connect(g);
          g.connect(dest);
          osc.start(st);
          safeConnectStop(osc, end + 0.03);
        }
      };

      // Classic boxing ring / arena gong double-clang ("DING — DING!")
      strike(t, 0.92, 1.45);
      strike(t + 0.28, 1.0, 1.88);
    },

    /**
     * 'fanfare' — Grand ~2.3s podium victory fanfare (layered brass triads + finale + shimmer)
     */
    fanfare: function (ctx, dest, t) {
      // Opening rhythmic pickup: G4 - G4 - G4 -> C5
      voiceBrass(ctx, dest, 392.0, t + 0.00, 0.11, 0.24, { attack: 0.015 });
      voiceBrass(ctx, dest, 392.0, t + 0.12, 0.11, 0.25, { attack: 0.015 });
      voiceBrass(ctx, dest, 392.0, t + 0.24, 0.11, 0.26, { attack: 0.015 });

      // C major triumphal stab (0.36s)
      var cChord1 = [261.63, 329.63, 392.0, 523.25];
      for (var i = 0; i < cChord1.length; i++) {
        voiceBrass(ctx, dest, cChord1[i], t + 0.36, 0.28, 0.17, { attack: 0.02 });
      }
      voiceBell(ctx, dest, 1046.5, t + 0.36, 0.28, 0.16);

      // Step-up melody E5 -> D5 -> E5 -> F major lift
      voiceBrass(ctx, dest, 659.25, t + 0.66, 0.18, 0.22, { attack: 0.018 });
      voiceBrass(ctx, dest, 587.33, t + 0.85, 0.12, 0.20, { attack: 0.015 });
      voiceBrass(ctx, dest, 659.25, t + 0.98, 0.12, 0.21, { attack: 0.015 });

      // F major chord (1.12s) -> G major dominant lift (1.36s)
      var fChord = [174.61, 349.23, 440.0, 523.25, 698.46];
      for (var f = 0; f < fChord.length; f++) {
        voiceBrass(ctx, dest, fChord[f], t + 1.12, 0.22, 0.14, { attack: 0.018 });
      }
      var gChord = [196.0, 392.0, 493.88, 587.33, 783.99];
      for (var g = 0; g < gChord.length; g++) {
        voiceBrass(ctx, dest, gChord[g], t + 1.36, 0.22, 0.15, { attack: 0.018 });
      }

      // Brief snare anticipation roll into the grand finale
      for (var s = 0; s < 6; s++) {
        voiceNoise(ctx, dest, t + 1.34 + s * 0.04, 0.045, {
          filterType: 'bandpass',
          freq: 1200 + s * 140,
          Q: 1.3,
          volume: 0.12 + s * 0.035,
          attack: 0.002
        });
      }

      // Grand Finale C major chord (1.60s -> ~2.45s)
      var finaleT = t + 1.60;
      var finaleChord = [130.81, 261.63, 392.0, 523.25, 659.25, 783.99, 1046.5];
      for (var k = 0; k < finaleChord.length; k++) {
        voiceBrass(ctx, dest, finaleChord[k], finaleT, 0.86, k === 0 ? 0.18 : 0.135, {
          attack: 0.025,
          filterPeak: 3200,
          filterSustain: 1750,
          sustain: 0.78
        });
      }

      // Sparkling high victory shimmer & cymbal splash
      var shimmer = [1046.5, 1318.51, 1567.98, 2093.0];
      for (var m = 0; m < shimmer.length; m++) {
        voiceBell(ctx, dest, shimmer[m], finaleT + m * 0.055, 0.72, 0.16);
      }
      voiceNoise(ctx, dest, finaleT, 0.62, {
        filterType: 'highpass',
        freq: 4800,
        Q: 0.7,
        volume: 0.22,
        attack: 0.008
      });
    },

    /**
     * 'applause' — ~1.85s synthesized studio crowd clap/cheer
     */
    applause: function (ctx, dest, t) {
      var totalDur = 1.85;

      // Warm underlying studio crowd swell (bandpass noise bed)
      var bedSrc = ctx.createBufferSource();
      bedSrc.buffer = getNoiseBuffer(ctx);
      var bedFilter = ctx.createBiquadFilter();
      bedFilter.type = 'bandpass';
      bedFilter.frequency.setValueAtTime(1050, t);
      bedFilter.frequency.linearRampToValueAtTime(1450, t + 0.55);
      bedFilter.frequency.linearRampToValueAtTime(980, t + totalDur);
      bedFilter.Q.setValueAtTime(0.85, t);

      var bedGain = ctx.createGain();
      bedGain.gain.setValueAtTime(0.0001, t);
      bedGain.gain.linearRampToValueAtTime(0.16, t + 0.28);
      bedGain.gain.linearRampToValueAtTime(0.18, t + 1.05);
      bedGain.gain.exponentialRampToValueAtTime(0.0001, t + totalDur);

      bedSrc.connect(bedFilter);
      bedFilter.connect(bedGain);
      bedGain.connect(dest);
      bedSrc.start(t, 0, totalDur + 0.05);
      safeConnectStop(bedSrc, t + totalDur + 0.05);

      // Staggered organic hand-clap bursts
      var claps = 50;
      for (var i = 0; i < claps; i++) {
        var norm = i / (claps - 1);
        var jitter = (Math.random() - 0.5) * 0.055;
        var ct = Math.max(t, t + norm * (totalDur - 0.16) + jitter);

        // Natural fade-in & fade-out crowd envelope
        var envScale;
        if (norm < 0.16) {
          envScale = 0.4 + (norm / 0.16) * 0.6;
        } else if (norm > 0.68) {
          envScale = Math.max(0.15, (1 - norm) / 0.32);
        } else {
          envScale = 1.0;
        }

        var clapVol = (0.14 + Math.random() * 0.14) * envScale;
        var clapFreq = 950 + Math.random() * 1550;
        var clapDur = 0.032 + Math.random() * 0.028;

        voiceNoise(ctx, dest, ct, clapDur, {
          filterType: 'bandpass',
          freq: clapFreq,
          Q: 1.8 + Math.random() * 1.6,
          volume: clapVol,
          attack: 0.002 + Math.random() * 0.004
        });
      }
    }
  };

  function play(name) {
    if (!initialized) init();
    if (muted) return false;
    var synth = SOUND_SYNTHS[name];
    if (!synth) return false;

    // Gentle debounce for rapid-fire SFX (e.g. double-clicks or rapid ticks)
    var nowMs = Date.now();
    var minGap = (name === 'tick' || name === 'vote') ? 35 : 55;
    if (lastPlayTime[name] && (nowMs - lastPlayTime[name]) < minGap) {
      return false;
    }
    lastPlayTime[name] = nowMs;

    var ctx = ensureAudioGraph();
    if (!ctx || !masterGain) return false;

    var trigger = function () {
      if (muted || !audioCtx || audioCtx.state !== 'running') return;
      try {
        synth(audioCtx, masterGain, audioCtx.currentTime + 0.015);
      } catch (_e) {
        // Never crash caller on audio scheduling error
      }
    };

    if (ctx.state === 'running') {
      trigger();
      return true;
    }

    // Attempt graceful unlock (if inside a user gesture, resume resolves quickly)
    try {
      var requestedAt = Date.now();
      var res = ctx.resume();
      if (res && typeof res.then === 'function') {
        res.then(function () {
          handleAudioStateChange();
          // Only play if unlocked promptly during the gesture (avoid stale delayed playback)
          if (Date.now() - requestedAt < 250) {
            trigger();
          }
        }).catch(function () {
          // Suspended until user gesture
        });
      }
    } catch (_e) {
      // Ignore
    }
    return false;
  }

  // ---------------------------------------------------------------------------
  // Mute State Management
  // ---------------------------------------------------------------------------

  function loadMutedFromStorage() {
    var raw = safeStorageGet(STORAGE_KEY);
    return raw === 'true' || raw === '1';
  }

  function isMuted() {
    if (!initialized) {
      muted = loadMutedFromStorage();
    }
    return muted;
  }

  function setMuted(value) {
    var next = Boolean(value);
    muted = next;
    safeStorageSet(STORAGE_KEY, next ? 'true' : 'false');

    if (audioCtx && masterGain) {
      try {
        var now = audioCtx.currentTime;
        masterGain.gain.cancelScheduledValues(now);
        masterGain.gain.setTargetAtTime(next ? 0 : MASTER_VOLUME, now, 0.015);
      } catch (_e) {
        masterGain.gain.value = next ? 0 : MASTER_VOLUME;
      }
    }

    syncAllSoundButtons();
    dispatchEventSafe('dilemme:mute-changed', { muted: next });
    return next;
  }

  function toggleMute() {
    return setMuted(!isMuted());
  }

  // ---------------------------------------------------------------------------
  // DOM Layer & Canvas Setup
  // ---------------------------------------------------------------------------

  function resizeCanvas() {
    if (!canvas || !ctx2d) return;
    canvasWidth = global.innerWidth || 0;
    canvasHeight = global.innerHeight || 0;
    canvasDpr = Math.min(global.devicePixelRatio || 1, 2);

    canvas.width = Math.max(1, Math.floor(canvasWidth * canvasDpr));
    canvas.height = Math.max(1, Math.floor(canvasHeight * canvasDpr));
    ctx2d.setTransform(canvasDpr, 0, 0, canvasDpr, 0, 0);
  }

  function ensureDomLayers() {
    if (!global.document || !global.document.body) {
      if (!domReadyBound && global.document) {
        domReadyBound = true;
        global.document.addEventListener('DOMContentLoaded', ensureDomLayers, { once: true });
      }
      return false;
    }

    if (!canvas || !canvas.isConnected) {
      var existingCanvas = global.document.querySelector('canvas.fx-canvas');
      if (existingCanvas) {
        canvas = existingCanvas;
      } else {
        canvas = global.document.createElement('canvas');
        canvas.className = 'fx-canvas';
        canvas.setAttribute('aria-hidden', 'true');
        global.document.body.appendChild(canvas);
      }
      try {
        ctx2d = canvas.getContext('2d');
      } catch (_e) {
        ctx2d = null;
      }
      resizeCanvas();
    }

    if (!toastLayer || !toastLayer.isConnected) {
      var existingLayer = global.document.querySelector('div.fx-toast-layer');
      if (existingLayer) {
        toastLayer = existingLayer;
      } else {
        toastLayer = global.document.createElement('div');
        toastLayer.className = 'fx-toast-layer';
        toastLayer.setAttribute('aria-live', 'polite');
        toastLayer.setAttribute('aria-atomic', 'true');
        global.document.body.appendChild(toastLayer);
      }
    }

    return true;
  }

  // ---------------------------------------------------------------------------
  // 60fps Canvas Particle Engine (Confetti & Fireworks)
  // ---------------------------------------------------------------------------

  function startAnimationLoop() {
    if (rafId !== null || !ctx2d || typeof global.requestAnimationFrame !== 'function') return;
    lastFrameTs = 0;
    rafId = global.requestAnimationFrame(stepParticles);
  }

  function stopAnimationLoop() {
    if (rafId !== null && typeof global.cancelAnimationFrame === 'function') {
      global.cancelAnimationFrame(rafId);
    }
    rafId = null;
    lastFrameTs = 0;
    if (ctx2d && canvasWidth > 0 && canvasHeight > 0) {
      ctx2d.clearRect(0, 0, canvasWidth, canvasHeight);
    }
  }

  function drawStar(c, x, y, r) {
    c.beginPath();
    for (var i = 0; i < 8; i++) {
      var rad = (i % 2 === 0) ? r : r * 0.42;
      var angle = (i * Math.PI) / 4;
      var px = x + Math.cos(angle) * rad;
      var py = y + Math.sin(angle) * rad;
      if (i === 0) c.moveTo(px, py);
      else c.lineTo(px, py);
    }
    c.closePath();
    c.fill();
  }

  function stepParticles(ts) {
    if (!ctx2d) {
      rafId = null;
      return;
    }

    var dt = lastFrameTs ? Math.min(0.05, (ts - lastFrameTs) / 1000) : 0.016;
    lastFrameTs = ts;

    ctx2d.clearRect(0, 0, canvasWidth, canvasHeight);

    // 1. Update & render confetti
    for (var i = confettiParticles.length - 1; i >= 0; i--) {
      var p = confettiParticles[i];
      p.age += dt;
      if (p.age >= p.life || p.y > canvasHeight + 40) {
        confettiParticles.splice(i, 1);
        continue;
      }

      var dragFactor = Math.pow(p.drag, dt * 60);
      p.vx *= dragFactor;
      p.vy = p.vy * dragFactor + p.gravity * dt;
      p.x += (p.vx + Math.sin(p.age * p.wobbleFreq + p.wobblePhase) * p.wobbleAmp) * dt;
      p.y += p.vy * dt;
      p.rot += p.rotSpeed * dt;
      p.tilt += p.tiltSpeed * dt;

      var lifeRatio = p.age / p.life;
      var alpha = lifeRatio > 0.72 ? Math.max(0, 1 - (lifeRatio - 0.72) / 0.28) : 1;

      ctx2d.save();
      ctx2d.globalAlpha = alpha;
      ctx2d.translate(p.x, p.y);
      ctx2d.rotate(p.rot);
      ctx2d.fillStyle = p.color;

      if (p.shape === 'circle') {
        ctx2d.beginPath();
        ctx2d.arc(0, 0, p.size * 0.45, 0, Math.PI * 2);
        ctx2d.fill();
      } else if (p.shape === 'star') {
        ctx2d.scale(1, Math.max(0.25, Math.abs(Math.cos(p.tilt))));
        drawStar(ctx2d, 0, 0, p.size * 0.65);
      } else {
        var scaleY = Math.cos(p.tilt);
        ctx2d.scale(1, Math.abs(scaleY) < 0.15 ? 0.15 : scaleY);
        var w = p.shape === 'ribbon' ? p.size * 1.45 : p.size;
        var h = p.shape === 'ribbon' ? p.size * 0.42 : p.size * 0.62;
        ctx2d.fillRect(-w * 0.5, -h * 0.5, w, h);
      }
      ctx2d.restore();
    }

    // 2. Update & render firework center flashes
    for (var f = fireworkFlashes.length - 1; f >= 0; f--) {
      var fl = fireworkFlashes[f];
      fl.age += dt;
      if (fl.age >= fl.life) {
        fireworkFlashes.splice(f, 1);
        continue;
      }
      var prog = fl.age / fl.life;
      var radius = fl.maxRadius * (0.25 + prog * 0.75);
      var flAlpha = (1 - prog) * 0.55;

      ctx2d.save();
      ctx2d.globalAlpha = flAlpha;
      var grad = ctx2d.createRadialGradient(fl.x, fl.y, 0, fl.x, fl.y, radius);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.35, fl.color);
      grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx2d.fillStyle = grad;
      ctx2d.beginPath();
      ctx2d.arc(fl.x, fl.y, radius, 0, Math.PI * 2);
      ctx2d.fill();
      ctx2d.restore();
    }

    // 3. Update & render firework sparks
    for (var s = fireworkSparks.length - 1; s >= 0; s--) {
      var sp = fireworkSparks[s];
      sp.age += dt;
      if (sp.age >= sp.life) {
        fireworkSparks.splice(s, 1);
        continue;
      }

      sp.prevX = sp.x;
      sp.prevY = sp.y;
      var spDrag = Math.pow(sp.drag, dt * 60);
      sp.vx *= spDrag;
      sp.vy = sp.vy * spDrag + sp.gravity * dt;
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;

      var spRatio = sp.age / sp.life;
      var twinkle = spRatio > 0.55 ? (0.55 + 0.45 * Math.sin(sp.age * 38 + sp.seed)) : 1;
      var spAlpha = Math.max(0, (1 - spRatio) * twinkle);

      ctx2d.save();
      ctx2d.globalAlpha = spAlpha;
      ctx2d.lineCap = 'round';

      // Glowing trail
      ctx2d.strokeStyle = sp.color;
      ctx2d.lineWidth = sp.size * (1 - spRatio * 0.45);
      ctx2d.beginPath();
      ctx2d.moveTo(sp.prevX, sp.prevY);
      ctx2d.lineTo(sp.x, sp.y);
      ctx2d.stroke();

      // Bright luminous spark core (readable on both light cream & dark surfaces)
      ctx2d.fillStyle = '#ffffff';
      ctx2d.beginPath();
      ctx2d.arc(sp.x, sp.y, Math.max(1, sp.size * 0.45), 0, Math.PI * 2);
      ctx2d.fill();
      ctx2d.restore();
    }

    if (
      confettiParticles.length > 0 ||
      fireworkSparks.length > 0 ||
      fireworkFlashes.length > 0
    ) {
      rafId = global.requestAnimationFrame(stepParticles);
    } else {
      stopAnimationLoop();
    }
  }

  function spawnConfettiBurst(count, originX, originY, angleDeg, spreadDeg, speedMin, speedMax, colors) {
    var palette = (Array.isArray(colors) && colors.length > 0) ? colors : DEFAULT_COLORS;
    var shapes = ['rect', 'rect', 'ribbon', 'circle', 'star'];

    for (var i = 0; i < count; i++) {
      var angle = (angleDeg + rand(-spreadDeg * 0.5, spreadDeg * 0.5)) * (Math.PI / 180);
      var speed = rand(speedMin, speedMax);
      confettiParticles.push({
        x: originX + rand(-18, 18),
        y: originY + rand(-10, 10),
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        gravity: rand(560, 820),
        drag: rand(0.968, 0.985),
        size: rand(7, 13),
        color: pick(palette),
        shape: pick(shapes),
        rot: rand(0, Math.PI * 2),
        rotSpeed: rand(-8, 8),
        tilt: rand(0, Math.PI * 2),
        tiltSpeed: rand(4, 11),
        wobbleAmp: rand(18, 52),
        wobbleFreq: rand(2.5, 5.5),
        wobblePhase: rand(0, Math.PI * 2),
        age: 0,
        life: rand(2.2, 3.6)
      });
    }
  }

  function confetti(options) {
    if (!initialized) init();
    if (prefersReducedMotion()) return;
    if (!ensureDomLayers() || !ctx2d) return;

    resizeCanvas();
    var opts = options || {};
    var intensity = opts.intensity || 'medium';
    var colors = opts.colors;
    var originYRatio = typeof opts.originY === 'number' ? opts.originY : 0.62;
    var oy = canvasHeight * originYRatio;
    var cx = canvasWidth * 0.5;
    var scale = Math.max(0.8, Math.min(1.25, canvasHeight / 760));

    if (intensity === 'small') {
      spawnConfettiBurst(36, cx, oy, -90, 68, 420 * scale, 740 * scale, colors);
    } else if (intensity === 'grand') {
      // Multi-cannon left + right + center
      spawnConfettiBurst(48, canvasWidth * 0.08, canvasHeight * 0.78, -62, 42, 620 * scale, 1040 * scale, colors);
      spawnConfettiBurst(48, canvasWidth * 0.92, canvasHeight * 0.78, -118, 42, 620 * scale, 1040 * scale, colors);
      spawnConfettiBurst(44, cx, oy, -90, 92, 520 * scale, 920 * scale, colors);

      // Follow-up celebratory volley
      trackTimer(function () {
        if (prefersReducedMotion() || !ctx2d) return;
        spawnConfettiBurst(24, canvasWidth * 0.25, oy * 0.92, -80, 60, 480 * scale, 840 * scale, colors);
        spawnConfettiBurst(24, canvasWidth * 0.75, oy * 0.92, -100, 60, 480 * scale, 840 * scale, colors);
        startAnimationLoop();
      }, 260);
    } else {
      // 'medium' (~80 particles)
      spawnConfettiBurst(52, cx, oy, -90, 84, 480 * scale, 860 * scale, colors);
      spawnConfettiBurst(16, canvasWidth * 0.22, oy + 20, -74, 46, 460 * scale, 780 * scale, colors);
      spawnConfettiBurst(16, canvasWidth * 0.78, oy + 20, -106, 46, 460 * scale, 780 * scale, colors);
    }

    startAnimationLoop();
  }

  function spawnFireworkBurst(x, y, palette) {
    var primary = pick(palette);
    var secondary = pick(palette);
    var sparkCount = Math.floor(rand(30, 44));

    fireworkFlashes.push({
      x: x,
      y: y,
      color: primary,
      maxRadius: rand(46, 74),
      age: 0,
      life: 0.34
    });

    for (var i = 0; i < sparkCount; i++) {
      var angle = (Math.PI * 2 * i) / sparkCount + rand(-0.08, 0.08);
      var speed = rand(140, 390);
      var color = i % 3 === 0 ? secondary : primary;
      fireworkSparks.push({
        x: x,
        y: y,
        prevX: x,
        prevY: y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        gravity: rand(170, 240),
        drag: rand(0.945, 0.968),
        size: rand(2.6, 4.4),
        color: color,
        age: 0,
        life: rand(0.9, 1.45),
        seed: rand(0, 10)
      });
    }
    startAnimationLoop();
  }

  function fireworks(durationMs) {
    if (!initialized) init();
    if (prefersReducedMotion()) return;
    if (!ensureDomLayers() || !ctx2d) return;

    resizeCanvas();
    var total = typeof durationMs === 'number' && durationMs > 0 ? durationMs : 2800;
    var palette = ['#f59e0b', '#e04f33', '#1d63b8', '#db2777', '#059669', '#7c3aed', '#fbbf24'];

    var launchRandom = function () {
      if (prefersReducedMotion() || !ctx2d) return;
      var x = canvasWidth * rand(0.16, 0.84);
      var y = canvasHeight * rand(0.14, 0.50);
      spawnFireworkBurst(x, y, palette);
    };

    // Opening burst right away
    launchRandom();

    // Staggered bursts across durationMs
    var elapsed = 340;
    while (elapsed < total - 360) {
      (function (delay) {
        trackTimer(launchRandom, delay);
      })(elapsed);
      elapsed += Math.floor(rand(360, 500));
    }

    // Grand double finale burst near the end
    var finaleDelay = Math.max(420, total - 260);
    trackTimer(function () {
      if (prefersReducedMotion() || !ctx2d) return;
      spawnFireworkBurst(canvasWidth * 0.32, canvasHeight * 0.28, palette);
      spawnFireworkBurst(canvasWidth * 0.68, canvasHeight * 0.26, palette);
    }, finaleDelay);
  }

  // ---------------------------------------------------------------------------
  // Celebration Banner & Haptics
  // ---------------------------------------------------------------------------

  function vibrate(pattern) {
    try {
      if (typeof global.navigator !== 'undefined' && typeof global.navigator.vibrate === 'function') {
        return Boolean(global.navigator.vibrate(pattern));
      }
    } catch (_e) {
      // Vibration blocked or unsupported
    }
    return false;
  }

  function showBanner(title, subtitle, tone, duration) {
    if (!title && !subtitle) return;
    if (!ensureDomLayers() || !toastLayer) return;

    // Cleanly replace any existing active banner
    if (bannerDismissTimer) {
      global.clearTimeout(bannerDismissTimer);
      bannerDismissTimer = null;
    }
    if (bannerRemoveTimer) {
      global.clearTimeout(bannerRemoveTimer);
      bannerRemoveTimer = null;
    }
    if (activeBanner && activeBanner.parentNode) {
      activeBanner.parentNode.removeChild(activeBanner);
    }
    activeBanner = null;

    var safeTone = VALID_TONES[tone] ? tone : 'gold';
    var banner = global.document.createElement('div');
    banner.className = 'fx-banner fx-banner--' + safeTone;
    banner.setAttribute('role', 'status');

    var icon = global.document.createElement('span');
    icon.className = 'fx-banner-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = TONE_ICONS[safeTone] || TONE_ICONS.gold;
    banner.appendChild(icon);

    var body = global.document.createElement('div');
    body.className = 'fx-banner-body';

    if (title) {
      var titleEl = global.document.createElement('div');
      titleEl.className = 'fx-banner-title';
      titleEl.textContent = String(title);
      body.appendChild(titleEl);
    }

    if (subtitle) {
      var subEl = global.document.createElement('div');
      subEl.className = 'fx-banner-subtitle';
      subEl.textContent = String(subtitle);
      body.appendChild(subEl);
    }

    banner.appendChild(body);
    toastLayer.appendChild(banner);
    activeBanner = banner;

    var showMs = typeof duration === 'number' && duration > 0 ? duration : 3200;
    bannerDismissTimer = global.setTimeout(function () {
      bannerDismissTimer = null;
      if (!activeBanner) return;
      activeBanner.classList.add('is-leaving');
      var leavingRef = activeBanner;
      bannerRemoveTimer = global.setTimeout(function () {
        bannerRemoveTimer = null;
        if (leavingRef && leavingRef.parentNode) {
          leavingRef.parentNode.removeChild(leavingRef);
        }
        if (activeBanner === leavingRef) {
          activeBanner = null;
        }
      }, 320);
    }, showMs);
  }

  function celebrate(options) {
    if (!initialized) init();
    var opts = options || {};
    var title = opts.title != null ? opts.title : '';
    var subtitle = opts.subtitle != null ? opts.subtitle : '';
    var sound = opts.sound !== undefined ? opts.sound : 'win';
    var confettiOpt = opts.confetti !== undefined ? opts.confetti : 'medium';
    var fireworksOpt = opts.fireworks !== undefined ? opts.fireworks : false;
    var tone = opts.tone || 'gold';
    var duration = typeof opts.duration === 'number' ? opts.duration : 3200;
    var vibrateOpt = opts.vibrate !== undefined ? opts.vibrate : true;

    if (title || subtitle) {
      showBanner(title, subtitle, tone, duration);
    }

    if (typeof sound === 'string' && sound) {
      play(sound);
    }

    if (confettiOpt) {
      if (typeof confettiOpt === 'string') {
        confetti({ intensity: confettiOpt });
      } else if (confettiOpt === true) {
        confetti({ intensity: 'medium' });
      } else if (typeof confettiOpt === 'object') {
        confetti(confettiOpt);
      }
    }

    if (fireworksOpt) {
      fireworks(typeof fireworksOpt === 'number' ? fireworksOpt : 2800);
    }

    if (vibrateOpt) {
      if (Array.isArray(vibrateOpt) || typeof vibrateOpt === 'number') {
        vibrate(vibrateOpt);
      } else {
        var patterns = {
          gold: [30, 45, 60],
          banco: [35, 45, 65],
          win: [25, 35, 45],
          debate: [40, 30, 40],
          lose: [55]
        };
        vibrate(patterns[tone] || patterns.win);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Sound Button Helper
  // ---------------------------------------------------------------------------

  function updateSoundButton(btn) {
    var isCurrentlyMuted = isMuted();
    var compact = btn.classList.contains('fx-sound-btn--compact');
    btn.classList.toggle('is-muted', isCurrentlyMuted);
    btn.setAttribute('aria-pressed', isCurrentlyMuted ? 'true' : 'false');
    btn.setAttribute('aria-label', isCurrentlyMuted ? 'Activer le son' : 'Couper le son');
    btn.title = isCurrentlyMuted
      ? 'Son coup\u00e9 \u2014 cliquer pour activer'
      : 'Son activ\u00e9 \u2014 cliquer pour couper';

    var iconEl = btn.querySelector('.fx-sound-btn-icon');
    if (iconEl) {
      iconEl.textContent = isCurrentlyMuted ? '\uD83D\uDD07' : '\uD83D\uDD0A';
    }
    var labelEl = btn.querySelector('.fx-sound-btn-label');
    if (labelEl && !compact) {
      labelEl.textContent = isCurrentlyMuted ? 'Muet' : 'Son';
    }
  }

  function syncAllSoundButtons() {
    for (var i = soundButtons.length - 1; i >= 0; i--) {
      var entry = soundButtons[i];
      if (entry.wasConnected && !entry.el.isConnected) {
        soundButtons.splice(i, 1);
        continue;
      }
      if (entry.el.isConnected) entry.wasConnected = true;
      updateSoundButton(entry.el);
    }
  }

  function createSoundButton(options) {
    if (!initialized) init();
    var opts = options || {};
    var compact = Boolean(opts.compact);

    var btn = global.document.createElement('button');
    btn.type = 'button';
    btn.className = compact ? 'fx-sound-btn fx-sound-btn--compact' : 'fx-sound-btn';

    var iconEl = global.document.createElement('span');
    iconEl.className = 'fx-sound-btn-icon';
    iconEl.setAttribute('aria-hidden', 'true');
    btn.appendChild(iconEl);

    if (!compact) {
      var labelEl = global.document.createElement('span');
      labelEl.className = 'fx-sound-btn-label';
      btn.appendChild(labelEl);
    }

    updateSoundButton(btn);

    btn.addEventListener('click', function () {
      var nowMuted = toggleMute();
      if (!nowMuted) {
        unlock();
        play('vote');
      }
    });

    soundButtons.push({ el: btn, wasConnected: false });
    return btn;
  }

  // ---------------------------------------------------------------------------
  // Idempotent Initialization
  // ---------------------------------------------------------------------------

  function init() {
    if (initialized) {
      ensureDomLayers();
      return DilemmeFX;
    }
    initialized = true;
    muted = loadMutedFromStorage();

    attachUnlockListeners();
    ensureDomLayers();

    if (typeof global.addEventListener === 'function') {
      global.addEventListener('resize', resizeCanvas, { passive: true });
      global.addEventListener('dilemme:mute-changed', syncAllSoundButtons);
    }

    return DilemmeFX;
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  var DilemmeFX = {
    SOUNDS: Object.freeze(SUPPORTED_SOUNDS.slice()),
    init: init,
    unlock: unlock,
    isUnlocked: isUnlocked,
    isMuted: isMuted,
    setMuted: setMuted,
    toggleMute: toggleMute,
    play: play,
    confetti: confetti,
    fireworks: fireworks,
    celebrate: celebrate,
    vibrate: vibrate,
    createSoundButton: createSoundButton
  };

  global.DilemmeFX = DilemmeFX;
})(typeof window !== 'undefined' ? window : globalThis);
