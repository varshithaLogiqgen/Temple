const test = require('node:test')
const assert = require('node:assert/strict')
const {randomUUID} = require('node:crypto')
const {Client} = require('pg')
const {build} = require('./dist/main')
const {owner,provision} = require('./staff.cjs')

test('pooja catalogue lifecycle and schedule',async t=>{
  const db = owner(), api = new Client({connectionString:process.env.DATABASE_URL})
  const app = await build()
  await db.connect()
  await api.connect()
  const slug = randomUUID(), other = randomUUID(), email = slug+'@example.invalid'
  t.after(async()=>{
    await app.close()
    await api.end()
    try {
      await db.query('DELETE FROM accounts WHERE email=$1',[email])
      await db.query('DELETE FROM temples WHERE slug IN ($1,$2)',[slug,other])
    } finally { await db.end() }
  })
  await db.query("INSERT INTO temples(slug,name,published) VALUES ($1,'Test A',true),($2,'Test B',true)",[slug,other])
  const password = await provision(db,email,'TEMPLE_ADMIN',slug)
  const login = await app.inject({method:'POST',url:'/v1/auth/login',payload:{email,password}})
  assert.equal(login.statusCode,200)
  const headers = {authorization:'Bearer '+login.json().token}
  const path = '/v1/temples/'+slug
  const list = path+'/poojas', item = list+'/archana', manage = path+'/admin/poojas'
  const get = (url,auth=false)=>app.inject({url,headers:auth?headers:{}})
  const write = (method,url,payload)=>app.inject({method,url,payload,headers})
  const details = {
    en:{name:'Archana',description:'Example only',materials:['Flowers']},
    te:{name:'అర్చన',materials:['పూలు']},hi:{name:'अर्चना'},
    pricePaise:5000,durationMinutes:30,dailyLimit:10,
    schedule:[{day:1,start:'06:00'},{day:1,start:'09:45'},{day:1,start:'17:30'}],
    festivals:[{date:'2030-01-07',pricePaise:7500}]
  }
  const create = {code:'archana',active:true,details}
  const update = {revision:1,active:false,details}
  await t.test('permissions and validation',async()=>{
    assert.equal((await get(manage)).statusCode,401)
    assert.equal((await app.inject({method:'POST',url:list,payload:create})).statusCode,401)
    assert.equal((await write('POST',list.replace(slug,other),create)).statusCode,403)
    assert.equal((await write('POST',list,{...create,code:'A B'})).statusCode,400)
    for(const invalid of [
      {pricePaise:-1},{pricePaise:10.2},{dailyLimit:0},{durationMinutes:0},
      {en:null},{te:{name:'A',materials:[7]}},{unknown:true},
      {schedule:[]},{schedule:[{day:1,start:'23:55'}]},
      {schedule:[details.schedule[0],{day:1,start:'06:15'}]},
      {festivals:[...details.festivals,...details.festivals]},
      {festivals:[{date:'2030-02-29',pricePaise:0}]}
    ]) assert.equal((await write('POST',list,{...create,details:{...details,...invalid}})).statusCode,400)
    assert.equal((await write('POST',list,create)).statusCode,201)
    assert.equal((await write('POST',list,create)).statusCode,409)
    assert.equal((await write('PUT',list+'/absent',update)).statusCode,404)
    assert.equal((await get(item.replace(slug,other))).statusCode,404)
    assert.equal((await get(item+'?lang=fr')).statusCode,400)
    assert.equal((await get(item+'?date=bad')).statusCode,400)
    await assert.rejects(api.query('UPDATE poojas SET active=false WHERE false'),{code:'42501'})
    const result = await api.query("SELECT save_pooja('invalid',$1,'a',0,false,'{}') AS status",[slug])
    assert.equal(result.rows[0].status,403)
  })
  await t.test('translations, materials, daily limit, price and temple calendar',async()=>{
    const localized = (await get(list+'?lang=te')).json().items[0]
    assert.equal(localized.name,details.te.name)
    assert.deepEqual(localized.materials,details.te.materials)
    assert.equal(localized.description,details.en.description)
    assert.equal(localized.dailyLimit,10)
    assert.deepEqual((await get(item+'?lang=hi')).json().materials,details.en.materials)
    const on = async date=>(await get(item+'?date='+date)).json()
    assert.equal((await on('2030-01-07')).status,'unknown')
    const profile = {en:{name:'Test A'},hours:[{day:1,open:'06:00',close:'10:00'},
      {day:1,open:'17:00',close:'18:00'}],holidays:[{date:'2030-01-14',en:'Closed'}]}
    assert.equal((await write('PUT',path+'/profile',{revision:1,profile})).statusCode,200)
    const special = await on('2030-01-07')
    assert.deepEqual(special.starts,['06:00','17:30'])
    assert.equal(special.pricePaise,7500)
    assert.equal(special.festivalPrice,true)
    assert.equal((await on('2030-01-21')).pricePaise,5000)
    assert.equal((await on('2030-01-08')).status,'unavailable')
    assert.equal((await on('2030-01-14')).status,'closed')
    assert.deepEqual((await on('2030-01-14')).starts,[])
  })
  await t.test('concurrent edits, retirement, restoration and pagination',async()=>{
    const responses = await Promise.all([write('PUT',item,update),write('PUT',item,update)])
    assert.deepEqual(responses.map(r=>r.statusCode).sort(),[200,409])
    assert.equal((await get(item)).statusCode,404)
    assert.deepEqual((await get(list)).json().items,[])
    assert.equal((await get(manage,true)).json().items[0].revision,2)
    assert.equal((await write('PUT',item,{...update,revision:2,active:true})).statusCode,200)
    await db.query(`INSERT INTO poojas(temple_id,code,active,details)
      SELECT t.id,'test-'||n,true,$2 FROM temples t CROSS JOIN generate_series(1,25) n
      WHERE t.slug=$1`,[slug,details])
    const page = (await get(list)).json()
    assert.equal(page.items.length,25)
    const last = (await get(list+'?after='+page.next)).json()
    assert.equal(last.items.length,1)
    assert.equal(last.next,null)
    await db.query("UPDATE memberships SET role='STAFF' WHERE account_id=(SELECT id FROM accounts WHERE email=$1)",[email])
    assert.equal((await get(manage,true)).statusCode,403)
    assert.equal((await write('PUT',item,{...update,revision:3})).statusCode,403)
    await db.query('UPDATE temples SET published=false WHERE slug=$1',[slug])
    assert.equal((await get(item)).statusCode,404)
  })
})
