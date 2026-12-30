import { Body, Controller, Get, Header, HttpCode, HttpException, Param, Post, Query, Req } from '@nestjs/common'
import { Access } from './auth'
import { Database } from './database'
import { Prisma } from '@prisma/client'
import { check, clock, code, date, fields, integer, Session, text, uuid } from './validation'

function slot(day:unknown,start:unknown) {
  date(day)
  check(typeof start==='string' && clock.test(start))
}

function validate(value:unknown,booking:boolean) {
  const allowed = ['kind','code','date','start','payment']
  if (booking) allowed.push('name','phone')
  fields(value,[...allowed,'area','service','address'])
  check(value.kind==='pooja' || value.kind==='poojari')
  if (value.kind==='poojari') {
    allowed.push('area','service')
    code(value.area)
    code(value.service)
    if (booking) {
      allowed.push('address')
      text(value.address,400)
    }
  }
  fields(value,allowed)
  code(value.code)
  slot(value.date,value.start)
  check(value.payment==='online' || (value.kind==='poojari' && value.payment==='offline'))
  if (booking) {
    text(value.name,150)
    check(typeof value.phone==='string' && /^\+[1-9]\d{7,14}$/.test(value.phone))
  }
}

@Controller('v1/temples/:slug/bookings')
export class Bookings {
  constructor(private db:Database) {}

  private async command(session:string,slug:string,action:string,payload:unknown) {
    const [row] = await this.db.$queryRaw<{result:Record<string,unknown>}[]>`
      SELECT public.booking_command(${session},${slug},${action},${JSON.stringify(payload)}::jsonb) AS result`.catch(err=>{
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code==='P2010' &&
          err.message.includes('Paid booking requires refund')) throw new HttpException('Refund required',409)
      throw err
    })
    const status = row.result.error
    if (typeof status==='number') throw new HttpException(status===409 ?
      'Slot unavailable, conflicting request or invalid booking state' : 'Booking request denied',status)
    return row.result
  }

  @Post('availability')
  @Access('public')
  @HttpCode(200)
  @Header('Cache-Control','no-store')
  availability(@Param('slug') slug:string,@Body() body:unknown) {
    validate(body,false)
    return this.command('',slug,'availability',body)
  }

  @Post()
  @Access('bookings:manage')
  @Header('Cache-Control','no-store')
  create(@Req() req:Session,@Param('slug') slug:string,@Body() body:unknown) {
    fields(body,['requestId','details'])
    uuid(body.requestId)
    validate(body.details,true)
    return this.command(req.digest,slug,'create',body)
  }

  @Get()
  @Access('bookings:read')
  @Header('Cache-Control','no-store')
  list(@Req() req:Session,@Param('slug') slug:string,@Query() query:unknown) {
    fields(query,['after','date'])
    if (query.after!==undefined) uuid(query.after)
    if (query.date!==undefined) date(query.date)
    return this.command(req.digest,slug,'list',query)
  }

  @Get(':id')
  @Access('bookings:read')
  @Header('Cache-Control','no-store')
  read(@Req() req:Session,@Param('slug') slug:string,@Param('id') id:string) {
    uuid(id)
    return this.command(req.digest,slug,'read',{id})
  }

  @Post(':id/:action')
  @Access('bookings:read')
  @HttpCode(200)
  @Header('Cache-Control','no-store')
  change(@Req() req:Session,@Param('slug') slug:string,@Param('id') id:string,
    @Param('action') action:string,@Body() body:unknown) {
    uuid(id)
    check(['cancel','accept','reject','complete','reschedule'].includes(action))
    fields(body,action==='reschedule' ? ['revision','date','start'] : ['revision'])
    integer(body.revision,1,2147483646)
    if (action==='reschedule') slot(body.date,body.start)
    return this.command(req.digest,slug,action,{...body,id})
  }
}
