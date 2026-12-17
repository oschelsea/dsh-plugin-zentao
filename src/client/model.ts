/** 禅道面板的类型和纯函数，不碰 DOM。类型与宿主 src/service.ts 的返回一致。 */
namespace MycoZentao {
  export type ZentaoKind = 'story' | 'bug' | 'task'

  export interface ZentaoStatus {
    configured: boolean
    loggedIn: boolean
    baseUrl: string
    account: string
    lastExecutionId: number
  }

  export interface ZentaoExecution {
    id: number
    name: string
    projectName: string
    status: string
    begin: string
    end: string
  }

  export interface ZentaoItem {
    id: number
    kind: ZentaoKind
    title: string
    status: string
    statusName: string
    pri: number
    severity: number
    assignedTo: string
    mine: boolean
    openedBy: string
    deadline: string
    openedDate: string
    estimate: number
    consumed: number
    left: number
    /** 任务的父任务编号，没有为 0 */
    parentId: number
    /** 任务下面还有子任务；父任务只是包装，工时记在子任务上 */
    isParent: boolean
    /** 能不能在下面建任务，由宿主按禅道的规则判断 */
    canAddTask: boolean
    url: string
  }

  /** 条目上能做的事，也是对应弹窗的名字 */
  export type ZentaoAction = 'chat' | 'task' | 'comment' | 'assign' | 'resolve' | 'workhours'

  /** 这一条现在能做哪些事，按显示的先后排列。列表位置有限，不常用的备注和解决只放在详情里。 */
  export function itemActions(item: ZentaoItem, inList = false): Array<{ name: ZentaoAction; label: string }> {
    const { kind, status } = item
    const actions: Array<{ name: ZentaoAction; label: string; show: boolean }> = [
      { name: 'chat', label: '新建对话', show: true },
      { name: 'task', label: kind === 'story' ? '建任务' : '建子任务', show: item.canAddTask },
      { name: 'comment', label: '备注', show: !inList && kind === 'bug' },
      { name: 'assign', label: '指派', show: kind === 'bug' && status !== 'closed' },
      {
        name: 'resolve',
        label: '解决',
        show: !inList && kind === 'bug' && ['active', 'confirmed'].includes(status)
      },
      // 父任务只是汇总，工时记在子任务上
      { name: 'workhours', label: '工时', show: kind === 'task' && !item.isParent }
    ]
    return actions.filter(action => action.show)
  }

  /** 列表里的一行。任务按父子关系排好，子任务紧跟在父任务后面并缩进。 */
  export interface ZentaoRow extends ZentaoItem {
    depth: number
    /** 父任务不在当前列表里时，用它说明这条属于谁；能找到时是父任务标题 */
    parentTitle: string
    /** 整个迭代里挂在这条下面的子任务数 */
    childCount: number
  }

  export interface ZentaoImageRef {
    url: string
    name: string
  }

  /** 正文的一段：先文字，后面跟着紧挨着的图片。没有文字或没有图片时为空。 */
  export interface ZentaoRichPart {
    text: string
    images: ZentaoImageRef[]
  }

  export interface ZentaoFile {
    id: number
    name: string
    size: number
  }

  /** 一个附件的下载进展，显示在它下面。 */
  export interface ZentaoSave {
    busy: boolean
    failed: boolean
    text: string
  }

  export interface ZentaoDetail {
    item: ZentaoItem
    /** 正文里的文字和图片按禅道的次序排列 */
    desc: ZentaoRichPart[]
    steps: ZentaoRichPart[]
    /** 附件里的图片，正文里已经有的不重复 */
    images: ZentaoImageRef[]
    /** 上传的附件，包括图片 */
    files: ZentaoFile[]
    fields: Array<{ label: string; value: string }>
    /** 按时间升序，只带最近的几条 */
    actions: Array<{ actor: string; date: string; content: ZentaoRichPart[] }>
    /** 更早、没有带上的动态条数 */
    actionsOmitted: number
    tasks: ZentaoItem[]
    /**
     * 需求下的任务先只有名称和状态（pending），指派人和工时要再取一次：
     * 都取到是 ready，缺了几条是 partial，没取到是 failed。其他条目一直是 ready
     */
    taskHours: 'ready' | 'pending' | 'partial' | 'failed'
    /** partial 时没读到的任务编号 */
    unread?: number[]
    links: { storyId: number; storyTitle: string; parentId: number; parentTitle: string }
  }

