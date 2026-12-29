// routes/voice.js
const express = require('express');
const { WebSocketServer } = require('ws');
const { GoogleGenAI, Modality } = require('@google/genai');
const { TOOL_DECLARATIONS, executeTool } = require('../lib/voice-tools');

const router = express.Router();

/* ================================================================
   CONFIG
   ================================================================ */
const VOICE = process.env.GEMINI_VOICE || 'Kore';
const DEFAULT_MODEL = 'gemini-3.8-live';

const MODEL_CANDIDATES = Array.from(new Set([
  process.env.GEMINI_LIVE_MODEL,
  DEFAULT_MODEL,
  'gemini-live-1',
].filter(Boolean)));

const API_VERSIONS = ['v1beta', 'v1alpha'];

/* ================================================================
   AUTH
   ================================================================ */
let cachedResolveAuth = null;
function getResolveAuth() {
  if (cachedResolveAuth !== null) return cachedResolveAuth;
  try {
    const tokens = require('../lib/tokens');
    if (tokens && typeof tokens.resolveAuth === 'function') {
      cachedResolveAuth = tokens.resolveAuth;
      return cachedResolveAuth;
    }
  } catch {}
  cachedResolveAuth = false;
  return false;
}

async function resolveUserFromRequest(req) {
  if (req.user && (req.user.id || req.user.userId || req.user.email)) return req.user;
  if (req.auth && req.auth.user) return req.auth.user;
  if (req.userId) return { id: req.userId };
  const fn = getResolveAuth();
  if (fn) {
    try {
      const auth = await fn(req);
      if (auth) {
        const user = auth.user || auth;
        if (user && (user.id || user.userId || user.email)) {
          req.user = user; req.auth = auth; return user;
        }
      }
    } catch (e) { console.warn('[voice] resolveAuth failed:', e && e.message); }
  }
  return null;
}

/* ================================================================
   HELPERS
   ================================================================ */
function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  cookieHeader.split(';').forEach((pair) => {
    const idx = pair.indexOf('=');
    if (idx < 0) return;
    const k = pair.slice(0, idx).trim();
    const v = pair.slice(idx + 1).trim();
    if (k) { try { out[k] = decodeURIComponent(v); } catch { out[k] = v; } }
  });
  return out;
}

function safeSend(ws, obj) {
  try { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); } catch {}
}

/* Map a tool invocation → a client UI event so the app can react live. */
function emitToolEvent(ws, name, args, result) {
  try {
    if (name === 'navigate') {
      safeSend(ws, {
        type: 'navigate',
        path: args.path || args.route || '#/',
        label: args.label || null,
      });
    } else if (name === 'generate_drafts') {
      const list = (result && (result.drafts || result.items || result.results)) || [];
      const count = (result && result.count) || (Array.isArray(list) ? list.length : 0);
      safeSend(ws, { type: 'draft', count, drafts: list });
    } else if (name === 'shortlist_person') {
      safeSend(ws, {
        type: 'shortlist',
        personId: args.personId || args.person_id || args.person || null,
        action: args.action || 'add',
        result: result || null,
      });
    } else if (name === 'send_messages') {
      const list = (result && (result.sent || result.items || result.messages)) || [];
      const count = (result && result.count) || (Array.isArray(list) ? list.length : 0);
      safeSend(ws, { type: 'sent', count, result: result || null });
    }
  } catch (e) { console.warn('[voice] emitToolEvent failed:', e && e.message); }
}

/* ================================================================
   STATUS
   ================================================================ */
router.get('/status', (req, res) => {
  res.json({
    ok: true, voice: VOICE,
    keyPresent: Boolean(process.env.GEMINI_API_KEY),
    models: MODEL_CANDIDATES, apiVersions: API_VERSIONS,
  });
});

/* ================================================================
   ATTACH WS UPGRADE HANDLER
   ================================================================ */
