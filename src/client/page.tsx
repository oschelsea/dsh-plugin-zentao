/** 禅道整页：登录表单，或者迭代、列表和详情。 */
namespace MycoZentao {
  let store: PanelStore | undefined

  export function ZentaoPage() {
    const panel = (store ??= new PanelStore())
    const [, render] = React.useState(0)
    React.useEffect(() => panel.open(() => render(count => count + 1)), [])
    return (
      <div className="mz-theme mz-page">
        {!panel.ready ? (
          <p className="mz-empty">正在加载…</p>
        ) : !panel.status ? (
          <ScopeError text={panel.scopeError} onRetry={() => panel.retryInit()} />
        ) : panel.needLogin ? (
          <Login panel={panel} />
        ) : (
          <Workbench panel={panel} />
        )}
      </div>
    )
  }

  function ScopeError({ text, onRetry }: { text: string; onRetry: () => void }) {
    return (
      <p className="mz-error" role="alert">
        {text}
        <button type="button" className="mz-btn" onClick={onRetry}>
          <Icon name="refresh" />
          重试
        </button>
      </p>
    )
  }

  function Login({ panel }: { panel: PanelStore }) {
    const [form, patch] = useForm({
      baseUrl: panel.status?.baseUrl ?? '',
      account: panel.status?.account ?? '',
      password: ''
    })
    const [busy, setBusy] = React.useState(false)
    const [error, setError] = React.useState('')

    async function submit(event: any) {
      event.preventDefault()
      if (busy) return
      const reason = !form.account.trim() ? '请填写账号' : !form.password ? '请填写密码' : ''
      setError(reason)
      if (reason) return
      setBusy(true)
      try {
        await panel.login(form)
      } catch (err) {
        setError(messageOf(err))
        setBusy(false)
      }
    }
    const input = (name: keyof typeof form, extra: object) => (
      <input
        className="mz-input"
        autoComplete="off"
        value={form[name]}
        onChange={(event: any) => patch({ [name]: event.target.value })}
        {...extra}
      />
    )
    return (
      <form className="mz-login" onSubmit={submit}>
        <h2>登录禅道</h2>
        <p className="mz-note">账号密码只保存在本机，用于会话失效后自动重新登录。</p>
        <ErrorText text={panel.loginHint} />
        <Field label="禅道地址">{input('baseUrl', { placeholder: 'http://主机:端口/zentao' })}</Field>
        <Field label="账号">{input('account', {})}</Field>
        <Field label="密码">{input('password', { type: 'password' })}</Field>
        <ErrorText text={error} />
        <button type="submit" className="mz-btn primary" disabled={busy}>
          {busy ? '登录中…' : '登录'}
        </button>
      </form>
    )
  }

