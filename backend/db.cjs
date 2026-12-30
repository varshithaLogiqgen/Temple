const fs = require('node:fs')
const {execFileSync} = require('node:child_process')
const secret = () => require('node:crypto').randomBytes(32).toString('hex')
const run = (cmd,...args) => execFileSync(cmd,args,{stdio:'inherit'})
const dir = '.local/data'
const ctl = (...args) => run('pg_ctl','-D',dir,'-w',...args)
const start = () => ctl('-l','.local/postgres.log','start')
const action = process.argv[2]
if(action === 'start') start()
else if(action === 'stop') ctl('stop')
else if(action === 'init'){
  if(fs.existsSync('.env')) throw Error('Existing configuration')
  fs.mkdirSync('.local')
  const admin = secret(), password = secret()
  fs.writeFileSync('.local/admin',admin+'\n')
  run('initdb','-D',dir,'-U','temple_owner','--pwfile=.local/admin','-A','scram-sha-256','-E','UTF8','--locale=C')
  fs.appendFileSync(dir+'/postgresql.conf',"\nlisten_addresses='127.0.0.1'\nport=55438\nmax_connections=25\nshared_buffers='64MB'\n")
  start()
  process.env.PGPASSWORD = admin
  const sql = (db,input) => execFileSync('psql',['-X','-w','-h','127.0.0.1','-p','55438','-U','temple_owner','-v','ON_ERROR_STOP=1','-d',db],{input,stdio:['pipe','inherit','inherit']})
  sql('postgres','CREATE DATABASE devadarshan;')
  sql('devadarshan',`CREATE ROLE temple_api LOGIN PASSWORD '${password}' CONNECTION LIMIT 10;
    REVOKE ALL ON DATABASE devadarshan FROM PUBLIC;
    GRANT CONNECT ON DATABASE devadarshan TO temple_api;
    ALTER ROLE temple_api SET statement_timeout='3s';
    ALTER ROLE temple_api SET lock_timeout='1s';`)
  fs.writeFileSync('.env',`DATABASE_URL=postgresql://temple_api:${password}@127.0.0.1:55438/devadarshan\n`,{flag:'wx'})
} else throw Error('Use init, start or stop')
