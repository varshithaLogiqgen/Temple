const test = require('node:test')
const assert = require('node:assert/strict')
const {randomUUID} = require('node:crypto')
const {Client} = require('pg')
const {build} = require('./dist/main')
const {owner,provision} = require('./staff.cjs')

test('reservations and assignments', async t=>{
  const app = await build()
  const db = owner(), api = new Client({connectionString:process.env.DATABASE_URL})
  await db.connect()
  await api.connect()
  const slug = randomUUID(), other = randomUUID()
  const emails = ['staff','priest','another','finance'].map(name=>name+slug+'@example.invalid')
  t.after(async()=>{
    await app.close()
    await api.end()
    try {
      await db.query('DELETE FROM payment_events WHERE booking_id IN (SELECT b.id FROM bookings b JOIN temples t ON b.temple_id=t.id WHERE t.slug=$1)',[slug])
      await db.query('DELETE FROM bookings WHERE temple_id IN (SELECT id FROM temples WHERE slug IN ($1,$2))',[slug,other])
      await db.query('DELETE FROM accounts WHERE email=ANY($1)',[emails])
      await db.query('DELETE FROM temples WHERE slug IN ($1,$2)',[slug,other])
    } finally { await db.end() }
  })
  const monday = new Date(Date.now()+365*86400000)
  monday.setUTCDate(monday.getUTCDate()+(8-monday.getUTCDay())%7)
  const day = n=>new Date(+monday+86400000*n).toISOString().slice(0,10)
  const profile = {hours:[{day:1,open:'06:00',close:'11:00'}],holidays:[{date:day(14),en:'Closed'}]}
  await db.query("INSERT INTO temples(slug,name,published,profile) VALUES ($1,'A',true,$3),($2,'B',true,$3)",[slug,other,profile])
  const base = '/v1/temples/'+slug+'/bookings'
  const call = (method,url,token,payload)=>app.inject({
    method,url,payload,headers:token?{authorization:'Bearer '+token}:{}
  })
  async function login(email,role) {
    const password = await provision(db,email,role,slug)
    const res = await call('POST','/v1/auth/login',null,{email,password})
    assert.equal(res.statusCode,200)
    return res.json().token
  }
  const staff = await login(emails[0],'STAFF')
  const priest = await login(emails[1],'POOJARI')
  const stranger = await login(emails[2],'POOJARI')
  const details = {durationMinutes:30,dailyLimit:1,pricePaise:5000,
    festivals:[{date:day(0),pricePaise:7500}],schedule:['06:00','09:00','10:45'].map(start=>({day:1,start}))}
  await db.query(`INSERT INTO poojas(temple_id,code,active,details)
    SELECT id,'archana',true,$2 FROM temples WHERE slug=$1`,[slug,details])
  const services = {services:[{code:'homam',pricePaise:150000,durationMinutes:60}],
    areas:['central'],payments:['online','offline']}
  const calendar = {hours:[{day:1,start:'06:00',end:'18:00'}],leave:[{from:day(7),to:day(7)}]}
  await db.query(`INSERT INTO poojaris(temple_id,account_id,code,active,profile,calendar)
    SELECT t.id,a.id,'one',true,$3,$4 FROM temples t,accounts a WHERE t.slug=$1 AND a.email=$2`,
    [slug,emails[1],services,calendar])
  const pooja = {kind:'pooja',code:'archana',date:day(0),start:'06:00',payment:'online'}
  const visit = {kind:'poojari',code:'one',service:'homam',date:day(0),start:'08:00',payment:'offline',area:'central'}
  const quote = slot=>call('POST',base+'/availability',null,slot)
  const body = (slot,requestId=randomUUID())=>({requestId,details:{
    ...slot,name:'Test',phone:'+919876543210',...(slot.kind==='poojari'?{address:'Example'}:{})
  }})
  const book = (slot,id)=>call('POST',base,staff,body(slot,id))
  const read = (id,token=staff)=>call('GET',base+'/'+id,token)
  const act = (b,action,token=staff,extra={})=>call('POST',base+'/'+b.id+'/'+action,token,{revision:b.revision,...extra})
  const expire = id=>db.query("UPDATE bookings SET expires_at=now()-interval '1 second' WHERE id=$1",[id])

  await t.test('private data and schedule checks',async()=>{
    await assert.rejects(api.query('SELECT * FROM bookings LIMIT 0'),{code:'42501'})
    assert.equal((await call('GET',base)).statusCode,401)
    assert.equal((await call('POST',base,priest,body(pooja))).statusCode,403)
    assert.equal((await call('POST',base.replace(slug,other),staff,body(pooja))).statusCode,403)
    assert.equal((await book({...pooja,payment:'offline'})).statusCode,400)
    assert.equal((await book({...pooja,pricePaise:1})).statusCode,400)
    assert.equal((await book({...pooja,date:'2000-01-03'})).statusCode,409)
    for(const invalid of [{...visit,area:'outside'},{...visit,date:day(7)},{...visit,start:'17:30'},
      {...pooja,date:day(14)},{...pooja,start:'10:45'},{...pooja,start:'08:00'}])
      assert.equal((await quote(invalid)).statusCode,409)
    const free = await quote(visit)
    assert.equal(free.statusCode,200,free.body)
    assert.doesNotMatch(free.body,/provider|phone|address|actor/)
  })

  await t.test('daily capacity, concurrent retries, repricing and expiring holds',async()=>{
    const request = randomUUID()
    const pair = await Promise.all([book(pooja,request),book(pooja,request)])
    for(const response of pair) assert.equal(response.statusCode,201,response.body)
    const b = pair[0].json()
    assert.equal(b.id,pair[1].json().id)
    assert.equal(b.status,'payment_pending')
    assert.equal(b.pricePaise,7500)
    assert.equal((await read(b.id,priest)).statusCode,404)
    assert.equal((await book({...pooja,start:'09:00'},request)).statusCode,409)
    assert.equal((await book({...pooja,start:'09:00'})).statusCode,409)
    assert.equal((await act(b,'complete')).statusCode,409)
    assert.equal((await act(b,'reschedule',staff,{date:day(14),start:'06:00'})).statusCode,409)
    assert.equal((await read(b.id)).json().revision,1)
    const moved = (await act(b,'reschedule',staff,{date:day(7),start:'09:00'})).json()
    assert.equal(moved.pricePaise,5000)
    assert.equal((await act(b,'cancel')).statusCode,409)
    assert.equal((await act(moved,'cancel')).json().status,'cancelled')
    const attempts = await Promise.all([book(pooja),book({...pooja,start:'09:00'})])
    assert.deepEqual(attempts.map(r=>r.statusCode).sort(),[201,409])
    const held = attempts.find(r=>r.statusCode===201).json()
    await expire(held.id)
    assert.equal((await read(held.id)).json().status,'expired')
    assert.equal((await act(held,'cancel')).statusCode,409)
    assert.equal((await quote(pooja)).json().remaining,1)
  })

  await t.test('overlapping visits, travel buffer and assigned poojari decisions',async()=>{
    const results = await Promise.all([book(visit),book(visit)])
    assert.deepEqual(results.map(r=>r.statusCode).sort(),[201,409])
    const b = results.find(r=>r.statusCode===201).json()
    assert.equal(b.status,'requested')
    assert.equal((await act(b,'accept',stranger)).statusCode,404)
    assert.equal((await act(b,'accept')).statusCode,403)
    assert.equal((await act(b,'cancel',priest)).statusCode,403)
    assert.equal((await quote({...visit,start:'09:29'})).statusCode,409)
    assert.equal((await quote({...visit,start:'09:30'})).statusCode,200)
    assert.equal((await quote({...visit,start:'06:31'})).statusCode,409)
    const accepted = (await act(b,'accept',priest)).json()
    assert.equal(accepted.status,'confirmed')
    assert.equal(accepted.expiresAt,null)
    const moved = (await act(accepted,'reschedule',staff,{date:day(0),start:'10:00'})).json()
    assert.equal(moved.status,'requested')
    assert.equal((await act(moved,'reject',priest)).json().status,'rejected')
    const online = (await book({...visit,payment:'online'})).json()
    const pending = (await act(online,'accept',priest)).json()
    assert.equal(pending.status,'payment_pending')
    assert.equal(pending.history.length,2)
    const list = await call('GET',base+'?date='+day(0),priest)
    assert.equal(list.statusCode,200,list.body)
    assert.equal(list.json().items.length,2)
    assert.deepEqual((await call('GET',base,stranger)).json().items,[])
    await expire(pending.id)
    const again = (await book(visit)).json()
    await expire(again.id)
    assert.equal((await act(again,'accept',priest)).statusCode,409)
  })

  await t.test('recheck leave on acceptance and complete only after the visit',async()=>{
    const visitLater = {...visit,date:day(21)}
    const b = (await book(visitLater)).json()
    assert.equal(b.status,'requested')
    const setCalendar = value=>db.query(`UPDATE poojaris SET calendar=$2 WHERE
      temple_id=(SELECT id FROM temples WHERE slug=$1) AND code='one'`,[slug,value])
    await setCalendar({...calendar,leave:[{from:day(21),to:day(21)}]})
    assert.equal((await act(b,'accept',priest)).statusCode,409)
    assert.equal((await read(b.id)).json().status,'requested')
    await setCalendar(calendar)
    const accepted = (await act(b,'accept',priest)).json()
    assert.equal(accepted.status,'confirmed')
    assert.equal((await act(accepted,'complete')).statusCode,409)
    await db.query(`UPDATE bookings SET starts_at=now()-interval '2 hours',
      ends_at=now()-interval '1 hour' WHERE id=$1`,[b.id])
    const completed = (await act(accepted,'complete')).json()
    assert.equal(completed.status,'completed')
    assert.deepEqual(completed.history.map(h=>h.action),['create','accept','complete'])
    assert.equal((await act(completed,'cancel')).statusCode,409)
  })

  await t.test('mock payment permissions, retries, receipts, refunds and offline collections',async()=>{
    const finance = await login(emails[3],'ACCOUNTANT')
    const url = b=>base+'/'+b.id+'/payments'
    const pay = (b,outcome,eventId=randomUUID(),token=finance,extra={})=>
      call('POST',url(b)+'/mock',token,{outcome,eventId,revision:b.revision,...extra})
    const b = (await book({...pooja,date:day(28)})).json()
    process.env.MOCK_PAYMENTS='true'
    process.env.NODE_ENV='production'
    assert.equal((await pay(b,'mock_paid')).statusCode,404)
    process.env.NODE_ENV='test'
    assert.equal((await pay(b,'mock_paid',randomUUID(),staff)).statusCode,403)
    assert.equal((await pay(b,'mock_paid',randomUUID(),finance,{amount:1})).statusCode,400)
    assert.equal((await pay(b,'offline_paid')).statusCode,409)
    assert.equal((await pay(b,'mock_failed')).statusCode,200)
    const pending = (await read(b.id)).json()
    assert.equal(pending.status,'payment_pending')
    assert.equal(pending.expiresAt,b.expiresAt)
    const event = randomUUID()
    const pair = await Promise.all([pay(pending,'mock_paid',event),pay(pending,'mock_paid',event)])
    assert.equal(pair[0].statusCode,200,pair[0].body)
    assert.deepEqual(pair[0].json(),pair[1].json())
    assert.equal(pair[0].json().amount_paise,5000)
    const paid = (await read(b.id)).json()
    assert.equal(paid.status,'confirmed')
    assert.equal((await pay(paid,'mock_paid')).statusCode,409)
    assert.equal((await act(paid,'cancel')).statusCode,409)
    assert.equal((await act(paid,'reschedule',staff,{date:day(35),start:'06:00'})).statusCode,409)
    assert.equal((await pay(paid,'refunded')).statusCode,200)
    assert.equal((await pay(paid,'refunded')).statusCode,409)
    assert.equal((await read(b.id)).json().status,'cancelled')
    assert.equal((await call('GET',url(b),finance)).json().events.length,3)
    assert.equal((await call('GET',url(b),priest)).statusCode,403)
    const late = (await book({...pooja,date:day(28)})).json()
    await expire(late.id)
    assert.equal((await pay(late,'mock_paid')).statusCode,409)
    const home = (await book({...visit,date:day(28)})).json()
    assert.equal((await pay(home,'offline_paid')).statusCode,409)
    const accepted = (await act(home,'accept',priest)).json()
    assert.equal((await pay(accepted,'mock_paid')).statusCode,409)
    assert.equal((await pay(accepted,'offline_paid')).json().amount_paise,150000)
    await assert.rejects(api.query('SELECT * FROM payment_events LIMIT 0'),{code:'42501'})
  })
})
