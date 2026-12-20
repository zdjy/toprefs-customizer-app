import type { PrintCheck, PrintRisk, ProductionJob, ProductionRequest } from '@toprefs-customizer/contracts'
import { objectValue, onlyFields } from '@toprefs-customizer/design-core'
import { request, requestBinary } from '../client'
import { exportPath, headers, uuid } from '../designs'

export async function checkPrint(owner: string, designId: string, revision: number, jobId?: string, version?: number): Promise<PrintCheck> {
  const result = objectValue(await request(exportPath(version) + '/designs/' + designId + '/export-checks', {
    method: 'POST', headers: headers(owner, version), body: { purpose: 'production', revision, jobId },
  }))
  onlyFields(result, ['checkId', 'expiresAt', 'risks', 'listed'])
  const { expiresAt, risks, listed } = result
  if (typeof listed !== 'boolean') throw Error('invalid listing')
  if (typeof expiresAt !== 'number' || !Number.isSafeInteger(expiresAt) || !Array.isArray(risks)) throw Error('invalid check')
  return { checkId: uuid(result.checkId), expiresAt, risks: risks.map(parseRisk), listed }
}

export async function printJob(owner: string, input: ProductionRequest, id?: string, version?: number): Promise<ProductionJob> {
  const result = id ? await request(exportPath(version) + '/exports/' + id, { headers: headers(owner, version) })
    : await request(exportPath(version) + '/exports', { headers: headers(owner, version), method: 'POST', body: input })
  const row = objectValue(result)
  onlyFields(row, ['jobId', 'revision', 'status', 'files'])
  const jobId = uuid(row.jobId)
  const { status, files } = row
  if ((id && jobId !== id) || row.revision !== input.revision || !Array.isArray(files) ||
    (status !== 'queued' && status !== 'running' && status !== 'failed' && status !== 'cancelled' && status !== 'succeeded') ||
    files.length !== (status === 'succeeded' ? 1 : 0)) throw Error('invalid production job')
  const job: ProductionJob = { jobId, revision: input.revision, status, files: [] }
  if (status === 'succeeded') {
    const file = objectValue(files[0])
    onlyFields(file, ['key', 'name'])
    if (file.key !== 'production' || file.name !== '练习，禁止投产-v' + input.revision + '.zip') throw Error('invalid package')
    job.files.push({ key: 'production', name: file.name })
  }
  return job
}

export async function downloadPrint(owner: string, id: string, check: PrintCheck, version?: number): Promise<Blob> {
  const bytes = await requestBinary(exportPath(version) + '/exports/' + id + '/download', {
    method: 'POST', headers: headers(owner, version),
    body: { key: 'production', checkId: check.checkId, confirmed: !check.listed || check.risks.length > 0 },
  })
  if (bytes.byteLength < 22 || new DataView(bytes).getUint32(0, true) !== 0x04034b50) throw Error('invalid ZIP')
  return new Blob([bytes], { type: 'application/zip' })
}

function parseRisk(input: unknown): PrintRisk {
  const row = objectValue(input)
  onlyFields(row, ['face', 'region', 'layer', 'ppi', 'level'])
  const { face, region, layer, ppi, level } = row
  if (typeof face !== 'string' || typeof region !== 'string' || typeof layer !== 'number' || !Number.isInteger(layer) || layer < 1 ||
    typeof ppi !== 'number' || !(ppi > 0 && ppi < 300) || (level !== 'low' && level !== 'very-low') ||
    (level === 'very-low') !== (ppi < 150)) throw Error('invalid risk')
  return { face, region, layer, ppi, level }
}
