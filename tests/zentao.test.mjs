import { after, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { makePng, person, startFakeZentao } from './fixtures/fake-zentao.mjs'
import { loadUi } from './fixtures/load-ui.mjs'

// 配置写到临时目录，不能碰开发者自己的登录态
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'myco-zentao-'))
process.env.DSH_HOME = home
for (const name of ['ZENTAO_BASE_URL', 'ZENTAO_ACCOUNT', 'ZENTAO_PASSWORD']) delete process.env[name]

const { ZentaoService, checkBug, checkStory, checkTasks, checkUploads, checkWorkhours } =
  await import('../dist/service.js')
const { normalizeBaseUrl, readConfig, zentaoConfigPath } = await import('../dist/config.js')
const { httpRequest } = await import('../dist/http.js')
const { htmlToText, joinParts, resolveImageUrl, richParts, safeImageUrl } = await import('../dist/images.js')
const { installRpc } = await import('../dist/rpc.js')
const { contentDisposition, Downloads } = await import('../dist/downloads.js')
const { AgentQueries } = await import('../dist/agent-queries.js')
const { createTools } = await import('../dist/tools.js')

assert.ok(zentaoConfigPath().startsWith(home))

const open = []
async function fakeZentao(options) {
  const fake = await startFakeZentao(options)
  open.push(fake)
  return fake
}
const credentials = fake => ({ baseUrl: fake.baseUrl, account: 'demo', password: 'demo-pass' })
async function loggedIn(options) {
  const fake = await fakeZentao(options)
  const service = new ZentaoService()
  await service.ready()
  await service.login(credentials(fake))
  return { fake, service }
}
/** 迭代 5 的需求或任务 */
const itemsOf = (service, kind, productIds = [1], options = {}) =>
  service.items({ kind, executionId: 5, productIds, ...options })
const textOf = parts => parts.map(part => part.text).join('\n')
const imagesOf = parts => parts.flatMap(part => part.images)
const bugQuery = { productIds: [1, 2], status: 'all', openedAfter: '', mine: false, offset: 0, limit: 20 }

beforeEach(async () => {
  // 先等上一个用例排队中的写入落盘，再清空
  await readConfig()
  fs.rmSync(path.join(home, 'myco-zentao'), { recursive: true, force: true })
})
after(async () => {
  await Promise.all(open.map(fake => fake.close()))
  fs.rmSync(home, { recursive: true, force: true })
})

// ---------- 登录与配置 ----------

test('base url keeps the sub path and rejects other schemes', () => {
  assert.equal(normalizeBaseUrl(' http://host:81/zentao/ '), 'http://host:81/zentao')
  assert.equal(normalizeBaseUrl('http://host:81/zentao/my.html?a=1'), 'http://host:81/zentao')
  assert.equal(normalizeBaseUrl('https://host'), 'https://host')
  for (const bad of ['', 'host/zentao', 'ftp://host', 'javascript:alert(1)'])
    assert.throws(() => normalizeBaseUrl(bad), /禅道地址/)
})

test('token login saves the config and logout removes it', async () => {
  const { fake, service } = await loggedIn()
  assert.deepEqual(fake.paths('login'), [], '有 REST 登录接口时不走网页登录')
  const saved = await readConfig()
  assert.equal(saved.account, 'demo')
  assert.equal(saved.token, 'token-1')
  await service.executions()
  assert.equal(fake.last('/executions').headers.token, 'token-1')
  await service.logout()
  assert.equal(fs.existsSync(zentaoConfigPath()), false)
  assert.equal(service.status().configured, false)
  await assert.rejects(service.executions(), { code: 'NOT_CONFIGURED' })
})

test('web login is used when the token api is missing', async () => {
  const { fake, service } = await loggedIn({ tokenApi: false })
  assert.equal((await service.executions()).length, 2)
  assert.match(fake.last('/executions').headers.cookie, /zentaosid=web-/)
  const restarted = new ZentaoService()
  await restarted.ready()
  fake.requests.length = 0
  await restarted.executions()
  assert.deepEqual(fake.paths('login'), [], '重启后沿用网页会话')
})

const configFile = () => JSON.parse(fs.readFileSync(zentaoConfigPath(), 'utf8'))
function writeConfigFile(config) {
  fs.mkdirSync(path.dirname(zentaoConfigPath()), { recursive: true })
  fs.writeFileSync(zentaoConfigPath(), JSON.stringify(config))
}

test('config saved by 0.2 keeps the login and the last iteration', async () => {
  const fake = await fakeZentao()
  fake.tokens.add('old-token')
  writeConfigFile({
    version: 1,
    ...credentials(fake),
    alias: 'default',
    token: 'old-token',
    tokenFetchedAt: 1,
    cookies: {},
    lastProductId: 2,
    lastIterationId: 5
  })
  const service = new ZentaoService()
  await service.ready()
  assert.equal(service.status().lastExecutionId, 5)
  assert.deepEqual((await service.execution(5)).selected, [1, 2], '旧的 lastProductId 不是用户的选择')
  assert.deepEqual(fake.paths('/tokens'), [], '不用重新登录')
  await service.choose(6, [3])
  await readConfig()
  const saved = configFile()
  assert.equal(saved.lastExecutionId, 6)
  assert.deepEqual(saved.productsByExecution, { 6: [3] })
  for (const key of ['lastIterationId', 'lastProductId', 'tokenFetchedAt', 'alias']) assert.ok(!(key in saved), key)
})

test('environment variables only seed the first config', async () => {
  const fake = await fakeZentao()
  const env = { ZENTAO_BASE_URL: fake.baseUrl + '/', ZENTAO_ACCOUNT: 'demo', ZENTAO_PASSWORD: 'demo-pass' }
  Object.assign(process.env, env)
  try {
    const service = new ZentaoService()
    await service.ready()
    assert.deepEqual([service.status().baseUrl, service.status().account], [fake.baseUrl, 'demo'])
    assert.equal((await service.executions()).length, 2, '首次请求时自动登录')
    await readConfig()
    assert.equal(configFile().password, 'demo-pass')
    process.env.ZENTAO_ACCOUNT = 'someone'
    const restarted = new ZentaoService()
    await restarted.ready()
    assert.equal(restarted.status().account, 'demo', '已有配置时不再看环境变量')
  } finally {
    for (const name of Object.keys(env)) delete process.env[name]
  }
})

test('rejected login reports the reason and keeps the old config', async () => {
  const { fake, service } = await loggedIn()
  const before = await readConfig()
  await assert.rejects(service.login({ ...credentials(fake), password: 'wrong' }), error => {
    assert.equal(error.code, 'LOGIN_REJECTED')
    assert.match(error.message, /用户名或密码/)
    return true
  })
  assert.deepEqual(await readConfig(), before)
  assert.equal(service.status().loggedIn, true)
})

test('invalid address never sends a login request', async () => {
  const fake = await fakeZentao()
  const service = new ZentaoService()
  await assert.rejects(service.login({ ...credentials(fake), baseUrl: fake.baseUrl.slice(7) }), { code: 'INVALID' })
  assert.equal(fake.requests.length, 0)
})

test('restart uses the saved token on the first request', async () => {
  const { fake } = await loggedIn()
  fake.requests.length = 0
  const restarted = new ZentaoService()
  await restarted.ready()
  await restarted.executions()
  assert.equal(fake.requests.length, 1)
  assert.equal(fake.requests[0].headers.token, 'token-1')
})

for (const expiredAs of ['status', 'body'])
  test(`expired session signs in once and retries (${expiredAs})`, async () => {
    const { fake, service } = await loggedIn({ expiredAs })
    fake.expire()
    fake.requests.length = 0
    const [executions, scope] = await Promise.all([service.executions(), service.execution(5)])
    assert.equal(executions.length, 2)
    assert.equal(scope.products.length, 2)
    assert.equal(fake.paths('/tokens').length, 1, '并发请求共用一次重登')
    assert.equal((await readConfig()).token, 'token-2')
  })

test('a refused web login does not end the REST session', async () => {
  const { fake, service } = await loggedIn({ webRefusal: '验证码不正确' })
  const read = await service.storyTasks(101)
  assert.deepEqual([read.consumed, read.left, read.unread], [5, 7, []], '退回逐条读')
  await assert.rejects(service.image(fake.baseUrl + '/file-read-12.png'), {
    code: 'HTTP_ERROR',
    message: /验证码不正确/
  })
  assert.equal(fake.paths('POST /user-login').length, 1, '被拒后不再重试')
  assert.equal(service.status().loggedIn, true)
  fake.expire()
  assert.equal((await service.executions()).length, 2, 'REST 过期后照常重登')
})

test('changed password asks for a new login and stops retrying', async () => {
  const { fake, service } = await loggedIn()
  fake.expire()
  fake.password = 'changed'
  fake.requests.length = 0
  await assert.rejects(service.executions(), { code: 'SESSION_EXPIRED' })
  await assert.rejects(service.executions(), { code: 'SESSION_EXPIRED' })
  assert.equal(fake.paths('/tokens').length, 1, '旧密码被拒后不再重试，避免锁定账号')
  assert.equal(service.status().loggedIn, false)
  assert.equal(service.status().account, 'demo')
})

test('content that mentions user-login is not treated as an expired session', async () => {
  const { fake, service } = await loggedIn()
  fake.bugs[0].steps = '<p>访问 /zentao/user-login.html 报错</p>'
  assert.match(textOf((await service.detail('bug', 301)).steps), /user-login/)
  assert.equal(fake.paths('/tokens').length, 1)
})

// ---------- 本机接口 ----------

async function startRoute() {
  const service = new ZentaoService()
  let route
  const webServer = {
    register(options) {
      route = options
      return () => (route = undefined)
    }
  }
  const logs = []
  const log = Object.fromEntries(['info', 'warn', 'error'].map(level => [level, text => logs.push(text)]))
  const dispose = installRpc({ webServer }, { service, log })
  assert.deepEqual([route.kind, route.path, route.auth], ['prefix', '/myco-zentao', 'anonymous'])
  const server = http.createServer((req, res) => route.handler(req, res))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  // fetch 不允许改 Host 和 Sec-Fetch-*，所以用底层请求。until 返回 true 时中途断开连接
  const request = (name, { method = 'GET', body, headers = {}, until } = {}) =>
    new Promise((resolve, reject) => {
      const payload = body === undefined || typeof body === 'string' ? body : JSON.stringify(body)
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          path: '/myco-zentao/' + name,
          method,
          headers: { ...(payload && { 'Content-Type': 'application/json' }), ...headers }
        },
        async res => {
          try {
            const chunks = []
            for await (const chunk of res) chunks.push(chunk)
            const bytes = Buffer.concat(chunks)
            const isJson = String(res.headers['content-type']).includes('json')
            const data = isJson ? JSON.parse(bytes) : undefined
            resolve({ status: res.statusCode, headers: res.headers, bytes, data })
          } catch (err) {
            reject(err)
          }
        }
      )
      req.on('error', reject)
      req.end(payload)
      const timer = until && setInterval(() => until() && (clearInterval(timer), req.destroy()), 1)
    })
  /** 调用面板接口；失败时 error 里有错误码和原因 */
  const call = async (method, payload = {}, { headers, upload, until } = {}) => {
    const body = { method: 'zentao.' + method, payload }
    const res = await request(upload ? 'rpc/upload' : 'rpc', { method: 'POST', body, headers, until })
    return { ...res, value: res.data?.value, error: res.data?.error }
  }
  open.push({ close: () => new Promise(resolve => (dispose(), server.close(resolve), server.closeAllConnections())) })
  return { call, request, port, logs }
}

test('panel endpoints reject other origins without touching zentao', async () => {
  const fake = await fakeZentao()
  const { call, request, port } = await startRoute()
  const login = await call('login', credentials(fake))
  assert.equal(login.data.ok, true)
  assert.equal((await call('status', {}, { headers: { 'Sec-Fetch-Site': 'same-origin' } })).status, 200)
  assert.equal((await call('status', {}, { headers: { Origin: `http://127.0.0.1:${port}` } })).status, 200)
  const { value: file } = await call('fileOpen', { id: 14, name: 'a.xlsx' })
  fake.requests.length = 0
  const blocked = [
    { Origin: 'http://evil.example' },
    { Origin: 'http://127.0.0.1:3100' },
    { Origin: 'null' },
    { 'Sec-Fetch-Site': 'cross-site' },
    { 'Sec-Fetch-Site': 'same-site' },
    { Host: 'evil.example' },
    { Host: `127.0.0.1.evil.example:${port}` }
  ]
  for (const headers of blocked) {
    const label = JSON.stringify(headers)
    assert.equal((await call('executions', {}, { headers })).status, 403, label)
    const image = 'image?url=' + encodeURIComponent(fake.baseUrl + '/file-read-11.png')
    assert.equal((await request(image, { headers })).status, 403, label)
    assert.equal((await request(file.path.slice('/myco-zentao/'.length), { headers })).status, 403, label)
    assert.equal((await call('bugComment', { id: 301, comment: 'x' }, { headers })).status, 403, label)
  }
  assert.equal(fake.requests.length, 0)
  const body = '{"method":"zentao.bugComment","payload":{"id":301,"comment":"x"}}'
  const plain = { method: 'POST', body, headers: { 'Content-Type': 'text/plain' } }
  assert.equal((await request('rpc', plain)).status, 415)
  assert.equal((await request('rpc')).status, 404, '写接口不接受 GET')
  for (const name of ['nothing', 'constructor', '__proto__']) assert.equal((await call(name)).status, 404, name)
  assert.equal(fake.requests.length, 0)
})

test('responses and logs never contain the password, token or cookie', async () => {
  const fake = await fakeZentao({ tokenApi: false })
  const { call, request, logs } = await startRoute()
  const login = await call('login', credentials(fake))
  const status = await call('status')
  assert.deepEqual(Object.keys(status.value).sort(), [
    'account',
    'baseUrl',
    'configured',
    'lastExecutionId',
    'loggedIn'
  ])
  const broken = await request('rpc', { method: 'POST', body: '{"method":"zentao.login","password":"demo-pass"' })
  assert.equal(broken.status, 400)
  const wrong = await call('login', { ...credentials(fake), password: 'secret-wrong' })
  assert.equal(wrong.error.code, 'LOGIN_REJECTED')
  for (const res of [login, status, broken, wrong])
    assert.doesNotMatch(String(res.bytes), /demo-pass|secret-wrong|web-\d/)
  assert.ok(logs.length)
  assert.doesNotMatch(logs.join('\n'), /demo-pass|secret-wrong|web-\d/)
})

