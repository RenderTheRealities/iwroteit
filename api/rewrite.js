// iwroteit — server side. Keeps API keys off the browser.
// Add ONE of these in Vercel → Project → Settings → Environment Variables:
//   GEMINI_API_KEY     free — from aistudio.google.com (recommended free option)
//   GROQ_API_KEY       free — from console.groq.com (backup free option)
//   ANTHROPIC_API_KEY  paid — Claude, best quality
// Optional:
//   APP_PASSWORD       locks the site so only you can use your key
//   MODEL              override the model for whichever provider is used

const PROVIDER = process.env.GEMINI_API_KEY ? 'gemini' : process.env.GROQ_API_KEY ? 'groq' : process.env.ANTHROPIC_API_KEY ? 'claude' : null;
const MODEL = process.env.MODEL || { gemini: 'gemini-3.8-flash', groq: 'openai/gpt-oss-120b', claude: 'claude-sonnet-5-5' }[PROVIDER];
const MAX_TEXT = 15000;
import crypto from 'node:crypto';

// Light protections so nobody can use the AI key from a script or another site.
const hits = new Map();
function limited(key, max, windowMs) {
  const now = Date.now(), list = (hits.get(key) || []).filter(t => now - t < windowMs);
  list.push(now); hits.set(key, list); if (hits.size > 5000) hits.clear();
  return list.length > max;
}
const clientIp = req => String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || 'x').split(',')[0].trim();
function sameSite(req) {
  const from = req.headers.origin || req.headers.referer || '';
  if (!from) return false;
  try { return new URL(from).host === (req.headers['x-forwarded-host'] || req.headers.host); } catch { return false; }
}
function passwordOk(given) {
  const a = crypto.createHash('sha256').update(String(given || '')).digest();
  const b = crypto.createHash('sha256').update(process.env.APP_PASSWORD).digest();
  return crypto.timingSafeEqual(a, b);
}
const cap = (v, n) => Array.isArray(v) ? v.slice(0, 30).map(x => String(x).slice(0, 120)) : String(v ?? '').slice(0, n);

function profileText(p = {}) {
  const lines = [];
  const add = (label, v) => { v = cap(v, 600); if (v && (!Array.isArray(v) || v.length)) lines.push(`- ${label}: ${Array.isArray(v) ? v.join(', ') : v}`); };
  add('Usually writes', p.kinds);
  add('Level', p.level);
  add('English', p.english);
  add('Sentence style', p.sentences);
  add('Contractions', p.contractions);
  add('Vocabulary', p.vocab);
  add('Spelling', p.spelling);
  add('Punctuation they actually use', p.punct);
  add('Punctuation they never use', p.nopunct);
  add('Uses "I" in formal writing', p.firstPerson);
  add('How polished', p.polish);
  add('Words and phrases they use a lot', p.favs);
  add('Words they would never use', p.bans);
  add('Anything else about how they write', p.notes);
  return lines.join('\n') || '- (no answers yet)';
}

function samplesText(p = {}) {
  const s = String(p.samples || '').trim().slice(0, 8000);
  return s ? `<writing_samples>\n${s}\n</writing_samples>` : '<writing_samples>(none given)</writing_samples>';
}

const RULES = `You rewrite text so it reads exactly like the person described below wrote it themselves.
Match their voice from the samples first, then the profile: their sentence length and rhythm, word choice, how they open and link sentences, their level of formality, and their spelling convention.
Keep every fact, figure, name, citation and the meaning of the original. Do not add new facts or sources.
Fold in the person's own answers (opinions, examples, experiences) where they fit naturally, in their voice.
Avoid stock phrasing that this person would not use, for example: "delve", "tapestry", "in today's fast-paced world", "it is important to note", "moreover", "furthermore", "in conclusion", "plays a crucial role", "navigate the complexities", "a testament to". Never use a word on their never-use list. Only use punctuation they say they use.
Vary sentence length the way their samples do. Don't make every paragraph the same shape. Don't open with a summary of what you're about to say.`;

