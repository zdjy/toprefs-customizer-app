import type { EffectRequest, ExportJob } from '@toprefs-customizer/contracts'
import { objectValue, onlyFields } from '@toprefs-customizer/design-core'
import { request, requestBinary } from '../client'
import { exportPath, headers, uuid } from '../designs'

function parse(input: unknown, revision: number, id?: string): ExportJob {
  const row = objectValue(input)
  onlyFields(row, ['jobId', 'revision', 'files', 'status'])
  const jobId = uuid(row.jobId)
  const status = row.status
  if ((id && jobId !== id) || revision !== row.revision || !Array.isArray(row.files) ||
    (status !== 'queued' && status !== 'running' && status !== 'succeeded' && status !== 'failed' && status !== 'cancelled')) throw Error('invalid job')
  const count = row.files.length
  if (status === 'succeeded' ? count < 2 || count > 9 : count !== 0) throw Error('invalid manifest')
  const files = row.files.map((inputFile: unknown, index) => {
    const file = objectValue(inputFile)
    onlyFields(file, ['key', 'name', 'width', 'height'])
    const { name, width, height } = file
    const overview = index === count - 1
    const key = overview ? 'overview' : 'face-' + index
    if (file.key !== key || typeof name !== 'string' || !name || typeof width !== 'number' || typeof height !== 'number' ||
      !Number.isInteger(width) || !Number.isInteger(height) || Math.min(width, height) < 1 || Math.max(width, height) !== (overview ? 4096 : 2048)) throw Error('invalid file')
    return { key, name, width, height }
  })
  return { jobId, status, revision, files }
}

export async function createEffect(owner: string, body: EffectRequest, version?: number) {
  return parse(await request(exportPath(version) + '/exports', { headers: headers(owner, version), method: 'POST', body }), body.revision)
}
export async function readEffect(owner: string, job: ExportJob, version?: number) {
  return parse(await request(exportPath(version) + '/exports/' + job.jobId, { headers: headers(owner, version) }), job.revision, job.jobId)
}
export async function getEffect(owner: string, job: ExportJob, key: string, confirmed = false, version?: number) {
  const bytes = await requestBinary(exportPath(version) + '/exports/' + job.jobId + '/download', { method: 'POST', headers: headers(owner, version), body: { key, confirmed } })
  if (bytes.byteLength < 8 || new DataView(bytes).getUint32(0) !== 0x89504e47) throw Error('invalid png')
  return new Blob([bytes], { type: 'image/png' })
}
