declare module 'pdfkit' {
  import { Readable } from 'node:stream'
  class PDFDocument extends Readable {
    constructor(options: { size: [number, number]; margin: number; compress: boolean; autoFirstPage: boolean })
    page: { colorSpaces: Record<string, unknown> }
    ref(data: { N: number; Alternate: string }): { end(bytes: Buffer): void }
    save(): this
    restore(): this
    transform(a: number, b: number, c: number, d: number, e: number, f: number): this
    fillColor(color: string): this
    fillOpacity(opacity: number): this
    path(path: string): this
    fill(): this
    image(image: Buffer, x: number, y: number, options: { width: number; height: number }): this
    font(bytes: Buffer): this
    fontSize(size: number): this
    text(content: string): this
    end(): void
  }
  export = PDFDocument
}
