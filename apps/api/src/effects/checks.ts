import { BadRequestException, ConflictException } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import type { PrintCheck, PrintRisk } from '@toprefs-customizer/contracts'
import { printResolution, type EditingContext, type EditorDocument } from '@toprefs-customizer/design-core'

export function printRisks(context: EditingContext, document: EditorDocument, sizes: Map<string, { width: number; height: number }>): PrintRisk[] {
  const risks: PrintRisk[] = []
  for (const face of context.product.faces) {
    for (const region of face.regions) {
      const section = document.regions.find(row => row.regionId === region.id)
      if (!section) throw new BadRequestException()
      for (const [index, layer] of section.layers.entries()) {
        if (layer.kind !== 'image') continue
        const size = sizes.get(layer.assetId)
        if (!size) throw new ConflictException()
        const { ppi, level } = printResolution(size, layer)
        if (level) risks.push({ face: face.name, region: region.name, layer: index + 1, ppi, level })
      }
    }
  }
  return risks
}

const validityMs = 10 * 60 * 1000

export class PrintChecks {
  private readonly checks = new Map<string, { owner: string; revisionId: string; expiresAt: number; risks: PrintRisk[]; listed: boolean; jobId?: string }>()

  issue(owner: string, revisionId: string, risks: PrintRisk[], listed: boolean, jobId?: string): PrintCheck {
    const checkId = randomUUID()
    const expiresAt = Date.now() + validityMs
    this.checks.set(checkId, { owner, revisionId, expiresAt, risks, listed, jobId })
    setTimeout(() => this.checks.delete(checkId), validityMs).unref()
    return { checkId, expiresAt, risks, listed }
  }

  consume(checkId: string, owner: string, revisionId: string, confirmed: boolean, listed: boolean, jobId: string): void {
    this.require(checkId, owner, revisionId, confirmed, listed, jobId)
    this.checks.delete(checkId)
  }

  require(checkId: string, owner: string, revisionId: string, confirmed: boolean, listed: boolean, jobId?: string) {
    const entry = this.checks.get(checkId)
    if (!entry || entry.expiresAt <= Date.now() || entry.owner !== owner || entry.revisionId !== revisionId || entry.jobId !== jobId) {
      throw new ConflictException()
    }
    if (entry.listed !== listed) {
      this.checks.delete(checkId)
      throw new ConflictException()
    }
    if ((!listed || entry.risks.length > 0) && !confirmed) throw new BadRequestException()
    return entry
  }
}
