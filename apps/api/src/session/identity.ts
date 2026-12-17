import { randomBytes } from 'node:crypto'
import { API_SETTINGS, type ApiSettings } from '../config/settings'
import { startLocalMall } from '../local-mall/server'
import { practiceIds, TMartClient } from './tmart'
import { Inject, Injectable, BadRequestException, ServiceUnavailableException, ForbiddenException, UnauthorizedException } from '@nestjs/common'
import type { ServerResponse, IncomingHttpHeaders } from 'node:http'
import type { SessionResult } from '@toprefs-customizer/contracts'

const cookie = 'mall_practice'
export type Active = Extract<SessionResult, { status: 'authenticated' }>
export function current(headers: IncomingHttpHeaders): string {
  return headers.cookie?.split(/;\s*/).find(pair => pair.startsWith(`${cookie}=`))?.slice(cookie.length + 1) ?? ''
}
export function requireWrite(headers: IncomingHttpHeaders): void {
  if (headers.origin !== `http://${headers.host}` || headers['x-mall-action'] !== 'same-origin') throw new ForbiddenException()
}
export function updateCookie(res: ServerResponse, id: string): void {
  res.setHeader('Set-Cookie', `${cookie}=${id}; Path=${process.env.ENABLE_PRODUCT_CATALOG === '1' ? '/api' : '/api/v1/session'}; SameSite=Strict; HttpOnly${id ? '' : '; Max-Age=0'}`)
}


function attemptId(headers: IncomingHttpHeaders) {
  const id = headers['x-mall-attempt']
  if (id !== undefined && (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id))) throw new BadRequestException()
  return id
}

function project(user: Awaited<ReturnType<TMartClient['me']>>): Active {
  const id = practiceIds.get(user.id)
  if (!id) throw new UnauthorizedException()
  return { status: 'authenticated', id, name: user.name, ...(user.membership ? { membership: user.membership } : {}) }
}

// 本机沿用旧设计的归属键。正式来源即使编号相同也不查练习映射。
export function ownerKey(source: 'local-tmart' | 'tmart', subject: number): string {
  if (!Number.isSafeInteger(subject) || subject <= 0) throw new UnauthorizedException()
  if (source === 'tmart') return `tmart:${subject}`
  const legacy = practiceIds.get(subject)
  if (!legacy) throw new UnauthorizedException()
  return `mock:${legacy}`
}

@Injectable()
export class IdentityService {
  private readonly sessions = new Map<string, { until: number; subject: number; owner: string; token: string; attempt?: string }>()
  private readonly cancelled = new Map<string, number>()
  private mall?: Awaited<ReturnType<typeof startLocalMall>>
  private client?: TMartClient
  private timer?: NodeJS.Timeout

  constructor(@Inject(API_SETTINGS) private readonly settings: ApiSettings) {}

  async onModuleInit() {
    if (process.env.ENABLE_MALL_MOCK !== '1') return
    this.mall = await startLocalMall(this.settings)
    this.client = new TMartClient(this.mall.origin)
    this.timer = setInterval(() => {
      for (const [key, until] of this.cancelled) if (until <= Date.now()) this.cancelled.delete(key)
      for (const [key, entry] of this.sessions) if (entry.until <= Date.now()) void this.remove(key)
    }, 30000)
    this.timer.unref()
  }

  async onModuleDestroy() {
    clearInterval(this.timer)
    this.sessions.clear()
    await this.mall?.close()
  }

  private async remove(key: string) {
    const entry = this.sessions.get(key)
    this.sessions.delete(key)
    return !entry || await this.client?.logout(entry.token) === true
  }

  async read(headers: IncomingHttpHeaders): Promise<SessionResult> {
    const key = current(headers)
    if (!key) return { status: 'guest' }
    const entry = this.sessions.get(key)
    if (!entry || !this.client) return { status: 'expired' }
    try {
      const user = await this.client.me(entry.token)
      if (entry.subject !== user.id || this.sessions.get(key) !== entry || entry.until <= Date.now()) {
        await this.remove(key)
        return { status: 'expired' }
      }
      return project(user)
    } catch (err) {
      if (!(err instanceof UnauthorizedException)) throw err
      this.sessions.delete(key)
      return { status: 'expired' }
    }
  }

  async currentCustomer(headers: IncomingHttpHeaders) {
    const user = await this.read(headers)
    if (user.status !== 'authenticated') throw new UnauthorizedException()
    if (headers['x-expected-account'] !== user.id) throw new ForbiddenException()
    const entry = this.sessions.get(current(headers))
    if (!entry || entry.until <= Date.now()) throw new UnauthorizedException()
    return entry.owner
  }

  async login(headers: IncomingHttpHeaders, input: unknown, res: ServerResponse) {
    requireWrite(headers)
    const attempt = attemptId(headers)
    if (!this.client) throw new ServiceUnavailableException()
    if (attempt && this.cancelled.has(attempt)) throw new BadRequestException()
    const previous = current(headers)
    const original = this.sessions.get(previous)
    const start = Date.now()
    const grant = await this.client.login(input)
    try {
      const active = project(grant.user)
      const owner = ownerKey('local-tmart', grant.user.id)
      const until = start + Math.min(1800, grant.expiresIn) * 1000
      if (res.destroyed || until <= Date.now() || (attempt && this.cancelled.has(attempt))) throw new BadRequestException()
      if (original && this.sessions.get(previous) !== original) throw new UnauthorizedException()
      // 取消检查到发布新会话之间不等待网络，防止迟到响应先撤掉原账号。
      const key = randomBytes(32).toString('hex')
      updateCookie(res, key)
      this.sessions.set(key, { until, owner, attempt, subject: grant.user.id, token: grant.token })
      if (original) {
        this.sessions.delete(previous)
        void this.client.logout(original.token).then(revoked => {
          if (!revoked) process.emitWarning('换号后原商城会话撤销结果未知')
        })
      }
      res.once('close', () => { if (!res.writableFinished) void this.remove(key) })
      return active
    } catch (err) {
      await this.client.logout(grant.token)
      throw err
    }
  }

  async logout(headers: IncomingHttpHeaders, res: ServerResponse): Promise<SessionResult> {
    requireWrite(headers)
    const key = current(headers)
    const attempt = attemptId(headers)
    if (attempt) {
      this.cancelled.set(attempt, Date.now() + 60000)
      if (this.sessions.get(key)?.attempt !== attempt) return this.read(headers)
    }
    updateCookie(res, '')
    if (!await this.remove(key)) throw new ServiceUnavailableException()
    return { status: 'guest' }
  }
}