test('a lost session is told apart from other failures', async () => {
  const fake = await fakeZentao()
  const { call } = await startRoute()
  assert.equal((await call('executions')).error.code, 'NOT_CONFIGURED')
  await call('login', credentials(fake))
  assert.equal((await call('detail', { kind: 'bug', id: 99999 })).error.code, 'NOT_FOUND')
  assert.equal((await call('detail', { kind: 'case', id: 1 })).status, 400)
  fake.expire()
  fake.password = 'changed'
  const lost = await call('executions', { refresh: true })
  assert.deepEqual([lost.status, lost.data.ok, lost.error.code], [200, false, 'SESSION_EXPIRED'])
})

test('the iteration and its products are remembered', async () => {
  const fake = await fakeZentao()
  const { call } = await startRoute()
  await call('login', credentials(fake))
  assert.deepEqual((await call('execution', { id: 5 })).value.selected, [1, 2], '没有记录时默认全选')
  await call('choose', { executionId: 5, productIds: [2] })
  await call('choose', { executionId: 6, productIds: [3] })
  assert.equal((await call('status')).value.lastExecutionId, 6)
  assert.deepEqual((await call('execution', { id: 5 })).value.selected, [2])
  const restarted = new ZentaoService()
  await restarted.ready()
  assert.equal(restarted.status().lastExecutionId, 6)
  assert.deepEqual((await restarted.execution(6)).selected, [3], '重启后仍然记得')
  // 5 的迭代信息要重新读，这期间又选了 6，晚到的不能盖掉
  await Promise.all([restarted.choose(5, [1]), restarted.choose(6, [3])])
  assert.equal(restarted.status().lastExecutionId, 6)
})

// ---------- 列表 ----------

test('iterations in progress come first and closed ones are left out', async () => {
  const { service } = await loggedIn()
  assert.deepEqual(
    (await service.executions()).map(item => item.id),
    [5, 6],
    '8 已关闭，不能出现在下拉里'
  )
  const { execution, products } = await service.execution(6)
  assert.equal(execution.projectName, '示例项目')
  assert.deepEqual(products, [{ id: 3, name: '控制面' }], '产品以字典形式返回时也能识别')
})

test('items are filtered by product and sub tasks are flattened', async () => {
  const { service } = await loggedIn()
  const all = await itemsOf(service, 'task', [1, 2])
  assert.equal(all.items.length, 33)
  assert.equal(new Set(all.items.map(item => item.id)).size, 33)
  assert.equal(all.truncated, false)
  const stories = (await itemsOf(service, 'story', [1, 2])).items
  assert.equal(stories.find(item => item.id === 102).title, '网页端 List<T> 展示错位')
  const first = await itemsOf(service, 'task')
  assert.deepEqual(
    first.items.map(item => item.id).sort(),
    [201, 202, 203, 205, 206, 207, 208],
    '子任务要摊平（含多层），没有归属产品的任务一直显示'
  )
  assert.equal(first.items.find(item => item.id === 205).deadline, '')
  const dates = all.items.map(item => item.openedDate)
  assert.deepEqual(dates, dates.toSorted().reverse())
  assert.deepEqual((await itemsOf(service, 'task', [])).items, [])
})

test('each list only asks for its own data', async () => {
  const fake = await fakeZentao({ maxPage: 7 })
  const { call } = await startRoute()
  await call('login', credentials(fake))
  const items = body => call('items', { executionId: 5, productIds: [1], ...body })
  await items({ kind: 'story' })
  assert.equal(fake.paths('/executions/5/tasks').length, 0, '取需求时不读任务')
  // 后台加载一次只取一页，用户点开条目时最多排在一个请求后面
  let running = 0
  let most = 0
  const { fetch } = globalThis
  globalThis.fetch = async (...args) => {
    most = Math.max(most, ++running)
    return fetch(...args).finally(() => running--)
  }
  try {
    await items({ kind: 'task', background: true })
    assert.equal(most, 1)
    const pages = fake.paths('/executions/5/tasks').length
    await items({ kind: 'task' })
    assert.equal(fake.paths('/executions/5/tasks').length, pages, '5 分钟内用缓存')
    await items({ kind: 'task', refresh: true })
    assert.equal(fake.paths('/executions/5/tasks').length, pages * 2, '刷新时重新读')
    assert.ok(most > 1)
  } finally {
    globalThis.fetch = fetch
  }
})

test('tasks know their parent, old and new zentao styles alike', async () => {
  const { service } = await loggedIn()
  const tasks = (await itemsOf(service, 'task')).items
  const shape = id => {
    const { parentId, isParent } = tasks.find(item => item.id === id)
    return { parentId, isParent }
  }
  assert.deepEqual(shape(201), { parentId: 0, isParent: true }, '旧版：parent 为 -1')
  assert.deepEqual(shape(202), { parentId: 201, isParent: false })
  assert.deepEqual(shape(206), { parentId: 0, isParent: true }, '新版：isParent 标记')
  assert.deepEqual(shape(207), { parentId: 206, isParent: true }, '中间一层既是子任务也是父任务')
  assert.deepEqual(shape(208), { parentId: 207, isParent: false })
  assert.deepEqual(shape(205), { parentId: 0, isParent: false })
})

test('parent task details list their direct sub tasks', async () => {
  const { fake, service } = await loggedIn()
  // 详情里没带 children 时，从迭代的任务列表里找
  const parent = await service.detail('task', 201)
  assert.equal(parent.item.isParent, true)
  assert.deepEqual(
    parent.tasks.map(item => item.id),
    [202, 203]
  )
  assert.deepEqual(
    (await service.detail('task', 206)).tasks.map(item => item.id),
    [207],
    '只列直接子任务'
  )
  assert.deepEqual((await service.detail('task', 208)).tasks, [])
  // 详情里带了 children 就直接用
  const row = fake.tasks.find(item => item.id === 207)
  row.children = [{ ...fake.tasks.find(item => item.id === 208), name: '详情里带的子任务' }]
  try {
    const middle = await service.detail('task', 207)
    assert.deepEqual(
      middle.tasks.map(item => item.title),
      ['详情里带的子任务']
    )
  } finally {
    delete row.children
  }
})

test('paging collects every page even when zentao caps the page size', async () => {
  const { fake, service } = await loggedIn({ maxPage: 7 })
  const page = await service.bugs({ ...bugQuery, limit: 200 })
  assert.equal(page.total, 45)
  assert.equal(new Set(page.items.map(item => item.id)).size, 45)
  assert.equal(page.truncated, false)
  assert.ok(fake.paths('/bugs?product=2').length >= 6)
})

test('a list that was expanded a lot comes back whole after a write', async () => {
  const fake = await fakeZentao()
  const row = fake.bugs[0]
  for (let index = 0; index < 1400; index += 1) fake.bugs.push({ ...row, id: 9000 + index, product: 1 + (index % 2) })
  const { call } = await startRoute()
  await call('login', credentials(fake))
  const bugs = async limit => (await call('bugs', { productIds: [1, 2], status: 'all', limit })).value.items.length
  assert.equal(await bugs(1300), 1300, '两个产品加起来可以超过一个产品的读取上限')
  for (const limit of [-5, 0, 'x']) assert.ok((await bugs(limit)) <= 20, String(limit))
})

test('bugs are filtered and paged locally', async () => {
  const { service } = await loggedIn()
  const first = await service.bugs({ ...bugQuery, status: 'active' })
  assert.equal(first.total, 43)
  assert.equal(first.items.length, 20)
  assert.equal(first.hasMore, true)
  const last = await service.bugs({ ...bugQuery, status: 'active', offset: 40 })
  assert.equal(last.items.length, 3)
  assert.equal(last.hasMore, false)
  assert.equal((await service.bugs({ ...bugQuery, status: 'unclosed' })).total, 44)
  assert.equal((await service.bugs({ ...bugQuery, productIds: [1], status: 'active', mine: true })).total, 2)
  const today = new Date().toISOString().slice(0, 10)
  const recent = await service.bugs({ ...bugQuery, openedAfter: today })
  assert.ok(recent.total > 0 && recent.total < 45)
})

test('bugs are searched by title or id before paging', async () => {
  const { fake, service } = await loggedIn()
  const search = async (keyword, patch) => service.bugs({ ...bugQuery, keyword, ...patch })
  const ids = page => page.items.map(item => item.id).sort()
  assert.deepEqual(ids(await search('登录')), [301])
  assert.deepEqual(ids(await search('#303')), [303])
  assert.deepEqual(ids(await search('  网页端   BUG 12 ')), [321], '多个词都要有，不分大小写和先后')
  assert.equal((await search('网页端', { offset: 20 })).items.length, 20)
  assert.equal((await search('网页端')).total, 40, '总数按搜索后的算')
  assert.equal((await search('')).total, 45)
  assert.deepEqual(ids(await search('已关闭', { status: 'active' })), [], '和其他筛选同时生效')
  assert.equal((await search('不存在的内容')).total, 0)
  assert.equal(fake.paths('/v1/bugs?').length, 2, '换关键字用已经读到的数据，每个产品只问过禅道一次')
})

test('bugs are searched by their own keywords field', async () => {
  const { fake, service } = await loggedIn()
  const search = async (keywordField, patch) => {
    const page = await service.bugs({ ...bugQuery, keywordField, ...patch })
    return page.items.map(item => item.id).sort()
  }
  assert.deepEqual(await search('工作台'), [301, 303])
  assert.deepEqual(await search(' 回归  工作台 '), [303], '多个词都要有，不分先后')
  assert.deepEqual(await search('login&sso'), [301], '不分大小写，实体先还原')
  assert.deepEqual(await search('登录'), [], '标题里有、关键词里没有的不算')
  assert.deepEqual(await search('301'), [], '编号也不算')
  assert.deepEqual(await search('', { keyword: '工作台' }), [], '标题搜索也不看关键词字段')
  assert.deepEqual(await search('工作台', { keyword: '登录' }), [301], '两个搜索框同时生效')
  assert.deepEqual(await search('工作台', { status: 'resolved' }), [303], '和其他筛选同时生效')
  fake.bugs.forEach(bug => delete bug.keywords)
  assert.deepEqual(await search('工作台', { refresh: true }), [], '没有这个字段时当作没填')
  assert.equal((await service.bugs({ ...bugQuery, keywordField: ' ' })).total, 45)
})

test('the keyword reaches the host through the route', async () => {
  const fake = await fakeZentao()
  const { call } = await startRoute()
  await call('login', credentials(fake))
  const query = { productIds: [1, 2], status: 'all' }
  const { value } = await call('bugs', { ...query, keyword: '登录 #301' })
  assert.deepEqual([value.total, value.items[0].id], [1, 301])
  const byField = (await call('bugs', { ...query, keywordField: '回归' })).value
  assert.deepEqual([byField.total, byField.items[0].id], [1, 303])
  assert.equal((await call('bugs', { ...query, productIds: ['x'] })).status, 400)
})

test('scan limit is reported as truncated', async () => {
  const { fake, service } = await loggedIn()
  const sample = fake.bugs[0]
  fake.bugs = Array.from({ length: 1100 }, (_, index) => ({ ...sample, id: 1000 + index }))
  const page = await service.bugs({ ...bugQuery, productIds: [1] })
  assert.equal(page.total, 1000)
  assert.equal(page.truncated, true)
})

test('missing list api falls back to web data with a notice', async () => {
  const { fake, service } = await loggedIn({ listApi: false })
  const stories = await itemsOf(service, 'story', [1, 2])
  const tasks = await itemsOf(service, 'task', [1, 2])
  assert.deepEqual([stories.items.length, tasks.items.length], [3, 4])
  assert.match(stories.warnings.join(), /迭代需求接口不可用，已改用网页数据/)
  assert.match(tasks.warnings.join(), /迭代任务接口不可用，已改用网页数据/)
  assert.equal(tasks.truncated, true, '网页只给了一部分时要说明')
  assert.equal(fake.paths('POST /user-login').length, 1)
})

test('expired session is an error, not an empty list', async () => {
  const { fake, service } = await loggedIn({ expiredAs: 'body' })
  await service.execution(5)
  fake.expire()
  fake.password = 'changed'
  await assert.rejects(itemsOf(service, 'task'), { code: 'SESSION_EXPIRED' })
  await assert.rejects(service.bugs(bugQuery), { code: 'SESSION_EXPIRED' })
})

// ---------- 详情与截图 ----------

const byId = tasks => tasks.toSorted((a, b) => a.id - b.id)

test('a story opens with one request, its tasks come with a second', async () => {
  const { fake, service } = await loggedIn()
  fake.requests.length = 0
  const detail = await service.detail('story', 101)
  assert.deepEqual(fake.paths(''), ['GET /api.php/v1/stories/101'], '不能为任务多发请求')
  assert.deepEqual(
    detail.tasks.map(item => [item.id, item.statusName]),
    [
      [201, '进行中'],
      [202, '已完成'],
      [203, '进行中']
    ]
  )
  assert.equal(detail.taskHours, 'pending')
  const read = await service.storyTasks(101)
  assert.deepEqual([read.consumed, read.left, read.unread], [5, 7, []], '只算叶子任务')
  assert.equal(fake.paths('/story-tasks-101').length, 1)
  assert.equal(fake.paths('/v1/tasks/').length, 0, '不再逐条读任务')
  assert.deepEqual(
    byId(read.tasks).map(item => [item.id, item.parentId, item.isParent, item.assignedTo, item.consumed]),
    [
      [201, 0, true, '演示账号', 5],
      [202, 201, false, '演示账号', 4],
      [203, 201, false, '演示账号', 1]
    ]
  )
  const full = ui.withStoryTasks(detail, read)
  assert.deepEqual(
    [full.item.consumed, full.item.left, full.taskHours, full.tasks.map(item => item.id)],
    [5, 7, 'ready', [201, 202, 203]]
  )
  assert.equal((await service.detail('story', 103)).taskHours, 'ready', '没有任务的不用再取')
  assert.equal((await service.detail('task', 201)).taskHours, 'ready')
  assert.deepEqual(
    detail.desc.map(part => part.text),
    ['作为成员，我想在桌面里看需求 & 处理 Bug。\n- 登录\n- 列表\n\n验收标准：\n能登录、能看列表']
  )
})

