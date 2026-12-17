import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { loadUi } from './fixtures/load-ui.mjs'

// 面板什么时候取什么数据：直接跑 PanelStore，用假的 fetch 记下请求

const ui = loadUi()
const stored = new Map()
globalThis.window = globalThis
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: key => stored.get(key) ?? null,
    setItem: (key, value) => stored.set(key, value),
    removeItem: key => stored.delete(key)
  }
})

const item = (id, extra = {}) => ({
  id,
  title: `条目 ${id}`,
  status: 'active',
  openedDate: '2026-12-01',
  deadline: '',
  estimate: 3,
  consumed: 0,
  left: 0,
  mine: true,
  parentId: 0,
  isParent: false,
  ...extra
})
const execution = (id, status = 'doing') => ({ id, name: `迭代 ${id}`, projectName: '', status, begin: '', end: '' })
const detailOf = (kind, id) => ({ item: item(id, { kind }), tasks: [], taskHours: 'ready' })

let log = []
let replies = {}
/** 还没有回复的请求，按名称放行 */
let held = new Map()
/** 中途取消的请求 */
let aborted = []
/** 让宿主记住的迭代和产品 */
let chosen = []

/** 各接口的默认回复，参数是请求内容，用例里可以换掉；值是 Error 时按失败回复。 */
const defaults = {
  status: () => ({ configured: true, loggedIn: true, baseUrl: 'http://z', account: 'demo', lastExecutionId: 5 }),
  executions: () => ({ executions: [execution(5), execution(6)] }),
  execution: ({ id }) => ({
    execution: execution(id),
    products: [{ id: 1, name: '桌面端' }],
    selected: [1]
  }),
  choose: () => ({ ok: true }),
  items: body => ({
    items: [item(body.kind === 'story' ? 101 : 201)],
    storyHours: body.kind === 'task' ? { 101: { consumed: 5, left: 1 } } : {},
    mismatches: {},
    warnings: [],
    truncated: false
  }),
  bugs: () => ({ items: [item(301)], total: 1, hasMore: false, truncated: false }),
  detail: ({ kind, id }) => detailOf(kind, id)
}

const failure = (code, message = '失败') => Object.assign(new Error(message), { code })

globalThis.fetch = async (_, { body, signal } = {}) => {
  const { method, payload } = JSON.parse(body)
  const name = method.replace('zentao.', '')
  const { kind, id, refresh, background } = payload
  const label = [name, kind, id, refresh && '重读', background && '后台'].filter(Boolean).join(' ')
  // 记住选择不影响显示，单独看
  if (name === 'choose') chosen.push(payload)
  else log.push(label)
  const gate = held.get(label)
  if (gate)
    await Promise.race([
      gate.promise,
      new Promise((_, reject) =>
        signal?.addEventListener('abort', () => {
          aborted.push(label)
          reject(new Error('aborted'))
        })
      )
    ])
  const value = (replies[name] ?? defaults[name])(payload)
  const error = value instanceof Error && { code: value.code, message: value.message }
  return { status: 200, json: async () => (error ? { ok: false, error } : { ok: true, value }) }
}

/** 让这个请求先不回复，返回放行的函数。 */
function hold(label) {
  const gate = Promise.withResolvers()
  held.set(label, gate)
  return gate.resolve
}
const settle = () => new Promise(resolve => setTimeout(resolve, 20))
/** 上次 settle 之后发出的请求 */
async function requested() {
  await settle()
  return log.splice(0)
}

async function open(view) {
  if (view) stored.set(ui.VIEW_KEY, JSON.stringify(view))
  const zentao = new ui.PanelStore()
  zentao.open(() => undefined)
  return zentao
}

beforeEach(() => {
  stored.clear()
  log = []
  replies = {}
  held = new Map()
  aborted = []
  chosen = []
})

test('stories show before anything else is asked for', async () => {
  const release = hold('items story')
  const zentao = await open()
  assert.deepEqual(await requested(), ['status', 'execution 5', 'items story'], '需求没回来之前不发别的')
  assert.deepEqual(
    zentao.executions.map(row => row.id),
    [5],
    '下拉先有正在看的迭代'
  )
  release()
  assert.deepEqual(await requested(), ['items task 后台', 'executions'])
  assert.equal(zentao.list.rows[0].consumed, 5, '任务取到后补上需求的消耗')
  assert.deepEqual(
    zentao.executions.map(row => row.id),
    [5, 6]
  )
})

test('a missing task list does not hide the stories', async () => {
  replies.items = body => (body.kind === 'task' ? failure('NETWORK') : defaults.items(body))
  const zentao = await open()
  await settle()
  const { rows, error, loading } = zentao.list
  assert.deepEqual([rows.length, rows[0].consumed, error, loading], [1, 0, '', false])
})

