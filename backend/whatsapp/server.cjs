const http = require('node:http')
const {createHmac,timingSafeEqual} = require('node:crypto')
const {Pool} = require('pg')
const {dialog} = require('./dialog.cjs')
const {adminDialog,adminMenu}=require('./admin.cjs')
const {mode}=require('./mode.cjs')
const {classify}=require('./intent.cjs')

function backend(env,base,simulation) {
  const path='/v1/temples/'+env.WAHA_TEMPLE
  async function call(url,data,token) {
    const response=await fetch(base+url,{
      method:data?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(5000),
      headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
      body:data?JSON.stringify(data):undefined
    })
    if (response.status===409) return null
    if (!response.ok) throw Error('Temple API '+response.status)
    return response.json()
  }
  let session,login
  async function authorize() {
    const auth=await call('/v1/auth/login',{email:env.BOT_EMAIL,password:env.BOT_PASSWORD})
    const access=await call(path+'/access',null,auth.token)
    if (access.role!=='STAFF') throw Error('Use a dedicated STAFF account')
    return auth
  }
  return {
    booking:!!(env.BOT_EMAIL && env.BOT_PASSWORD),
    get online(){return simulation && env.NODE_ENV==='test' && env.MOCK_PAYMENTS==='true'},
    get:url=>call(path+url),
    quote:data=>call(path+'/bookings/availability',data),
    async book(data) {
      if (!session || Date.parse(session.expiresAt)<Date.now()+30000) {
        login??=authorize().finally(()=>{login=null})
        session=await login
      }
      return call(path+'/bookings',data,session.token)
    }
  }
}

