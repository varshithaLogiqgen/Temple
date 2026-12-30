import 'reflect-metadata'
import { Controller, Get, Module, NotFoundException, Param, ServiceUnavailableException } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify'
import helmet from '@fastify/helmet'
import rateLimit from '@fastify/rate-limit'
import { Database } from './database'
import { APP_GUARD } from '@nestjs/core'
import { Access, Auth, Guard } from './auth'
import { Temples } from './temples'
import { Poojas } from './poojas'
import { Poojaris } from './poojaris'
import { Bookings } from './bookings'
import { Payments } from './payments'

@Controller()
class Directory {
  constructor(private readonly db: Database) {}

  @Access('public')
  @Get('health/live')
  live() { return {status:'ok'} }

  @Access('public')
  @Get('health/ready')
  async ready() {
    try {
      await this.db.temple.findFirst({select:{id:true}})
      return {status:'ready'}
    } catch { throw new ServiceUnavailableException() }
  }

  @Access('public')
  @Get('v1/temples/:slug')
  async temple(@Param('slug') slug:string) {
    if (slug.length > 64 || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) throw new NotFoundException()
    const result = await this.db.temple.findUnique({
      where:{slug,published:true}, select:{slug:true,name:true}
    })
    if (!result) throw new NotFoundException()
    return result
  }
}

@Module({controllers:[Directory,Auth,Temples,Poojas,Poojaris,Bookings,Payments],providers:[Database,{provide:APP_GUARD,useClass:Guard}]})
class App {}

export async function build() {
  const app = await NestFactory.create<NestFastifyApplication>(App,
    new FastifyAdapter({bodyLimit:32768, requestTimeout:10000}), {logger:false})
  await app.register(helmet)
  await app.register(rateLimit,{max:100,timeWindow:60000})
  await app.init()
  return app
}

if (require.main === module) build().then(async app => {
  app.enableShutdownHooks()
  await app.listen(3105,'127.0.0.1')
  console.log('Temple API listening on http://127.0.0.1:3105')
})
