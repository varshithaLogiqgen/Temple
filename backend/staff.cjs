// Local operator utility. The HTTP server never loads owner credentials.
const { Client } = require('pg')
const { randomBytes } = require('node:crypto')
const { createHash } = require('node:crypto')
const { readFileSync } = require('node:fs')
const { normalizeEmail, passwordHash } = require('./dist/security')

function owner() {
  return new Client({host:'127.0.0.1',port:55438,user:'temple_owner',database:'devadarshan',
    password:readFileSync(__dirname+'/.local/admin','utf8').trim()})
}

async function provision(db,email,role,slug) {
  if (!normalizeEmail(email) || email !== normalizeEmail(email)) throw Error('Invalid email')
  const global = role === 'SUPER_ADMIN'
  if (global ? slug : !slug) throw Error('Check temple slug')
  const password = randomBytes(24).toString('base64url')
  const hash = await passwordHash(password)
  await db.query('BEGIN')
  try {
    const {rows:[user]} = await db.query(
      'INSERT INTO accounts(email,password_hash,super_admin) VALUES ($1,$2,$3) RETURNING id',
      [email,hash,global])
    if (!global) {
      const result = await db.query(
        'INSERT INTO memberships SELECT id,$1,$2 FROM temples WHERE slug=$3 AND published',
        [user.id,role,slug])
      if (!result.rowCount) throw Error('Unknown temple')
    }
    await db.query('COMMIT')
    return password
  } catch (err) {
    await db.query('ROLLBACK')
    throw err
  }
}

module.exports = {owner,provision}
if (require.main === module) {
  const db = owner()
  const [, ,input,role,slug] = process.argv
  db.connect().then(async()=>{
    if(role==='link'){
      const email=normalizeEmail(input)
      const code=String(randomBytes(4).readUInt32BE()%100000000).padStart(8,'0')
      const digest=createHash('sha256').update(code).digest('hex')
      const result=await db.query(`INSERT INTO staff_link_codes(code_hash,temple_id,account_id,expires_at)
        SELECT $1,t.id,a.id,now()+interval '10 minutes'
        FROM temples t JOIN memberships m ON m.temple_id=t.id
        JOIN accounts a ON a.id=m.account_id
        WHERE t.slug=$2 AND t.published AND a.email=$3 AND a.enabled AND m.role='TEMPLE_ADMIN'`,
        [digest,slug,email])
      if(!result.rowCount) throw Error('No enabled temple administrator matches')
      console.log('One-time WhatsApp link code (10 minute expiry):',code)
      return
    }
    const password=await provision(db,normalizeEmail(input),role,slug)
    console.log('Save this generated password securely:',password)
  })
    .catch(()=>{console.error('Cannot create account. Check email, role, slug and duplicates.');process.exitCode=1})
    .finally(()=>db.end())
}
