import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'

export function normalizeEmail(value:unknown) {
  if (typeof value !== 'string') return ''
  const email = value.trim().toLowerCase()
  return email.length <= 254 && /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email) ? email : ''
}

export async function passwordHash(password:string, salt=randomBytes(16).toString('hex')) {
  const key = await new Promise<Buffer>((resolve,reject) => {
    scrypt(password,salt,32,{N:32768,r:8,p:3,maxmem:64*1024*1024},
      (err,result)=>err ? reject(err) : resolve(result))
  })
  return 's1:'+salt+':'+key.toString('hex')
}

export async function matches(password:string, stored?:string) {
  const candidate = await passwordHash(password,stored?.split(':')[1])
  return !!stored && stored.length === candidate.length &&
    timingSafeEqual(Buffer.from(candidate),Buffer.from(stored))
}
