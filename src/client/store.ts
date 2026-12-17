/**
 * 面板的状态和动作。放在组件外面：切到对话再回来时，页面组件会重新创建，
 * 而选中的条目、列表和正在下载的附件都要还在。
 */
namespace MycoZentao {
  /** 搜索框停下输入这么久才去查 Bug，免得每敲一个字就请求一次 */
  const TYPING_MS = 1000
  /** 附件排队时，隔这么久问一次轮到没有 */
  const QUEUE_MS = 1000
  /** 0.2 版把每个迭代选的产品存在浏览器里，现在由宿主保存 */
  const OLD_PRODUCTS_KEY = 'myco-zentao.products.v1'

  export interface Product {
    id: number
    name: string
  }
  interface Bugs {
    items: ZentaoItem[]
    total: number
    hasMore: boolean
    truncated: boolean
  }
  export interface Listing {
    rows: ZentaoRow[]
    total: number
    hasMore: boolean
    truncated: boolean
    warnings: string[]
    loading: boolean
    /** 取到过内容；为 false 时不能说「没有符合条件的」 */
    ready: boolean
    error: string
  }

  const emptyItems = (): ZentaoItems => ({ items: [], storyHours: {}, mismatches: {}, warnings: [], truncated: false })
  const emptyBugs = (): Bugs => ({ items: [], total: 0, hasMore: false, truncated: false })
  /**
   * stale 表示内容还没取或已经过时，显示到这个标签时再取；
   * refresh 表示那时不用宿主的缓存，重新读禅道
   */
  const newList = () => ({ loading: false, error: '', stale: true, refresh: false })

  /** 取出 0.2 版为这个迭代存的产品选择，取过就删。没有或已经不适用时为 undefined。 */
  export function takeOldProducts(executionId: number, products: Product[]): number[] | undefined {
    try {
      const saved = JSON.parse(readText(OLD_PRODUCTS_KEY) || '{}')
      const ids: unknown = saved[executionId]
      if (!Array.isArray(ids)) return undefined
      delete saved[executionId]
      saveText(OLD_PRODUCTS_KEY, JSON.stringify(saved))
      const known = products.map(item => item.id).filter(id => ids.includes(id))
      return known.length ? known : undefined
    } catch {
      return undefined
    }
  }

  export class PanelStore {
    ready = false
    status: ZentaoStatus | null = null
    /** 会话失效的原因，有内容时显示登录表单 */
    loginHint = ''
    executionId = 0
    products: Product[] = []
    productIds: number[] = []
    loadingScope = false
    /** 迭代和产品都取到了，可以取列表 */
    scopeReady = false
    tab: ZentaoKind
    /** 「总结」跨迭代和产品，和三个列表分开 */
    summary: boolean
    /** 每个标签各自记住筛选，切换标签不丢 */
    filters: Record<ZentaoKind, ZentaoFilter>
    /** 每页条数，每个标签各选各的 */
    pageSizes: Record<ZentaoKind, number>
    selected: { kind: ZentaoKind; id: number } | null = null
    detailError = ''
    loadingDetail = false
    /** 在列表上点了「新建对话」、还在读内容的条目 */
    preparing: { kind: ZentaoKind; id: number } | null = null
    /** 附件的下载进展，按附件编号 */
    saves = new Map<number, ZentaoSave>()
    readonly weekly: WeeklyStore

    private listed: ZentaoExecution[] = []
    /** 正在看的迭代，信息在取到列表之前就有 */
    private opened: ZentaoExecution | null = null
    private startError = ''
    /** 只是下拉里的选项没读到，不影响正在看的迭代 */
    private listedError = ''
    private lists = { story: newList(), bug: newList(), task: newList() }
    private items = { story: emptyItems(), task: emptyItems() }
    private bugs = emptyBugs()
    private found: ZentaoDetail | null = null
    private shown: { story: number; task: number }
    private started = false
    private typing = 0
    private listener: (() => void) | undefined
    private readonly nextScope = latestOnly()
    private readonly nextList = { story: latestOnly(), bug: latestOnly(), task: latestOnly() }
    private readonly nextDetail = latestOnly()
    private reading = new AbortController()
    /** 最近一次打开详情，读完或被取消时结束，不会抛错 */
    private opening = Promise.resolve()
    private preparation = new AbortController()