  export interface Hours {
    consumed: number
    left: number
  }

  /** 需求下的任务，以及叶子任务的工时合计。 */
  export interface ZentaoStoryTasks extends Hours {
    tasks: ZentaoItem[]
    /** 没读到的任务，只有名称和状态 */
    unread: number[]
  }

  /** 父子任务应该属于同一个需求，不一致时由宿主给出说明。 */
  export interface ZentaoMismatch {
    text: string
    isParent: boolean
  }

  /** 迭代里的需求或任务。storyHours 是各需求的工时合计，mismatches 是有问题的父子任务，都只有取任务时才有。 */
  export interface ZentaoItems {
    items: ZentaoItem[]
    storyHours: Record<number, Hours>
    mismatches: Record<number, ZentaoMismatch>
    warnings: string[]
    truncated: boolean
  }

  export interface ZentaoTaskOptions {
    executionName: string
    members: Array<{ account: string; name: string }>
    types: Array<{ id: string; name: string }>
    /** 父任务没有关联需求时才有，用来补选 */
    stories: Array<{ id: string; name: string }>
    assignedTo: string
    estStarted: string
    deadline: string
  }

  /** 建任务弹窗里的一行。工时按输入的文字提交，由宿主校验。 */
  export interface ZentaoNewTask {
    name: string
    type: string
    assignedTo: string
    estimate: string
    estStarted: string
    deadline: string
    desc: string
  }

  export interface Option {
    id: string
    name: string
  }
  export interface User {
    account: string
    name: string
  }

  /** 产品分了分支或平台时才有内容；branch 是当前选中的，主干为 0 */
  export interface BranchOptions {
    branchLabel: string
    branches: Option[]
    branch: string
  }

  export interface ZentaoStoryOptions extends BranchOptions {
    modules: Option[]
    module: string
    users: User[]
    reviewers: User[]
    reviewer: string[]
    categories: Option[]
    category: string
    pris: Option[]
    pri: string
    /** 禅道后台设置的必填项 */
    required: string[]
  }

  export interface ZentaoBugCreateOptions extends BranchOptions {
    projectName: string
    executionName: string
    modules: Option[]
    module: string
    users: User[]
    assignedTo: string
    builds: Option[]
    types: Option[]
    severities: Option[]
    pris: Option[]
  }

  export interface ZentaoCreated {
    /** 禅道没有返回编号时为 0 */
    id: number
    missingFiles: number
  }

  export interface ZentaoBugForm {
    users: Array<{ account: string; name: string }>
    builds: Array<{ id: string; name: string }>
    resolutions: Array<{ id: string; name: string }>
    assignedTo: string
    openedBy: string
  }

  export interface ZentaoWorkhours {
    title: string
    estimate: number
    consumed: number
    left: number
    efforts: Array<{ id: number; date: string; accountName: string; work: string; consumed: number; left: number }>
  }

  /** 三个标签用同一套筛选：关键字、状态、创建时间、指派给我；Bug 另外能按「关键词」字段找。 */
  export interface ZentaoFilter {
    /** 搜标题和编号 */
    keyword: string
    /** 只有 Bug 用：匹配禅道单独的「关键词」字段 */
    keywordField?: string
    status: string
    range: string
    mine: boolean
  }

  export const ZENTAO_KINDS: ZentaoKind[] = ['story', 'bug', 'task']
  export const KIND_NAMES: Record<ZentaoKind, string> = { story: '需求', bug: 'Bug', task: '任务' }

  /** 状态选项按条目类型不同；all、unclosed 三种通用（未关闭只排除已关闭的，和禅道一致），Bug 的筛选在宿主做，取值一致。 */
  export const STATUS_OPTIONS: Record<ZentaoKind, Array<{ value: string; label: string }>> = {
    story: [
      { value: 'all', label: '全部状态' },
      { value: 'unclosed', label: '未关闭' },
      { value: 'draft', label: '草稿' },
      { value: 'reviewing', label: '评审中' },
      { value: 'active', label: '激活' },
      { value: 'changing', label: '变更中' },
      { value: 'closed', label: '已关闭' }
    ],
    bug: [
      { value: 'all', label: '全部状态' },
      { value: 'unclosed', label: '未关闭' },
      { value: 'active', label: '激活' },
      { value: 'resolved', label: '已解决' },
      { value: 'closed', label: '已关闭' }
    ],
    task: [
      { value: 'all', label: '全部状态' },
      { value: 'unclosed', label: '未关闭' },
      { value: 'undone', label: '未完成' },
      { value: 'wait', label: '未开始' },
      { value: 'doing', label: '进行中' },
      { value: 'pause', label: '已暂停' },
      { value: 'overdue', label: '已逾期' },
      { value: 'today', label: '今天到期' },
      { value: 'done', label: '已完成' }
    ]
  }