test('other tabs load when they are opened, and only once', async () => {
  const zentao = await open({ tab: 'bug' })
  assert.deepEqual(await requested(), ['status', 'execution 5', 'bugs', 'executions'])
  zentao.setTab('task')
  assert.deepEqual(await requested(), ['items task'])
  zentao.setTab('story')
  assert.deepEqual(await requested(), ['items story'], '任务已经有了，不再取')
  zentao.setTab('bug')
  assert.deepEqual(await requested(), [])
})

test('the summary tab loads no lists', async () => {
  const zentao = await open({ tab: 'story', summary: true })
  assert.deepEqual(await requested(), ['status'])
  zentao.setTab('story')
  assert.deepEqual(await requested(), ['execution 5', 'items story', 'items task 后台', 'executions'])
})

test('refresh re-reads the current tab and the open item only', async () => {
  const zentao = await open({ tab: 'bug' })
  await settle()
  await zentao.select('bug', 301)
  await requested()
  void zentao.refreshList()
  assert.deepEqual(await requested(), ['detail bug 301', 'bugs 重读'])
  zentao.setTab('story')
  await requested()
  void zentao.refreshList()
  assert.deepEqual(await requested(), ['detail bug 301', 'items story 重读', 'items task 重读 后台'])
  // 没读完就切走，回来补任务时仍要重读
  const release = hold('items story 重读')
  void zentao.refreshList()
  zentao.setTab('bug')
  release()
  assert.deepEqual(await requested(), ['detail bug 301', 'items story 重读'])
  zentao.setTab('story')
  assert.deepEqual(await requested(), ['items task 重读 后台'])
})

test('stories say so when the over-budget marks may be incomplete', async () => {
  replies.items = body => ({ ...defaults.items(body), truncated: body.kind === 'task' })
  const zentao = await open()
  await settle()
  assert.deepEqual([zentao.list.truncated, zentao.list.warnings.length], [false, 1])
  assert.match(zentao.list.warnings[0], /超预算/)
})

test('a closed or missing iteration falls back to the first one', async () => {
  const gone = [() => ({ ...defaults.execution({ id: 5 }), execution: execution(5, 'closed') })]
  gone.push(() => failure('NOT_FOUND'))
  for (const reply of gone) {
    replies.execution = query => (query.id === 5 ? reply() : defaults.execution(query))
    replies.executions = () => ({ executions: [execution(6)] })
    const zentao = await open({ tab: 'task' })
    assert.deepEqual(await requested(), ['status', 'execution 5', 'executions', 'execution 6', 'items task'])
    assert.equal(zentao.executionId, 6)
    assert.equal(zentao.scopeError, '')
    assert.equal(chosen.at(-1).executionId, 6)
  }
  // 没有权限和临时出错的错误码一样，列表里也没有它才换
  replies.execution = query => (query.id === 5 ? failure('HTTP_ERROR') : defaults.execution(query))
  const zentao = await open({ tab: 'task' })
  await requested()
  assert.deepEqual([zentao.executionId, zentao.scopeError], [6, ''])
})

test('a passing server error does not move the user to another iteration', async () => {
  replies.execution = () => failure('HTTP_ERROR', '禅道请求失败（HTTP 502）')
  replies.executions = () => ({ executions: [execution(9), execution(5), execution(6)] })
  const zentao = await open({ tab: 'task' })
  assert.deepEqual(await requested(), ['status', 'execution 5', 'executions'])
  const state = () => [zentao.executionId, zentao.scopeError]
  assert.deepEqual(state(), [5, '禅道请求失败（HTTP 502）'])
  // 从下拉里选的也一样，重试还是它
  await zentao.selectExecution(6)
  await zentao.retryScope()
  assert.deepEqual(state(), [6, '禅道请求失败（HTTP 502）'])
  assert.deepEqual(chosen, [], '没进去的迭代不记')
  replies.execution = defaults.execution
  await requested()
  void zentao.retryScope()
  assert.deepEqual(await requested(), ['execution 6', 'items task'])
  assert.deepEqual(state(), [6, ''])
  assert.deepEqual(chosen, [{ executionId: 6, productIds: [1] }])
})