    constructor() {
      const view = readView({ getItem: readText })
      this.tab = view.tab
      this.summary = view.summary
      this.filters = view.filters
      this.pageSizes = view.pageSizes
      this.shown = this.firstPage()
      this.weekly = new WeeklyStore({
        owner: () => `${this.status?.baseUrl}|${this.status?.account}`,
        fail: err => this.fail(err),
        changed: () => this.changed()
      })
    }

    /** 页面打开。第一次读取登录状态；再次打开时保留原有内容，后台重新读取。 */
    open(listener: () => void): () => void {
      this.listener = listener
      if (!this.started) {
        this.started = true
        void this.init()
      } else if (this.ready && !this.needLogin) {
        void this.reloadDetail()
        if (this.startError) void this.retryScope()
        else {
          this.expire(ZENTAO_KINDS)
          void this.show(true)
        }
      }
      return () => {
        if (this.listener !== listener) return
        this.listener = undefined
        // 弹窗不能出现在别的界面上
        this.cancelPrepare()
      }
    }

    private changed(): void {
      this.listener?.()
    }
    private set(patch: Partial<PanelStore>): void {
      Object.assign(this, patch)
      this.changed()
    }

    get needLogin(): boolean {
      return !this.status?.configured || Boolean(this.loginHint)
    }

    get executions(): ZentaoExecution[] {
      const now = this.opened
      if (!now || this.listed.some(item => item.id === now.id)) return this.listed
      // 列表里没有它，多半是刚在禅道关闭了。接着看不打断，但不能再标「进行中」
      return this.listed.length ? [{ ...now, status: '' }, ...this.listed] : [now]
    }

    get scopeError(): string {
      return this.startError || this.listedError
    }

    /** 父子任务不在同一个需求下的，取到迭代的任务后才有 */
    get mismatches(): Record<number, ZentaoMismatch> {
      return this.items.task.mismatches
    }

    get detail(): ZentaoDetail | null {
      return this.found && this.complete(this.found)
    }
    private complete(detail: ZentaoDetail): ZentaoDetail {
      return fixParents(detail, this.mismatches)
    }

    /** 当前标签的列表，三种条目用同一套展示。 */
    get list(): Listing {
      const { tab } = this
      const { loading, error, stale } = this.lists[tab]
      const state = { loading, error, ready: !stale }
      if (tab === 'bug') {
        const { items, total, hasMore, truncated } = this.bugs
        return { rows: flatRows(items), total, hasMore, truncated, warnings: [], ...state }
      }
      const today = todayKey()
      const matches = (item: ZentaoItem) => matchItem(item, this.filters[tab], today)
      const { task, story } = this.items
      const all =
        tab === 'story'
          ? // 需求接口不带消耗，任务取到后才有，用来标「超预算」
            flatRows(story.items.filter(matches).map(item => ({ ...item, ...task.storyHours[item.id] })))
          : // 子任务跟在父任务后面；父任务被筛掉时子任务照常显示
            nestTasks(task.items.filter(matches), task.items)
      const rows = all.slice(0, this.shown[tab])
      const { truncated } = this.items[tab]
      const warnings = [...this.items[tab].warnings]
      if (tab === 'story' && task.truncated) warnings.push('迭代的任务没有取全，「超预算」可能有漏标')
      return { rows, total: all.length, hasMore: rows.length < all.length, truncated, warnings, ...state }
    }

    /** 会话失效时回到登录表单，其余错误交给调用处显示。 */
    private fail(err: unknown): string {
      const message = messageOf(err)
      const code = err instanceof RequestError ? err.code : ''
      if (code === 'SESSION_EXPIRED' || code === 'NOT_CONFIGURED') this.loginHint = message
      return message
    }

    private reset(): void {
      this.nextScope()
      this.weekly.reset()
      this.listed = []
      this.opened = null
      this.startError = ''
      this.listedError = ''
      this.clearScope()
      this.clearDetail()
      this.set({ executionId: 0, loadingScope: false })
    }
    private clearScope(): void {
      window.clearTimeout(this.typing)
      this.typing = 0
      this.cancelPrepare()
      this.scopeReady = false
      this.products = []
      this.productIds = []
      this.items = { story: emptyItems(), task: emptyItems() }
      this.bugs = emptyBugs()
      for (const kind of ZENTAO_KINDS) {
        // 旧的请求回来后不能再写进来
        this.nextList[kind]()
        this.lists[kind] = newList()
      }
    }
    clearDetail(): void {
      this.nextDetail()
      this.reading.abort()
      this.found = null
      this.set({ selected: null, detailError: '', loadingDetail: false })
    }

