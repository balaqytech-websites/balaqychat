'use strict';
const {supportUrl}=require('../assistant.cjs');
const MAX=75;
function validated(row){
  if(!row||typeof row.title!=='string'||!row.title.trim()||row.title.length>140||typeof row.keywords!=='string'||row.keywords.length>240||typeof row.text!=='string'||row.text.trim().length<20||row.text.length>4500||typeof row.approved!=='boolean')throw Error('invalid_source');
  return {title:row.title.trim(),url:supportUrl(row.url),keywords:row.keywords.trim(),text:row.text.trim(),approved:row.approved};
}
// Bundled sources are an approved versioned public corpus. A panel row with
// the same canonical URL overrides it, even when explicitly unapproved.
// A deleted override reverts to the bundle; use unapprove to suppress it.
function mergeSources(panel, bundled=require('./corpus.json').sources){
  if(!Array.isArray(panel)||panel.length>MAX||!Array.isArray(bundled)||bundled.length>MAX)throw Error('invalid_source_policy');
  const overrides=new Map();
  for(const raw of panel){const row=validated(raw);if(overrides.has(row.url))throw Error('duplicate_source');overrides.set(row.url,row);}
  const seen=new Set(), sources=[...overrides.values()].filter(s=>s.approved);
  for(const raw of bundled){const row=validated(raw);if(seen.has(row.url))throw Error('duplicate_source');seen.add(row.url);if(!overrides.has(row.url)&&row.approved)sources.push(row);}
  return sources.slice(0,MAX);
}
module.exports={mergeSources};
