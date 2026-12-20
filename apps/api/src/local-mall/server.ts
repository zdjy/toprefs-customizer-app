import { practiceInput } from './practice-input'
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { once } from 'node:events'
import { and, eq, gt, lte, or } from 'drizzle-orm'
import { BadRequestException } from '@nestjs/common'
import type { ApiSettings } from '../config/settings'
import { DatabaseService } from '../database/database.service'
import { loadMall } from '../mall/fixtures'
import { membership } from '../mall/profile'
import { credentials, prefix, practiceIds } from '../session/tmart'
import { accounts, grants } from './tables'

function derive(password: string, salt: string, length: number) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, length, (err, bytes) => err ? reject(err) : resolve(bytes))
  })
}
const digest = (token: string) => createHash('sha256').update(token).digest('hex')
type Account = typeof accounts.$inferSelect
function user(row: Account) {
  return { id: row.id, username: row.username, email: row.email, emailVerified: true,
    memberNumber: null, displayName: row.displayName,
    membership: row.membership && { ...row.membership, tier: row.membership.active ? 'practice' : null } }
}

export async function seed(db: DatabaseService['db']) {
  const fixtures = loadMall(undefined, true).accounts
  await db.transaction(async tx => {
    for (const [id, legacy] of practiceIds) {
      const fixture = fixtures.find(entry => entry.id === legacy)
      if (!fixture) throw new Error('未登记的练习编号')
      const salt = randomBytes(16).toString('hex')
      const hash = await derive(practiceInput(fixture.login).password, salt, 64)
      await tx.insert(accounts).values({ id, legacy, username: fixture.login, displayName: fixture.name,
        membership: membership(fixture.membership), enabled: fixture.state !== 'disabled',
        email: fixture.login + '@example.invalid', verifiedPhone: '19900000' + id,
        salt, passwordHash: hash.toString('hex') }).onConflictDoNothing({ target: accounts.id })
      const [saved] = await tx.select().from(accounts).where(eq(accounts.id, id))
      if (saved?.legacy !== legacy || saved.username !== fixture.login) throw new Error('练习账号映射冲突')
    }
    await tx.delete(grants).where(lte(grants.expires, new Date()))
  })
}

async function readLogin(req: IncomingMessage) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new BadRequestException()
  let text = ''
  req.setEncoding('utf8')
  for await (const chunk of req) {
    text += chunk
    if (text.length > 8192) throw new BadRequestException()
  }
  try { return credentials(JSON.parse(text)) } catch { throw new BadRequestException() }
}

function send(res: ServerResponse, status: number, data: object) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(data))
}
function fail(res: ServerResponse, status: number, code: string) {
  send(res, status, { error: { code, message: status === 401 ? '账号或会话不可用' : '请求暂时无法完成' } })
}

async function serve(db: DatabaseService['db'], req: IncomingMessage, res: ServerResponse) {
  if (req.socket.remoteAddress !== '127.0.0.1' || req.headers.host !== '127.0.0.1:' + req.socket.localPort ||
      req.headers.origin || req.headers['sec-fetch-site']) return fail(res, 403, 'invalid_request')
  if (req.method === 'POST' && req.url === prefix + 'sessions') {
    const { identifier, password } = await readLogin(req)
    const result = await db.transaction(async tx => {
      const matches = await tx.select().from(accounts).where(or(eq(accounts.username, identifier),
        eq(accounts.email, identifier), eq(accounts.verifiedPhone, identifier))).for('update')
      const row = matches.length === 1 ? matches[0] : undefined
      if (row?.blockedUntil && row.blockedUntil.getTime() > Date.now()) return 'limited'
      const derived = await derive(password, row?.salt ?? 'absent-practice-id', 64)
      if (!row || !row.enabled || practiceIds.get(row.id) !== row.legacy) return 'invalid'
      if (!timingSafeEqual(derived, Buffer.from(row.passwordHash, 'hex'))) {
        const failures = row.blockedUntil ? 1 : row.failures + 1
        const blockedUntil = failures >= 5 ? new Date(Date.now() + 900_000) : null
        await tx.update(accounts).set({ failures, blockedUntil }).where(eq(accounts.id, row.id))
        return blockedUntil ? 'limited' : 'invalid'
      }
      if (row.legacy === 't') return 'timeout'
      await tx.update(accounts).set({ failures: 0, blockedUntil: null }).where(eq(accounts.id, row.id))
      const token = randomBytes(32).toString('base64url')
      const expiresIn = row.legacy === 's' ? 30 : 2592000
      await tx.insert(grants).values({ digest: digest(token), account: row.id, expires: new Date(Date.now() + expiresIn * 1000) })
      return { token, expiresIn, user: user(row) }
    })
    if (result === 'invalid') return fail(res, 401, 'invalid_credentials')
    if (result === 'limited') return fail(res, 429, 'too_many_attempts')
    if (result === 'timeout') return
    return send(res, 200, result)
  }
  const logout = req.method === 'POST' && req.url === prefix + 'logout'
  if (!logout && !(req.method === 'GET' && req.url === prefix + 'me')) return fail(res, 404, 'invalid_request')
  const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? '')?.[1]
  if (!token) return fail(res, 401, 'unauthorized')
  const where = and(eq(grants.digest, digest(token)), gt(grants.expires, new Date()))
  const [active] = await db.select({ account: accounts }).from(grants).innerJoin(accounts, eq(accounts.id, grants.account))
    .where(and(where, eq(accounts.enabled, true)))
  if (!active || practiceIds.get(active.account.id) !== active.account.legacy) return fail(res, 401, 'unauthorized')
  if (!logout) return send(res, 200, { user: user(active.account) })
  const removed = await db.delete(grants).where(where).returning({ key: grants.key })
  if (!removed.length) return fail(res, 401, 'unauthorized')
  send(res, 200, { ok: true })
}

export async function startLocalMall(settings: ApiSettings) {
  const mode = process.env.NODE_ENV
  if (!['development', 'test'].includes(mode ?? '') || process.env.ENABLE_MALL_MOCK !== '1' ||
      settings.database.host !== '127.0.0.1' || settings.database.name !== (mode === 'test' ? 'customizer_test' : 'customizer')) {
    throw new Error('仅允许本机练习库')
  }
  const port = Number(process.env.LOCAL_MALL_PORT ?? '0')
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('商城端口无效')
  const database = new DatabaseService(settings)
  const server = createServer((req, res) => {
    res.setTimeout(6000, () => res.destroy())
    void serve(database.db, req, res).catch((error: unknown) => {
      if (error instanceof BadRequestException) fail(res, 400, 'invalid_request')
      else fail(res, 503, 'unavailable')
    })
  })
  try {
    await seed(database.db)
    server.listen(port, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('本机商城启动失败')
    const sweep = setInterval(() => {
      void database.db.delete(grants).where(lte(grants.expires, new Date())).catch(() => process.emitWarning('本机商城过期会话清理失败'))
    }, 60_000)
    sweep.unref()
    return { origin: 'http://127.0.0.1:' + address.port, async close() {
      clearInterval(sweep)
      server.close()
      server.closeAllConnections()
      await database.onModuleDestroy()
    } }
  } catch (error) {
    server.close()
    await database.onModuleDestroy()
    throw error
  }
}
