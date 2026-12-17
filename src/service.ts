import type { PluginLogger } from './host.js'
import {
  checkPolish,
  parsePolish,
  parseWeekly,
  polishPrompt,
  renderWeekly,
  weeklyPrompt,
  weeklyWarnings,
  type PolishResult,
  type WeeklyFacts,
  type WeeklyTask
} from './assist.js'
import {
  actionDate,
  isUnusable,
  ZentaoClient,
  type BranchForm,
  type BugCreateForm,
  type BugForm,
  type BugInput,
  type CreateScope,
  type Option,
  type RowPage,
  type StoryForm,
  type StoryInput,
  type TaskForm,
  type TaskRow,
  type TaskScope,
  type TaskWorkhours,
  type UploadFile,
  type WorkhourRow,
  type ZentaoKind
} from './zentao-client.js'
import {
  clearConfig,
  defaultBaseUrl,
  normalizeBaseUrl,
  readConfig,
  seedConfigFromEnv,
  writeConfig,
  type ZentaoConfig
} from './config.js'
import { ZentaoError, type AttachmentStream } from './http.js'
import {
  decodeEntities,
  imageTypeOf,
  joinParts,
  MAX_IMAGES,
  richParts,
  safeImageUrl,
  type ImageRef,
  type RichPart
} from './images.js'
import {
  accountOf,
  asRecord,
  flattenTasks,
  personName,
  toArray,
  toNumber,
  toRows,
  toText,
  type Row
} from './payload.js'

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
  /** 是否指派给当前登录账号 */
  mine: boolean
  openedBy: string
  product: number
  execution: number
  deadline: string
  openedDate: string
  estimate: number
  consumed: number
  left: number
  /** 禅道给的进度百分比，没有为 0 */
  progress: number
  /** 任务的父任务编号，没有为 0 */
  parentId: number
  /** 任务下面还有子任务；父任务只是包装，工时记在子任务上 */
  isParent: boolean
  /** 能不能在下面建任务，规则与禅道的按钮一致 */
  canAddTask: boolean
  url: string
}

export interface ZentaoFile {
  id: number
  name: string
  size: number
}

export interface ZentaoDetail {
  item: ZentaoItem
  /** 正文里的文字和图片按禅道的次序排列 */
  desc: RichPart[]
  steps: RichPart[]
  /** 附件里的图片，正文里已经有的不重复 */
  images: ImageRef[]
  /** 上传的附件，包括图片 */
  files: ZentaoFile[]
  fields: Array<{ label: string; value: string }>
  /** 按时间升序，与禅道一致；太多时只留最近的几条 */
  actions: Array<{ actor: string; date: string; content: RichPart[] }>
  /** 更早、没有带上的动态条数 */
  actionsOmitted: number
  /** 需求下的任务，或父任务下的子任务 */
  tasks: ZentaoItem[]
  /** pending：需求下的任务现在只有名称和状态，指派人和工时要再用 storyTasks 取 */
  taskHours: 'ready' | 'pending'
  /** 任务关联的需求与父任务 */
  links: { storyId: number; storyTitle: string; parentId: number; parentTitle: string }
}

export interface ZentaoTaskOptions {
  executionName: string
  members: TaskForm['members']
  types: Array<{ id: string; name: string }>
  /** 父任务没有关联需求时才给，用来补选 */
  stories: TaskForm['stories']
  assignedTo: string
  estStarted: string
  deadline: string
}

export interface ZentaoBugCreateOptions extends BugCreateForm {
  projectName: string
  executionName: string
  types: Option[]
  severities: Option[]
  pris: Option[]
}

export interface ZentaoCreated {
  /** 禅道没有返回编号时为 0 */
  id: number
  /** 没有保存下来的附件个数 */
  missingFiles: number
}

interface Hours {
  consumed: number
  left: number
}

/** 需求下的任务，以及叶子任务的工时合计。 */
export interface ZentaoStoryTasks extends Hours {
  tasks: ZentaoItem[]
  /** 没读到的任务，只有名称和状态，合计里也没有它们 */
  unread: number[]
}

/** 父子任务应该属于同一个需求，不一致时给出说明。 */
export interface ZentaoMismatch {
  text: string
  isParent: boolean
}

export interface ZentaoItems {
  items: ZentaoItem[]
  /** 取任务时才有：各需求的工时。需求接口不带消耗，由叶子任务累加，不受产品筛选影响 */
  storyHours: Record<number, Hours>
  /** 取任务时才有：父子任务不在同一个需求下的，按任务编号列出 */
  mismatches: Record<number, ZentaoMismatch>
  warnings: string[]
  truncated: boolean
}

export interface ZentaoBugPage {
  items: ZentaoItem[]
  total: number
  hasMore: boolean
  truncated: boolean
}

export interface ZentaoImage {
  type: string
  bytes: Buffer
}

const STATUS_NAMES: Record<string, string> = {
  draft: '草稿',
  reviewing: '评审中',
  active: '激活',
  changing: '变更中',
  changed: '已变更',
  closed: '已关闭',
  wait: '未开始',
  doing: '进行中',
  done: '已完成',
  pause: '已暂停',
  cancel: '已取消',
  resolved: '已解决',
  confirmed: '已确认'
}

/** 禅道内置的 Bug 类型、任务类型和需求阶段。团队自定义的没有对照，显示原值。 */
const TYPE_NAMES: Record<string, string> = {
  codeerror: '代码错误',
  config: '配置相关',
  install: '安装部署',
  security: '安全相关',
  performance: '性能问题',
  standard: '标准规范',
  automation: '测试脚本',
  designdefect: '设计缺陷',
  others: '其他',
  devel: '开发',
  design: '设计',
  request: '需求',
  test: '测试',
  study: '研究',
  discuss: '讨论',
  ui: '界面',
  affair: '事务',
  misc: '其他',
  wait: '未开始',
  planned: '已计划',
  projected: '已立项',
  developing: '研发中',
  developed: '研发完毕',
  testing: '测试中',
  tested: '测试完毕',
  verified: '已验收',
  released: '已发布',
  closed: '已关闭'
}
/** 语言接口不可用时的任务类型，与禅道默认一致。 */
const TASK_TYPES = ['design', 'devel', 'request', 'test', 'study', 'discuss', 'ui', 'affair', 'misc'].map(id => ({
  id,
  name: TYPE_NAMES[id] ?? id
}))
const BUG_TYPES = [
  'codeerror',
  'config',
  'install',
  'security',
  'performance',
  'standard',
  'automation',
  'designdefect',
  'others'
].map(id => ({ id, name: TYPE_NAMES[id] ?? id }))
const LEVELS = ['1', '2', '3', '4'].map(id => ({ id, name: id }))
const typeName = (value: unknown) => TYPE_NAMES[toText(value)] ?? toText(value)

const MINUTE = 60_000
const ITEM_SCAN_MAX = 5000
const BUG_SCAN_MAX = 1000
const STORY_TASK_MAX = 50
const NEW_TASK_MAX = 50
const WEEKLY_DAY_MAX = 31
const WEEKLY_TASK_MAX = 100
/** 禅道里任务名称、需求名称和 Bug 标题的上限 */
const TITLE_MAX = 255
const UPLOAD_MAX = 10
const UPLOAD_MAX_BYTES = 20 * 1024 * 1024
const TEXT_MAX = 16_000
const ACTION_TEXT_MAX = 1500
const ACTION_MAX = 20
const IMAGE_MAX_BYTES = 8 * 1024 * 1024
const IMAGE_CACHE_BYTES = 32 * 1024 * 1024
const IMAGE_TTL = 10 * MINUTE

