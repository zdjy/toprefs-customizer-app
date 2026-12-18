declare module 'archiver' {
  import { Transform } from 'node:stream'
  export class ZipArchive extends Transform {
    constructor(options: { store: boolean })
    append(source: Buffer, entry: { name: string }): this
    finalize(): Promise<void>
  }
}