function createBridge(env,testBackend) {
  if(env.WAHA_ENABLED!=='true'||!env.WAHA_SESSION||!env.WAHA_API_KEY||
     !/^[a-z0-9-]{1,64}$/.test(env.WAHA_TEMPLE||'')||!env.DATABASE_URL||
     !env.WAHA_SECRET||env.WAHA_SECRET.length<32) throw Error('Missing WAHA configuration')
  const target=new URL(env.WAHA_URL)
  if(target.protocol!=='https:' && !(target.protocol==='http:' && ['127.0.0.1','localhost'].includes(target.hostname)))
    throw Error('Use local WAHA or HTTPS')
  const db=new Pool({connectionString:env.DATABASE_URL,max:4,connectionTimeoutMillis:3000})
  const api=backend(env,testBackend || 'http://127.0.0.1:3105',!!testBackend)
  const hash=value=>createHmac('sha256',env.WAHA_SECRET).update(value).digest('hex')
  const cleanup=async()=>{
    await db.query('DELETE FROM whatsapp_chats WHERE expires_at<=now()')
    await db.query('DELETE FROM whatsapp_events WHERE expires_at<=now()')
  }
  const timer=setInterval(()=>cleanup().catch(()=>console.error('Chat cleanup failed')),60000)
  timer.unref()

  async function processMessage(event) {
    const p=event?.payload
    const control=event?.event==='message.any' && p?.fromMe===true && p?.source!=='api' &&
      typeof p.body==='string' && /^#(manual|auto)$/i.test(p.body.trim())
    const chat=control?p.to:p?.from
    if(!p||(!control&&(event.event!=='message'||p.fromMe!==false))||event.session!==env.WAHA_SESSION||
       typeof p.id!=='string'||!p.id||typeof p.body!=='string'||!p.body.trim()||p.body.length>500||
       typeof chat!=='string'||!/^\d{5,20}@(c\.us|lid)$/.test(chat)||p.replyTo||p.hasMedia||
       !Number.isFinite(p.timestamp)||Math.abs(Date.now()/1000-p.timestamp)>300) return
    const setting=testBackend?'menu':mode()
    const key=hash(JSON.stringify([event.session,env.WAHA_TEMPLE,chat]))
    const id=hash(key+p.id)
    const client=await db.connect()
    try {
      await client.query('BEGIN')
      if(setting==='auto') await client.query("SET LOCAL lock_timeout='8s'")
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,3))',[key])
      const inserted=await client.query('INSERT INTO whatsapp_events(event_key) VALUES($1) ON CONFLICT DO NOTHING',[id])
      if (!inserted.rowCount) {await client.query('COMMIT');return}
      const link=/^LINK\s+(\d{8})$/i.exec(p.body.trim())
      if(link && !control && p.fromMe===false) {
        const digest=require('node:crypto').createHash('sha256').update(link[1]).digest('hex')
        const {rows}=await client.query(`DELETE FROM staff_link_codes c
          USING temples t,memberships m,accounts a
          WHERE c.code_hash=$1 AND c.expires_at>now() AND t.id=c.temple_id
            AND t.slug=$2 AND t.published AND m.temple_id=t.id AND m.account_id=c.account_id
            AND m.role='TEMPLE_ADMIN' AND a.id=c.account_id AND a.enabled
          RETURNING c.account_id,c.temple_id`,[digest,env.WAHA_TEMPLE])
        if(rows.length) {
          await client.query(`INSERT INTO whatsapp_staff(temple_id,account_id,chat_id)
            VALUES($1,$2,$3) ON CONFLICT(temple_id,account_id)
            DO UPDATE SET chat_id=excluded.chat_id,linked_at=now()`,[rows[0].temple_id,rows[0].account_id,chat])
          await client.query('COMMIT')
          await fetch(new URL('/api/sendText',target),{method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),
            headers:{'X-Api-Key':env.WAHA_API_KEY,'Content-Type':'application/json'},
            body:JSON.stringify({session:event.session,chatId:chat,text:'✅ Temple administrator WhatsApp linked successfully.\nSend *TEMPLE* to manage temple details.'})})
          return
        }
        await client.query('COMMIT')
        return
      }
      const {rows}=await client.query('SELECT state FROM whatsapp_chats WHERE chat_key=$1 AND expires_at>now()',[key])
      const input=p.body.trim()
      const state=rows[0]?.state
      let result
      let isAdminCommand=false
      const adminStart=/^(temple|setup|admin)$/i.test(input)
      if(!control&&(state?.admin===true||adminStart)) {
        const linked=await client.query(`SELECT 1 FROM whatsapp_staff w
          JOIN temples t ON t.id=w.temple_id AND t.published
          JOIN memberships m ON m.temple_id=w.temple_id AND m.account_id=w.account_id
            AND m.role='TEMPLE_ADMIN'
          JOIN accounts a ON a.id=w.account_id AND a.enabled
          WHERE w.chat_id=$1 AND t.slug=$2 LIMIT 1`,[chat,env.WAHA_TEMPLE])
        if(linked.rowCount) {
          isAdminCommand=true
          const {rows:sites}=await client.query('SELECT name,revision,profile FROM temples WHERE slug=$1 AND published',[env.WAHA_TEMPLE])
          const row=sites[0]
          const profile={...(row.profile||{}),en:{...(row.profile?.en||{}),name:row.name},
            hours:row.profile?.hours||[],holidays:row.profile?.holidays||[],languages:row.profile?.languages||['te','en','hi']}
          result=adminDialog(state,input,profile)
          if(result?.profile) {
            const saved=await client.query(`SELECT public.whatsapp_update_profile($1,$2,$3,$4::jsonb) AS status`,
              [chat,env.WAHA_TEMPLE,row.revision,JSON.stringify(result.profile)])
            delete result.profile
            if(saved.rows[0].status===409) {
              const {rows:fresh}=await client.query('SELECT name,profile FROM temples WHERE slug=$1 AND published',[env.WAHA_TEMPLE])
              const current={...(fresh[0].profile||{}),en:{...(fresh[0].profile?.en||{}),name:fresh[0].name},
                hours:fresh[0].profile?.hours||[],holidays:fresh[0].profile?.holidays||[],languages:fresh[0].profile?.languages||['te','en','hi']}
              result=adminMenu(current,state.lang,'⚠️ Temple details changed elsewhere. Please review and try again.')
            } else if(saved.rows[0].status!==200) {
              result={state:null,reply:'⚠️ Temple admin access is no longer active. Contact the temple owner.'}
            }
          }
        } else if(state?.admin===true) {
          result={state:null,reply:'⚠️ Temple admin access is no longer active. Contact the temple owner.'}
        }
      }
      if(!result) {
        if(control) result={state:input.toLowerCase()==='#manual'?{step:'operator'}:null}
        else if(setting==='manual') result={}
        else if(state?.step==='operator') result={}
        else result=await dialog(state,input,api,chat.endsWith('@c.us')?'+'+chat.split('@')[0]:null,
          setting==='auto'?classify:null)
      }
      if (result.state===null) await client.query('DELETE FROM whatsapp_chats WHERE chat_key=$1',[key])
      else if(result.state) await client.query(`INSERT INTO whatsapp_chats VALUES($1,$2,now()+$3::interval)
        ON CONFLICT(chat_key) DO UPDATE SET state=excluded.state,expires_at=excluded.expires_at`,
        [key,result.state,control?'24 hours':'15 minutes'])
      await client.query('COMMIT')
      if (!result.reply || (!testBackend && mode()==='manual' && !isAdminCommand)) return
      // Claim before sending. Never retry an ambiguous outbound request on this shared number.
      const sent=await fetch(new URL('/api/sendText',target),{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),
        headers:{'X-Api-Key':env.WAHA_API_KEY,'Content-Type':'application/json'},
        body:JSON.stringify({session:event.session,chatId:p.from,text:result.reply})
      })
      await sent.body?.cancel()
      if(!sent.ok) console.error('WAHA delivery failed',sent.status)
      else console.log(new Date().toISOString(),'WAHA accepted reply',sent.status)
    } catch(err) {
      await client.query('ROLLBACK')
      throw err
    } finally {client.release()}
  }

  const server=http.createServer(async(req,res)=>{
    const finish=status=>{res.writeHead(status);res.end()}
    if(req.method!=='POST'||req.url!=='/waha') return finish(404)
    try {
      const chunks=[]
      let size=0
      for await(const chunk of req) {
        size+=chunk.length
        if(size>262144) return finish(413)
        chunks.push(chunk)
      }
      const raw=Buffer.concat(chunks)
      const signature=req.headers['x-webhook-hmac']
      if(req.headers['x-webhook-hmac-algorithm']!=='sha512'||!/^([a-f0-9]{128})$/i.test(signature||'')||
        !timingSafeEqual(Buffer.from(signature,'hex'),createHmac('sha512',env.WAHA_SECRET).update(raw).digest()))
        return finish(401)
      await processMessage(JSON.parse(raw.toString()))
      finish(204)
    } catch(err) {
      console.error('Webhook failed',err.name)
      finish(err instanceof SyntaxError?400:503)
    }
  })
  server.requestTimeout=10000
  if(env.WAHA_TRANSPORT==='websocket') {
    const {subscribe}=require('./subscribe.cjs')
    server.once('listening',()=>{
      const stop=subscribe(env,processMessage)
      server.once('close',stop)
    })
  }
  server.on('close',()=>{clearInterval(timer);db.end()})
  return server
}

if(require.main===module) createBridge(process.env).listen(3106,'127.0.0.1')
module.exports={createBridge}
