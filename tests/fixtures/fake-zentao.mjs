/**
 * 假禅道服务，行为参照禅道 21.7：REST v1 未登录返回 401，网页未登录跳转 user-login，
 * 网页 JSON 外面再包一层字符串。测试直接引用；调界面时单独启动：
 *
 *   node tests/fixtures/fake-zentao.mjs          地址 http://127.0.0.1:3199/zentao
 *   账号 demo，密码 demo-pass
 *
 * 可加参数：--web-only 没有 REST 登录接口；--no-lists 没有迭代级需求和任务接口
 */
import http from 'node:http'
import zlib from 'node:zlib'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'

const ROOT = '/zentao'
const md5 = text => createHash('md5').update(text).digest('hex')

function crc32(bytes) {
  let crc = ~0
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  return ~crc >>> 0
}

/** 生成一张带色带的 PNG，方便在界面上看出截图是否显示、能否放大。 */
export function makePng(width = 640, height = 360, tint = 90) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const size = Buffer.alloc(4)
    const crc = Buffer.alloc(4)
    size.writeUInt32BE(data.length)
    crc.writeUInt32BE(crc32(body))
    return Buffer.concat([size, body, crc])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  const rows = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const at = y * (width * 3 + 1) + 1 + x * 3
      const band = (Math.floor(x / 40) + Math.floor(y / 40)) % 2 ? 40 : 0
      rows.set([tint + band, 120 + Math.floor((x / width) * 100), 200 - band], at)
    }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0))
  ])
}

const day = offset => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10)
const stamp = offset => `${day(offset)}T02:30:00Z`
const people = { demo: '演示账号', zhang: '张三', li: '李四' }
// 团队改过名称、加过自己的方案：external 不叫「外部原因」，叫这个名字的是 other
const resolutionList = {
  '': '',
  bydesign: '设计如此',
  duplicate: '重复Bug',
  external: '无效Bug',
  fixed: '已解决',
  tostory: '转为需求',
  newresolve: '开发版已解决',
  other: '外部原因'
}
export const person = account => ({ account, realname: people[account] })

