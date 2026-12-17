/** 表单里的「AI 润色」。AI 只给建议，改动要用户点了采用才写进表单。 */
namespace MycoZentao {
  interface Suggestion {
    key: string
    before: string
    after: string
    parts: DiffPart[]
    warnings: string[]
    adopted: boolean
  }
  interface Polished {
    /** 上次发出去的原文 */
    sent: ZentaoPolishField[]
    questions: string[]
    suggestions: Suggestion[]
    unchanged: boolean
  }

  /**
   * 工时可以移除整行，对应的建议跟着消失。
   * 原文在这期间又改过的（changed）不能采用，否则会盖掉新写的内容。
   */
  function rowsOf(fields: ZentaoPolishField[], suggestions: Suggestion[]) {
    return fields.flatMap(({ key, label, text }) => {
      const item = suggestions.find(suggestion => suggestion.key === key)
      return item ? [{ ...item, label, changed: text !== (item.adopted ? item.after : item.before) }] : []
    })
  }

  /** 增减的换行本身看不见，用符号标出来 */
  const showBreaks = (text: string) => text.replace(/\n/g, '↵\n')

  export function Polish(props: {
    kind: ZentaoPolishKind
    fields: ZentaoPolishField[]
    /** 表单正在提交，这时采用的改动不会带上 */
    disabled: boolean
    onApply: (key: string, text: string) => void
  }) {
    const { kind, fields, onApply } = props
    const [model, setModel] = React.useState<AiModel | null>(null)
    const [busy, setBusy] = React.useState(false)
    const [error, setError] = React.useState('')
    const [result, setResult] = React.useState<Polished>({
      sent: [],
      questions: [],
      suggestions: [],
      unchanged: false
    })
    const controller = React.useRef<AbortController | undefined>(undefined)
    /** 等结果时表单还能改，回来后要按最新的内容判断 */
    const latest = React.useRef(fields)
    latest.current = fields

    useLoad(async alive => {
      const found = await readAiModel()
      if (alive()) setModel(found)
    })
    React.useEffect(() => () => controller.current?.abort(), [])

    const filled = fields.filter(field => field.text.trim())
    const locked = busy || props.disabled
    const rows = rowsOf(fields, result.suggestions)
    const ready = rows.filter(item => !item.adopted && !item.changed)
    const asked = result.sent.some(field => fields.some(item => item.key === field.key)) ? result.questions : []
    /** 现在填的都看过了，没有需要改的 */
    const clean =
      result.unchanged &&
      filled.length > 0 &&
      filled.every(field => result.sent.find(item => item.key === field.key)?.text === field.text)

    async function run() {
      if (locked || !filled.length || !model) return
      const sent = filled.map(({ key, label, text }) => ({ key, label, text }))
      const current = new AbortController()
      const { signal } = current
      controller.current = current
      setBusy(true)
      setError('')
      try {
        const payload = { kind, fields: sent, provider: model.provider, model: model.model }
        const data = await request<ZentaoPolishResult>('polish', payload, { signal })
        if (signal.aborted) return
        const fresh = sent.flatMap(({ key, text }): Suggestion[] => {
          const next = data.fields.find(item => item.key === key)
          if (!next || next.text === text.trim()) return []
          const parts = diffText(text.trim(), next.text)
          return [{ key, before: text, after: next.text, parts, warnings: next.warnings, adopted: false }]
        })
        setResult(last => {
          // 拿到新结果才换掉旧的；采用过又没有新建议的留着，还能撤销
          const kept = rowsOf(latest.current, last.suggestions)
            .filter(item => item.adopted && !item.changed && !fresh.some(next => next.key === item.key))
            .map(item => item.key)
          return {
            sent,
            questions: data.questions,
            suggestions: [...last.suggestions.filter(item => kept.includes(item.key)), ...fresh],
            unchanged: !fresh.length
          }
        })
      } catch (err) {
        if (!signal.aborted) setError(messageOf(err))
      }
      if (controller.current === current && !signal.aborted) setBusy(false)
    }

    function cancel() {
      controller.current?.abort()
      controller.current = undefined
      setBusy(false)
    }

    function adopt(key: string, adopted = true) {
      const row = rows.find(item => item.key === key)
      if (!row || locked || row.changed) return
      onApply(key, adopted ? row.after : row.before)
      setResult(last => ({
        ...last,
        suggestions: last.suggestions.map(item => (item.key === key ? { ...item, adopted } : item))
      }))
    }
    const drop = (key: string) =>
      setResult(last => ({ ...last, suggestions: last.suggestions.filter(item => item.key !== key) }))

    return (
      <section className="mz-polish" aria-label="AI 润色">
        <div className="mz-actions">
          <button
            type="button"
            className="mz-btn accent"
            disabled={locked || !filled.length || !model}
            onClick={() => void run()}
          >
            <Icon name={busy ? 'loading' : 'sparkle'} />
            AI 润色
          </button>
          {busy ? (
            <>
              <span className="mz-note" role="status">
                {model?.label} 正在润色，可以接着填别的…
              </span>
              <button type="button" className="mz-link" onClick={cancel}>
                取消
              </button>
            </>
          ) : clean ? (
            <span className="mz-note" role="status">
              没有需要改的
            </span>
          ) : (
            <span className="mz-note">
              改错别字和语病，看过再决定用不用。内容会发给模型 {model?.label ?? '…'}。
            </span>
          )}
          {ready.length > 1 && (
            <button
              type="button"
              className="mz-link push"
              disabled={locked}
              onClick={() => ready.forEach(item => adopt(item.key))}
            >
              全部采用
            </button>
          )}
        </div>
        <ErrorText text={error} />
        {rows.map(row => (
          <div key={row.key} className="mz-polish-row">
            <div className="mz-field-head">
              <span>{row.label}</span>
              {row.adopted ? (
                <span className="mz-actions">
                  已采用
                  {!row.changed && (
                    <button type="button" className="mz-link" disabled={locked} onClick={() => adopt(row.key, false)}>
                      撤销
                    </button>
                  )}
                </span>
              ) : (
                <span className="mz-actions">
                  <button
                    type="button"
                    className="mz-link"
                    disabled={locked || row.changed}
                    onClick={() => adopt(row.key)}
                  >
                    采用
                  </button>
                  <button type="button" className="mz-link" onClick={() => drop(row.key)}>
                    放弃
                  </button>
                </span>
              )}
            </div>
            {!row.adopted && (
              <>
                {row.changed && <p className="mz-warn">这一栏又改过了，请重新润色</p>}
                <div className={`mz-polish-text ${row.changed ? 'old' : ''}`}>
                  {row.parts.map((part, index) =>
                    part.type === 'del' ? (
                      <del key={index}>{showBreaks(part.text)}</del>
                    ) : part.type === 'add' ? (
                      <ins key={index}>{showBreaks(part.text)}</ins>
                    ) : (
                      <span key={index}>{part.text}</span>
                    )
                  )}
                </div>
                {row.warnings.map(warning => (
                  <p key={warning} className="mz-warn">
                    {warning}
                  </p>
                ))}
              </>
            )}
          </div>
        ))}
        {asked.length > 0 && (
          <div className="mz-note">
            建议补充：
            <ul className="mz-polish-asked">
              {asked.map(question => (
                <li key={question}>{question}</li>
              ))}
            </ul>
          </div>
        )}
      </section>
    )
  }
}
