const {randomUUID}=require('node:crypto')
const {labels}=require('./copy.cjs')
const {answer,words,visit}=require('./answers.cjs')
const langs=['te','en','hi']
const money=paise=>'₹'+(paise/100).toLocaleString('en-IN',{maximumFractionDigits:2})
const time=t=>String(+t.slice(0,2)%12||12).padStart(2,'0')+t.slice(2)+(+t.slice(0,2)<12?' AM':' PM')
const join=(...parts)=>parts.filter(Boolean).join('\n\n')
const number=(i,v)=>'*'+(i+1)+'*  '+v
const list=values=>values.map((v,i)=>number(i,v)).join('\n')
const pretty=v=>v.replace(/-/g,' ').replace(/\b[a-z]/g,c=>c.toUpperCase())
const valid=(v,n)=>v.length<=n && !/[<>\x00-\x1f]/.test(v)
const localDay=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Kolkata'}).format(new Date())
const formatDay=(day,lang)=>new Date(day).toLocaleDateString(lang+'-IN',{weekday:'short',day:'numeric',month:'short',year:'numeric',timeZone:'UTC'})
const digits='౦౧౨౩౪౫౬౭౮౯०१२३४५६७८९'
const greeting=/^(hi|hey|hai|hello|namaste|namaskaram|govinda|temple|హాయ్|నమస్తే|నమస్కారం|नमस्ते|हाय)[!. 🙏]*$/u
const languages=['తెలుగు','English','हिंदी']
const matches=[
  /\b(timing[s]?|opening|hours|darshan|open|close[ds]?)\b|సమయ|దర్శన|समय|दर्शन|खुल/,
  /\b(poojas?|pujas?|sevas?|prices?|fees?)\b|పూజలు|ధర|पूजा|शुल्क/,
  /\b(poojaris?|pujaris?|priests?|home visits?)\b|పూజారి|पुजारी/,
  /\b(contact|address|location|phone|office|help|support|human)\b|చిరునామా|సంప్రద|पता|संपर्क|मदद/
]
function intent(cmd) {
  for(const i of [3,2,1,0]) if(matches[i].test(cmd)) return String(i+1)
}
const question=v=>/[?？]|^(who|what|why|when|where|how|which|can|could|will|do|does|is|are|please|i need|i want)\b|ఎలా|ఎప్పుడు|ఎక్కడ|ఏమి|ఎంత|क्या|कैसे|कब|कहाँ|कितना/.test(v)

