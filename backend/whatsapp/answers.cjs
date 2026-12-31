// Only use published catalogue values. No booking or payment writes here.
const normalize=v=>v.toLowerCase().replace(/[^\p{L}\p{M}0-9]+/gu,' ').trim()
const aliases={
  archana:['archana','archna','అర్చన','अर्चना'],
  abhishekam:['abhishek','abhishekam','అభిషేక','अभिषेक'],
  kalyanotsavam:['kalyanam','kalyanotsavam','కల్యాణ','कल्याण'],
  'satyanarayana-vratham':['satyanarayana','satyanarayan','సత్యనారాయణ','सत्यनारायण'],
  sahasranama:['sahasranama','సహస్రనామ','सहस्रनाम'],
  gruhapravesam:['housewarming','house warming','griha pravesh','గృహప్రవేశ','गृह प्रवेश'],
  'ganapathi-homam':['ganapathi homam','ganapati homam','గణపతి హోమం','गणपति होम'],
  'bhoomi-pooja':['bhoomi','bhumi','భూమి','भूमि']
}
function matches(q,item){
  return [item.name,item.code,...(aliases[item.code]||[])].some(v=>v && q.includes(normalize(v)))
}
const words=/archana|archna|abhishek|kalyan|satyanarayan|sahasranama|puja|pooja|priest|homam|wedding|ritual|house ?warming|gruhapraves|griha pravesh|charge|fee|cost|seva|price|అర్చన|అభిషేక|పూజ|ధర|कल्याण|अर्चना|अभिषेक|पूजा|शुल्क/
const visit=/home|house|priest|pujari|poojari|homam|gruhapraves|griha|bhoomi|namakarana|ఇంటి|పూజారి|గృహప్రవేశ|घर|पुजारी/
const uncertain=/parking|prasada|refund|donat|dress code|wheelchair|accommodation|dress|laddu|queue|ticket|wait time|ప్రసాద|పార్కింగ్|प्रसाद|पार्किंग/
async function answer({cmd,api,lang,say,money,time,today,tomorrow,formatDay,office}) {
  const q=normalize(cmd)
  const fallback=async()=>say('help')+'\n\n'+await office()
  if(uncertain.test(q)) return fallback()
  const explicit=cmd.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0]
  const next=/tomorrow|రేపు|రేపటి|कल/.test(q)
  const day=explicit||(next?tomorrow:today)
  if(explicit && (!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day))return say('badDate')
  if(!explicit && /\b(mon|tues?|wed|thu|thur|thurs|fri|sat|sun)(day)?\b|weekend|next week|\d+[-/]\d+|yesterday/.test(cmd))return fallback()
  const label='📅 '+formatDay(day,lang)+' · IST'
  if(visit.test(q)){
    const page=await api.get('/poojaris?date='+day)
    const rows=page.items.flatMap(p=>p.services.map(v=>({p,v})))
    const specific=rows.filter(({p,v})=>matches(q,v)||q.includes(normalize(p.name)))
    const options=specific.length?specific:rows
    const area=rows.flatMap(({p})=>p.areas).find(a=>q.includes(normalize(a)))
    const spoken=['telugu','english','hindi'].find(l=>q.includes(l))
    const filtered=options.filter(({p})=>(!area||p.areas.includes(area))&&
      (!spoken||p.languages.includes({telugu:'te',english:'en',hindi:'hi'}[spoken])))
    if(!filtered.length)return fallback()
    return [label,...filtered.slice(0,8).map(({p,v})=>
      '🙏 *'+p.name+'*\n'+v.name+' · *'+money(v.pricePaise)+'* · '+v.durationMinutes+' '+say('duration')+
      '\n'+(v.windows?.map(w=>time(w.start)+' – '+time(w.end)).join(', ')||say('unavailable'))),
      say('help')+' · *STAFF*'].join('\n\n')
  }
  if(words.test(q)){
    const page=await api.get('/poojas?lang='+lang+'&date='+day)
    const choices=page.items.filter(v=>matches(q,v)).sort((a,b)=>b.name.length-a.name.length)
    const v=choices[0]
    if(!v)return null
    return ['🪔 *'+v.name+'* · *'+money(v.pricePaise)+'*',label,
      '⏳ '+v.durationMinutes+' '+say('duration'),
      '🕰️ '+(v.starts.map(time).join(', ')||say('unavailable')),
      v.materials?.length?'🌸 '+say('materials')+' · '+v.materials.join(', '):'',v.description].filter(Boolean).join('\n')
  }
  if(/timing|hours|open|clos|darshan|visit|late|early|time|temple today|దర్శన|ఎప్పుడు|సమయ|समय|खुल|बंद|दर्शन/.test(q)){
    const p=await api.get('/profile?lang='+lang+'&date='+day)
    if(!p.hours.length)return [label,p.holiday|| (p.status==='closed'?say('closed'):say('none'))].join('\n')
    const now=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit'}).format(new Date())
    const open=p.hours.some(h=>h.open<=now&&now<h.close)
    const status=day===today&&/\bnow\b|ఇప్పుడు|अभी/.test(q)?
      (open?'🟢 '+({te:'ఇప్పుడు తెరిచి ఉంది',hi:'अभी खुला है',en:'Open now'}[lang]):'🔴 '+say('closed')):''
    return [label,status,...p.hours.map(h=>'🕰️ *'+time(h.open)+' – '+time(h.close)+'*')].filter(Boolean).join('\n')
  }
  return null
}
module.exports={answer,words,visit}
