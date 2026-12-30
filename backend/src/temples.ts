import { BadRequestException, Body, Controller, Get, HttpException, NotFoundException,
  Param, Post, Put, Query, Req } from '@nestjs/common'
import { Access } from './auth'
import { Database } from './database'
import { normalizeEmail } from './security'

type Fields = Record<string,unknown>
type Session = {digest:string}
const languages = ['en','te','hi']
const clock = /^([01]\d|2[0-3]):[0-5]\d$/

function check(ok:unknown): asserts ok {
  if (!ok) throw new BadRequestException('Invalid temple data')
}

function fields(value:unknown, allowed:string[]): asserts value is Fields {
  check(value && typeof value === 'object' && !Array.isArray(value))
  check(Object.keys(value).every(key=>allowed.includes(key)))
}

function text(value:unknown, limit:number): asserts value is string {
  check(typeof value === 'string' && value.trim() && value.length <= limit &&
    !/[<>\x00-\x08\x0b-\x1f]/.test(value))
}

function date(value:unknown): asserts value is string {
  check(typeof value === 'string' && /^[1-9]\d{3}-\d\d-\d\d$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value))
}

function validateProfile(value:unknown) {
  fields(value,['revision','profile'])
  const {revision,profile} = value
  check(typeof revision === 'number' && Number.isInteger(revision) && revision>0 && revision<2147483647)
  fields(profile,[...languages,'phone','hours','holidays'])
  check(profile.en)
  for (const lang of languages) {
    const info = profile[lang]
    if (info === undefined) continue
    fields(info,['name','description','address'])
    text(info.name,150)
    if (info.description !== undefined) text(info.description,2000)
    if (info.address !== undefined) text(info.address,400)
  }
  if (profile.phone !== undefined)
    check(typeof profile.phone === 'string' && /^\+[1-9]\d{7,14}$/.test(profile.phone))

  const {hours,holidays} = profile
  check(Array.isArray(hours) && hours.length <= 56)
  const ends = new Map<number,string>()
  for (const slot of hours) {
    fields(slot,['day','open','close'])
    const {day,open,close} = slot
    check(typeof day==='number' && Number.isInteger(day) && day>=1 && day<=7)
    check(typeof open==='string' && typeof close==='string' && clock.test(open) &&
      clock.test(close) && open<close && open >= (ends.get(day) ?? ''))
    ends.set(day,close)
  }
  check(Array.isArray(holidays) && holidays.length<=366)
  const seen = new Set<string>()
  for (const holiday of holidays) {
    fields(holiday,['date',...languages])
    date(holiday.date)
    check(!seen.has(holiday.date))
    seen.add(holiday.date)
    text(holiday.en,120)
    for (const lang of ['hi','te']) if (holiday[lang] !== undefined) text(holiday[lang],120)
  }
}

type Info = {name:string,address?:string,description?:string}
type Profile = Record<string,Info> & {
  phone?:string, hours?:{day:number,open:string,close:string}[],
  holidays?:({date:string}&Record<string,string>)[]
}

@Controller('v1/temples')
export class Temples {
  constructor(private db:Database) {}

  private async write(req:Session,action:string,slug:string,body:unknown) {
    const [row] = await this.db.$queryRaw<{status:number}[]>`
      SELECT public.manage_temple(${req.digest},${action},${slug},${JSON.stringify(body)}::jsonb) AS status`
    if (row.status>=400) throw new HttpException(row.status===409 ?
      'Duplicate slug or stale revision' : 'Temple operation rejected',row.status)
    return {slug}
  }

  @Access('super')
  @Post()
  create(@Req() req:Session,@Body() body:unknown) {
    fields(body,['slug','name'])
    text(body.name,150)
    text(body.slug,64)
    check(/^[a-z0-9]+(-[a-z0-9]+)*$/.test(body.slug))
    return this.write(req,'create',body.slug,body)
  }

  @Access('public')
  @Get(':slug/profile')
  async read(@Param('slug') slug:string,@Query('lang') lang?:string,@Query('date') when?:string) {
    if (lang !== undefined) check(languages.includes(lang))
    if (when !== undefined) date(when)
    const temple = await this.db.temple.findUnique({where:{slug,published:true},
      select:{name:true,revision:true,profile:true}})
    if (!temple) throw new NotFoundException()
    const data = temple.profile as unknown as Profile
    const profile = {en:{name:temple.name},hours:[],holidays:[],...data}
    const base = {slug,revision:temple.revision,timeZone:'Asia/Kolkata'}
    if (!lang && !when) return {...base,profile}
    const language = lang ?? 'en'
    const info = {...profile.en,...data[language]}
    const holidays = profile.holidays.map(h=>({date:h.date,name:h[language] ?? h.en}))
    const result = {...base,...info,phone:data.phone}
    if (!when) return {...result,hours:profile.hours,holidays}
    const holiday = holidays.find(h=>h.date===when)
    const day = new Date(when).getUTCDay() || 7
    const hours = holiday ? [] : profile.hours.filter(slot=>slot.day===day)
    return {...result,date:when,hours,holiday:holiday?.name ?? null,
      status:holiday ? 'closed' : !data.hours ? 'unknown' : hours.length ? 'scheduled' : 'closed'}
  }

  @Access('temple:manage')
  @Put(':slug/profile')
  async update(@Req() req:Session,@Param('slug') slug:string,@Body() body:unknown) {
    validateProfile(body)
    await this.write(req,'profile',slug,body)
    return {slug,revision:(body as {revision:number}).revision+1}
  }

  @Access('super')
  @Put(':slug/admin')
  assign(@Req() req:Session,@Param('slug') slug:string,@Body() body:unknown) {
    fields(body,['email','assigned'])
    const email = normalizeEmail(body.email)
    check(email && typeof body.assigned==='boolean')
    return this.write(req,body.assigned?'grant':'revoke',slug,{email})
  }
}