test('retrying a reselected iteration reads it and the visible tab again', async () => {
  const zentao = await open({ tab: 'task' })
  await requested()
  replies.execution = () => failure('NETWORK', '连不上禅道')
  const release = hold('execution 5')
  void zentao.selectExecution(5)
  zentao.setTab('bug')
  release()
  assert.deepEqual(await requested(), ['execution 5'])
  assert.deepEqual([zentao.scopeError, zentao.list.ready], ['连不上禅道', false], '没读过，不能说没有')
  replies.execution = defaults.execution
  void zentao.retryScope()
  assert.deepEqual(await requested(), ['execution 5', 'bugs'])
  assert.deepEqual([zentao.scopeError, zentao.list.ready], ['', true])
})

test('the iteration list error goes away once the list is read', async () => {
  replies.executions = () => failure('NETWORK', '连不上禅道')
  const zentao = await open({ tab: 'task' })
  await requested()
  assert.match(zentao.scopeError, /迭代列表没有读到：连不上禅道/)
  void zentao.retryScope()
  assert.deepEqual(await requested(), ['executions'], '只补列表，不重读正在看的迭代')
  // 正在看的迭代不在列表里，多半已经关闭，不再标进行中
  replies.executions = () => ({ executions: [execution(6)] })
  await zentao.updateExecutions()
  assert.equal(zentao.scopeError, '')
  assert.deepEqual(
    zentao.executions.map(row => [row.id, row.status]),
    [
      [5, ''],
      [6, 'doing']
    ]
  )
})

test('a failed iteration can be retried without opening a closed one', async () => {
  replies.execution = () => failure('NETWORK', '连不上禅道')
  const zentao = await open({ tab: 'task' })
  assert.deepEqual(await requested(), ['status', 'execution 5'], '连不上时不换迭代')
  assert.equal(zentao.scopeError, '连不上禅道')
  zentao.setTab('bug')
  assert.deepEqual(await requested(), [], '出错后不自动重试')
  replies.execution = query =>
    query.id === 5
      ? { ...defaults.execution(query), execution: execution(5, 'closed') }
      : defaults.execution(query)
  replies.executions = () => failure('NETWORK', '连不上禅道')
  void zentao.retryScope()
  await requested()
  replies.executions = () => ({ executions: [execution(6)] })
  void zentao.retryScope()
  assert.deepEqual(await requested(), ['execution 5', 'executions', 'execution 6', 'bugs'])
  assert.deepEqual([zentao.executionId, zentao.scopeError], [6, ''])
})

test('switching iteration or products reloads the visible tab', async () => {
  replies.items = body => ({ ...defaults.items(body), items: [item(body.executionId * 100)] })
  const zentao = await open({ tab: 'task' })
  await requested()
  assert.deepEqual(chosen.splice(0), [{ executionId: 5, productIds: [1] }])
  const release = hold('items task')
  void zentao.setProducts([2])
  assert.deepEqual(await requested(), ['items task'])
  assert.deepEqual(chosen, [{ executionId: 5, productIds: [2] }])
  held = new Map()
  void zentao.selectExecution(6)
  assert.deepEqual(await requested(), ['execution 6', 'items task'])
  release()
  await settle()
  assert.equal(zentao.list.rows[0].id, 600, '旧迭代的任务回来得晚，不能写进新迭代')
  zentao.setTab('bug')
  assert.deepEqual(await requested(), ['bugs'])
  void zentao.setProducts([])
  assert.deepEqual(await requested(), [])
  assert.equal(zentao.list.rows.length, 0)
})

test('a story shows first and its task hours follow', async () => {
  const summary = item(201, { assignedTo: '' })
  replies.detail = query => ({
    ...detailOf('story', query.id),
    tasks: [summary],
    taskHours: 'pending'
  })
  replies.storyTasks = () => ({
    tasks: [{ ...summary, assignedTo: '张三', consumed: 4 }],
    consumed: 4,
    left: 1,
    unread: []
  })
  const zentao = await open()
  await requested()
  const release = hold('storyTasks 101')
  void zentao.select('story', 101)
  assert.deepEqual(await requested(), ['detail story 101', 'storyTasks 101'])
  assert.deepEqual([zentao.detail.taskHours, zentao.detail.item.id], ['pending', 101])
  release()
  await settle()
  const { taskHours, tasks, item: story } = zentao.detail
  assert.deepEqual([taskHours, tasks[0].assignedTo, story.consumed], ['ready', '张三', 4])
  // 重新读取同一条时，旧的工时一直显示到新的取到为止
  const again = hold('storyTasks 101')
  void zentao.reloadDetail()
  await settle()
  assert.equal(zentao.detail.taskHours, 'ready')
  again()
  await settle()
  // 工时读不到时需求照常显示
  replies.storyTasks = () => failure('NETWORK')
  await zentao.select('story', 102)
  assert.deepEqual([zentao.detail.item.id, zentao.detail.taskHours], [102, 'failed'])
  assert.deepEqual([zentao.detailError, zentao.loadingDetail], ['', false])
  // 点重试后马上变成正在读取；需求本身也没读到时不能停在这一步
  const retried = hold('detail story 102')
  void zentao.reloadDetail()
  assert.equal(zentao.detail.taskHours, 'pending')
  replies.detail = () => failure('NETWORK', '连不上禅道')
  retried()
  await settle()
  assert.deepEqual([zentao.detail.taskHours, zentao.detailError], ['failed', '连不上禅道'])
})

