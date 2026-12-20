import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'

const execute = promisify(execFile)

// T09 uses the same local resource budget as the text-output worker.
export function renderWorker(directory: string) {
  return execute(process.execPath, ['--max-old-space-size=256', path.resolve('apps/worker/dist/effect.js'), directory], {
    timeout: 30000, maxBuffer: 4096,
  })
}
