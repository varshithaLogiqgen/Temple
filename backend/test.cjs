const test = require('node:test')
const assert = require('node:assert/strict')
const {build} = require('./dist/main')
const {Client} = require('pg')

test('local directory and request limits', async t => {
  const app = await build()
  t.after(()=>app.close())
  const get = url => app.inject({method:'GET',url})
  assert.equal((await get('/health/ready')).statusCode,200)
  const res = await get('/v1/temples/sri-venkateshwara')
  assert.deepEqual(res.json(),{slug:'sri-venkateshwara',name:'Sri Venkateshwara Temple'})
  assert.equal(res.headers['x-content-type-options'],'nosniff')
  assert.equal((await get('/v1/temples/unknown')).statusCode,404)
  assert.equal((await get('/v1/temples/%27')).statusCode,404)
  for(let i=0;i<100;i++) await get('/health/live')
  assert.equal((await get('/health/live')).statusCode,429)
})

test('database permissions and visibility policy',async t=>{
  const db = new Client({connectionString:process.env.DATABASE_URL})
  await db.connect()
  t.after(()=>db.end())
  const {rows} = await db.query(`SELECT current_user AS role,
    row_security_active('temples') AS filtered,
    has_schema_privilege('public','CREATE') AS ddl,
    has_table_privilege('temples','INSERT,UPDATE,DELETE,TRUNCATE') AS writes`)
  assert.deepEqual(rows[0],{role:'temple_api',filtered:true,ddl:false,writes:false})
  const plan = await db.query('EXPLAIN SELECT * FROM temples')
  assert.match(JSON.stringify(plan.rows),/published/)
})