function seed() {
  const actions = [
    { id: 1, actor: person('zhang'), date: stamp(-5), desc: '创建', comment: '' },
    {
      id: 2,
      actor: person('li'),
      date: stamp(-2),
      desc: '添加备注',
      comment: `<p>补一张图</p><img src="${ROOT}/file-read-12.png" />`
    }
  ]
  const executions = [
    { id: 8, name: '已结束的迭代', status: 'closed', begin: day(-60), end: day(-30), products: [{ id: 1 }] },
    {
      id: 5,
      name: '桌面端 2.1 迭代',
      status: 'doing',
      begin: day(-10),
      end: day(10),
      products: [{ id: 1 }, { id: 2 }]
    },
    { id: 6, name: '控制面优化', status: 'wait', begin: day(3), end: day(20), products: { 3: { id: 3 } } }
  ].map(row => ({ ...row, project: { id: 2, name: '示例项目' } }))
  const products = [
    { id: 1, name: '桌面端', status: 'normal' },
    { id: 2, name: '网页端', status: 'normal' },
    { id: 3, name: '控制面', status: 'normal' }
  ]
  const task = (id, name, extra = {}) => ({
    id,
    name,
    status: 'wait',
    pri: 3,
    product: 1,
    execution: 5,
    story: 101,
    storyTitle: '桌面端对接禅道',
    parent: 0,
    assignedTo: person('demo'),
    openedBy: person('zhang'),
    openedDate: stamp(-id + 190),
    deadline: day(5),
    estimate: 8,
    consumed: 0,
    left: 8,
    type: 'devel',
    desc: `<p>${name}的说明</p>`,
    actions,
    ...extra
  })
  const tasks = [
    task(201, '工作台父任务', { status: 'doing', parent: -1, estimate: 12, consumed: 5, left: 7 }),
    task(202, '登录页', { parent: 201, parentName: '工作台父任务', status: 'done', estimate: 4, consumed: 4, left: 0 }),
    task(203, '列表页', {
      parent: 201,
      status: 'doing',
      deadline: day(-3),
      estimate: 8,
      consumed: 1,
      left: 7,
      // 禅道不认识 webp，extension 存成 txt；任务的附件是数组
      files: [{ id: 16, title: '现场截图.webp', name: '现场截图.webp', extension: 'txt', size: 900 }]
    }),
    task(204, '写接口文档', { product: 2, story: 102, deadline: day(0), assignedTo: person('zhang') }),
    task(205, '不归属产品的杂项', { product: 0, story: 0, deadline: '0000-00-00', consumed: 9.5, left: 0.5 }),
    // 新版禅道：父任务用 isParent 标记，parent 填上一级编号，可以多层
    task(206, '导出功能', { story: 0, isParent: 1, assignedTo: person('zhang'), estimate: 6, consumed: 2, left: 4 }),
    task(207, '导出 CSV', { story: 0, parent: 206, isParent: 1, status: 'doing', consumed: 2, left: 4 }),
    task(208, '处理中文编码', { story: 0, parent: 207, status: 'doing', consumed: 2, left: 4 }),
    ...Array.from({ length: 25 }, (_, i) => task(210 + i, `批量任务 ${i + 1}`, { story: 0, product: 2 }))
  ]
  const story = (id, title, extra = {}) => ({
    id,
    title,
    status: 'active',
    stage: 'developing',
    pri: 1,
    product: 1,
    assignedTo: person('zhang'),
    openedBy: person('li'),
    openedDate: stamp(-id + 90),
    estimate: 3,
    spec: `<p>作为成员，我想在桌面里看需求 &amp; 处理 Bug。</p><ul><li>登录</li><li>列表</li></ul>`,
    verify: '<p>能登录、能看列表</p>',
    actions,
    ...extra
  })
  const stories = [
    story(101, '桌面端对接禅道', {
      files: {
        14: { id: 14, title: '验收标准.xlsx', name: '验收标准.xlsx', extension: 'xlsx', size: 2048 },
        // 旧版禅道的标题不带扩展名
        15: { id: 15, title: '接口说明 v1.2', extension: 'pdf', size: 512 }
      }
    }),
    story(102, '网页端 List&lt;T&gt; 展示错位', { product: 2, status: 'draft', pri: 2 }),
    story(103, '已完成的需求', { status: 'closed' })
  ]
  const bug = (id, title, extra = {}) => ({
    id,
    title,
    status: 'active',
    pri: 2,
    severity: 2,
    product: 1,
    execution: 5,
    type: 'codeerror',
    openedBuild: 'trunk',
    assignedTo: person('demo'),
    openedBy: person('li'),
    openedDate: stamp(-(id % 40)),
    steps: '<p>[步骤]</p><p>打开页面</p><p>[结果]</p><p>页面空白</p><img src="{11.png}" alt="" />',
    keywords: '',
    files: {},
    actions,
    ...extra
  })
  const bugs = [
    bug(301, '登录后页面空白', {
      openedDate: stamp(0),
      keywords: '工作台 Login&amp;SSO',
      files: {
        13: { id: 13, title: '附件截图.png', extension: 'png', size: 1200 },
        17: { id: 17, title: '操作录屏.mp4', extension: 'mp4', size: 246_000_000 },
        18: { id: 18, title: '已经丢失的日志.zip', extension: 'zip', size: 4096 }
      }
    }),
    bug(302, '描述里放了危险图片', {
      openedDate: stamp(0),
      steps:
        `<p>这条用来确认图片白名单</p><img src="${ROOT}/task-deleteWorkhour-901.json" />` +
        `<img src="index.php?m=task&amp;f=deleteWorkhour&amp;effortID=901" /><img src="http://example.invalid/a.png" />`
    }),
    bug(303, '已解决的 Bug', {
      status: 'resolved',
      resolution: 'fixed',
      resolvedBy: person('demo'),
      keywords: '工作台,回归'
    }),
    bug(304, '已关闭的 Bug', { status: 'closed', resolution: 'bydesign', closedBy: person('li') }),
    bug(305, '指派给别人的 Bug', { assignedTo: person('zhang') }),
    ...Array.from({ length: 40 }, (_, i) => bug(310 + i, `网页端 Bug ${i + 1}`, { product: 2 }))
  ]
  const efforts = [
    { id: 901, task: 203, date: day(-1), account: 'demo', work: '搭列表框架', consumed: 1, left: 7 },
    { id: 902, task: 202, date: day(-2), account: 'demo', work: '完成登录', consumed: 4, left: 0 }
  ]
  /** 本人的动态，从新到旧 */
  const dynamics = [
    { id: 702, objectType: 'task', objectID: '203', action: 'recordworkhour', extra: '7', day: day(-1) },
    { id: 701, objectType: 'task', objectID: '202', action: 'recordworkhour', extra: '0', day: day(-2) }
  ]
  return { executions, products, tasks, stories, bugs, efforts, dynamics }
}

