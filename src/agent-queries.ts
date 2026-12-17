/**
 * Agent 工具的数据层：把服务的结果整理成工具对外声明的结构。
 *
 * 工具的输出 schema 不允许多余字段，而面板需要的字段会不断增加，
 * 所以这里逐个挑字段，面板怎么改都不影响模型看到的内容。
 */
import type { ImageRef, RichPart } from './images.js'
import { asRecord, toNumber, toText, type Row } from './payload.js'
import type { ZentaoItem, ZentaoService } from './service.js'
import type { ZentaoKind } from './zentao-client.js'

export interface AgentStatus {
  configured: boolean
  baseUrl: string
  account: string
  loggedIn: boolean
  lastProductId: number
  lastIterationId: number
}

export interface AgentProduct {
  id: number
  name: string
  code: string
  status: string
}

export interface AgentExecution {
  id: number
  name: string
  project: number
  projectName: string
  status: string
  begin: string
  end: string
  url: string
}

export interface AgentItem {
  id: number
  kind: ZentaoKind
  title: string
  status: string
  statusName: string
  pri: number
  severity: number
  assignedTo: string
  openedBy: string
  product: number
  execution: number
  deadline: string
  openedDate: string
  estimate: number
  left: number
  consumed: number
  progress: number
  url: string
  descText?: string
  stepsText?: string
}

export interface AgentIterationItems {
  product: { id: number; name: string }
  execution: AgentExecution
  stories: AgentItem[]
  bugs: AgentItem[]
  tasks: AgentItem[]
  counts: { stories: number; bugs: number; tasks: number }
  warnings: string[]
  truncated: boolean
}

export interface AgentDetail {
  item: AgentItem
  descText: string
  stepsText: string
  images: ImageRef[]
  stepsImages: ImageRef[]
  fields: Array<{ label: string; value: string }>
  actions: Array<{ actor: string; date: string; desc: string; images: ImageRef[] }>
}

const KINDS: ZentaoKind[] = ['story', 'bug', 'task']
/** 每类最多给多少条补描述，避免一次拉太多详情。 */
const ENRICH_LIMIT = 20
const ENRICH_BATCH = 5

/** 工具给模型的是纯文字，图片另外列出来。 */
const textOf = (parts: RichPart[]) => parts.map(part => part.text).filter(Boolean).join('\n')
const imagesOf = (parts: RichPart[]) => [
  ...new Map(parts.flatMap(part => part.images).map(image => [image.url, image])).values()
]

const dateOnly = (value: unknown) => toText(value).slice(0, 10).replace('0000-00-00', '')

function pickItem(item: ZentaoItem): AgentItem {
  return {
    id: item.id,
    kind: item.kind,
    title: item.title,
    status: item.status,
    statusName: item.statusName,
    pri: item.pri,
    severity: item.severity,
    assignedTo: item.assignedTo,
    openedBy: item.openedBy,
    product: item.product,
    execution: item.execution,
    deadline: item.deadline,
    openedDate: item.openedDate,
    estimate: item.estimate,
    left: item.left,
    consumed: item.consumed,
    progress: item.progress,
    url: item.url
  }
}

/**
 * 工具被取消时立刻返回。列表请求由面板和其他调用共用，不能因为一方取消就中止，
 * 留着它跑完还能给下次当缓存。
 */
function unlessAborted<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

export class AgentQueries {
  constructor(private readonly service: ZentaoService) {}

  async status(): Promise<AgentStatus> {
    await this.service.ready()
    const { configured, baseUrl, account, loggedIn } = this.service.status()
    const { executionId, productIds } = this.service.lastChoice()
    return {
      configured,
      // 没有配置时，面板会显示默认地址，对模型来说那不是已配置的地址
      baseUrl: configured ? baseUrl : '',
      account,
      loggedIn,
      lastProductId: productIds[0] ?? 0,
      lastIterationId: executionId
    }
  }

  async products(signal?: AbortSignal): Promise<AgentProduct[]> {
    await this.service.ready()
    const rows = await unlessAborted(this.service.productRows(), signal)
    return rows.map(row => ({
      id: toNumber(row.id),
      name: toText(row.name),
      code: toText(row.code),
      status: toText(row.status)
    }))
  }

  async executions(
    input: { projectId?: number; status?: string },
    signal?: AbortSignal
  ): Promise<AgentExecution[]> {
    await this.service.ready()
    const status = input.status?.trim()
    const rows = await unlessAborted(
      this.service.executionRows({ projectId: input.projectId, status: status === 'all' ? undefined : status }),
      signal
    )
    return rows.map(row => this.toExecution(row))
  }

