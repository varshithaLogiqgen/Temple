const {randomUUID} = require('node:crypto')
const select = '🙏 Sri Venkateshwara Temple\n1 తెలుగు\n2 English\n3 हिंदी'
const messages = {
  menu:['1 సమయాలు\n2 పూజ\n3 పూజారి\n4 చిరునామా','1 Timings\n2 Pooja\n3 Poojari\n4 Contact','1 समय\n2 पूजा\n3 पुजारी\n4 पता'],
  none:['వివరాలు అందుబాటులో లేవు','Details unavailable','जानकारी उपलब्ध नहीं है'],
  date:['తేదీ పంపండి','Send date','तारीख भेजें'],
  start:['సమయం పంపండి','Send start time','समय भेजें'],
  area:['ప్రాంతాన్ని ఎంచుకోండి','Select area','क्षेत्र चुनें'],
  address:['పూర్తి చిరునామా పంపండి','Send the visit address','पूरा पता भेजें'],
  name:['మీ పేరు పంపండి','Send your name','अपना नाम भेजें'],
  phone:['ఫోన్ నంబర్ పంపండి','Send contact number','फोन नंबर भेजें'],
  unavailable:['ఈ సమయం అందుబాటులో లేదు','Slot unavailable','यह समय उपलब्ध नहीं है'],
  confirm:['నిర్ధారించడానికి','To confirm reply','पुष्टि के लिए'],
  closed:['మూసివేయబడింది','Closed','बंद'],
  disabled:['బుకింగ్ అందుబాటులో లేదు','Booking unavailable','बुकिंग उपलब्ध नहीं है'],
  requested:['పూజారి ఆమోదం కోసం వేచి ఉండండి','Awaiting poojari approval','पुजारी की स्वीकृति बाकी है'],
  confirmed:['బుకింగ్ ఖరారైంది','Confirmed','बुकिंग की पुष्टि हुई'],
  pending:['చెల్లింపు పెండింగ్','Payment pending','भुगतान लंबित'],
  error:['మళ్ళీ ప్రయత్నించండి','Please try again','फिर प्रयास करें']
}
const langs = ['te','en','hi']
const money = amount=>'₹'+(amount/100).toFixed(2)
const numbered = labels=>labels.map((v,i)=>(i+1)+'. '+v).join('\n')
const valid = (v,n)=>v.length<=n && !/[<>\x00-\x1f]/.test(v)