test('tasks are read one by one when the story page is unusable', async () => {
  const { fake, service } = await loggedIn()
  for (const storyTasks of [false, 'noHours', 'denied']) {
    fake.storyTasks = storyTasks
    fake.requests.length = 0
    const read = await service.storyTasks(101)
    assert.deepEqual([read.consumed, read.left, read.unread, read.tasks.length], [5, 7, [], 3])
    assert.equal(fake.paths('/v1/tasks/').length, 3)
  }
  // 有一条读不到时要说明是哪条，一条都读不到就是失败
  fake.emptyDetails = { 'tasks/202': 403 }
  const partial = await service.storyTasks(101)
  assert.deepEqual([partial.consumed, partial.unread], [1, [202]])
  fake.emptyDetails = { 'tasks/201': 403, 'tasks/202': 403, 'tasks/203': 403 }
  await assert.rejects(service.storyTasks(101), { code: 'HTTP_ERROR' })
  fake.emptyDetails = {}
  // 太多时只读前 50 条；界面切走后剩下的不再读
  const sample = fake.tasks.find(item => item.id === 202)
  fake.tasks.push(...Array.from({ length: 60 }, (_, index) => ({ ...sample, id: 600 + index, parent: 0 })))
  fake.requests.length = 0
  assert.equal((await service.storyTasks(101)).unread.length, 13)
  assert.equal(fake.paths('/v1/tasks/').length, 50)
  fake.requests.length = 0
  await assert.rejects(service.storyTasks(101, AbortSignal.abort()), { name: 'AbortError' })
  assert.equal(fake.paths('/v1/tasks/').length, 0)
  // 读到一半登录失效，后面的不用再试，也不能当成只缺几条
  const timer = setInterval(() => {
    if (!fake.paths('/v1/tasks/').length) return
    clearInterval(timer)
    fake.expire()
    fake.password = 'changed'
  }, 1)
  await assert.rejects(service.storyTasks(101), { code: 'SESSION_EXPIRED' })
  assert.ok(fake.paths('/v1/tasks/').length < 50)
})

test('leaving a story stops reading its tasks', async () => {
  const fake = await fakeZentao({ storyTasks: false })
  const { call } = await startRoute()
  await call('login', credentials(fake))
  assert.equal((await call('storyTasks', { id: 101 })).value.consumed, 5)
  assert.equal((await call('storyTasks', { id: 'abc' })).error.code, 'INVALID')
  assert.equal((await call('storyTasks', { id: 101 }, { headers: { Origin: 'http://a.b' } })).status, 403)
  assert.equal((await call('items', { kind: 'bug', executionId: 5 })).status, 400)
  const sample = fake.tasks.find(item => item.id === 202)
  fake.tasks.push(...Array.from({ length: 40 }, (_, index) => ({ ...sample, id: 600 + index, parent: 0 })))
  fake.requests.length = 0
  const leaving = call('storyTasks', { id: 101 }, { until: () => fake.paths('/v1/tasks/').length > 0 })
  await assert.rejects(leaving)
  await new Promise(resolve => setTimeout(resolve, 200))
  assert.ok(fake.paths('/v1/tasks/').length < 40, '断开后不再往下读')
})

/** 27 条动态，顺序打乱：编号越大日期越早；30 与 1 同一时间；31 用另一种日期格式，时间最晚。 */
async function manyActions() {
  const { fake, service } = await loggedIn()
  const action = (id, date) => ({
    id,
    actor: { account: 'li', realname: '李四' },
    date,
    desc: `动态 ${id}`,
    comment: ''
  })
  const pad = value => String(value).padStart(2, '0')
  fake.bugs[0].actions = [
    action(31, '2026-11-28T02:30:00Z'),
    ...Array.from({ length: 25 }, (_, index) => action(index + 1, `2026-11-${pad(25 - index)} 10:00:00`)),
    action(30, '2026-11-25 10:00:00')
  ]
  return service.detail('bug', 301)
}

test('recent activity runs oldest first and keeps the newest twenty', async () => {
  const detail = await manyActions()
  assert.equal(detail.actionsOmitted, 7)
  assert.deepEqual(
    detail.actions.map(item => textOf(item.content)),
    [...Array.from({ length: 18 }, (_, index) => `动态 ${18 - index}`), '动态 30', '动态 31']
  )
})

test('bug and task details carry fields, steps, images and links', async () => {
  const { fake, service } = await loggedIn()
  const bug = await service.detail('bug', 301)
  assert.deepEqual(bug.steps, [
    {
      text: '[步骤]\n打开页面\n[结果]\n页面空白',
      images: [{ url: `${fake.baseUrl}/file-read-11.png`, name: '11.png' }]
    }
  ])
  assert.deepEqual(bug.images, [{ url: `${fake.baseUrl}/file-read-13.png`, name: '附件截图.png' }])
  assert.deepEqual(
    bug.actions.map(action => textOf(action.content).split('\n')[0]),
    ['创建', '添加备注'],
    '最近动态与禅道一致，按时间升序'
  )
  assert.equal(bug.actionsOmitted, 0)
  assert.equal(imagesOf(bug.actions[1].content)[0].url, `${fake.baseUrl}/file-read-12.png`, '站点前缀不能拼两次')
  assert.ok(bug.fields.some(item => item.label === '影响版本' && item.value === '主干'))
  assert.ok(bug.fields.some(item => item.label === '关键词' && item.value === '工作台 Login&SSO'))
  const task = await service.detail('task', 202)
  assert.deepEqual(task.links, {
    storyId: 101,
    storyTitle: '桌面端对接禅道',
    parentId: 201,
    parentTitle: '工作台父任务'
  })
  assert.equal((await service.detail('task', 201)).links.parentId, 0, '父任务自己的 parent 是 -1')
  await assert.rejects(service.detail('bug', 99999), { code: 'NOT_FOUND' })
})

test('a detail the api returns empty is read from the web page instead', async () => {
  const { fake, service } = await loggedIn()
  const bug = fake.bugs.find(item => item.id === 301)
  const action = (id, type, extra = '', more = {}) => ({
    id,
    actor: person('zhang'),
    date: `2026-12-0${id} 10:00:00`,
    action: type,
    extra,
    comment: '',
    ...more
  })
  Object.assign(bug, {
    openedBuild: 'trunk,31',
    openedDate: '2026-12-01 10:00:00',
    actions: [
      action(1, 'opened'),
      action(2, 'assigned', 'li'),
      action(3, 'resolved', 'duplicate:305', { appendLink: '<a href="#">#305</a>', comment: '<p>同一个问题</p>' }),
      action(4, 'linked2wiki', 'W-1')
    ]
  })
  const normal = await service.detail('bug', 301)
  for (const status of [200, 500]) {
    fake.emptyDetails['bugs/301'] = status
    const detail = await service.detail('bug', 301)
    assert.deepEqual(detail.item, normal.item, '编号、人员、是否指派给我等都和接口返回的一致')
    for (const key of ['steps', 'images', 'files', 'links']) assert.deepEqual(detail[key], normal[key], key)
    assert.equal(detail.fields.find(item => item.label === '影响版本').value, '主干、V10.1')
    assert.deepEqual(
      detail.actions.map(item => [item.actor, textOf(item.content)]),
      [
        ['张三', '2026-12-01 10:00:00, 由 张三 创建。'],
        ['张三', '2026-12-02 10:00:00, 由 张三 指派给 李四。'],
        ['张三', '2026-12-03 10:00:00, 由 张三 解决，方案为 重复Bug #305。\n同一个问题'],
        ['张三', '2026-12-04 10:00:00, linked2wiki as W-1 by 张三。']
      ]
    )
  }
  fake.langApi = false
  const plain = await service.detail('bug', 301)
  assert.deepEqual(
    plain.actions.map(item => textOf(item.content)),
    ['opened', 'assigned', 'resolved\n同一个问题', 'linked2wiki'],
    '取不到文案模板时动态照常显示'
  )
})

test('stories and tasks use the same fallback', async () => {
  const { fake, service } = await loggedIn()
  const before = [await service.detail('story', 102), await service.detail('task', 203)]
  fake.emptyDetails = { 'stories/102': 200, 'tasks/203': 200 }
  const after = [await service.detail('story', 102), await service.detail('task', 203)]
  for (const [index, detail] of after.entries())
    for (const key of ['item', 'desc', 'images', 'files', 'links'])
      assert.deepEqual(detail[key], before[index][key], `${detail.item.kind} ${key}`)
  fake.stories.find(item => item.id === 102).assignedTo = { account: 'closed' }
  assert.equal((await service.detail('story', 102)).item.assignedTo, '', '关闭后的占位账号不当成人名')
})

test('the web page is only asked when the api breaks', async () => {
  const { fake, service } = await loggedIn()
  await service.detail('bug', 303)
  await assert.rejects(service.detail('bug', 99999), { code: 'NOT_FOUND' })
  assert.equal(fake.paths('/bug-view-').length, 0)
  fake.emptyDetails['bugs/303'] = 200
  fake.expire()
  fake.password = 'changed'
  await assert.rejects(service.detail('bug', 303), { code: 'SESSION_EXPIRED' })
})

test('image whitelist only allows attachment reads', () => {
  const base = 'http://host:81/zentao'
  const allowed = {
    [`${base}/file-read-35861.png`]: `${base}/file-read-35861.png`,
    [`${base}/data/upload/1/202412/a1.png`]: `${base}/data/upload/1/202412/a1.png`,
    [`${base}/index.php?m=file&f=read&t=png&fileID=12`]: `${base}/index.php?m=file&f=read&t=png&fileID=12`,
    [`${base}/file-read-1.png?m=task&f=deleteWorkhour`]: `${base}/file-read-1.png`,
    [`${base}/index.php?m=file&f=read&t=png&fileID=12&onlybody=yes`]: `${base}/index.php?m=file&f=read&t=png&fileID=12`
  }
  for (const [input, output] of Object.entries(allowed)) assert.equal(safeImageUrl(input, base), output)
  const rejected = [
    `${base}/task-deleteWorkhour-901.json`,
    `${base}/index.php?m=task&f=deleteWorkhour&effortID=901`,
    `${base}/index.php?m=file&m=task&f=read&fileID=1`,
    `${base}/index.php?m=file&f=delete&fileID=1`,
    `${base}/index.php/file-read-1.png`,
    `${base}/task-deleteWorkhour-1.json/file-read-1.png`,
    `${base}/data/upload/../../index.php?m=task&f=deleteWorkhour`,
    `${base}/data/upload/%2e%2e/%2e%2e/task-deleteWorkhour-1.json`,
    `${base}/data/upload/..%2f..%2findex.php`,
    `${base}/data/upload/shell.php`,
    `${base}x/file-read-1.png`,
    'http://host:81/file-read-1.png',
    'http://host:82/zentao/file-read-1.png',
    'http://user:pass@host:81/zentao/file-read-1.png',
    'http://example.com/zentao/file-read-1.png',
    'file:///etc/passwd',
    '/zentao/file-read-1.png',
    ''
  ]
  for (const input of rejected) assert.throws(() => safeImageUrl(input, base), { code: 'INVALID' }, input)
})

test('image references resolve against the site root', () => {
  const base = 'http://host:81/zentao'
  assert.equal(resolveImageUrl('{35861.png}', base), `${base}/file-read-35861.png`)
  assert.equal(resolveImageUrl('/zentao/file-read-1.png', base), `${base}/file-read-1.png`)
  assert.equal(resolveImageUrl('/file-read-1.png', base), `${base}/file-read-1.png`)
  assert.equal(resolveImageUrl('data/upload/1/a.png', base), `${base}/data/upload/1/a.png`)
  assert.equal(resolveImageUrl('http://other/a.png', base), 'http://other/a.png')
  assert.equal(resolveImageUrl('data:image/png;base64,AAAA', base), undefined)
  assert.equal(resolveImageUrl('javascript:alert(1)', base), undefined)
  const html =
    '<img alt="a" src="index.php?m=file&amp;f=read&amp;t=png&amp;fileID=3"><img src=\'{4.png}\'><img src={4.png}>'
  assert.deepEqual(
    imagesOf(richParts(html, base)).map(item => item.url),
    [`${base}/index.php?m=file&f=read&t=png&fileID=3`, `${base}/file-read-4.png`, `${base}/file-read-4.png`]
  )
})