test('a refresh that fails does not leave the hours loading forever', async () => {
  const pending = query => ({
    ...detailOf('story', query.id),
    tasks: [item(201)],
    taskHours: 'pending'
  })
  replies.detail = pending
  const zentao = await open()
  await requested()
  hold('storyTasks 101')
  void zentao.select('story', 101)
  await requested()
  replies.detail = () => failure('HTTP_ERROR', '禅道请求失败')
  void zentao.refreshList()
  await settle()
  assert.deepEqual(aborted, ['storyTasks 101'])
  assert.deepEqual([zentao.detail.taskHours, zentao.detailError], ['failed', '禅道请求失败'])
})

test('tasks that were not read are not shown as unassigned', async () => {
  replies.detail = query => ({
    ...detailOf('story', query.id),
    tasks: [item(201), item(202), item(203)],
    taskHours: 'pending'
  })
  replies.storyTasks = () => ({ tasks: [item(201), item(202)], consumed: 1, left: 0, unread: [202] })
  const zentao = await open()
  await settle()
  await zentao.select('story', 101)
  const { taskHours, unread } = zentao.detail
  assert.deepEqual([taskHours, unread], ['partial', [202, 203]], '没有返回的也算没读到')
})

test('a parent whose sub tasks sit in another story is not counted twice', async () => {
  replies.items = body => ({
    ...defaults.items(body),
    mismatches: body.kind === 'task' ? { 201: { text: '子任务 #202 不在需求 #101 下', isParent: true } } : {}
  })
  replies.detail = query => ({
    ...detailOf('story', query.id),
    tasks: [item(201), item(203)],
    taskHours: 'pending'
  })
  const tasks = [item(201, { consumed: 2.2, left: 4 }), item(203, { consumed: 0.1, left: 1 })]
  replies.storyTasks = () => ({ tasks, consumed: 2.3, left: 5, unread: [] })
  const zentao = await open()
  const release = hold('items task 后台')
  await settle()
  await zentao.select('story', 101)
  const shown = () => {
    const { item: story, tasks: rows } = zentao.detail
    return [story.consumed, story.left, rows.map(row => row.isParent)]
  }
  assert.deepEqual(shown(), [2.3, 5, [false, false]])
  release()
  await settle()
  assert.deepEqual(shown(), [0.1, 1, [true, false]], '取到迭代的任务后改过来')
})

// ---------- 从列表新建对话 ----------

test('a new chat from the list reads the whole item without opening it', async () => {
  replies.detail = query => ({ ...detailOf(query.kind, query.id), tasks: [item(201)], taskHours: 'pending' })
  replies.storyTasks = () => ({ tasks: [item(201, { consumed: 2 })], consumed: 2, left: 1, unread: [] })
  const zentao = await open()
  await requested()
  const release = hold('storyTasks 101')
  const reading = zentao.prepare('story', 101)
  assert.deepEqual(await requested(), ['detail story 101', 'storyTasks 101'])
  assert.deepEqual(zentao.preparing, { kind: 'story', id: 101 })
  assert.equal(zentao.selected, null, '不打开详情')
  release()
  const full = await reading
  assert.deepEqual([full.item.consumed, full.taskHours], [2, 'ready'], '工时也读到了才算完整')
  assert.equal(zentao.preparing, null)

  await zentao.select('story', 101)
  await requested()
  assert.equal((await zentao.prepare('story', 101)).item.consumed, 2)
  assert.deepEqual(await requested(), [], '详情里已经有的直接用')
})