async function respond(state,input,api,phone,classify) {
  input=input.trim().replace(/[౦-౯०-९]/g,c=>digits.indexOf(c)%10).replace(/[\uFE0F\u20E3]/g,'')
  let cmd=input.toLowerCase()
  const s=state?.version===2?structuredClone(state):{step:'menu',lang:state?.lang??1}
  const say=k=>labels[k][s.lang]
  const enabledLanguages=async()=>{
    const value=await api.get('/profile')
    const configured=value.profile?.languages||langs
    const result=langs.filter(code=>configured.includes(code))
    return result.length?result:langs
  }
  const start=async()=>{
    const available=await enabledLanguages()
    const names={te:'తెలుగు',en:'English',hi:'हिंदी'}
    const defaultLang=available.includes('en')?'en':available[0]
    const options=available.map((code,i)=>'*'+(i+1)+'*  '+names[code]).join('\n')
    return {state:{version:2,step:'language',lang:langs.indexOf(defaultLang)},
      reply:['🪷 *ఓం నమో వేంకటేశాయ* 🙏','*Sri Venkateshwara Temple*','','మీ భాషను ఎంచుకోండి','Choose your language • अपनी भाषा चुनें','',options,'',`💬 Reply with *1* to *${available.length}*.`].join('\n')}
  }
  if(greeting.test(cmd)||cmd==='language'||cmd==='l') return start()
  const named=s.step==='item'?s.options.findIndex(v=>[v.name?.toLowerCase(),v.code].includes(cmd)):
    s.step==='service'?s.services.findIndex(v=>[v.name.toLowerCase(),v.code].includes(cmd)):
    ['area','payment'].includes(s.step)?s.options.findIndex(v=>v===cmd||pretty(v).toLowerCase()===cmd): -1
  let route=named>=0?null:intent(cmd)
  const inquiry=named<0 && (question(cmd)||words.test(cmd)||visit.test(cmd)||/\p{L}.*\s+.*\p{L}/u.test(cmd))
  if(!state && !route && cmd!=='menu' && cmd!=='staff' && !inquiry) return {}
  if(['stop','exit','cancel','0'].includes(cmd)) return {state:null,reply:'🙏 '+say('bye')}
  if(cmd==='staff') return {state:{version:2,step:'paused',lang:s.lang},reply:'💬 '+say('paused')}
  if(s.step==='paused' && cmd!=='menu') return {}
  const index=named>=0?named:/^[1-9]\d?$/.test(cmd)?Number(cmd)-1:-1
  if(s.step==='language'){
    const available=await enabledLanguages()
    const aliases={telugu:'te',తెలుగు:'te',english:'en',हिंदी:'hi',hindi:'hi',te:'te',en:'en',hi:'hi'}
    const selectedCode=/^[1-9]\d?$/.test(cmd)?available[Number(cmd)-1]:aliases[cmd]
    if(selectedCode&&available.includes(selectedCode)){s.lang=langs.indexOf(selectedCode);cmd='menu'}
    else if(!route && !inquiry && cmd!=='menu'){
      const first=await start()
      return {...first,reply:join('⚠️ '+say('invalid'),first.reply)}
    }
  }
  if(inquiry && /[\u0c00-\u0c7f]/.test(cmd))s.lang=0
  if(inquiry && /[\u0900-\u097f]/.test(cmd))s.lang=2
  const lang=langs[s.lang]
  const today=localDay()
  const tomorrow=new Date(Date.parse(today)+86400000).toISOString().slice(0,10)
  const nav='↩️ *B* '+say('back')+'   ·   *M* '+say('menu')+'   ·   *0* '+say('exit')
  const menu=note=>{
    const body=join(note||'🙏 *'+say('temple')+'*\n'+say('greeting'),
      '*'+say('menu')+'*\n'+list(['🕰️ '+say('timings'),'🪔 '+say('pooja'),'🏠 '+say('poojari'),'☎️ '+say('contact')]),
      say('pick')+'\n*L* '+say('language')+'   ·   *0* '+say('exit'))
    return {state:{version:2,lang:s.lang,step:'menu'},reply:body}
  }
  if(['m','menu','మెనూ','मेन्यू'].includes(cmd)) return menu()
  const render=frame=>({state:frame,reply:join(frame.prompt,nav)})
  const invalid=async(reason=say('invalid'))=>{
    const last=s.prompt?render(s):s.step==='language'?await start():menu()
    return {...last,reply:join('⚠️ '+reason,last.reply)}
  }
  if(['back','b','వెనక్కి','पीछे'].includes(cmd)){
    const previous=s.trail?.pop()
    return previous?render({...previous,trail:s.trail}):menu()
  }
  const snapshot=structuredClone(s)
  delete snapshot.trail
  const next=(step,prompt,remember=true)=>{
    if(remember && snapshot.prompt) s.trail=[...(s.trail||[]),snapshot].slice(-9)
    s.step=step
    s.prompt=prompt
    s.version=2
    return render(s)
  }
  const profile=()=>api.get('/profile?lang='+lang+'&date='+today)
  const office=async()=>{
    const p=await profile()
    return join('☎️ *'+say('contact')+'*',p.address&&'📍 '+p.address,p.phone&&'📞 '+p.phone,say('pause'))
  }
  const freeText=['name','address'].includes(s.step)
  if(inquiry && (!freeText||question(cmd)) && !['menu','m'].includes(cmd) && !/^\d/.test(cmd)){
    const response=await answer({cmd,api,lang,say,money,time,today,tomorrow,formatDay,office})
    if(response) return s.prompt ? {state:s,reply:join(response,s.prompt,nav)} : menu(response)
    if(!route && classify && !freeText && cmd.length>6) route=await classify(cmd)
  }
  if(route==='4' && !freeText && s.step!=='menu' && s.step!=='language'){
    return {state:s,reply:join(await office(),s.prompt,nav)}
  }
  if(route && (!freeText || question(cmd))){
    cmd=route
    s.step='menu'
    s.trail=[]
  } else if(question(cmd)||(!freeText && /\p{L}.*\s+.*\p{L}/u.test(cmd) && !['date','start','service','area','item','payment'].includes(s.step))){
    return {state:{...s,version:2},reply:join('🙏 '+say('help'),await office(),s.prompt||null,'*M* '+say('menu'))}
  }
  const d=s.details
  const home=d?.kind==='poojari'
  const cost=v=>'*'+money(v.pricePaise)+'*'+(v.durationMinutes?'  ·  '+v.durationMinutes+' '+say('duration'):'')
  const choose=(step,values,title,display=values)=>{
    s.options=values
    return next(step,join(title,list(display),say('pick')))
  }
  const askDate=(note,remember=true)=>next('date',join(note,'📅 *'+say('date')+'*',
    list([say('today')+' · '+formatDay(today,lang),say('tomorrow')+' · '+formatDay(tomorrow,lang)]),
    say('otherDate')+' · *DD-MM-YYYY*'),remember)
  const confirm=()=>next('confirm',join('📋 *'+say('review')+'*',
    [s.title,s.serviceName,'📅 '+formatDay(d.date,lang)+' · '+time(d.start),'👤 '+d.name,'📱 '+d.phone,
      d.address&&'📍 '+pretty(d.area)+' · '+d.address,'💳 *'+money(s.price)+'* · '+say(d.payment)].filter(Boolean).join('\n'),say('yes')))
  switch(s.step){
    case 'menu': {
      if(cmd==='4') return menu(await office())
      if(cmd==='1'){
        const p=await profile()
        const hours=p.hours.map(h=>'• '+say(h.open<'12:00'?'morning':'evening')+'  *'+time(h.open)+' – '+time(h.close)+'*').join('\n')
        return menu(join('🛕 *'+p.name+'*','📅 '+formatDay(today,lang)+' · IST',
          p.holiday?'🔒 '+say('closed')+' · '+p.holiday:hours||(p.status==='closed'?say('closed'):say('none'))))
      }
      if(!['2','3'].includes(cmd)) return invalid()
      s.details={kind:cmd==='2'?'pooja':'poojari'}
      s.cursor=''
      break
    }
    case 'item': {
      if(cmd==='next'&&s.cursor) break
      const entry=s.options[index]
      if(!entry) return invalid()
      d.code=entry.code
      if(home){
        const p=await api.get('/poojaris/'+d.code)
        s.title=p.name
        s.areas=p.areas
        s.payments=p.payments
        s.services=p.services
        return choose('service',p.services.map(v=>v.code),'🙏 *'+p.name+'*\n'+say('service'),
          p.services.map(v=>v.name+' · '+cost(v)))
      }
      const p=await api.get('/poojas/'+d.code+'?lang='+lang)
      s.title=p.name
      d.payment='online'
      const days=new Map()
      for(const slot of p.schedule||[]){
        const values=days.get(slot.day)||[]
        days.set(slot.day,[...values,time(slot.start)])
      }
      const hours=days.size===7&&new Set([...days.values()].map(v=>v.join())).size===1?
        say('daily')+' · '+days.get(1).join(', '):
        [...days].map(([day,times])=>new Date(Date.UTC(2024,0,day)).toLocaleDateString(lang+'-IN',{weekday:'short',timeZone:'UTC'})+' · '+times.join(', ')).join('\n')
      return askDate(join('🪔 *'+p.name+'*\n'+cost(p),p.description,
        p.materials?.length?'🌸 '+say('materials')+' · '+p.materials.join(', '):'',
        hours&&'🕰️ '+hours))
    }
    case 'service': {
      const service=s.services[index]
      if(!service) return invalid()
      d.service=service.code
      s.serviceName=service.name
      return choose('area',s.areas,'🪔 *'+service.name+'* · '+cost(service)+'\n📍 '+say('area'),s.areas.map(pretty))
    }
    case 'area': {
      if(!s.options[index]) return invalid()
      d.area=s.options[index]
      const modes=s.payments.filter(m=>m==='offline'||api.online)
      if(!modes.length) return menu(join(say('disabled'),await office()))
      return choose('payment',modes,'💳 *'+say('payment')+'*',modes.map(say))
    }
    case 'payment':
      if(!s.options[index]) return invalid()
      d.payment=s.options[index]
      return askDate('🏠 *'+s.title+'* · '+s.serviceName)
    case 'date': {
      const day=['1','today','నేడు','आज'].includes(cmd)?today:['2','tomorrow','రేపు','कल'].includes(cmd)?tomorrow:
        input.replace(/^(\d\d)[\/-](\d\d)[\/-](\d{4})$/,'$3-$2-$1')
      if(!/^\d{4}-\d\d-\d\d$/.test(day)||day<today||!Number.isFinite(Date.parse(day))||
        !new Date(day).toISOString().startsWith(day))return invalid(say('badDate'))
      d.date=day
      const p=await api.get(home?'/poojaris/'+d.code+'?service='+d.service+'&date='+day:
        '/poojas/'+d.code+'?lang='+lang+'&date='+day)
      const selected=home?p.services[0]:p
      const now=Date.now()
      const future=v=>Date.parse(day+'T'+v+':00+05:30')>now
      s.times=home?[]:p.starts.filter(future)
      const times=home?selected.windows.filter(w=>future(w.end)).map(w=>time(w.start)+' – '+time(w.end)).join('\n'):list(s.times.map(time))
      if(!times) return askDate(say('unavailable'),false)
      return next('start',join('📅 *'+formatDay(day,lang)+'* · '+cost(selected),'🕰️ '+say('start')+' · IST\n'+times,
        home?say('timeHint')+' · *HH:MM* (09:30)':say('pick')+' / HH:MM'))
    }
    case 'start': {
      const start=s.times[index]||input
      if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(start)||(!home&&!s.times.includes(start)))return invalid()
      d.start=start
      const quote=await api.quote(d)
      if(!quote)return askDate(say('unavailable'),false)
      const summary='🪔 *'+(s.serviceName||s.title)+'* · '+cost(quote)+'\n📅 '+formatDay(d.date,lang)+' · '+time(start)
      if(!api.booking||(d.payment==='online'&&!api.online))
        return menu(join(summary,'ℹ️ '+say('disabled'),await office()))
      s.price=quote.pricePaise
      s.requestId=randomUUID()
      return next('name',join(summary,'👤 '+say('name')))
    }
    case 'name':
      if(!valid(input,150)||!input.match(/\p{L}/u))return invalid()
      d.name=input
      if(!phone)return next('phone','📱 '+say('phone')+' (+91…)')
      d.phone=phone
      return home?next('address','📍 '+say('address')):confirm()
    case 'phone':
      if(!/^\+[1-9]\d{7,14}$/.test(input))return invalid()
      d.phone=input
      return home?next('address','📍 '+say('address')):confirm()
    case 'address':
      if(!valid(input,400)||!input.match(/\p{L}/u))return invalid()
      d.address=input
      return confirm()
    case 'confirm': {
      if(!['yes','అవును','हाँ'].includes(cmd))return invalid()
      if(!api.booking||(d.payment==='online'&&!api.online))return menu(join(say('disabled'),await office()))
      const result=await api.book({requestId:s.requestId,details:d})
      if(!result)return menu(say('unavailable'))
      const status={requested:'requested',confirmed:'confirmed',payment_pending:'pending'}[result.status]
      return menu(join(status?'*'+say(status)+'*':say('help'),'ID · '+result.id+'\n'+money(result.pricePaise)))
    }
    default:return menu()
  }
  const priests=s.details.kind==='poojari'
  const kind=s.details.kind
  const page=await api.get((priests?'/poojaris?':'/poojas?lang='+lang)+(s.cursor?'&after='+s.cursor:''))
  if(!page.items.length)return menu(join(say('none'),await office()))
  const lines=[]
  for(const v of page.items){
    const head=number(lines.length,'*'+v.name+'*')
    const services=v.services||[]
    const card=priests?[head,
      ...services.slice(0,6).map(x=>'    • '+x.name+' · '+cost(x)),
      services.length>6?'    +'+(services.length-6)+' '+say('next'):'',
      v.areas?.length?'    📍 '+v.areas.slice(0,4).map(pretty).join(', '):'',
      v.languages?.length?'    💬 '+v.languages.map(l=>languages[langs.indexOf(l)]||l).join(' · '):''
    ].filter(Boolean).join('\n'):head+'\n    '+cost(v)
    if(lines.length && lines.join('\n\n').length+card.length>3000)break
    lines.push(card)
  }
  s.options=page.items.slice(0,lines.length).map(v=>({code:v.code,name:v.name}))
  s.cursor=lines.length<page.items.length?s.options.at(-1).code:page.next
  return next('item',join((priests?'🏠 ':'🪔 ')+'*'+say(kind)+'*',lines.join('\n\n'),
    say(priests?'pickPriest':'pickPooja'),s.cursor?'*NEXT*  '+say('next'):''))
}

async function dialog(state,input,api,phone,classify){
  try {return await respond(state,input,api,phone,classify)}
  catch {
    const lang=state?.lang??1
    return {state,reply:join('🙏 '+labels.issue[lang],labels.retry[lang],labels.help[lang],'*M* '+labels.menu[lang]+' · *STAFF* '+labels.contact[lang])}
  }
}
module.exports={dialog}