    private async init(): Promise<void> {
      try {
        this.status = await request<ZentaoStatus>('status')
      } catch (err) {
        this.startError = messageOf(err)
        // 服务没响应时留给用户重试，不能当成没登录
        this.started = false
      }
      this.set({ ready: true })
      await this.show()
    }
    retryInit(): void {
      this.started = true
      this.startError = ''
      this.set({ ready: false })
      void this.init()
    }

    async login(input: { baseUrl: string; account: string; password: string }): Promise<void> {
      const before = this.status
      const status = await request<ZentaoStatus>('login', input)
      this.reset()
      // 同一个账号重新登录时，下载还在继续
      if (status.account !== before?.account || status.baseUrl !== before.baseUrl) this.saves.clear()
      this.set({ status, loginHint: '' })
      void this.show()
    }

    async logout(): Promise<void> {
      this.cancelPrepare()
      const status = await request<ZentaoStatus>('logout')
      this.reset()
      this.saves.clear()
      window.localStorage.removeItem(WEEKLY_KEY)
      this.set({ status, loginHint: '' })
    }

    /**
     * 取正在看的标签缺的内容，别的标签等切过去再取。
     * 禅道对同一个会话的请求是排队处理的，多取一样，用户等的那一样就晚一点。
     * keep 保持 Bug 已经展开的条数。
     */
    private async show(keep = false): Promise<void> {
      if (this.summary || this.needLogin || this.loadingScope) return
      if (!this.scopeReady) return this.startError ? undefined : this.start()
      const kind = this.tab
      if (this.lists[kind].stale && !(await (kind === 'bug' ? this.loadBugs({ keep }) : this.loadItems(kind)))) return
      // 任务只用来给需求标「超预算」，等需求显示出来再补
      if (kind !== 'story' || this.tab !== 'story' || this.summary || !this.lists.task.stale) return
      await this.loadItems('task', true)
    }

    /** 先进上次的迭代，下拉里的其他迭代随后再补；没有上次的就选列表里的第一个。 */
    private async start(): Promise<void> {
      const last = this.status?.lastExecutionId
      if (!last) return this.selectFirst()
      await this.selectExecution(last, true)
      if (this.scopeReady && !this.listed.length) await this.updateExecutions()
    }

    private async selectFirst(): Promise<void> {
      const current = this.nextScope()
      this.startError = ''
      this.set({ executionId: 0, loadingScope: true })
      try {
        const rows = await this.fetchExecutions()
        if (!current()) return
        this.loadingScope = false
        const first = rows[0]
        if (first) await this.selectExecution(first.id)
        // 一个能选的都没有
        else this.reset()
      } catch (err) {
        if (!current()) return
        this.startError = this.fail(err)
        this.set({ loadingScope: false })
      }
    }

    private async fetchExecutions(): Promise<ZentaoExecution[]> {
      const session = this.status
      const { executions } = await request<{ executions: ZentaoExecution[] }>('executions')
      // 期间退出了登录或换了账号的不能用
      if (this.status === session) {
        this.listed = executions
        this.listedError = ''
        this.changed()
      }
      return executions
    }

    /** 打开迭代下拉时更新选项，宿主缓存 5 分钟。已经有选项时，没更新成不用提示。 */
    async updateExecutions(): Promise<void> {
      const session = this.status
      try {
        await this.fetchExecutions()
      } catch (err) {
        // 期间重新登录过的，旧会话的错误不能把新会话带回登录页
        if (this.status !== session) return
        const message = this.fail(err)
        if (!this.listed.length) this.listedError = `迭代列表没有读到：${message}`
        this.changed()
      }
    }