/** 各段文字合计不超过 max，图片都保留。 */
function clip(parts: RichPart[], max: number): RichPart[] {
  let room = max
  return parts.flatMap(({ text, images }) => {
    const rest = room
    room -= text.length
    if (room < 0) text = rest < 0 ? '' : text.slice(0, rest) + '\n…（内容过长，已截断）'
    return text || images.length ? [{ text, images }] : []
  })
}

const newestFirst = (a: ZentaoItem, b: ZentaoItem) => b.openedDate.localeCompare(a.openedDate) || b.id - a.id

/** 0000-00-00 视为空；带时间的换算成本机时区，纯日期原样返回。 */
function formatDate(value: unknown): string {
  const text = toText(value)
  if (!text || text.startsWith('0000-00-00')) return ''
  if (!/\d{2}:\d{2}/.test(text)) return text.slice(0, 10)
  const date = new Date(text.replace(' ', 'T'))
  if (Number.isNaN(date.getTime())) return text
  const pad = (part: number) => String(part).padStart(2, '0')
  return (
    [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-') +
    ` ${pad(date.getHours())}:${pad(date.getMinutes())}`
  )
}

/** 任务名末尾常带负责人，如「某某项目-张三」。是本人时去掉，周报里不用写自己的名字。 */
const withoutOwner = (name: string, owner: string) =>
  (owner && name.endsWith(owner) && name.slice(0, -owner.length).replace(/[-_—\s]+$/, '')) || name

/** 问一次模型。具体用哪个、怎么问由宿主决定，见 ask.ts。 */
export type Ask = (prompt: string) => Promise<string>

const DAY = 24 * 60 * MINUTE
/** 只有日期，统一按 UTC 算，不受本机时区影响 */
const dayTime = (day: string) => Date.parse(day + 'T00:00:00Z')
const isWorkday = (day: string) => ![0, 6].includes(new Date(dayTime(day)).getUTCDay())

function daysBetween(from: string, to: string): string[] {
  const days: string[] = []
  for (let time = dayTime(from); time <= dayTime(to); time += DAY) days.push(new Date(time).toISOString().slice(0, 10))
  return days
}

function checkPeriod(from: string, to: string): void {
  if (!isDay(from) || !isDay(to) || from > to) throw new ZentaoError('INVALID', '日期不正确')
  if (daysBetween(from, to).length > WEEKLY_DAY_MAX)
    throw new ZentaoError('INVALID', `一次最多总结 ${WEEKLY_DAY_MAX} 天`)
}

const dateOnly = (value: unknown) => {
  const text = toText(value).slice(0, 10)
  return text === '0000-00-00' ? '' : text
}

/** 影响版本可能是 [{id, title}]，也可能直接是文字。 */
const buildNames = (value: unknown) =>
  toRows(value)
    .map(build => toText(build.title))
    .filter(Boolean)
    .join('、') || toText(value)

/** names 是禅道里自定义的名称，目前只有 Bug 用得到。 */
function extraFields(
  kind: ZentaoKind,
  raw: Row,
  names: { types: Option[]; resolutions: Option[] } | undefined
): Array<{ label: string; value: string }> {
  const nameIn = (list: Option[] | undefined, id: unknown) => list?.find(item => item.id === id)?.name
  const rows: Array<[string, string]> =
    kind === 'bug'
      ? [
          ['类型', nameIn(names?.types, raw.type) ?? typeName(raw.type)],
          ['操作系统', toText(raw.os)],
          ['浏览器', toText(raw.browser)],
          ['影响版本', buildNames(raw.openedBuild)],
          ['关键词', decodeEntities(toText(raw.keywords))],
          ['解决者', personName(raw.resolvedBy)],
          ['解决方案', nameIn(names?.resolutions, raw.resolution) ?? toText(raw.resolution)],
          ['解决日期', formatDate(raw.resolvedDate)],
          ['关闭者', personName(raw.closedBy)],
          ['关闭日期', formatDate(raw.closedDate)]
        ]
      : kind === 'story'
        ? [
            ['来源', toText(raw.source)],
            ['阶段', typeName(raw.stage)]
          ]
        : [
            ['任务类型', typeName(raw.type)],
            ['模块', toText(raw.moduleTitle) || toText(raw.moduleName)]
          ]
  return rows.filter(([, value]) => value).map(([label, value]) => ({ label, value }))
}

/** 描述（需求还带验收标准）和重现步骤，图片留在原文的位置。 */
function bodyParts(raw: Row, kind: ZentaoKind, baseUrl: string): { desc: RichPart[]; steps: RichPart[] } {
  const rich = (value: unknown) => richParts(value, baseUrl)
  const verify = kind === 'story' ? rich(raw.verify) : []
  const heading = verify.length ? [{ text: '验收标准：', images: [] }] : []
  const desc = joinParts('\n\n', rich(toText(raw.desc) || toText(raw.spec)), joinParts('\n', heading, verify))
  return { desc: clip(desc, TEXT_MAX), steps: clip(rich(raw.steps), TEXT_MAX) }
}

/** 带扩展名的附件名。禅道不认识的类型（如 webp）extension 一律是 txt，真正的扩展名在名字里；名字里没有时才补上。 */
function fileName(file: Row): string {
  const name = decodeEntities(toText(file.name) || toText(file.title)).trim()
  const extension = toText(file.extension)
  if (/\.[a-z\d]*[a-z][a-z\d]*$/i.test(name)) return name
  // 分卷压缩包 .001、.002
  if (extension === 'txt' && /\.\d{3}$/.test(name)) return name
  return [name || toText(file.id), extension].filter(Boolean).join('.')
}

function attachments(raw: Row): ZentaoFile[] {
  return toRows(raw.files)
    .map(file => ({ id: toNumber(file.id), name: fileName(file), size: toNumber(file.size) }))
    .filter(file => file.id > 0)
}

/** 附件里的图片，没有插进正文时也要能看到。 */
function attachedImages(raw: Row, baseUrl: string): ImageRef[] {
  return toRows(raw.files).flatMap(file => {
    const id = toNumber(file.id)
    const name = fileName(file)
    if (!id || !/\.(?:png|jpe?g|gif|webp)$/i.test(name)) return []
    return [{ url: `${baseUrl}/file-read-${id}.${toText(file.extension).toLowerCase()}`, name }]
  })
}

/** 和界面筛选需求、任务的规则一致：空格隔开的每个词都要在标题里，或者是编号的开头。 */
function matchKeyword(item: { id: number; title: string }, keyword: string): boolean {
  const title = item.title.toLowerCase()
  const words = keyword.toLowerCase().split(/\s+/)
  return words.every(word => title.includes(word) || String(item.id).startsWith(word.replace('#', '')))
}

/** 禅道 Bug 单独的「关键词」字段，和上面搜标题、编号是两回事。空格隔开的每个词都要出现在这个字段里。 */
function matchKeywordField(raw: Row, keyword: string): boolean {
  const field = decodeEntities(toText(raw.keywords)).toLowerCase()
  return keyword
    .toLowerCase()
    .split(/\s+/)
    .every(word => field.includes(word))
}

/** 迭代详情里的 products 可能是编号数组、对象数组，或以编号为键的字典。 */
function linkedProductIds(raw: Row): number[] {
  const ids = Array.isArray(raw.products)
    ? raw.products.map(item => toNumber(asRecord(item)?.id ?? item))
    : Object.entries(asRecord(raw.products) ?? {}).map(([key, item]) => toNumber(asRecord(item)?.id ?? key))
  return [...new Set([...ids, toNumber(raw.product)])].filter(id => id > 0)
}

function requireId(value: number, label: string): number {
  if (!Number.isInteger(value) || value <= 0) throw new ZentaoError('INVALID', `${label}不正确`)
  return value
}

function isDay(text: string): boolean {
  const date = new Date(text + 'T00:00:00Z')
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text)
}

