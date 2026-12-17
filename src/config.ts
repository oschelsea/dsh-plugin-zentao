import fs from 'node:fs/promises'
import path from 'node:path'
import { dshHomeDir } from './host.js'
import { ZentaoError, type ZentaoCookie } from './http.js'

/** 禅道插件配置，保存在 $DSH_HOME/myco-zentao/config.json。含明文密码，只用于会话失效后静默重登，不能写日志或返回给界面。 */
export interface ZentaoConfig {
  version: 1
  /** 站点根地址，保留 /zentao 这类子路径，不带尾部斜杠 */
  baseUrl: string
  account: string
  password: string
  token?: string
  cookies?: Record<string, ZentaoCookie>
  lastExecutionId?: number
  /** 各迭代上次选中的产品 */
  productsByExecution?: Record<string, number[]>
}

const DEFAULT_BASE_URL = ''

/** 刻意使用独立目录，避免与参考插件 dsh-zentao-panel 的 zentao-panel/config.json 冲突。 */
export function zentaoConfigPath(): string {
  return path.join(dshHomeDir(), 'myco-zentao', 'config.json')
}

export function normalizeBaseUrl(value: string): string {
  const text = String(value ?? '').trim()
  if (!text) throw new ZentaoError('INVALID', '请填写禅道地址')
  if (!/^https?:\/\//i.test(text)) throw new ZentaoError('INVALID', '禅道地址必须以 http:// 或 https:// 开头')
  let parsed: URL
  try {
    parsed = new URL(text)
  } catch {
    throw new ZentaoError('INVALID', '禅道地址格式不正确')
  }
  // 从浏览器地址栏粘贴时常带着 my.html、index.php 这类页面名
  const dir = parsed.pathname.replace(/\/[^/]*\.(?:html|php)$/i, '').replace(/\/+$/, '')
  return parsed.origin + dir
}

export function defaultBaseUrl(): string {
  const fromEnv = process.env.ZENTAO_BASE_URL?.trim()
  if (!fromEnv) return DEFAULT_BASE_URL
  try {
    return normalizeBaseUrl(fromEnv)
  } catch {
    return DEFAULT_BASE_URL
  }
}

function isConfig(value: unknown): value is ZentaoConfig {
  if (!value || typeof value !== 'object') return false
  const config = value as Partial<ZentaoConfig>
  return (
    config.version === 1 &&
    typeof config.baseUrl === 'string' &&
    typeof config.account === 'string' &&
    typeof config.password === 'string'
  )
}

/**
 * 0.2 版的配置用 lastIterationId 记迭代。旧的 lastProductId 只是逐个产品查询时最后的那个，
 * 不代表用户的选择，所以不迁移，产品按迭代关联的全部产品重新算。
 */
function migrate(saved: ZentaoConfig): ZentaoConfig {
  const { version, baseUrl, account, password, token, cookies, lastExecutionId, productsByExecution } = saved
  const legacy = Number((saved as { lastIterationId?: unknown }).lastIterationId)
  return {
    version,
    baseUrl,
    account,
    password,
    token,
    cookies,
    lastExecutionId: lastExecutionId ?? (Number.isInteger(legacy) && legacy > 0 ? legacy : undefined),
    productsByExecution
  }
}

/** 首次安装时可用环境变量预置账号；已有配置文件时不生效，之后以面板登录写入的为准。 */
export function seedConfigFromEnv(): ZentaoConfig | undefined {
  const rawUrl = process.env.ZENTAO_BASE_URL?.trim()
  const account = process.env.ZENTAO_ACCOUNT?.trim()
  const password = process.env.ZENTAO_PASSWORD
  if (!rawUrl || !account || !password) return undefined
  try {
    return { version: 1, baseUrl: normalizeBaseUrl(rawUrl), account, password }
  } catch {
    return undefined
  }
}

// 写入和删除排队执行，避免登出后又被迟到的写入恢复
let queue: Promise<void> = Promise.resolve()

function enqueue(job: () => Promise<void>): Promise<void> {
  const run = queue.then(job)
  queue = run.catch(() => undefined)
  return run
}

/** 不存在或损坏都当作未配置。先等排队中的写入完成，读到的总是最新内容。 */
export async function readConfig(): Promise<ZentaoConfig | undefined> {
  await queue
  try {
    const parsed: unknown = JSON.parse(await fs.readFile(zentaoConfigPath(), 'utf8'))
    return isConfig(parsed) ? migrate(parsed) : undefined
  } catch {
    return undefined
  }
}

/** Windows 上目标文件正被杀毒或索引程序打开时，改名会短暂失败，稍等再试。 */
async function replaceFile(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await fs.rename(from, to)
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? ''
      if (attempt >= 5 || !['EPERM', 'EACCES', 'EBUSY'].includes(code)) throw err
      await new Promise(resolve => setTimeout(resolve, attempt * 50))
    }
  }
}

export function writeConfig(config: ZentaoConfig): Promise<void> {
  const body = JSON.stringify(config, null, 2) + '\n'
  return enqueue(async () => {
    const file = zentaoConfigPath()
    const tmp = `${file}.${process.pid}.tmp`
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(tmp, body, { encoding: 'utf8', mode: 0o600 })
    await replaceFile(tmp, file)
  })
}

export function clearConfig(): Promise<void> {
  return enqueue(() => fs.rm(zentaoConfigPath(), { force: true }))
}
