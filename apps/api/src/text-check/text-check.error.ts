import { HttpException } from '@nestjs/common'

export class TextCheckError extends HttpException {
  constructor(readonly reason: string, readonly safeMessage: string, status: 400 | 422 = 422) {
    super('text_check_failed', status)
  }
}