const toHours = (input: unknown) => (toText(input).trim() ? Number(input) : NaN)

/** 需求要激活且不是父需求；任务只开放给父任务。21.7 里子任务不能再拆，已关闭和已取消的也不能。 */
function canAddTask(raw: Row, item: Omit<ZentaoItem, 'canAddTask'>): boolean {
  if (item.kind === 'story') {
    const split = toNumber(raw.isParent) > 0 || toNumber(raw.parent) < 0
    return item.status === 'active' && !split && ['', 'story'].includes(toText(raw.type))
  }
  return item.kind === 'task' && item.isParent && !item.parentId && !['closed', 'cancel'].includes(item.status)
}

/** 需求列表不带消耗，用迭代里的任务累加。父任务是子任务之和，不能重复算。 */
function hoursByStory(rows: Row[]): Map<number, Hours> {
  const parents = new Set(rows.map(row => toNumber(row.parent)))
  const hours = new Map<number, Hours>()
  for (const row of rows) {
    const story = toNumber(row.story)
    if (!story || parents.has(toNumber(row.id))) continue
    const before = hours.get(story) ?? { consumed: 0, left: 0 }
    hours.set(story, {
      consumed: sum([before.consumed, toNumber(row.consumed)]),
      left: sum([before.left, toNumber(row.left)])
    })
  }
  return hours
}

/**
 * 找出和父任务不在同一个需求下的子任务，两边都给出说明。
 * 父任务没有关联需求时，子任务可以自己选需求，不算。
 */
function storyMismatches(rows: Row[]): Record<number, ZentaoMismatch> {
  const byId = new Map(rows.map(row => [toNumber(row.id), row]))
  const strays = new Map<number, number[]>()
  const notes = new Map<number, string[]>()
  for (const [id, row] of byId) {
    const parentId = toNumber(row.parent)
    const expected = toNumber(byId.get(parentId)?.story)
    const story = toNumber(row.story)
    if (!expected || story === expected) continue
    const own = story ? `这条属于需求 #${story}` : '这条没有关联需求'
    notes.set(id, [`父任务 #${parentId} 属于需求 #${expected}，${own}`])
    strays.set(parentId, [...(strays.get(parentId) ?? []), id])
  }
  for (const [id, children] of strays) {
    const text = `子任务 ${children.map(child => '#' + child).join('、')} 不在需求 #${toNumber(byId.get(id)?.story)} 下`
    notes.set(id, [...(notes.get(id) ?? []), text])
  }
  return Object.fromEntries([...notes].map(([id, text]) => [id, { text: text.join('；'), isParent: strays.has(id) }]))
}

/** 校验整批新任务。必填项与禅道一致，有一行不合格就整批拒绝。 */
export function checkTasks(rows: unknown): TaskRow[] {
  if (!Array.isArray(rows) || !rows.length) throw new ZentaoError('INVALID', '请至少填写一个任务')
  if (rows.length > NEW_TASK_MAX) throw new ZentaoError('INVALID', `一次最多创建 ${NEW_TASK_MAX} 个任务`)
  return rows.map((value, index) => {
    const row = asRecord(value) ?? {}
    const fail = (reason: string) => new ZentaoError('INVALID', `第 ${index + 1} 行：${reason}`)
    const field = (key: string) => toText(row[key]).trim()
    const name = field('name')
    const type = field('type')
    const estStarted = field('estStarted')
    const deadline = field('deadline')
    const estimate = toHours(row.estimate)
    if (!name) throw fail('请填写任务名称')
    if (name.length > TITLE_MAX) throw fail(`任务名称不能超过 ${TITLE_MAX} 个字`)
    if (!type) throw fail('请选择任务类型')
    if (!Number.isFinite(estimate) || estimate <= 0) throw fail('预计工时要大于 0')
    if (!isDay(estStarted)) throw fail('请填写预计开始日期')
    if (!isDay(deadline)) throw fail('请填写截止日期')
    if (deadline < estStarted) throw fail('截止日期不能早于预计开始')
    return { name, type, assignedTo: field('assignedTo'), estimate, estStarted, deadline, desc: field('desc') }
  })
}

const invalid = (reason: string) => new ZentaoError('INVALID', reason)

/** 必填项可以在禅道后台改，这里只查一定要有的，其余由界面按禅道的设置提示、由禅道把关。 */
export function checkStory(value: unknown): StoryInput {
  const input = asRecord(value) ?? {}
  const field = (key: string) => toText(input[key]).trim()
  const title = field('title')
  const estimate = field('estimate')
  if (!title) throw invalid('请填写需求名称')
  if (title.length > TITLE_MAX) throw invalid(`需求名称不能超过 ${TITLE_MAX} 个字`)
  if (estimate && !(Number(estimate) >= 0 && Number.isFinite(Number(estimate)))) throw invalid('预计工时要填数字')
  return {
    title,
    estimate,
    module: field('module'),
    reviewers: [...new Set(toArray(input.reviewers).map(toText).filter(Boolean))],
    assignedTo: field('assignedTo'),
    category: field('category'),
    pri: field('pri'),
    spec: field('spec'),
    verify: field('verify'),
    draft: input.draft === true
  }
}

export function checkBug(value: unknown): BugInput {
  const input = asRecord(value) ?? {}
  const field = (key: string) => toText(input[key]).trim()
  const title = field('title')
  const openedBuild = field('openedBuild')
  const deadline = field('deadline')
  if (!title) throw invalid('请填写 Bug 标题')
  if (title.length > TITLE_MAX) throw invalid(`Bug 标题不能超过 ${TITLE_MAX} 个字`)
  if (!openedBuild) throw invalid('请选择影响版本')
  if (!isDay(deadline)) throw invalid('请填写截止日期')
  return {
    title,
    openedBuild,
    deadline,
    module: field('module'),
    assignedTo: field('assignedTo'),
    type: field('type'),
    severity: field('severity'),
    pri: field('pri'),
    steps: field('steps')
  }
}

/** 附件以 base64 传来。 */
export function checkUploads(value: unknown): UploadFile[] {
  const files = toRows(value).map((row, index) => {
    const type = toText(row.type)
    return {
      // 名称带尖括号或冒号时，禅道会不声不响地跳过这个附件
      name: toText(row.name).replace(/[<>:]/g, '_').trim() || `附件${index + 1}`,
      type: /^[\w.+-]+\/[\w.+-]+$/.test(type) ? type : 'application/octet-stream',
      bytes: Buffer.from(toText(row.data), 'base64')
    }
  })
  if (files.length > UPLOAD_MAX) throw invalid(`附件最多 ${UPLOAD_MAX} 个`)
  const empty = files.find(file => !file.bytes.length)
  if (empty) throw invalid(`附件「${empty.name}」是空的`)
  if (files.reduce((total, file) => total + file.bytes.length, 0) > UPLOAD_MAX_BYTES)
    throw invalid('附件加起来不能超过 20 MB')
  return files
}

