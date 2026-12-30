import { Injectable } from '@nestjs/common'
import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'

@Injectable()
export class Database extends PrismaClient {
  constructor() {
    const connectionString = process.env.DATABASE_URL
    if (!connectionString) throw Error('Missing DATABASE_URL')
    super({ adapter: new PrismaPg({connectionString, max: 5, connectionTimeoutMillis: 2000}) })
  }
  async onModuleDestroy() { await this.$disconnect() }
}
