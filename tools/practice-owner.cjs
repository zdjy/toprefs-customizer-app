// 编译 API 后从业务仓根目录运行。只接受 D10 稳定练习编号。
require('reflect-metadata')
const { mkdir } = require('node:fs/promises')
const { randomUUID } = require('node:crypto')
const { load } = require('./environment.cjs')
const { loadApiSettings } = require('../apps/api/dist/config/env')
const { DatabaseService } = require('../apps/api/dist/database/database.service')
const { seed } = require('../apps/api/dist/local-mall/server')
const { practiceDirectory, practiceAccounts, applyChange } = require('../apps/api/dist/admin/access')
const { CheckDirectory } = require('../apps/api/dist/control/control.store')
const { identifier } = require('../apps/api/dist/designs/identifier')

async function main() {
  if (process.env.NODE_ENV === 'production') throw Error()
  const testing = process.env.NODE_ENV === 'test'
  if (!testing) Object.assign(process.env, load('development'))
  const settings = loadApiSettings()
  const directory = practiceDirectory(settings)
  const database = new DatabaseService(settings)
  try {
    await seed(database.db)
    const account = Number(process.argv[2])
    const target = (await practiceAccounts(database.db)).find(row => row.account === account)
    if (!target) throw Error()
    const operationId = process.argv[4] ? identifier(process.argv[4]) : randomUUID()
    console.log('本机练习负责人', account, '操作号', operationId)
    if (process.argv[3] !== '--confirm') {
      console.log('核对编号后执行 node tools/practice-owner.cjs', account, '--confirm', operationId)
      return
    }
    await mkdir(directory, { recursive: true })
    const result = await applyChange(database, new CheckDirectory(directory), account,
      { operationId, account, action: 'initialize', expectedVersion: 0 })
    if (result.status !== 'succeeded') throw Error()
    console.log('负责人绑定已确认')
  } finally {
    await database.onModuleDestroy()
  }
}
main().catch(() => {
  console.error('未能确认绑定，请核实本机练习环境、目标与原操作号')
  process.exitCode = 1
})
