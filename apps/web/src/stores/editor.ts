import { computed, markRaw, ref, shallowRef, watch } from 'vue'
import { defineStore } from 'pinia'
import { assertLayerWithin, editingLimitIssues, DesignHistory, emptyEditorDocument, layerGeometry, newTextLayer, parseEditorDocument, type Alignment, type EditAction, type EditingContext, type EditorDocument, type EditorLayer } from '@toprefs-customizer/design-core'
import { fetchEditingContext, fetchEditorFont } from '@/api/products'
import { readPreview, type PreviewAsset } from '@/views/editor/image-preview'

import { identity, persist, upload, type Snapshot } from '@/api/designs'
import { ApiRequestError } from '@/api/client'
import type { MallItem, ProductAvailability } from '@toprefs-customizer/contracts'
import { availability, subscribe } from '@/api/mall/availability'
import { openMall, mallError, mallImage, faceUrls } from '@/api/mall'
import { copyContext, listDesigns, loadSavedDesign } from '@/api/designs/library'
export const useEditorStore = defineStore('editor', () => {
  // RouterView remounts for each fullPath. Only the matching navigation may consume a prepared canvas.
  const handoff = shallowRef<{ path: string; apply: () => void }>()
  const selection = ref('')
  const defaultArt = shallowRef<{ image: 'shirt' | 'whistle' | HTMLImageElement; baseColor?: string }>()
  const faceArt = shallowRef<HTMLImageElement[]>([])
  const productArt = computed(() => {
    const index = context.value?.product.faces.findIndex(face => face.regions.some(row => row.id === regionId.value))
    const image = faceArt.value[index ?? 0]
    return image ? { image, baseColor: defaultArt.value?.baseColor } : defaultArt.value
  })
  async function loadPhotos(urls: string[], faces: number) {
    if (urls.length !== 1 && urls.length !== faces) throw new Error('设计面底图不完整')
    return Promise.all(urls.map(async url => {
      const image = new Image()
      image.src = url
      await image.decode().catch(() => { throw new Error('商品底图缺失或损坏，请联系管理员恢复原图后重试') })
      return image
    }))
  }
  const context = shallowRef<EditingContext>()
  const font = shallowRef<Uint8Array>()
  const history = shallowRef<DesignHistory>()
  // Local labels survive reordering and history travel, never enter the document.
  const objectNumbers = new Map<string, number>()
  let nextObjectNumber = 1
  const revision = ref(0)
  const regionId = ref('')
  const selectedId = ref('')
  const error = ref('')
  const busy = ref(false)
  const importing = ref(false)
  const savedDocument = shallowRef<EditorDocument>()
  const assets = markRaw(new Map<string, PreviewAsset>())
  const contextId = ref('')
  const designId = ref('')
  const owner = ref('')
  const saved = ref(0)
  const saving = ref(false)
  const readOnly = ref(false)
  const saveMessage = ref('')
  const conflict = ref(false)
  const designName = ref('')
  const savedName = ref('')
  const copyDraft = ref(false)
  let unresolved: Snapshot | undefined
  let retryOriginal = false
  let generation = 0
  const document = computed(() => { void revision.value; return history.value?.current })
  const region = computed(() => context.value?.product.faces.flatMap(face => face.regions).find(value => value.id === regionId.value))
  const layers = computed(() => document.value?.regions.find(value => value.regionId === regionId.value)?.layers ?? [])
  const selected = computed(() => layers.value.find(layer => layer.id === selectedId.value))
  const copyLimitIssues = computed(() => {
    if (!copyDraft.value || !context.value || !document.value) return []
    return editingLimitIssues(context.value, document.value)
  })
  watch(() => copyLimitIssues.value.length, (remaining, previous) => {
    if (!copyDraft.value) return
    if (previous > 0 && remaining === 0) {
      saveMessage.value = '副本内容已符合当前上限，请手动保存设计'
    } else if (previous === 0 && remaining > 0) {
      saveMessage.value = '副本保留了全部内容，请按当前图层和文字上限调整后保存'
    }
  })
  const geometries = computed(() => font.value ? layers.value.map(layer => ({ layer, geometry: layerGeometry(layer, font.value!) })) : [])
  // Transient geometry never enters DesignHistory until the gesture or form is confirmed.
  const preview = shallowRef<{ layer: EditorLayer; geometry: ReturnType<typeof layerGeometry> }>()
  const displayed = computed(() => {
    const item = preview.value
    return item ? geometries.value.map(original => original.layer.id === item.layer.id ? item : original) : geometries.value
  })
  const dragging = ref(false)
  const composing = ref(false)
  const resetDraft = ref(0)
  const pending = shallowRef<EditorLayer>()
  const hasDraft = computed(() => !!pending.value)
  // History travel restores the same snapshot; the step number can be reused after branching.
  const changed = computed(() => hasDraft.value || designName.value !== savedName.value || document.value !== savedDocument.value)
  const draftError = ref('')
  const appliedRevision = ref(0)
  const historySteps = computed(() => {
    void revision.value
    return history.value?.steps.slice() ?? []
  })
  const undoCount = computed(() => { void revision.value; return history.value?.undoCount ?? 0 })
  const redoCount = computed(() => { void revision.value; return history.value?.redoCount ?? 0 })
  function fail(cause: unknown): void { error.value = cause instanceof Error ? cause.message : '编辑失败，请手动重试' }
  function releaseUnused(): void {
    const references = history.value?.assetIds() ?? new Set<string>()
    for (const [id, asset] of assets) if (!references.has(id)) { asset.image.close(); assets.delete(id) }
  }
  function dispose(): void {
    composing.value = false
    discardPreview()
    generation += 1
    contextId.value = designId.value = owner.value = saveMessage.value = ''
    saved.value = 0
    conflict.value = false
    copyDraft.value = false
    designName.value = savedName.value = ''
    unresolved = undefined
    retryOriginal = false
    listingRevision = -1
    listingUnknown.value = checkingListing.value = readOnly.value = saving.value = false
    history.value = undefined
    objectNumbers.clear()
    nextObjectNumber = 1
    font.value = undefined
    selection.value = ''
    defaultArt.value = undefined
    faceArt.value = []
    context.value = undefined
    selectedId.value = ''
    regionId.value = ''
    savedDocument.value = undefined
    importing.value = false
    error.value = ''
    releaseUnused()
  }
  function photoUrls(item: MallItem, variant: string | null) {
    return faceUrls(item) ?? [mallImage(item, variant)]
  }
  async function preloadProduct(item: MallItem, variant: string | null) {
    const urls = photoUrls(item, variant)
    const [bytes, images] = await Promise.all([fetchEditorFont(), loadPhotos(urls, urls.length)])
    return { bytes, images, urls }
  }
  async function prepareProduct(productId: string, variant?: string | null, preload?: Awaited<ReturnType<typeof preloadProduct>>) {
    const [result, bytes] = await Promise.all([
      variant !== undefined ? openMall(productId, variant).catch(cause => { throw new Error(mallError(cause)) }) : fetchEditingContext(productId),
      preload?.bytes ?? fetchEditorFont(),
    ])
    const nextContext = 'context' in result ? result.context : result
    let art: typeof defaultArt.value = undefined
    let images: HTMLImageElement[] = []
    let label = ''
    if ('context' in result) {
      const choice = result.product.variants.find(v => v.id === result.variantId)
      const kind = result.product.image
      if (kind === 'shirt' || kind === 'whistle') {
        const baseColor = kind === 'whistle' ? '#171717' : choice?.label.startsWith('红色') ? '#c7000b' : '#2259ad'
        art = { image: kind, baseColor }
        if (!nextContext.product.palette.includes(baseColor)) nextContext.product.palette.push(baseColor)
      } else {
        const urls = photoUrls(result.product, result.variantId)
        const faces = nextContext.product.faces.length
        if (preload && (urls.length !== preload.urls.length || urls.some((url, i) => url !== preload.urls[i]) ||
          (urls.length !== 1 && urls.length !== faces))) throw Error('商品底图已变化，请重新选款。')
        images = preload?.images ?? await loadPhotos(urls, faces)
        art = { image: images[0], baseColor: result.product.faceImages ? nextContext.product.palette[0] : undefined }
      }
      label = [result.product.name, result.product.id, choice?.label].filter(Boolean).join(' · ')
    }
    const initial = emptyEditorDocument(nextContext)
    if (art?.baseColor) initial.color = art.baseColor
    const nextHistory = markRaw(new DesignHistory(initial))
    const firstRegion = nextContext.product.faces[0].regions[0].id
    return {
      version: nextContext.product.id,
      apply() {
        dispose()
        contextId.value = 'context' in result ? result.contextId ?? '' : ''
        faceArt.value = images
        defaultArt.value = art
        selection.value = label
        designName.value = savedName.value = nextContext.product.name.slice(0, 180)
        context.value = nextContext
        font.value = bytes
        savedDocument.value = initial
        history.value = nextHistory
        regionId.value = firstRegion
        revision.value += 1
        busy.value = false
      },
    }
  }
  async function open(productId: string, variant?: string | null): Promise<void> {
    const expected = ++generation
    busy.value = true
    try {
      const prepared = await prepareProduct(productId, variant)
      if (expected === generation) prepared.apply()
    } catch (cause: unknown) { if (expected === generation) fail(cause) }
    finally { if (expected === generation) busy.value = false }
  }
  async function reopen(id: string, expectedOwner: string, active: () => boolean, copy = false): Promise<void> {
    const token = generation
    const original = document.value
    const staged = new Map<string, PreviewAsset>()
    try {
      const [result, bytes] = await Promise.all([loadSavedDesign(id, expectedOwner), fetchEditorFont()])
      const parsed = parseEditorDocument(result.document, result.context, bytes)
      const restored = new DesignHistory(parsed)
      const images = await loadPhotos(result.faceImages ?? [result.image], result.context.product.faces.length)
      for (const assetId of restored.assetIds()) {
        if (!active() || generation !== token) return
        const file = await result.original(assetId)
        staged.set(assetId, await readPreview(file))
      }
      if (copy && !(await availability(result.context.product.productId)).listed) throw new Error('商品已下架，无法复制')
      const binding = copy ? await copyContext(id, expectedOwner, result.context.product) : undefined
      if (await identity() !== expectedOwner) throw new Error('请核对当前账号')
      if (!active() || generation !== token) return
      if (original !== document.value || saving.value || importing.value) throw new Error('编辑内容已变化')
      dispose()
      designName.value = savedName.value = result.designName.slice(0, 180)
      contextId.value = result.contextId
      owner.value = expectedOwner
      designId.value = id
      saved.value = result.revision
      readOnly.value = !result.listed
      context.value = result.context
      selection.value = [result.name, result.context.product.productId, result.label].filter(Boolean).join(' · ')
      font.value = bytes
      faceArt.value = images
      defaultArt.value = { image: images[0], baseColor: result.faceImages ? result.context.product.palette[0] : undefined }
      for (const [assetId, asset] of staged) assets.set(assetId, asset)
      staged.clear()
      savedDocument.value = parsed
      history.value = markRaw(restored)
      regionId.value = result.context.product.faces[0].regions[0].id
      revision.value += 1
      saveMessage.value = result.listed ? '已打开保存的设计' : '商品已下架，仅可查看'
      if (binding) startCopy(binding)
    } finally {
      for (const asset of staged.values()) asset.image.close()
    }
  }
  function startCopy(binding: Awaited<ReturnType<typeof copyContext>>) {
    contextId.value = binding.id
    context.value = binding.context
    designName.value = designName.value.slice(0, 177) + '-副本'
    savedName.value = designId.value = ''
    saved.value = 0
    savedDocument.value = undefined
    copyDraft.value = true
    conflict.value = false
    saveMessage.value = '副本尚未保存，点击保存设计后创建'
    checkCopyLimits()
  }

  function checkCopyLimits() {
    if (!copyDraft.value || !document.value || !context.value || !font.value) return true
    try {
      parseEditorDocument(document.value, context.value, font.value)
      return true
    } catch {
      saveMessage.value = '副本保留了全部内容，请按当前图层和文字上限调整后保存'
      return false
    }
  }

  async function forkConflict() {
    if (!context.value || !conflict.value || saving.value || readOnly.value || !confirmPanel()) return
    const token = generation
    saving.value = true
    try {
      if (!await checkListing() || generation !== token) return
      const binding = await copyContext(designId.value, owner.value, context.value.product)
      if (await identity() !== owner.value) throw new Error('账号变更')
      if (token === generation && conflict.value && !readOnly.value) startCopy(binding)
    } catch (cause) {
      if (token === generation && cause instanceof ApiRequestError && cause.status === 410) return markUnavailable()
      if (token === generation) saveMessage.value = '未能另存，请核对原账号和商品状态。当前修改已保留。'
    } finally {
      if (token === generation) saving.value = false
    }
  }

  function rename(value: string) {
    if (!value.trim() || value.length > 180 || saving.value || readOnly.value || unresolved) return false
    designName.value = value.trim()
    saveMessage.value = '名称已修改，请保存设计'
    return true
  }

  const checkingListing = ref(false)
  const listingUnknown = ref(false)
  let listingRevision = -1
  let listingEpoch = 0
  let queryNumber = 0

  function markUnavailable() {
    listingEpoch += 1
    readOnly.value = true
    listingUnknown.value = false
    if (dragging.value && preview.value) pending.value = preview.value.layer
    dragging.value = false
    saveMessage.value = saved.value ? '商品已下架，仅可查看和导出已保存版本' : '商品已下架，尚无已保存版本可下载'
  }
  function receiveListing(state: ProductAvailability) {
    if (state.productId !== context.value?.product.productId || state.availabilityRevision < listingRevision) return
    listingRevision = state.availabilityRevision
    listingUnknown.value = false
    if (!state.listed) {
      if (!readOnly.value) markUnavailable()
    } else if (readOnly.value) {
      readOnly.value = false
      saveMessage.value = '商品已重新上架，可继续编辑'
    }
  }
  async function checkListing(): Promise<boolean> {
    if (!context.value || !contextId.value) return false
    const token = generation
    const epoch = listingEpoch
    const query = ++queryNumber
    checkingListing.value = true
    try {
      const state = await availability(context.value.product.productId)
      if (token !== generation || epoch !== listingEpoch) return false
      receiveListing(state)
      return !readOnly.value && !listingUnknown.value
    } catch {
      if (token === generation && epoch === listingEpoch && query === queryNumber) listingUnknown.value = true
      return false
    } finally {
      if (token === generation && query === queryNumber) checkingListing.value = false
    }
  }
  watch([contextId, context], ([binding, current], _, cleanup) => {
    if (!binding || !current) return
    const token = generation
    const disconnected = () => {
      if (token !== generation) return
      listingEpoch += 1
      listingUnknown.value = true
    }
    const stop = subscribe(current.product.productId, state => {
      if (token !== generation || state.availabilityRevision < listingRevision) return
      if (readOnly.value && state.listed) {
        void checkListing()
        return
      }
      receiveListing(state)
    }, disconnected)
    const refresh = () => { void checkListing() }
    window.addEventListener('offline', disconnected)
    window.addEventListener('online', refresh)
    window.addEventListener('focus', refresh)
    cleanup(() => {
      stop()
      window.removeEventListener('offline', disconnected)
      window.removeEventListener('online', refresh)
      window.removeEventListener('focus', refresh)
    })
  })
  async function save(): Promise<boolean> {
    if (!contextId.value || !document.value || readOnly.value || saving.value || !confirmPanel()) return false
    const expected = generation
    // Capture both the document and its File references before the first await.
    // History eviction during a slow identity check must not change this save.
    if (conflict.value) {
      saveMessage.value = '请先处理保存冲突'
      return false
    }
    const lookup = Boolean(unresolved) && !retryOriginal
    if (!unresolved && !checkCopyLimits()) return false
    const snapshot = unresolved ?? {
      designName: designName.value,
      contextId: contextId.value,
      operationId: crypto.randomUUID(),
      document: document.value,
      expectedRevision: saved.value,
    }
    const files = new Map<string, File>()
    // A retry reuses the original operation and its already staged files, even
    // if the current canvas no longer contains those images.
    if (!unresolved) {
      for (const region of snapshot.document.regions) {
        for (const layer of region.layers) {
          if (layer.kind !== 'image') continue
          const file = assets.get(layer.assetId)?.original
          if (!file) {
            saveMessage.value = '图片原件缺失，未保存'
            return false
          }
          files.set(layer.assetId, file)
        }
      }
    }
    saving.value = true
    saveMessage.value = lookup ? '正在核对保存结果…' : '正在保存…'
    try {
      const account = await identity()
      if (generation !== expected) return false
      if (!account) { saveMessage.value = '请登录后保存'; return true }
      if (owner.value && account !== owner.value) { saveMessage.value = '请重新登录原账号'; return false }
      owner.value = account
      if (!lookup && (!await checkListing() || generation !== expected)) return false
      for (const [id, file] of files) {
        if (generation !== expected) return false
        await upload(account, id, file)
      }
      if (generation !== expected || (!lookup && (readOnly.value || listingUnknown.value))) return false
      unresolved = snapshot
      retryOriginal = false
      const receipt = await persist(account, designId.value, snapshot, lookup)
      if (generation !== expected) return false
      if (!receipt) {
        // A late commit is still possible. Retry the identical operation only on a user action.
        retryOriginal = true
        saveMessage.value = '未查到回执，请点击保存设计手动重试上次内容'
        return false
      }
      unresolved = undefined
      designId.value = receipt.id
      saved.value = receipt.revision
      savedDocument.value = snapshot.document
      savedName.value = snapshot.designName ?? designName.value
      copyDraft.value = false
      saveMessage.value = changed.value ? '已保存此前内容，当前仍有修改' : '已保存'
    } catch (cause) {
      if (expected !== generation) return false
      const status = cause instanceof ApiRequestError ? cause.status : null
      if (cause instanceof ApiRequestError && cause.reason === 'product_image_missing') {
        unresolved = undefined
        saveMessage.value = '商品底图缺失或损坏，请联系管理员恢复原图后再保存'
        return false
      }
      if (unresolved && !lookup && status === 404) {
        unresolved = undefined
        saveMessage.value = '保存所需资源缺失，未保存。再次保存将重新上传当前图片。'
        return false
      }
      if (!lookup && (status === 400 || status === 409 || status === 410 || status === 422)) {
        unresolved = undefined
      }
      if (status === 410) markUnavailable()
      if (cause instanceof ApiRequestError && cause.reason === 'revision_conflict') {
        conflict.value = true
        saveMessage.value = '其他窗口已保存更新，本地修改已保留'
        return false
      }
      if (cause instanceof ApiRequestError && cause.reason === 'design_limit') {
        saveMessage.value = '设计份数已满，未保存。请腾出名额或联系管理员提高上限。'
        return false
      }
      saveMessage.value = status === 409 ? '保存冲突或份数已满，未覆盖设计' : status === 410 ? '商品已下架，仅可查看' :
        unresolved ? '结果待确认，请点击保存查询' : '保存失败，内容已保留，请手动重试'
    } finally { if (expected === generation) saving.value = false }
    return false
  }
  async function prepareExport() {
    if (copyDraft.value) {
      saveMessage.value = '请先手动保存副本再下载'
      return
    }
    if (conflict.value && !readOnly.value) {
      saveMessage.value = '请先处理保存冲突，再下载'
      return
    }
    if (saving.value || importing.value || !contextId.value || !document.value) return
    const expected = generation
    const target = document.value
    if (unresolved && unresolved.document !== target) {
      saveMessage.value = '请先核对上次保存，再导出当前内容'
      return
    }
    if (!readOnly.value && (changed.value || !saved.value || unresolved)) {
      if (await save()) return 'login'
      if (expected !== generation || unresolved || changed.value || savedDocument.value !== target) return
    } else {
      const account = await identity()
      if (expected !== generation) return
      if (!account) return 'login'
      if (account !== owner.value) {
        saveMessage.value = '请重新登录原账号'
        return
      }
    }
    if (!saved.value || !designId.value || !owner.value) return
    return { designId: designId.value, revision: saved.value, owner: owner.value, name: designName.value }
  }
  function commit(action: EditAction, change: (next: EditorDocument) => void): boolean {
    if (readOnly.value || !history.value || !context.value || !font.value) return false
    try {
      const next = structuredClone(history.value.current)
      change(next)
      // 复制内容可能超过当前上限，允许逐项删除和修正，保存前再完整校验。
      const policy = context.value.policy
      const validation = copyDraft.value ? { ...context.value, policy: { ...policy,
        maxLayersPerRegion: Math.max(policy.maxLayersPerRegion, ...history.value.current.regions.map(r => r.layers.length)),
        maxCharactersPerLayer: 100,
      } } : context.value
      const parsed = parseEditorDocument(next, validation, font.value)
      const previous = history.value.current
      discardPreview()
      history.value.commit(parsed, action)
      if (history.value.current !== previous && action.kind !== 'color' && !objectNumbers.has(action.layerId)) {
        objectNumbers.set(action.layerId, nextObjectNumber++)
      }
      revision.value += 1
      error.value = ''
      releaseUnused()
      return true
    } catch (cause: unknown) { fail(cause); return false }
  }
  function select(id: string): void {
    if (selectedId.value !== id) {
      if (!confirmPanel()) return
      discardPreview()
    }
    selectedId.value = id
  }
  function chooseRegion(id: string): void {
    if (!confirmPanel()) return
    select('')
    regionId.value = id
    error.value = ''
  }
  function locateCopyIssue(targetRegion: string, layerId: string | null): boolean {
    if (!copyDraft.value || !confirmPanel()) return false
    chooseRegion(targetRegion)
    select(layerId ?? '')
    return regionId.value === targetRegion && selectedId.value === (layerId ?? '')
  }
  function addLayer(layer: EditorLayer, kind: 'add' | 'duplicate' = 'add'): boolean {
    const success = commit({ kind, regionId: regionId.value, layerId: layer.id }, next => { next.regions.find(value => value.regionId === regionId.value)!.layers.push(layer) })
    if (success) select(layer.id)
    return success
  }
  function addText(): void {
    if (confirmPanel()) addLayer(newTextLayer(crypto.randomUUID()))
  }
  async function addImage(file: File): Promise<void> {
    if (importing.value) return
    const expected = generation
    const targetRegion = regionId.value
    importing.value = true
    try {
      const asset = await readPreview(file)
      if (expected !== generation || targetRegion !== regionId.value) { asset.image.close(); return }
      // A successful draft commit releases unused assets. Register the new image only afterwards.
      if (!confirmPanel()) {
        asset.image.close()
        return
      }
      const id = crypto.randomUUID()
      assets.set(id, asset)
      const widthMm = Math.min(20, 20 * asset.width / asset.height)
      const layer: EditorLayer = { kind: 'image', id: crypto.randomUUID(), assetId: id, widthMm, heightMm: widthMm * asset.height / asset.width, xMm: 5, yMm: 5, rotationDeg: 0, flipX: false, flipY: false, opacity: 1 }
      if (!addLayer(layer)) releaseUnused()
    } catch (cause: unknown) { if (expected === generation) fail(cause) }
    finally { if (expected === generation) importing.value = false }
  }
  function replace(layer: EditorLayer, kind: 'edit' | Alignment = 'edit'): boolean {
    return commit({ kind, regionId: regionId.value, layerId: layer.id }, next => {
      const target = next.regions.find(value => value.regionId === regionId.value)!
      const index = target.layers.findIndex(value => value.id === layer.id)
      if (index >= 0) target.layers[index] = structuredClone(layer)
    })
  }
  function remove(): void {
    if (!confirmPanel() || !selected.value) return
    commit({ kind: 'remove', regionId: regionId.value, layerId: selectedId.value }, next => { const target = next.regions.find(value => value.regionId === regionId.value)!; target.layers = target.layers.filter(layer => layer.id !== selectedId.value) })
    select('')
  }
  function duplicate(): void {
    if (!confirmPanel() || !selected.value) return
    addLayer({ ...selected.value, id: crypto.randomUUID() }, 'duplicate')
  }
  function reorder(offset: number): void {
    if (!confirmPanel()) return
    commit({ kind: 'reorder', regionId: regionId.value, layerId: selectedId.value }, next => {
      const target = next.regions.find(value => value.regionId === regionId.value)!.layers
      const index = target.findIndex(layer => layer.id === selectedId.value)
      const destination = index + offset
      if (index < 0 || destination < 0 || destination >= target.length) return
      const [layer] = target.splice(index, 1)
      target.splice(destination, 0, layer)
    })
  }
  function align(mode: Alignment): void {
    if (!confirmPanel() || !selected.value || !region.value || !font.value) return
    const layer = { ...selected.value }
    // Compute a fixed destination in local coordinates, independent of previous clicks.
    const geometry = layerGeometry({ ...layer, xMm: 0, yMm: 0 }, font.value)
    const points = geometry.outline?.curves.flat() ?? []
    // Rotated visual extent, not the unrotated edit box. Curve control hull is conservative.
    const angle = layer.rotationDeg * Math.PI / 180
    const width = Math.abs(Math.cos(angle)) * geometry.widthMm + Math.abs(Math.sin(angle)) * geometry.heightMm
    const height = Math.abs(Math.sin(angle)) * geometry.widthMm + Math.abs(Math.cos(angle)) * geometry.heightMm
    const horizontal = mode === 'left' || mode === 'center' || mode === 'right'
    const axis = horizontal ? 'xMm' : 'yMm'
    const span = horizontal ? region.value.widthMm : region.value.heightMm
    const extent = horizontal ? width : height
    const offset = ((horizontal ? geometry.widthMm : geometry.heightMm) - extent) / 2
    const coordinates = points.map(point => horizontal ? point.x : point.y)
    const min = coordinates.length ? Math.min(...coordinates) : offset
    const max = coordinates.length ? Math.max(...coordinates) : offset + extent
    let target = (span - min - max) / 2
    if (mode === 'left' || mode === 'top') target = -min
    if (mode === 'right' || mode === 'bottom') target = span - max
    // Roundoff from the glyph scale, center translation and rotation only.
    const tolerance = Number.EPSILON * (geometry.widthMm + geometry.heightMm + extent)
    layer[axis] = Math.abs(target) <= tolerance ? 0 : target
    if (Object.is(layer[axis], selected.value[axis])) return
    replace(layer, mode)
  }
  function discardPreview(): void {
    preview.value = undefined
    pending.value = undefined
    draftError.value = ''
    dragging.value = false
    resetDraft.value += 1
  }
  function centerTypography(layer: EditorLayer): void {
    if (!font.value || layer.kind !== 'text' || selected.value?.kind !== 'text') return
    // Anchor each tick to the committed box to avoid drift during a drag.
    const original = geometries.value.find(item => item.layer.id === layer.id)!.geometry
    const updated = layerGeometry(layer, font.value)
    layer.xMm = selected.value.xMm + (original.widthMm - updated.widthMm) / 2
    layer.yMm = selected.value.yMm + (original.heightMm - updated.heightMm) / 2
  }
  function previewPanel(layer: EditorLayer, source: 'field' | 'typography' | 'slider' = 'field'): boolean {
    if (readOnly.value || dragging.value || !font.value || !context.value || layer.id !== selectedId.value) return false
    if (draftError.value) error.value = ''
    draftError.value = ''
    // Validate a single layer with the document parser, without reparsing unrelated layers.
    const sample = emptyEditorDocument(context.value)
    const index = sample.regions.findIndex(item => item.regionId === regionId.value)
    sample.regions[index].layers.push(layer)
    try {
      if (source !== 'field') centerTypography(layer)
      const parsed = parseEditorDocument(sample, context.value, font.value)
      const candidate = parsed.regions[index].layers[0]
      pending.value = candidate
      preview.value = { layer: candidate, geometry: layerGeometry(candidate, font.value) }
      if (source === 'slider') error.value = ''
      return true
    } catch (cause) {
      if (source === 'slider') fail(cause)
      else pending.value = layer
      return false
    }
  }
  function confirmPanel(): boolean {
    if (composing.value) return false
    const layer = pending.value
    if (!layer) return true
    const before = document.value
    if (!replace(layer)) {
      draftError.value = error.value
      preview.value = undefined
      return false
    }
    if (before !== document.value) appliedRevision.value += 1
    return true
  }
  function previewDrag(layer: EditorLayer, bending = false): void {
    if (!dragging.value || !region.value || !font.value || layer.id !== selectedId.value) return
    // Match the font size and bitmap limits of the shared document parser.
    if (layer.kind === 'text' && (layer.fontSizeMm < 0.5 || layer.fontSizeMm > 40)) return
    if (layer.kind === 'image' && (layer.widthMm > 200 || layer.heightMm > 200)) return
    try {
      if (bending) centerTypography(layer)
      preview.value = { layer, geometry: assertLayerWithin(layer, region.value, font.value) }
      if (bending) error.value = ''
    } catch (cause) {
      // Keep the last legal pointer position when the proposed outline leaves the region.
      if (bending) fail(cause)
    }
  }
  function finishDrag(bending = false): void {
    if (readOnly.value) return
    const layer = preview.value?.layer
    const boundaryError = bending && error.value
    if (dragging.value && layer && replace(layer)) {
      if (boundaryError) error.value = boundaryError
      return
    }
    discardPreview()
  }
  function travel(direction: 'undo' | 'redo'): void {
    if (readOnly.value || dragging.value || !confirmPanel()) return
    if (!(direction === 'undo' ? undoCount.value : redoCount.value)) return
    discardPreview()
    history.value?.[direction]()
    revision.value += 1
    if (!selected.value) selectedId.value = ''
    error.value = ''
    releaseUnused()
  }
  function chooseColor(value: string): void {
    if (confirmPanel()) commit({ kind: 'color' }, next => { next.color = value })
  }
  return { handoff, preloadProduct, prepareProduct, savePending: () => Boolean(unresolved), listingUnknown, markUnavailable, copyLimitIssues, locateCopyIssue, designName, rename, forkConflict, conflict, prepareExport, objectNumbers, hasDraft, draftError, appliedRevision, checkListing, checkingListing, checkIdentity: identity, listDesigns, reopen, contextId, designId, owner, saved, saving, saveMessage, readOnly, save, selection, productArt, context, font, document, region, regionId, layers, selected, selectedId, geometries, assets, error, busy, importing, changed, historySteps, undoCount, redoCount, open, dispose, select, chooseRegion, addText, addImage, replace, remove, duplicate, reorder, align, preview, displayed, dragging, composing, resetDraft, discardPreview, previewPanel, confirmPanel, previewDrag, finishDrag, travel, chooseColor }
})
