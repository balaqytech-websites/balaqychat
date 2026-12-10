/* No network, model, customer messaging, or generated product claims. */
(function (root) {
  'use strict';
  const fallback = () => ({ status: 'handoff', text: 'ما لقيت جوابًا واضحًا في محتوى وثيق المعتمد. الأفضل يحوَّل هذا السؤال للفريق.' });
  function normalize(value) {
    return String(value ?? '').normalize('NFKC').toLowerCase()
      .replace(/[\u0610-\u061a\u0640\u064b-\u065f\u0670\u06d6-\u06ed]/gu, '')
      .replace(/[أإآٱ]/gu, 'ا').replace(/ى/gu, 'ي').replace(/ة/gu, 'ه')
      .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/gu, ' ');
  }
  const stop = new Set('هل كيف ما ماذا وش ايش من عن في على هل يمكن ممكن لي لدي عندي هو هي هذا هذه مع انا اريد ابغي اشتي وثيق نظام تطبيق برنامج منصه فضلا شكرا كيفيه يدعم متاح يوجد تفعيل اريد'.split(' '));
  const pricing = new Set('سعر اسعار تكلفه اشتراك خصم تخفيض مجاني سعره عروض عموله رسوم نسبه عرض'.split(' '));
  const words = (value) => [...new Set(normalize(value).split(' ').map((word) => word.length > 4 && (word.startsWith('ال') || word.startsWith('لل')) ? word.slice(2) : word)
    .filter((word) => word && !stop.has(word)))];
  function sourceUrl(raw) {
    try {
      const url = new URL(String(raw).trim());
      // The prototype accepts article links, but never downloads or fetches them.
      if (url.protocol === 'https:' && ['wathik.com', 'www.wathik.com'].includes(url.hostname)
          && !url.username && !url.password && !url.port) return url.href;
    } catch {}
    return null;
  }
  function clean(raw) {
    if (!raw || typeof raw !== 'object' || !['faq', 'article'].includes(raw.kind)) return null;
    const id = typeof raw.id === 'string' ? raw.id : '';
    const title = typeof raw.title === 'string' ? raw.title.trim() : '';
    const body = typeof raw.body === 'string' ? raw.body.trim() : '';
    const url = sourceUrl(raw.url);
    return id && title && title.length <= 180 && body && body.length <= 18000 && url
      ? {id, kind: raw.kind, title, body, url} : null;
  }
  function answer(input, entries) {
    const normalized = normalize(input);
    const query = words(input);
    if (!normalized || !query.length || !Array.isArray(entries)) return fallback();
    const matches = [];
    for (const raw of entries) {
      const entry = clean(raw);
      if (!entry) continue;
      const titleWords = new Set(words(entry.title));
      const passages = entry.kind === 'faq' ? [entry.body] : entry.body.split(/\n\s*\n|\n(?=\S)/u);
      for (const passage of passages) {
        const text = passage.trim();
        if (!text || text.length > 1800) continue;
        const passageWords = new Set(words(text));
        const exact = normalized === normalize(entry.title);
        const topicCoverage = query.filter((term) => titleWords.has(term)).length;
        if (query.some((term) => pricing.has(term) && !passageWords.has(term))) continue;
        if (entry.kind === 'faq' && !exact && (query.length < 2 || topicCoverage !== query.length || titleWords.size !== query.length)) continue;
        if (entry.kind === 'article' && (!query.every((term) => passageWords.has(term)) || (!exact && (query.length < 2 || topicCoverage < 1)))) continue;
        matches.push({entry, text, rank: (exact ? 100 : 0) + topicCoverage * 3 + (entry.kind === 'faq' ? 1 : 0)});
      }
    }
    matches.sort((a,b) => b.rank - a.rank);
    const first = matches[0];
    if (!first || matches.some((m) => m.rank === first.rank && m.text !== first.text)
      || (query.some((x) => pricing.has(x)) && matches.some((m) => m.text !== first.text))) return fallback();
    return { status: 'answer', text: first.text, title: first.entry.title, url: first.entry.url };
  }
  const api = { normalize, clean, answer, sourceUrl };
  if (typeof module !== 'undefined') module.exports = api;
  else root.BalaqyKnowledge = api;
})(globalThis);
