/** 禅道错误。code 供路由映射状态码、界面判断要不要重新登录。 */
export type ZentaoErrorCode =
  | 'INVALID'
  | 'NOT_CONFIGURED'
  | 'LOGIN_REJECTED'
  | 'SESSION_EXPIRED'
  | 'V1_UNAVAILABLE'
  | 'NOT_FOUND'
  | 'HTTP_ERROR'
  | 'NETWORK'
  | 'TOO_LARGE'
  | 'BAD_RESPONSE'
  | 'ACTION_FAILED'
  | 'MODEL_FAILED'
  | 'CANCELLED'

export class ZentaoError extends Error {
  constructor(
    readonly code: ZentaoErrorCode,
    message: string,
    readonly status?: number
  ) {
    super(message)
    this.name = 'ZentaoError'
  }
}

export interface ZentaoCookie {
  value: string
  expires?: number
}

export interface HttpResponse {
  status: number
  headers: Headers
  text: string
  bytes: Buffer
  /** 附件内容，边收边给；这时 text 和 bytes 为空 */
  attachment?: AttachmentStream
}

export interface AttachmentStream {
  /** 禅道没有说明大小时为 0 */
  size: number
  chunks: AsyncIterable<Uint8Array>
  /** 不再需要时调用，断开与禅道的连接 */
  cancel(): void
}

export interface HttpRequestOptions {
  method?: 'GET' | 'POST'
  headers?: Record<string, string>
  /** FormData 用于带附件的表单，请求头由 fetch 自己补 */
  body?: string | FormData
  timeoutMs?: number
  maxBytes?: number
  /** 响应是附件时不读进内存，交给调用方边收边用，不限大小；不是附件（如登录页、错误页）时照常读取 */
  stream?: boolean
  /** 调用方取消时中止请求 */
  signal?: AbortSignal
}

const REQUEST_TIMEOUT_MS = 20_000
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024

export class CookieJar {
  private readonly items: Map<string, ZentaoCookie>

  constructor(initial: Record<string, ZentaoCookie> = {}) {
    this.items = new Map(Object.entries(initial))
  }

  header(): string {
    return Object.entries(this.toJSON())
      .map(([name, cookie]) => `${name}=${cookie.value}`)
      .join('; ')
  }

  has(name: string): boolean {
    return name in this.toJSON()
  }

  clear(): void {
    this.items.clear()
  }

  absorb(values: readonly string[]): void {
    for (const raw of values) {
      const [pair = '', ...attrs] = raw.split(';')
      const eq = pair.indexOf('=')
      if (eq <= 0) continue
      const name = pair.slice(0, eq).trim()
      const value = pair.slice(eq + 1).trim()
      if (value === 'deleted') {
        this.items.delete(name)
        continue
      }
      const cookie: ZentaoCookie = { value }
      for (const attr of attrs) {
        const time = Date.parse(/^\s*expires\s*=\s*(.+)$/i.exec(attr)?.[1] ?? '')
        if (Number.isFinite(time)) cookie.expires = time
      }
      this.items.set(name, cookie)
    }
  }

  toJSON(): Record<string, ZentaoCookie> {
    const now = Date.now()
    return Object.fromEntries([...this.items].filter(([, cookie]) => !cookie.expires || cookie.expires > now))
  }
}

async function readCapped(response: Response, maxBytes: number): Promise<Buffer> {
  const tooLarge = () =>
    new ZentaoError('TOO_LARGE', `禅道返回的内容超过 ${Math.round(maxBytes / 1024 / 1024)} MB，已中止`)
  if (Number(response.headers.get('content-length') ?? 0) > maxBytes) {
    await response.body?.cancel().catch(() => undefined)
    throw tooLarge()
  }
  const reader = response.body?.getReader()
  if (!reader) return Buffer.alloc(0)
  const chunks: Buffer[] = []
  let received = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    received += value.byteLength
    if (received > maxBytes) {
      await reader.cancel().catch(() => undefined)
      throw tooLarge()
    }
    chunks.push(Buffer.from(value))
  }
  return Buffer.concat(chunks)
}

/** 发一次请求，不跟随跳转。错误信息只带路径，不带请求头和请求体。 */
export async function httpRequest(url: string, options: HttpRequestOptions = {}): Promise<HttpResponse> {
  const abort = new AbortController()
  const timer = setTimeout(
    () => abort.abort(new DOMException('timeout', 'TimeoutError')),
    options.timeoutMs ?? REQUEST_TIMEOUT_MS
  )
  let streaming = false
  try {
    const response = await fetch(url, {
      method: options.method ?? 'GET',
      headers: options.headers,
      body: options.body,
      redirect: 'manual',
      signal: options.signal ? AbortSignal.any([abort.signal, options.signal]) : abort.signal
    })
    const { status, headers, body } = response
    if (options.stream && status === 200 && body && /^attachment\b/i.test(headers.get('content-disposition') ?? '')) {
      streaming = true
      const read = async function* (): AsyncGenerator<Uint8Array> {
        try {
          for await (const chunk of body) {
            // 附件可能有几百 MB，只要还有数据来就不算超时
            timer.refresh()
            yield chunk
          }
        } finally {
          clearTimeout(timer)
        }
      }
      const attachment: AttachmentStream = {
        // 压缩过的响应，长度是压缩后的，不能当成文件大小
        size: headers.has('content-encoding') ? 0 : Number(headers.get('content-length')) || 0,
        chunks: read(),
        cancel: () => {
          clearTimeout(timer)
          abort.abort()
        }
      }
      return { status, headers, text: '', bytes: Buffer.alloc(0), attachment }
    }
    const bytes = await readCapped(response, options.maxBytes ?? MAX_RESPONSE_BYTES)
    return { status, headers, text: bytes.toString('utf8'), bytes }
  } catch (err) {
    if (err instanceof ZentaoError) throw err
    // 调用方自己取消的，不能报成连不上禅道
    options.signal?.throwIfAborted()
    const error = err as Error & { cause?: { code?: string } }
    const timedOut = error.name === 'TimeoutError' || error.name === 'AbortError'
    const reason = timedOut ? '请求超时' : error.cause?.code || error.message
    throw new ZentaoError('NETWORK', `连不上禅道（${new URL(url).pathname}）：${reason}`)
  } finally {
    if (!streaming) clearTimeout(timer)
  }
}
