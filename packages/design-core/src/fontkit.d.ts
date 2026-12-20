// fontkit 3 不附类型；这里只声明本项目实际调用并用真实字体覆盖的 API。
declare module 'fontkit' {
  export interface PathCommand {
    command: 'moveTo' | 'lineTo' | 'quadraticCurveTo' | 'bezierCurveTo' | 'closePath'
    args: number[]
  }
  export interface GlyphPath {
    toSVG(): string
    commands: PathCommand[]
    transform(...matrix: [number, number, number, number, number, number]): GlyphPath
    bbox: { minX: number; minY: number; maxX: number; maxY: number }
  }
  interface Glyph {
    id: number
    path: GlyphPath
    bbox: GlyphPath['bbox']
  }
  interface Font {
    unitsPerEm: number
    ascent: number
    descent: number
    lineGap: number
    getVariation(settings: { wght: number }): Font
    hasGlyphForCodePoint(codePoint: number): boolean
    layout(text: string): {
      glyphs: Glyph[]
      positions: { xAdvance: number; yAdvance: number; xOffset: number; yOffset: number }[]
    }
  }
  export function create(bytes: Uint8Array): Font
}
