const test = require('node:test')
const assert = require('node:assert/strict')
const {randomUUID} = require('node:crypto')
const {build} = require('./dist/main')
const {owner,provision} = require('./staff.cjs')

test('staff authentication, permissions, expiry and temple isolation',async t=>{
  const db = owner()
  await db.connect()
  const app = await build()
  const slug = randomUUID(), other = randomUUID()
  const email = slug+'@example.invalid'
  t.after(async()=>{
    await app.close()
    try {
      await db.query('DELETE FROM accounts WHERE email=$1',[email])
      await db.query('DELETE FROM temples WHERE slug IN ($1,$2)',[slug,other])
    } finally { await db.end() }
  })
  await db.query("INSERT INTO temples(slug,name,published) VALUES ($1,'A',true),($2,'B',true)",[slug,other])
  const password = await provision(db,email,'TEMPLE_ADMIN',slug)
  let token
  const get = url=>app.inject({url:'/v1/'+url,headers:token?{authorization:'Bearer '+token}:{}})
  const login = password=>app.inject({url:'/v1/auth/login',method:'POST',payload:{email,password,superAdmin:true}})
  const team = 'temples/'+slug+'/team'
  assert.equal((await get(team)).statusCode,401)
  assert.equal((await login('wrong')).statusCode,401)
  const res = await login(password)
  assert.equal(res.statusCode,200)
  token = res.json().token
  assert.equal((await get('auth/me')).json().superAdmin,false)
  assert.deepEqual((await get(team)).json(),[{role:'TEMPLE_ADMIN',account:{email,enabled:true}}])
  assert.equal((await get('temples/'+other+'/team')).statusCode,403)
  for(const role of ['STAFF','POOJARI','ACCOUNTANT']){
    await db.query('UPDATE memberships SET role=$1 WHERE account_id=(SELECT id FROM accounts WHERE email=$2)',[role,email])
    assert.equal((await get(team)).statusCode,403)
    assert.equal((await get('temples/'+slug+'/access')).json().role,role)
  }
  const logout = await app.inject({method:'POST',url:'/v1/auth/logout',headers:{authorization:'Bearer '+token}})
  assert.equal(logout.statusCode,204)
  assert.equal((await get('auth/me')).statusCode,401)
  token = (await login(password)).json().token
  assert.ok(token)
  await db.query('UPDATE sessions SET expires_at=now() WHERE account_id=(SELECT id FROM accounts WHERE email=$1)',[email])
  assert.equal((await get('auth/me')).statusCode,401)
  token = (await login(password)).json().token
  assert.ok(token)
  await db.query('UPDATE accounts SET enabled=false WHERE email=$1',[email])
  assert.equal((await get('auth/me')).statusCode,401)
  assert.equal((await login(password)).statusCode,401)
  assert.equal((await login(password)).statusCode,429)
})