  async items(
    input: {
      productId: number
      iterationId: number
      kinds?: ZentaoKind[]
      status?: string
      limitPerKind?: number
      includeDetails?: boolean
    },
    signal?: AbortSignal
  ): Promise<AgentIterationItems> {
    await this.service.ready()
    const { productId, iterationId, status } = input
    const kinds = input.kinds?.length ? input.kinds : KINDS
    const limit = Math.min(Math.max(input.limitPerKind ?? 200, 1), 500)
    const load = (kind: ZentaoKind) =>
      kinds.includes(kind) ? this.service.kindItems(kind, iterationId, productId) : undefined
    const [products, execution, ...pages] = await unlessAborted(
      Promise.all([
        this.service.productRows(),
        // 迭代信息只用来显示，读不到不影响条目
        this.service.executionDetail(iterationId).catch(() => undefined),
        load('story'),
        load('bug'),
        load('task')
      ]),
      signal
    )
    let truncated = pages.some(page => page?.truncated)
    const picked: AgentItem[][] = []
    for (const page of pages) {
      const matched = (page?.items ?? []).filter(item => !status || item.status === status)
      if (matched.length > limit) truncated = true
      const items = matched.slice(0, limit).map(pickItem)
      picked.push(input.includeDetails ? await this.withTexts(items, signal) : items)
    }
    const [stories = [], bugs = [], tasks = []] = picked
    const name = toText(products.find(row => toNumber(row.id) === productId)?.name)
    return {
      product: { id: productId, name: name || `产品 #${productId}` },
      execution: this.toExecution(execution ?? { id: iterationId, name: `迭代 #${iterationId}` }),
      stories,
      bugs,
      tasks,
      counts: { stories: stories.length, bugs: bugs.length, tasks: tasks.length },
      warnings: pages.flatMap(page => page?.warning ?? []),
      truncated
    }
  }

  async detail(kind: ZentaoKind, id: number, signal?: AbortSignal): Promise<AgentDetail> {
    await this.service.ready()
    const detail = await this.service.detail(kind, id, signal)
    const item = pickItem(detail.item)
    const fields = [...detail.fields]
    if (detail.taskHours === 'pending') {
      // 需求自己不记工时，要从任务里合计；读不到时明说，免得模型把 0 当成没有投入
      const hours = await this.service.storyTasks(id, signal).catch(() => undefined)
      signal?.throwIfAborted()
      if (hours) Object.assign(item, { consumed: hours.consumed, left: hours.left })
      if (!hours || hours.unread.length) {
        const unread = hours ? `有 ${hours.unread.length} 个任务没读到，消耗和剩余偏小` : '没有读到任务，消耗和剩余不可用'
        fields.push({ label: '工时说明', value: unread })
      }
    }
    return {
      item,
      descText: textOf(detail.desc),
      stepsText: textOf(detail.steps),
      images: [...imagesOf(detail.desc), ...detail.images],
      stepsImages: imagesOf(detail.steps),
      fields,
      actions: detail.actions.map(({ actor, date, content }) => ({
        actor,
        date,
        desc: textOf(content),
        images: imagesOf(content)
      }))
    }
  }

  /** 给前面的条目补上描述和重现步骤；个别读不到的保持原样。 */
  private async withTexts(items: AgentItem[], signal?: AbortSignal): Promise<AgentItem[]> {
    for (let start = 0; start < Math.min(items.length, ENRICH_LIMIT); start += ENRICH_BATCH) {
      signal?.throwIfAborted()
      await Promise.all(
        items.slice(start, start + ENRICH_BATCH).map(async item => {
          const body = await this.service.itemTexts(item.kind, item.id, signal).catch(() => undefined)
          if (body) Object.assign(item, { descText: textOf(body.desc), stepsText: textOf(body.steps) })
        })
      )
    }
    signal?.throwIfAborted()
    return items
  }

  private toExecution(raw: Row): AgentExecution {
    const id = toNumber(raw.id)
    const project = asRecord(raw.project)
    return {
      id,
      name: toText(raw.name),
      project: toNumber(project ? project.id : raw.project),
      projectName: toText(project?.name) || toText(raw.projectName),
      status: toText(raw.status),
      begin: dateOnly(raw.begin),
      end: dateOnly(raw.end),
      url: `${this.service.status().baseUrl}/execution-view-${id}.html`
    }
  }
}
