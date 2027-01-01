'use strict';

function textOf(message) {
  const value = message?.text;
  if (typeof value === 'string') return value;
  return Array.isArray(value)
    ? value.map(part => (typeof part === 'string' ? part : String(part?.text || ''))).join('')
    : '';
}

function parseChat(raw, cutoff) {
  if (!Array.isArray(raw?.messages)) throw new Error('Expected Telegram JSON export');

  const end = Date.parse(cutoff),
    byId = new Map(),
    people = new Map();
  const messages = raw.messages.filter(
    m => m.type === 'message' && m.date_unixtime && Number(m.date_unixtime) * 1000 <= end
  );

  for (const m of messages) {
    if (!Number.isSafeInteger(m.id) || byId.has(m.id)) throw new Error('Missing/duplicate message id');
    byId.set(m.id, m);
    if (m.from) people.set(m.from, (people.get(m.from) || 0) + 1);
  }

  return {
    byId,
    metrics: {
      messages: messages.length,
      texts: messages.filter(m => textOf(m)).length,
      polls: messages.filter(m => m.poll).length,
      sip: messages.filter(m => textOf(m).toLowerCase().includes('сип')).length,
      professor: messages.filter(m => textOf(m).toLowerCase().includes('профессор')).length,
      chatLeaders: [...people.entries()]
        .map(([label, value]) => ({ label, value }))
        .sort((a, b) => b.value - a.value),
      first: messages[0]?.date || null,
      last: messages.at(-1)?.date || null,
    },
  };
}

function quote(chat, spec) {
  const m = chat.byId.get(spec.id);
  if (!m || !m.from || !textOf(m)) throw new Error('Missing quote ' + spec.id);

  const source = textOf(m);
  const text = spec.excerpt || source;
  if (typeof text !== 'string' || !source.includes(text))
    throw new Error('Quote excerpt does not match message ' + spec.id);

  return { text, author: m.from, date: m.date, excerpt: text !== source };
}

function pollById(chat, id) {
  const m = chat.byId.get(id),
    poll = m?.poll;
  if (!poll) throw new Error('Missing poll ' + id);

  return {
    question: textOf({ text: poll.question }),
    date: m.date,
    author: m.from || '',
    answers: (poll.answers || []).map(a => ({
      text: textOf({ text: a.text }),
      voters: a.voters ?? a.voters_count ?? null,
    })),
    total: poll.total_voters ?? null,
  };
}

function invitation(chat, spec) {
  const m = chat.byId.get(spec.id);
  if (!m || !textOf(m)) throw new Error('Missing invitation ' + spec.id);

  const poll = spec.pollId ? pollById(chat, spec.pollId) : null;
  if (spec.photoId && !chat.byId.get(spec.photoId)?.photo)
    throw new Error('Missing photo reference ' + spec.photoId);

  return {
    title: String(spec.title),
    date: m.date,
    text: textOf(m),
    image: spec.image || null,
    photoPending: Boolean(spec.photoId && !spec.image),
    poll,
  };
}

module.exports = { textOf, parseChat, quote, invitation, pollById };