async function dialog(state,input,api,phone) {
  const cmd = input.toLowerCase()
  if (['stop','exit','cancel','0'].includes(cmd)) return {state:null}
  if (/^(hi|hai|hello|namaste|govinda|temple|నమస్తే|नमस्ते)[!. ]*$/.test(cmd))
    return {state:{step:'language'},reply:select}
  if (!state) return {}
  const s = structuredClone(state)
  const say = key=>messages[key][s.lang]
  const next = (step,reply)=>({state:{...s,step},reply:reply+'\n0 Exit'})
  const menu = note=>({state:{lang:s.lang,step:'menu'},reply:[note,say('menu'),'0 Exit'].filter(Boolean).join('\n')})
  const index = /^[1-9]\d?$/.test(cmd)?Number(cmd)-1:-1
  if (s.step==='language') {
    if (!langs[index]) return {}
    s.lang=index
    return menu()
  }
  if (cmd==='menu') return menu()
  if (cmd==='language') return {state:{step:'language'},reply:select}
  const lang=langs[s.lang]
  const d=s.details
  const home=d?.kind==='poojari'
  const choose = (step,values,label='')=>{
    s.options=values
    return next(step,label+'\n'+numbered(values))
  }
  const askDate=()=>next('date',say('date')+' YYYY-MM-DD')
  const confirm=()=>next('confirm',[d.code,d.service,d.date+' '+d.start,d.name,d.phone,d.address,
    money(s.price)+' '+d.payment,say('confirm')+' YES'].filter(Boolean).join('\n'))
  switch(s.step) {
    case 'menu': {
      if (cmd==='1'||cmd==='4') {
        const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Kolkata'}).format(new Date())
        const p=await api.get('/profile?lang='+lang+'&date='+today)
        const info=cmd==='4'?[p.address,p.phone].filter(Boolean).join('\n'):
          p.holiday || (p.status==='closed'?say('closed'):p.hours.map(h=>h.open+'–'+h.close).join('\n'))
        return menu(p.name+'\n'+(info||say('none')))
      }
      if (!['2','3'].includes(cmd)) return {}
      s.details={kind:cmd==='2'?'pooja':'poojari'}
      s.cursor=''
      break
    }
    case 'item': {
      if (cmd==='next' && s.cursor) break
      const item=s.options[index]
      if (!item) return {}
      d.code=item.code
      if (home) {
        const p=await api.get('/poojaris/'+d.code)
        s.areas=p.areas
        s.payments=p.payments
        s.options=p.services.map(v=>v.code)
        return next('service',numbered(p.services.map(v=>v.name+' '+money(v.pricePaise))))
      }
      d.payment='online'
      return askDate()
    }
    case 'service':
      if (!s.options[index]) return {}
      d.service=s.options[index]
      return choose('area',s.areas,say('area'))
    case 'area': {
      if (!s.options[index]) return {}
      d.area=s.options[index]
      const modes=s.payments.filter(m=>m==='offline'||api.online)
      return modes.length?choose('payment',modes):menu(say('disabled'))
    }
    case 'payment':
      if (!s.options[index]) return {}
      d.payment=s.options[index]
      return askDate()
    case 'date': {
      if (!/^\d{4}-\d\d-\d\d$/.test(input)||!Number.isFinite(Date.parse(input))||
        !new Date(input).toISOString().startsWith(input)) return askDate()
      d.date=input
      const p=await api.get(home?'/poojaris/'+d.code+'?service='+d.service+'&date='+input:
        '/poojas/'+d.code+'?lang='+lang+'&date='+input)
      const times=home?p.services[0].windows.map(w=>w.start+'–'+w.end):p.starts
      if (!times.length) return next('date',say('unavailable')+' YYYY-MM-DD')
      return next('start',times.join(', ')+'\n'+say('start')+' HH:MM')
    }
    case 'start': {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(input)) return next('start',say('start')+' HH:MM')
      d.start=input
      const quote=await api.quote(d)
      if (!quote) return next('date',say('unavailable')+' YYYY-MM-DD')
      if (!api.booking || (d.payment==='online' && !api.online))
        return menu(money(quote.pricePaise)+' '+say('disabled'))
      s.price=quote.pricePaise
      s.requestId=randomUUID()
      return next('name',money(s.price)+'\n'+say('name'))
    }
    case 'name':
      if (!valid(input,150)) return next('name',say('name'))
      d.name=input
      if (!phone) return next('phone',say('phone')+' +91…')
      d.phone=phone
      return home?next('address',say('address')):confirm()
    case 'phone':
      if (!/^\+[1-9]\d{7,14}$/.test(input)) return next('phone',say('phone')+' +91…')
      d.phone=input
      return home?next('address',say('address')):confirm()
    case 'address':
      if (!valid(input,400)) return next('address',say('address'))
      d.address=input
      return confirm()
    case 'confirm': {
      if (cmd!=='yes') return {}
      if (!api.booking || (d.payment==='online' && !api.online)) return menu(say('disabled'))
      const result=await api.book({requestId:s.requestId,details:d})
      if (!result) return menu(say('unavailable'))
      return menu(say(result.status==='requested'?'requested':result.status==='confirmed'?'confirmed':'pending')+
        '\nID '+result.id+'\n'+money(result.pricePaise))
    }
    default: return {}
  }
  const page=await api.get((s.details.kind==='pooja'?'/poojas?lang='+lang:'/poojaris?')+(s.cursor?'&after='+s.cursor:''))
  if (!page.items.length) return menu(say('none'))
  s.cursor=page.next
  s.options=page.items.map(v=>({code:v.code}))
  return next('item',numbered(page.items.map(v=>v.name+(v.pricePaise===undefined?'':' '+money(v.pricePaise))))+
    (page.next?'\nNEXT →':''))
}
module.exports={dialog}
