import { Body, Controller, Get, Header, HttpException, NotFoundException,
  Param, Post, Put, Query, Req } from '@nestjs/common'
import { Access } from './auth'
import { Database } from './database'
import { check, clock, date, fields, languages, text, Session } from './validation'

type Translation = {name:string, description?:string, materials?:string[]}
type Details = {
  en:Translation, hi?:Translation, te?:Translation,
  pricePaise:number, dailyLimit:number, durationMinutes:number,
  schedule:{day:number,start:string}[],
  festivals:{date:string,pricePaise:number}[]
}
type Calendar = {
  hours?:{day:number,open:string,close:string}[],
  holidays?:{date:string}[]
}

function code(value:unknown): asserts value is string {
  text(value,64)
  check(/^[a-z0-9]+(-[a-z0-9]+)*$/.test(value))
}

function integer(value:unknown,min:number,max:number): asserts value is number {
  check(typeof value==='number' && Number.isInteger(value) && value>=min && value<=max)
}

function minutes(time:string) {
  return Number(time.slice(0,2))*60+Number(time.slice(3))
}

function validate(value:unknown): asserts value is Details {
  fields(value,[...languages,'pricePaise','dailyLimit','durationMinutes','schedule','festivals'])
  integer(value.pricePaise,0,2147483647)
  integer(value.dailyLimit,1,1000000)
  integer(value.durationMinutes,1,1439)
  for (const lang of languages) {
    const info = value[lang]
    if (info===undefined && lang!=='en') continue
    fields(info,['name','description','materials'])
    text(info.name,150)
    if (lang==='en' || info.description!==undefined) text(info.description,2000)
    if (lang==='en' || info.materials!==undefined) {
      check(Array.isArray(info.materials) && info.materials.length<=50)
      for (const material of info.materials) text(material,120)
    }
  }
  const {schedule,festivals} = value
  check(Array.isArray(schedule) && schedule.length>0 && schedule.length<=168)
  const ends = new Map<number,number>()
  for (const slot of schedule) {
    fields(slot,['day','start'])
    integer(slot.day,1,7)
    check(typeof slot.start==='string' && clock.test(slot.start))
    const start = minutes(slot.start)
    const end = start+value.durationMinutes
    check(start >= (ends.get(slot.day) ?? 0) && end<1440)
    ends.set(slot.day,end)
  }
  check(Array.isArray(festivals) && festivals.length<=366)
  const seen = new Set<string>()
  for (const special of festivals) {
    fields(special,['date','pricePaise'])
    date(special.date)
    integer(special.pricePaise,0,2147483647)
    check(!seen.has(special.date))
    seen.add(special.date)
  }
}

function publicView(item:string, details:Details, calendar:Calendar, lang:string, when?:string) {
  const {durationMinutes,dailyLimit,pricePaise,schedule,festivals} = details
  const info = lang==='te' ? details.te : lang==='hi' ? details.hi : details.en
  const base = {code:item,...details.en,...info,durationMinutes,dailyLimit,currency:'INR',timeZone:'Asia/Kolkata'}
  if (!when) return {...base,pricePaise,schedule,festivals}
  const special = festivals.find(f=>f.date===when)
  const day = new Date(when).getUTCDay() || 7
  const closed = calendar.holidays?.some(h=>h.date===when)
  const starts = closed ? [] : schedule.filter(slot=>slot.day===day &&
    calendar.hours?.some(h=>h.day===day && h.open<=slot.start &&
      minutes(slot.start)+durationMinutes<=minutes(h.close))).map(slot=>slot.start)
  return {...base,date:when,pricePaise:special?.pricePaise ?? pricePaise,
    festivalPrice:!!special,starts,status:closed ? 'closed' : !calendar.hours ? 'unknown' :
      starts.length ? 'scheduled' : 'unavailable'}
}

@Controller('v1/temples/:slug')
export class Poojas {
  constructor(private db:Database) {}

  private async save(req:Session,slug:string,item:string,revision:number,body:unknown) {
    code(item)
    fields(body,revision ? ['revision','active','details'] : ['code','active','details'])
    check(typeof body.active==='boolean')
    validate(body.details)
    const [result] = await this.db.$queryRaw<{status:number}[]>`
      SELECT public.save_pooja(${req.digest},${slug},${item},${revision}::integer,
        ${body.active},${JSON.stringify(body.details)}::jsonb) AS status`
    if (result.status>=400) throw new HttpException(result.status===409 ?
      'Duplicate code or stale revision' : 'Pooja operation rejected',result.status)
    return {code:item,revision:revision+1}
  }

  @Access('poojas:manage')
  @Post('poojas')
  create(@Req() req:Session,@Param('slug') slug:string,@Body() body:{code:string}) {
    return this.save(req,slug,body?.code,0,body)
  }

  @Access('poojas:manage')
  @Put('poojas/:code')
  replace(@Req() req:Session,@Param('slug') slug:string,@Param('code') item:string,
    @Body() body:{revision:number}) {
    integer(body?.revision,1,2147483646)
    return this.save(req,slug,item,body.revision,body)
  }

  private async load(slug:string,admin:boolean,after?:string,item?:string) {
    if (after!==undefined) code(after)
    if (item!==undefined) code(item)
    const temple = await this.db.temple.findUnique({
      where:{slug,published:true},
      select:{profile:true,poojas:{
        where:{active:admin ? undefined : true,code:item ?? (after ? {gt:after} : undefined)},
        orderBy:{code:'asc'},take:item ? 1 : 26,
        select:{code:true,revision:true,active:true,details:true}
      }}
    })
    if (!temple || (item && !temple.poojas.length)) throw new NotFoundException()
    const items = temple.poojas.slice(0,25)
    return {items,next:temple.poojas.length>25 ? items[24].code : null,
      calendar:temple.profile as unknown as Calendar}
  }

  @Access('poojas:manage')
  @Header('Cache-Control','no-store')
  @Get('admin/poojas')
  async manage(@Param('slug') slug:string,@Query('after') after?:string) {
    const {items,next} = await this.load(slug,true,after)
    return {items,next}
  }

  @Access('public')
  @Get(['poojas','poojas/:code'])
  async read(@Param('slug') slug:string,@Param('code') item?:string,
    @Query('lang') lang='en',@Query('date') when?:string,@Query('after') after?:string) {
    check(languages.includes(lang))
    if (when!==undefined) date(when)
    const {items,next,calendar} = await this.load(slug,false,after,item)
    const results = items.map(row=>publicView(row.code,row.details as unknown as Details,calendar,lang,when))
    return item ? results[0] : {items:results,next}
  }
}