/** 校验整批工时。有一行不合格就整批拒绝，不能只保存一部分。 */
export function checkWorkhours(rows: unknown): WorkhourRow[] {
  if (!Array.isArray(rows) || !rows.length) throw new ZentaoError('INVALID', '请至少填写一行工时')
  return rows.map((value, index) => {
    const row = asRecord(value) ?? {}
    const fail = (reason: string) => new ZentaoError('INVALID', `第 ${index + 1} 行：${reason}`)
    const date = toText(row.date).trim()
    if (!isDay(date)) throw fail('请填写日期')
    const consumed = toHours(row.consumed)
    const left = toHours(row.left)
    if (!Number.isFinite(consumed) || consumed <= 0) throw fail('耗时要大于 0')
    if (!Number.isFinite(left) || left < 0) throw fail('剩余要填 0 或更大的数')
    return { date, work: toText(row.work).trim(), consumed, left }
  })
}

export class ZentaoService {
  private config?: ZentaoConfig
  private client?: ZentaoClient
  private starting?: Promise<void>
  /** 只认最后一次选择 */
  private choosing = 0
  private readonly cache = new Map<string, { value: Promise<unknown>; expires: number }>()
  private readonly images = new Map<string, { image: ZentaoImage; expires: number }>()

  constructor(private readonly logger: Pick<PluginLogger, 'warn'> = console) {}

  /** 首次用到时从本机恢复登录态；本机没有保存过时，用环境变量预置的账号。 */
  ready(): Promise<void> {
    this.starting ??= this.restore()
    return this.starting
  }

  private async restore(): Promise<void> {
    const saved = await readConfig()
    const config = saved ?? seedConfigFromEnv()
    if (!config || this.config) return
    this.use(config)
    if (!saved) this.save({})
  }

  status(): ZentaoStatus {
    return {
      configured: Boolean(this.config),
      loggedIn: this.client?.isLoggedIn() ?? false,
      baseUrl: this.config?.baseUrl ?? defaultBaseUrl(),
      account: this.config?.account ?? '',
      lastExecutionId: this.config?.lastExecutionId ?? 0
    }
  }

  /** 验证成功后才替换已有配置。 */
  async login(input: { baseUrl: string; account: string; password: string }): Promise<ZentaoStatus> {
    const baseUrl = normalizeBaseUrl(input.baseUrl)
    const account = input.account.trim()
    if (!account) throw new ZentaoError('INVALID', '请填写账号')
    if (!input.password) throw new ZentaoError('INVALID', '请填写密码')
    const config: ZentaoConfig = { version: 1, baseUrl, account, password: input.password }
    const probe = new ZentaoClient({ ...config, onAuth: patch => Object.assign(config, patch) })
    await probe.login()
    // 换了站点或账号，之前的迭代和产品选择就不适用了
    const same = this.config?.baseUrl === baseUrl && this.config.account === account
    if (same) {
      config.lastExecutionId = this.config?.lastExecutionId
      config.productsByExecution = this.config?.productsByExecution
    }
    this.reset()
    this.use(config)
    await writeConfig(config)
    return this.status()
  }

  async logout(): Promise<ZentaoStatus> {
    this.reset()
    await clearConfig()
    return this.status()
  }

  /** 可以选的迭代，进行中的排前面；已关闭的不列。 */
  async executions(refresh = false): Promise<ZentaoExecution[]> {
    const rows = await this.cached('executions', 5 * MINUTE, refresh, () => this.need().listExecutions())
    const rank = (status: string) => (status === 'doing' ? 0 : 1)
    return rows
      .map(toExecution)
      .filter(item => item.status !== 'closed')
      .sort((a, b) => rank(a.status) - rank(b.status))
  }

  /** 迭代信息、可选产品，以及上次在这个迭代里选了哪些产品。 */
  async execution(
    id: number,
    refresh = false
  ): Promise<{
    execution: ZentaoExecution
    products: Array<{ id: number; name: string }>
    selected: number[]
  }> {
    requireId(id, '迭代编号')
    const [raw, products] = await Promise.all([
      this.executionRow(id, refresh),
      this.cached('products', 5 * MINUTE, refresh, () => this.need().listProducts())
    ])
    const names = new Map(products.map(row => [toNumber(row.id), toText(row.name)]))
    const scope = linkedProductIds(raw)
    const saved = this.config?.productsByExecution?.[id]
    const valid = saved?.filter(item => scope.includes(item)) ?? []
    return {
      execution: toExecution(raw),
      products: scope.map(item => ({ id: item, name: names.get(item) || `产品 #${item}` })),
      // 保存过的产品全部失效时按没有记录处理；用户主动清空的仍然保持为空
      selected: saved && (valid.length || !saved.length) ? valid : scope
    }
  }

  /** 记住当前的迭代和所选产品，下次打开时恢复。 */
  async choose(executionId: number, productIds: number[]): Promise<void> {
    const client = this.need()
    const turn = ++this.choosing
    const scope = linkedProductIds(await this.executionRow(requireId(executionId, '迭代编号'), false))
    // 等待期间又换了选择，或换了账号
    if (turn !== this.choosing || client !== this.client) return
    this.remember(executionId, scope.length ? productIds : undefined)
  }

  /** 迭代里的需求或任务，一次取全。background 表示界面现在不等它，见 listExecutionItems。 */
  async items(input: {
    kind: 'story' | 'task'
    executionId: number
    productIds: number[]
    refresh?: boolean
    background?: boolean
  }): Promise<ZentaoItems> {
    const { kind, executionId, productIds, refresh, background } = input
    requireId(executionId, '迭代编号')
    const scope = linkedProductIds(await this.executionRow(executionId, false))
    const page = await this.cached(`items:${executionId}:${kind}`, 5 * MINUTE, refresh, () =>
      this.need().listExecutionItems(kind, executionId, ITEM_SCAN_MAX, background)
    )
    const picked = page.rows.filter(
      row => !scope.length || (productIds.length && [0, ...productIds].includes(toNumber(row.product)))
    )
    return {
      items: picked.map(row => this.toItem(row, kind)).sort(newestFirst),
      storyHours: kind === 'task' ? Object.fromEntries(hoursByStory(page.rows)) : {},
      mismatches: kind === 'task' ? storyMismatches(page.rows) : {},
      warnings: page.warning ? [page.warning] : [],
      truncated: page.truncated
    }
  }

  /** Bug 按产品取，在本机筛选后分页；禅道接口自带的状态筛选不可靠。 */
  async bugs(input: {
    productIds: number[]
    keyword?: string
    /** 只匹配禅道的「关键词」字段 */
    keywordField?: string
    status: string
    openedAfter: string
    mine: boolean
    offset: number
    limit: number
    refresh?: boolean
  }): Promise<ZentaoBugPage> {
    const pages: RowPage[] = []
    for (let start = 0; start < input.productIds.length; start += 3) {
      const batch = input.productIds
        .slice(start, start + 3)
        .map(id =>
          this.cached(`bugs:${requireId(id, '产品编号')}`, 5 * MINUTE, input.refresh, () =>
            this.need().listBugs(id, BUG_SCAN_MAX)
          )
        )
      pages.push(...(await Promise.all(batch)))
    }
    const unique = new Map(pages.flatMap(page => page.rows).map(row => [toNumber(row.id), row]))
    const matched = [...unique.values()]
      .filter(row => matchKeywordField(row, input.keywordField ?? ''))
      .map(row => this.toItem(row, 'bug'))
      .filter(item => matchKeyword(item, input.keyword ?? ''))
      .filter(item => !input.mine || item.mine)
      .filter(item => {
        if (input.status === 'all') return true
        return input.status === 'unclosed' ? item.status !== 'closed' : item.status === input.status
      })
      .filter(item => !input.openedAfter || item.openedDate.slice(0, 10) >= input.openedAfter)
      .sort(newestFirst)
    const items = matched.slice(input.offset, input.offset + input.limit)
    return {
      items,
      total: matched.length,
      hasMore: input.offset + items.length < matched.length,
      truncated: pages.some(page => page.truncated)
    }
  }