    /** remembered 表示不是刚从下拉里选的，它可能已经关闭或读不到了，这时改选第一个。 */
    async selectExecution(id: number, remembered = false): Promise<void> {
      const current = this.nextScope()
      if (this.executionId !== id) {
        // 旧迭代的内容不能留在新迭代下面
        this.clearScope()
        this.clearDetail()
      }
      this.startError = ''
      this.set({ executionId: id, loadingScope: true })
      try {
        const data = await request<{ execution: ZentaoExecution; products: Product[]; selected: number[] }>(
          'execution',
          { id }
        )
        if (!current()) return
        if (remembered && data.execution.status === 'closed') return this.selectFirst()
        this.opened = data.execution
        this.set({
          products: data.products,
          productIds: takeOldProducts(id, data.products) ?? data.selected,
          loadingScope: false,
          scopeReady: true
        })
        this.remember()
        await this.reloadLists()
      } catch (err) {
        if (!current()) return
        if (remembered && (await this.isGone(id, err))) return current() ? this.selectFirst() : undefined
        if (!current()) return
        this.startError = this.fail(err)
        this.set({ loadingScope: false })
      }
    }

    /**
     * 读不到的迭代是不是已经删掉或没有权限。禅道临时出错时错误码和没有权限一样，
     * 要看列表里还有没有它，不能因为一次出错就把用户换到别的迭代。
     */
    private async isGone(id: number, err: unknown): Promise<boolean> {
      const code = err instanceof RequestError ? err.code : ''
      if (code === 'NOT_FOUND') return true
      if (code !== 'HTTP_ERROR' && code !== 'BAD_RESPONSE') return false
      const rows = await this.fetchExecutions().catch(() => undefined)
      return Boolean(rows && !rows.some(item => item.id === id))
    }

    retryScope(): Promise<void> {
      this.listedError = ''
      if (!this.startError) return this.updateExecutions()
      return this.executionId ? this.selectExecution(this.executionId, !this.scopeReady) : this.start()
    }

    /** 让宿主记住这次的迭代和产品。没记住只影响下次打开，不提示。 */
    private remember(): void {
      const { executionId, productIds } = this
      void request('choose', { executionId, productIds }).catch(() => undefined)
    }

    private expire(kinds: ZentaoKind[], refresh = false): void {
      for (const kind of kinds) {
        this.lists[kind].stale = true
        if (refresh) this.lists[kind].refresh = true
      }
    }

    private firstPage() {
      return { story: this.pageSizes.story, task: this.pageSizes.task }
    }

    /** 迭代或产品变了，三个列表都要重新取。 */
    private reloadLists(): Promise<void> {
      this.shown = this.firstPage()
      this.expire(ZENTAO_KINDS)
      return this.show()
    }

    setProducts(ids: number[]): void {
      this.set({ productIds: ids })
      this.remember()
      void this.reloadLists()
    }

    /** 「刷新」：重新读当前标签和打开的详情，不动别的标签。 */
    refreshList(): void {
      const kind = this.tab
      if (kind !== 'bug') this.shown[kind] = this.pageSizes[kind]
      this.expire(kind === 'story' ? ['story', 'task'] : [kind], true)
      void this.reloadDetail()
      void this.show()
    }

    /** 取到并且还用得上时返回 true。 */
    private async loadItems(kind: 'story' | 'task', background = false): Promise<boolean> {
      const current = this.nextList[kind]()
      const state = this.lists[kind]
      const { refresh } = state
      Object.assign(state, { loading: true, error: '', stale: false, refresh: false })
      this.changed()
      let done = false
      try {
        const { executionId, productIds } = this
        const data = await request<ZentaoItems>('items', { kind, executionId, productIds, refresh, background })
        if (!current()) return false
        this.items[kind] = data
        done = true
      } catch (err) {
        if (!current()) return false
        Object.assign(state, { error: this.fail(err), stale: true })
      }
      state.loading = false
      this.changed()
      return done
    }