  export const RANGE_OPTIONS = [
    { value: 'all', label: '创建时间不限' },
    { value: '7d', label: '近 7 天创建' },
    { value: '30d', label: '近 30 天创建' },
    { value: '90d', label: '近 90 天创建' },
    { value: 'year', label: '今年创建' }
  ]

  export const DEFAULT_FILTERS: Record<ZentaoKind, ZentaoFilter> = {
    story: { keyword: '', status: 'unclosed', range: 'all', mine: false },
    bug: { keyword: '', status: 'unclosed', range: 'all', mine: false },
    task: { keyword: '', status: 'unclosed', range: 'all', mine: true }
  }

  /** 列表每页显示多少条，每个标签各选各的 */
  export const PAGE_SIZES = [10, 20, 50, 100]
  export const DEFAULT_PAGE_SIZE = 20

  export type ZentaoPolishKind = 'workhour' | 'bug' | 'story'
  export interface ZentaoPolishField {
    key: string
    label: string
    text: string
  }
  export interface ZentaoPolishResult {
    fields: Array<{ key: string; text: string; warnings: string[] }>
    questions: string[]
  }

  /** 当前标签、三个标签的筛选和每页条数，存在 localStorage；与账号无关，退出禅道登录也保留。 */
  export const VIEW_KEY = 'myco-zentao.view.v1'

  export interface ZentaoView {
    tab: ZentaoKind
    /** 停在「总结」，这时 tab 是之前看的列表 */
    summary: boolean
    filters: Record<ZentaoKind, ZentaoFilter>
    pageSizes: Record<ZentaoKind, number>
  }

  /** 要存的内容。搜索框里填的只管当次，免得下次打开时列表莫名是空的。 */
  export function viewToJson(view: ZentaoView): string {
    return JSON.stringify(view, (key, value: unknown) => (['keyword', 'keywordField'].includes(key) ? undefined : value))
  }

  /** 读回上次的标签、筛选和每页条数。存的内容损坏或选项已不存在时，逐项退回默认值。 */
  export function readView(storage: Pick<Storage, 'getItem'>): ZentaoView {
    let saved: Record<string, unknown> = {}
    try {
      const value: unknown = JSON.parse(storage.getItem(VIEW_KEY) ?? 'null')
      if (value && typeof value === 'object') saved = value as Record<string, unknown>
    } catch {
      /* 损坏时用默认值 */
    }
    const stored = (saved.filters && typeof saved.filters === 'object' ? saved.filters : {}) as Record<string, unknown>
    const filters = {} as Record<ZentaoKind, ZentaoFilter>
    for (const kind of ZENTAO_KINDS) {
      const value = (stored[kind] && typeof stored[kind] === 'object' ? stored[kind] : {}) as Partial<ZentaoFilter>
      const fallback = DEFAULT_FILTERS[kind]
      filters[kind] = {
        keyword: '',
        status: STATUS_OPTIONS[kind].some(option => option.value === value.status)
          ? String(value.status)
          : fallback.status,
        range: RANGE_OPTIONS.some(option => option.value === value.range) ? String(value.range) : fallback.range,
        mine: typeof value.mine === 'boolean' ? value.mine : fallback.mine
      }
    }
    const sizes = (saved.pageSizes ?? {}) as Partial<Record<ZentaoKind, unknown>>
    const sizeOf = (kind: ZentaoKind) => PAGE_SIZES.find(size => size === sizes[kind]) ?? DEFAULT_PAGE_SIZE
    const pageSizes = { story: sizeOf('story'), bug: sizeOf('bug'), task: sizeOf('task') }
    const tab = ZENTAO_KINDS.find(kind => kind === saved.tab) ?? 'story'
    return { tab, summary: saved.summary === true, filters, pageSizes }
  }

