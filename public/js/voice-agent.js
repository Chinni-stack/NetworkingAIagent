// public/js/voice-agent.js — Premium voice agent (production UI)
(() => {
  'use strict';

  const WS_URL = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/api/voice/ws';
  const BUFFER_SIZE = 2048;
  const BAR_COUNT = 24;
  const MAX_TRANSCRIPT_LINES = 40;

  /* ---- runtime state ---- */
  let ws = null;
  let audioCtx = null;
  let micStream = null;
  let processor = null;
  let silentGain = null;
  let sourceNode = null;
  let analyser = null;
  let freqData = null;
  let playAnalyser = null;
  let playFreqData = null;
  let animFrame = null;
  let playbackQueue = [];
  let isPlaying = false;
  let currentSrc = null;
  let active = false;

  let currentState = 'idle';        /* idle | connecting | listening | speaking | error */
  let errorMsg = '';
  let transcripts = [];
  let transcriptOpen = false;
  let sessionStartAt = null;
  let timerInterval = null;

  /* ============================================================
     CSS
     ============================================================ */
  document.head.insertAdjacentHTML('beforeend', `<style>
    .va-banner {
      position: relative;
      margin: 16px 0 20px;
      padding: 18px 20px;
      background:
        radial-gradient(120% 140% at 0% 0%, color-mix(in srgb, var(--pri) 12%, transparent) 0%, transparent 55%),
        radial-gradient(120% 140% at 100% 0%, color-mix(in srgb, #8b5cf6 10%, transparent) 0%, transparent 55%),
        color-mix(in srgb, var(--surface) 96%, transparent);
      border: 1.5px solid color-mix(in srgb, var(--pri) 28%, var(--line));
      border-radius: 20px;
      box-shadow:
        0 18px 40px -22px color-mix(in srgb, var(--pri) 55%, transparent),
        inset 0 1px 0 color-mix(in srgb, #fff 55%, transparent);
      font-family: Inter, -apple-system, system-ui, "Segoe UI", Roboto, Arial, sans-serif;
      transition: border-color .25s ease, box-shadow .25s ease;
      will-change: border-color, box-shadow;
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
    }
    .va-banner::before {
      content: '';
      position: absolute; inset: 0 0 auto 0; height: 3px;
      border-radius: 20px 20px 0 0;
      background: linear-gradient(90deg, var(--pri), #8b5cf6, #ec4899);
      opacity: .95;
    }
    .va-banner[data-state="connecting"] { border-color: color-mix(in srgb, #f59e0b 55%, var(--line)); box-shadow: 0 18px 40px -22px rgba(245,158,11,.55); }
    .va-banner[data-state="listening"]  { border-color: color-mix(in srgb, #10b981 55%, var(--line)); box-shadow: 0 18px 42px -22px rgba(16,185,129,.55); }
    .va-banner[data-state="speaking"]   { border-color: color-mix(in srgb, #f59e0b 55%, var(--line)); box-shadow: 0 18px 42px -22px rgba(245,158,11,.55); }
    .va-banner[data-state="error"]      { border-color: color-mix(in srgb, #ef4444 55%, var(--line)); box-shadow: 0 18px 42px -22px rgba(239,68,68,.55); }

    .va-row { display: flex; align-items: center; gap: 18px; }

    .va-orb {
      position: relative; width: 56px; height: 56px; flex: none;
      border-radius: 50%;
      background: linear-gradient(135deg, var(--pri), #8b5cf6);
      display: grid; place-items: center; color: #fff;
      box-shadow: 0 10px 24px -10px color-mix(in srgb, var(--pri) 80%, transparent);
      transition: background .3s ease, box-shadow .3s ease, transform .3s ease;
    }
    .va-banner[data-state="connecting"] .va-orb { background: linear-gradient(135deg,#f59e0b,#d97706); box-shadow: 0 10px 24px -10px rgba(245,158,11,.8); }
    .va-banner[data-state="listening"]  .va-orb { background: linear-gradient(135deg,#10b981,#059669); box-shadow: 0 10px 24px -10px rgba(16,185,129,.8); }
    .va-banner[data-state="speaking"]   .va-orb { background: linear-gradient(135deg,#f59e0b,#d97706); box-shadow: 0 10px 24px -10px rgba(245,158,11,.8); }
    .va-banner[data-state="error"]      .va-orb { background: linear-gradient(135deg,#ef4444,#dc2626); box-shadow: 0 10px 24px -10px rgba(239,68,68,.8); }
    .va-banner[data-state="listening"] .va-orb,
    .va-banner[data-state="speaking"]  .va-orb { animation: va-pulse 1.5s ease-in-out infinite; }
    @keyframes va-pulse { 0%,100%{transform:scale(1)} 50%{transform:scale(1.06)} }
    .va-orb svg { width: 24px; height: 24px; }

    .va-ring { position:absolute; inset:-6px; border-radius:50%; border:2px solid currentColor; opacity:0; pointer-events:none; will-change:transform,opacity; }
    .va-banner[data-state="listening"] .va-ring { color:#10b981; animation: va-ring 1.7s ease-out infinite; }
    .va-banner[data-state="speaking"]  .va-ring { color:#f59e0b; animation: va-ring 1.35s ease-out infinite; }
    .va-ring.r2 { animation-delay: .55s !important; }
    @keyframes va-ring { 0%{transform:scale(1);opacity:.7} 100%{transform:scale(1.6);opacity:0} }

    .va-text { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
    .va-title-row { display: flex; align-items: center; gap: 8px; }
    .va-title { font-size: 15px; font-weight: 800; letter-spacing: -.01em; color: var(--tx); line-height: 1.2; }
    .va-pill {
      font-size: 10.5px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase;
      padding: 3px 8px; border-radius: 999px;
      background: color-mix(in srgb, var(--mut) 20%, transparent);
      color: var(--mut); border: 1px solid color-mix(in srgb, var(--line) 70%, transparent);
      transition: background .22s ease, color .22s ease, border-color .22s ease;
    }
    .va-banner[data-state="connecting"] .va-pill { background: rgba(245,158,11,.14); color:#b45309; border-color: rgba(245,158,11,.35); }
    .va-banner[data-state="listening"]  .va-pill { background: rgba(16,185,129,.14); color:#047857; border-color: rgba(16,185,129,.35); }
    .va-banner[data-state="speaking"]   .va-pill { background: rgba(245,158,11,.14); color:#b45309; border-color: rgba(245,158,11,.35); }
    .va-banner[data-state="error"]      .va-pill { background: rgba(239,68,68,.14); color:#b91c1c; border-color: rgba(239,68,68,.35); }

    .va-sub { font-size: 12.5px; color: var(--mut); font-weight: 500; line-height: 1.45; overflow-wrap: anywhere; }

    /* Waveform — symmetric from center */
    .va-wave {
      display: none; align-items: center; justify-content: center;
      gap: 3px; height: 38px; margin: 0 6px; flex: 0 0 auto;
    }
    .va-banner[data-state="listening"] .va-wave,
    .va-banner[data-state="speaking"]  .va-wave { display: flex; }
    .va-wave span {
      display: block; width: 3px; height: 100%; border-radius: 2px;
      background: currentColor; transform-origin: center; transform: scaleY(0.08);
      transition: transform 90ms cubic-bezier(.2,.7,.3,1);
      will-change: transform;
    }
    .va-banner[data-state="listening"] .va-wave { color: #10b981; }
    .va-banner[data-state="speaking"]  .va-wave { color: #f59e0b; }

    .va-actions { display: flex; gap: 8px; flex: none; }
    .va-btn {
      padding: 10px 20px; border-radius: 999px; font: inherit; font-size: 13.5px; font-weight: 700;
      cursor: pointer; border: 0; min-height: 42px; display: inline-flex; align-items: center; justify-content: center;
      gap: 6px; transition: transform .12s ease, filter .12s ease, box-shadow .12s ease;
    }
    .va-btn:active:not(:disabled) { transform: scale(.96); }
    .va-btn:disabled { opacity: .55; cursor: not-allowed; }
    .va-btn.primary { background: linear-gradient(135deg, var(--pri), #8b5cf6); color: #fff; box-shadow: 0 10px 22px -10px color-mix(in srgb, var(--pri) 80%, transparent); }
    .va-btn.primary:hover:not(:disabled) { filter: brightness(1.08); transform: translateY(-1px); }
    .va-btn.danger { background: linear-gradient(135deg,#ef4444,#dc2626); color:#fff; box-shadow: 0 10px 22px -10px rgba(239,68,68,.8); }
    .va-btn.danger:hover:not(:disabled) { filter: brightness(1.08); transform: translateY(-1px); }

    /* Footer: transcript toggle + timer */
    .va-footer {
      display: flex; align-items: center; justify-content: space-between;
      margin-top: 14px; padding-top: 12px;
      border-top: 1px solid color-mix(in srgb, var(--line) 60%, transparent);
    }
    .va-toggle {
      display: inline-flex; align-items: center; gap: 6px;
      background: transparent; border: 0; padding: 6px 8px; border-radius: 8px;
      color: var(--mut); font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer;
      transition: background .15s ease, color .15s ease;
    }
    .va-toggle:hover { background: color-mix(in srgb, var(--soft) 80%, transparent); color: var(--tx); }
    .va-toggle svg { width: 14px; height: 14px; transition: transform .2s ease; }
    .va-banner.va-open .va-toggle svg { transform: rotate(180deg); }
    .va-badge {
      display: inline-flex; align-items: center; justify-content: center;
      min-width: 20px; height: 20px; padding: 0 6px;
      border-radius: 999px; font-size: 10.5px; font-weight: 800;
      background: color-mix(in srgb, var(--pri) 18%, transparent);
      color: var(--pri); border: 1px solid color-mix(in srgb, var(--pri) 35%, transparent);
    }
    .va-badge[hidden] { display: none; }
    .va-timer { font-size: 12px; font-weight: 700; color: var(--mut); font-variant-numeric: tabular-nums; letter-spacing: .04em; }

    /* Transcript — hidden by default */
    .va-transcript-wrap {
      max-height: 0; overflow: hidden;
      transition: max-height .32s cubic-bezier(.2,.7,.3,1), margin-top .32s ease, opacity .25s ease;
      opacity: 0;
    }
    .va-banner.va-open .va-transcript-wrap { max-height: 260px; margin-top: 12px; opacity: 1; }
    .va-transcript {
      display: flex; flex-direction: column; gap: 8px;
      max-height: 240px; overflow-y: auto; scroll-behavior: smooth;
      padding: 2px 2px 2px 0;
    }
    .va-transcript::-webkit-scrollbar { width: 4px; }
    .va-transcript::-webkit-scrollbar-thumb { background: color-mix(in srgb, var(--line) 80%, transparent); border-radius: 2px; }
    .va-line {
      font-size: 12.5px; line-height: 1.5; padding: 8px 12px; border-radius: 12px;
      overflow-wrap: anywhere; word-break: break-word; max-width: 85%;
      animation: va-slide-in .26s cubic-bezier(.2,.7,.3,1) both;
    }
    .va-line.user {
      background: linear-gradient(135deg, color-mix(in srgb, var(--pri) 18%, var(--soft)), color-mix(in srgb, #8b5cf6 10%, var(--soft)));
      color: var(--tx); align-self: flex-end; border-bottom-right-radius: 4px;
    }
    .va-line.assistant {
      background: color-mix(in srgb, var(--soft) 92%, transparent);
      color: var(--tx); align-self: flex-start; border-bottom-left-radius: 4px;
    }
    @keyframes va-slide-in { from{opacity:0;transform:translateY(8px)} to{opacity:1;transform:none} }

    @media (max-width: 640px) {
      .va-banner { padding: 14px; margin: 12px 0 14px; border-radius: 16px; }
      .va-row { gap: 12px; flex-wrap: wrap; }
      .va-orb { width: 46px; height: 46px; }
      .va-orb svg { width: 20px; height: 20px; }
      .va-title { font-size: 13.5px; }
      .va-sub { font-size: 11.5px; }
      .va-wave { height: 30px; gap: 2px; }
      .va-wave span { width: 2.5px; }
      .va-actions { width: 100%; justify-content: stretch; margin-top: 8px; }
      .va-btn { flex: 1; min-height: 44px; font-size: 14px; }
    }
    @media (prefers-reduced-motion: reduce) {
      .va-ring, .va-line, .va-orb { animation: none !important; }
      .va-btn, .va-orb, .va-banner, .va-wave span { transition: none !important; }
    }
  </style>`);

  /* ============================================================
     STATE
     ============================================================ */
  function setState(s, msg) {
    currentState = s;
    errorMsg = (s === 'error') ? (msg || 'Something went wrong') : '';
    if (s === 'listening' || s === 'speaking') { if (!sessionStartAt) startTimer(); }
    else if (s === 'idle' || s === 'error') { stopTimer(); }
    updateBannerUI();
  }

  function startTimer() {
    sessionStartAt = Date.now();
    if (timerInterval) clearInterval(timerInterval);
    timerInterval = setInterval(() => {
      const el = document.querySelector('[data-va-timer]');
      if (!el || !sessionStartAt) return;
      const sec = Math.floor((Date.now() - sessionStartAt) / 1000);
      el.textContent = String(Math.floor(sec / 60)).padStart(2, '0') + ':' + String(sec % 60).padStart(2, '0');
    }, 500);
  }
  function stopTimer() {
    if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
    sessionStartAt = null;
    const el = document.querySelector('[data-va-timer]');
    if (el) el.textContent = '';
  }

  function addTranscript(role, text) {
    if (!text) return;
    transcripts.push({ role, text, at: Date.now() });
    if (transcripts.length > MAX_TRANSCRIPT_LINES) transcripts.shift();
    renderTranscript();
  }

  /* ============================================================
     BANNER
     ============================================================ */
  function buildBannerHTML() {
    const bars = Array.from({ length: BAR_COUNT }, () => '<span></span>').join('');
    return `
      <div class="va-row">
        <div class="va-orb" aria-hidden="true">
          <span class="va-ring"></span>
          <span class="va-ring r2"></span>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/>
            <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
            <line x1="12" y1="19" x2="12" y2="23"/>
            <line x1="8" y1="23" x2="16" y2="23"/>
          </svg>
        </div>
        <div class="va-text">
          <div class="va-title-row">
            <span class="va-title">Voice Assistant</span>
            <span class="va-pill" data-va-pill>Ready</span>
          </div>
          <div class="va-sub" data-va-sub aria-live="polite">Ask in English or Telugu</div>
        </div>
        <div class="va-wave" data-va-wave aria-hidden="true">${bars}</div>
        <div class="va-actions">
          <button type="button" class="va-btn primary" data-va-start>Start</button>
          <button type="button" class="va-btn danger" data-va-stop style="display:none">Stop</button>
        </div>
      </div>
      <div class="va-footer">
        <button type="button" class="va-toggle" data-va-toggle aria-expanded="false">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
          <span>Transcript</span>
          <span class="va-badge" data-va-badge hidden>0</span>
        </button>
        <div class="va-timer" data-va-timer></div>
      </div>
      <div class="va-transcript-wrap" data-va-transcript-wrap>
        <div class="va-transcript" data-va-transcript></div>
      </div>
    `;
  }

  function ensureBanner() {
    if (document.getElementById('va-banner')) return;
    const content = document.querySelector('.content');
    const viewEl = document.getElementById('view');
    if (!content || !viewEl) return;

    const banner = document.createElement('div');
    banner.id = 'va-banner';
    banner.className = 'va-banner';
    banner.dataset.state = currentState;
    banner.setAttribute('role', 'region');
    banner.setAttribute('aria-label', 'Voice Assistant');
    banner.innerHTML = buildBannerHTML();

    content.insertBefore(banner, viewEl);

    banner.querySelector('[data-va-start]').addEventListener('click', startSession);
    banner.querySelector('[data-va-stop]').addEventListener('click', stopSession);
    banner.querySelector('[data-va-toggle]').addEventListener('click', () => {
      transcriptOpen = !transcriptOpen;
      banner.classList.toggle('va-open', transcriptOpen);
      banner.querySelector('[data-va-toggle]').setAttribute('aria-expanded', String(transcriptOpen));
    });

    updateBannerUI();
  }

  function updateBannerUI() {
    const banner = document.getElementById('va-banner');
    if (!banner) return;

    banner.dataset.state = currentState;

    const pill = banner.querySelector('[data-va-pill]');
    const sub = banner.querySelector('[data-va-sub]');
    const startBtn = banner.querySelector('[data-va-start]');
    const stopBtn = banner.querySelector('[data-va-stop]');

    const pillText = { idle: 'Ready', connecting: 'Connecting', listening: 'Listening', speaking: 'Speaking', error: 'Error' };
    if (pill) pill.textContent = pillText[currentState] || 'Ready';

    const messages = {
      idle: 'Ask in English or Telugu — e.g. "Open referral and send the message to Sarah"',
      connecting: 'Connecting to voice service…',
      listening: 'Listening… speak your request',
      speaking: 'Speaking…',
      error: errorMsg || 'Something went wrong. Tap Retry.',
    };
    if (sub) sub.textContent = messages[currentState] || '';

    if (startBtn && stopBtn) {
      if (currentState === 'idle') {
        startBtn.style.display = ''; startBtn.textContent = 'Start'; startBtn.disabled = false;
        stopBtn.style.display = 'none';
      } else if (currentState === 'connecting') {
        startBtn.style.display = ''; startBtn.textContent = 'Connecting…'; startBtn.disabled = true;
        stopBtn.style.display = ''; stopBtn.textContent = 'Cancel';
      } else if (currentState === 'listening' || currentState === 'speaking') {
        startBtn.style.display = 'none';
        stopBtn.style.display = ''; stopBtn.textContent = 'Stop';
      } else if (currentState === 'error') {
        startBtn.style.display = ''; startBtn.textContent = 'Retry'; startBtn.disabled = false;
        stopBtn.style.display = 'none';
      }
    }

    renderTranscript();
  }

  function renderTranscript() {
    const banner = document.getElementById('va-banner');
    if (!banner) return;
    const el = banner.querySelector('[data-va-transcript]');
    const badge = banner.querySelector('[data-va-badge]');
    if (badge) {
      badge.textContent = String(transcripts.length);
      badge.hidden = transcripts.length === 0;
    }
    if (!el) return;
    if (!transcripts.length) { el.innerHTML = ''; return; }

    const last = transcripts[transcripts.length - 1];
    const key = transcripts.length + '|' + last.role + '|' + last.text;
    if (el.dataset.lastKey === key) return;
    el.dataset.lastKey = key;

    el.innerHTML = transcripts.map(t => {
      const safe = String(t.text).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
      const cls = t.role === 'user' ? 'user' : 'assistant';
      return `<div class="va-line ${cls}">${safe}</div>`;
    }).join('');
    el.scrollTop = el.scrollHeight;
  }

  /* ============================================================
     AUDIO — capture + playback + waveform
     ============================================================ */
  function downsampleTo16k(float32, inputRate) {
    const targetRate = 16000;
    if (inputRate === targetRate) return float32;
    const ratio = inputRate / targetRate;
    const newLength = Math.round(float32.length / ratio);
    const result = new Float32Array(newLength);
    for (let i = 0; i < newLength; i++) result[i] = float32[Math.floor(i * ratio)] || 0;
    return result;
  }

  function pcmToBase64(float32) {
    const buffer = new ArrayBuffer(float32.length * 2);
    const view = new DataView(buffer);
    for (let i = 0; i < float32.length; i++) {
      const s = Math.max(-1, Math.min(1, float32[i]));
      view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    return btoa(binary);
  }

  function enqueueAudio(base64Pcm) {
    const binary = atob(base64Pcm);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

    const int16 = new Int16Array(bytes.buffer);
    const float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) float32[i] = int16[i] / 32768;

    playbackQueue.push(float32);
    if (!isPlaying) playNext();
  }

  function ensurePlayAnalyser() {
    if (!audioCtx) return;
    if (!playAnalyser || playAnalyser.context !== audioCtx) {
      playAnalyser = audioCtx.createAnalyser();
      playAnalyser.fftSize = 128;
      playAnalyser.smoothingTimeConstant = 0.82;
      playFreqData = new Uint8Array(playAnalyser.frequencyBinCount);
      playAnalyser.connect(audioCtx.destination);
    }
  }

  async function playNext() {
    if (!playbackQueue.length) {
      isPlaying = false;
      currentSrc = null;
      if (active) setState('listening');
      return;
    }
    if (!audioCtx || audioCtx.state === 'closed') {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') await audioCtx.resume();
      playAnalyser = null;
    }
    isPlaying = true;
    if (currentState !== 'speaking') setState('speaking');

    const samples = playbackQueue.shift();
    ensurePlayAnalyser();
    const buffer = audioCtx.createBuffer(1, samples.length, 24000);
    buffer.getChannelData(0).set(samples);

    const src = audioCtx.createBufferSource();
    src.buffer = buffer;
    src.connect(playAnalyser);
    currentSrc = src;
    src.onended = () => {
      if (currentSrc === src) currentSrc = null;
      playNext();
    };
    src.start();
  }

  async function startMic() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Microphone not supported in this browser.');
    }
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });

    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') await audioCtx.resume();

    sourceNode = audioCtx.createMediaStreamSource(micStream);

    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.78;
    freqData = new Uint8Array(analyser.frequencyBinCount);
    sourceNode.connect(analyser);

    processor = audioCtx.createScriptProcessor(BUFFER_SIZE, 1, 1);
    processor.onaudioprocess = (e) => {
      if (!active || !ws || ws.readyState !== WebSocket.OPEN) return;
      const input = e.inputBuffer.getChannelData(0);
      const pcm = downsampleTo16k(input, audioCtx.sampleRate);
      ws.send(JSON.stringify({ type: 'audio', data: pcmToBase64(pcm) }));
    };

    silentGain = audioCtx.createGain();
    silentGain.gain.value = 0;
    sourceNode.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(audioCtx.destination);

    if (!animFrame) animateWaveform();
  }

  function computeBarHeights(data) {
    const n = data.length;
    const heights = new Array(BAR_COUNT);
    for (let i = 0; i < BAR_COUNT; i++) {
      const start = Math.floor((i / BAR_COUNT) * n * 0.7);
      const end = Math.max(start + 1, Math.floor(((i + 1) / BAR_COUNT) * n * 0.7));
      let sum = 0, c = 0;
      for (let j = start; j < end && j < n; j++) { sum += data[j]; c++; }
      heights[i] = c ? (sum / c) / 255 : 0;
    }
    return heights;
  }

  function animateWaveform() {
    const banner = document.getElementById('va-banner');
    const wave = banner && banner.querySelector('[data-va-wave]');
    if (!wave) { animFrame = null; return; }
    const bars = wave.querySelectorAll('span');
    if (!bars.length) { animFrame = null; return; }

    let heights = null;
    if (currentState === 'speaking' && playAnalyser && playFreqData) {
      playAnalyser.getByteFrequencyData(playFreqData);
      heights = computeBarHeights(playFreqData);
    } else if (currentState === 'listening' && analyser && freqData) {
      analyser.getByteFrequencyData(freqData);
      heights = computeBarHeights(freqData);
    }

    const t = performance.now() / 1000;
    for (let i = 0; i < bars.length; i++) {
      let h;
      if (heights) {
        const center = (bars.length - 1) / 2;
        const distFromCenter = Math.abs(i - center) / center; // 0 at center → 1 at edges
        const envelope = 1 - distFromCenter * 0.55;            // center louder
        const raw = Math.pow(heights[i], 1.35) * envelope;
        const breath = 0.5 + 0.5 * Math.sin(t * 3.2 + i * 0.55);
        h = Math.max(0.07, 0.10 + raw * (0.65 + breath * 0.45));
      } else {
        const breath = 0.5 + 0.5 * Math.sin(t * 2.2 + i * 0.6);
        h = 0.08 + breath * 0.10;
      }
      bars[i].style.transform = `scaleY(${h.toFixed(3)})`;
    }

    animFrame = requestAnimationFrame(animateWaveform);
  }

  /* ============================================================
     SESSION LIFECYCLE
     ============================================================ */
  async function startSession() {
    if (active || currentState === 'connecting') return;
    setState('connecting');
    transcripts = [];
    transcriptOpen = false;
    const banner = document.getElementById('va-banner');
    if (banner) banner.classList.remove('va-open');
    renderTranscript();

    try {
      await startMic();
      ws = new WebSocket(WS_URL);
      ws.binaryType = 'arraybuffer';

      ws.onopen = () => { active = true; setState('listening'); };

      ws.onmessage = (ev) => {
        let msg;
        try { msg = JSON.parse(ev.data); } catch { return; }
        if (msg.type === 'audio' && msg.data) enqueueAudio(msg.data);
        else if (msg.type === 'transcript') addTranscript(msg.role, msg.text);
        else if (msg.type === 'interrupted') {
          playbackQueue = [];
          if (currentSrc) { try { currentSrc.stop(); } catch {} currentSrc = null; }
          isPlaying = false;
          setState('listening');
        }
        else if (msg.type === 'ready') { if (active) setState('listening'); }
        else if (msg.type === 'draft')      window.dispatchEvent(new CustomEvent('voice:draft', { detail: msg }));
        else if (msg.type === 'navigate')   window.dispatchEvent(new CustomEvent('voice:navigate', { detail: msg }));
        else if (msg.type === 'shortlist')  window.dispatchEvent(new CustomEvent('voice:shortlist', { detail: msg }));
        else if (msg.type === 'sent')       window.dispatchEvent(new CustomEvent('voice:sent', { detail: msg }));
        else if (msg.type === 'error')      setState('error', msg.message || 'Voice service error');
      };

      ws.onclose = () => { active = false; if (currentState !== 'error') setState('idle'); cleanupAudio(); };
      ws.onerror = () => { setState('error', 'Connection error. Check your network.'); cleanupAudio(); };
    } catch (err) {
      setState('error', err.message || 'Could not start microphone.');
      cleanupAudio();
    }
  }

  function stopSession() {
    active = false;
    setState('idle');
    if (ws) { try { ws.close(); } catch {} ws = null; }
    cleanupAudio();
  }

  function cleanupAudio() {
    if (processor) { try { processor.disconnect(); } catch {} processor = null; }
    if (silentGain) { try { silentGain.disconnect(); } catch {} silentGain = null; }
    if (sourceNode) { try { sourceNode.disconnect(); } catch {} sourceNode = null; }
    if (analyser) { try { analyser.disconnect(); } catch {} analyser = null; }
    if (playAnalyser) { try { playAnalyser.disconnect(); } catch {} playAnalyser = null; playFreqData = null; }
    if (micStream) { micStream.getTracks().forEach(t => t.stop()); micStream = null; }
    if (audioCtx) { try { audioCtx.close(); } catch {} audioCtx = null; }
    if (animFrame) { cancelAnimationFrame(animFrame); animFrame = null; }
    playbackQueue = [];
    isPlaying = false;
    currentSrc = null;
  }

  /* ============================================================
     INIT
     ============================================================ */
  function init() {
    ensureBanner();
    const content = document.querySelector('.content');
    if (content) {
      const observer = new MutationObserver(() => {
        if (!document.getElementById('va-banner')) ensureBanner();
      });
      observer.observe(content, { childList: true });
    }
    window.addEventListener('hashchange', () => {
      if (!document.getElementById('va-banner')) ensureBanner();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();