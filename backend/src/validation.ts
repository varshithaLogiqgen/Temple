import { BadRequestException } from '@nestjs/common'

type Fields = Record<string,unknown>
type Session = {digest:string}
const languages = ['en','te','hi']
const clock = /^([01]\d|2[0-3]):[0-5]\d$/

function check(ok:unknown): asserts ok {
  if (!ok) throw new BadRequestException('Invalid data')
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

export { check, clock, date, fields, languages, text }
export type { Session }

export function uuid(value:unknown): asserts value is string {
  check(typeof value==='string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value))
}

export function code(value:unknown): asserts value is string {
  text(value,64)
  check(/^[a-z0-9]+(-[a-z0-9]+)*$/.test(value))
}

export function integer(value:unknown,min:number,max:number): asserts value is number {
  check(typeof value==='number' && Number.isInteger(value) && value>=min && value<=max)
}

export function minutes(time:string) {
  return Number(time.slice(0,2))*60+Number(time.slice(3))
}
