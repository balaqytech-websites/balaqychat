'use strict';
const { createHash } = require('node:crypto');
const { redact } = require('../assistant.cjs');

const DEFAULT_TTL = 30 * 60 * 1000;
const HANDOFF_TTL = 30 * 60 * 1000;
const MAX_CHATS = 1000;
const MAX_HISTORY = 8;
const MAX_PENDING_PER_CHAT = 2;

function conversationKey(session, jid) {
  return createHash('sha256').update(JSON.stringify([session, jid])).digest('hex');
}

function safeText(text) {
  if (typeof text !== 'string') return '';
  // Treat explicitly volunteered credentials/identity as non-conversational data.
  if (/(?:كلمة\s*(?:المرور|السر)|رمز\s*(?:التحقق|الدخول)|اسمي|عنواني|رقمي|رقم\s*البطاقة|password|verification\s*code|my\s*(?:name|address|phone)|credit\s*card)/iu.test(text)) return '[private information omitted]';
  return redact(text).replace(/(?:\d{6,20})@(?:s\.whatsapp\.net|lid)/giu,'[private]').slice(0,600);
}

function createConversation({clock = Date.now, ttlMs = DEFAULT_TTL, pauseMs = HANDOFF_TTL, maxChats = MAX_CHATS, sanitize = safeText} = {}) {
  const entries = new Map();
  const queues = new Map();
  function prune() {
    const now = clock();
    for (const [key,state] of entries)
      if (state.expires <= now && state.pausedUntil <= now && !queues.has(key)) entries.delete(key);
  }
  function run(key, task) {
    prune();
    const existing = queues.get(key);
    if (existing && existing.pending >= MAX_PENDING_PER_CHAT) return null;
    const q = existing || {tail:Promise.resolve(),pending:0};
    if (!existing && queues.size >= 12) return null;
    queues.set(key,q);
    q.pending++;
    const result = q.tail.then(task);
    q.tail = result.catch(() => {}).finally(() => {
      q.pending--;
      if (!q.pending) queues.delete(key);
    });
    return result;
  }
  function snapshot(key, revision) {
    prune();
    const state = entries.get(key);
    const now = clock();
    return {
      paused: Boolean(state && state.pausedUntil > now),
      generation: state?.generation,
      history: state && state.expires > now && state.revision === revision
        ? structuredClone(state.history) : []
    };
  }
  function canSend(key,generation) {
    const state = entries.get(key);
    return Boolean(state && state.generation === generation && state.pausedUntil <= clock());
  }
  function committed(key, revision, text, reply, kind, generation) {
    if (generation !== undefined && !canSend(key,generation)) return false;
    prune();
    const previous = snapshot(key,revision);
    const now = clock();
    // Never evict an active human pause merely to add another transcript.
    if (!entries.has(key) && entries.size >= maxChats) {
      const victim = [...entries.keys()].find(k => entries.get(k).pausedUntil <= now && !queues.has(k));
      if (victim) entries.delete(victim);
      else return false;
    }
    entries.delete(key);
    entries.set(key,{
      generation:previous.generation ?? Symbol(),revision,history:[...previous.history,{role:'user',text:sanitize(text)},
        {role:'assistant',text:sanitize(reply)}].slice(-MAX_HISTORY),
      expires:now+ttlMs,pausedUntil:kind==='handoff' ? now+pauseMs : 0
    });
    return true;
  }
  function reserve(key,revision) {
    prune();
    if (entries.has(key)) return true;
    if (entries.size >= maxChats) {
      const victim = [...entries.keys()].find(k => entries.get(k).pausedUntil <= clock() && !queues.has(k));
      if (!victim) return false;
      entries.delete(victim);
    }
    entries.set(key,{generation:Symbol(),revision,history:[],expires:clock()+ttlMs,pausedUntil:0});
    return true;
  }
  function pause(key,revision) {
    if (!reserve(key,revision)) return false;
    const now=clock();
    entries.set(key,{generation:Symbol(),revision,history:[],expires:now+ttlMs,pausedUntil:now+pauseMs});
    return true;
  }
  function reset(key) { entries.delete(key); }
  function status() {
    prune();
    const now = clock();
    return {activeChats:entries.size,pausedChats:[...entries.values()].filter(x=>x.pausedUntil>now).length};
  }
  return {run,snapshot,committed,reserve,canSend,pause,reset,status};
}

module.exports = { createConversation, conversationKey, safeText };
