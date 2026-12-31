const supported=['en','te','hi']
const languageOrder=['te','en','hi']
const dayCodes={MON:1,TUE:2,WED:3,THU:4,FRI:5,SAT:6,SUN:7}
const labels={
  en:{title:'🏛️ *Temple setup*',fields:['Temple name','Languages','Address','Timings','Holidays','Contact phone'],
    saved:'✅ Saved.',bad:'⚠️ That value is not valid. Please try again.',keep:'Send KEEP to leave it unchanged.',
    done:'Temple setup closed. Send TEMPLE anytime to edit these details.',back:'Send a number from 1 to 6, or 0 to close.',
    prompts:{name:'Send the temple name (up to 150 characters).',languages:'Send enabled languages as EN,TE,HI, separated by commas. Example: EN,TE.',address:'Send the temple address (up to 400 characters).',hours:'Send schedules like MON 06:00-11:00,17:00-20:00; TUE CLOSED. Use one day per entry. Send NONE to clear timings.',holidays:'Send holidays as YYYY-MM-DD Description, one per line. Send NONE to clear holidays.',phone:'Send the contact number in international format, like +919876543210. Send CLEAR to remove it.'}},
  te:{title:'🏛️ *ఆలయ వివరాల నిర్వహణ*',fields:['ఆలయ పేరు','భాషలు','చిరునామా','సమయాలు','సెలవులు','సంప్రదింపు ఫోన్'],
    saved:'✅ భద్రపరచబడింది.',bad:'⚠️ ఈ వివరాలు సరైనవి కావు. మళ్లీ పంపండి.',keep:'మార్చకుండా ఉంచడానికి KEEP పంపండి.',
    done:'ఆలయ వివరాల నిర్వహణ ముగిసింది. మార్చడానికి TEMPLE పంపండి.',back:'1 నుంచి 6 వరకు ఎంచుకోండి లేదా ముగించడానికి 0 పంపండి.',
    prompts:{name:'ఆలయ పేరు పంపండి (గరిష్ఠంగా 150 అక్షరాలు).',languages:'భాషలను EN,TE,HI రూపంలో కామాలతో పంపండి. ఉదాహరణ: EN,TE.',address:'ఆలయ చిరునామా పంపండి (గరిష్ఠంగా 400 అక్షరాలు).',hours:'సమయాలను ఇలా పంపండి: MON 06:00-11:00,17:00-20:00; TUE CLOSED. సమయాలు తొలగించడానికి NONE పంపండి.',holidays:'సెలవులను YYYY-MM-DD పేరు రూపంలో ఒక్కో లైనులో పంపండి. తొలగించడానికి NONE పంపండి.',phone:'అంతర్జాతీయ ఫోన్ నంబర్ పంపండి, ఉదా: +919876543210. తొలగించడానికి CLEAR పంపండి.'}},
  hi:{title:'🏛️ *मंदिर विवरण सेटअप*',fields:['मंदिर का नाम','भाषाएँ','पता','समय','छुट्टियाँ','संपर्क फोन'],
    saved:'✅ सेव हो गया।',bad:'⚠️ यह जानकारी सही नहीं है। कृपया फिर भेजें।',keep:'बिना बदलाव रखने के लिए KEEP भेजें.',
    done:'मंदिर सेटअप बंद हुआ। बदलाव के लिए कभी भी TEMPLE भेजें।',back:'1 से 6 चुनें या बंद करने के लिए 0 भेजें।',
    prompts:{name:'मंदिर का नाम भेजें (अधिकतम 150 अक्षर)।',languages:'भाषाएँ EN,TE,HI कोमा से अलग करके भेजें। उदाहरण: EN,HI.',address:'मंदिर का पता भेजें (अधिकतम 400 अक्षर)।',hours:'समय ऐसे भेजें: MON 06:00-11:00,17:00-20:00; TUE CLOSED. हटाने के लिए NONE भेजें।',holidays:'छुट्टियाँ YYYY-MM-DD नाम के रूप में, हर लाइन में एक भेजें। हटाने के लिए NONE भेजें।',phone:'अंतरराष्ट्रीय फोन नंबर भेजें, जैसे +919876543210. हटाने के लिए CLEAR भेजें.'}}
}
const langAt=value=>Number.isInteger(value)&&value>=0&&value<3?value:1
const safeText=(value,max)=>value.length>0&&value.length<=max&&!/[<>\x00-\x1f]/.test(value)
const copyProfile=value=>JSON.parse(JSON.stringify(value||{}))
function showHours(hours=[]){
  return hours.map(x=>`${Object.keys(dayCodes).find(k=>dayCodes[k]===x.day)} ${x.open}-${x.close}`).join('; ')
}
function showHolidays(items=[]){return items.map(x=>`${x.date} ${x.en}`).join('\n')}
function menu(profile,lang,notice=''){
  const c=labels[languageOrder[langAt(lang)]],p=profile||{},name=p.en?.name||'—'
  const values=[name,(p.languages||supported).map(x=>x.toUpperCase()).join(', '),p.en?.address||'—',showHours(p.hours)||'—',showHolidays(p.holidays)||'—',p.phone||'—']
  const lines=c.fields.map((x,i)=>`*${i+1}* ${x}: ${values[i]}`)
  return {state:{version:2,admin:true,step:'temple-menu',lang:langAt(lang)},reply:[notice,c.title,...lines.join('\n').split('\n'),c.back].filter(Boolean).join('\n')}
}
function parseHours(value){
  if(/^NONE$/i.test(value.trim()))return []
  const result=[],seen=new Set()
  for(const entry of value.split(/[;\n]+/).map(x=>x.trim()).filter(Boolean)){
    const m=/^(MON|TUE|WED|THU|FRI|SAT|SUN)\s+(.+)$/i.exec(entry)
    if(!m)return null
    const day=dayCodes[m[1].toUpperCase()]
    if(seen.has(day))return null
    seen.add(day)
    if(/^CLOSED$/i.test(m[2]))continue
    const slots=m[2].split(',').map(x=>x.trim())
    let end=''
    for(const slot of slots){
      const t=/^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/.exec(slot)
      if(!t||slot.slice(0,5)>=slot.slice(6)||slot.slice(0,5)<end)return null
      const open=slot.slice(0,5),close=slot.slice(6)
      result.push({day,open,close});end=close
    }
  }
  return result.length?result.sort((a,b)=>a.day-b.day||a.open.localeCompare(b.open)):null
}
function parseHolidays(value){
  if(/^NONE$/i.test(value.trim()))return []
  const out=[],seen=new Set()
  for(const line of value.split(/[\n;]+/).map(x=>x.trim()).filter(Boolean)){
    const m=/^([1-9]\d{3}-\d\d-\d\d)\s+(.+)$/.exec(line)
    if(!m||!safeText(m[2],120)||seen.has(m[1]))return null
    const dt=new Date(m[1]+'T00:00:00.000Z')
    if(!Number.isFinite(dt.getTime())||dt.toISOString().slice(0,10)!==m[1])return null
    seen.add(m[1]);out.push({date:m[1],en:m[2]})
  }
  return out.length<=366?out:null
}
function start(state,input,profile){
  const value=input.trim().toLowerCase()
  if(!state?.admin&&!['temple','setup','admin'].includes(value))return null
  const lang=langAt(state?.lang),c=labels[languageOrder[lang]]
  if(!state?.admin)return menu(profile,lang)
  const step=state.step||'temple-menu'
  if(['0','done','exit','cancel'].includes(value))return {state:null,reply:c.done}
  if(step==='temple-menu'){
    const i=Number(value)-1
    if(!Number.isInteger(i)||i<0||i>=6)return {...menu(profile,lang),reply:menu(profile,lang).reply+'\n'+c.back}
    const field=['name','languages','address','hours','holidays','phone'][i]
    return {state:{version:2,admin:true,step:'temple-'+field,lang},reply:`${c.fields[i]}\n${c.prompts[field]}\n${c.keep}`}
  }
  if(value==='back'||value==='b'||value==='menu'||value==='m')return menu(profile,lang)
  if(value==='keep')return menu(profile,lang,c.saved)
  const next=copyProfile(profile),field=step.slice('temple-'.length),inputValue=input.trim()
  if(field==='name'){
    if(!safeText(inputValue,150))return {state,reply:c.bad+'\n'+c.prompts.name}
    next.en={...(next.en||{}),name:inputValue}
  }else if(field==='languages'){
    const aliases={english:'en',en:'en',telugu:'te',te:'te',hindi:'hi',hi:'hi',తెలుగు:'te',हिंदी:'hi',अंग्रेज़ी:'en'}
    const items=inputValue.toLowerCase().split(/[\s,]+/).filter(Boolean).map(x=>aliases[x])
    if(!items.length||items.some(x=>!x)||new Set(items).size!==items.length)return {state,reply:c.bad+'\n'+c.prompts.languages}
    next.languages=items
  }else if(field==='address'){
    if(!safeText(inputValue,400))return {state,reply:c.bad+'\n'+c.prompts.address}
    next.en={...(next.en||{}),address:inputValue}
  }else if(field==='hours'){
    const hours=parseHours(inputValue)
    if(!hours)return {state,reply:c.bad+'\n'+c.prompts.hours}
    next.hours=hours
  }else if(field==='holidays'){
    const holidays=parseHolidays(inputValue)
    if(!holidays)return {state,reply:c.bad+'\n'+c.prompts.holidays}
    next.holidays=holidays
  }else if(field==='phone'){
    if(/^clear$/i.test(inputValue))delete next.phone
    else if(/^\+[1-9]\d{7,14}$/.test(inputValue))next.phone=inputValue
    else return {state,reply:c.bad+'\n'+c.prompts.phone}
  }else return menu(profile,lang)
  return {...menu(next,lang,c.saved),profile:next}
}
module.exports={adminDialog:start,adminMenu:menu}
