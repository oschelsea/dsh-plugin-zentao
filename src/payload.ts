/** 禅道返回数据的通用取值。同一字段在不同接口里可能是字符串、数字、对象或按 id 索引的字典。 */

export type Row = Record<string, unknown>

export function asRecord(value: unknown): Row | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Row) : undefined
}

export function toArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  return value && typeof value === 'object' ? Object.values(value) : []
}

export function toRows(value: unknown): Row[] {
  return toArray(value).filter((item): item is Row => asRecord(item) !== undefined)
}

export function toNumber(value: unknown): number {
  const parsed = typeof value === 'string' && value.trim() ? Number(value) : value
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : 0
}

export function toText(value: unknown): string {
  return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : ''
}

/** 任务可能先按迭代分组，子任务又嵌在父任务的 children 里（新版禅道能多层），摊平并按编号去重。 */
export function flattenTasks(value: unknown): Row[] {
  const flat = new Map<number, Row>()
  const collect = (entry: unknown) => {
    const row = asRecord(entry)
    const id = toNumber(row?.id)
    if (!row || !id) return toArray(entry).forEach(collect)
    if (flat.has(id)) return
    flat.set(id, row)
    toArray(row.children).forEach(collect)
  }
  toArray(value).forEach(collect)
  return [...flat.values()]
}

/** 账号字段可能是 "zhangsan"，也可能是 {account, realname}。 */
export function accountOf(value: unknown): string {
  const record = asRecord(value)
  return record ? toText(record.account) : toText(value)
}

export function personName(value: unknown): string {
  const record = asRecord(value)
  return record ? toText(record.realname) || toText(record.name) || toText(record.account) : toText(value)
}

/** 旧版本的姓名带首字母前缀，如 "Z:张三"。 */
export const withoutInitial = (name: string) => name.replace(/^[A-Za-z]:/, '')

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** 网页 JSON 外面还有一层：{status:'success', data:'<json 字符串>'}。 */
export function unwrapEnvelope(value: unknown): unknown {
  const data = asRecord(value)?.data
  return typeof data === 'string' ? (parseJson(data) ?? value) : value
}

/** 取 {stories: [...]} 或 {stories: {12: {...}}} 这类列表，兼容多包一层 data。 */
export function findList(payload: unknown, key: string): Row[] | undefined {
  const body = asRecord(unwrapEnvelope(payload))
  for (const holder of [body, asRecord(body?.data)]) {
    const list = holder?.[key]
    if (list && typeof list === 'object') return toRows(list)
  }
  return undefined
}

/**
 * 把禅道的失败信息拼成一句话。字段校验失败时 message 是 {字段: [原因]}；
 * 批量表单的字段带行号，如 estimate[2]，要写明是第几行。
 */
export function messageText(value: unknown): string {
  const entries = typeof value === 'string' ? [['', value] as const] : Object.entries(value ?? {})
  return entries
    .flatMap(([key, item]) => {
      const row = /\[(\d+)\]$/.exec(key)?.[1]
      return (typeof item === 'string' ? [item] : toArray(item))
        .filter((text): text is string => typeof text === 'string')
        .map(text => text.replace(/<[^>]+>/g, ' ').trim())
        .filter(Boolean)
        .map(text => (row ? `第 ${row} 行：${text}` : text))
    })
    .join('；')
    .slice(0, 300)
}

/** 响应表示失败时返回原因，否则返回 undefined。 */
export function failureOf(payload: unknown): string | undefined {
  const record = asRecord(payload)
  if (!record) return undefined
  if (typeof record.error === 'string' && record.error && !record.id) return messageText(record.error)
  if (record.result === 'fail' || record.result === false || record.status === 'fail')
    return messageText(record.message) || '禅道没有说明原因'
  // 没有权限时，网页接口返回的是 200 加一个跳转地址
  if (toText(record.load).includes('user-deny')) return '当前禅道账号没有这项权限'
  return undefined
}

/**
 * 没带登录态时禅道不一定返回 401：可能是 200 加「登录已超时」，也可能直接给登录页。
 * 只认明确的登录提示。描述里恰好写了 user-login 的正常数据不能算，否则会反复重登。
 */
export function looksLoggedOut(text: string): boolean {
  const payload = parseJson(text)
  if (payload === undefined) return text.includes('user-login')
  const record = asRecord(payload)
  if (!record) return false
  if (record.result === false || record.result === 'fail')
    return /登录已超时|登录超时|重新登[录入]|请先?登[录入]|[未没]有?登录|login (?:timeout|expired)/i.test(
      messageText(record.message)
    )
  if ([record.load, record.locate, record.location].some(item => JSON.stringify(item ?? '').includes('user-login')))
    return true
  const inner = asRecord(unwrapEnvelope(payload))
  return inner !== undefined && ('keepLogin' in inner || 'verifyRand' in inner)
}
