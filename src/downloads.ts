/**
 * 附件下载分两步：先向禅道打开附件，确认存在且有权限，换一张一次性票据；
 * 浏览器再凭票据下载。这样失败时面板能说明原因，大文件也不用先读进内存。
 */
import { randomBytes } from 'node:crypto'

import type { AttachmentStream } from './http.js'

export interface Download {
  name: string
  file: AttachmentStream
}

/** 要短于 httpRequest 的空闲超时，否则票据还在，与禅道的连接已经断了。 */
const TICKET_TTL_MS = 15_000
/**
 * 同时最多下载几个。每个下载都占着浏览器到宿主的一个连接，浏览器对同一个地址最多开 6 个，
 * 占满后整个窗口都会卡住。
 */
const RUNNING_MAX = 2

export class Downloads {
  private readonly waiting = new Map<string, { download: Download; timer: NodeJS.Timeout }>()
  private running = 0

  /** 打开附件并返回票据；正在下载的已经够多时返回空串，等一会儿再来。 */
  async open(name: string, load: () => Promise<AttachmentStream>): Promise<string> {
    if (this.running >= RUNNING_MAX) return ''
    this.running += 1
    let ended = false
    const release = (): void => {
      if (!ended) this.running -= 1
      ended = true
    }
    try {
      const file = await load()
      // 下载完、断开、票据过期都会走到 cancel
      const cancel = (): void => {
        release()
        file.cancel()
      }
      return this.add({ name, file: { ...file, cancel } })
    } catch (error) {
      release()
      throw error
    }
  }

  private add(download: Download): string {
    const ticket = randomBytes(24).toString('base64url')
    const timer = setTimeout(() => this.take(ticket)?.file.cancel(), TICKET_TTL_MS)
    timer.unref()
    this.waiting.set(ticket, { download, timer })
    return ticket
  }

  /** 票据只能用一次，过期或用过的返回 undefined。 */
  take(ticket: string): Download | undefined {
    const entry = this.waiting.get(ticket)
    if (!entry) return undefined
    this.waiting.delete(ticket)
    clearTimeout(entry.timer)
    return entry.download
  }

  clear(): void {
    for (const ticket of [...this.waiting.keys()]) this.take(ticket)?.file.cancel()
  }
}

/** 中文名放在 filename*，旧写法的 filename 只给一个通用名。 */
export function contentDisposition(name: string): string {
  // 路径分隔符和控制字符不能出现在文件名里
  const safe = name.replace(/[\\/\u0000-\u001f\u007f]/g, '_').trim() || 'attachment'
  const encoded = encodeURIComponent(safe).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
  return `attachment; filename="attachment"; filename*=UTF-8''${encoded}`
}
