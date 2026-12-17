import { load } from './environment.cjs'
import { database } from './compose.mjs'

const [action, target] = process.argv.slice(2)
const services = target ? [target] : ['db', 'db-test']
try {
  const databases = services.map(service => {
    if (!['db', 'db-test'].includes(service)) throw Error('服务名须为 db 或 db-test')
    return database(load(service === 'db' ? 'development' : 'test'))
  })
  for (const db of databases) {
    if (action === 'up') db.up()
    else if (action === 'down') db.remove()
    else if (action === 'status') console.log(db.status())
    else throw Error('用法：node tools/db.mjs <up|down|status> [db|db-test]')
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