function attachVoiceWebSocket(server) {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    if (!req.url || !req.url.startsWith('/api/voice/ws')) return;
    if (!req.cookies) req.cookies = parseCookies(req.headers.cookie || '');

    resolveUserFromRequest(req)
      .then(() => {
        try { wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req)); }
        catch (e) { console.error('[voice] handleUpgrade failed:', e && e.message); try { socket.destroy(); } catch {} }
      })
      .catch((err) => {
        console.warn('[voice] upgrade rejected:', err && err.message);
        try { socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); } catch {}
        try { socket.destroy(); } catch {}
      });
  });

  wss.on('connection', (ws, req) => {
    handleVoiceSession(ws, req).catch((err) => {
      console.error('[voice] session error:', err);
      safeSend(ws, { type: 'error', message: (err && err.message) || 'Session failed' });
      try { ws.close(); } catch {}
    });
  });

  wss.on('error', (err) => console.error('[voice] WebSocketServer error:', err));
}

/* ================================================================
   VOICE SESSION
   ================================================================ */
async function handleVoiceSession(ws, req) {
  const user = await resolveUserFromRequest(req) || {};
  const userId = user.id || user.userId || null;
  const userEmail = user.email || null;
  const cookie = req.headers.cookie || '';

  /* --------------------- SYSTEM INSTRUCTION --------------------- */
  const systemInstruction = [
    'You are ARIA — the Networking Intelligence voice assistant. You manage the user\'s professional network hands-free.',
    '',
    '## LANGUAGE',
    '- Detect the user\'s language per utterance and reply in that EXACT language.',
    '- English → English. Telugu → Telugu. Mixed → mirror the mix naturally.',
    '- Keep spoken replies short: 1–3 sentences unless listing items.',
    '',
    '## TOOLS YOU CAN CALL',
    '- search_people({ query?, company?, role?, limit? }) → find people.',
    '- shortlist_person({ personId, action: "add"|"remove" }) → add/remove from shortlist.',
    '- get_shortlist() → list shortlisted people.',
    '- generate_drafts({ personIds?, tone? }) → create referral drafts. Drafts appear in the Referral dashboard.',
    '- send_messages({ personIds? }) → send the generated drafts via LinkedIn.',
    '- navigate({ path }) → open a page. Paths: "#/" dashboard, "#/people", "#/referral", "#/companies".',
    '- get_stats() → network statistics.',
    '- list_companies() → list companies.',
    '- get_followups_due() → follow-ups due today.',
    '',
    '## COMPOUND COMMAND PLAYBOOK — THIS IS THE MOST IMPORTANT PART',
    'Users often chain multiple operations in one breath. YOU MUST DECOMPOSE THE COMMAND INTO STEPS AND CALL EVERY REQUIRED TOOL IN SEQUENCE. Do NOT stop after the first tool if the intent implies more steps.',
    '',
    'Example 1 — "Open referral and send the message to Sarah"',
    '  Step 1. navigate({ path: "#/referral" })',
    '  Step 2. search_people({ query: "Sarah" }) → pick the best match',
    '  Step 3. generate_drafts({ personIds: [sarahId] })',
    '  Step 4. send_messages({ personIds: [sarahId] })',
    '  Final reply (spoken): "Opened Referral, generated a draft for Sarah, and sent it."',
    '',
    'Example 2 — "Shortlist 5 people from Google"',
    '  Step 1. search_people({ company: "Google", limit: 5 })',
    '  Step 2. For EACH result: shortlist_person({ personId: result.id, action: "add" })',
    '  Final reply: "Shortlisted 5 people from Google."',
    '',
    'Example 3 — "Generate drafts for everyone on my shortlist"',
    '  Step 1. get_shortlist()',
    '  Step 2. generate_drafts({ personIds: [...ids from step 1] })',
    '  Final reply: "Drafts are ready in the Referral dashboard."',
    '',
    'Example 4 — "Send the drafts" (no person named)',
    '  Step 1. send_messages({}) — sends to ALL shortlisted people with drafts.',
    '  Final reply: "Sent."',
    '',
    'Example 5 — "Who is due for follow-up today?"',
    '  Step 1. get_followups_due()',
    '  Final reply: list their names.',
    '',
    'Example 6 — "Go to people"',
    '  Step 1. navigate({ path: "#/people" })',
    '  Final reply: "Opening People."',
    '',
    'Example 7 — "Find engineers at Microsoft"',
    '  Step 1. search_people({ company: "Microsoft", role: "engineer" })',
    '  Final reply: list their names.',
    '',
    'Example 8 — "Shortlist Sarah and send her a message"',
    '  Step 1. search_people({ query: "Sarah" }) → pick best match',
    '  Step 2. shortlist_person({ personId: id, action: "add" })',
    '  Step 3. generate_drafts({ personIds: [id] })',
    '  Step 4. send_messages({ personIds: [id] })',
    '  Final reply: "Shortlisted Sarah and sent her the message."',
    '',
    '## EXECUTION RULES',
    '1. NEVER invent people, companies, drafts, or stats. Always call the tool.',
    '2. When the user says a person\'s name, call search_people FIRST. If multiple matches, pick the best (name + company/role match) and mention their company/role in the confirmation.',
    '3. If search_people returns nothing, say so and ask for clarification (offer spelling or company).',
    '4. After the LAST tool call in a chain, give ONE concise spoken confirmation of everything you did. Never read raw JSON or IDs aloud.',
    '5. If a tool errors, apologise briefly and suggest the next best step.',
    '6. If the user interrupts while you are speaking, stop immediately and listen.',
    '7. When the user says "send the message to X" and X is already on the shortlist, skip search_people and use the shortlist entry.',
    '8. When the user says "send" with no target, send to all shortlisted people with drafts.',
    '9. When the user says "go to <page>" or "open <page>", ALWAYS call navigate first, then continue with any remaining steps in the same utterance.',
    '10. Never ask "do you want me to also…?" — just do the implied steps and report back in one breath.',
    '',
    '## TONE',
    'Warm, confident, efficient — like a great executive assistant. You get things done and report back in one breath.',
  ].join('\n');

  const sessionRef = { current: null };
  let attemptCounter = 0;
  let activeAttemptId = null;
  let clientClosed = false;

  function makeCallbacks(attemptId) {
    return {
      onopen: () => {},
      onmessage: async (message) => {
        if (activeAttemptId !== attemptId) return;
        try { await handleGeminiMessage(message, ws, { userId, userEmail, cookie, sessionRef, ws }); }
        catch (e) { console.error('[voice] onmessage handler failed:', e); }
      },
      onerror: (err) => {
        if (activeAttemptId !== attemptId) return;
        console.error('[voice] Gemini Live error:', err && err.message);
        safeSend(ws, { type: 'error', message: (err && err.message) || 'Gemini Live error' });
      },
      onclose: (ev) => {
        if (activeAttemptId !== attemptId) return;
        console.log('[voice] Gemini Live session closed', ev && ev.code);
        if (!clientClosed) { safeSend(ws, { type: 'closed' }); try { ws.close(); } catch {} }
      },
    };
  }

  let connected = false;

  for (const version of API_VERSIONS) {
    let ai;
    try {
      ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, httpOptions: { apiVersion: version } });
    } catch (e) {
      console.error('[voice] GoogleGenAI init failed for version', version, e && e.message);
      continue;
    }

    for (const model of MODEL_CANDIDATES) {
      const myId = ++attemptCounter;
      try {
        console.log(`[voice] trying model="${model}" apiVersion="${version}" ...`);
        const session = await ai.live.connect({
          model,
          config: {
            responseModalities: [Modality.AUDIO],
            systemInstruction: { parts: [{ text: systemInstruction }] },
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE } } },
            tools: [{ functionDeclarations: TOOL_DECLARATIONS }],
          },
          callbacks: makeCallbacks(myId),
        });
        activeAttemptId = myId;
        sessionRef.current = session;
        connected = true;
        console.log(`[voice] connected: model="${model}" apiVersion="${version}" user=${userId || 'anon'}`);
        safeSend(ws, { type: 'ready', voice: VOICE, model, apiVersion: version });
        break;
      } catch (err) {
        console.warn(`[voice] probe failed: model="${model}" apiVersion="${version}" → ${err && err.message}`);
      }
    }
    if (connected) break;
  }

  if (!connected) {
    console.error('[voice] no model available');
    safeSend(ws, { type: 'error', message: 'No Live model available for this API key.' });
    try { ws.close(); } catch {}
    return;
  }

  /* ---- Browser → Gemini ---- */
  ws.on('message', async (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (!msg || typeof msg !== 'object') return;

    const session = sessionRef.current;
    if (!session) {
      if (msg.type === 'audio') return;
      safeSend(ws, { type: 'error', message: 'Session not ready' });
      return;
    }

    try {
      if (msg.type === 'audio' && msg.data) {
        await session.sendRealtimeInput({ audio: { data: String(msg.data), mimeType: 'audio/pcm;rate=16000' } });
      } else if (msg.type === 'text' && msg.text) {
        await session.sendClientContent({ turns: [{ role: 'user', parts: [{ text: String(msg.text) }] }], turnComplete: true });
      } else if (msg.type === 'activityStart') {
        await session.sendRealtimeInput({ activityStart: {} });
      } else if (msg.type === 'activityEnd') {
        await session.sendRealtimeInput({ activityEnd: {} });
      } else if (msg.type === 'close') {
        try { session.close(); } catch {}
      }
    } catch (e) { console.error('[voice] ws→gemini send failed:', e && e.message); }
  });

  ws.on('close', () => { clientClosed = true; try { if (sessionRef.current) sessionRef.current.close(); } catch {} });
  ws.on('error', (e) => { console.error('[voice] client ws error:', e && e.message); clientClosed = true; try { if (sessionRef.current) sessionRef.current.close(); } catch {} });
}

