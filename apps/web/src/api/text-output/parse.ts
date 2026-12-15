import type { TextOutputResult } from '@toprefs-customizer/contracts'
import { GENERATOR_VERSION, parseDesignDocument, type OutlineGlyph, type OutlineLayout } from '@toprefs-customizer/design-core'
import { ApiRequestError } from '../client'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isGlyph(value: unknown): value is OutlineGlyph {
  return isRecord(value)
    && typeof value.path === 'string' && value.path.length > 0
    && Array.isArray(value.matrix) && value.matrix.length === 6
    && value.matrix.every(item => typeof item === 'number' && Number.isFinite(item))
    && typeof value.color === 'string' && /^#[0-9a-f]{6}$/i.test(value.color)
    && typeof value.opacity === 'number' && value.opacity >= 0 && value.opacity <= 1
}

function isLayout(value: unknown): value is OutlineLayout {
  return isRecord(value)
    && Array.isArray(value.glyphs) && value.glyphs.length > 0 && value.glyphs.every(isGlyph)
    && typeof value.characterCount === 'number' && Number.isInteger(value.characterCount) && value.characterCount > 0
    && typeof value.widthPx === 'number' && Number.isInteger(value.widthPx) && value.widthPx > 0
    && typeof value.heightPx === 'number' && Number.isInteger(value.heightPx) && value.heightPx > 0
}

export function parseTextOutputResult(input: unknown): TextOutputResult {
  if (!isRecord(input) || input.generatorVersion !== GENERATOR_VERSION || !isLayout(input.layout)
    || typeof input.pngBase64 !== 'string' || !input.pngBase64.startsWith('iVBORw0KGgo')
    || typeof input.pdfBase64 !== 'string' || !input.pdfBase64.startsWith('JVBERi0')) {
    throw new ApiRequestError('internal_error', '文字检查回执格式不合法，请手动重试', null, null)
  }
  let document
  try {
    document = parseDesignDocument(input.document)
  } catch {
    throw new ApiRequestError('internal_error', '文字检查回执格式不合法，请手动重试', null, null)
  }
  return { document, layout: input.layout, generatorVersion: GENERATOR_VERSION, pngBase64: input.pngBase64, pdfBase64: input.pdfBase64 }
}
