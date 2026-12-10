const test = require('node:test');
const assert = require('node:assert/strict');
const {answer, clean, sourceUrl} = require('../knowledge.js');
const faq = {id:'1',kind:'faq',title:'كيف أطلب نسخة تجريبية؟',body:'هذا جواب اختباري من المحتوى المنشور فقط.',url:'https://wathik.com/faq'};
const article = {id:'2',kind:'article',title:'التسوية اليومية للصندوق',body:'التسوية اليومية تساعد على مراجعة رصيد الصندوق.\n\nفقرة تجريبية أخرى غير مرتبطة.',url:'https://wathik.com/blog/demo'};
test('exact FAQ answer is verbatim and has provenance', () => {
  assert.deepEqual(answer('كَيْف اطلب نسخة تجريبية؟',[faq]),{status:'answer',text:faq.body,title:faq.title,url:faq.url});
});
test('article returns supported paragraph, never an invented summary', () => {
  assert.equal(answer('ما هي التسوية اليومية للصندوق؟',[article]).text,'التسوية اليومية تساعد على مراجعة رصيد الصندوق.');
});
test('unknown features, absent pricing and ambiguous answers require handoff', () => {
  for (const q of ['هل يوجد مخزون متعدد؟','هل النسخة التجريبية مجانية؟','كم السعر؟','هل فيه خصم؟','هل يمكن؟']) {
    assert.equal(answer(q,[faq,article]).status,'handoff');
  }
  assert.equal(answer(faq.title,[faq,{...faq,id:'x',body:'جواب مختلف'}]).status,'handoff');
  assert.equal(answer(faq.title,[]).status,'handoff');
});
test('only explicit pricing from the matched source is returned', () => {
  const price = {...faq,title:'كم سعر اشتراك وثيق؟',body:'سعر اشتراك وثيق: قيمة اختبارية وليست عرضًا حقيقيًا.'};
  assert.equal(answer(price.title,[price]).text,price.body);
  assert.equal(answer('هل عندكم خصم اشتراك؟',[price]).status,'handoff');
});
test('only HTTPS links on the approved site and valid entries are accepted', () => {
  for (const value of ['javascript:alert(1)','https://wathik.com.example.com','https://wathik.com@evil.example','https://abc@wathik.com','https://wathik.com:8443','http://wathik.com/faq']) {
    assert.equal(sourceUrl(value),null);
  }
  assert.equal(clean({...faq,body:' '}),null);
  assert.equal(answer(faq.title,[{...faq,url:'https://evil.example'}]).status,'handoff');
});
