/** 比较改写前后的文字，标出删掉和新增的部分。 */
namespace MycoZentao {
  export interface DiffPart {
    type: 'same' | 'del' | 'add'
    text: string
  }

  /** 比较的格子数上限，再多会卡住界面 */
  const CELL_MAX = 4_000_000

  /** 中文逐字比，英文单词和数字整个比，免得「10.5」和「10.6」只标出半个。 */
  const toWords = (text: string) => text.match(/[A-Za-z0-9_]+(?:\.[0-9]+)*|[^]/gu) ?? []
  const toLines = (text: string) => text.match(/[^\n]*\n|[^\n]+$/g) ?? []

  function push(parts: DiffPart[], type: DiffPart['type'], text = ''): void {
    if (!text) return
    const last = parts[parts.length - 1]
    if (last?.type === type) last.text += text
    else parts.push({ type, text })
  }

  /** 按最长公共部分比较两串片段，超过上限时返回 null。 */
  function compare(a: string[], b: string[]): DiffPart[] | null {
    let head = 0
    while (head < a.length && head < b.length && a[head] === b[head]) head += 1
    let tail = 0
    while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail])
      tail += 1
    const rows = a.length - head - tail
    const cols = b.length - head - tail
    if ((rows + 1) * (cols + 1) > CELL_MAX) return null

    // lengths[i][j]：a 从 i、b 从 j 开始的最长公共部分
    const width = cols + 1
    const lengths = new Uint32Array((rows + 1) * width)
    const at = (i: number, j: number) => lengths[i * width + j] ?? 0
    for (let i = rows - 1; i >= 0; i -= 1)
      for (let j = cols - 1; j >= 0; j -= 1)
        lengths[i * width + j] = a[head + i] === b[head + j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1))

    const parts: DiffPart[] = []
    push(parts, 'same', a.slice(0, head).join(''))
    let i = 0
    let j = 0
    while (i < rows || j < cols) {
      if (i < rows && j < cols && a[head + i] === b[head + j]) {
        push(parts, 'same', a[head + i])
        i += 1
        j += 1
      } else if (j >= cols || (i < rows && at(i + 1, j) >= at(i, j + 1))) push(parts, 'del', a[head + i++])
      else push(parts, 'add', b[head + j++])
    }
    push(parts, 'same', a.slice(a.length - tail).join(''))
    return parts
  }

  /** 改写前后的差异。太长时先按行比，再逐字比变了的几行；还是太长就整段标成删除和新增，不会漏标。 */
  export function diffText(before: string, after: string): DiffPart[] {
    const whole = compare(toWords(before), toWords(after))
    if (whole) return whole
    const parts: DiffPart[] = []
    let del = ''
    let add = ''
    const flush = () => {
      const words = compare(toWords(del), toWords(add))
      if (words) for (const part of words) push(parts, part.type, part.text)
      else {
        push(parts, 'del', del)
        push(parts, 'add', add)
      }
      del = ''
      add = ''
    }
    const lines = compare(toLines(before), toLines(after)) ?? [
      { type: 'del', text: before },
      { type: 'add', text: after }
    ]
    for (const { type, text } of lines) {
      if (type === 'del') del += text
      else if (type === 'add') add += text
      else {
        flush()
        push(parts, 'same', text)
      }
    }
    flush()
    return parts
  }
}