  /** 打开详情后列表占的宽度，存百分比，窗口变宽变窄时两边一起变。 */
  export const SPLIT_KEY = 'myco-zentao.split.v1'
  const DEFAULT_SPLIT = 40
  /** 再窄筛选行和详情就挤得没法看了 */
  const LIST_MIN = 340
  const DETAIL_MIN = 360

  export function readSplit(storage: Pick<Storage, 'getItem'>): number {
    const value = Number(storage.getItem(SPLIT_KEY))
    return value > 0 && value < 100 ? value : DEFAULT_SPLIT
  }

  /** 分隔栏拖到离左边 x 像素的地方时，列表占的百分比。 */
  export function splitAt(x: number, width: number): number {
    const px = Math.max(LIST_MIN, Math.min(x, width - DETAIL_MIN))
    return Math.round((px / width) * 1000) / 10
  }

  /** 窗口比拖动时窄的话，两边仍然不小于最小宽度。 */
  export function splitWidth(split: number): string {
    return `clamp(${LIST_MIN}px, ${split}%, calc(100% - ${DETAIL_MIN}px))`
  }

  export const MAX_IMAGES = 20
  export const MAX_PRESETS = 12
  export const PRESETS_KEY = 'myco-zentao.instr-presets.v1'
  export const DEFAULT_PRESETS = [
    '先定位原因，给出修改方案，等我确认后再动手。',
    '只做分析，不要改代码。',
    '修改后补上对应的测试并跑通。'
  ]

  const FINISHED = ['done', 'closed', 'cancel', 'resolved']

  /** 已过截止日期的天数；没有截止日期、没到期或已经处理完的都是 0。today 为本地日期 YYYY-MM-DD。 */
  export function overdueDays(item: Pick<ZentaoItem, 'status' | 'deadline'>, today: string): number {
    if (!item.deadline || FINISHED.includes(item.status) || item.deadline >= today) return 0
    return Math.round((Date.parse(today) - Date.parse(item.deadline)) / 86_400_000)
  }

  const STATUS_TONES: Record<string, string> = {
    active: 'going',
    doing: 'going',
    confirmed: 'going',
    reviewing: 'hold',
    changing: 'hold',
    changed: 'hold',
    pause: 'hold',
    resolved: 'done',
    done: 'done'
  }

  /** 状态圆点的颜色：进行中、要留意、做完了；没开始、已关闭和不认识的状态为空，用灰色。 */
  export function statusTone(status: string): string {
    return STATUS_TONES[status] ?? ''
  }

  /** 只突出没做完的 P1、P2，其余保持低调。 */
  export function priTone(item: Pick<ZentaoItem, 'status' | 'pri'>): string {
    if (FINISHED.includes(item.status)) return ''
    return item.pri === 1 ? 'p1' : item.pri === 2 ? 'p2' : ''
  }

  /** 已消耗超出预计的小时数；没填预计的不算超。 */
  export function overBudget(item: Pick<ZentaoItem, 'estimate' | 'consumed'>): number {
    return item.estimate > 0 ? Math.max(Math.round((item.consumed - item.estimate) * 100) / 100, 0) : 0
  }

  /** 新的一行沿用上一行的类型、指派人和日期，代替禅道批量表单里的「同上」。 */
  export function nextTaskRow(options: ZentaoTaskOptions, last?: ZentaoNewTask): ZentaoNewTask {
    const type = options.types.find(item => item.id === 'devel') ?? options.types[0]
    const { assignedTo, estStarted, deadline } = last ?? options
    return { name: '', type: last?.type ?? type?.id ?? '', assignedTo, estimate: '', estStarted, deadline, desc: '' }
  }

  /** 换了产品后可选项会变：原来的选择还在就保留，不在就用新的默认值。 */
  export function keepChoice(value: string, options: Array<{ id: string }>, fallback = ''): string {
    return [value, fallback].find(id => options.some(option => option.id === id)) ?? ''
  }

  const UPLOAD_MAX = 10
  const UPLOAD_MAX_BYTES = 20 * 1024 * 1024

