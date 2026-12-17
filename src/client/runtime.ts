/** 面板的公共底座：React 由 dsh 的模块加载器给出，请求走宿主的 /myco-zentao。 */
namespace MycoZentao {
  type Update<T> = T | ((previous: T) => T)

  /** 仓库里没有装 React 的类型，这里只声明用到的部分。 */
  export interface ReactApi {
    Fragment: any
    createElement(type: unknown, props: unknown, ...children: unknown[]): unknown
    useState<T>(initial: T | (() => T)): [T, (value: Update<T>) => void]
    useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void
    useLayoutEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void
    useRef<T>(initial: T): { current: T }
    useId(): string
  }

  /** JSX 编译出来的就是这两个名字，见 tsconfig.client.json。 */
  export let React: ReactApi
  export let Fragment: any
  export const h = (type: unknown, props: unknown, ...children: unknown[]): any =>
    React.createElement(type, props, ...children)

  export namespace JSX {
    export type Element = any
    export interface IntrinsicElements {
      [name: string]: any
    }
    export interface IntrinsicAttributes {
      key?: string | number
    }
    export interface ElementChildrenAttribute {
      children: unknown
    }
  }

  export function useReact(api: ReactApi): void {
    React = api
    Fragment = api.Fragment
  }

  // ---------- 请求 ----------

  const CHANNEL = '/myco-zentao'

  export class RequestError extends Error {
    constructor(
      message: string,
      readonly code = ''
    ) {
      super(message)
    }
  }

  /** 错误码要保留，用来区分会话失效和普通失败。upload 用于带附件的提交；signal 中止后宿主也会停下。 */
  export async function request<T>(
    method: string,
    payload: object = {},
    { upload = false, signal }: { upload?: boolean; signal?: AbortSignal } = {}
  ): Promise<T> {
    let res: Response
    try {
      res = await fetch(CHANNEL + (upload ? '/rpc/upload' : '/rpc'), {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ method: 'zentao.' + method, payload })
      })
    } catch {
      throw new RequestError('禅道面板服务没有响应，请稍后重试')
    }
    const data = await res.json().catch(() => undefined)
    if (data?.ok === true) return data.value
    throw new RequestError(
      String(data?.error?.message || `请求失败（HTTP ${res.status}）`),
      String(data?.error?.code || '')
    )
  }

  export const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err))
  export const imageSrc = (image: ZentaoImageRef) => `${CHANNEL}/image?url=${encodeURIComponent(image.url)}`

  /** 只认最后一次请求，先发后到的旧结果丢弃。 */
  export function latestOnly() {
    let seq = 0
    return () => {
      const mine = ++seq
      return () => mine === seq
    }
  }

  // ---------- 小工具 ----------

  /** 本地日期 YYYY-MM-DD。 */
  export function todayKey(): string {
    const now = new Date()
    const pad = (value: number) => String(value).padStart(2, '0')
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  }

  export function formatSize(bytes: number): string {
    if (!bytes) return ''
    if (bytes < 1024) return `${bytes} B`
    const kb = bytes / 1024
    return kb < 1024 ? `${kb.toFixed(kb < 10 ? 1 : 0)} KB` : `${(kb / 1024).toFixed(1)} MB`
  }

  export function readBase64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
      reader.onerror = () => reject(new Error(`「${file.name}」读取失败`))
      reader.readAsDataURL(file)
    })
  }

  export function readText(key: string): string {
    try {
      return window.localStorage.getItem(key) ?? ''
    } catch {
      return ''
    }
  }
  export function saveText(key: string, value: string): void {
    try {
      window.localStorage.setItem(key, value)
    } catch {
      /* 存不下时只在本次有效 */
    }
  }

  export async function copyText(text: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      return false
    }
  }

  let toastTimer = 0
  /** 直接挂在 body 上：新建对话后面板已经不在了，提示还要能看到。 */
  export function toast(text: string): void {
    document.getElementById('mz-toast')?.remove()
    const box = document.createElement('div')
    box.id = 'mz-toast'
    box.className = 'mz-theme mz-toast'
    box.setAttribute('role', 'status')
    // 放进顶层，不会被弹窗挡住
    box.setAttribute('popover', 'manual')
    box.textContent = text
    document.body.append(box)
    box.showPopover()
    window.clearTimeout(toastTimer)
    toastTimer = window.setTimeout(() => box.remove(), 5000)
  }
}