  async detail(kind: ZentaoKind, id: number, signal?: AbortSignal): Promise<ZentaoDetail> {
    const client = this.need()
    const raw = await client.getDetail(kind, requireId(id, '编号'), signal)
    const item = this.toItem(raw, kind)
    const names = kind === 'bug' ? await this.langLists('bug') : undefined
    const { desc, steps } = bodyParts(raw, kind, client.baseUrl)
    const shown = new Set([...desc, ...steps].flatMap(part => part.images.map(image => image.url)))
    // 与禅道的历史记录一致：按时间升序，同一时间按编号；太多时只留最近的几条。
    // 日期先统一成本地「年-月-日 时:分」再比，禅道各版本返回的格式不一样
    const rows = toRows(raw.actions)
      .map(action => ({ action, date: formatDate(action.date) }))
      .sort((a, b) => (a.date === b.date ? toNumber(a.action.id) - toNumber(b.action.id) : a.date < b.date ? -1 : 1))
    const actionsOmitted = Math.max(rows.length - ACTION_MAX, 0)
    const actions = rows.slice(actionsOmitted).map(({ action, date }) => ({
      actor: personName(action.actor),
      date,
      content: clip(
        joinParts('\n', richParts(action.desc, client.baseUrl), richParts(action.comment, client.baseUrl)),
        ACTION_TEXT_MAX
      )
    }))
    const tasks = kind === 'story' ? this.taskSummaries(raw) : await this.childTasks(raw, item)
    return {
      item,
      desc,
      steps,
      images: attachedImages(raw, client.baseUrl)
        .filter(image => !shown.has(image.url))
        .slice(0, MAX_IMAGES),
      files: attachments(raw),
      fields: extraFields(kind, raw, names),
      actions,
      actionsOmitted,
      tasks,
      taskHours: kind === 'story' && tasks.length ? 'pending' : 'ready',
      links: {
        storyId: kind === 'task' ? toNumber(raw.story) : 0,
        storyTitle: toText(raw.storyTitle),
        parentId: item.parentId,
        parentTitle: toText(raw.parentName)
      }
    }
  }

  /** 需求下的任务，带指派人和工时。父任务的工时是子任务之和，合计只算叶子任务。 */
  async storyTasks(id: number, signal?: AbortSignal): Promise<ZentaoStoryTasks> {
    const client = this.need()
    let tasks: ZentaoItem[]
    let unread: number[] = []
    try {
      const rows = await client.listStoryTasks(requireId(id, '需求编号'), signal)
      tasks = rows.map(row => this.toItem(row, 'task'))
    } catch (err) {
      if (!isUnusable(err)) throw err
      tasks = this.taskSummaries(await client.getDetail('story', id, signal))
      unread = await this.readEach(client, tasks, signal)
    }
    const parents = new Set(tasks.flatMap(task => (task.isParent ? [task.id, task.parentId] : [task.parentId])))
    const leaves = tasks.filter(task => !parents.has(task.id))
    return {
      tasks,
      consumed: sum(leaves.map(task => task.consumed)),
      left: sum(leaves.map(task => task.left)),
      unread
    }
  }

  async image(value: string): Promise<ZentaoImage> {
    const client = this.need()
    let url = safeImageUrl(value, client.baseUrl)
    const key = url
    const hit = this.images.get(key)
    if (hit && hit.expires > Date.now()) return hit.image
    let response = await client.fetchFile(url, IMAGE_MAX_BYTES)
    for (let hop = 0; hop < 2 && response.status >= 300 && response.status < 400; hop += 1) {
      // 跳转后的地址同样要过白名单
      url = safeImageUrl(new URL(response.headers.get('location') ?? '', url).href, client.baseUrl)
      response = await client.fetchFile(url, IMAGE_MAX_BYTES)
    }
    const type = response.status === 200 ? imageTypeOf(response.bytes) : undefined
    if (!type) throw new ZentaoError('BAD_RESPONSE', '图片读取失败，可以到禅道查看')
    const image = { type, bytes: response.bytes }
    if (client === this.client) this.keepImage(key, image)
    return image
  }

  /** 打开一个附件。内容边收边给，用完或不用时都要读完或 cancel。 */
  async openFile(id: number): Promise<AttachmentStream> {
    return this.need().openFile(requireId(id, '附件编号'))
  }

  /**
   * 解决方案的名称和代码的对应关系各团队不同（同一个名称可能是另一个代码），所以没有内置的备用列表：
   * 读不到就返回空，不让用户解决。「转为需求」只能从禅道的转需求流程产生，网页的解决表单里也没有。
   */
  private async resolutions(): Promise<Option[]> {
    const { resolutions } = await this.langLists('bug')
    // 空的不算读到，下次重新取
    if (!resolutions.length) this.cache.delete('lang:bug')
    return resolutions.filter(item => item.id !== 'tostory')
  }

  async bugForm(id: number): Promise<BugForm & { resolutions: Option[] }> {
    requireId(id, 'Bug 编号')
    const [form, resolutions] = await Promise.all([this.need().getBugForm(id), this.resolutions()])
    return { ...form, resolutions }
  }

  async commentBug(id: number, comment: string): Promise<void> {
    if (!comment.trim()) throw new ZentaoError('INVALID', '请填写备注')
    await this.need().commentBug(requireId(id, 'Bug 编号'), comment)
  }

  async assignBug(id: number, assignedTo: string, comment: string): Promise<void> {
    if (!assignedTo) throw new ZentaoError('INVALID', '请选择指派给谁')
    await this.write('bugs:', () => this.need().assignBug(requireId(id, 'Bug 编号'), assignedTo, comment))
  }

