// Local operator utility. The HTTP server never loads owner credentials.
const { Client } = require('pg')
const { randomBytes } = require('node:crypto')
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
  db.connect().then(()=>provision(db,normalizeEmail(input),role,slug))
    .then(password=>console.log('Save this generated password securely:',password))
    .catch(()=>{console.error('Cannot create account. Check email, role, slug and duplicates.');process.exitCode=1})
    .finally(()=>db.end())
}