  function Workbench({ panel }: { panel: PanelStore }) {
    // 弹窗打开期间固定住对象：提交后列表和详情会重新加载，中途不能变。detail 只有新建对话用
    const [dialog, setDialog] = React.useState<{
      action: ZentaoAction
      item: ZentaoItem
      detail?: ZentaoDetail
    } | null>(null)
    const [creating, setCreating] = React.useState<'' | 'story' | 'bug'>('')
    const { executions, executionId, products, productIds, selected, summary } = panel
    const split = useSplit()
    const execution = executions.find(item => item.id === executionId)
    const close = () => setDialog(null)

    /** 详情和列表上的操作。新建对话要用完整内容，列表上点的要先读一下。 */
    const act = async (action: ZentaoAction, item: ZentaoItem) => {
      if (action !== 'chat') {
        panel.cancelPrepare()
        setDialog({ action, item })
        return
      }
      try {
        const detail = await panel.prepare(item.kind, item.id)
        if (detail) setDialog({ action, item, detail })
      } catch (err) {
        toast(messageOf(err))
      }
    }

    const onCreated = (kind: 'story' | 'bug', { id, missingFiles }: ZentaoCreated) => {
      setCreating('')
      const name = (kind === 'bug' ? ' Bug' : '需求') + (id ? ` #${id}` : '')
      toast(`已创建${name}` + (missingFiles ? `，但有 ${missingFiles} 个附件没有保存，请到禅道补传` : ''))
      panel.afterCreate(kind, id)
    }
    const create = {
      products,
      product: productIds[0] ?? products[0]?.id ?? 0,
      executionId,
      onClose: () => setCreating('')
    }

    return (
      <>
        <div className="mz-bar mz-top">
          <h2 className="mz-title">禅道</h2>
          {!summary && (
            <Select
              className="mz-execution"
              label="迭代"
              placeholder="选择迭代"
              minWidth={480}
              value={executionId ? String(executionId) : ''}
              options={executions.map(item => ({
                value: String(item.id),
                label: item.projectName ? `${item.projectName} / ${item.name}` : item.name,
                suffix: item.status === 'doing' ? '进行中' : ''
              }))}
              onOpen={() => void panel.updateExecutions()}
              onChange={id => void panel.selectExecution(Number(id))}
            />
          )}
          {!summary && products.length > 0 && (
            <MultiSelect
              bulk
              className="mz-products"
              noun="产品"
              options={products.map(item => ({ id: String(item.id), name: item.name }))}
              value={productIds.map(String)}
              onChange={ids => panel.setProducts(ids.map(Number))}
            />
          )}
          <span className="mz-account" title={panel.status?.baseUrl}>
            {panel.status?.account}
          </span>
          <button
            type="button"
            className="mz-btn"
            onClick={() => void panel.logout().catch(err => toast(messageOf(err)))}
          >
            <Icon name="logout" />
            退出登录
          </button>
        </div>
        {panel.scopeError && !summary && (
          <ScopeError text={panel.scopeError} onRetry={() => void panel.retryScope()} />
        )}
        <div
          className={`mz-body ${selected && !summary ? 'split' : ''}`}
          style={{ '--mz-list-width': split.listWidth }}
        >
          <ItemList
            panel={panel}
            onAct={act}
            onCreate={kind => {
              // 还在读的「新建对话」作罢，免得两个弹窗叠在一起
              panel.cancelPrepare()
              setCreating(kind)
            }}
          />
          {selected && !summary && (
            <div
              className="mz-resizer"
              role="separator"
              aria-orientation="vertical"
              title="拖动调整列表和详情的宽度"
              {...split.handlers}
            />
          )}
          {selected && (
            <div className="mz-side" hidden={summary}>
              <Detail key={`${selected.kind}${selected.id}`} panel={panel} onAct={act} />
            </div>
          )}
        </div>

        {dialog?.detail && <ChatDialog detail={dialog.detail} onClose={close} />}
        {dialog?.action === 'workhours' && (
          <WorkhourDialog item={dialog.item} onClose={close} onChanged={() => panel.afterWrite('task')} />
        )}
        {dialog?.action === 'task' && (
          <TaskDialog
            item={dialog.item}
            executionId={executionId}
            onClose={close}
            onDone={count => {
              close()
              toast(`已在禅道创建 ${count} 个任务`)
              panel.afterWrite('task')
            }}
          />
        )}
        {(dialog?.action === 'comment' || dialog?.action === 'assign' || dialog?.action === 'resolve') && (
          <BugDialog
            item={dialog.item}
            action={dialog.action}
            onClose={close}
            onDone={() => {
              close()
              toast('已提交到禅道')
              panel.afterWrite('bug')
            }}
          />
        )}
        {creating === 'story' && (
          <StoryDialog
            {...create}
            executionName={execution?.name ?? ''}
            onDone={created => onCreated('story', created)}
          />
        )}
        {creating === 'bug' && <BugCreateDialog {...create} onDone={created => onCreated('bug', created)} />}
      </>
    )
  }

  /** 拖动列表和详情之间的分隔栏。拖动期间由分隔栏捕获指针，移出去也跟得上。 */
  function useSplit() {
    const [split, setSplit] = React.useState(() => readSplit({ getItem: readText }))
    const handlers = {
      onPointerDown: (event: any) => {
        if (event.button === 0) event.currentTarget.setPointerCapture(event.pointerId)
      },
      onPointerMove: (event: any) => {
        const bar: HTMLElement = event.currentTarget
        const box = bar.parentElement?.getBoundingClientRect()
        if (box && bar.hasPointerCapture(event.pointerId)) setSplit(splitAt(event.clientX - box.left, box.width))
      },
      onLostPointerCapture: () => saveText(SPLIT_KEY, String(split))
    }
    return { listWidth: splitWidth(split), handlers }
  }

  const PAGE_SIZE_OPTIONS = PAGE_SIZES.map(size => ({ value: String(size), label: `每页 ${size} 条` }))