  async resolveBug(
    id: number,
    input: { resolution: string; resolvedBuild: string; duplicateBug: string; assignedTo: string; comment: string }
  ): Promise<void> {
    const { resolution, assignedTo, comment } = input
    if (!resolution) throw new ZentaoError('INVALID', '请选择解决方案')
    const resolvedBuild = resolution === 'fixed' ? input.resolvedBuild : ''
    const duplicateBug = resolution === 'duplicate' ? input.duplicateBug.trim().replace(/^#/, '') : ''
    if (resolution === 'fixed' && !resolvedBuild) throw new ZentaoError('INVALID', '请选择解决版本')
    if (resolution === 'duplicate' && !/^[1-9]\d*$/.test(duplicateBug))
      throw new ZentaoError('INVALID', '请填写重复的 Bug 编号')
    const known = await this.resolutions()
    if (!known.length)
      throw new ZentaoError('BAD_RESPONSE', '读不到禅道的解决方案，没有提交。请稍后重试，或者到禅道里解决')
    if (!known.some(item => item.id === resolution))
      throw new ZentaoError('INVALID', '禅道里没有这个解决方案，请重新选择')
    await this.write('bugs:', () =>
      this.need().resolveBug(requireId(id, 'Bug 编号'), {
        resolution,
        resolvedBuild,
        duplicateBug,
        assignedTo,
        comment
      })
    )
  }

  async taskOptions(input: { executionId: number; storyId: number; parentId: number }): Promise<ZentaoTaskOptions> {
    const { scope, raw } = await this.taskScope(input)
    const [form, { types }] = await Promise.all([this.need().getTaskForm(scope), this.langLists('task')])
    const account = this.config?.account.toLowerCase()
    const today = formatDate(new Date().toISOString()).slice(0, 10)
    const begin = dateOnly(raw.estStarted)
    const deadline = dateOnly(raw.deadline)
    // 子任务的日期要落在父任务的范围里；需求没有预计开始，从今天算
    const estStarted = begin > today ? begin : today
    return {
      executionName: form.executionName || `迭代 #${scope.executionId}`,
      members: form.members,
      types: types.length ? types : TASK_TYPES,
      stories: scope.storyId || form.noStory ? [] : form.stories,
      assignedTo: form.members.find(user => user.account.toLowerCase() === account)?.account ?? '',
      estStarted,
      deadline: scope.parentId && deadline >= estStarted ? deadline : ''
    }
  }

  /** 在需求或父任务下建一批任务。优先级不单独填：子任务沿用父任务的，其余用禅道默认的 3。 */
  async createTasks(
    input: { executionId: number; storyId: number; parentId: number },
    rows: unknown
  ): Promise<{ count: number }> {
    const checked = checkTasks(rows)
    const { scope, raw } = await this.taskScope(input)
    const pri = (scope.parentId && toNumber(raw.pri)) || 3
    await this.write('items:', () => this.need().createTasks(scope, pri, checked))
    return { count: checked.length }
  }

  async storyOptions(input: { executionId: number; productId: number; branch?: string }): Promise<StoryForm> {
    const { scope } = await this.createScope({ ...input, join: true })
    return this.withBranch(scope, picked => this.need().getStoryForm(picked))
  }

  /** join 表示同时加入迭代；不加入时只挂在产品下。 */
  async createStory(
    input: { executionId: number; productId: number; branch?: string; join: boolean },
    story: unknown,
    uploads: unknown
  ): Promise<ZentaoCreated> {
    const checked = checkStory(story)
    const files = checkUploads(uploads)
    const { scope } = await this.createScope(input)
    const id = await this.write('items:', () => this.need().createStory(scope, checked, files))
    return { id, missingFiles: await this.missingFiles('story', id, files.length) }
  }

  async bugCreateOptions(input: {
    executionId: number
    productId: number
    branch?: string
    allBuilds: boolean
    allUsers: boolean
  }): Promise<ZentaoBugCreateOptions> {
    const { scope, execution } = await this.createScope({ ...input, join: true })
    const [form, lists] = await Promise.all([
      this.withBranch(scope, picked =>
        this.need().getBugCreateForm(picked, { builds: input.allBuilds, users: input.allUsers })
      ),
      this.langLists('bug')
    ])
    return {
      ...form,
      projectName: execution.projectName || (scope.projectId ? `项目 #${scope.projectId}` : ''),
      executionName: execution.name,
      types: lists.types.length ? lists.types : BUG_TYPES,
      severities: lists.severities.length ? lists.severities : LEVELS,
      pris: lists.pris.length ? lists.pris : LEVELS
    }
  }

  async createBug(
    input: { executionId: number; productId: number; branch?: string },
    bug: unknown,
    uploads: unknown
  ): Promise<ZentaoCreated> {
    const checked = checkBug(bug)
    const files = checkUploads(uploads)
    const { scope } = await this.createScope({ ...input, join: true })
    const id = await this.write('bugs:', () => this.need().createBug(scope, checked, files))
    return { id, missingFiles: await this.missingFiles('bug', id, files.length) }
  }

  async workhours(taskId: number): Promise<TaskWorkhours> {
    return this.need().getWorkhours(requireId(taskId, '任务编号'))
  }

  async addWorkhours(taskId: number, rows: unknown): Promise<void> {
    const checked = checkWorkhours(rows)
    await this.write('items:', () => this.need().addWorkhours(requireId(taskId, '任务编号'), checked))
  }

  async deleteWorkhour(taskId: number, effortId: number): Promise<TaskWorkhours> {
    return this.write('items:', () =>
      this.need().deleteWorkhour(requireId(taskId, '任务编号'), requireId(effortId, '工时编号'))
    )
  }

  // ---------- 供 Agent 工具使用 ----------

  async productRows(): Promise<Row[]> {
    return this.cached('products', 5 * MINUTE, false, () => this.need().listProducts())
  }

  async executionRows(scope: { projectId?: number; status?: string }): Promise<Row[]> {
    const key = scope.projectId || scope.status ? `executions:${scope.projectId ?? 0}:${scope.status ?? ''}` : 'executions'
    return this.cached(key, 5 * MINUTE, false, () => this.need().listExecutions(scope))
  }

  /** 不记住迭代和产品：那是用户在面板里的选择，不能被 Agent 的查询改掉。 */
  async kindItems(
    kind: ZentaoKind,
    executionId: number,
    productId: number
  ): Promise<{ items: ZentaoItem[]; truncated: boolean; warning?: string }> {
    requireId(executionId, '迭代编号')
    requireId(productId, '产品编号')
    const page = await (kind === 'bug'
      ? this.cached(`bugs:${productId}:all`, 5 * MINUTE, false, () => this.need().listBugs(productId, ITEM_SCAN_MAX))
      : this.cached(`items:${executionId}:${kind}`, 5 * MINUTE, false, () =>
          this.need().listExecutionItems(kind, executionId, ITEM_SCAN_MAX)
        ))
    const items = page.rows
      .filter(row => !toNumber(row.product) || toNumber(row.product) === productId)
      .map(row => this.toItem(row, kind))
      .sort(newestFirst)
    return { items, truncated: page.truncated, warning: page.warning }
  }

  async executionDetail(id: number): Promise<Row> {
    return this.executionRow(requireId(id, '迭代编号'), false)
  }

  /** 列表里补描述用：只读这一条，不读它的子任务和工时。 */
  async itemTexts(kind: ZentaoKind, id: number, signal?: AbortSignal): Promise<{ desc: RichPart[]; steps: RichPart[] }> {
    const client = this.need()
    return bodyParts(await client.getDetail(kind, requireId(id, '编号'), signal), kind, client.baseUrl)
  }

  lastChoice(): { executionId: number; productIds: number[] } {
    const executionId = this.config?.lastExecutionId ?? 0
    return { executionId, productIds: this.config?.productsByExecution?.[executionId] ?? [] }
  }

  // ---------- AI 辅助 ----------

  /** 只返回改好的文字，由用户决定用不用。 */
  async polish(input: { kind: unknown; fields: unknown }, ask: Ask): Promise<PolishResult> {
    const { kind, fields } = checkPolish(input.kind, input.fields)
    return parsePolish(await ask(polishPrompt(kind, fields)), fields)
  }

  /** 周报的依据：本人在这段时间里的日报和解决的 Bug。每次都重新读，成文时接着用这一份。 */
  weekly(from: string, to: string): Promise<WeeklyFacts> {
    checkPeriod(from, to)
    return this.cached(`weekly:${from}:${to}`, 10 * MINUTE, true, () => this.loadWeekly(from, to))
  }

  /** 模型出错时，按同样的格式列出日报原文。 */
  async writeWeekly(
    from: string,
    to: string,
    ask: Ask
  ): Promise<{ text: string; written: boolean; warnings: string[] }> {
    checkPeriod(from, to)
    const facts = await this.cached(`weekly:${from}:${to}`, 10 * MINUTE, false, () => this.loadWeekly(from, to))
    // 只解决了 Bug、没有日报时，没有要归纳的
    if (!facts.tasks.length) return { text: renderWeekly(facts), written: true, warnings: [] }
    try {
      const words = parseWeekly(await ask(weeklyPrompt(facts)), facts)
      return { text: renderWeekly(facts, words), written: true, warnings: weeklyWarnings(facts, words) }
    } catch (err) {
      if ((err as { code?: string }).code === 'CANCELLED') throw err
      return { text: renderWeekly(facts), written: false, warnings: [(err as Error).message] }
    }
  }

  private async loadWeekly(from: string, to: string): Promise<WeeklyFacts> {
    const client = this.need()
    const account = this.config?.account.toLowerCase()
    const inRange = (date: string) => date >= from && date <= to
    // 补报的日报，动态记在补报那天，所以从开始那天一直看到现在
    const [{ rows, truncated }, { resolutions }] = await Promise.all([client.getMyActions(from), this.langLists('bug')])
    const recent = rows.filter(row => actionDate(row) >= from)
    const ids = [...new Set(recent.filter(row => row.objectType === 'task').map(row => toNumber(row.objectID)))]
    const warnings = [
      ...(truncated ? ['动态太多，没有读完，较早的日报可能缺了'] : []),
      ...(ids.length > WEEKLY_TASK_MAX ? [`涉及的任务超过 ${WEEKLY_TASK_MAX} 个，只读了最近的`] : [])
    ]

    let failed = 0
    const load = async (id: number): Promise<WeeklyTask | undefined> => {
      try {
        const { efforts, title } = await client.getWorkhours(id)
        const own = efforts.filter(effort => effort.account.toLowerCase() === account && inRange(effort.date))
        const logs = own
          .map(effort => ({ date: effort.date, work: decodeEntities(effort.work).trim(), hours: effort.consumed }))
          .sort((a, b) => a.date.localeCompare(b.date))
        if (!logs.length) return undefined
        const raw = await client.getDetail('task', id)
        const storyId = toNumber(raw.story)
        // 改读网页数据时没有需求标题，单独取一次
        const story = storyId && !raw.storyTitle ? await client.getDetail('story', storyId).catch(() => undefined) : {}
        return {
          id,
          name: withoutOwner(
            decodeEntities(toText(raw.name) || title),
            own.find(effort => effort.accountName !== effort.account)?.accountName ?? ''
          ),
          storyId,
          storyTitle: decodeEntities(toText(raw.storyTitle) || toText(story?.title)),
          bugId: toNumber(raw.fromBug),
          hours: sum(logs.map(log => log.hours)),
          logs
        }
      } catch (err) {
        if (err instanceof ZentaoError && err.code === 'SESSION_EXPIRED') throw err
        failed += 1
        return undefined
      }
    }
    const tasks: WeeklyTask[] = []
    for (let at = 0; at < Math.min(ids.length, WEEKLY_TASK_MAX); at += 5) {
      const batch = await Promise.all(ids.slice(at, Math.min(at + 5, WEEKLY_TASK_MAX)).map(load))
      tasks.push(...batch.filter((task): task is WeeklyTask => task !== undefined))
    }
    if (failed) warnings.push(`有 ${failed} 个任务读不到，它们的日报没有算进来`)

    const bugs = new Map<number, WeeklyFacts['bugs'][number]>()
    // 动态是从新到旧，同一个 Bug 以最后一次解决为准
    for (const row of recent.filter(item => item.objectType === 'bug' && item.action === 'resolved')) {
      const id = toNumber(row.objectID)
      if (!inRange(actionDate(row)) || bugs.has(id)) continue
      const code = toText(row.extra).split(':')[0] ?? ''
      const resolution = code === 'fixed' ? '' : (resolutions.find(item => item.id === code)?.name ?? code)
      bugs.set(id, { id, title: decodeEntities(toText(row.objectName)), resolution })
    }

    const logged = new Set(tasks.flatMap(task => task.logs.map(log => log.date)))
    const today = formatDate(new Date().toISOString()).slice(0, 10)
    return {
      from,
      to,
      tasks: tasks.sort((a, b) => b.hours - a.hours || a.id - b.id),
      bugs: [...bugs.values()].sort((a, b) => a.id - b.id),
      hours: sum(tasks.map(task => task.hours)),
      logCount: tasks.reduce((total, task) => total + task.logs.length, 0),
      missing: daysBetween(from, to < today ? to : today).filter(day => isWorkday(day) && !logged.has(day)),
      warnings
    }
  }

  // ---------- 内部 ----------

  private use(config: ZentaoConfig): void {
    const client: ZentaoClient = new ZentaoClient({
      ...config,
      onAuth: patch => {
        // 已经退出或换了账号，旧会话的结果不能写回
        if (this.client === client) this.save(patch)
      }
    })
    this.config = config
    this.client = client
  }

  private reset(): void {
    this.config = undefined
    this.client = undefined
    this.cache.clear()
    this.images.clear()
  }

  private need(): ZentaoClient {
    if (!this.client) throw new ZentaoError('NOT_CONFIGURED', '请先登录禅道')
    return this.client
  }

  /** 会话和选择的保存失败只影响下次启动，不打断当前操作。 */
  private save(patch: Partial<ZentaoConfig>): void {
    if (!this.config) return
    this.config = { ...this.config, ...patch }
    writeConfig(this.config).catch(err => this.logger.warn('禅道：配置保存失败：' + (err as Error).message))
  }

  private remember(executionId: number, productIds?: number[]): void {
    const current = this.config?.productsByExecution ?? {}
    const changed = productIds && String(current[executionId]) !== String(productIds)
    if (this.config?.lastExecutionId === executionId && !changed) return
    this.save({
      lastExecutionId: executionId,
      ...(productIds && { productsByExecution: { ...current, [executionId]: productIds } })
    })
  }

  /** 以禅道当前的数据为准确定建在哪里：子任务的迭代、需求和模块都跟父任务走。 */
  private async taskScope(input: {
    executionId: number
    storyId: number
    parentId: number
  }): Promise<{ scope: TaskScope; raw: Row }> {
    const kind = input.parentId ? 'task' : 'story'
    const id = requireId(input.parentId || input.storyId, kind === 'task' ? '父任务编号' : '需求编号')
    const raw = await this.need().getDetail(kind, id)
    if (!this.toItem(raw, kind).canAddTask)
      throw new ZentaoError(
        'INVALID',
        kind === 'task' ? '只能在未关闭的父任务下建子任务' : '只有激活的需求可以建任务，父需求要在子需求上建'
      )
    const moduleId = toNumber(raw.module)
    if (kind === 'story')
      return {
        raw,
        scope: { executionId: requireId(input.executionId, '迭代编号'), storyId: id, moduleId, parentId: 0 }
      }
    const storyId = toNumber(raw.story) || input.storyId
    return {
      raw,
      scope: { executionId: requireId(toNumber(raw.execution), '迭代编号'), storyId, moduleId, parentId: id }
    }
  }

  private async createScope(input: {
    executionId: number
    productId: number
    branch?: string
    join: boolean
  }): Promise<{ scope: CreateScope; execution: ZentaoExecution }> {
    const raw = await this.executionRow(requireId(input.executionId, '迭代编号'), false)
    const productId = requireId(input.productId, '产品编号')
    if (!linkedProductIds(raw).includes(productId)) throw invalid('这个产品不在当前迭代里')
    const branch = input.branch ?? ''
    if (!/^\d*$/.test(branch)) throw invalid('分支不正确')
    return {
      execution: toExecution(raw),
      scope: {
        productId,
        executionId: input.join ? input.executionId : 0,
        projectId: toNumber(asRecord(raw.project)?.id ?? raw.project),
        branch
      }
    }
  }

  /**
   * 产品分了分支时，只列迭代关联的分支和主干，没选过就用迭代关联的那个。
   * 禅道总是默认主干，迭代只关联了某个分支时容易建错地方。
   */
  private async withBranch<T extends BranchForm>(
    scope: CreateScope,
    load: (scope: CreateScope) => Promise<T>
  ): Promise<T> {
    const form = await load(scope)
    if (!form.branches.length) return form
    const { executionId, productId } = scope
    const linked = await this.cached(`branches:${executionId}:${productId}`, 5 * MINUTE, false, () =>
      this.need().getLinkedBranches(executionId, productId)
    ).catch(() => [] as string[])
    const branches = form.branches.filter(item => !linked.length || item.id === '0' || linked.includes(item.id))
    const picked =
      branches.find(item => item.id === scope.branch) ?? branches.find(item => linked.includes(item.id)) ?? branches[0]
    if (!picked || picked.id === form.branch) return { ...form, branches }
    return { ...(await load({ ...scope, branch: picked.id })), branches }
  }

  /** 禅道跳过不合要求的附件时仍然报告成功，要读回来数一遍。读不到就当作都在，创建本身已经成功了。 */
  private async missingFiles(kind: ZentaoKind, id: number, expected: number): Promise<number> {
    if (!id || !expected) return 0
    const raw = await this.need()
      .getDetail(kind, id)
      .catch(() => undefined)
    return raw?.files ? Math.max(expected - toRows(raw.files).length, 0) : 0
  }

  private langLists(module: 'task' | 'bug'): ReturnType<ZentaoClient['getLangLists']> {
    return this.cached(`lang:${module}`, 30 * MINUTE, false, () => this.need().getLangLists(module)).catch(() => ({
      types: [],
      severities: [],
      pris: [],
      resolutions: []
    }))
  }

  private executionRow(id: number, refresh: boolean): Promise<Row> {
    return this.cached(`execution:${id}`, 5 * MINUTE, refresh, () => this.need().getExecution(id))
  }

  /** 缓存的是进行中的请求，同时打开多处也只请求一次；失败的不留缓存。 */
  private cached<T>(key: string, ttl: number, refresh: boolean | undefined, load: () => Promise<T>): Promise<T> {
    const hit = this.cache.get(key)
    if (hit && !refresh && hit.expires > Date.now()) return hit.value as Promise<T>
    const value = load()
    const entry = { value, expires: Date.now() + ttl }
    this.cache.set(key, entry)
    value.catch(() => {
      if (this.cache.get(key) === entry) this.cache.delete(key)
    })
    return value
  }

  /** 写入后相关列表要重新取；结果不确定时也一样。 */
  private async write<T>(prefix: string, job: () => Promise<T>): Promise<T> {
    try {
      return await job()
    } finally {
      for (const key of this.cache.keys()) if (key.startsWith(prefix)) this.cache.delete(key)
    }
  }

  private keepImage(key: string, image: ZentaoImage): void {
    this.images.delete(key)
    this.images.set(key, { image, expires: Date.now() + IMAGE_TTL })
    let total = sum([...this.images.values()].map(item => item.image.bytes.length))
    for (const [oldest, item] of this.images) {
      if (total <= IMAGE_CACHE_BYTES) break
      total -= item.image.bytes.length
      this.images.delete(oldest)
    }
  }

  /** 需求详情里带的任务，只有编号、名称和状态。 */
  private taskSummaries(raw: Row): ZentaoItem[] {
    return flattenTasks(raw.tasks).map(row => this.toItem(row, 'task'))
  }

  /** 逐条读任务详情补全，返回没读到的编号。界面切走后 signal 中止，剩下的不再读。 */
  private async readEach(client: ZentaoClient, tasks: ZentaoItem[], signal?: AbortSignal): Promise<number[]> {
    const unread = new Set(tasks.map(task => task.id))
    let reason: unknown
    const wanted = tasks.slice(0, STORY_TASK_MAX)
    for (let start = 0; start < wanted.length && !signal?.aborted; start += 5) {
      const batch = wanted.slice(start, start + 5).map(async task => {
        try {
          Object.assign(task, this.toItem(await client.getDetail('task', task.id, signal), 'task'))
          unread.delete(task.id)
        } catch (err) {
          // 登录失效或连不上时，后面的也读不到
          if (!isUnusable(err)) throw err
          reason = err
        }
      })
      await Promise.all(batch)
    }
    // 一条都没读到就是失败，不能当成合计 0 小时
    if (reason && unread.size === tasks.length) throw reason
    return [...unread]
  }

  /** 父任务的直接子任务。详情里带了 children 就用它，没带就从迭代的任务列表里找。 */
  private async childTasks(raw: Row, item: ZentaoItem): Promise<ZentaoItem[]> {
    if (!item.isParent) return []
    let rows = toRows(raw.children)
    if (!rows.length && item.execution) {
      const page = await this.cached(`items:${item.execution}:task`, 5 * MINUTE, false, () =>
        this.need().listExecutionItems('task', item.execution, ITEM_SCAN_MAX)
      ).catch(() => undefined)
      rows = page?.rows ?? []
    }
    return rows
      .map(row => this.toItem(row, 'task'))
      .filter(task => task.parentId === item.id)
      .sort((a, b) => a.id - b.id)
  }

  private toItem(raw: Row, kind: ZentaoKind): ZentaoItem {
    const id = toNumber(raw.id)
    const status = toText(raw.status)
    const account = accountOf(raw.assignedTo)
    const item = {
      id,
      kind,
      title: decodeEntities(toText(raw.title) || toText(raw.name)),
      status,
      statusName: STATUS_NAMES[status] ?? status,
      pri: toNumber(raw.pri),
      severity: kind === 'bug' ? toNumber(raw.severity) : 0,
      assignedTo: personName(raw.assignedTo),
      mine: Boolean(account) && account.toLowerCase() === this.config?.account.toLowerCase(),
      openedBy: personName(raw.openedBy),
      product: toNumber(raw.product),
      execution: toNumber(raw.execution),
      deadline: dateOnly(raw.deadline),
      openedDate: formatDate(raw.openedDate),
      estimate: toNumber(raw.estimate),
      consumed: toNumber(raw.consumed),
      left: toNumber(raw.left),
      progress: toNumber(raw.progress),
      // 旧版禅道父任务的 parent 是 -1，新版改用 isParent；列表里的父任务还带着 children
      parentId: kind === 'task' ? Math.max(toNumber(raw.parent), 0) : 0,
      isParent:
        kind === 'task' && (toNumber(raw.parent) < 0 || toNumber(raw.isParent) > 0 || toRows(raw.children).length > 0),
      url: `${this.config?.baseUrl ?? ''}/${kind}-view-${id}.html`
    }
    return { ...item, canAddTask: canAddTask(raw, item) }
  }
}

const sum = (values: number[]) => Math.round(values.reduce((total, value) => total + value, 0) * 100) / 100

function toExecution(raw: Row): ZentaoExecution {
  return {
    id: toNumber(raw.id),
    name: toText(raw.name),
    projectName: toText(raw.projectName) || toText(asRecord(raw.project)?.name),
    status: toText(raw.status),
    begin: dateOnly(raw.begin),
    end: dateOnly(raw.end)
  }
}
