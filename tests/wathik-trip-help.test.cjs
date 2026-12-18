'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const {compile, normalize} = require('../faq-match.cjs');
const {journeyRules, journeySelect} = require('../wathik-journey.cjs');
const bundled = require('../wathik-trip-help.json');
const seed = require('../faq-wathik.json');
const source = r => r.answer.split('\n').at(-1).replace('الشرح: ', '');
const select = rules => {
  const match=compile(journeyRules(rules),normalize);
  return text=>journeySelect(text,v=>match(v,true));
};

test('all trip and parcel FAQ phrasings select a local reply with the documented guide',()=>{
  const choose=select(seed);
  assert.equal(bundled.length,18);
  for(const row of bundled){
    const url=source(row);
    assert.match(url,/^https:\/\/wathik\.com\/help\/road-trips\/[a-z-]+$/);
    assert.ok(row.answer.length<1800);
    for (const text of [row.keyword,row.question,...row.aliases]){
      const result=choose(text);
      assert.equal(result.kind,'saved',text);
      assert.ok(result.text.includes(url),text);
      assert.equal(result.candidates,undefined,text);
    }
  }
});

test('configured wording and reply text remain authoritative without mutating live rules',()=>{
  const panel=[{keyword:'تتبّع طرد',question:'كيف أتابع الشحنة؟',aliases:['استعلام الشحنة'],answer:'رد الفريق المحفوظ'}];
  const prior=JSON.stringify(panel);
  const choose=select(panel);
  assert.equal(choose('استعلام الشحنة').text,panel[0].answer);
  assert.equal(choose('السلام عليكم كيف أتتبع الطرد').text,panel[0].answer);
  assert.equal(JSON.stringify(panel),prior);
});

test('parcel help stays separate from trip finance, demos, and subscription quotes',()=>{
  const choose=select([]);
  assert.match(choose('أنا أجرب الديمو وكيف أسجل طرد؟').text,/manage-trip-parcels/);
  assert.match(choose('أبغى فاتورة لحجز موجود').text,/invoice-existing-road-booking/);
  assert.match(choose('كيف أطلع ربح الرحلة').text,/read-road-trip-profitability/);
  assert.match(choose('الفرق بين أجرة الشحن وتكلفة الطرد').text,/لا ينشئ سند صرف/);
  assert.match(choose('كم الاشتراك؟').text,/كم فرع/);
  assert.match(choose('أبغى ديمو').text,/عرض وثيق/);
});