    /** append 接着往下取；keep 保持已经展开的条数，写操作之后重新读取时用。 */
    private async loadBugs({ append = false, keep = false } = {}): Promise<boolean> {
      window.clearTimeout(this.typing)
      this.typing = 0
      const current = this.nextList.bug()
      const state = this.lists.bug
      if (!this.productIds.length) {
        this.bugs = emptyBugs()
        Object.assign(state, { loading: false, error: '', stale: false })
        this.changed()
        return true
      }
      const { refresh } = state
      Object.assign(state, { loading: true, error: '', stale: false, refresh: false })
      this.changed()
      const { keyword, keywordField = '', status, range, mine } = this.filters.bug
      const count = this.bugs.items.length
      let done = false
      try {
        const data = await request<Bugs>('bugs', {
          productIds: this.productIds,
          keyword: keyword.trim(),
          keywordField: keywordField.trim(),
          status,
          openedAfter: openedAfter(range, todayKey()),
          mine,
          offset: append ? count : 0,
          limit: keep ? Math.max(count, this.pageSizes.bug) : this.pageSizes.bug,
          refresh
        })
        if (!current()) return false
        this.bugs = append ? { ...data, items: [...this.bugs.items, ...data.items] } : data
        done = true
      } catch (err) {
        if (!current()) return false
        Object.assign(state, { error: this.fail(err), stale: true })
      }
      state.loading = false
      this.changed()
      return done
    }

    private saveView(): void {
      const { tab, summary, filters, pageSizes } = this
      saveText(VIEW_KEY, viewToJson({ tab, summary, filters, pageSizes }))
    }

    setTab(tab: ZentaoKind): void {
      this.cancelPrepare()
      this.set({ tab, summary: false })
      this.saveView()
      void this.show()
    }

    showSummary(): void {
      this.cancelPrepare()
      this.set({ summary: true })
      this.saveView()
    }

    /** Bug 要重新向宿主取；需求和任务在本机筛选，回到第一页即可。 */
    setFilter(kind: ZentaoKind, patch: Partial<ZentaoFilter>): void {
      this.filters[kind] = { ...this.filters[kind], ...patch }
      this.saveView()
      if (kind !== 'bug') {
        this.shown[kind] = this.pageSizes[kind]
        this.changed()
        return
      }
      if (patch.keyword === undefined && patch.keywordField === undefined) {
        void this.loadBugs()
        return
      }
      // 等输入停下来再查；这期间算加载中，旧结果不能再接着「加载更多」
      this.nextList.bug()
      this.lists.bug.loading = true
      this.changed()
      window.clearTimeout(this.typing)
      this.typing = window.setTimeout(() => void this.loadBugs(), TYPING_MS)
    }

    /** 内容已经定了（按了回车或选了历史），不用等输入停下来 */
    searchNow(): void {
      if (this.typing) void this.loadBugs()
    }

    loadMore(): void {
      if (this.tab === 'bug') {
        void this.loadBugs({ append: true })
        return
      }
      this.shown[this.tab] += this.pageSizes[this.tab]
      this.changed()
    }

    /** 换了每页条数，从第一页重新显示 */
    setPageSize(size: number): void {
      const kind = this.tab
      this.pageSizes[kind] = size
      this.saveView()
      if (kind === 'bug') {
        void this.loadBugs()
        return
      }
      this.shown[kind] = size
      this.changed()
    }

    select(kind: ZentaoKind, id: number): Promise<void> {
      return (this.opening = this.readDetail(kind, id))
    }

    private async readDetail(kind: ZentaoKind, id: number): Promise<void> {
      const same = this.selected?.kind === kind && this.selected.id === id
      if (!same) this.found = null
      else if (this.found?.taskHours === 'failed') this.found = { ...this.found, taskHours: 'pending' }
      const current = this.nextDetail()
      // 上一条没读完的不用再读
      this.reading.abort()
      this.reading = new AbortController()
      const { signal } = this.reading
      this.set({ selected: { kind, id }, detailError: '', loadingDetail: true })
      try {
        const data = await request<ZentaoDetail>('detail', { kind, id }, { signal })
        if (!current()) return
        // 先显示需求本身；重新读同一条时旧内容还在，等工时也到了再一起换，免得闪一下
        if (!this.found || hoursUnread(this.found)) {
          this.found = data
          this.changed()
        }
        const full = data.taskHours === 'pending' ? await this.readTasks(data, signal) : data
        if (!current()) return
        this.found = full
      } catch (err) {
        if (!current()) return
        this.detailError = this.fail(err)
        // 上一次的工时请求已经取消，不会再到了
        if (this.found?.taskHours === 'pending') this.found = { ...this.found, taskHours: 'failed' }
      }
      this.set({ loadingDetail: false })
    }

