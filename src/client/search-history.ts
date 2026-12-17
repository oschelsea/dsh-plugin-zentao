/** 一个搜索框的历史，只存在本机。输入框由组件画，什么时候记、列哪几条在这里定。 */
namespace MycoZentao {
  /** 停下输入这么久，就当作看过结果了 */
  const LOOKED_MS = 1000

  export class SearchHistory {
    open = false
    /** 用方向键选到第几条，-1 表示还在输入框里 */
    active = -1
    private list: string[]
    /** 正在输入，只列对得上的；点开的列出全部 */
    private filtering = false
    /** 框里的内容是输入的，还没记下 */
    private typed = false
    /** 上一次改内容的时间 */
    private typedAt = 0

    /** key 决定存在哪一份，text 是框里的内容。 */
    constructor(
      private readonly key: string,
      public text: string
    ) {
      this.list = readSearches({ getItem: readText }, key)
    }

    get shown(): string[] {
      if (!this.open) return []
      return this.filtering ? matchSearches(this.list, this.text) : this.list
    }

    private save(list: string[]): void {
      this.list = list
      saveText(this.key, JSON.stringify(list))
    }
    private show(open: boolean): void {
      this.open = open
      this.active = -1
    }
    /** 要换成 next 了：看过结果的原内容也算用过。接着往下补的、拿半截词找历史的不算，免得留下一堆残词。 */
    private leave(next: string): void {
      const looked = this.typed && Date.now() - this.typedAt >= LOOKED_MS
      if (looked && !hasWords(next, this.text)) this.save(addSearch(this.list, this.text))
    }

    /** 点开或按方向键时列出全部；刚输入完、正列着对得上的就不换 */
    expand(): void {
      if (this.shown.length && Date.now() - this.typedAt < LOOKED_MS) return
      this.filtering = false
      this.show(true)
    }
    collapse(): void {
      this.show(false)
    }

    input(now: string): void {
      this.leave(now)
      this.typed = true
      this.typedAt = Date.now()
      this.filtering = true
      this.show(true)
      this.text = now
    }

    /** 按了回车或离开输入框。没输入过就不记，免得刚删掉的又回来。 */
    commit(): void {
      this.show(false)
      if (this.typed) this.save(addSearch(this.list, this.text))
      this.typed = false
    }

    pick(value: string): void {
      this.leave(value)
      this.typed = false
      this.show(false)
      this.save(addSearch(this.list, value))
      this.text = value
    }

    remove(value: string): void {
      this.save(this.list.filter(item => item !== value))
      this.active = -1
    }

    /** 上下移动，移出两头回到输入框 */
    move(step: 1 | -1): void {
      const { length } = this.shown
      if (!length) return this.expand()
      const size = length + 1
      this.active = ((this.active + 1 + step + size) % size) - 1
    }
  }
}
