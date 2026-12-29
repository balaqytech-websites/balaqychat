'use strict';
const {safeText}=require('../agent-v2/conversation.cjs');
const {normalize}=require('../faq-match.cjs');
// Only narrowly recognized, standalone public help questions can bypass the
// conservative legacy credential mention gate. Additional free text, digits,
// URLs, name/contact fields or explicit credentials still fail closed.
function safeTextV3(text){
  if(typeof text!=='string')return '';
  if(text.length<=120&&!/[\p{N}:=@/]/u.test(text)){
    const n=normalize(text);
    if(/^(?:(?:نسيت|فقدت) كلمه (?:المرور|السر)|كيف (?:اغير|استعيد|استرجع|اعيد ضبط|اعدل) كلمه (?:المرور|السر)|(?:ما يوصلني|لم يصلني|ما وصلني) رمز التحقق|(?:i forgot (?:my )?password|how (?:do i|can i) reset (?:my )?password|password reset))(?: في وثيق| لو سمحت)?$/u.test(n))return text.trim();
  }
  return safeText(text);
}
module.exports={safeTextV3};
