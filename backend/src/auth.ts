import { Body, CanActivate, Controller, ExecutionContext, ForbiddenException, Get,
  Header, HttpCode, HttpException, Injectable, Param, Post, Req, SetMetadata,
  UnauthorizedException } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { createHash, randomBytes } from 'node:crypto'
import { StaffRole } from '@prisma/client'
import { Database } from './database'
import { matches, normalizeEmail } from './security'

const permissions = {
  TEMPLE_ADMIN:['temple:manage','poojas:manage','poojaris:manage','calendar:write','team:read','bookings:manage','bookings:read','payments:read','payments:record'],
  STAFF:['bookings:manage','bookings:read'],
  POOJARI:['assignments:own','calendar:write','bookings:read'],
  ACCOUNTANT:['payments:read','payments:record']
} as const satisfies Record<StaffRole, readonly string[]>
type Permission = typeof permissions[StaffRole][number]
type Access = 'public' | 'authenticated' | 'member' | 'super' | Permission
export const Access = (value:Access) => SetMetadata('access',value)
const digest = (value:string) => createHash('sha256').update(value).digest('hex')
type RequestContext = {
  headers:{authorization?:string}, params:{slug?:string},
  user:{id:string,email:string,superAdmin:boolean}, digest:string,
  role?:StaffRole | 'SUPER_ADMIN', permissions?:readonly string[]
}

@Injectable()
export class Guard implements CanActivate {
  constructor(private db:Database, private reflector:Reflector) {}

  async canActivate(ctx:ExecutionContext) {
    const access = this.reflector.get<Access>('access',ctx.getHandler())
    if (!access) return false
    if (access === 'public') return true
    const req = ctx.switchToHttp().getRequest<RequestContext>()
    const token = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization ?? '')?.[1]
    if (!token) throw new UnauthorizedException()
    req.digest = digest(token)
    const [account] = await this.db.$queryRaw<RequestContext['user'][]>`
      SELECT a.id, a.email, a.super_admin AS "superAdmin"
      FROM sessions s JOIN accounts a ON a.id=s.account_id
      WHERE s.digest=${req.digest} AND s.expires_at > now() AND a.enabled`
    if (!account) throw new UnauthorizedException()
    const {id,email,superAdmin} = account
    req.user = {id,email,superAdmin}
    if (access === 'super') return superAdmin
    if (access === 'authenticated') return true
    const slug = req.params.slug
    if (!slug) throw new ForbiddenException()
    const temple = await this.db.temple.findUnique({
      where:{slug, published:true},
      select:{memberships:{where:{accountId:id},select:{role:true}}}
    })
    if (!temple) throw new ForbiddenException()
    req.role = superAdmin ? 'SUPER_ADMIN' : temple.memberships[0]?.role
    if (!req.role) throw new ForbiddenException()
    req.permissions = req.role === 'SUPER_ADMIN' ? [...new Set(Object.values(permissions).flat())] : permissions[req.role]
    return access === 'member' || req.permissions.includes(access)
  }
}

@Controller('v1')
export class Auth {
  constructor(private db:Database) {}
  private active = 0
  private attempts = new Map<string,number[]>()

  @Post('auth/login')
  @Access('public')
  @HttpCode(200)
  @Header('Cache-Control','no-store')
  async login(@Body() body:{email?:unknown,password?:unknown}) {
    const email = normalizeEmail(body?.email)
    const password = body?.password
    if (!email || typeof password !== 'string' || !password.length || password.length > 256)
      throw new UnauthorizedException()
    const now = Date.now()
    for (const [key,times] of this.attempts)
      if (times[times.length-1] <= now-60000) this.attempts.delete(key)
    const recent = (this.attempts.get(email) ?? []).filter(time=>time>now-60000)
    if (recent.length >= 5 || this.active >= 3) throw new HttpException('Try again later',429)
    this.attempts.set(email,[...recent,now])
    this.active++
    try {
      const account = await this.db.account.findUnique({where:{email}})
      if (!await matches(password,account?.passwordHash) || !account?.enabled)
        throw new UnauthorizedException()
      const token = randomBytes(32).toString('hex')
      await this.db.$executeRaw`DELETE FROM sessions WHERE expires_at <= now()`
      const [issued] = await this.db.$queryRaw<{expiresAt:Date}[]>`
        INSERT INTO sessions(digest,account_id,expires_at)
        SELECT ${digest(token)},id,now()+interval '8 hours' FROM accounts
        WHERE id=${account.id}::uuid AND enabled AND password_hash=${account.passwordHash}
        RETURNING expires_at AS "expiresAt"`
      if (!issued) throw new UnauthorizedException()
      const {expiresAt} = issued
      return {token,expiresAt}
    } finally { this.active-- }
  }

  @Get('auth/me')
  @Access('authenticated')
  @Header('Cache-Control','no-store')
  me(@Req() req:RequestContext) { return req.user }

  @Post('auth/logout')
  @Access('authenticated')
  @HttpCode(204)
  async logout(@Req() req:RequestContext) {
    await this.db.session.deleteMany({where:{digest:req.digest}})
  }

  @Get('temples/:slug/access')
  @Access('member')
  @Header('Cache-Control','no-store')
  access(@Req() req:RequestContext) { return {role:req.role,permissions:req.permissions} }

  @Get('temples/:slug/team')
  @Access('team:read')
  @Header('Cache-Control','no-store')
  team(@Param('slug') slug:string) {
    return this.db.membership.findMany({
      where:{temple:{slug,published:true}},
      select:{role:true,account:{select:{email:true,enabled:true}}},
      orderBy:{accountId:'asc'},take:100
    })
  }
}