test('a new chat waits for the detail that is already being read', async () => {
  const zentao = await open()
  await requested()
  const release = hold('detail story 101')
  void zentao.select('story', 101)
  const reading = zentao.prepare('story', 101)
  assert.deepEqual(await requested(), ['detail story 101'])
  assert.deepEqual(zentao.preparing, { kind: 'story', id: 101 })
  release()
  assert.equal((await reading).item.id, 101)
  assert.deepEqual(await requested(), [], '不重复读')

  // 详情改看别的条目，原来那条没读完，新建对话自己接着读
  const other = hold('detail story 102')
  void zentao.select('story', 102)
  const second = zentao.prepare('story', 102)
  await settle()
  void zentao.select('story', 103)
  other()
  assert.equal((await second).item.id, 102)
  assert.equal(zentao.selected.id, 103)
  assert.deepEqual(await requested(), ['detail story 102', 'detail story 103', 'detail story 102'])

  // 等详情的时候不要了，详情读完也不弹
  const last = hold('detail story 101')
  void zentao.select('story', 101)
  const dropped = zentao.prepare('story', 101)
  zentao.cancelPrepare()
  last()
  assert.equal(await dropped, null)
  await settle()
  assert.equal(zentao.detail.item.id, 101, '详情照常显示')
})

test('a new chat never takes a detail whose hours are still missing', async () => {
  replies.detail = () => ({ ...detailOf('story', 101), tasks: [item(201)], taskHours: 'pending' })
  replies.storyTasks = () => ({ tasks: [item(201, { consumed: 2 })], consumed: 2, left: 1, unread: [] })
  const zentao = await open()
  await requested()
  const release = hold('storyTasks 101')
  void zentao.select('story', 101)
  await requested()
  assert.equal(zentao.detail.taskHours, 'pending')
  const reading = zentao.prepare('story', 101)
  release()
  const full = await reading
  assert.deepEqual([full.item.consumed, full.taskHours], [2, 'ready'])
  assert.deepEqual(await requested(), [], '不重复读')

  // 已经完整的详情在重新读，不用等
  const again = hold('detail story 101')
  void zentao.reloadDetail()
  const now = await Promise.race([zentao.prepare('story', 101), settle().then(() => '还在等')])
  assert.equal(now.item?.consumed, 2)
  again()
})

test('a new chat that is no longer wanted never shows up', async () => {
  replies.detail = query => ({ ...detailOf('story', query.id), taskHours: 'pending' })
  replies.storyTasks = () => ({ tasks: [], consumed: 0, left: 0, unread: [] })
  replies.logout = () => ({ configured: false })
  const go = {
    又点了别的: zentao => void zentao.prepare('story', 102),
    做了别的操作: zentao => zentao.cancelPrepare(),
    换了标签: zentao => zentao.setTab('task'),
    去看总结: zentao => zentao.showSummary(),
    换了迭代: zentao => void zentao.selectExecution(6),
    离开禅道: (_, leave) => leave(),
    退出登录: zentao => zentao.logout()
  }
  for (const [name, act] of Object.entries(go))
    for (const stage of ['detail story 101', 'storyTasks 101']) {
      stored.clear()
      const zentao = new ui.PanelStore()
      const leave = zentao.open(() => undefined)
      await settle()
      hold(stage)
      const reading = zentao.prepare('story', 101)
      await settle()
      await act(zentao, leave)
      // 没取消时会一直等着，不能把测试也卡住
      const result = await Promise.race([reading, settle().then(() => '还在等')])
      assert.equal(result, null, `${name}，停在 ${stage}`)
      assert.deepEqual(aborted.splice(0), [stage], name)
      held.clear()
      await settle()
      assert.equal(zentao.preparing, null, name)
    }
})

test('a new chat that cannot be read reports why', async () => {
  const zentao = await open()
  await requested()
  replies.detail = () => failure('HTTP_ERROR', '禅道出错')
  await assert.rejects(zentao.prepare('story', 101), /禅道出错/)
  assert.equal(zentao.preparing, null)
  assert.equal(zentao.needLogin, false)
  // 需求读到了，读工时的时候登录失效：回到登录页，不再弹窗
  replies.detail = () => ({ ...detailOf('story', 101), taskHours: 'pending' })
  replies.storyTasks = () => failure('SESSION_EXPIRED', '请重新登录')
  assert.equal(await zentao.prepare('story', 101), null)
  assert.equal(zentao.needLogin, true)
})

test('opening another item drops the one still loading', async () => {
  replies.detail = query => ({
    ...detailOf('story', query.id),
    tasks: [item(201)],
    taskHours: 'pending'
  })
  replies.storyTasks = () => ({ tasks: [item(201)], consumed: 0, left: 0, unread: [] })
  const zentao = await open()
  await requested()
  hold('detail story 101')
  void zentao.select('story', 101)
  await requested()
  void zentao.select('story', 102)
  assert.deepEqual(await requested(), ['detail story 102', 'storyTasks 102'], '101 的任务不再读')
  assert.deepEqual(aborted, ['detail story 101'], '正在读的要断开，宿主才会停下')
  assert.deepEqual([zentao.detail.item.id, zentao.detail.taskHours], [102, 'ready'])
  assert.equal(zentao.detailError, '')
})