test('text and images keep the order they have in zentao', async () => {
  const base = 'http://zentao/zentao'
  const short = parts => parts.map(part => [part.text, part.images.map(image => parseInt(image.name, 10))])
  const order = html => short(richParts(html, base))
  assert.deepEqual(
    order(
      '<p>[步骤]</p><p>1. 打开列表</p><p><img src="{1.png}" /></p><p>2. 点<b>保存</b><img src="{2.png}">\n<img src="{3.png}"></p>' +
        '<p>[结果]</p><p>报错</p><img src="{4.png}"><p>[期望]</p><p>保存成功</p>'
    ),
    [
      ['[步骤]\n1. 打开列表', [1]],
      ['2. 点保存', [2, 3]],
      ['[结果]\n报错', [4]],
      ['[期望]\n保存成功', []]
    ]
  )
  assert.deepEqual(order('<img src="{1.png}"><p>图在前面</p>'), [
    ['', [1]],
    ['图在前面', []]
  ])
  assert.deepEqual(
    order('<p>前</p><img src="data:image/png;base64,AA"><p>后</p>'),
    [['前\n后', []]],
    '不能显示的图片不断开'
  )
  assert.deepEqual(order('<p>占位符\uE0000\uE000</p><img src="{1.png}">'), [['占位符0', [1]]])
  assert.deepEqual([order(''), order(null), order('<p> </p>')], [[], [], []])
  assert.equal(imagesOf(richParts('<p>a</p><img src="{1.png}">'.repeat(30), base)).length, 20)
  assert.deepEqual(
    short(joinParts('\n\n', richParts('甲<img src="{1.png}">乙', base), richParts('丙<img src="{2.png}">', base))),
    [
      ['甲', [1]],
      ['乙\n\n丙', [2]]
    ]
  )

  // 需求的验收标准、备注里的图片也一样；附件里的图片正文里有了就不重复
  const { fake, service } = await loggedIn()
  const story = fake.stories.find(item => item.id === 101)
  story.verify = '<img src="{12.png}"><p>和图上一样</p>'
  fake.bugs[0].steps = `<p>先看图</p><img src="{13.png}"><p>${'长'.repeat(20_000)}</p><img src="{11.png}"><p>末尾</p>`
  assert.deepEqual(
    short((await service.detail('story', 101)).desc).map(([text, images]) => [text.split('\n').at(-1), images]),
    [
      ['验收标准：', [12]],
      ['和图上一样', []]
    ]
  )
  const bug = await service.detail('bug', 301)
  assert.deepEqual(
    short(bug.steps).map(([text, images]) => [text.slice(-12), images]),
    [
      ['先看图', [13]],
      ['\n…（内容过长，已截断）', [11]]
    ],
    '文字太长时截断，图片都留着'
  )
  assert.deepEqual(bug.images, [])
  fake.bugs[0].steps = '<p>先看图</p><img src="{13.png}"><p>再看图</p><img src="{11.png}"><p>末尾</p>'
  const text = ui.itemToMarkdown(await service.detail('bug', 301))
  assert.match(text, /## 重现步骤\n\n先看图\n\[截图 1\]\n再看图\n\[截图 2\]\n末尾\n/)
  assert.match(text, /：添加备注\n  补一张图\n  \[截图 3\]/)
})

test('images use the web session and refuse unsafe addresses without a request', async () => {
  const fake = await fakeZentao()
  const { call, request } = await startRoute()
  await call('login', credentials(fake))
  const read = url => request('image?url=' + encodeURIComponent(url))
  const image = await read(`${fake.baseUrl}/file-read-11.png`)
  assert.equal(image.status, 200)
  assert.equal(image.headers['content-type'], 'image/png')
  assert.equal(image.headers['x-content-type-options'], 'nosniff')
  assert.deepEqual(image.bytes, fake.files[11])
  fake.requests.length = 0
  assert.equal((await read(`${fake.baseUrl}/file-read-11.png`)).status, 200)
  assert.equal(fake.requests.length, 0, '同一张图走缓存')
  const unsafe = imagesOf((await call('detail', { kind: 'bug', id: 302 })).value.steps)
  assert.equal(unsafe.length, 3)
  fake.requests.length = 0
  for (const item of unsafe) {
    const refused = await read(item.url)
    assert.deepEqual([refused.status, refused.data.error.code], [502, 'INVALID'])
  }
  assert.equal(fake.requests.length, 0)
  assert.ok(fake.efforts.some(item => item.id === 901))
})

test('images over 8 MB or with a wrong type are refused', async () => {
  const { fake, service } = await loggedIn()
  fake.files[21] = Buffer.concat([makePng(8, 8), Buffer.alloc(8 * 1024 * 1024)])
  fake.files[22] = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>')
  await assert.rejects(service.image(`${fake.baseUrl}/file-read-21.png`), { code: 'TOO_LARGE' })
  await assert.rejects(service.image(`${fake.baseUrl}/file-read-22.png`), { code: 'BAD_RESPONSE' })
})

test('details list uploaded attachments with their real names', async () => {
  const { fake, service } = await loggedIn()
  const story = await service.detail('story', 101)
  assert.deepEqual(story.files, [
    { id: 14, name: '验收标准.xlsx', size: 2048 },
    { id: 15, name: '接口说明 v1.2.pdf', size: 512 }
  ])
  const task = await service.detail('task', 203)
  assert.deepEqual(task.files, [{ id: 16, name: '现场截图.webp', size: 900 }], '扩展名以名字为准')
  assert.deepEqual(task.images, [{ url: `${fake.baseUrl}/file-read-16.txt`, name: '现场截图.webp' }])
  assert.equal((await service.image(task.images[0].url)).type, 'image/png', '存成 txt 的图片也能显示')
  const bug = await service.detail('bug', 301)
  assert.deepEqual(
    bug.files.map(file => file.name),
    ['附件截图.png', '操作录屏.mp4', '已经丢失的日志.zip']
  )
  assert.deepEqual((await service.detail('bug', 302)).files, [])
})

/** 面板下载附件的两步：先换票据，再凭票据取内容。 */
async function startDownload(options) {
  const fake = await fakeZentao(options)
  const { call, request, logs } = await startRoute()
  await call('login', credentials(fake))
  const prepare = async (id, name) => {
    const res = await call('fileOpen', { id, name })
    return { ...res, path: res.value?.path.slice('/myco-zentao/'.length) }
  }
  return { fake, call, request, logs, prepare }
}

test('attachments are streamed with their name, however large', async () => {
  const { fake, request, prepare } = await startDownload()
  fake.files[17] = randomBytes(12 * 1024 * 1024)
  const ready = await prepare(17, '操作录屏 (1).mp4')
  const file = await request(ready.path)
  assert.equal(file.status, 200)
  assert.ok(file.bytes.equals(fake.files[17]), '超过 8 MB 的读取上限也能下')
  assert.equal(file.headers['content-type'], 'application/octet-stream')
  assert.equal(file.headers['x-content-type-options'], 'nosniff')
  const { 'content-disposition': disposition } = file.headers
  assert.match(disposition, /^attachment; /)
  assert.equal(decodeURIComponent(disposition.split("UTF-8''")[1]), '操作录屏 (1).mp4')
  assert.equal((await request(ready.path)).status, 404, '票据只能用一次')
  assert.equal((await request('file/guess')).status, 404)
})

test('a missing attachment is reported before the download starts', async () => {
  const { fake, prepare } = await startDownload()
  const lost = await prepare(18, '日志.zip')
  assert.equal(lost.data.ok, false)
  assert.match(lost.error.message, /可能已被删除或没有权限/)
  fake.requests.length = 0
  assert.equal((await prepare(0, 'a')).error.code, 'INVALID')
  assert.equal(fake.requests.length, 0)
})

test('a broken transfer never looks like a finished download', async () => {
  const { request, logs, prepare } = await startDownload({ breakDownload: true })
  const ready = await prepare(17, 'a.mp4')
  assert.equal(ready.data.ok, true)
  await assert.rejects(request(ready.path))
  // 浏览器先看到断开，宿主随后才记日志
  const logged = () => logs.some(text => text.includes('附件下载中断'))
  for (let i = 0; i < 100 && !logged(); i++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.ok(logged())
})

test('logging out drops downloads that have not started', async () => {
  const { call, request, prepare } = await startDownload()
  const ready = await prepare(14, 'a.xlsx')
  await call('logout')
  assert.equal((await request(ready.path)).status, 404)
})

test('downloads beyond the limit wait for their turn', async () => {
  const { fake, request, prepare } = await startDownload()
  const [first, second, third] = [await prepare(14, 'a'), await prepare(15, 'b'), await prepare(17, 'c')]
  assert.ok(first.path && second.path)
  assert.deepEqual([third.data.ok, third.value.path], [true, ''], '排队不算出错')
  assert.ok((await request(first.path)).bytes.equals(fake.files[14]))
  assert.ok((await prepare(17, 'c')).path, '前一个下完就轮到了')
  assert.equal((await prepare(18, 'd')).value.path, '')
})

test('a download that cannot start gives its place back', async () => {
  const { prepare } = await startDownload()
  for (let i = 0; i < 3; i += 1) assert.equal((await prepare(18, '日志.zip')).data.ok, false)
  assert.ok((await prepare(14, 'a')).path)
})

test('unused downloads are closed after a while', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const downloads = new Downloads()
  let closed = 0
  const file = { size: 0, chunks: [], cancel: () => (closed += 1) }
  const used = await downloads.open('a', async () => file)
  const unused = await downloads.open('b', async () => file)
  assert.equal(downloads.take(used).name, 'a')
  t.mock.timers.tick(20_000)
  assert.equal(closed, 1, '已经取走的不能再被关掉')
  assert.equal(downloads.take(unused), undefined)
})

test('download names cannot break out of the header or the folder', () => {
  const nameOf = name => decodeURIComponent(contentDisposition(name).split("UTF-8''")[1])
  assert.equal(nameOf('验收标准 v1.2.xlsx'), '验收标准 v1.2.xlsx')
  assert.equal(nameOf('../a\\b.txt'), '.._a_b.txt')
  assert.equal(nameOf(' '), 'attachment')
  assert.match(contentDisposition('a"\r\nX: 1;\'*.txt'), /^[\x20-\x7e]+$/)
  assert.doesNotMatch(contentDisposition("a'(b)*.txt").split("UTF-8''")[1], /['()*]/)
})

async function readAll(file) {
  const chunks = []
  for await (const chunk of file.chunks) chunks.push(chunk)
  return Buffer.concat(chunks)
}

test('split archives keep their own extension', async () => {
  const { fake, service } = await loggedIn()
  const bug = fake.bugs.find(item => item.id === 302)
  const file = (id, title, extension) => ({ id, title, extension, size: 1, objectType: 'bug', objectID: 302 })
  bug.files = { 31: file(31, '备份.zip.001', 'txt'), 32: file(32, '说明 v1.2', 'txt'), 33: file(33, '图纸.100', 'pdf') }
  assert.deepEqual(
    (await service.detail('bug', 302)).files.map(item => item.name),
    ['备份.zip.001', '说明 v1.2.txt', '图纸.100.pdf']
  )
})

test('an expired session is renewed before downloading', async () => {
  for (const expiredAs of ['status', 'body']) {
    const { fake, service } = await loggedIn({ expiredAs })
    assert.ok((await readAll(await service.openFile(14))).equals(fake.files[14]))
    fake.expire()
    assert.ok((await readAll(await service.openFile(15))).equals(fake.files[15]), expiredAs)
  }
})

test('downloads only time out when data stops coming', async () => {
  const server = http.createServer(async (req, res) => {
    res.writeHead(200, { 'Content-Disposition': 'attachment; filename=a' })
    for (let sent = 0; sent < 8; sent += 1) {
      res.write('x')
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    if (req.url !== '/stall') res.end()
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  open.push({ close: () => new Promise(resolve => (server.close(resolve), server.closeAllConnections())) })
  const base = `http://127.0.0.1:${server.address().port}`
  const slow = await httpRequest(base + '/slow', { stream: true, timeoutMs: 400 })
  assert.equal(String(await readAll(slow.attachment)), 'xxxxxxxx', '总时长超过 400 毫秒也没有中断')
  const stall = await httpRequest(base + '/stall', { stream: true, timeoutMs: 400 })
  await assert.rejects(readAll(stall.attachment))
})

test('a cancelled request is not reported as a network failure', async () => {
  const abort = new AbortController()
  const server = http.createServer(() => abort.abort(new Error('用户取消')))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  open.push({ close: () => new Promise(resolve => (server.close(resolve), server.closeAllConnections())) })
  const url = `http://127.0.0.1:${server.address().port}/`
  await assert.rejects(httpRequest(url, { signal: abort.signal }), /用户取消/)
})

test('html becomes readable plain text', () => {
  assert.equal(htmlToText('<p>a&nbsp;&lt;b&gt;</p><p>c<br/>d</p>'), 'a <b>\nc\nd')
  assert.equal(htmlToText('plain\ntext 1 < 2'), 'plain\ntext 1 < 2')
  assert.equal(htmlToText('<script>alert(1)</script>ok&#39;s'), "ok's")
  assert.equal(htmlToText('&amp;lt;'), '&lt;', '只解一层')
  assert.equal(htmlToText(null), '')
})

// ---------- Bug 操作 ----------

const newTask = {
  name: '接入登录',
  type: 'devel',
  assignedTo: 'demo',
  estimate: '4',
  estStarted: '2026-12-15',
  deadline: '2026-12-16',
  desc: '第一行\n第二行 <b>'
}

test('only active stories and top level parent tasks accept new tasks', async () => {
  const { fake, service } = await loggedIn()
  const can = async (kind, id) => (await service.detail(kind, id)).item.canAddTask
  for (const [kind, ids] of [
    ['story', [101]],
    ['task', [201, 206]]
  ]) {
    const { items } = await itemsOf(service, kind)
    const allowed = items.filter(item => item.canAddTask).map(item => item.id)
    assert.deepEqual(allowed.sort(), ids, '列表上的按钮和详情一致')
  }
  assert.equal(await can('story', 101), true)
  assert.equal(await can('story', 102), false, '草稿')
  assert.equal(await can('story', 103), false, '已关闭')
  assert.equal(await can('task', 201), true, '旧版父任务')
  assert.equal(await can('task', 206), true, '新版父任务')
  assert.equal(await can('task', 207), false, '子任务不能再拆，与禅道按钮一致')
  assert.equal(await can('task', 205), false, '普通任务')
  assert.equal(await can('bug', 301), false)
  fake.stories[0].isParent = '1'
  assert.equal(await can('story', 101), false, '父需求要在子需求上建')
  fake.tasks.find(item => item.id === 201).status = 'closed'
  assert.equal(await can('task', 201), false)
  // 界面上的按钮可能是旧的，提交时按禅道当前的状态再判断一次
  await assert.rejects(service.createTasks({ executionId: 5, storyId: 101, parentId: 0 }, [newTask]), /激活的需求/)
  await assert.rejects(service.createTasks({ executionId: 5, storyId: 0, parentId: 201 }, [newTask]), /父任务/)
  assert.deepEqual(fake.paths('POST /task-batchCreate'), [])
})

test('task options carry members, custom types and dates', async () => {
  const { fake, service } = await loggedIn()
  const story = await service.taskOptions({ executionId: 5, storyId: 101, parentId: 0 })
  assert.equal(story.executionName, '桌面端 2.1 迭代')
  assert.deepEqual(story.members[0], { account: 'demo', name: '演示账号' })
  assert.deepEqual(story.types.at(-1), { id: 'deploy', name: '现场实施' }, '团队自定义的类型也要能选')
  assert.equal(story.assignedTo, 'demo')
  assert.match(story.estStarted, /^\d{4}-\d{2}-\d{2}$/)
  assert.equal(story.deadline, '')
  assert.deepEqual(story.stories, [])
  const parent = fake.tasks.find(item => item.id === 206)
  const child = await service.taskOptions({ executionId: 0, storyId: 0, parentId: 206 })
  assert.equal(child.deadline, parent.deadline, '默认用父任务的截止日期')
  assert.deepEqual(
    child.stories.map(item => item.id),
    ['101'],
    '父任务没有关联需求，要补选'
  )
  assert.deepEqual((await service.taskOptions({ executionId: 0, storyId: 0, parentId: 201 })).stories, [])
})

test('task options fall back to built in types and explain a denied page', async () => {
  const { fake, service } = await loggedIn({ langApi: false })
  const scope = { executionId: 5, storyId: 101, parentId: 0 }
  const { types } = await service.taskOptions(scope)
  assert.equal(types.length, 9)
  assert.ok(types.some(item => item.id === 'request' && item.name === '需求'))
  fake.limited = true
  await assert.rejects(service.taskOptions(scope), /受限用户，不能创建任务/)
})

test('tasks are created under a story in one batch', async () => {
  const { fake, service } = await loggedIn()
  fake.stories[0].module = 7
  await itemsOf(service, 'task')
  const second = { ...newTask, name: '接入列表', assignedTo: '', desc: '' }
  const result = await service.createTasks({ executionId: 5, storyId: 101, parentId: 0 }, [newTask, second])
  assert.deepEqual(result, { count: 2 })
  assert.deepEqual(fake.paths('POST /task-batchCreate'), ['POST /task-batchCreate-5-101-7-0.json'])
  assert.deepEqual(
    Object.fromEntries(Object.entries(fake.last('task-batchCreate').form).filter(([key]) => key.endsWith('[1]'))),
    {
      'name[1]': '接入登录',
      'type[1]': 'devel',
      'assignedTo[1]': 'demo',
      'estimate[1]': '4',
      'estStarted[1]': '2026-12-15',
      'deadline[1]': '2026-12-16',
      'desc[1]': '第一行\n第二行 <b>',
      'level[1]': '0',
      'module[1]': '7',
      'story[1]': '101',
      'pri[1]': '3'
    }
  )
  assert.ok(
    (await itemsOf(service, 'task')).items.some(item => item.title === '接入列表'),
    '列表缓存要失效'
  )
  assert.equal((await service.detail('story', 101)).tasks.length, 5)
})

test('sub tasks take execution, story and priority from the parent', async () => {
  const { fake, service } = await loggedIn()
  const parent = fake.tasks.find(item => item.id === 201)
  Object.assign(parent, { pri: 1, module: 9, deadline: '2026-12-31' })
  // 客户端带错的迭代和需求不起作用
  await service.createTasks({ executionId: 8, storyId: 102, parentId: 201 }, [newTask])
  assert.deepEqual(fake.paths('POST /task-batchCreate'), ['POST /task-batchCreate-5-101-9-201.json'])
  assert.equal(fake.last('task-batchCreate').form['pri[1]'], '1')
  assert.deepEqual(
    (await service.detail('task', 201)).tasks.map(item => item.title),
    ['登录页', '列表页', '接入登录']
  )
})

test('a rejected batch names the row and creates nothing', async () => {
  const { fake, service } = await loggedIn()
  const parent = fake.tasks.find(item => item.id === 201)
  parent.deadline = '2026-12-16'
  const before = fake.tasks.length
  const scope = { executionId: 5, storyId: 0, parentId: 201 }
  await assert.rejects(
    service.createTasks(scope, [newTask, { ...newTask, deadline: '2026-12-20' }]),
    /第 2 行：任务的截止日期大于了父任务的截止日期：2026-12-16$/
  )
  await assert.rejects(
    service.createTasks({ ...scope, parentId: 206 }, [newTask]),
    /^ZentaoError: 第 1 行：『相关研发需求』不能为空。$/
  )
  assert.equal(fake.tasks.length, before)
  // 本机校验不通过时不发请求
  const sent = fake.paths('POST /task-batchCreate').length
  await assert.rejects(service.createTasks(scope, [newTask, { ...newTask, name: ' ' }]), /第 2 行：请填写任务名称/)
  assert.equal(fake.paths('POST /task-batchCreate').length, sent)
})

test('new task rows are checked as a whole', () => {
  assert.equal(checkTasks([{ ...newTask, name: ' 接入登录 ' }])[0].name, '接入登录')
  assert.equal(checkTasks([{ ...newTask, estimate: '0.5' }])[0].estimate, 0.5)
  for (const [patch, reason] of [
    [{ type: '' }, /任务类型/],
    [{ name: '长'.repeat(256) }, /255/],
    [{ estimate: '' }, /预计工时/],
    [{ estimate: '0' }, /预计工时/],
    [{ estimate: 'abc' }, /预计工时/],
    [{ estStarted: '' }, /预计开始/],
    [{ deadline: '2026-02-30' }, /截止日期/],
    [{ deadline: '2026-12-14' }, /不能早于/]
  ])
    assert.throws(
      () => checkTasks([newTask, { ...newTask, ...patch }]),
      error => {
        assert.match(error.message, /^第 2 行/)
        assert.match(error.message, reason)
        return true
      }
    )
  for (const bad of [undefined, [], {}]) assert.throws(() => checkTasks(bad), /至少/)
  assert.throws(() => checkTasks(Array.from({ length: 51 }, () => newTask)), /最多/)
})

// ---------- 提需求、提 Bug ----------

const newStory = {
  title: '支持离线查看 <T>',
  module: '22',
  reviewers: ['zhang', 'li'],
  assignedTo: 'demo',
  category: 'feature',
  pri: '3',
  estimate: '6',
  spec: '作为成员\n我希望离线 <查看>',
  verify: '断网能打开',
  draft: false
}
const newBug = {
  title: '离线时白屏',
  module: '31',
  openedBuild: 'trunk',
  assignedTo: 'li',
  deadline: '2026-12-20',
  type: 'codeerror',
  severity: '3',
  pri: '3',
  steps: '[步骤]\n断网\n[结果]\n白屏 <空>'
}
const upload = (name, text = 'data') => ({ name, type: 'text/plain', data: Buffer.from(text).toString('base64') })

test('story options follow the product and the required fields set in zentao', async () => {
  const { fake, service } = await loggedIn()
  const options = await service.storyOptions({ executionId: 5, productId: 1 })
  assert.deepEqual(
    options.modules.map(item => item.name),
    ['/', '/登录', '/工作台', '/工作台/列表'],
    '下级模块跟在上级后面'
  )
  assert.deepEqual(options.reviewers, [
    { account: 'zhang', name: '张三' },
    { account: 'li', name: '李四' }
  ])
  assert.ok(!options.users.some(user => user.account === 'closed'))
  assert.deepEqual(
    options.pris.map(item => item.name),
    ['高', '较高', '中', '低']
  )
  assert.equal(options.category, 'feature')
  assert.equal(options.pri, '3')
  for (const name of ['reviewer', 'spec', 'verify']) assert.ok(options.required.includes(name), name)
  assert.deepEqual((await service.storyOptions({ executionId: 5, productId: 2 })).modules, [{ id: '0', name: '/' }])
  fake.forceReview = false
  assert.ok(!(await service.storyOptions({ executionId: 5, productId: 1 })).required.includes('reviewer'))
  await assert.rejects(service.storyOptions({ executionId: 5, productId: 3 }), /不在当前迭代/)
})

test('a story joins the iteration and its own project', async () => {
  const { fake, service } = await loggedIn()
  await itemsOf(service, 'story')
  const created = await service.createStory({ executionId: 5, productId: 1, join: true }, newStory, undefined)
  const row = fake.stories.at(-1)
  assert.deepEqual(created, { id: row.id, missingFiles: 0 })
  assert.deepEqual(row.linkedTo, [5, 2], '项目要用迭代所属的，不能用会话里上次看的')
  assert.equal(row.status, 'reviewing')
  assert.deepEqual(fake.paths('POST /story-create'), ['POST /story-create-1-0-0-0-5.json'])
  assert.deepEqual(fake.requests.findLast(item => item.method === 'POST').form, {
    title: '支持离线查看 <T>',
    estimate: '6',
    module: '22',
    assignedTo: 'demo',
    category: 'feature',
    pri: '3',
    product: '1',
    type: 'story',
    spec: '<p>作为成员<br />我希望离线 &lt;查看&gt;</p>',
    verify: '<p>断网能打开</p>',
    status: 'reviewing',
    needNotReview: '0',
    'reviewer[0]': 'zhang',
    'reviewer[1]': 'li'
  })
  assert.ok(
    (await itemsOf(service, 'story')).items.some(item => item.id === created.id),
    '列表缓存要失效'
  )
})

test('a story can stay out of the iteration, as a draft or without review', async () => {
  const { fake, service } = await loggedIn()
  const scope = { executionId: 5, productId: 1, join: false }
  await service.createStory(scope, { ...newStory, draft: true }, [])
  assert.deepEqual(fake.paths('POST /story-create'), ['POST /story-create-1-0-0-0-0.json'])
  assert.deepEqual(fake.stories.at(-1).linkedTo, [])
  assert.equal(fake.stories.at(-1).status, 'draft')
  assert.equal(fake.paths('execution-story').length, 0)
  assert.doesNotMatch(fake.last('story-create').headers.cookie, /tab=/)
  // 必须评审时不能靠漏选评审人绕过
  await assert.rejects(service.createStory(scope, { ...newStory, reviewers: [] }, []), /评审人』不能为空/)
  fake.forceReview = false
  await service.createStory(scope, { ...newStory, reviewers: [] }, [])
  assert.equal(fake.stories.at(-1).status, 'active')
})

test('bug options use the iteration unless all builds or users are asked for', async () => {
  const { fake, service } = await loggedIn()
  const scope = { executionId: 5, productId: 1, allBuilds: false, allUsers: false }
  const options = await service.bugCreateOptions(scope)
  assert.equal(options.projectName, '示例项目')
  assert.equal(options.executionName, '桌面端 2.1 迭代')
  assert.equal(options.assignedTo, 'li')
  assert.deepEqual(options.types.at(-1), { id: 'mapdata', name: '地图数据' })
  assert.deepEqual(
    options.severities.map(item => item.name),
    ['致命', '严重', '一般', '建议']
  )
  assert.equal(options.pris.length, 4, '编号 0 是未设置')
  const ids = list => list.map(item => item.id ?? item.account).sort()
  assert.deepEqual(ids(options.builds), ['7', 'trunk'])
  assert.deepEqual(ids(options.users), ['demo', 'li'])
  const all = await service.bugCreateOptions({ ...scope, allBuilds: true, allUsers: true })
  assert.deepEqual(
    all.builds.map(item => item.id),
    ['trunk', '7', '3'],
    '主干在前，新版本在前'
  )
  assert.deepEqual(ids(all.users), ['demo', 'li', 'wang', 'zhang'])
  assert.equal(fake.last('bug-create').path, '/bug-create-1-0-projectID=2,executionID=5,allBuilds=1,allUsers=1.json')
})

test('bug options fall back to built in lists', async () => {
  const { service } = await loggedIn({ langApi: false })
  const options = await service.bugCreateOptions({ executionId: 5, productId: 1, allBuilds: false, allUsers: false })
  assert.deepEqual(options.types[0], { id: 'codeerror', name: '代码错误' })
  assert.deepEqual(options.pris[2], { id: '3', name: '3' })
})

test('a bug is created in the iteration and its project', async () => {
  const { fake, service } = await loggedIn()
  const query = { ...bugQuery, productIds: [1] }
  await service.bugs(query)
  const created = await service.createBug({ executionId: 5, productId: 1 }, newBug, [])
  const request = fake.last('bug-create')
  assert.equal(request.method, 'POST')
  assert.doesNotMatch(request.headers.cookie, /tab=/, '带上标签页后禅道会改用会话里的项目')
  assert.deepEqual(request.form, {
    title: '离线时白屏',
    deadline: '2026-12-20',
    module: '31',
    assignedTo: 'li',
    type: 'codeerror',
    severity: '3',
    pri: '3',
    product: '1',
    project: '2',
    execution: '5',
    'openedBuild[0]': 'trunk',
    steps: '<p>[步骤]<br />断网<br />[结果]<br />白屏 &lt;空&gt;</p>'
  })
  assert.ok((await service.bugs(query)).items.some(item => item.id === created.id))
  assert.match(textOf((await service.detail('bug', created.id)).steps), /白屏 <空>/)
})

test('attachments are sent along and missing ones are reported', async () => {
  const { fake, service } = await loggedIn()
  const scope = { executionId: 5, productId: 1 }
  const png = { name: '截图<1>:a.png', type: 'image/png', data: makePng(20, 20).toString('base64') }
  const created = await service.createBug(scope, newBug, [png, upload('日志.txt', '中文内容')])
  assert.equal(created.missingFiles, 0)
  const request = fake.requests.findLast(item => item.method === 'POST')
  assert.match(request.headers['content-type'], /^multipart\/form-data; boundary=/)
  assert.equal(request.form.title, newBug.title)
  assert.deepEqual(
    request.uploads.map(file => file.name),
    ['截图_1__a.png', '日志.txt'],
    '禅道会悄悄跳过名称里带尖括号或冒号的附件'
  )
  assert.equal(await request.uploads[1].text(), '中文内容')
  const detail = await service.detail('bug', created.id)
  assert.equal(detail.images.length, 1)
  assert.equal((await service.image(detail.images[0].url)).type, 'image/png')
  fake.dropFiles = true
  const story = { executionId: 5, productId: 1, join: true }
  const partial = await service.createStory(story, newStory, [upload('a.txt'), upload('b.txt')])
  assert.ok(partial.id)
  assert.equal(partial.missingFiles, 2)
})

test('attachment limits are checked before anything is sent', () => {
  assert.deepEqual(checkUploads(undefined), [])
  assert.equal(checkUploads([{ ...upload('a'), type: 'text/plain\r\nX: 1' }])[0].type, 'application/octet-stream')
  assert.equal(checkUploads([upload('')])[0].name, '附件1')
  assert.throws(() => checkUploads([upload('a.txt', '')]), /a.txt」是空的/)
  assert.throws(() => checkUploads(Array.from({ length: 11 }, () => upload('a'))), /最多 10 个/)
  const half = { name: 'a', type: '', data: Buffer.alloc(11 * 1024 * 1024).toString('base64') }
  assert.throws(() => checkUploads([half, half]), /20 MB/)
})

test('new stories and bugs need the basics filled in', () => {
  for (const [patch, reason] of [
    [{ title: ' ' }, /需求名称/],
    [{ title: '长'.repeat(256) }, /255/],
    [{ estimate: 'abc' }, /预计工时/],
    [{ estimate: '-1' }, /预计工时/]
  ])
    assert.throws(() => checkStory({ ...newStory, ...patch }), reason)
  assert.equal(checkStory({ ...newStory, estimate: '' }).estimate, '')
  for (const [patch, reason] of [
    [{ title: '' }, /Bug 标题/],
    [{ openedBuild: '' }, /影响版本/],
    [{ deadline: '' }, /截止日期/],
    [{ deadline: '2026-02-30' }, /截止日期/]
  ])
    assert.throws(() => checkBug({ ...newBug, ...patch }), reason)
  assert.throws(() => checkStory(undefined), /需求名称/)
})

test('creation failures are explained and never repeated', async () => {
  const { fake, service } = await loggedIn()
  const scope = { executionId: 5, productId: 1 }
  fake.denied = true
  await assert.rejects(service.storyOptions(scope), /没有这项权限/)
  await assert.rejects(service.bugCreateOptions({ ...scope, allBuilds: false, allUsers: false }), /没有这项权限/)
  await assert.rejects(service.createBug(scope, newBug, []), /没有这项权限/)
  fake.denied = false
  await assert.rejects(
    service.createStory({ ...scope, join: true }, { ...newStory, spec: '', verify: '' }, []),
    /『描述』不能为空。.*『验收标准』不能为空。/
  )
  fake.writeReply = 'hang'
  const before = fake.paths('POST /bug-create').length
  await assert.rejects(service.createBug(scope, newBug, [upload('a.txt')]), /不确定是否已经提交/)
  assert.equal(fake.paths('POST /bug-create').length, before + 1)
  fake.writeReply = { status: 'success', data: '{"title":"提Bug"}' }
  await assert.rejects(service.createBug(scope, newBug, []), /没有明确返回成功/)
})

test('a product zentao swaps for another is refused', async () => {
  const { fake, service } = await loggedIn()
  fake.products = fake.products.map(item => (item.id === 2 ? { ...item, id: 1 } : item))
  const row = fake.executions.find(item => item.id === 5)
  row.products = [{ id: 1 }, { id: 2 }]
  await assert.rejects(service.storyOptions({ executionId: 5, productId: 2 }), /不能新建/)
})

const branches = (type, linked) => ({
  2: { type, names: { 0: '主干', 11: 'V10', 12: 'V11' }, linked }
})
const branchIds = options => options.branches.map(item => item.id)

test('a bug in a branched product goes to the branch of the iteration', async () => {
  const { fake, service } = await loggedIn({ branches: branches('branch', ['11']) })
  const scope = { executionId: 5, productId: 2 }
  const query = { ...scope, allBuilds: false, allUsers: false }
  const options = await service.bugCreateOptions(query)
  assert.equal(options.branchLabel, '分支')
  assert.deepEqual(branchIds(options), ['0', '11'], '没关联的分支不列')
  assert.equal(options.branch, '11', '禅道默认主干，迭代只关联了 V10')
  assert.ok(
    options.builds.some(item => item.name === 'V10 1.0'),
    '版本要跟着分支'
  )
  assert.deepEqual(options.modules.at(-1), { id: '51', name: '/V10/地图' })
  const main = await service.bugCreateOptions({ ...query, branch: '0' })
  assert.equal(main.branch, '0', '用户选了主干就用主干')
  assert.equal(main.modules.at(-1).id, '40')
  await service.createBug({ ...scope, branch: options.branch }, { ...newBug, module: '51' }, [])
  assert.equal(fake.bugs.at(-1).branch, 11)
  assert.equal(fake.paths('POST /bug-create')[0], 'POST /bug-create-2-11-projectID=2,executionID=5.json')
  await assert.rejects(service.createBug({ ...scope, branch: '11;1' }, newBug, []), /分支不正确/)
})

test('a story in a multi platform product gets the modules of its platform', async () => {
  const { fake, service } = await loggedIn({ branches: branches('platform', ['0', '12']) })
  const scope = { executionId: 5, productId: 2 }
  const first = await service.storyOptions(scope)
  assert.equal(first.branchLabel, '平台')
  assert.deepEqual(branchIds(first), ['0', '12'])
  assert.equal(first.branch, '0', '迭代关联了主干就默认主干')
  assert.equal(first.modules.at(-1).id, '40')
  const options = await service.storyOptions({ ...scope, branch: '12' })
  assert.equal(options.branch, '12')
  assert.deepEqual(options.modules.at(-1), { id: '52', name: '/V11/地图' })
  assert.equal(options.required.length, 6, '其余选项仍以带迭代的表单为准')
  await service.createStory({ ...scope, branch: '12', join: true }, { ...newStory, module: '52' }, [])
  assert.equal(fake.stories.at(-1).branch, 12)
  assert.deepEqual(fake.stories.at(-1).linkedTo, [5, 2])
})

test('every branch is offered when the iteration links none', async () => {
  const { service } = await loggedIn({ branches: branches('branch', []) })
  const query = { executionId: 5, productId: 2, allBuilds: false, allUsers: false }
  const options = await service.bugCreateOptions(query)
  assert.deepEqual(branchIds(options), ['0', '11', '12'])
  assert.equal(options.branch, '0')
  const plain = await service.bugCreateOptions({ ...query, productId: 1 })
  assert.deepEqual([plain.branchLabel, plain.branches, plain.branch], ['', [], ''], '普通产品不受影响')
})

test('creation endpoints accept attachments over the usual body limit', async () => {
  const fake = await fakeZentao()
  const { call } = await startRoute()
  await call('login', credentials(fake))
  const big = { name: 'a.bin', type: '', data: Buffer.alloc(2 * 1024 * 1024, 1).toString('base64') }
  const scope = { executionId: 5, productId: 1 }
  const body = { ...scope, bug: newBug, files: [big] }
  const created = await call('bugCreate', body, { upload: true })
  assert.equal(created.value.id, fake.bugs.at(-1).id)
  const story = { ...scope, join: true, story: newStory }
  assert.ok((await call('storyCreate', story, { upload: true })).value.id)
  assert.equal((await call('storyCreateOptions', scope)).value.required.length, 6)
  const users = { executionId: 5, productId: 2, allUsers: true }
  assert.equal((await call('bugCreateOptions', users)).value.users.length, 4)
  assert.equal((await call('bugCreateOptions', { executionId: 5 })).error.code, 'INVALID')
  assert.equal((await call('bugComment', { id: 301, comment: big.data })).status, 413)
  const comment = { id: 301, comment: 'x' }
  assert.equal((await call('bugComment', comment, { upload: true })).status, 404, '大请求体只给带附件的接口用')
  assert.equal((await call('bugCreate', body, { upload: true, headers: { Origin: 'http://a.b' } })).status, 403)
})

test('story hours in the list add up leaf tasks only', async () => {
  const { fake, service } = await loggedIn()
  const hours = async (id, productIds) =>
    (await itemsOf(service, 'task', productIds, { refresh: true })).storyHours[id].consumed
  assert.equal(await hours(101, [1, 2]), 5, '父任务 201 不重复算')
  assert.equal((await service.storyTasks(101)).consumed, 5, '与详情一致')
  assert.equal(await hours(102, [1, 2]), 0)
  // 任务归在没选的产品下，需求的工时照样要算全
  Object.assign(
    fake.tasks.find(item => item.id === 204),
    { product: 1, consumed: 3 }
  )
  assert.equal(await hours(102, [2]), 3)
})

test('bug actions post the expected form fields', async () => {
  const { fake, service } = await loggedIn()
  const form = await service.bugForm(301)
  assert.deepEqual(form.builds, [
    { id: 'trunk', name: '主干' },
    { id: '7', name: '2.1.0' }
  ])
  assert.equal(form.openedBy, 'li')
  assert.ok(form.users.some(user => user.account === 'zhang' && user.name === '张三'))

  await service.commentBug(301, '第一行\n<b>原样</b> & 保留')
  assert.deepEqual(fake.last('/action-comment-bug-301').form, {
    objectType: 'bug',
    objectID: '301',
    comment: '<p>第一行<br />&lt;b&gt;原样&lt;/b&gt; &amp; 保留</p>'
  })
  await service.assignBug(301, 'zhang', '')
  assert.deepEqual(fake.last('/bug-assignTo-301').form, { assignedTo: 'zhang' })
  await service.resolveBug(301, {
    resolution: 'fixed',
    resolvedBuild: 'trunk',
    duplicateBug: '999',
    assignedTo: 'li',
    comment: '改好了'
  })
  assert.deepEqual(fake.last('/bug-resolve-301').form, {
    resolution: 'fixed',
    resolvedBuild: 'trunk',
    assignedTo: 'li',
    comment: '<p>改好了</p>'
  })
  const page = await service.bugs({ ...bugQuery, status: 'resolved' })
  assert.ok(
    page.items.some(item => item.id === 301),
    '写入后列表重新读取'
  )
})

test('incomplete resolve input is refused before any request', async () => {
  const { fake, service } = await loggedIn()
  fake.requests.length = 0
  const base = { resolvedBuild: '', duplicateBug: '', assignedTo: '', comment: '' }
  await assert.rejects(service.resolveBug(301, { ...base, resolution: 'fixed' }), /解决版本/)
  await assert.rejects(service.resolveBug(301, { ...base, resolution: 'duplicate' }), /Bug 编号/)
  await assert.rejects(service.resolveBug(301, { ...base, resolution: '' }), /解决方案/)
  await assert.rejects(service.assignBug(301, '', ''), /指派给谁/)
  await assert.rejects(service.commentBug(301, '  '), /填写备注/)
  assert.equal(fake.requests.length, 0)
})

test('resolutions come from zentao, with the names and codes the team set there', async () => {
  const { fake, service } = await loggedIn()
  const { resolutions } = await service.bugForm(301)
  assert.deepEqual(
    resolutions.map(item => `${item.id}=${item.name}`),
    [
      'bydesign=设计如此',
      'duplicate=重复Bug',
      'external=无效Bug',
      'fixed=已解决',
      'newresolve=开发版已解决',
      'other=外部原因'
    ],
    '与禅道网页的解决表单一致，没有「转为需求」'
  )
  const base = { resolvedBuild: '', duplicateBug: '', assignedTo: 'li', comment: '' }
  await service.resolveBug(301, { ...base, resolution: resolutions.find(item => item.name === '外部原因').id })
  assert.deepEqual(fake.last('/bug-resolve-301').form, { resolution: 'other', assignedTo: 'li' })
  const shown = async id => (await service.detail('bug', id)).fields.find(item => item.label === '解决方案')?.value
  assert.equal(await shown(301), '外部原因')
  fake.bugs.find(item => item.id === 304).resolution = 'external'
  assert.equal(await shown(304), '无效Bug')
  fake.bugs.find(item => item.id === 304).resolution = 'tostory'
  assert.equal(await shown(304), '转为需求', '已经转成需求的照样显示名称')
  fake.bugs.find(item => item.id === 304).type = 'mapdata'
  const custom = await service.detail('bug', 304)
  assert.equal(custom.fields.find(item => item.label === '类型').value, '地图数据', '团队自己加的类型')

  const writes = () =>
    fake.requests.filter(item => item.method === 'POST' && item.path.includes('/bug-resolve-')).length
  const before = writes()
  for (const resolution of ['tostory', 'removed'])
    await assert.rejects(service.resolveBug(301, { ...base, resolution }), { code: 'INVALID' })
  assert.equal(writes(), before)
})

test('without the resolution list nothing is guessed and nothing is submitted', async () => {
  const { fake, service } = await loggedIn({ langApi: false })
  const form = await service.bugForm(301)
  assert.deepEqual(form.resolutions, [])
  assert.ok(form.users.length, '指派不受影响')
  const input = { resolution: 'fixed', resolvedBuild: 'trunk', duplicateBug: '', assignedTo: 'li', comment: '' }
  await assert.rejects(service.resolveBug(301, input), /读不到禅道的解决方案/)
  assert.ok(!fake.requests.some(item => item.method === 'POST' && item.path.includes('/bug-resolve-')))
  const detail = await service.detail('bug', 304)
  assert.equal(detail.fields.find(item => item.label === '解决方案').value, 'bydesign', '没有名称时显示代码')
  // 恢复后马上能用，失败的结果不留缓存
  fake.langApi = true
  await service.resolveBug(301, input)
  assert.equal(fake.last('/bug-resolve-301').form.resolution, 'fixed')
})

test('an empty resolution list is read again next time', async () => {
  const { fake, service } = await loggedIn({ noResolutions: true })
  assert.deepEqual((await service.bugForm(301)).resolutions, [])
  fake.noResolutions = false
  assert.ok((await service.bugForm(301)).resolutions.length)
})

test('zentao refusal is shown with its reason', async () => {
  const { service } = await loggedIn({
    writeReply: { result: 'fail', message: { assignedTo: ['『指派给』不能为空'], comment: '『备注』太长' } }
  })
  await assert.rejects(service.commentBug(301, 'x'), error => {
    assert.equal(error.code, 'ACTION_FAILED')
    assert.equal(error.message.match(/『指派给』不能为空/g).length, 1, '原因不能重复')
    assert.match(error.message, /『指派给』不能为空；『备注』太长/)
    return true
  })
})

test('writes are never repeated when the result is unknown', async () => {
  const { fake, service } = await loggedIn()
  await service.bugForm(301)
  fake.writeReply = 'hang'
  await assert.rejects(service.commentBug(301, 'x'), /不确定是否已经提交/)
  assert.equal(fake.paths('/action-comment').length, 1)
  for (const reply of [{ status: 'success', data: '{"title":"备注"}' }, { load: { confirm: '继续？' } }]) {
    fake.writeReply = reply
    await assert.rejects(service.commentBug(301, 'x'), { code: 'BAD_RESPONSE' })
  }
  assert.equal(fake.paths('/action-comment').length, 3)
})

test('an expired web session is renewed before writing again', async () => {
  const { fake, service } = await loggedIn()
  await service.bugForm(301)
  fake.sessions.clear()
  await service.commentBug(301, '只写一次')
  assert.equal(fake.paths('/action-comment').length, 2, '第一次被跳转到登录页，没有写入')
  assert.equal(fake.bugs[0].actions.filter(item => item.comment.includes('只写一次')).length, 1)
})

test('assign falls back to the old path when assignTo does not exist', async () => {
  const { fake, service } = await loggedIn({ assignTo: false })
  await service.assignBug(301, 'zhang', '请看')
  assert.equal(fake.bugs[0].assignedTo.account, 'zhang')
})

// ---------- 工时 ----------

test('work hours are read, added and deleted', async () => {
  const { fake, service } = await loggedIn()
  const before = await service.workhours(203)
  assert.equal(before.title, '列表页')
  assert.equal(before.efforts[0].accountName, '演示账号')
  await service.addWorkhours(203, [
    { date: '2026-12-01', work: '筛选', consumed: '1.5', left: 5 },
    { date: '2026-12-02', work: '', consumed: 2, left: '0' }
  ])
  assert.deepEqual(fake.last('/task-recordWorkhour-203').form, {
    'id[1]': '',
    'date[1]': '2026-12-01',
    'work[1]': '筛选',
    'consumed[1]': '1.5',
    'left[1]': '5',
    'id[2]': '',
    'date[2]': '2026-12-02',
    'work[2]': '',
    'consumed[2]': '2',
    'left[2]': '0'
  })
  assert.equal((await service.workhours(203)).efforts.length, 3)
  const after = await service.deleteWorkhour(203, 901)
  assert.equal(after.efforts.length, 2)
  await assert.rejects(service.deleteWorkhour(203, 901), { code: 'NOT_FOUND' })
  await assert.rejects(service.deleteWorkhour(203, 902), { code: 'NOT_FOUND' }, '不能删别的任务的记录')
  assert.ok(fake.efforts.some(item => item.id === 902))
  assert.deepEqual((await service.workhours(204)).efforts, [])
})

test('delete confirms that the record is really gone', async () => {
  const { fake, service } = await loggedIn({ confirmDelete: true })
  assert.deepEqual((await service.deleteWorkhour(203, 901)).efforts, [])
  assert.equal(fake.paths('/task-deleteWorkhour-901').length, 2)
})

test('one invalid row rejects the whole submission', async () => {
  const { fake, service } = await loggedIn()
  fake.requests.length = 0
  const good = { date: '2026-12-01', work: 'a', consumed: '1', left: '2' }
  const cases = [
    [{ consumed: '' }, /第 2 行：耗时/],
    [{ consumed: '0' }, /第 2 行：耗时/],
    [{ consumed: 'abc' }, /第 2 行：耗时/],
    [{ left: '' }, /第 2 行：剩余/],
    [{ left: '-1' }, /第 2 行：剩余/],
    [{ date: '' }, /第 2 行：请填写日期/],
    [{ date: '2026-02-30' }, /第 2 行：请填写日期/]
  ]
  for (const [patch, reason] of cases)
    await assert.rejects(service.addWorkhours(203, [good, { ...good, ...patch }]), reason)
  await assert.rejects(service.addWorkhours(203, []), /至少填写一行/)
  assert.equal(fake.requests.length, 0)
  assert.equal(checkWorkhours([{ ...good, left: '0' }])[0].left, 0)
})

// ---------- Agent 工具 ----------

/** 工具输出声明用到的那部分 JSON Schema。dsh 会拒绝多出来的字段。 */
function checkSchema(schema, value, at = '$') {
  if (schema.type === 'array') {
    assert.ok(Array.isArray(value), at)
    value.forEach((item, index) => checkSchema(schema.items, item, `${at}[${index}]`))
  } else if (schema.type === 'object') {
    assert.equal(schema.additionalProperties, false, at)
    for (const key of schema.required) assert.ok(key in value, `${at}.${key} 缺失`)
    for (const [key, item] of Object.entries(value)) {
      assert.ok(schema.properties[key], `${at}.${key} 没有声明`)
      checkSchema(schema.properties[key], item, `${at}.${key}`)
    }
  } else if (schema.type === 'integer') assert.ok(Number.isInteger(value), `${at} = ${value}`)
  else assert.equal(typeof value, schema.type, at)
}

async function agentTools(options) {
  const { fake, service } = await loggedIn(options)
  const tools = Object.fromEntries(createTools(new AgentQueries(service)).map(tool => [tool.name, tool]))
  const run = async (name, args = {}, signal = new AbortController().signal) => {
    const tool = tools['myco_zentao_' + name]
    const value = await tool.execute(args, { signal })
    checkSchema(tool.output.schema, value)
    const text = tool.output.render(args, value).map(block => block.text).join('\n')
    assert.doesNotMatch(text, /undefined|NaN|\[object/)
    return { value, text }
  }
  return { fake, service, tools, run }
}

test('agent tools keep their names and declared output', async () => {
  const { tools, run } = await agentTools()
  assert.deepEqual(Object.keys(tools), [
    'myco_zentao_status',
    'myco_zentao_products',
    'myco_zentao_executions',
    'myco_zentao_iteration_items',
    'myco_zentao_item_detail'
  ])
  assert.equal((await run('status')).value.loggedIn, true)
  assert.deepEqual(
    (await run('products', { search: '桌面' })).value.products.map(item => item.id),
    [1]
  )
  const { executions } = (await run('executions')).value
  assert.deepEqual(
    executions.map(item => item.id),
    [8, 5, 6],
    '已关闭的迭代也要能查到'
  )
  assert.equal(executions[1].projectName, '示例项目')
  for (const [kind, id] of [
    ['story', 101],
    ['bug', 301],
    ['task', 202]
  ]) {
    const { value, text } = await run('item_detail', { kind, id })
    assert.equal(value.item.id, id)
    assert.ok(value.actions.length)
    assert.match(text, new RegExp(`/${kind}-view-${id}\\.html`))
  }
})

test('agent item queries filter without changing what the panel remembers', async () => {
  const { service, run } = await agentTools()
  await service.choose(5, [2])
  const scope = { productId: 1, iterationId: 5 }
  const { value, text } = await run('iteration_items', scope)
  assert.deepEqual(value.product, { id: 1, name: '桌面端' })
  assert.equal(value.execution.name, '桌面端 2.1 迭代')
  assert.deepEqual([value.counts.stories, value.counts.bugs, value.counts.tasks], [2, 5, 7], '含已关闭的')
  assert.equal(value.bugs[0].descText, undefined)
  assert.match(text, /需求（2 条）/)
  const some = (await run('iteration_items', { ...scope, kinds: ['task'], status: 'doing', limitPerKind: 2 })).value
  assert.deepEqual([some.stories, some.bugs, some.tasks.length, some.truncated], [[], [], 2, true])
  const full = (await run('iteration_items', { ...scope, kinds: ['bug'], includeDetails: true })).value
  assert.match(full.bugs.find(item => item.id === 301).stepsText, /打开页面/)
  assert.equal(service.status().lastExecutionId, 5)
  assert.deepEqual((await service.execution(5)).selected, [2], '用户在面板里选的产品不变')
  assert.deepEqual((await run('status')).value.lastProductId, 2)
})

test('agent item detail carries the hours of a story', async () => {
  const { fake, run } = await agentTools({ storyTasks: false })
  const full = (await run('item_detail', { kind: 'story', id: 101 })).value
  assert.deepEqual([full.item.consumed, full.item.left], [5, 7])
  assert.ok(!full.fields.some(item => item.label === '工时说明'))
  fake.emptyDetails = { 'tasks/202': 403 }
  const partial = (await run('item_detail', { kind: 'story', id: 101 })).value
  assert.ok(partial.fields.some(item => item.label === '工时说明'), '没读全时要说明')
})

test('agent tools stop when the call is cancelled', async () => {
  const { run } = await agentTools()
  const signal = AbortSignal.abort(new Error('用户取消'))
  for (const [name, args] of [
    ['products', {}],
    ['executions', {}],
    ['iteration_items', { productId: 1, iterationId: 5 }],
    ['item_detail', { kind: 'bug', id: 301 }]
  ])
    await assert.rejects(run(name, args, signal), /用户取消/, name)
})

test('agent tools explain a missing login', async () => {
  const tools = createTools(new AgentQueries(new ZentaoService()))
  const exec = { signal: new AbortController().signal }
  assert.deepEqual(await tools[0].execute({}, exec), {
    configured: false,
    baseUrl: '',
    account: '',
    loggedIn: false,
    lastProductId: 0,
    lastIterationId: 0
  })
  await assert.rejects(tools[1].execute({}, exec), { code: 'NOT_CONFIGURED' })
})

// ---------- 界面纯函数 ----------

const ui = loadUi()

test('overdue only counts unfinished items past the deadline', () => {
  const today = '2026-12-14'
  const days = (status, deadline) => ui.overdueDays({ status, deadline }, today)
  assert.equal(days('doing', '2026-12-13'), 1)
  assert.equal(days('wait', '2026-11-14'), 30)
  assert.equal(days('doing', '2026-12-14'), 0, '今天到期不算逾期')
  assert.equal(days('done', '2026-12-01'), 0)
  assert.equal(days('closed', '2026-12-01'), 0)
  assert.equal(days('doing', ''), 0)
  const match = (filter, status, deadline = '') => ui.matchStatus({ status, deadline }, filter, today)
  assert.equal(match('today', 'doing', today), true)
  assert.equal(match('today', 'done', today), false)
  assert.equal(match('overdue', 'doing', '2026-12-13'), true)
  assert.equal(match('done', 'closed'), true)
  assert.equal(match('wait', 'doing'), false)
  assert.equal(match('all', 'cancel'), true)
  assert.equal(match('undone', 'doing'), true)
  for (const status of ['done', 'closed', 'cancel']) assert.equal(match('undone', status), false, status)
  for (const status of ['wait', 'doing', 'done', 'cancel']) assert.equal(match('unclosed', status), true, status)
  assert.equal(match('unclosed', 'closed'), false)
  assert.equal(match('unclosed', 'resolved'), true, '已解决的 Bug 仍是未关闭')
  assert.equal(match('reviewing', 'reviewing'), true)
})

test('status color tells work in progress from finished work', () => {
  const tones = names => names.map(ui.statusTone)
  assert.deepEqual(new Set(tones(['active', 'doing'])), new Set(['going']))
  assert.deepEqual(new Set(tones(['reviewing', 'changing', 'changed', 'pause'])), new Set(['hold']))
  assert.deepEqual(new Set(tones(['resolved', 'done'])), new Set(['done']))
  assert.deepEqual(new Set(tones(['draft', 'wait', 'closed', 'cancel', 'custom'])), new Set(['']))
  assert.equal(ui.priTone({ status: 'active', pri: 1 }), 'p1')
  assert.equal(ui.priTone({ status: 'wait', pri: 2 }), 'p2')
  assert.equal(ui.priTone({ status: 'doing', pri: 3 }), '')
  assert.equal(ui.priTone({ status: 'closed', pri: 1 }), '', '做完的不再突出')
})

test('stories, bugs and tasks share one filter', () => {
  const today = '2026-12-14'
  const item = {
    id: 1024,
    title: '桌面端支持 List<T> 展示',
    status: 'active',
    deadline: '',
    mine: false,
    openedDate: '2026-12-10 09:30'
  }
  const match = (filter, patch = {}) =>
    ui.matchItem({ ...item, ...patch }, { ...ui.DEFAULT_FILTERS.story, ...filter }, today)
  assert.equal(match({}), true)
  assert.equal(match({ mine: true }), false)
  assert.equal(match({ mine: true }, { mine: true }), true)
  assert.equal(match({ status: 'unclosed' }), true)
  assert.equal(match({ status: 'unclosed' }, { status: 'closed' }), false)
  assert.equal(match({ range: '7d' }), true)
  assert.equal(match({ range: '7d' }, { openedDate: '2026-12-07 23:59' }), false)
  assert.equal(match({ range: '7d' }, { openedDate: '' }), false, '没有创建时间的不算在范围内')
  for (const keyword of ['桌面', 'list<t>', '1024', '#1024', '#10', ' 展示  桌面 ', '   '])
    assert.equal(match({ keyword }), true, keyword)
  for (const keyword of ['网页', '桌面 网页', '24', '#24', '1024桌面']) assert.equal(match({ keyword }), false, keyword)
  assert.equal(match({ keyword: '桌面', mine: true }), false, '和其他筛选同时生效')
  for (const kind of ['story', 'bug', 'task']) {
    const values = ui.STATUS_OPTIONS[kind].map(option => option.value)
    assert.deepEqual(values.slice(0, 2), ['all', 'unclosed'], `${kind} 的前两项一致`)
    assert.equal(ui.STATUS_OPTIONS[kind][1].label, '未关闭')
    assert.equal(ui.DEFAULT_FILTERS[kind].status, 'unclosed')
  }
})

test('over budget counts consumed beyond the estimate', () => {
  const over = (estimate, consumed) => ui.overBudget({ estimate, consumed })
  assert.equal(over(3, 5), 2)
  assert.equal(over(8, 9.5), 1.5)
  assert.equal(over(0.1, 0.3), 0.2)
  assert.equal(over(8, 8), 0)
  assert.equal(over(8, 1), 0)
  assert.equal(over(0, 6), 0, '没填预计的不算超')
})

test('a new task row repeats the one above', () => {
  const options = {
    types: [
      { id: 'design', name: '设计' },
      { id: 'devel', name: '开发' }
    ],
    assignedTo: 'demo',
    estStarted: '2026-12-15',
    deadline: ''
  }
  const first = ui.nextTaskRow(options)
  assert.deepEqual(first, {
    name: '',
    type: 'devel',
    assignedTo: 'demo',
    estimate: '',
    estStarted: '2026-12-15',
    deadline: '',
    desc: ''
  })
  const last = {
    ...first,
    name: '甲',
    type: 'design',
    assignedTo: '',
    estimate: '4',
    deadline: '2026-12-18',
    desc: '乙'
  }
  assert.deepEqual(ui.nextTaskRow(options, last), { ...last, name: '', estimate: '', desc: '' })
  assert.equal(ui.nextTaskRow({ ...options, types: [{ id: 'deploy', name: '实施' }] }).type, 'deploy')
})

test('a choice survives a product change only when it still exists', () => {
  const options = [{ id: '1' }, { id: '2' }]
  assert.equal(ui.keepChoice('2', options, '1'), '2')
  assert.equal(ui.keepChoice('7', options, '1'), '1')
  assert.equal(ui.keepChoice('', options, '9'), '')
})

test('attachments stop at the limits and say which one was left out', () => {
  const file = (name, size = 1) => ({ name, size })
  const ten = Array.from({ length: 10 }, (_, i) => file(`${i}.png`))
  assert.deepEqual(ui.addUploads([], [file('a.png')]), { files: [file('a.png')], error: '' })
  const full = ui.addUploads(ten, [file('多.png')])
  assert.equal(full.files.length, 10)
  assert.match(full.error, /最多 10 个，「多.png」/)
  const big = ui.addUploads([file('a', 15 * 1024 * 1024)], [file('b', 6 * 1024 * 1024), file('c')])
  assert.deepEqual(
    big.files.map(item => item.name),
    ['a', 'c']
  )
  assert.match(big.error, /20 MB，「b」/)
  assert.match(ui.addUploads([], [file('空.txt', 0)]).error, /空文件/)
})

test('created range starts from the right day', () => {
  assert.equal(ui.openedAfter('all', '2026-12-14'), '')
  assert.equal(ui.openedAfter('7d', '2026-12-14'), '2026-12-08')
  assert.equal(ui.openedAfter('year', '2026-12-14'), '2026-01-01')
})

test('chat prompt keeps activity oldest first and says what was left out', async () => {
  const text = ui.itemToMarkdown(await manyActions())
  assert.match(text, /## 最近动态\n\n（按时间先后，更早的 7 条省略）\n- 2026-11-08 10:00 李四：动态 18\n/)
  assert.match(text, /- 2026-11-25 10:00 李四：动态 30\n- 2026-11-28 \d\d:30 李四：动态 31/)
})

test('items turn into a chat prompt without empty fields', async () => {
  const { service } = await loggedIn()
  const bug = await service.detail('bug', 301)
  const text = ui.itemToMarkdown(bug, '先定位原因')
  assert.match(text, /^# 禅道 Bug #301 登录后页面空白\n/)
  assert.match(text, /- 严重程度：2\n/)
  assert.match(text, /## 重现步骤\n\n\[步骤\]/)
  assert.match(text, /## 最近动态\n\n- /)
  assert.match(text, /## 处理要求\n\n先定位原因\n\n请先阅读以上背景/)
  assert.doesNotMatch(text, /截止日期|## 描述|undefined|：\n/)
  assert.equal(ui.collectImages(bug).length, 3, '同一张图只带一次')
  const first = await service.detail('story', 101)
  assert.match(ui.itemToMarkdown(first), /- 工时：预计 3 \/ 消耗和剩余正在读取…\n/, '没取到时不能写成 0 小时')
  assert.match(ui.itemToMarkdown({ ...first, taskHours: 'failed' }), /- 工时：预计 3 \/ 消耗和剩余没有读到\n/)
  const story = ui.itemToMarkdown(ui.withStoryTasks(first, await service.storyTasks(101)))
  assert.match(story, /- 工时：预计 3 \/ 消耗 5 \/ 剩余 7\n/)
  assert.match(story, /## 描述\n\n作为成员/)
  assert.match(story, /## 需求下的任务\n\n- #201 工作台父任务（进行中，演示账号）/)
  assert.doesNotMatch(story, /处理要求|重现步骤|严重程度/)
  const task = ui.itemToMarkdown(await service.detail('task', 202))
  assert.match(task, /- 工时：预计 4 \/ 消耗 4 \/ 剩余 0/)
  assert.match(task, /- 关联需求：#101 桌面端对接禅道/)
  assert.match(task, /- 父任务：#201 工作台父任务/)
  const parent = ui.itemToMarkdown(await service.detail('task', 201))
  assert.match(parent, /## 子任务\n\n- #202 登录页（已完成，演示账号）\n- #203 列表页/)
})

test('sub tasks outside the story of their parent are pointed out', async () => {
  const { fake, service } = await loggedIn()
  assert.deepEqual((await itemsOf(service, 'task')).mismatches, {}, '父任务没有关联需求时不算')
  const change = (id, patch) =>
    Object.assign(
      fake.tasks.find(item => item.id === id),
      patch
    )
  // 新版禅道的父任务 parent 是 0，需求的任务页里没有 isParent，只能靠带着的子任务认
  change(201, { parent: 0, isParent: 1 })
  change(202, { story: 102 })
  change(203, { story: 0 })
  change(207, { story: 102 })
  const { mismatches, storyHours } = await itemsOf(service, 'task', [2], { refresh: true })
  assert.deepEqual(
    mismatches,
    {
      201: { text: '子任务 #202、#203 不在需求 #101 下', isParent: true },
      202: { text: '父任务 #201 属于需求 #101，这条属于需求 #102', isParent: false },
      203: { text: '父任务 #201 属于需求 #101，这条没有关联需求', isParent: false },
      207: { text: '子任务 #208 不在需求 #102 下', isParent: true },
      208: { text: '父任务 #207 属于需求 #102，这条没有关联需求', isParent: false }
    },
    '不受产品筛选影响'
  )
  // 需求的任务页里看不出 201 是父任务，补上以后和列表一致
  const detail = ui.withStoryTasks(await service.detail('story', 101), await service.storyTasks(101))
  assert.deepEqual([detail.item.consumed, detail.item.left, detail.tasks[0].isParent], [5, 7, false])
  const fixed = ui.fixParents(detail, mismatches)
  assert.equal(storyHours[101], undefined)
  assert.deepEqual([fixed.item.consumed, fixed.item.left, fixed.tasks.map(item => item.isParent)], [0, 0, [true]])
  assert.equal(ui.fixParents(detail, {}), detail)
  const pending = ui.fixParents({ ...detail, taskHours: 'pending' }, mismatches)
  assert.deepEqual([pending.item.consumed, pending.tasks[0].isParent], [5, true], '工时还没读到时不动合计')
})

test('story tasks keep their order and report what is missing', () => {
  const task = (id, consumed = 0) => ({ id, consumed })
  const story = { item: { id: 1, estimate: 3 }, tasks: [task(3), task(1), task(2)], taskHours: 'pending' }
  const read = { tasks: [task(1, 5), task(2, 6), task(4, 7)], consumed: 18, left: 2, unread: [] }
  const merged = ui.withStoryTasks(story, read)
  assert.deepEqual(
    merged.tasks.map(item => [item.id, item.consumed]),
    [
      [3, 0],
      [1, 5],
      [2, 6],
      [4, 7]
    ]
  )
  assert.equal(merged.taskHours, 'partial', '3 没有取到工时')
  assert.deepEqual([merged.item.consumed, merged.item.left], [18, 2])
  assert.equal(story.taskHours, 'pending', '不改动原来的对象')
  assert.equal(ui.withStoryTasks({ ...story, tasks: [task(1)] }, read).taskHours, 'ready')
  const partly = ui.withStoryTasks(story, { ...read, unread: [2] })
  assert.deepEqual([partly.taskHours, partly.unread], ['partial', [2, 3]])
  assert.deepEqual(
    [1, 2, 3].map(id => ui.hoursUnread(partly, id)),
    [false, true, true],
    '只有没读到的那几条不显示指派人和工时'
  )
  const hours = ui.detailFields({ ...partly, links: {}, fields: [] }).find(field => field.label === '工时')
  assert.equal(hours.value, '预计 3 / 消耗 18 / 剩余 2（有 2 个任务没有读到，消耗和剩余偏少）')
})

test('items offer what can be done now, and only the common actions in the list', () => {
  const names = (extra, inList) =>
    ui
      .itemActions({ status: 'active', isParent: false, canAddTask: false, ...extra }, inList)
      .map(action => action.label)
      .join(' ')
  assert.equal(names({ kind: 'story', canAddTask: true }), '新建对话 建任务')
  assert.equal(names({ kind: 'story', status: 'draft' }), '新建对话')
  assert.equal(names({ kind: 'task', status: 'doing' }), '新建对话 工时')
  assert.equal(names({ kind: 'task', isParent: true, canAddTask: true }), '新建对话 建子任务')
  assert.equal(names({ kind: 'bug' }), '新建对话 备注 指派 解决')
  assert.equal(names({ kind: 'bug', status: 'resolved' }), '新建对话 备注 指派')
  assert.equal(names({ kind: 'bug', status: 'closed' }), '新建对话 备注')

  assert.equal(names({ kind: 'bug' }, true), '新建对话 指派', '备注和解决只放在详情里')
  assert.equal(names({ kind: 'bug', status: 'closed' }, true), '新建对话')
  assert.equal(names({ kind: 'story', canAddTask: true }, true), '新建对话 建任务')
  assert.equal(names({ kind: 'task', status: 'doing' }, true), '新建对话 工时')
})

test('sub tasks follow their parent in the list', () => {
  const item = (id, parentId = 0, isParent = false) => ({ id, parentId, isParent, title: `任务 ${id}` })
  // 顶层按创建时间倒序：父任务 206 比 201 新
  const all = [
    item(206, 0, true),
    item(208, 207),
    item(207, 206, true),
    item(205),
    item(203, 201),
    item(201, 0, true),
    item(202, 201)
  ]
  const rows = ui.nestTasks(all, all)
  assert.deepEqual(
    rows.map(row => `${'  '.repeat(row.depth)}${row.id}`),
    ['206', '  207', '    208', '205', '201', '  202', '  203']
  )
  assert.equal(rows.find(row => row.id === 201).childCount, 2)
  assert.equal(rows.find(row => row.id === 202).parentTitle, '', '挂在父任务下面时不用再写属于谁')
  // 父任务被筛掉：子任务留在顶层，带上父任务标题
  const mine = ui.nestTasks([item(203, 201), item(205)], all)
  assert.deepEqual(
    mine.map(row => [row.id, row.depth, row.parentTitle]),
    [
      [203, 0, '任务 201'],
      [205, 0, '']
    ]
  )
  // 数据成环也不丢条目
  const loop = [item(1, 2), item(2, 1)]
  assert.deepEqual(
    ui
      .nestTasks(loop, loop)
      .map(row => row.id)
      .sort(),
    [1, 2]
  )
})

test('presets keep the newest twelve', () => {
  const storage = value => ({ getItem: () => value })
  assert.deepEqual(ui.readPresets(storage(null)), ui.DEFAULT_PRESETS)
  assert.deepEqual(ui.readPresets(storage('{broken')), ui.DEFAULT_PRESETS)
  assert.deepEqual(ui.readPresets(storage('[]')), [], '全部删除后不再补默认值')
  let list = []
  for (let index = 1; index <= 14; index += 1) list = ui.addPreset(list, `指令 ${index}`)
  assert.equal(list.length, ui.MAX_PRESETS)
  assert.equal(list[0], '指令 14')
  assert.equal(ui.addPreset(list, ' 指令 10 ')[0], '指令 10')
  assert.equal(ui.addPreset(list, '指令 10').length, 12)
  assert.equal(ui.addPreset(list, '  '), list)
  const old = [
    { id: 'p1', text: '旧的', at: 1 },
    { id: 'p2', text: '新的', at: 2 }
  ]
  assert.deepEqual(ui.readPresets(storage(JSON.stringify(old))), ['新的', '旧的'], '0.2 版存的也能读')
})

test('search history keeps the newest ten and survives broken storage', () => {
  const read = value => ui.readSearches({ getItem: () => value }, ui.SEARCH_KEYS.story)
  for (const broken of [null, '{broken', '{}', 'null']) assert.deepEqual(read(broken), [])
  assert.deepEqual(read('["登录",1,null]'), ['登录'])
  assert.equal(new Set(Object.values(ui.SEARCH_KEYS)).size, 4, '各标签和关键词框分开存')
  let list = []
  for (let index = 1; index <= 25; index += 1) list = ui.addSearch(list, `词 ${index}`)
  assert.deepEqual([list.length, list[0], list.at(-1)], [ui.MAX_SEARCHES, '词 25', '词 16'])
  assert.deepEqual(ui.matchSearches(['Login 超时', '登录', 'SSO login'], 'LOGIN'), ['Login 超时', 'SSO login'])
  assert.deepEqual(ui.matchSearches(['登录'], '  '), ['登录'], '清空后列出全部')
  assert.deepEqual(ui.addSearch(['SSO', 'Login'], 'login'), ['login', 'SSO'], '搜索不分大小写，只留一条')
  assert.deepEqual(ui.addPreset(['Fix it'], 'fix it'), ['fix it', 'Fix it'], '预设按原文比较')
})

test('the divider keeps both sides readable and comes back after restart', () => {
  const read = value => ui.readSplit({ getItem: key => (key === ui.SPLIT_KEY ? value : null) })
  assert.equal(ui.splitAt(700, 1400), 50)
  assert.equal(ui.splitAt(-50, 1000), 34, '列表不小于 340 像素')
  assert.equal(ui.splitAt(5000, 1000), 64, '详情不小于 360 像素')
  assert.equal(read(String(ui.splitAt(555, 1000))), 55.5)
  for (const broken of [null, '', 'abc', '0', '-5', '100']) assert.equal(read(broken), 40)
  assert.equal(ui.splitWidth(55.5), 'clamp(340px, 55.5%, calc(100% - 360px))')
})

test('tab and filters come back after restart', () => {
  const storage = value => ({ getItem: key => (key === ui.VIEW_KEY ? value : null) })
  const defaults = {
    tab: 'story',
    summary: false,
    filters: ui.DEFAULT_FILTERS,
    pageSizes: { story: 20, bug: 20, task: 20 }
  }
  assert.deepEqual(ui.readView(storage(null)), defaults)
  assert.deepEqual(ui.readView(storage('{broken')), defaults)
  assert.deepEqual(ui.readView(storage('[1]')), defaults)
  const saved = {
    tab: 'task',
    summary: true,
    filters: {
      story: { keyword: '', status: 'unclosed', range: '30d', mine: true },
      bug: { keyword: '', status: 'resolved', range: '7d', mine: false },
      task: { keyword: '', status: 'overdue', range: 'year', mine: false }
    },
    pageSizes: { story: 10, bug: 100, task: 50 }
  }
  assert.deepEqual(ui.readView(storage(ui.viewToJson(saved))), saved)
  for (const pageSizes of [null, 5, 'x', { story: 7, bug: '50', task: -1 }])
    assert.deepEqual(ui.readView(storage(JSON.stringify({ pageSizes }))).pageSizes, defaults.pageSizes)
  const searching = {
    ...saved,
    filters: { ...saved.filters, bug: { ...saved.filters.bug, keyword: '登录', keywordField: '回归' } }
  }
  assert.doesNotMatch(ui.viewToJson(searching), /登录|回归/, '搜索框里填的只管当次')
  assert.deepEqual(ui.readView(storage(ui.viewToJson(searching))), saved)
  // 选项改名或删掉后，只把那一项退回默认值
  const stale = ui.readView(
    storage(JSON.stringify({ tab: 'case', filters: { bug: { status: 'overdue', range: '2y', mine: 'yes' }, task: 1 } }))
  )
  assert.equal(stale.tab, 'story')
  assert.deepEqual(stale.filters.bug, ui.DEFAULT_FILTERS.bug, 'Bug 没有「已逾期」')
  assert.deepEqual(stale.filters.task, ui.DEFAULT_FILTERS.task)
  // 读回的是副本，改了不影响默认值
  ui.readView(storage(null)).filters.task.mine = false
  assert.equal(ui.DEFAULT_FILTERS.task.mine, true)
})
