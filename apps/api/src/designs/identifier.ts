import { BadRequestException } from '@nestjs/common'

export const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
export function identifier(value: unknown): string {
  if (typeof value !== 'string' || !uuid.test(value)) throw new BadRequestException()
  return value
}