  /** 放不下的不加，并说明原因；上限与宿主一致。 */
  export function addUploads<T extends { name: string; size: number }>(
    files: T[],
    added: T[]
  ): { files: T[]; error: string } {
    const next = [...files]
    let total = files.reduce((sum, file) => sum + file.size, 0)
    let error = ''
    for (const file of added) {
      if (!file.size) error = `「${file.name}」是空文件，没有添加`
      else if (next.length >= UPLOAD_MAX) error = `附件最多 ${UPLOAD_MAX} 个，「${file.name}」没有添加`
      else if (total + file.size > UPLOAD_MAX_BYTES) error = `附件加起来不能超过 20 MB，「${file.name}」没有添加`
      else {
        next.push(file)
        total += file.size
      }
    }
    return { files: next, error }
  }

  type Matchable = Pick<ZentaoItem, 'id' | 'title' | 'status' | 'deadline' | 'mine' | 'openedDate'>

  /** 空格隔开的每个词都要对上：标题里包含，或者是编号的开头（带不带 # 都行）。不分大小写。 */
  export function matchKeyword(item: Pick<ZentaoItem, 'id' | 'title'>, keyword: string): boolean {
    const title = item.title.toLowerCase()
    const words = keyword.toLowerCase().split(/\s+/)
    return words.every(word => title.includes(word) || String(item.id).startsWith(word.replace('#', '')))
  }

  export function matchStatus(item: Pick<ZentaoItem, 'status' | 'deadline'>, status: string, today: string): boolean {
    if (status === 'all') return true
    if (status === 'unclosed') return item.status !== 'closed'
    if (status === 'undone') return !['done', 'closed', 'cancel'].includes(item.status)
    if (status === 'done') return item.status === 'done' || item.status === 'closed'
    if (status === 'overdue') return overdueDays(item, today) > 0
    if (status === 'today') return item.deadline === today && !FINISHED.includes(item.status)
    return item.status === status
  }

  /** 需求和任务在本机筛选；Bug 由宿主按同样的规则筛选后分页。 */
  export function matchItem(item: Matchable, filter: ZentaoFilter, today: string): boolean {
    const after = openedAfter(filter.range, today)
    return (
      (!filter.mine || item.mine) &&
      matchKeyword(item, filter.keyword) &&
      matchStatus(item, filter.status, today) &&
      (!after || item.openedDate.slice(0, 10) >= after)
    )
  }

  export function flatRows(items: ZentaoItem[]): ZentaoRow[] {
    return items.map(item => ({ ...item, depth: 0, parentTitle: '', childCount: 0 }))
  }

  /**
   * 按父子关系排列任务：顶层保持原来的顺序，子任务按编号跟在父任务后面。
   * 父任务被筛掉时，子任务留在顶层，并带上父任务标题。all 是迭代里的全部任务，用来查标题和数子任务。
   */
  export function nestTasks(items: ZentaoItem[], all: ZentaoItem[]): ZentaoRow[] {
    const shown = new Set(items.map(item => item.id))
    const titles = new Map(all.map(item => [item.id, item.title]))
    const counts = new Map<number, number>()
    for (const item of all) if (item.parentId) counts.set(item.parentId, (counts.get(item.parentId) ?? 0) + 1)
    const children = new Map<number, ZentaoItem[]>()
    for (const item of items) {
      if (!item.parentId || !shown.has(item.parentId)) continue
      children.set(item.parentId, [...(children.get(item.parentId) ?? []), item])
    }
    const rows: ZentaoRow[] = []
    const placed = new Set<number>()
    const place = (item: ZentaoItem, depth: number) => {
      if (placed.has(item.id)) return
      placed.add(item.id)
      const parentTitle = item.parentId && !depth ? (titles.get(item.parentId) ?? '') : ''
      rows.push({ ...item, depth, parentTitle, childCount: counts.get(item.id) ?? 0 })
      const own = [...(children.get(item.id) ?? [])].sort((a, b) => a.id - b.id)
      for (const child of own) place(child, depth + 1)
    }
    for (const item of items) if (!item.parentId || !shown.has(item.parentId)) place(item, 0)
    // 数据成环时挂不上去的也要显示
    for (const item of items) place(item, 0)
    return rows
  }

  /** 创建时间筛选的起始日期，空串表示不限。 */
  export function openedAfter(range: string, today: string): string {
    if (range === 'year') return today.slice(0, 4) + '-01-01'
    const days = parseInt(range, 10)
    return days ? new Date(Date.parse(today) - (days - 1) * 86_400_000).toISOString().slice(0, 10) : ''
  }

