import { Body, Controller, Get, Header, HttpException, NotFoundException,
  Param, Post, Put, Query, Req } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { Access } from './auth'
import { Database } from './database'
import { normalizeEmail } from './security'
import { check, clock, code, date, fields, integer, minutes, text, Session } from './validation'

type Calendar = {
  hours:{day:number,start:string,end:string}[]
  leave:{from:string,to:string}[]
}
type Profile = {
  name:string, qualifications:string[], languages:string[], areas:string[],
  payments:string[], services:{code:string,name:string,pricePaise:number,durationMinutes:number}[]
}

function list(value:unknown,limit:number,required=true): asserts value is string[] {
  check(Array.isArray(value) && (!required || value.length>0) && value.length<=limit)
  for (const entry of value) text(entry,120)
  check(new Set(value).size===value.length)
}

function validateProfile(value:unknown) {
  fields(value,['name','qualifications','languages','areas','payments','services'])
  text(value.name,150)
  list(value.qualifications,20,false)
  list(value.languages,20)
  list(value.areas,100)
  list(value.payments,2)
  for (const lang of value.languages) check(/^[a-z]{2,3}$/.test(lang))
  for (const area of value.areas) code(area)
  for (const method of value.payments) check(method==='online' || method==='offline')
  check(Array.isArray(value.services) && value.services.length>0 && value.services.length<=50)
  const seen = new Set<string>()
  for (const service of value.services) {
    fields(service,['code','name','pricePaise','durationMinutes'])
    code(service.code)
    check(!seen.has(service.code))
    seen.add(service.code)
    text(service.name,120)
    integer(service.pricePaise,0,2147483647)
    integer(service.durationMinutes,1,1439)
  }
}

function validateCalendar(value:unknown) {
  fields(value,['hours','leave'])
  check(Array.isArray(value.hours) && value.hours.length<=56)
  const ends = new Map<number,string>()
  for (const slot of value.hours) {
    fields(slot,['day','start','end'])
    integer(slot.day,1,7)
    const {start,end} = slot
    check(typeof start==='string' && typeof end==='string' && clock.test(start) &&
      clock.test(end) && start<end && start >= (ends.get(slot.day) ?? ''))
    ends.set(slot.day,end)
  }
  check(Array.isArray(value.leave) && value.leave.length<=366)
  let previous = ''
  for (const range of value.leave) {
    fields(range,['from','to'])
    date(range.from)
    date(range.to)
    check(range.from>previous && range.to>=range.from)
    previous = range.to
  }
}

// Return working windows only. There is no reservation or payment in this module.
function view(row:{code:string,profile:Prisma.JsonValue,calendar:Prisma.JsonValue},
  when?:string,service?:string) {
  const {name,qualifications,languages,areas,payments,services} = row.profile as unknown as Profile
  const base = {code:row.code,name,qualifications,languages,areas,payments,currency:'INR'}
  const matching = services.filter(s=>!service || s.code===service)
  if (!when) return {...base,services:matching}
  const {hours,leave} = row.calendar as unknown as Calendar
  const day = new Date(when).getUTCDay() || 7
  const windows = leave.some(r=>r.from<=when && r.to>=when) ? [] : hours.filter(h=>h.day===day)
  return {...base,date:when,timeZone:'Asia/Kolkata',services:matching.map(s=>({
    ...s,windows:windows.filter(h=>minutes(h.end)-minutes(h.start)>=s.durationMinutes)
      .map(({start,end})=>({start,end}))
  }))}
}

@Controller('v1/temples/:slug')
export class Poojaris {
  constructor(private db:Database) {}

