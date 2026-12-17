import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { ROOT } from './environment.cjs'

function docker(args, env) {
  const result = spawnSync('docker', args, { cwd: ROOT, env, encoding: 'utf8' })
  if (result.status !== 0) throw Error('Docker 操作失败，请检查本机引擎、镜像、端口及容器状态')
  return result.stdout.trim()
}

export function database(env) {
  const project = env.COMPOSE_PROJECT_NAME ?? 'toprefs-customizer-local'
  if (!/^toprefs-customizer-[a-z0-9-]+$/.test(project)) throw Error('请使用 toprefs-customizer- 开头的本机项目名')
  const prefix = project === 'toprefs-customizer-local' ? 'toprefs-customizer' : project
  const test = env.NODE_ENV === 'test'
  const service = test ? 'db-test' : 'db'
  const name = prefix + (test ? '-test-db' : '-db')
  const vars = { ...process.env, ...env, LOCAL_CONTAINER_PREFIX: prefix }
  for (const key of Object.keys(vars)) {
    if (/^COMPOSE_/i.test(key)) delete vars[key]
  }
  vars.COMPOSE_DISABLE_ENV_FILE = '1'
  if (vars.DOCKER_HOST) throw Error('请移除 DOCKER_HOST，使用本机 Docker context')
  const endpoint = docker(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'], vars)
  if (!endpoint.startsWith('unix:///') && !endpoint.startsWith('npipe:////./pipe/')) throw Error('仅允许本机 Docker 引擎')
  vars.DOCKER_HOST = endpoint
  delete vars.DOCKER_CONTEXT
  function compose(...args) {
    return docker(['compose', '-p', project, '-f', path.join(ROOT, 'infra/compose.yml'), ...args], vars)
  }
  function exists() {
    return Boolean(docker(['ps', '-aq', '--filter', `name=^/${name}$`], vars))
  }
  function verify() {
    if (compose('port', service, '5432') !== `127.0.0.1:${env.DB_PORT}`) {
      throw Error('数据库端口与已有容器不一致，请核对配置')
    }
  }
  return {
    exists, verify,
    up() { compose('up', '-d', '--no-deps', '--no-recreate', '--wait', service); verify() },
    remove() { compose('rm', '-sf', service) },
    status() { return compose('ps', service) },
  }
}
