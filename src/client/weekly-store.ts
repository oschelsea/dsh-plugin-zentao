/**
 * 「总结」：先读日报，再让模型归纳成周报。放在组件外面，切到对话里也不打断正在生成的。
 * 结果按账号和周期存在浏览器里，只在这里修改，不写回禅道。
 */
namespace MycoZentao {
  export type WeeklyPeriod = 'this' | 'last' | 'custom'

  interface WeeklyHost {
    /** 地址加账号 */
    owner(): string
    fail(err: unknown): string
    changed(): void
  }

  export class WeeklyStore {
    period: WeeklyPeriod = 'this'
    custom = weekRange(todayKey())
    draft: WeeklyDraft | null = null
    /** 正在做哪一步 */
    step: '' | 'read' | 'write' = ''
    error = ''
    /** 浏览器存不下，切走就没了 */
    unsaved = false
    /** 归纳用的模型，读到之前为空 */
    model: AiModel | null = null

    private today = todayKey()
    /** draft 是哪个账号、哪段时间的 */
    private shown = ''
    private controller: AbortController | undefined

    constructor(private readonly host: WeeklyHost) {}

    get range(): { from: string; to: string } {
      return this.period === 'custom' ? this.custom : weekRange(this.today, this.period === 'last' ? -1 : 0)
    }
    private get key(): string {
      return `${this.range.from}~${this.range.to}`
    }

    /** 页面会开着过夜甚至过周末，每次回来都重新看今天是哪天，再换成对应的草稿。 */
    sync(): void {
      if (!this.step) this.today = todayKey()
      const shown = `${this.host.owner()} ${this.key}`
      if (shown !== this.shown) {
        this.shown = shown
        this.draft = readDraft({ getItem: readText }, this.host.owner(), this.key)
        this.error = ''
        this.unsaved = false
      }
      this.host.changed()
    }

    async readModel(): Promise<void> {
      const model = await readAiModel()
      // 正在归纳的仍然用原来那个
      if (this.step) return
      this.model = model
      this.host.changed()
    }

    setPeriod(period: WeeklyPeriod): void {
      this.period = period
      this.sync()
    }
    setCustom(patch: Partial<{ from: string; to: string }>): void {
      this.custom = { ...this.custom, ...patch }
      this.sync()
    }
    setText(text: string): void {
      if (this.draft) this.keep({ ...this.draft, text })
      this.host.changed()
    }
    private keep(next: WeeklyDraft): void {
      this.draft = next
      const storage = {
        getItem: readText,
        // 存不下时要能知道，不能用吞掉错误的 saveText
        setItem: (key: string, value: string) => window.localStorage.setItem(key, value)
      }
      this.unsaved = !saveDraft(storage, this.host.owner(), this.key, next)
    }

    async generate(): Promise<void> {
      if (this.step) return
      const current = new AbortController()
      const { signal } = current
      this.controller = current
      const { from, to } = this.range
      const { provider = '', model = '' } = this.model ?? {}
      this.step = 'read'
      this.error = ''
      this.host.changed()
      try {
        const facts = await request<WeeklyFacts>('weekly', { from, to }, { signal })
        if (signal.aborted) return
        if (!facts.tasks.length && !facts.bugs.length) {
          this.error = ['这段时间没有你的日报，也没有解决 Bug', ...facts.warnings].join('。')
          return
        }
        this.step = 'write'
        this.host.changed()
        const payload = { from, to, provider, model }
        const result = await request<Omit<WeeklyDraft, 'facts'>>('weeklyWrite', payload, { signal })
        if (signal.aborted) return
        // 用户同意换成新归纳的，不是退回日报原文；改好的内容不能这样丢掉
        if (!result.written && this.draft?.written && this.draft.text.trim())
          this.error = ['没有重新生成，保留了原来的内容', ...result.warnings].join('。')
        else this.keep({ facts, ...result })
      } catch (err) {
        if (!signal.aborted) this.error = this.host.fail(err)
      } finally {
        if (this.controller === current) {
          this.step = ''
          this.host.changed()
        }
      }
    }

    cancel(): void {
      this.controller?.abort()
      this.controller = undefined
      this.step = ''
      this.host.changed()
    }

    /** 退出或换了账号：内存里的草稿也不能留。 */
    reset(): void {
      this.draft = null
      this.shown = ''
      this.error = ''
      this.unsaved = false
      this.cancel()
    }
  }
}
