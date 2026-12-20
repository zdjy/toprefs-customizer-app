import { Controller, Get, Inject, Injectable, NotFoundException, Param, StreamableFile } from '@nestjs/common'
import type { ProductAvailability } from '@toprefs-customizer/contracts'
import { and, eq } from 'drizzle-orm'
import { PassThrough } from 'node:stream'
import { concatMap, filter, merge, Subject, timer } from 'rxjs'
import { API_SETTINGS, type ApiSettings } from '../config/settings'
import { DatabaseService } from '../database/database.service'
import { catalogSource } from './adapter'
import { products, published } from './tables'

@Injectable()
export class ListingEvents {
  private readonly changes = new Subject<string>()
  constructor(private readonly database: DatabaseService, @Inject(API_SETTINGS) private readonly settings: ApiSettings) {}

  notify(id: string) { this.changes.next(id) }

  async current(productId: string) {
    if (!this.settings.catalogDir || !/^[1-9][0-9]{0,15}$/.test(productId)) throw new NotFoundException()
    const [row] = await this.database.db.select({ id: products.id, productId: products.external, listed: products.listed,
      availabilityRevision: products.availabilityRevision, version: published.version })
      .from(products).innerJoin(published, eq(products.id, published.product))
      .where(and(catalogSource(this.settings.practiceAdmin), eq(products.external, productId)))
    if (!row) throw new NotFoundException()
    const { id, ...state } = row
    return { id, state }
  }

  async events(productId: string) {
    const initial = await this.current(productId)
    const stream = new PassThrough()
    function send(state: ProductAvailability) {
      if (!stream.write('data: ' + JSON.stringify(state) + '\n\n')) stream.end()
    }
    send(initial.state)
    // Close the initial read/subscribe gap, then recover missed notifications and keep the stream alive.
    const subscription = merge(timer(0, 10000), this.changes.pipe(filter(id => id === initial.id)))
      .pipe(concatMap(() => this.current(productId)))
      .subscribe({ next: row => { if (!stream.writableEnded) send(row.state) }, error: () => stream.end() })
    stream.once('close', () => subscription.unsubscribe())
    return new StreamableFile(stream, { type: 'text/event-stream' })
  }
}

@Controller('v2/products/:id/availability')
export class ListingController {
  constructor(private readonly listing: ListingEvents) {}
  @Get()
  async state(@Param('id') id: string) { return (await this.listing.current(id)).state }
  @Get('events')
  events(@Param('id') id: string) { return this.listing.events(id) }
}