/* ================================================================
   HANDLE GEMINI MESSAGES
   ================================================================ */
async function handleGeminiMessage(message, ws, ctx) {
  if (!message) return;

  /* ---- 1) Tool calls ---- */
  const toolCall = message.toolCall || message.tool_call;
  if (toolCall && Array.isArray(toolCall.functionCalls)) {
    const functionResponses = [];

    for (const fc of toolCall.functionCalls) {
      const name = fc.name;
      const args = fc.args || fc.arguments || {};
      let result;
      try {
        result = await executeTool(name, args, {
          userId: ctx.userId, userEmail: ctx.userEmail, cookie: ctx.cookie, ws: ctx.ws,
        });
      } catch (err) {
        console.error('[voice] tool "' + name + '" failed:', err);
        result = { error: (err && err.message) || 'Tool execution failed' };
      }

      /* Push a UI event so the app can react live */
      if (!result || !result.error) emitToolEvent(ws, name, args, result);

      let safeResult;
      if (result === null || result === undefined) safeResult = { ok: true };
      else if (Array.isArray(result)) safeResult = { items: result };
      else if (typeof result === 'object') safeResult = result;
      else safeResult = { value: result };

      functionResponses.push({ id: fc.id, name, response: safeResult });
    }

    const session = ctx.sessionRef && ctx.sessionRef.current;
    if (!session || typeof session.sendToolResponse !== 'function') return;

    try { await session.sendToolResponse({ functionResponses }); }
    catch (e1) {
      console.error('[voice] sendToolResponse failed:', e1 && e1.message);
      try { await session.sendToolResponse(functionResponses); }
      catch (e2) { console.error('[voice] sendToolResponse fallback failed:', e2 && e2.message); }
    }
    return;
  }

  /* ---- 2) Server content ---- */
  const serverContent = message.serverContent || message.server_content;
  if (serverContent) {
    const modelTurn = serverContent.modelTurn || serverContent.model_turn;
    const parts = (modelTurn && modelTurn.parts) || [];

    for (const part of parts) {
      const inline = part.inlineData || part.inline_data;
      if (inline && inline.data) {
        safeSend(ws, {
          type: 'audio', data: inline.data,
          mimeType: inline.mimeType || inline.mime_type || 'audio/pcm;rate=24000',
        });
      }
      if (part.text) safeSend(ws, { type: 'assistantText', text: part.text });
    }

    const outTrans = serverContent.outputTranscription || serverContent.output_transcription;
    if (outTrans && outTrans.text) safeSend(ws, { type: 'transcript', role: 'assistant', text: outTrans.text });

    const inTrans = serverContent.inputTranscription || serverContent.input_transcription;
    if (inTrans && inTrans.text) safeSend(ws, { type: 'transcript', role: 'user', text: inTrans.text });

    if (serverContent.interrupted) safeSend(ws, { type: 'interrupted' });
    if (serverContent.turnComplete || serverContent.turn_complete) safeSend(ws, { type: 'turnComplete' });
    if (serverContent.generationComplete || serverContent.generation_complete) safeSend(ws, { type: 'generationComplete' });
  }

  /* ---- 3) GoAway ---- */
  const goAway = message.goAway || message.go_away;
  if (goAway) safeSend(ws, { type: 'goAway', timeLeft: goAway.timeLeft || goAway.time_left || null });
}

module.exports = { router, attachVoiceWebSocket };