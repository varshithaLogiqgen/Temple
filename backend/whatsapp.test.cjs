const test=require('node:test')
const assert=require('node:assert/strict')
const {randomUUID,createHmac}=require('node:crypto')
const http=require('node:http')
const {once}=require('node:events')
const {build}=require('./dist/main')
const {owner,provision}=require('./staff.cjs')
const {createBridge}=require('./whatsapp/server.cjs')
test('socket subscription only forwards incoming events for the selected session',async()=>{
  let socket
  class FakeSocket {
    constructor(url){socket=this;assert.equal(url.pathname,'/ws');assert.equal(url.searchParams.get('events'),'message')}
    close(){this.onclose()}
  }
  const received=[]
  const stop=require('./whatsapp/subscribe.cjs').subscribe({
    WAHA_URL:'http://localhost:3001',WAHA_SESSION:'selected',WAHA_API_KEY:'example'
  },event=>received.push(event),FakeSocket)
  const emit=(session,event)=>socket.onmessage({data:JSON.stringify({session,event})})
  await emit('other','message')
  await emit('selected','message.any')
  await emit('selected','message')
  await socket.onmessage({data:JSON.stringify({session:'selected',event:'message.any',payload:{fromMe:true,body:'#manual'}})})
  stop()
  await emit('selected','message')
  assert.equal(received.length,2)
})

