'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const corpus = require('./corpus.json');
const core = require('./core.json');

test('approved snapshot covers all 71 unique visible help articles in six categories', () => {
  assert.equal(corpus.version, 1);
  assert.equal(corpus.sources.length, 71);
  assert.equal(new Set(corpus.sources.map(s => s.url)).size, 71);
  const categories = new Set();
  for (const s of corpus.sources) {
    const u = new URL(s.url);
    assert.equal(u.origin, 'https://wathik.com');
    assert.ok(!u.search && !u.hash && !u.username && !u.password);
    assert.match(u.pathname, /^\/help\/(?:getting-started|sales|accounting|purchases-costs|reports-settings|road-trips)\/[a-z0-9-]+$/);
    categories.add(u.pathname.split('/')[2]);
    assert.equal(s.approved, true);
    assert.ok(s.title.length > 0 && s.title.length <= 140,s.url);
    assert.ok(s.keywords.length > 0 && s.keywords.length <= 240,s.url);
    assert.ok(s.text.length >= 40 && s.text.length <= 4500,s.url);
    assert.match(s.text,/مسار الوصول/);
    assert.match(s.text,/الخطوات/);
    assert.doesNotMatch(s.text,/<(?:script|img|figure)|اضغط للتكبير|https?:\/\/|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/iu);
    assert.doesNotMatch(s.text,/(?<!\w)\+?\d(?:[ .()-]?\d){6,}(?!\w)/u);
  }
  assert.equal(categories.size, 6);
});

test('six concise core records preserve public source URLs and quote-only policy', () => {
  assert.equal(core.version, 1);
  assert.deepEqual(core.evidence.map(e=>e.id),['core-intro','core-travel','core-road-trips','core-scope','core-pricing','core-demo']);
  assert.ok(core.evidence.reduce((n,e)=>n+e.text.length,0)<=3000);
  for(const e of core.evidence){
    assert.equal(new URL(e.url).origin,'https://wathik.com');
    assert.ok(e.title && e.text && e.intents.length);
    assert.ok(e.intents.every(i=>/^[a-z_]+$/.test(i)));
    if(e.id!=='core-pricing'){
      assert.doesNotMatch(e.text,/\+967770404902|wa\.me\/967770404902/);
    }
  }
  const pricing=core.evidence.find(e=>e.id==='core-pricing');
  assert.match(pricing.text,/لا ننشر أسعاراً ثابتة/);
  assert.match(pricing.text,/\+967770404902/);
  assert.match(pricing.text,/https:\/\/wa\.me\/967770404902/);
  assert.doesNotMatch(pricing.text,/\b\d{2,6}\s*(?:ريال|دولار|USD|YER|SAR)\b/u);
  assert.match(core.evidence.find(e=>e.id==='core-demo').text,/https:\/\/demo\.wathik\.com\/login/);
});