  /** 详情里的全部截图，去重后最多 20 张。 */
  export function collectImages(detail: ZentaoDetail): ZentaoImageRef[] {
    const inParts = (parts: ZentaoRichPart[]) => parts.flatMap(part => part.images)
    const recent = detail.actions.flatMap(action => inParts(action.content))
    const all = [...inParts(detail.desc), ...inParts(detail.steps), ...detail.images, ...recent]
    return [...new Map(all.map(image => [image.url, image])).values()].slice(0, MAX_IMAGES)
  }

  /** 任务的指派人和工时没有取到，这时不能显示成「未指派」和 0 小时。不给任务编号时看的是全部任务。 */
  export function hoursUnread(detail: ZentaoDetail, taskId = 0): boolean {
    return detail.taskHours === 'pending' || detail.taskHours === 'failed' || Boolean(detail.unread?.includes(taskId))
  }

  /** 把取到的任务补进需求详情。任务保持原来的顺序，免得补上时跳动。 */
  export function withStoryTasks(detail: ZentaoDetail, read: ZentaoStoryTasks): ZentaoDetail {
    const found = new Set(read.tasks.map(task => task.id))
    const unread = [...read.unread, ...detail.tasks.map(task => task.id).filter(id => !found.has(id))]
    return {
      ...detail,
      item: { ...detail.item, consumed: read.consumed, left: read.left },
      tasks: [...new Map([...detail.tasks, ...read.tasks].map(task => [task.id, task])).values()],
      taskHours: unread.length ? 'partial' : 'ready',
      unread
    }
  }

  /**
   * 父任务的子任务都挂在别的需求下时，禅道的需求任务页里看不出它是父任务，工时会多算一份。
   * 迭代的任务里有完整的父子关系，取到后改过来。
   */
  export function fixParents(detail: ZentaoDetail, mismatches: Record<number, ZentaoMismatch>): ZentaoDetail {
    if (detail.item.kind !== 'story') return detail
    const missed = detail.tasks.filter(task => !task.isParent && mismatches[task.id]?.isParent)
    if (!missed.length) return detail
    const without = (key: 'consumed' | 'left') =>
      Math.round(missed.reduce((total, task) => total - task[key], detail.item[key]) * 100) / 100
    return {
      ...detail,
      item: hoursUnread(detail) ? detail.item : { ...detail.item, consumed: without('consumed'), left: without('left') },
      tasks: detail.tasks.map(task => (missed.includes(task) ? { ...task, isParent: true } : task))
    }
  }

  function hoursText(detail: ZentaoDetail): string {
    const { estimate, consumed, left } = detail.item
    if (hoursUnread(detail)) {
      const rest = detail.taskHours === 'pending' ? '消耗和剩余正在读取…' : '消耗和剩余没有读到'
      return estimate ? `预计 ${estimate} / ${rest}` : rest
    }
    const note = detail.taskHours === 'partial' ? `（有 ${detail.unread?.length} 个任务没有读到，消耗和剩余偏少）` : ''
    return note || estimate || consumed || left ? `预计 ${estimate} / 消耗 ${consumed} / 剩余 ${left}${note}` : ''
  }

  export function detailFields(detail: ZentaoDetail): Array<{ label: string; value: string }> {
    const { item, links, fields } = detail
    return [
      { label: '状态', value: item.statusName },
      { label: '优先级', value: item.pri ? String(item.pri) : '' },
      { label: '严重程度', value: item.severity ? String(item.severity) : '' },
      { label: '指派给', value: item.assignedTo },
      { label: '创建者', value: item.openedBy },
      { label: '创建时间', value: item.openedDate },
      { label: '截止日期', value: item.deadline },
      { label: '工时', value: hoursText(detail) },
      { label: '关联需求', value: links.storyId ? `#${links.storyId} ${links.storyTitle}`.trim() : '' },
      { label: '父任务', value: links.parentId ? `#${links.parentId} ${links.parentTitle}`.trim() : '' },
      ...fields
    ].filter(field => field.value)
  }