async function serve(server) {
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  return 'http://127.0.0.1:'+server.address().port
}
test('isolated WAHA gateway and booking API',async t=>{
  const db=owner()
  await db.connect()
  const app=await build()
  await app.listen(0,'127.0.0.1')
  const slug=randomUUID(), emails=['bot','priest','admin'].map(prefix=>prefix+slug+'@example.invalid')
  const sent=[], keys=[], ids=[], adminChats=[]
  const fake=http.createServer(async(req,res)=>{
    let raw=''
    for await(const part of req) raw+=part
    sent.push({url:req.url,key:req.headers['x-api-key'],...JSON.parse(raw)})
    res.end('{}')
  })
  const env={NODE_ENV:'test',MOCK_PAYMENTS:'true',WAHA_ENABLED:'true',WAHA_TEMPLE:slug,WAHA_URL:await serve(fake),
    WAHA_SECRET:randomUUID(),WAHA_API_KEY:randomUUID(),WAHA_SESSION:'simulation',DATABASE_URL:process.env.DATABASE_URL}
  const hash=value=>createHmac('sha256',env.WAHA_SECRET).update(value).digest('hex')
  let bridge
  t.after(async()=>{
    bridge?.close()
    fake.close()
    await app.close()
    try {
      await db.query('DELETE FROM whatsapp_events WHERE event_key=ANY($1)',[ids])
      await db.query('DELETE FROM whatsapp_chats WHERE chat_key=ANY($1)',[keys])
      await db.query('DELETE FROM bookings WHERE temple_id=(SELECT id FROM temples WHERE slug=$1)',[slug])
      await db.query('DELETE FROM accounts WHERE email=ANY($1)',[emails])
      await db.query('DELETE FROM temples WHERE slug=$1',[slug])
    } finally {await db.end()}
  })
  const monday=new Date(Date.now()+365*86400000)
  monday.setUTCDate(monday.getUTCDate()+(8-monday.getUTCDay())%7)
  const date=monday.toISOString().slice(0,10)
  await db.query("INSERT INTO temples(slug,name,published,profile) VALUES($1,'Example',true,$2)",[slug,
    {en:{name:'Example',address:'West Street'},hours:[{day:1,open:'06:00',close:'10:00'}],holidays:[]}])
  env.BOT_EMAIL=emails[0]
  env.BOT_PASSWORD=await provision(db,emails[0],'STAFF',slug)
  await provision(db,emails[1],'POOJARI',slug)
  await provision(db,emails[2],'TEMPLE_ADMIN',slug)
  await db.query(`INSERT INTO poojas(temple_id,code,active,details)
    SELECT id,'archana',true,$2 FROM temples WHERE slug=$1`,[slug,
    {en:{name:'Archana'},schedule:[{day:1,start:'07:00'}],durationMinutes:30,dailyLimit:2,pricePaise:5000,festivals:[]}])
  await db.query(`INSERT INTO poojaris(temple_id,account_id,code,active,profile,calendar)
    SELECT t.id,a.id,'priest',true,$3,$4 FROM temples t,accounts a WHERE t.slug=$1 AND a.email=$2`,
    [slug,emails[1],{name:'Priest',areas:['central'],payments:['offline'],services:[
      {code:'homam',name:'Homam',durationMinutes:60,pricePaise:20000}]},
      {hours:[{day:1,start:'06:00',end:'12:00'}],leave:[]}])
  assert.throws(()=>createBridge({...env,WAHA_ENABLED:'false'}))
  bridge=createBridge(env,await app.getUrl())
  const hook=await serve(bridge)+'/waha'
  const from='919999999999@c.us'
  async function send(body,patch={},event={},bad=false){
    const payload={from,fromMe:false,id:randomUUID(),timestamp:Math.floor(Date.now()/1000),body,...patch}
    const key=hash(JSON.stringify([env.WAHA_SESSION,slug,payload.from]))
    keys.push(key)
    ids.push(hash(key+payload.id))
    const raw=JSON.stringify({event:'message',session:env.WAHA_SESSION,payload,...event})
    const res=await fetch(hook,{method:'POST',body:raw,headers:{
      'X-Webhook-Hmac-Algorithm':'sha512','X-Webhook-Hmac':createHmac('sha512',env.WAHA_SECRET).update(raw+(bad?'!':'')).digest('hex')}})
    assert.equal(res.status,bad?401:204,body)
    return sent.at(-1)?.text
  }
  await t.test('signature, isolation, duplicate delivery and languages',async()=>{
    await send('hai',{},{},true)
    for(const patch of [{fromMe:true},{from:'123456@g.us'},{from:'status@broadcast'},
      {timestamp:1},{replyTo:{body:'notification'}},{hasMedia:true}]) await send('hai',patch)
    await send('hai',{},{session:'other'})
    await send('hai',{},{event:'message.any'})
    await send('Thanks')
    await send('2')
    assert.equal(sent.length,0)
    const id=randomUUID()
    await Promise.all([send('hai',{id}),send('hai',{id})])
    assert.equal(sent.length,1)
    assert.match(sent[0].text,/English/)
    assert.match(await send('1'),/పూజ/)
    await send('language')
    assert.match(await send('3'),/पूजा/)
    await send('0')
    const count=sent.length
    await send('1')
    assert.equal(sent.length,count)
  })
  await t.test('linked temple administrator guided profile setup',async()=>{
    const adminChat='91888'+String(Date.now()).slice(-9)+'@c.us'
    adminChats.push(adminChat)
    await db.query(`INSERT INTO whatsapp_staff(temple_id,account_id,chat_id)
      SELECT t.id,a.id,$3 FROM temples t JOIN accounts a ON a.email=$2 WHERE t.slug=$1`,[slug,emails[2],adminChat])
    const admin=body=>send(body,{from:adminChat})
    assert.doesNotMatch(await send('TEMPLE')||'',/Temple setup/)
    assert.match(await admin('TEMPLE'),/Temple setup/)
    assert.match(await admin('1'),/Temple name/)
    assert.match(await admin('Example Updated'),/Saved/)
    assert.match(await admin('2'),/Languages/)
    assert.match(await admin('EN,TE'),/Saved/)
    assert.match(await admin('3'),/Address/)
    assert.match(await admin('West Street 22'),/Saved/)
    assert.match(await admin('4'),/Timings/)
    assert.match(await admin('MON 06:00-11:00,17:00-20:00; TUE CLOSED'),/Saved/)
    assert.match(await admin('5'),/Holidays/)
    assert.match(await admin('2030-01-14 Maintenance'),/Saved/)
    assert.match(await admin('6'),/Contact phone/)
    assert.match(await admin('+919123456789'),/Saved/)
    const {rows}=await db.query('SELECT name,revision,profile FROM temples WHERE slug=$1',[slug])
    assert.equal(rows[0].name,'Example Updated')
    assert.equal(rows[0].revision,7)
    assert.deepEqual(rows[0].profile.languages,['en','te'])
    assert.equal(rows[0].profile.en.address,'West Street 22')
    assert.deepEqual(rows[0].profile.hours,[
      {day:1,open:'06:00',close:'11:00'},{day:1,open:'17:00',close:'20:00'}])
    assert.deepEqual(rows[0].profile.holidays,[{date:'2030-01-14',en:'Maintenance'}])
    assert.equal(rows[0].profile.phone,'+919123456789')
  })
  await t.test('office override, FAQ answers and menu recovery',async()=>{
    const control=body=>send(body,{to:from,fromMe:true,source:'app'},{event:'message.any'})
    await control('#manual')
    const n=sent.length
    await send('Hi')
    await send('#auto')
    await send('Menu')
    assert.equal(sent.length,n)
    await control('#auto')
    assert.match(await send('How much is Archana?'),/₹50/)
    assert.match(await send('అర్చన ధర ఎంత?'),/₹50/)
    assert.match(await send('अर्चना का शुल्क कितना है?'),/₹50/)
    await send('Hi')
    await send('2')
    assert.match(await send('Can a priest come home for Homam?'),/₹200/)
    assert.match(await send('Is there parking at the temple?'),/STAFF/)
    assert.match(await send('When can I visit on '+date+'?'),/06:00 AM/)
    assert.match(await send('88'),/choice isn’t/)
  })
  await t.test('pooja hold, repeat confirmation and contact',async()=>{
    await send('Hi')
    await send('2')
    assert.match(await send('999'),/choice isn’t on this list/)
    assert.match(await send('What about parking?'),/West Street/)
    assert.match(await send('STAFF'),/Bot paused/)
    const before=sent.length
    await send('Can someone please help?')
    assert.equal(sent.length,before)
    await send('Hi')
    await send('English')
    assert.match(await send('4'),/West Street/)
    assert.match(await send('2'),/Archana[\s\S]*₹50/)
    assert.match(await send('9'),/choice isn’t on this list/)
    assert.match(await send('Archana'),/Choose a date/)
    assert.match(await send('31-02-2029'),/future date/)
    assert.match(await send('B'),/Archana/)
    await send('1')
    assert.match(await send(date),/07:00 AM/)
    assert.match(await send('1'),/₹50/)
    assert.match(await send('Example'),/YES/)
    const id=randomUUID()
    assert.match(await send('yes',{id}),/Payment pending/)
    await send('yes',{id})
    await send('yes')
    env.MOCK_PAYMENTS='false'
    await send('2')
    await send('1')
    await send(date)
    assert.match(await send('07:00'),/Booking unavailable/)
  })
  await t.test('home visit and linked identity',async()=>{
    const message=body=>send(body,{from:'123456789@lid'})
    await message('Temple')
    await message('2')
    assert.match(await message('3'),/Homam.*₹200/)
    assert.match(await message('1'),/Homam.*₹200/)
    assert.match(await message('Help'),/West Street/)
    for(const input of ['1','1','1',date,'08:00']) await message(input)
    assert.match(await message('Example'),/contact number/)
    await message('+919999999999')
    assert.match(await message('Test Road'),/YES/)
    assert.match(await message('YES'),/Awaiting poojari/)
    const {rows}=await db.query('SELECT status FROM bookings WHERE temple_id=(SELECT id FROM temples WHERE slug=$1) ORDER BY status',[slug])
    assert.deepEqual(rows.map(r=>r.status),['payment_pending','requested'])
    assert.ok(sent.every(s=>s.url==='/api/sendText'&&s.session===env.WAHA_SESSION&&s.key===env.WAHA_API_KEY&&
      [from,'123456789@lid',...adminChats].includes(s.chatId)))
  })
})
