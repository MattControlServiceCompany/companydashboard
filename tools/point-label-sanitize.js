// label sanitizer used by emit-table: no equipment tags, instance codes or client words in a label; no doubled words
// client words: private JSON array outside the repo (env CH_SANITIZE_WORDS, else the reference folder of the context root); a missing file stops the tool
const fs=require('fs'),path=require('path'),os=require('os');
const WORDS_FILE=process.env.CH_SANITIZE_WORDS||path.join(process.env.CH_CONTEXT_DIR||path.join(os.homedir(),'AI','_context'),'reference','2026-12-09-point-label-sanitize-words.json');
if(!fs.existsSync(WORDS_FILE))throw new Error('point-label-sanitize: client word list not found: '+WORDS_FILE+' (set CH_SANITIZE_WORDS to a JSON array of words)');
const CLIENT=new RegExp('^('+JSON.parse(fs.readFileSync(WORDS_FILE,'utf8')).join('|')+')$','i');
const KEEP=/^(co2|no2|n2|o2|so2|nh3|h2o|h2|pm2\.5|pm10|pm1|24v|r410a|10k|bacnet|mcs|m2|ch4|c3h8|voc)$/i;
module.exports=function(label,category){
  const words=label.split(' ').filter(Boolean);
  const kept=words.filter(w=>{const core=w.replace(/[()\/,]/g,'');if(!core)return true;if(CLIENT.test(core))return false;if(KEEP.test(core))return true;
    if(/[0-9]/.test(core)&&/[a-z]/i.test(core)&&!/^[0-9.]+%?$/.test(core))return false;   // tags like cd1, a2, 1a, dwbp-1b, efcp02
    if(/^[a-z]{1,6}-[0-9][0-9a-z]*$/i.test(core))return false;
    if(/^[0-9]+$/.test(core))return false;
    return true;});
  const out=[];kept.forEach(w=>{if(out.length&&out[out.length-1].toLowerCase()===w.toLowerCase())return;out.push(w);});
  let s=out.join(' ').replace(/\s+/g,' ').trim();
  if(s.length<3||!/[a-z]{3}/i.test(s))s=(category?category[0].toUpperCase()+category.slice(1):'Unnamed')+' Point';
  return s;
};