  /** 条目背景，填进新对话的输入框。 */
  export function itemToMarkdown(detail: ZentaoDetail, instruction = ''): string {
    const { item } = detail
    const section = (title: string, body: string) => (body.trim() ? `## ${title}\n\n${body.trim()}` : '')
    // 截图作为附件带过去，文件名以序号开头，正文里在原来的位置注明是哪一张
    const images = collectImages(detail).map(image => image.url)
    const label = (image: ZentaoImageRef) =>
      `[截图${images.includes(image.url) ? ` ${images.indexOf(image.url) + 1}` : ''}]`
    const rich = (parts: ZentaoRichPart[]) =>
      parts
        .flatMap(part => [part.text, part.images.map(label).join(' ')])
        .filter(Boolean)
        .join('\n')
    const actions = detail.actions
      .map(action => ({ ...action, text: rich(action.content) }))
      .filter(action => action.text)
      .map(action => `- ${[action.date, action.actor].filter(Boolean).join(' ')}：${action.text.replace(/\n/g, '\n  ')}`)
    const tasks = detail.tasks.map(task => {
      const extra = [task.statusName, task.assignedTo].filter(Boolean).join('，')
      return `- #${task.id} ${task.title}${extra ? `（${extra}）` : ''}`
    })
    const fields = [...detailFields(detail), { label: '链接', value: item.url }]
    return [
      `# 禅道${item.kind === 'bug' ? ' Bug' : KIND_NAMES[item.kind]} #${item.id} ${item.title}`,
      fields.map(field => `- ${field.label}：${field.value}`).join('\n'),
      section('描述', rich(detail.desc)),
      section('重现步骤', rich(detail.steps)),
      section(item.kind === 'story' ? '需求下的任务' : '子任务', tasks.join('\n')),
      section(
        '最近动态',
        actions.length && detail.actionsOmitted
          ? [`（按时间先后，更早的 ${detail.actionsOmitted} 条省略）`, ...actions].join('\n')
          : actions.join('\n')
      ),
      section('处理要求', instruction),
      '请先阅读以上背景（含截图附件），等我确认后再开始处理。'
    ]
      .filter(Boolean)
      .join('\n\n')
  }

  export function readPresets(storage: Pick<Storage, 'getItem'>): string[] {
    const saved = readList(storage, PRESETS_KEY)
    if (!saved) return [...DEFAULT_PRESETS]
    // 0.2 版存的是 { id, text, at }，并且新的排在最后
    const old = saved.some(item => item && typeof item === 'object')
    return textsOf(old ? saved.map(item => (item as { text?: unknown } | null)?.text).reverse() : saved, MAX_PRESETS)
  }
  export const addPreset = (list: string[], text: string) => addText(list, text, MAX_PRESETS)

  /** 搜索历史分开存：三个标签的标题搜索各一份，Bug 的「搜索关键词」一份 */
  export const SEARCH_KEYS = {
    story: 'myco-zentao.search.story.v1',
    bug: 'myco-zentao.search.bug.v1',
    task: 'myco-zentao.search.task.v1',
    keywords: 'myco-zentao.search.keywords.v1'
  }
  export const MAX_SEARCHES = 10
  export const readSearches = (storage: Pick<Storage, 'getItem'>, key: string) =>
    textsOf(readList(storage, key) ?? [], MAX_SEARCHES)
  /** 搜索不分大小写，只差大小写的留最近一条 */
  export function addSearch(list: string[], text: string): string[] {
    const same = text.trim().toLowerCase()
    return addText(same ? list.filter(item => item.toLowerCase() !== same) : list, text, MAX_SEARCHES)
  }

  /** text 里有没有 query 的每个词，不分大小写 */
  export function hasWords(text: string, query: string): boolean {
    const value = text.toLowerCase()
    return query
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .every(word => value.includes(word))
  }

  /** 输入时列出对得上的历史，规则和列表的搜索一样：不分大小写，每个词都要有。和输入的一模一样的不用列。 */
  export function matchSearches(list: string[], text: string): string[] {
    const same = text.trim().toLowerCase()
    return list.filter(item => item.toLowerCase() !== same && hasWords(item, text))
  }

  /** 没存过或内容损坏时为空 */
  function readList(storage: Pick<Storage, 'getItem'>, key: string): unknown[] | undefined {
    try {
      const saved: unknown = JSON.parse(storage.getItem(key) ?? 'null')
      return Array.isArray(saved) ? saved : undefined
    } catch {
      return undefined
    }
  }
  const textsOf = (list: unknown[], max: number) => list.filter(item => typeof item === 'string').slice(0, max)

  /** 新的排在最前，重复的不再添加，超出上限去掉最旧的。 */
  function addText(list: string[], text: string, max: number): string[] {
    const value = text.trim()
    return value ? [value, ...list.filter(item => item !== value)].slice(0, max) : list
  }
}
