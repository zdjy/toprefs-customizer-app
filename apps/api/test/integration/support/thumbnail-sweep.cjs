// Loaded only by the preview test's compiled API. Use its Nest singleton and acknowledge a completed scan.
delete process.env.NODE_OPTIONS // Do not preload the API harness in the renderer child process.
const { watch } = require('node:fs')
const { writeFile } = require('node:fs/promises')
const path = require('node:path')
const { NestFactory } = require('@nestjs/core')
const { EffectsService } = require('../../../dist/effects/service')

const create = NestFactory.create.bind(NestFactory)
NestFactory.create = async (...args) => {
  const app = await create(...args)
  const root = process.env.PRODUCT_STORAGE_DIR
  const watcher = watch(root, async (_, name) => {
    if (name !== 'sweep-request') return
    watcher.close()
    await app.get(EffectsService).sweepThumbnails()
    await writeFile(path.join(root, 'sweep-complete'), '')
  })
  watcher.unref()
  return app
}
