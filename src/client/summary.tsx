/** 「总结」标签：选一段时间，把自己的日报归纳成周报。 */
namespace MycoZentao {
  const PERIODS: SelectOption[] = [
    { value: 'this', label: '本周' },
    { value: 'last', label: '上周' },
    { value: 'custom', label: '自定义' }
  ]

  export function Summary({ weekly }: { weekly: WeeklyStore }) {
    const { period, range, draft, step, error, model } = weekly
    const [confirming, setConfirming] = React.useState(false)
    const busy = Boolean(step)
    const text = draft?.text ?? ''
    const label = model?.label ?? '…'

    React.useEffect(() => {
      const sync = () => weekly.sync()
      sync()
      void weekly.readModel()
      window.addEventListener('focus', sync)
      document.addEventListener('visibilitychange', sync)
      return () => {
        window.removeEventListener('focus', sync)
        document.removeEventListener('visibilitychange', sync)
      }
    }, [])
    React.useEffect(() => setConfirming(false), [range.from, range.to])

    const start = () => {
      setConfirming(false)
      void weekly.generate()
    }
    const copy = async () => toast((await copyText(text)) ? '已复制周报' : '没有复制成功，请选中内容后手动复制')
    const date = (name: 'from' | 'to', title: string) => (
      <input
        type="date"
        className="mz-input mz-date"
        aria-label={title}
        disabled={busy}
        value={weekly.custom[name]}
        onChange={(event: any) => weekly.setCustom({ [name]: event.target.value })}
      />
    )

    return (
      <div className="mz-summary">
        <div className="mz-actions">
          <Select
            label="周期"
            className="small"
            disabled={busy}
            value={period}
            options={PERIODS}
            onChange={value => weekly.setPeriod(value as WeeklyPeriod)}
          />
          {period === 'custom' ? (
            <>
              {date('from', '开始日期')}
              <span>至</span>
              {date('to', '结束日期')}
            </>
          ) : (
            <span className="mz-note">{`${range.from} 至 ${range.to}`}</span>
          )}
          {step ? (
            <>
              <span className="mz-note" role="status">
                {step === 'read' ? '正在读取禅道里的日报…' : `${label} 正在归纳…`}
              </span>
              <button type="button" className="mz-btn" onClick={() => weekly.cancel()}>
                <Icon name="close" />
                取消
              </button>
            </>
          ) : confirming ? (
            <>
              <span>重新生成会覆盖下面的内容</span>
              <button type="button" className="mz-btn accent" onClick={start}>
                覆盖
              </button>
              <button type="button" className="mz-btn" onClick={() => setConfirming(false)}>
                不覆盖
              </button>
            </>
          ) : (
            <button
              type="button"
              className="mz-btn accent"
              disabled={!model}
              onClick={() => (text.trim() ? setConfirming(true) : start())}
            >
              <Icon name={text.trim() ? 'refresh' : 'sparkle'} />
              {text.trim() ? '重新生成' : '生成周报'}
            </button>
          )}
        </div>
        <p className="mz-note">根据你在禅道里填的日报归纳，日报内容会发给模型 {label}。</p>
        <ErrorText text={error} />
        {draft && (
          <>
            {!draft.written && <p className="mz-warn">没有经过 AI 归纳，下面按周报的格式列出日报原文。</p>}
            {[...draft.facts.warnings, ...draft.warnings].map(warning => (
              <p key={warning} className="mz-warn">
                {warning}
              </p>
            ))}
            <textarea
              className="mz-input mz-summary-text"
              aria-label="周报内容"
              spellCheck={false}
              readOnly={busy}
              value={text}
              onChange={(event: any) => weekly.setText(event.target.value)}
            />
            {weekly.unsaved && <ErrorText text="本机存不下了，这份周报切走就会丢，请先复制" />}
            <div className="mz-actions">
              <button type="button" className="mz-btn" disabled={!text.trim()} onClick={() => void copy()}>
                <Icon name="copy" />
                复制
              </button>
              <span className="mz-note">可以直接修改。只存在本机，不会写到禅道，退出禅道登录时会删除</span>
            </div>
            <Basis facts={draft.facts} />
          </>
        )}
      </div>
    )
  }

  /** 周报是根据哪些日报写的，供核对。 */
  function Basis({ facts }: { facts: WeeklyFacts }) {
    return (
      <details className="mz-basis">
        <summary>依据：{basisText(facts)}</summary>
        {facts.tasks.map(task => (
          <div key={task.id} className="mz-basis-task">
            <div>
              {`任务 #${task.id} ${task.name} `}
              {task.bugId > 0 ? (
                <span className="mz-note">{`来自 Bug #${task.bugId}`}</span>
              ) : (
                task.storyId > 0 && <span className="mz-note">{`需求 #${task.storyId} ${task.storyTitle}`}</span>
              )}
            </div>
            {task.logs.map((log, index) => (
              <div key={index} className="mz-basis-log">
                <span className="mz-note">{`${log.date.slice(5)}，${log.hours} 小时`}</span>
                <span>{log.work}</span>
              </div>
            ))}
          </div>
        ))}
        {facts.bugs.map(bug => (
          <div key={`bug${bug.id}`} className="mz-basis-task">
            {`解决 Bug #${bug.id} ${bug.title}${bug.resolution && `（${bug.resolution}）`}`}
          </div>
        ))}
      </details>
    )
  }
}