test('a task write refreshes the visible list, the rest waits', async () => {
  const zentao = await open({ tab: 'task' })
  await settle()
  await zentao.select('task', 201)
  await requested()
  void zentao.afterWrite('task')
  assert.deepEqual(await requested(), ['detail task 201', 'items task'])
  zentao.setTab('story')
  assert.deepEqual(await requested(), ['items story'])
  void zentao.afterCreate('story', 109)
  assert.deepEqual(await requested(), ['detail story 109', 'items story', 'items task 后台'])
})

// ---------- 每页条数和搜索历史 ----------

test('the page size is chosen per tab and kept', async () => {
  const many = (from, count) => Array.from({ length: count }, (_, index) => item(from + index))
  replies.items = body => ({ ...defaults.items(body), items: many(body.kind === 'story' ? 1000 : 2000, 130) })
  const asked = []
  replies.bugs = ({ offset, limit }) => {
    asked.push([offset, limit])
    return { items: many(3000 + offset, limit), total: 900, hasMore: true, truncated: false }
  }
  const zentao = await open()
  await settle()
  const rows = () => zentao.list.rows.length
  assert.equal(rows(), 20, '默认 20 条')
  zentao.setPageSize(50)
  assert.equal(rows(), 50)
  zentao.loadMore()
  assert.equal(rows(), 100, '加载更多也按新的条数')
  zentao.setFilter('story', { range: 'all' })
  assert.equal(rows(), 50, '换了筛选回到第一页')
  zentao.loadMore()
  zentao.setPageSize(10)
  assert.equal(rows(), 10, '改小后从第一页重新显示')

  zentao.setTab('bug')
  await settle()
  assert.deepEqual(asked.splice(0), [[0, 20]], 'Bug 用自己的')
  zentao.setPageSize(100)
  await settle()
  zentao.loadMore()
  await settle()
  assert.deepEqual(asked.splice(0), [
    [0, 100],
    [100, 100]
  ])
  assert.equal(rows(), 200)
  zentao.afterWrite('bug')
  await settle()
  assert.deepEqual(asked.splice(0), [[0, 200]], '写完后保持已经展开的条数')

  const again = await open()
  await settle()
  assert.deepEqual(again.pageSizes, { story: 10, bug: 100, task: 20 }, '重启后还在')
  assert.deepEqual(asked.splice(0), [[0, 100]])
  again.setTab('story')
  await settle()
  assert.equal(again.list.rows.length, 10)
})

test('enter or a picked search does not wait for the typing to stop', async () => {
  const zentao = await open({ tab: 'bug' })
  await requested()
  zentao.searchNow()
  assert.deepEqual(await requested(), [], '没改过内容就不重新查')
  zentao.setFilter('bug', { keyword: '登录' })
  assert.deepEqual(await requested(), [], '输入时先等着')
  zentao.searchNow()
  assert.deepEqual(await requested(), ['bugs'])
  zentao.searchNow()
  assert.deepEqual(await requested(), [], '只查一次')
})

const saved = () => JSON.parse(stored.get(ui.SEARCH_KEYS.story) ?? '[]')
const searchBox = () => new ui.SearchHistory(ui.SEARCH_KEYS.story, '')

test('searches replaced without leaving the box are kept too', t => {
  t.mock.timers.enable({ apis: ['Date'] })
  const box = searchBox()
  /** 打完停下来看结果 */
  const look = (...parts) => {
    for (const part of parts) box.input(part)
    t.mock.timers.tick(1500)
  }
  look('登', '登录')
  look('登录 超', '登录 超时')
  assert.deepEqual(saved(), [], '还在往下补，不记半截的')
  look('登录 超', '登录 ', '', '导', '导出')
  assert.deepEqual(saved(), ['登录 超时'], '一个个删掉重打')
  look('报表')
  assert.deepEqual(saved(), ['导出', '登录 超时'], '选中后直接换掉')
  look('')
  assert.deepEqual(saved(), ['报表', '导出', '登录 超时'], '点「×」清空')
  box.input('打错')
  box.input('')
  assert.equal(saved().length, 3, '没停下来看的不记')
})