// Free Gemini models get busy. If one is overloaded, wait a moment and fall back to the next free one.
const FALLBACKS = {
  gemini: [...new Set([MODEL, 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'])],
  groq: [...new Set([MODEL, 'openai/gpt-oss-120b', 'llama-3.3-70b-versatile'])],
  claude: [MODEL]
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const BUSY = new Set([429, 500, 502, 503, 504, 529]);

async function callAI(system, user, maxTokens = 4000) {
  let lastErr;
  const models = FALLBACKS[PROVIDER];
  for (let i = 0; i < models.length; i++) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try { return await callOnce(models[i], system, user, maxTokens); }
      catch (e) {
        lastErr = e;
        const busy = BUSY.has(e.status) || /overloaded|high demand|unavailable|try again/i.test(e.message);
        const missing = e.status === 404 || /not found|not supported/i.test(e.message);
        if (missing) break;              // model id not available: try the next one
        if (!busy) throw e;              // real error (bad key etc.)
        if (attempt === 0) await sleep(1200);
      }
    }
  }
  const e = new Error('The free AI is really busy right now. Give it a minute and try again.'); e.status = 503; throw e;
}

async function callOnce(MODEL, system, user, maxTokens) {
  let url, headers = { 'content-type': 'application/json' }, body;
  if (PROVIDER === 'gemini') {
    url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(MODEL)}:generateContent`;
    headers['x-goog-api-key'] = process.env.GEMINI_API_KEY;
    body = { systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: user }] }], generationConfig: { maxOutputTokens: maxTokens + 4000, temperature: 0.9 } };
  } else if (PROVIDER === 'groq') {
    url = 'https://api.groq.com/openai/v1/chat/completions';
    headers.authorization = `Bearer ${process.env.GROQ_API_KEY}`;
    body = { model: MODEL, max_tokens: maxTokens + 2000, temperature: 0.8, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] };
  } else {
    url = 'https://api.anthropic.com/v1/messages';
    headers['x-api-key'] = process.env.ANTHROPIC_API_KEY; headers['anthropic-version'] = '2023-06-01';
    body = { model: MODEL, max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }] };
  }
  const r = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(data?.error?.message || `AI error ${r.status}`); e.status = r.status; throw e;
  }
  let text;
  if (PROVIDER === 'gemini') text = (data.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
  else if (PROVIDER === 'groq') text = data.choices?.[0]?.message?.content || '';
  else text = (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
  text = text.trim();
  if (!text) throw new Error('The AI sent back an empty answer. Try again.');
  return text;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' });
  if (!PROVIDER) return res.status(503).json({ error: 'No AI key yet. Add GEMINI_API_KEY (free) in Vercel, then redeploy.' });
  res.setHeader('Cache-Control', 'no-store');
  if (!sameSite(req)) { console.warn('[security] rewrite from another site', req.headers.origin || ''); return res.status(403).json({ error: 'This only works from the iwroteit site.' }); }
  if (limited('ip:' + clientIp(req), 10, 60_000) || limited('day:' + clientIp(req), 150, 86_400_000)) return res.status(429).json({ error: 'Slow down a little. Try again in a minute.' });
  if (process.env.APP_PASSWORD && !passwordOk(req.headers['x-app-password'])) {
    console.warn('[security] wrong app password');
    return res.status(401).json({ error: 'password' });
  }

  let b;
  try { b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {}); } catch { return res.status(400).json({ error: 'Bad request.' }); }
  const text = String(b.text || '').trim();
  if (!text) return res.status(400).json({ error: 'Paste some text first.' });
  if (text.length > MAX_TEXT) return res.status(400).json({ error: `That's a bit long. Keep it under ${MAX_TEXT.toLocaleString()} characters, or do it in parts.` });

  const profile = b.profile && typeof b.profile === 'object' ? b.profile : {};
  const kind = String(b.kind || 'writing').slice(0, 60);
  const who = `<profile>\n${profileText(profile)}\n</profile>\n${samplesText(profile)}`;

  try {
    if (b.mode === 'questions') {
      const out = await callAI(
        'You help a person make a piece of writing genuinely theirs. You ask short, friendly questions that pull out their own opinions, examples and experiences, so the rewrite can include them. Reply with JSON only.',
        `${who}\n\nThis is a ${kind}. Here is the draft:\n<draft>\n${text}\n</draft>\n\nAsk 3 short questions (under 20 words each) whose answers would let the rewrite sound personal and specific to this person: their own view on the main point, a real example or experience they could mention, and anything they'd want to stress or cut. Plain casual wording. Return exactly: {"questions":["...","...","..."]}`,
        600
      );
      const m = out.match(/\{[\s\S]*\}/);
      let qs = [];
      try { qs = JSON.parse(m ? m[0] : out).questions || []; } catch { qs = []; }
      return res.status(200).json({ questions: qs.slice(0, 4).map(q => String(q).slice(0, 200)) });
    }

    const answers = Array.isArray(b.answers) ? b.answers.slice(0, 6).filter(a => a && a.a && String(a.a).trim()) : [];
    const ans = answers.length
      ? `<their_answers>\n${answers.map(a => `Q: ${String(a.q).slice(0, 200)}\nA: ${String(a.a).slice(0, 1500)}`).join('\n\n')}\n</their_answers>`
      : '';
    const length = { same: 'Keep roughly the same length.', shorter: 'Make it about 25% shorter.', longer: 'Make it about 25% longer, using their answers rather than padding.' }[b.length] || 'Keep roughly the same length.';
    const tweak = b.tweak ? `\nAdjustment requested on the last version: ${String(b.tweak).slice(0, 300)}` : '';
    const lockNote = b.locked
      ? '\nThe draft contains locked markers like ⟦1⟧, ⟦2⟧. Each one stands for a citation, date or note the person wrote in brackets. Copy every marker exactly, once each, and keep it attached to the same claim or sentence it belongs to. Never remove, merge, renumber or invent markers.'
      : '';
    const base = b.previous ? `\n<last_version>\n${String(b.previous).slice(0, MAX_TEXT)}\n</last_version>` : '';

    const out = await callAI(
      `${RULES}\n\n${who}`,
      `This is a ${kind}. ${length}${tweak}${lockNote}\n<original>\n${text}\n</original>${base}\n${ans}\n\nReturn only the rewritten text, no title or notes.`
    );
    return res.status(200).json({ text: out });
  } catch (e) {
    const bad = [400, 401, 403].includes(e.status) && /key|auth|permission/i.test(e.message);
    console.error('[rewrite]', e.status || '', String(e.message).slice(0, 200));
    const busy = [429, 503].includes(e.status);
    return res.status(busy ? e.status : 500).json({ error: bad ? 'The AI service is not set up right. Try again later.' : busy ? e.message : 'Something went wrong. Try again.' });
  }
}
