import { BadRequestException, GatewayTimeoutException, HttpException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common'
import { objectValue } from '@toprefs-customizer/design-core'
import { profile } from '../mall/profile'

export const prefix = '/api/mobile/v1/refone/'
// Explicit, stable links to the original practice design owners, never derived from a login name.
export const practiceIds = new Map<number, string>([[101, 'a'], [102, 'b'], [103, 's'], [104, 'd'], [105, 't']])

export function credentials(input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== 2 ||
      !Object.hasOwn(input, 'identifier') || !Object.hasOwn(input, 'password')) throw new BadRequestException()
  const { identifier, password } = objectValue(input)
  if (typeof identifier !== 'string' || !identifier.trim() || identifier.length > 180 ||
      typeof password !== 'string' || !password || password.length > 512) throw new BadRequestException()
  return { identifier, password }
}

function person(input: unknown) {
  const user = objectValue(input)
  if (typeof user.id !== 'number' || !Number.isSafeInteger(user.id) || user.id <= 0 ||
      typeof user.username !== 'string' || !user.username.trim() || typeof user.emailVerified !== 'boolean' ||
      !Object.hasOwn(user, 'membership')) throw new ServiceUnavailableException()
  for (const value of [user.email, user.memberNumber, user.displayName]) {
    if (value != null && typeof value !== 'string') throw new ServiceUnavailableException()
  }
  const member = user.membership === null ? null : objectValue(user.membership)
  if (member && member.tier != null && typeof member.tier !== 'string') throw new ServiceUnavailableException()
  const safe = profile({ ...user, membership: member && { ...member, expiresOn: member.expiresOn ?? null } }, 'tmart')
  return { id: user.id, name: safe.name, membership: safe.membership }
}

export class TMartClient {
  constructor(private readonly origin: string) {}

  private async request(path: 'sessions' | 'me' | 'logout', token?: string, body?: ReturnType<typeof credentials>) {
    const signal = AbortSignal.timeout(3500)
    try {
      const response = await fetch(this.origin + prefix + path, {
        method: path === 'me' ? 'GET' : 'POST', redirect: 'error', signal,
        headers: { 'Cache-Control': 'no-store', ...token ? { Authorization: `Bearer ${token}` } : { 'Content-Type': 'application/json' } },
        body: body ? JSON.stringify(body) : undefined,
      })
      const data = objectValue(await response.json())
      if (response.status === 200) return data
      const { code, message } = objectValue(data.error)
      if (typeof message !== 'string') throw new ServiceUnavailableException()
      if (response.status === 401 && code === (path === 'sessions' ? 'invalid_credentials' : 'unauthorized')) throw new UnauthorizedException()
      if (path === 'sessions' && response.status === 429 && code === 'too_many_attempts') throw new HttpException('too_many_attempts', 429)
      if (path === 'sessions' && response.status === 400 && code === 'invalid_request') throw new BadRequestException()
      throw new ServiceUnavailableException()
    } catch (error) {
      if (error instanceof HttpException) throw error
      if (signal.aborted) throw new GatewayTimeoutException()
      throw new ServiceUnavailableException()
    }
  }

  async login(input: unknown) {
    const result = await this.request('sessions', undefined, credentials(input))
    const { token, expiresIn } = result
    if (typeof token !== 'string' || !/^[A-Za-z0-9._~+/-]+=*$/.test(token) || token.length > 4096) throw new ServiceUnavailableException()
    try {
      if (typeof expiresIn !== 'number' || !Number.isSafeInteger(expiresIn) || expiresIn <= 0) throw new ServiceUnavailableException()
      const initial = person(result.user)
      const user = await this.me(token)
      if (initial.id !== user.id) throw new ServiceUnavailableException()
      return { user, token, expiresIn }
    } catch {
      await this.logout(token).catch(() => false)
      throw new ServiceUnavailableException()
    }
  }

  async me(token: string) {
    const data = await this.request('me', token)
    try { return person(data.user) } catch { throw new ServiceUnavailableException() }
  }

  async logout(token: string) {
    try { return (await this.request('logout', token)).ok === true }
    catch (error) { return error instanceof UnauthorizedException }
  }
}