test('finished searches are kept on this machine and can be removed', t => {
  t.mock.timers.enable({ apis: ['Date'] })
  const box = searchBox()
  for (const part of ['登', '登录', '登录 超时']) box.input(part)
  assert.deepEqual(saved(), [], '还在输入时不记')
  box.commit()
  assert.deepEqual(saved(), ['登录 超时'])
  box.input('导出报表')
  box.commit()
  assert.deepEqual(saved(), ['导出报表', '登录 超时'], '最近用的在前')

  // 重启后还在；点开列出全部，输入时只列对得上的
  const again = searchBox()
  assert.deepEqual(again.shown, [], '没点开时不显示')
  again.expand()
  assert.deepEqual(again.shown, ['导出报表', '登录 超时'])
  again.input('超时 登')
  assert.deepEqual(again.shown, ['登录 超时'])
  again.input('登录 超时')
  assert.deepEqual(again.shown, [], '已经输完整的不用再列')

  again.pick('登录 超时')
  assert.deepEqual([again.text, again.shown], ['登录 超时', []])
  assert.deepEqual(saved(), ['登录 超时', '导出报表'], '用过的排到最前')

  // 删掉的就算还在输入框里，也不会又记回来
  again.expand()
  again.remove('登录 超时')
  assert.deepEqual(again.shown, ['导出报表'], '删完接着选')
  assert.deepEqual(saved(), ['导出报表'], '马上存下来')
  again.commit()
  t.mock.timers.tick(1500)
  again.input('')
  again.commit()
  assert.deepEqual(saved(), ['导出报表'])
})

test('the history can be opened and used while a search is still in the box', t => {
  t.mock.timers.enable({ apis: ['Date'] })
  stored.set(ui.SEARCH_KEYS.story, JSON.stringify(['导出报表', '登录 超时']))
  const box = searchBox()
  box.input('合同')
  assert.deepEqual(box.shown, [], '输入时只列对得上的')
  box.move(1)
  assert.deepEqual(box.shown, ['导出报表', '登录 超时'], '没有对得上的，按方向键列出全部')
  box.input('合同')
  t.mock.timers.tick(1500)
  box.expand()
  assert.deepEqual(box.shown, ['导出报表', '登录 超时'], '再点一下列出全部')
  box.pick('导出报表')
  assert.deepEqual(saved(), ['导出报表', '合同', '登录 超时'], '看过的词改选别的也要记下')

  // 拿来找历史的半截词不算搜过
  box.input('超时 登')
  t.mock.timers.tick(1500)
  box.pick('登录 超时')
  assert.deepEqual(saved(), ['登录 超时', '导出报表', '合同'])
})

test('arrow keys walk through the search history', () => {
  stored.set('k', JSON.stringify(['甲', '乙']))
  const box = new ui.SearchHistory('k', '')
  box.move(1)
  assert.deepEqual([box.shown.length, box.active], [2, -1], '先展开')
  const walk = [1, 1, 1, -1, -1].map(step => (box.move(step), box.active))
  assert.deepEqual(walk, [0, 1, -1, 1, 0])
  box.remove('甲')
  assert.equal(box.active, -1, '列表变了要重新选')
})

test('an expired session goes back to the login form', async () => {
  replies.items = () => failure('SESSION_EXPIRED', '请重新登录')
  const zentao = await open()
  await requested()
  assert.deepEqual([zentao.needLogin, zentao.loginHint], [true, '请重新登录'])
  replies.items = defaults.items
  replies.login = defaults.status
  await zentao.login({ baseUrl: 'http://z', account: 'demo', password: 'x' })
  assert.deepEqual(await requested(), ['login', 'execution 5', 'items story', 'items task 后台', 'executions'])
  assert.equal(zentao.needLogin, false)
})

// ---------- 切到对话再回来 ----------

test('coming back to the page keeps what was open and reads it again', async () => {
  const zentao = await open({ tab: 'bug' })
  await settle()
  await zentao.select('bug', 301)
  await requested()
  let shown = 0
  const leave = zentao.open(() => (shown += 1))
  assert.deepEqual([zentao.list.rows.length, zentao.detail.item.id], [1, 301], '旧内容先留着')
  assert.deepEqual(await requested(), ['detail bug 301', 'bugs'], '用宿主的缓存，不强制重读')
  assert.ok(shown > 0)
  leave()
  shown = 0
  zentao.refreshList()
  await settle()
  assert.equal(shown, 0, '页面关掉后不再通知')
})

test('products chosen in 0.2 are used once and handed to the host', async () => {
  stored.set('myco-zentao.products.v1', JSON.stringify({ 5: [2, 9] }))
  replies.execution = ({ id }) => ({
    ...defaults.execution({ id }),
    products: [
      { id: 1, name: '桌面端' },
      { id: 2, name: '服务端' }
    ]
  })
  const zentao = await open({ tab: 'task' })
  await settle()
  assert.deepEqual(zentao.productIds, [2], '已经没有的产品去掉')
  assert.deepEqual(chosen, [{ executionId: 5, productIds: [2] }])
  await zentao.selectExecution(5)
  assert.deepEqual(zentao.productIds, [1], '之后以宿主保存的为准')
})

