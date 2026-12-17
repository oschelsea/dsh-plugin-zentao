/** 周报的依据、草稿和周期。草稿按账号存在浏览器里，不写回禅道。 */
namespace MycoZentao {
  export interface WeeklyFacts {
    from: string
    to: string
    tasks: Array<{
      id: number
      name: string
      storyId: number
      storyTitle: string
      bugId: number
      hours: number
      logs: Array<{ date: string; work: string; hours: number }>
    }>
    bugs: Array<{ id: number; title: string; resolution: string }>
    hours: number
    logCount: number
    /** 没有日报的工作日 */
    missing: string[]
    warnings: string[]
  }

  /** 一段时间的周报：依据和可以修改的正文 */
  export interface WeeklyDraft {
    facts: WeeklyFacts
    text: string
    /** 经过 AI 归纳；false 时正文是日报原文 */
    written: boolean
    warnings: string[]
  }

  export const WEEKLY_KEY = 'myco-zentao.weekly.v1'
  /** 每个账号留最近几份 */
  const DRAFT_MAX = 8

  const DAY = 86_400_000

  /** today 所在的周，从周一到周日；offset 为 -1 是上一周。 */
  export function weekRange(today: string, offset = 0): { from: string; to: string } {
    // 只有日期，统一按 UTC 算，不受夏令时影响
    const time = Date.parse(today + 'T00:00:00Z')
    const monday = time - ((new Date(time).getUTCDay() + 6) % 7) * DAY + offset * 7 * DAY
    const key = (value: number) => new Date(value).toISOString().slice(0, 10)
    return { from: key(monday), to: key(monday + 6 * DAY) }
  }

  type Drafts = Record<string, Record<string, WeeklyDraft>>

  function readAll(storage: Pick<Storage, 'getItem'>): Drafts {
    try {
      const value: unknown = JSON.parse(storage.getItem(WEEKLY_KEY) ?? 'null')
      return value && typeof value === 'object' ? (value as Drafts) : {}
    } catch {
      return {}
    }
  }

  export function readDraft(storage: Pick<Storage, 'getItem'>, owner: string, period: string): WeeklyDraft | null {
    const draft = readAll(storage)[owner]?.[period]
    return draft && typeof draft.text === 'string' && Array.isArray(draft.facts?.tasks) ? draft : null
  }

  /** 返回有没有存下来。 */
  export function saveDraft(
    storage: Pick<Storage, 'getItem' | 'setItem'>,
    owner: string,
    period: string,
    draft: WeeklyDraft
  ): boolean {
    const all = readAll(storage)
    const others = Object.entries(all[owner] ?? {}).filter(([key]) => key !== period)
    all[owner] = Object.fromEntries([...others, [period, draft]].slice(-DRAFT_MAX))
    try {
      storage.setItem(WEEKLY_KEY, JSON.stringify(all))
      return true
    } catch {
      return false
    }
  }

  /** 周报是根据什么写的，一句话说清。 */
  export function basisText({ tasks, bugs, hours, logCount, missing }: WeeklyFacts): string {
    return [
      `${tasks.length} 个任务，${logCount} 条日报，${hours} 小时`,
      bugs.length && `解决 ${bugs.length} 个 Bug`,
      missing.length && `${missing.map(day => day.slice(5)).join('、')} 没有日报`
    ]
      .filter(Boolean)
      .join('；')
  }
}
