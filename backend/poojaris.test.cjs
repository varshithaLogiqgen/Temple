const test = require('node:test')
const assert = require('node:assert/strict')
const {randomUUID} = require('node:crypto')
const {Client} = require('pg')
const {build} = require('./dist/main')
const {owner,provision} = require('./staff.cjs')

test('poojari directory and calendars',async t=>{
  const app = await build()
  const db = owner(), api = new Client({connectionString:process.env.DATABASE_URL})
  await db.connect()
  await api.connect()
  const slug = randomUUID(), other = randomUUID()
  const emails = ['admin','first','second','foreign'].map(x=>x+slug+'@example.invalid')
  t.after(async()=>{
    await app.close()
    await api.end()
    try {
      await db.query('DELETE FROM accounts WHERE email=ANY($1)',[emails])
      await db.query('DELETE FROM temples WHERE slug IN ($1,$2)',[slug,other])
    } finally { await db.end() }
  })
  await db.query("INSERT INTO temples(slug,name,published) VALUES ($1,'A',true),($2,'B',true)",[slug,other])
  const call = (method,url,token,payload)=>app.inject({
    method,url,payload,headers:token?{authorization:'Bearer '+token}:{}
  })
  async function login(email,role) {
    const password = await provision(db,email,role,slug)
    const res = await call('POST','/v1/auth/login',null,{email,password})
    assert.equal(res.statusCode,200)
    return res.json().token
  }
  const admin = await login(emails[0],'TEMPLE_ADMIN')
  const priest = await login(emails[1],'POOJARI')
  await provision(db,emails[2],'POOJARI',slug)
  await provision(db,emails[3],'POOJARI',other)
  const path = '/v1/temples/'+slug, list = path+'/poojaris', manage = path+'/admin/poojaris'
  const first = list+'/one', second = list+'/two'
  const get = (url,token)=>call('GET',url,token)
  const profile = {name:'Test priest',qualifications:['Vedic studies'],areas:['central'],
    languages:['te','hi'],payments:['online','offline'],services:[
      {code:'homam',name:'Homam',pricePaise:25000,durationMinutes:60},
      {code:'archana',name:'Archana',pricePaise:10000,durationMinutes:30}
    ]}
  const calendar = {hours:[{day:1,start:'06:00',end:'07:00'},{day:1,start:'15:00',end:'15:30'}],
    leave:[{from:'2030-01-14',to:'2030-01-21'}]}
  const data = {code:'one',active:true,email:emails[1],profile,calendar}
  const create = patch=>call('POST',list,admin,{...data,...patch})
  const edit = (token,revision,active)=>call('PUT',first,token,{profile,active,revision})
  const change = (url,token,revision,patch={})=>call('PUT',url+'/calendar',token,{revision,calendar,...patch})
  await t.test('account eligibility, input validation and access controls',async()=>{
    assert.equal((await get(manage)).statusCode,401)
    assert.equal((await call('POST',list,priest,data)).statusCode,403)
    assert.equal((await call('POST',list.replace(slug,other),admin,data)).statusCode,403)
    for (const email of [emails[0],emails[3]]) assert.equal((await create({email})).statusCode,409)
    for (const invalid of [
      {languages:[]},{areas:['a','a']},{qualifications:[null]},{payments:['credit']},
      {services:[]},{services:[profile.services[0],profile.services[0]]},
      {services:[{...profile.services[0],pricePaise:-1}]},{email:emails[1]}
    ]) assert.equal((await create({profile:{...profile,...invalid}})).statusCode,400)
    for(const invalid of [
      {hours:[calendar.hours[0],calendar.hours[0]]},{hours:[{day:1,start:'08:00',end:'07:00'}]},
      {leave:[{from:'2030-02-30',to:'2030-03-01'}]},
      {leave:[...calendar.leave,...calendar.leave]}
    ]) assert.equal((await create({calendar:{...calendar,...invalid}})).statusCode,400)
    assert.equal((await create({})).statusCode,201)
    assert.equal((await create({code:'duplicate'})).statusCode,409)
    assert.equal((await create({code:'two',email:emails[2],profile:{...profile,payments:['offline']}})).statusCode,201)
    await assert.rejects(api.query('UPDATE poojaris SET active=false WHERE false'),{code:'42501'})
    const {rows} = await api.query("SELECT save_poojari('invalid',$1,'one','profile','{}') AS status",[slug])
    assert.equal(rows[0].status,403)
  })
  await t.test('directory privacy, filtering, service duration and inclusive leave',async()=>{
    const result = await get(list+'?language=hi&payment=online&area=central&service=homam&date=2030-01-07')
    assert.equal(result.statusCode,200)
    assert.doesNotMatch(result.body,/@|accountId|leave|calendar|2030-01-14/)
    const {items} = result.json()
    assert.equal(items.length,1)
    assert.deepEqual(items[0].services,[{...profile.services[0],windows:[{start:'06:00',end:'07:00'}]}])
    assert.equal((await get(first+'?date=2030-01-07')).json().services[1].windows.length,2)
    for(const day of ['2030-01-14','2030-01-21','2030-01-08'])
      assert.deepEqual((await get(first+'?date='+day)).json().services[0].windows,[])
    for(const filter of ['area=north','language=en','service=absent'])
      assert.deepEqual((await get(list+'?'+filter)).json().items,[])
    assert.equal((await get(list+'?after=one')).json().items[0].code,'two')
    assert.equal((await get(first+'?date=bad')).statusCode,400)
    assert.equal((await get(first.replace(slug,other))).statusCode,404)
  })
  await t.test('calendar ownership, revision conflicts and visibility',async()=>{
    assert.equal((await get(manage,admin)).json().items.length,2)
    assert.deepEqual((await get(manage,priest)).json().items.map(i=>i.code),['one'])
    assert.equal((await change(second,priest,1)).statusCode,403)
    assert.equal((await change(first,priest,1,{active:false})).statusCode,400)
    assert.equal((await edit(priest,1,false)).statusCode,403)
    const result = await Promise.all([change(first,priest,1),change(first,admin,1)])
    assert.deepEqual(result.map(r=>r.statusCode).sort(),[200,409])
    assert.equal((await change(first,priest,2,{calendar:{...calendar,leave:[]}})).statusCode,200)
    assert.equal((await get(first+'?date=2030-01-14')).json().services[0].windows.length,1)
    assert.equal((await edit(admin,3,false)).statusCode,200)
    assert.equal((await get(first)).statusCode,404)
    assert.equal((await edit(admin,4,true)).statusCode,200)
    assert.equal((await get(first)).statusCode,200)
    await db.query('UPDATE accounts SET enabled=false WHERE email=$1',[emails[1]])
    assert.equal((await get(first)).statusCode,404)
    assert.equal((await get(manage,priest)).statusCode,401)
    await db.query("UPDATE memberships SET role='STAFF' WHERE account_id=(SELECT id FROM accounts WHERE email=$1)",[emails[2]])
    assert.deepEqual((await get(list)).json().items,[])
    await db.query('UPDATE temples SET published=false WHERE slug=$1',[slug])
    assert.equal((await get(list)).statusCode,404)
  })
})