  private async save(req:Session,slug:string,item:string,action:'create'|'profile'|'calendar',body:unknown) {
    code(item)
    const creating = action==='create'
    fields(body,creating ? ['email','code','profile','active','calendar'] :
      action==='profile' ? ['revision','profile','active'] : ['revision','calendar'])
    let revision = 0
    if (creating) {
      const email = normalizeEmail(body.email)
      check(email)
      body.email = email
    } else {
      integer(body.revision,1,2147483646)
      revision = body.revision
    }
    if (action!=='calendar') {
      check(typeof body.active==='boolean')
      validateProfile(body.profile)
    }
    if (action!=='profile') validateCalendar(body.calendar)
    const [result] = await this.db.$queryRaw<{status:number}[]>`
      SELECT public.save_poojari(${req.digest},${slug},${item},${action},${JSON.stringify(body)}::jsonb) AS status`
    if (result.status>=400) throw new HttpException(result.status===409 ?
      (creating ? 'Duplicate profile or ineligible account' : 'Stale revision') :
      'Poojari operation rejected',result.status)
    return {code:item,revision:revision+1}
  }

  @Access('poojaris:manage')
  @Post('poojaris')
  create(@Req() req:Session,@Param('slug') slug:string,@Body() body:{code:string}) {
    return this.save(req,slug,body?.code,'create',body)
  }

  @Access('poojaris:manage')
  @Put('poojaris/:code')
  edit(@Req() req:Session,@Param('slug') slug:string,@Param('code') item:string,@Body() body:unknown) {
    return this.save(req,slug,item,'profile',body)
  }

  @Access('calendar:write')
  @Put('poojaris/:code/calendar')
  calendar(@Req() req:Session,@Param('slug') slug:string,@Param('code') item:string,@Body() body:unknown) {
    return this.save(req,slug,item,'calendar',body)
  }

  @Access('calendar:write')
  @Get('admin/poojaris')
  @Header('Cache-Control','no-store')
  async manage(@Req() req:{role:string,user:{id:string}},@Param('slug') slug:string,
    @Query('after') after?:string) {
    if (after!==undefined) code(after)
    const rows = await this.db.poojari.findMany({
      where:{membership:{temple:{slug,published:true}},
        accountId:req.role==='POOJARI' ? req.user.id : undefined,code:after ? {gt:after} : undefined},
      select:{code:true,revision:true,active:true,profile:true,calendar:true,
        membership:{select:{role:true,account:{select:{email:true,enabled:true}}}}},
      orderBy:{code:'asc'},take:26
    })
    return {items:rows.slice(0,25),next:rows.length>25 ? rows[24].code : null}
  }

  @Access('public')
  @Get(['poojaris','poojaris/:code'])
  async directory(@Param('slug') slug:string,@Param('code') item?:string,@Query() query?:Record<string,string>) {
    fields(query,['date','service','area','language','payment','after'])
    const {date:when,service,area,language,payment,after} = query
    if (when!==undefined) date(when)
    for (const key of [item,service,area,after]) if (key!==undefined) code(key)
    if (language!==undefined) check(typeof language==='string' && /^[a-z]{2,3}$/.test(language))
    if (payment!==undefined) check(payment==='online'||payment==='offline')
    const filters:Prisma.PoojariWhereInput[] = []
    for (const [key,value] of Object.entries({areas:area,languages:language,payments:payment})) {
      if (value) filters.push({profile:{path:[key],array_contains:[value]}})
    }
    if (service) filters.push({profile:{path:['services'],array_contains:[{code:service}]}})
    const site = await this.db.temple.findUnique({where:{slug,published:true},select:{id:true}})
    if (!site) throw new NotFoundException()
    const rows = await this.db.poojari.findMany({
      where:{templeId:site.id,active:true,code:item ?? (after ? {gt:after} : undefined),
        membership:{role:'POOJARI',account:{enabled:true}},AND:filters},
      select:{code:true,profile:true,calendar:true},orderBy:{code:'asc'},take:item ? 1 : 26
    })
    if (item && !rows.length) throw new NotFoundException()
    const items = rows.slice(0,25).map(row=>view(row,when,service))
    return item ? items[0] : {items,next:rows.length>25 ? rows[24].code : null}
  }
}