export async function startFakeZentao(options = {}) {
  const fake = {
    tokenApi: true,
    listApi: true,
    /** 会话失效时的表现：'status' 为 401 或跳转，'body' 为 200 加「登录已超时」 */
    expiredAs: 'status',
    /** bug-assignTo 接口是否存在 */
    assignTo: true,
    /** 删除工时是否要带 -yes 确认 */
    confirmDelete: false,
    /** 任务类型的语言接口是否存在 */
    langApi: true,
    /** 语言接口正常，但没有给解决方案 */
    noResolutions: false,
    /** 迭代受限成员打不开批量建任务页 */
    limited: false,
    /** 没有提需求、提 Bug 的权限 */
    denied: false,
    /** 当前账号提需求是否必须评审 */
    forceReview: true,
    /** 分了分支或平台的产品：{ 产品编号: { type, names: { 编号: 名称 }, linked: [迭代关联的编号] } } */
    branches: {},
    /** REST 详情出错、返回空内容的条目：{ 'bugs/303': 状态码 }。网页数据照常 */
    emptyDetails: {},
    /** 需求下的任务列表页：true 正常，false 没有这个页面，'noHours' 有但不带工时，'denied' 没有权限 */
    storyTasks: true,
    /** 下载附件时只给一半就断开 */
    breakDownload: false,
    /** 附件都存不下来，但仍然报告成功 */
    dropFiles: false,
    /** 会话里的当前项目，只在打开迭代页时更新；需求加入迭代时会一并挂到它下面 */
    sessionProject: 99,
    /** 写操作的固定返回：{result:'fail', message} 或 'hang'（不响应） */
    writeReply: undefined,
    maxPage: 200,
    /** 翻页参数不管用，每次都回第一页 */
    stuckPage: false,
    /** 动态每页至少这么多条，按整天补齐 */
    dynamicPage: 50,
    account: 'demo',
    password: 'demo-pass',
    /** 只有网页登录被拒时的原因，例如开了登录验证码；REST 登录不受影响 */
    webRefusal: '',
    ...options,
    ...seed(),
    requests: [],
    tokens: new Set(),
    sessions: new Set(),
    /** 附件内容，按编号。18 只有记录，没有文件 */
    files: {
      11: makePng(),
      12: makePng(400, 200, 30),
      13: makePng(300, 300, 160),
      14: Buffer.alloc(2048, 'x'),
      15: Buffer.alloc(512, 'p'),
      16: makePng(200, 120, 60),
      17: Buffer.alloc(64 * 1024, 'v')
    }
  }
  let counter = 0
  let random = ''

  /** 让所有会话失效，模拟禅道重启或超时。 */
  fake.expire = () => {
    fake.tokens.clear()
    fake.sessions.clear()
  }
  fake.paths = filter => fake.requests.map(item => item.method + ' ' + item.path).filter(item => item.includes(filter))
  fake.last = filter => fake.requests.findLast(item => item.path.includes(filter))

  const server = http.createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const url = new URL(req.url, 'http://zentao')
    const path = url.pathname.slice(ROOT.length)
    const bytes = Buffer.concat(chunks)
    const body = bytes.toString('utf8')
    const type = req.headers['content-type'] ?? ''
    const entries = type.startsWith('multipart/form-data')
      ? [...(await new Response(bytes, { headers: { 'content-type': type } }).formData())]
      : [...new URLSearchParams(body)]
    const form = Object.fromEntries(entries.filter(([, value]) => typeof value === 'string'))
    const uploads = entries.filter(([key, value]) => key === 'files[]' && typeof value !== 'string').map(([, v]) => v)
    fake.requests.push({ method: req.method, path: path + url.search, headers: req.headers, form, uploads })

    const json = (data, status = 200, headers = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers })
      res.end(JSON.stringify(data))
    }
    const page = data => json({ status: 'success', data: JSON.stringify(data), md5: 'x' })
    const notFound = () => json({ error: 'not found' }, 404)
    const timeout = () => json({ result: false, message: '登录已超时，请重新登入！' })

    if (path === '/api.php/v1/tokens') {
      if (!fake.tokenApi) return notFound()
      const input = JSON.parse(body)
      if (input.account !== fake.account || input.password !== fake.password)
        return json({ error: '登录失败，请检查您的用户名或密码是否填写正确。' }, 400)
      const token = `token-${++counter}`
      fake.tokens.add(token)
      return json({ token }, 201)
    }
    if (path === '/user-refreshRandom.html') {
      random = String(100000 + ++counter)
      res.writeHead(200, { 'Set-Cookie': 'zentaosid=anonymous; path=/' })
      return res.end(random)
    }
    if (path === '/user-login.html') {
      if (req.method === 'GET') return res.end('<html>用户登录 user-login</html>')
      if (fake.webRefusal) return json({ result: 'fail', message: fake.webRefusal })
      if (form.account !== fake.account || form.password !== md5(md5(fake.password) + random))
        return json({ result: 'fail', message: '登录失败，请检查您的用户名或密码是否填写正确。' })
      const session = `web-${++counter}`
      fake.sessions.add(session)
      return json({ result: 'success', load: ROOT + '/' }, 200, { 'Set-Cookie': `zentaosid=${session}; path=/` })
    }

    const session = /zentaosid=([^;]+)/.exec(req.headers.cookie ?? '')?.[1]
    const webUser = fake.sessions.has(session)

    // 需求详情里的任务只有摘要，按迭代分组
    const tasksOf = story => ({
      5: fake.tasks.filter(item => item.story === story.id).map(({ id, name, status }) => ({ id, name, status }))
    })

    if (path.startsWith('/api.php/v1/')) {
      if (!webUser && !fake.tokens.has(req.headers.token))
        return fake.expiredAs === 'body' ? timeout() : json({ error: 'Unauthorized' }, 401)
      const list = (key, rows) => {
        const size = Math.min(Number(url.searchParams.get('limit')) || 20, fake.maxPage)
        const at = (Number(url.searchParams.get('page')) || 1) - 1
        json({ page: at + 1, total: rows.length, limit: size, [key]: rows.slice(at * size, (at + 1) * size) })
      }
      const [, , , collection, id, sub] = path.split('/')
      if (collection === 'langs') {
        if (!fake.langApi) return notFound()
        if (url.searchParams.get('modules').startsWith('action,'))
          return json({
            action: {
              desc: {
                common: '$date, <strong>$action</strong> by <strong>$actor</strong>。\n',
                extra: '$date, <strong>$action</strong> as <strong>$extra</strong> by <strong>$actor</strong>。\n',
                opened: '$date, 由 <strong>$actor</strong> 创建。\n',
                assigned: '$date, 由 <strong>$actor</strong> 指派给 <strong>$extra</strong>。\n',
                resolved: '$date, 由 <strong>$actor</strong> 解决。\n'
              }
            },
            bug: {
              resolutionList,
              action: {
                resolved: {
                  main: '$date, 由 <strong>$actor</strong> 解决，方案为 <strong>$extra</strong> $appendLink。',
                  extra: 'resolutionList'
                }
              }
            }
          })
        if (url.searchParams.get('modules') === 'bug')
          return json({
            bug: {
              typeList: { '': '', codeerror: '代码错误', designdefect: '设计缺陷', mapdata: '地图数据' },
              severityList: { 1: '致命', 2: '严重', 3: '一般', 4: '建议' },
              priList: { 0: '', 1: '紧急', 2: '优先', 3: '常规', 4: '暂缓' },
              ...(!fake.noResolutions && { resolutionList })
            },
            error: {}
          })
        return json({ task: { typeList: { '': '', devel: '开发', test: '测试', deploy: '现场实施' } }, error: {} })
      }
      if (sub) {
        if (!fake.listApi) return notFound()
        if (sub === 'stories') return list('stories', id === '5' ? fake.stories : [])
        // 子任务嵌在父任务里返回，和真实接口一致；新版可以多层嵌套
        const own = id === '5' ? fake.tasks : []
        const nest = item => ({ ...item, children: own.filter(child => child.parent === item.id).map(nest) })
        return list('tasks', own.filter(item => item.parent <= 0).map(nest))
      }
      if (collection === 'bugs' && !id)
        return list(
          'bugs',
          fake.bugs.filter(item => item.product === Number(url.searchParams.get('product')))
        )
      if (!id) return fake[collection] ? list(collection, fake[collection]) : notFound()
      const row = fake[collection]?.find(item => item.id === Number(id))
      if (!row) return notFound()
      const broken = fake.emptyDetails[`${collection}/${id}`]
      if (broken) return res.writeHead(broken, { 'Content-Type': 'text/html' }).end()
      if (collection === 'bugs') return json({ ...row, openedBuild: [{ id: row.openedBuild, title: '主干' }] })
      return json(collection === 'stories' ? { ...row, tasks: tasksOf(row) } : row)
    }

    if (!webUser) {
      if (fake.expiredAs === 'body') return timeout()
      res.writeHead(302, { Location: `${ROOT}/user-login-L3plbnRhbw==.html` })
      return res.end()
    }
    const file = /^\/file-read-(\d+)\.(\w+)$/.exec(path)
    if (file) {
      if (!fake.files[file[1]]) return notFound()
      res.writeHead(200, { 'Content-Type': file[2] === 'png' ? 'image/png' : 'application/octet-stream' })
      return res.end(fake.files[file[1]])
    }
    const download = /^\/file-download-(\d+)\.html$/.exec(path)
    if (download) {
      const content = fake.files[download[1]]
      // 和真实禅道一样：文件不在了也返回 200，只是一段脚本
      if (!content) {
        res.writeHead(200, { 'Content-Type': 'text/html' })
        return res.end("<script>alert('文件不存在')</script>")
      }
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': 'attachment; filename="file"'
      })
      if (!fake.breakDownload) return res.end(content)
      res.write(content.subarray(0, content.length / 2))
      return setTimeout(() => req.socket.destroy(), 20)
    }
    const route = /^\/(\w+)-(\w+)-([\w=,-]+)\.json$/.exec(path)
    if (!route) return notFound()
    const name = `${route[1]}-${route[2]}`
    const id = Number(route[3].split('-')[0])

    const write = apply => {
      if (fake.writeReply === 'hang') return req.socket.destroy()
      if (fake.writeReply) return json(fake.writeReply)
      apply()
      return json({ result: 'success', message: '保存成功', closeModal: true, load: true })
    }
    // 附件：名称带尖括号或冒号的会被禅道跳过，其余照常保存
    const saveFiles = () => {
      const kept = fake.dropFiles ? [] : uploads.filter(file => !/[<>:]/.test(file.name))
      return Promise.all(
        kept.map(async file => {
          const fileId = 5000 + ++counter
          fake.files[fileId] = Buffer.from(await file.arrayBuffer())
          return [fileId, { id: fileId, title: file.name, extension: file.name.split('.').pop() }]
        })
      ).then(Object.fromEntries)
    }
    const tab = /(?:^|; )tab=(\w+)/.exec(req.headers.cookie ?? '')?.[1]
    const created = (list, row) => {
      if (fake.writeReply === 'hang') return req.socket.destroy()
      if (fake.writeReply) return json(fake.writeReply)
      list.push(row)
      return json({ result: 'success', message: '保存成功', id: row.id })
    }
    const product = fake.products.find(item => item.id === id)
    if ((name === 'story-create' || name === 'bug-create') && fake.denied)
      return json({ load: `${ROOT}/user-deny-${route[1]}-create-L3plbnRhbw==.html` })
    const branched = fake.branches[id]
    const productRow = { ...product, type: branched?.type ?? 'normal' }
    const branch = route[3].split('-')[1] || '0'
    const branchModules = key => ({ 0: '/', [40 + Number(key)]: `/${branched.names[key]}/地图` })
    if (['bug-view', 'story-view', 'task-view'].includes(name)) {
      const kind = route[1]
      const row = { bug: fake.bugs, story: fake.stories, task: fake.tasks }[kind].find(item => item.id === id)
      if (!row) return json({ result: 'fail', message: '记录不存在' })
      // 网页数据里数字都是字符串，人员只有账号，动态没有成文
      const { actions, ...rest } = row
      const plain = value => value?.account ?? (typeof value === 'number' ? String(value) : value)
      const flat = item => Object.fromEntries(Object.entries(item).map(([key, value]) => [key, plain(value)]))
      return page({
        [kind]: { ...flat(rest), ...(kind === 'story' && { tasks: tasksOf(row) }) },
        users: { '': '', demo: 'Y:演示账号', zhang: 'Z:张三', li: 'L:李四', closed: 'Closed' },
        builds: { trunk: '主干', 31: 'V10.1' },
        actions: Object.fromEntries(actions.map(({ desc: _, ...item }) => [item.id, flat(item)]))
      })
    }
    if (name === 'execution-view') {
      const row = fake.executions.find(item => item.id === id)
      const linked = Object.values(row.products).map(item => {
        const keys = fake.branches[item.id]?.linked ?? ['0']
        return [item.id, { ...item, branches: Object.fromEntries(keys.map(key => [key, key])) }]
      })
      return page({ products: Object.fromEntries(linked) })
    }
    if (name === 'story-create') {
      const execution = Number(route[3].split('-')[4] ?? 0)
      // 带着迭代时只列迭代关联的分支和主干，模块固定是主干的，和传来的分支无关
      const offered =
        branched &&
        Object.entries(branched.names).filter(([key]) => !execution || key === '0' || branched.linked.includes(key))
      if (req.method === 'GET')
        return page({
          product: productRow,
          productID: id,
          objectID: execution,
          forceReview: fake.forceReview,
          fields: {
            product: { options: { [id]: product?.name }, default: id, required: true },
            // PHP 的键从 0 连续时编码成数组，否则是对象
            module: {
              options: branched
                ? branchModules(execution ? '0' : branch)
                : id === 2
                  ? ['/']
                  : { 0: '/', 21: '/工作台/列表', 23: '/工作台', 22: '/登录' },
              default: 0
            },
            ...(branched && { branch: { options: Object.fromEntries(offered), default: 0 } }),
            title: { required: true },
            reviewer: { options: { zhang: '张三', li: '李四' }, default: '', required: fake.forceReview },
            assignedTo: { options: { ...people, closed: 'Closed' }, default: '' },
            category: { options: { feature: '功能', interface: '接口', experience: '体验' }, default: 'feature' },
            pri: { options: { 0: '', 1: '高', 2: '较高', 3: '中', 4: '低' }, default: 3, required: true },
            estimate: { default: '' },
            spec: { default: '', required: true },
            verify: { default: '', required: true }
          }
        })
      const labels = { title: '研发需求名称', pri: '优先级', spec: '描述', verify: '验收标准' }
      const errors = {}
      for (const [key, label] of Object.entries(labels)) if (!form[key]) errors[key] = [`『${label}』不能为空。`]
      const skip = form.needNotReview === '1'
      if (!skip && !form['reviewer[0]']) errors.reviewer = '『评审人』不能为空。'
      if (Object.keys(errors).length) return json({ result: 'fail', message: errors })
      return created(fake.stories, {
        id: 3000 + ++counter,
        title: form.title,
        status: form.status !== 'draft' && fake.forceReview && !skip ? 'reviewing' : form.status,
        stage: execution ? 'projected' : 'wait',
        pri: Number(form.pri),
        product: id,
        branch: Number(form.branch ?? 0),
        module: Number(form.module),
        category: form.category,
        assignedTo: form.assignedTo ? person(form.assignedTo) : '',
        openedBy: person('demo'),
        openedDate: stamp(0),
        estimate: Number(form.estimate),
        spec: form.spec,
        verify: form.verify,
        files: await saveFiles(),
        linkedTo: execution ? [execution, tab === 'execution' ? fake.sessionProject : 0] : [],
        actions: []
      })
    }
    if (name === 'bug-create') {
      const extras = Object.fromEntries(
        new URLSearchParams(route[3].split('-').slice(2).join('-').replaceAll(',', '&'))
      )
      if (req.method === 'GET')
        return page({
          product: productRow,
          productID: id,
          projectID: extras.projectID,
          executionID: extras.executionID,
          branches: branched?.names ?? [''],
          moduleOptionMenu: branched
            ? branchModules(branch)
            : id === 2
              ? ['/']
              : { 0: '/', 31: '/登录', 32: '/工作台' },
          productMembers: extras.allUsers
            ? { ...people, wang: '王五', closed: 'Closed' }
            : { demo: '演示账号', li: '李四' },
          builds: extras.allBuilds
            ? { trunk: '主干', 7: '2.1.0', 3: '1.9.0' }
            : branched
              ? { trunk: '主干', [70 + Number(branch)]: `${branched.names[branch]} 1.0` }
              : id === 2
                ? { trunk: '主干' }
                : { trunk: '主干', 7: '2.1.0' },
          bug: { moduleID: '', assignedTo: id === 1 ? 'li' : '' }
        })
      const labels = { title: 'Bug标题', 'openedBuild[0]': '影响版本', project: '所属项目', deadline: '截止日期' }
      const errors = {}
      for (const [key, label] of Object.entries(labels))
        if (!form[key] || form[key] === '0') errors[key.replace('[0]', '')] = [`『${label}』不能为空。`]
      if (Object.keys(errors).length) return json({ result: 'fail', message: errors })
      return created(fake.bugs, {
        id: 4000 + ++counter,
        title: form.title,
        status: 'active',
        pri: Number(form.pri),
        severity: Number(form.severity),
        product: id,
        branch: Number(form.branch ?? 0),
        module: Number(form.module),
        project: Number(form.project),
        execution: Number(form.execution),
        type: form.type,
        openedBuild: form['openedBuild[0]'],
        assignedTo: form.assignedTo ? person(form.assignedTo) : '',
        openedBy: person('demo'),
        openedDate: stamp(0),
        deadline: form.deadline,
        steps: form.steps,
        files: await saveFiles(),
        actions: []
      })
    }

    const bug = fake.bugs.find(item => item.id === id)
    if (name === 'execution-task')
      return page({ tasks: fake.tasks.slice(0, 4), pager: { recTotal: fake.tasks.length } })
    if (name === 'execution-story') {
      if (tab === 'execution') fake.sessionProject = fake.executions.find(item => item.id === id)?.project.id
      return page({ stories: Object.fromEntries(fake.stories.map(s => [s.id, s])) })
    }
    if (name === 'action-comment')
      return write(() => {
        const target = fake.bugs.find(item => item.id === Number(form.objectID))
        target.actions = [
          ...target.actions,
          { id: 1000 + ++counter, actor: person('demo'), date: stamp(0), desc: '添加备注', comment: form.comment }
        ]
      })
    if ((name === 'bug-assignTo' && fake.assignTo) || (name === 'bug-assign' && !fake.assignTo))
      return write(() => Object.assign(bug, { assignedTo: person(form.assignedTo) }))
    if (name === 'bug-resolve') {
      if (req.method === 'GET')
        return page({
          bug: { ...bug, assignedTo: bug.assignedTo.account, openedBy: bug.openedBy.account },
          users: people,
          builds: [
            { value: 'trunk', text: '主干' },
            { value: '7', text: '2.1.0' }
          ]
        })
      return write(() =>
        Object.assign(bug, { status: 'resolved', resolution: form.resolution, resolvedBy: person('demo') })
      )
    }
    if (name === 'task-batchCreate') {
      const [execution, story, module, parent] = route[3].split('-').map(Number)
      if (fake.limited)
        return json({
          load: { locate: `${ROOT}/execution-task-${execution}.html`, alert: '您在该执行中是受限用户，不能创建任务' }
        })
      if (req.method === 'GET')
        return page({
          execution: fake.executions.find(item => item.id === execution),
          members: { demo: 'D:演示账号', zhang: 'Z:张三', li: 'L:李四' },
          stories: Object.fromEntries(
            fake.stories.filter(item => item.status === 'active').map(item => [item.id, `${item.id}:${item.title}`])
          ),
          hideStory: false,
          moduleID: module
        })
      const above = fake.tasks.find(item => item.id === parent)
      // 与禅道一致：先校验所有行，有错就整批不保存
      const labels = {
        story: '相关研发需求',
        name: '任务名称',
        type: '任务类型',
        estimate: '预计',
        deadline: '截止日期'
      }
      const errors = {}
      const rows = []
      for (let n = 1; form[`name[${n}]`]; n += 1) {
        const row = key => form[`${key}[${n}]`]
        for (const [key, label] of Object.entries(labels))
          if (!row(key) || Number(row(key)) === 0) errors[`${key}[${n}]`] = [`『${label}』不能为空。`]
        if (above?.deadline && row('deadline') > above.deadline)
          errors[`deadline[${n}]`] = `任务的截止日期大于了父任务的截止日期：${above.deadline}`
        rows.push({
          id: 2000 + ++counter,
          name: row('name'),
          status: 'wait',
          pri: Number(row('pri')),
          product: 1,
          execution,
          module: Number(row('module')),
          story: Number(row('story')),
          parent: parent || 0,
          parentName: above?.name,
          assignedTo: row('assignedTo') ? person(row('assignedTo')) : '',
          openedBy: person('demo'),
          openedDate: stamp(0),
          estStarted: row('estStarted'),
          deadline: row('deadline'),
          estimate: Number(row('estimate')),
          consumed: 0,
          left: Number(row('estimate')),
          type: row('type'),
          desc: row('desc'),
          actions: []
        })
      }
      if (Object.keys(errors).length) return json({ result: 'fail', message: errors })
      return write(() => fake.tasks.push(...rows))
    }
    if (name === 'my-dynamic') {
      const [, , before] = route[3].split('-')
      // 服务器在东八区，时间戳只取日期
      const until =
        before && !fake.stuckPage ? new Date(before * 1000 + 8 * 3600_000).toISOString().slice(0, 10) : '9999'
      const rows = fake.dynamics.filter(item => item.day < until)
      const last = rows[fake.dynamicPage - 1]?.day ?? ''
      const groups = {}
      for (const { day: date, ...item } of rows.filter(item => item.day >= last))
        (groups[date.replace(/-(\d+)-(\d+)/, '年$1月$2日')] ??= []).push({
          ...item,
          date: date.slice(5) + ' 18:00',
          originalDate: date + ' 18:00:00'
        })
      return page({ type: 'all', recTotal: String(fake.dynamics.length), dateGroups: groups, users: people })
    }
    if (name === 'task-recordWorkhour') {
      const task = fake.tasks.find(item => item.id === id)
      if (req.method === 'GET') {
        const own = fake.efforts.filter(item => item.task === id)
        return page({ task, users: people, efforts: own.length ? Object.fromEntries(own.map(e => [e.id, e])) : [] })
      }
      return write(() => {
        for (let n = 1; form[`date[${n}]`]; n += 1) {
          const consumed = Number(form[`consumed[${n}]`])
          const left = Number(form[`left[${n}]`])
          const work = form[`work[${n}]`]
          fake.efforts.push({
            id: 1000 + ++counter,
            task: id,
            date: form[`date[${n}]`],
            account: 'demo',
            work,
            consumed,
            left
          })
          Object.assign(task, { consumed: task.consumed + consumed, left })
          fake.dynamics.unshift({
            id: 1000 + ++counter,
            objectType: 'task',
            objectID: String(id),
            action: 'recordworkhour',
            extra: String(left),
            day: day(0)
          })
        }
      })
    }
    if (name === 'story-tasks') {
      if (!fake.storyTasks) return notFound()
      if (fake.storyTasks === 'denied') return json({ load: `${ROOT}/user-deny-story-tasks-L3plbnRhbw==.html` })
      // 数字都是字符串，人员只有账号，子任务嵌在父任务里
      const own = fake.tasks.filter(item => item.story === id)
      const pack = item => {
        const { name, parent, status, estimate, consumed, left } = item
        const children = own.filter(child => child.parent === item.id).map(child => [child.id, pack(child)])
        return {
          id: String(item.id),
          parent: String(parent),
          name,
          status,
          assignedTo: item.assignedTo?.account ?? '',
          estimate: String(estimate),
          ...(fake.storyTasks !== 'noHours' && { consumed: String(consumed), left: String(left) }),
          ...(children.length && { children: Object.fromEntries(children) })
        }
      }
      const top = own.filter(item => !own.some(other => other.id === item.parent))
      return page({
        tasks: Object.fromEntries(top.map(item => [item.id, pack(item)])),
        users: { '': '', demo: 'Y:演示账号', zhang: 'Z:张三', li: 'L:李四', closed: 'Closed' }
      })
    }
    if (name === 'task-deleteWorkhour') {
      if (fake.confirmDelete && !route[3].endsWith('-yes')) return json({ load: { confirm: '确认删除？' } })
      return write(() => (fake.efforts = fake.efforts.filter(item => item.id !== id)))
    }
    return notFound()
  })

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port ?? 0, '127.0.0.1', resolve)
  })
  fake.baseUrl = `http://127.0.0.1:${server.address().port}${ROOT}`
  fake.close = () =>
    new Promise(resolve => {
      server.close(resolve)
      server.closeAllConnections()
    })
  return fake
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const fake = await startFakeZentao({
    port: Number(process.env.FAKE_ZENTAO_PORT) || 3199,
    tokenApi: !process.argv.includes('--web-only'),
    listApi: !process.argv.includes('--no-lists'),
    branches: process.argv.includes('--branches')
      ? { 2: { type: 'branch', names: { 0: '主干', 11: 'V10 分支', 12: 'V11 分支' }, linked: ['11'] } }
      : {}
  })
  console.log(`假禅道已启动：${fake.baseUrl}  账号 ${fake.account}  密码 ${fake.password}`)
}