  function ItemList(props: {
    panel: PanelStore
    onAct: (name: ZentaoAction, item: ZentaoItem) => void
    onCreate: (kind: 'story' | 'bug') => void
  }) {
    const { panel, onAct, onCreate } = props
    const { tab, summary, list, selected, preparing } = panel
    const filter = panel.filters[tab]
    // 标签和筛选行是固定的，滚到一半也能换，换完从头看
    const scroller = React.useRef<HTMLElement | null>(null)
    React.useEffect(() => {
      scroller.current?.scrollTo({ top: 0 })
    }, [tab, summary, panel.executionId, panel.productIds, filter])
    const today = todayKey()
    const keywordField = tab === 'bug' ? (filter.keywordField ?? '') : ''
    /** 正在搜什么，没有搜索时为空 */
    const searching = [
      filter.keyword.trim() && `「${filter.keyword.trim()}」`,
      keywordField.trim() && `关键词「${keywordField.trim()}」`
    ]
      .filter(Boolean)
      .join('、')

    function emptyText(): string {
      if (!panel.executions.length) return '没有可以查看的迭代'
      if (panel.products.length && !panel.productIds.length) return '请先选择产品'
      if (!searching) return `没有符合条件的${KIND_NAMES[tab]}`
      const narrowed = filter.status !== 'all' || filter.range !== 'all' || filter.mine
      return `没有找到${searching}` + (narrowed ? '，可以放宽状态、创建时间或「指派给我」再试' : '')
    }

    const rows = () => (
      <>
        {list.warnings.map(warning => (
          <p key={warning} className="mz-note">
            {warning}
          </p>
        ))}
        {list.truncated && (
          <p className="mz-note">
            数据量超过单次读取上限，{searching ? '只在读到的这部分里搜索' : '这里只是其中一部分'}。
          </p>
        )}
        {list.rows.length > 0 && (
          <div className="mz-cards">
            {list.rows.map(item => (
              <ItemCard
                key={`${item.kind}${item.id}`}
                item={item}
                mismatch={item.kind === 'task' ? panel.mismatches[item.id] : undefined}
                today={today}
                on={selected?.kind === item.kind && selected.id === item.id}
                waiting={preparing?.kind === item.kind && preparing.id === item.id ? '正在读取内容…' : ''}
                onOpen={() => void panel.select(item.kind, item.id)}
                onAct={name => onAct(name, item)}
              />
            ))}
          </div>
        )}
        {panel.loadingScope || list.loading ? (
          <p className="mz-empty">正在加载…</p>
        ) : (
          !list.rows.length &&
          (panel.scopeReady ? list.ready : !panel.scopeError) && <p className="mz-empty">{emptyText()}</p>
        )}
        {list.rows.length > 0 && (
          <div className="mz-more">
            <span>{`已显示 ${list.rows.length} / ${list.total}`}</span>
            <Select
              label="每页条数"
              className="small"
              minWidth={120}
              value={String(panel.pageSizes[tab])}
              options={PAGE_SIZE_OPTIONS}
              onChange={size => panel.setPageSize(Number(size))}
            />
            {list.hasMore && (
              <button type="button" className="mz-btn" disabled={list.loading} onClick={() => panel.loadMore()}>
                <Icon name="down" />
                加载更多
              </button>
            )}
          </div>
        )}
      </>
    )

    return (
      <section className="mz-list">
        <header className="mz-head">
          <div className="mz-bar">
            <div className="mz-tabs" role="tablist">
              {ZENTAO_KINDS.map(kind => (
                <button
                  key={kind}
                  type="button"
                  role="tab"
                  aria-selected={!summary && tab === kind}
                  onClick={() => panel.setTab(kind)}
                >
                  {KIND_NAMES[kind]}
                </button>
              ))}
              <button type="button" role="tab" aria-selected={summary} onClick={() => panel.showSummary()}>
                总结
              </button>
            </div>
            {!summary && tab !== 'task' && panel.products.length > 0 && (
              <button
                type="button"
                className="mz-btn accent push"
                onClick={() => onCreate(tab === 'bug' ? 'bug' : 'story')}
              >
                <Icon name="plus" />
                {tab === 'bug' ? '提 Bug' : '提需求'}
              </button>
            )}
          </div>
          {!summary && (
            <div className="mz-bar">
              {/* 换标签时重新创建，各用各的历史 */}
              <SearchBox
                key={tab}
                historyKey={SEARCH_KEYS[tab]}
                value={filter.keyword}
                placeholder="搜索标题或编号"
                label={`按标题或编号搜索${KIND_NAMES[tab]}`}
                onChange={keyword => panel.setFilter(tab, { keyword })}
                onSearch={() => panel.searchNow()}
              />
              {tab === 'bug' && (
                <SearchBox
                  historyKey={SEARCH_KEYS.keywords}
                  value={keywordField}
                  placeholder="搜索关键词"
                  label="按禅道的关键词字段搜索 Bug"
                  title="只搜禅道里 Bug 的「关键词」字段"
                  onChange={text => panel.setFilter('bug', { keywordField: text })}
                  onSearch={() => panel.searchNow()}
                />
              )}
              <Select
                label="状态"
                value={filter.status}
                options={STATUS_OPTIONS[tab]}
                onChange={status => panel.setFilter(tab, { status })}
              />
              <Select
                label="创建时间"
                value={filter.range}
                options={RANGE_OPTIONS}
                onChange={range => panel.setFilter(tab, { range })}
              />
              <Check checked={filter.mine} onChange={mine => panel.setFilter(tab, { mine })}>
                指派给我
              </Check>
              <button
                type="button"
                className="mz-btn icon"
                title={`刷新：重新读取${KIND_NAMES[tab]}列表和打开的详情`}
                aria-label="刷新"
                disabled={panel.loadingScope || !panel.scopeReady || list.loading}
                onClick={() => panel.refreshList()}
              >
                <Icon name={panel.loadingScope || list.loading ? 'loading' : 'refresh'} />
              </button>
            </div>
          )}
          {!summary && <ErrorText text={list.error} />}
        </header>
        <div ref={scroller} className="mz-scroll">
          {summary ? <Summary weekly={panel.weekly} /> : rows()}
        </div>
      </section>
    )
  }