    /** 需求下任务的指派人和工时。没取到时需求照常显示，只说明缺了什么。 */
    private async readTasks(story: ZentaoDetail, signal: AbortSignal): Promise<ZentaoDetail> {
      try {
        const read = await request<ZentaoStoryTasks>('storyTasks', { id: story.item.id }, { signal })
        return withStoryTasks(story, read)
      } catch (err) {
        if (!signal.aborted) this.fail(err)
        return { ...story, taskHours: 'failed' }
      }
    }

    cancelPrepare(): void {
      this.preparation.abort()
      if (this.preparing) this.set({ preparing: null })
    }

    /**
     * 读一条的完整内容，给「新建对话」用，不打开详情；详情里已经有的直接用。
     * 等的时候又点了别的操作、换了标签、离开禅道或退出登录，就返回 null。
     */
    async prepare(kind: ZentaoKind, id: number): Promise<ZentaoDetail | null> {
      this.cancelPrepare()
      const opened = () => {
        const { detail } = this
        const same = detail?.item.kind === kind && detail.item.id === id
        return same && detail.taskHours !== 'pending' ? detail : null
      }
      const shown = opened()
      if (shown) return shown
      const { signal } = (this.preparation = new AbortController())
      const dropped = () => signal.aborted || this.needLogin
      this.set({ preparing: { kind, id } })
      try {
        // 详情正在读同一条时等它读完，不重复读
        if (this.selected?.kind === kind && this.selected.id === id) await this.opening
        if (dropped()) return null
        const read = opened()
        if (read) return read
        const data = await request<ZentaoDetail>('detail', { kind, id }, { signal })
        const full = data.taskHours === 'pending' ? await this.readTasks(data, signal) : data
        return dropped() ? null : this.complete(full)
      } catch (err) {
        if (signal.aborted) return null
        this.fail(err)
        throw err
      } finally {
        if (!signal.aborted) this.set({ preparing: null })
      }
    }

    async reloadDetail(): Promise<void> {
      if (this.selected) await this.select(this.selected.kind, this.selected.id)
    }

    /**
     * 宿主先确认附件能下载，再交给浏览器保存，失败时能说明原因。
     * 同时下载的有上限（见宿主的 downloads.ts），超出的在这里排队。
     */
    async saveFile(file: ZentaoFile): Promise<void> {
      const session = this.status
      let shown: ZentaoSave | undefined
      const report = (save: ZentaoSave) => {
        shown = save
        this.saves.set(file.id, save)
        this.changed()
      }
      // 排队或读取时退出了登录、换了账号，就不再继续
      const dropped = () => this.saves.get(file.id) !== shown
      report({ busy: true, failed: false, text: '' })
      try {
        let path = ''
        while (!path) {
          path = (await request<{ path: string }>('fileOpen', { id: file.id, name: file.name })).path
          if (dropped()) return
          if (path) break
          report({ busy: true, failed: false, text: '前面的附件下载完就开始' })
          await new Promise(resolve => window.setTimeout(resolve, QUEUE_MS))
          if (dropped()) return
        }
        const link = document.createElement('a')
        link.href = path
        link.download = file.name
        document.body.append(link)
        link.click()
        link.remove()
        report({ busy: false, failed: false, text: '已开始下载' })
      } catch (err) {
        if (dropped()) return
        // 期间重新登录过的，旧会话失效不能把新会话带回登录页
        const text = this.status === session ? this.fail(err) : messageOf(err)
        report({ busy: false, failed: true, text })
      }
    }

    /** 写过之后过时的列表：任务变了，需求的工时和状态也会变。 */
    private reloadAfter(kind: ZentaoKind): void {
      this.expire(kind === 'bug' ? ['bug'] : ['story', 'task'])
      void this.show(true)
    }

    /** 写入成功后刷新详情和所在列表。 */
    afterWrite(kind: ZentaoKind): void {
      void this.reloadDetail()
      this.reloadAfter(kind)
    }

    /** 新建成功后刷新列表并打开新条目，它可能被当前筛选挡住。禅道没给编号时只刷新列表。 */
    afterCreate(kind: ZentaoKind, id: number): void {
      if (id) void this.select(kind, id)
      this.reloadAfter(kind)
    }
  }
}