test('errors of an ended session do not log the new one out', async () => {
  const zentao = await open({ tab: 'task' })
  await requested()
  const release = hold('executions')
  replies.executions = () => failure('SESSION_EXPIRED', '请重新登录')
  const late = zentao.updateExecutions()
  replies.login = defaults.status
  await zentao.login({ baseUrl: 'http://z', account: 'demo', password: 'x' })
  release()
  await late
  assert.equal(zentao.loginHint, '')
})

// ---------- 附件 ----------

test('a queued attachment waits for its turn, and stops when the user logs out', async t => {
  const links = []
  globalThis.document = {
    createElement: () => ({ click: () => undefined, remove: () => undefined }),
    body: { append: link => links.push(link) }
  }
  t.after(() => delete globalThis.document)
  const zentao = await open({ tab: 'task' })
  await settle()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const tick = async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve()
  }
  const file = { id: 14, name: 'a.xlsx', size: 1 }
  replies.fileOpen = () => ({ path: '' })
  const saving = zentao.saveFile(file)
  await tick()
  assert.equal(zentao.saves.get(14).busy, true)
  assert.match(zentao.saves.get(14).text, /前面的附件/)
  replies.fileOpen = () => ({ path: '/myco-zentao/file/abc' })
  t.mock.timers.tick(1000)
  await saving
  assert.deepEqual([links.length, links[0].href, links[0].download], [1, '/myco-zentao/file/abc', 'a.xlsx'])
  assert.deepEqual(zentao.saves.get(14), { busy: false, failed: false, text: '已开始下载' })

  replies.fileOpen = () => ({ path: '' })
  replies.logout = () => ({ ...defaults.status(), configured: false })
  const dropped = zentao.saveFile(file)
  await tick()
  await zentao.logout()
  t.mock.timers.tick(1000)
  await dropped
  assert.deepEqual([links.length, zentao.saves.size], [1, 0])
})

// ---------- 周报 ----------

const facts = { tasks: [{ id: 1 }], bugs: [], warnings: [], missing: [], hours: 1, logCount: 1 }
const written = text => ({ text, written: true, warnings: [] })

test('the weekly report keeps going while the page is closed and is kept per period', async () => {
  replies.weekly = () => facts
  replies.weeklyWrite = () => written('本周周报')
  const zentao = await open({ summary: true })
  await requested()
  const { weekly } = zentao
  weekly.sync()
  const leave = zentao.open(() => undefined)
  const release = hold('weeklyWrite')
  const working = weekly.generate()
  await settle()
  assert.equal(weekly.step, 'write')
  leave()
  release()
  await working
  assert.deepEqual([weekly.step, weekly.draft.text], ['', '本周周报'])
  weekly.setText('改过的')
  weekly.setPeriod('last')
  assert.equal(weekly.draft, null)
  weekly.setPeriod('this')
  assert.equal(weekly.draft.text, '改过的', '切换周期后改过的内容还在')
})

test('a failed rewrite keeps the edited report', async () => {
  replies.weekly = () => facts
  replies.weeklyWrite = () => written('第一版')
  const { weekly } = await open({ summary: true })
  await settle()
  weekly.sync()
  await weekly.generate()
  weekly.setText('改过的')
  replies.weeklyWrite = () => ({ text: '日报原文', written: false, warnings: ['模型没有启动'] })
  await weekly.generate()
  assert.equal(weekly.draft.text, '改过的')
  assert.match(weekly.error, /保留了原来的内容。模型没有启动/)
  replies.weekly = () => ({ ...facts, tasks: [] })
  await weekly.generate()
  assert.match(weekly.error, /没有你的日报/)
  assert.equal(weekly.draft.text, '改过的')
})

test('logging out stops the report and removes every draft', async () => {
  replies.weekly = () => facts
  replies.weeklyWrite = () => written('周报')
  replies.logout = () => ({ ...defaults.status(), configured: false })
  const zentao = await open({ summary: true })
  await settle()
  const { weekly } = zentao
  weekly.sync()
  await weekly.generate()
  assert.ok(stored.get(ui.WEEKLY_KEY))
  hold('weeklyWrite')
  const working = weekly.generate()
  await settle()
  await zentao.logout()
  await working
  assert.deepEqual(aborted, ['weeklyWrite'], '宿主才会停下')
  assert.deepEqual([stored.has(ui.WEEKLY_KEY), weekly.draft, weekly.step, weekly.error], [false, null, '', ''])
})
