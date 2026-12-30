const test = require('node:test')
const assert = require('node:assert/strict')
const {randomUUID} = require('node:crypto')
const {build} = require('./dist/main')
const {owner,provision} = require('./staff.cjs')

test('temple profiles, administration, localization and schedule exceptions',async t=>{
  const app = await build()
  const db = owner()
  await db.connect()
  const slug = randomUUID(), other = randomUUID()
  const email = slug+'@example.invalid', root = other+'@example.invalid'
  t.after(async()=>{
    await app.close()
    try {
      await db.query('DELETE FROM accounts WHERE email IN ($1,$2)',[email,root])
      await db.query('DELETE FROM temples WHERE slug IN ($1,$2)',[slug,other])
    } finally { await db.end() }
  })
  const call = (method,path,payload,token)=>app.inject({
    method,url:'/v1/'+path,payload,headers:token?{authorization:'Bearer '+token}:{}
  })
  async function login(email,role,site) {
    const password = await provision(db,email,role,site)
    const res = await call('POST','auth/login',{email,password})
    assert.equal(res.statusCode,200)
    return res.json().token
  }
  const admin = await login(root,'SUPER_ADMIN')
  const create = (slug,token)=>call('POST','temples',{slug,name:'Example'},token)
  assert.equal((await create(slug)).statusCode,401)
  assert.equal((await create('Bad slug',admin)).statusCode,400)
  assert.equal((await create(slug,admin)).statusCode,201)
  assert.equal((await create(slug,admin)).statusCode,409)
  assert.equal((await create(other,admin)).statusCode,201)
  const staff = await login(email,'STAFF',slug)
  assert.equal((await create(randomUUID(),staff)).statusCode,403)
  const path = 'temples/'+slug
  const read = (query='')=>call('GET',path+'/profile'+query)
  const assign = (assigned,token=admin)=>call('PUT',path+'/admin',{email,assigned},token)
  const profile = {
    en:{name:'Temple',address:'Test street'},te:{name:'ఆలయం'},hi:{name:'मंदिर'},
    phone:'+919876543210',
    hours:[{day:1,open:'06:00',close:'10:00'},{day:1,open:'17:00',close:'20:00'}],
    holidays:[{date:'2030-01-14',en:'Maintenance',te:'మరమ్మతులు'}]
  }
  const save = (data=profile,site=slug)=>call('PUT','temples/'+site+'/profile',{revision:1,profile:data},staff)
  assert.equal((await read('?date=2030-01-07')).json().status,'unknown')
  assert.equal((await save()).statusCode,403)
  assert.equal((await assign(true,staff)).statusCode,403)
  assert.equal((await assign(true)).statusCode,200)
  assert.equal((await assign(true)).statusCode,200)
  assert.equal((await save(profile,other)).statusCode,403)
  for (const bad of [
    {phone:'invalid'},{hi:{name:''}},{en:{name:'X',id:9}},{superAdmin:true},
    {hours:[profile.hours[0],profile.hours[0]]},{hours:[{day:8,open:'08:00',close:'17:00'}]},
    {hours:[{day:2,open:'23:00',close:'04:00'}]},
    {holidays:[{date:'2030-02-30',en:'Invalid'}]},
    {holidays:[...profile.holidays,...profile.holidays]}
  ]) assert.equal((await save({...profile,...bad})).statusCode,400)
  const writes = await Promise.all([save(),save()])
  assert.deepEqual(writes.map(r=>r.statusCode).sort(),[200,409])
  const saved = (await read()).json()
  assert.equal(saved.revision,2)
  assert.deepEqual(saved.profile,profile)
  assert.equal((await call('GET',path)).json().name,'Temple')
  assert.equal((await read('?lang=hi')).json().name,'मंदिर')
  assert.equal((await read('?lang=te')).json().address,'Test street')
  assert.equal((await read('?lang=te&date=2030-01-14')).json().holiday,'మరమ్మతులు')
  const closed = (await read('?lang=hi&date=2030-01-14')).json()
  assert.equal(closed.holiday,'Maintenance')
  assert.deepEqual(closed.hours,[])
  assert.equal((await read('?date=2030-01-07')).json().hours.length,2)
  assert.equal((await read('?date=2030-01-08')).json().status,'closed')
  assert.equal((await read('?lang=fr')).statusCode,400)
  assert.equal((await read('?date=2030-02-30')).statusCode,400)
  assert.equal((await assign(false)).statusCode,200)
  assert.equal((await save()).statusCode,403)
  assert.equal((await call('GET',path+'/access',undefined,staff)).json().role,'STAFF')
  await db.query('UPDATE temples SET published=false WHERE slug=$1',[slug])
  assert.equal((await read()).statusCode,404)
})