  function ItemCard(props: {
    item: ZentaoRow
    mismatch?: ZentaoMismatch
    today: string
    on: boolean
    /** 正在为「新建对话」读取内容时的说明 */
    waiting: string
    onOpen: () => void
    onAct: (name: ZentaoAction) => void
  }) {
    const { item, today, on, waiting, onOpen, onAct } = props
    const overdue = overdueDays(item, today)
    return (
      // 点卡片哪里都能打开详情；键盘操作落在标题按钮上，点击会冒泡到卡片
      <div
        className={`mz-item ${on ? 'on' : ''} ${item.depth ? 'child' : ''}`}
        style={item.depth ? { '--mz-depth': item.depth } : undefined}
        onClick={onOpen}
      >
        <button type="button" className="mz-item-title" aria-current={on || undefined}>
          <span className="mz-item-id">#{item.id}</span>
          {item.kind !== 'bug' && <OverTag item={item} />}
          <MismatchTag mismatch={props.mismatch} />
          {item.isParent ? (
            <span className="mz-tag parent">父任务</span>
          ) : (
            item.parentId > 0 && <span className="mz-tag">子任务</span>
          )}
          {item.title}
        </button>
        <span className="mz-item-state">
          <span className={`mz-status ${statusTone(item.status)}`}>{item.statusName}</span>
          {item.pri > 0 && <span className={`mz-pri ${priTone(item)}`}>P{item.pri}</span>}
        </span>
        <div className="mz-item-foot">
          <span className="mz-item-meta">
            <span>{item.assignedTo ? `指派给 ${item.assignedTo}` : '未指派'}</span>
            {item.severity > 0 && <span>严重 {item.severity}</span>}
            {item.isParent && item.childCount > 0 && <span>{item.childCount} 个子任务</span>}
            {item.parentId > 0 && !item.depth && <span>{`属于 #${item.parentId} ${item.parentTitle}`}</span>}
          </span>
          {item.deadline && (
            <span className="mz-item-due">
              {overdue > 0 && <span className="mz-overdue">逾期 {overdue} 天</span>}
              <span>截止 {item.deadline}</span>
            </span>
          )}
          <div className="mz-item-tools" onClick={(event: any) => event.stopPropagation()}>
            <ItemActions compact item={item} waiting={waiting} onAct={onAct} />
          </div>
        </div>
      </div>
    )
  }
}
