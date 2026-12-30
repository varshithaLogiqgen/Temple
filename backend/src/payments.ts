import { Body, Controller, Get, Header, HttpCode, HttpException, NotFoundException, Param, Post, Req } from '@nestjs/common'
import { Database } from './database'
import { Access } from './auth'
import { check, fields, integer, Session, uuid } from './validation'

export function mockEnabled() {
  return ['development','test'].includes(process.env.NODE_ENV ?? '') && process.env.MOCK_PAYMENTS==='true'
}

@Controller('v1/temples/:slug/bookings/:id/payments')
export class Payments {
  constructor(private db:Database) {}

  private async run(req:Session,slug:string,id:string,action:string,event:string|null,revision:number|null) {
    if (!mockEnabled()) throw new NotFoundException()
    uuid(id)
    const [row] = await this.db.$queryRaw<{result:Record<string,unknown>}[]>`
      SELECT public.payment_command(${req.digest},${slug},${id}::uuid,${action},
        ${event}::uuid,${revision}::integer) AS result`
    if (typeof row.result.error==='number')
      throw new HttpException('Payment rejected. Check booking status and revision.',row.result.error)
    return row.result
  }

  @Get()
  @Access('payments:read')
  @Header('Cache-Control','no-store')
  read(@Req() req:Session,@Param('slug') slug:string,@Param('id') id:string) {
    return this.run(req,slug,id,'history',null,null)
  }

  @Post('mock')
  @HttpCode(200)
  @Access('payments:record')
  @Header('Cache-Control','no-store')
  record(@Req() req:Session,@Param('slug') slug:string,@Param('id') id:string,@Body() body:unknown) {
    fields(body,['eventId','revision','outcome'])
    uuid(body.eventId)
    integer(body.revision,1,2147483646)
    check(typeof body.outcome==='string' && ['mock_paid','mock_failed','offline_paid','refunded'].includes(body.outcome))
    return this.run(req,slug,id,body.outcome,body.eventId,body.revision)
  }
}
