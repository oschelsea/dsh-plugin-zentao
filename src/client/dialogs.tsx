/** 针对已有条目的弹窗：新建对话、Bug 操作、工时。 */
namespace MycoZentao {
  /** 表单状态。给对象是改几个字段，给函数时能拿到最新内容。 */
  export function useForm<T extends object>(initial: T): [T, (patch: Partial<T> | ((form: T) => Partial<T>)) => void] {
    const [form, setForm] = React.useState(initial)
    const patch = (change: Partial<T> | ((form: T) => Partial<T>)) =>
      setForm(last => ({ ...last, ...(typeof change === 'function' ? change(last) : change) }))
    return [form, patch]
  }

  // ---------- 新建对话 ----------

  const CARRY_KEY = 'myco-zentao.carry.v1'
  const PLAN_KEY = 'myco-zentao.plan.v1'
  const INSTRUCTION_KEY = 'myco-zentao.instr.v1'

  async function fetchImage(image: ZentaoImageRef, index: number): Promise<File | null> {
    try {
      const res = await fetch(imageSrc(image))
      if (!res.ok) return null
      const blob = await res.blob()
      const base = image.name.replace(/\.\w+$/, '').replace(/[\\/:*?"<>|]/g, '_')
      // 加序号避免重名
      return new File([blob], `${index + 1}-${base}.${blob.type.split('/')[1]}`, { type: blob.type })
    } catch {
      return null
    }
  }

  export function ChatDialog({ detail, onClose }: { detail: ZentaoDetail; onClose: () => void }) {
    const [context, setContext] = React.useState<ChatContext | null>(null)
    const [form, patch] = useForm({
      workspaceId: '',
      modelKey: '',
      effort: '',
      carry: readText(CARRY_KEY) !== '0',
      plan: readText(PLAN_KEY) === '1',
      instruction: readText(INSTRUCTION_KEY)
    })
    const [presets, setPresets] = React.useState(() => readPresets({ getItem: key => readText(key) || null }))
    const [busy, setBusy] = React.useState(false)
    const [error, setError] = React.useState('')
    const images = collectImages(detail)
    const model = context?.models.find(item => item.key === form.modelKey)

    useLoad(async alive => {
      const data = await readChatContext()
      if (!alive()) return
      setContext(data)
      patch({ workspaceId: data.workspaceId, modelKey: data.modelKey, effort: data.effort })
    })

    const savePresets = (list: string[]) => {
      setPresets(list)
      saveText(PRESETS_KEY, JSON.stringify(list))
    }

    async function submit() {
      if (busy || !context) return
      if (!form.workspaceId) return setError('请先在左侧的工作区列表里添加一个工作区')
      setBusy(true)
      setError('')
      saveText(CARRY_KEY, form.carry ? '1' : '0')
      saveText(PLAN_KEY, form.plan ? '1' : '0')
      saveText(INSTRUCTION_KEY, form.instruction)
      try {
        const fetched = form.carry ? await Promise.all(images.map(fetchImage)) : []
        const files = fetched.filter(file => file !== null)
        const problems = await startChat({
          workspaceId: form.workspaceId,
          model,
          effort: form.effort,
          plan: form.plan,
          text: form.carry ? itemToMarkdown(detail, form.instruction) : '',
          files
        })
        const missing = fetched.length - files.length
        if (missing) problems.push(`有 ${missing} 张截图没有取到`)
        onClose()
        const opened = form.carry ? '已打开新对话，内容填在输入框里，还没有发送' : '已打开新对话'
        toast([opened, ...problems].join('。'))
      } catch (err) {
        setError(messageOf(err))
        setBusy(false)
      }
    }

    const { item } = detail
    const instruction = form.instruction.trim()
    return (
      <Dialog
        title="新建对话"
        subtitle={`${KIND_NAMES[item.kind]} #${item.id} ${item.title}`}
        busy={busy}
        onClose={onClose}
        onSubmit={submit}
      >
        {!context ? (
          <p className="mz-note">正在读取工作区和模型…</p>
        ) : (
          <>
            <SelectField
              label="工作区"
              value={form.workspaceId}
              options={context.workspaces.map(({ id, title }) => ({ value: id, label: title }))}
              onChange={workspaceId => patch({ workspaceId })}
            />
            {context.models.length > 0 && (
              <div className="mz-grid">
                <SelectField
                  label="模型"
                  value={form.modelKey}
                  options={context.models.map(({ key, name, providerName }) => ({
                    value: key,
                    label: name,
                    suffix: providerName
                  }))}
                  onChange={key =>
                    patch({
                      modelKey: key,
                      effort: context.models.find(entry => entry.key === key)?.defaultEffort ?? ''
                    })
                  }
                />
                {model && model.efforts.length > 0 && (
                  <SelectField
                    label="思考强度"
                    value={form.effort}
                    options={[
                      ...(model.defaultEffort ? [] : [{ value: '', label: '跟随模型默认' }]),
                      ...toOptions(model.efforts)
                    ]}
                    onChange={effort => patch({ effort })}
                  />
                )}
              </div>
            )}
            {context.modelError && (
              <p className="mz-note">读不到模型列表（{context.modelError}），新对话会用默认模型。</p>
            )}
          </>
        )}
        <Check checked={form.plan} onChange={plan => patch({ plan })}>
          计划模式：先出方案，批准后再动手
        </Check>
        <Check checked={form.carry} onChange={carry => patch({ carry })}>
          自动带入任务背景{images.length ? `和 ${images.length} 张截图` : ''}
        </Check>
        {form.carry && (
          <>
            <Field label="附加指令（可不填）">
              <textarea
                className="mz-input"
                rows={3}
                value={form.instruction}
                onChange={(event: any) => patch({ instruction: event.target.value })}
              />
            </Field>
            <div className="mz-presets">
              {presets.map(preset => (
                <span key={preset} className="mz-preset">
                  <button type="button" title={preset} onClick={() => patch({ instruction: preset })}>
                    {preset}
                  </button>
                  <button
                    type="button"
                    title="删除这条预设"
                    aria-label={`删除预设：${preset}`}
                    onClick={() => savePresets(presets.filter(entry => entry !== preset))}
                  >
                    ×
                  </button>
                </span>
              ))}
              {instruction && !presets.includes(instruction) && (
                <button type="button" onClick={() => savePresets(addPreset(presets, instruction))}>
                  存为预设
                </button>
              )}
            </div>
            <p className="mz-note">
              内容只会填进输入框，不会自动发送。这个工作区的新对话里如果有没发送的内容，会被替换。
            </p>
          </>
        )}
        <ErrorText text={error} />
        <DialogFoot busy={busy} disabled={!context} submit={busy ? '正在准备…' : '打开新对话'} onClose={onClose} />
      </Dialog>
    )
  }

  // ---------- Bug 操作 ----------

  export type BugAction = Extract<ZentaoAction, 'comment' | 'assign' | 'resolve'>
  const ACTION_NAMES: Record<BugAction, string> = { comment: '备注', assign: '指派', resolve: '解决' }
  const NO_RESOLUTIONS = '读不到禅道的解决方案，请稍后重试，或者到禅道里解决'

  export function BugDialog(props: { item: ZentaoItem; action: BugAction; onClose: () => void; onDone: () => void }) {
    const { item, action, onClose, onDone } = props
    const [options, setOptions] = React.useState<ZentaoBugForm | null>(null)
    const [form, patch] = useForm({ resolution: '', resolvedBuild: '', duplicateBug: '', assignedTo: '', comment: '' })
    const [loading, setLoading] = React.useState(action !== 'comment')
    const [busy, setBusy] = React.useState(false)
    const [error, setError] = React.useState('')

    useLoad(async alive => {
      if (action === 'comment') return
      try {
        const data = await request<ZentaoBugForm>('bugOptions', { id: item.id })
        if (!alive()) return
        setOptions(data)
        const fixed = action === 'resolve' && data.resolutions.some(entry => entry.id === 'fixed')
        patch({
          // 解决后通常交回创建者验证，和禅道网页的默认值一致
          assignedTo: action === 'resolve' ? data.openedBy : data.assignedTo,
          resolution: fixed ? 'fixed' : ''
        })
        if (action === 'resolve' && !data.resolutions.length) setError(NO_RESOLUTIONS)
      } catch (err) {
        if (alive()) setError(messageOf(err))
      }
      if (alive()) setLoading(false)
    })

    function invalid(): string {
      if (action === 'comment') return form.comment.trim() ? '' : '请填写备注'
      if (action === 'assign') return form.assignedTo ? '' : '请选择指派给谁'
      if (!options?.resolutions.length) return NO_RESOLUTIONS
      if (!form.resolution) return '请选择解决方案'
      if (form.resolution === 'fixed' && !form.resolvedBuild) return '请选择解决版本'
      if (form.resolution === 'duplicate' && !/^#?[1-9]\d*$/.test(form.duplicateBug.trim()))
        return '请填写重复的 Bug 编号'
      return ''
    }

    async function submit() {
      if (busy || loading) return
      const reason = invalid()
      setError(reason)
      if (reason) return
      setBusy(true)
      try {
        await request(`bug${action[0].toUpperCase()}${action.slice(1)}`, { id: item.id, ...form })
        onDone()
      } catch (err) {
        setError(messageOf(err))
        setBusy(false)
      }
    }

    return (
      <Dialog
        title={`${ACTION_NAMES[action]} Bug #${item.id}`}
        subtitle={item.title}
        busy={busy}
        onClose={onClose}
        onSubmit={submit}
      >
        {loading && <p className="mz-note">正在读取可选项…</p>}
        {action === 'resolve' && options && (
          <>
            <SelectField
              label="解决方案"
              value={form.resolution}
              options={toOptions(options.resolutions)}
              onChange={resolution => {
                // 上一个方案的提示（例如缺少 Bug 编号）不再适用
                setError('')
                patch({ resolution })
              }}
            />
            {form.resolution === 'fixed' && (
              <SelectField
                label="解决版本"
                value={form.resolvedBuild}
                options={toOptions(options.builds)}
                onChange={resolvedBuild => patch({ resolvedBuild })}
              />
            )}
            {form.resolution === 'duplicate' && (
              <Field label="重复的 Bug 编号">
                <input
                  className="mz-input"
                  inputMode="numeric"
                  placeholder="例如 1024"
                  value={form.duplicateBug}
                  onChange={(event: any) => patch({ duplicateBug: event.target.value })}
                />
              </Field>
            )}
          </>
        )}
        {action !== 'comment' && options && (
          <SelectField
            label="指派给"
            value={form.assignedTo}
            // 这里必须选人，不给「暂不指派」
            options={userOptions(options.users).slice(1)}
            onChange={assignedTo => patch({ assignedTo })}
          />
        )}
        <Field label={action === 'comment' ? '备注' : '备注（可不填）'}>
          <textarea
            className="mz-input"
            rows={5}
            value={form.comment}
            onChange={(event: any) => patch({ comment: event.target.value })}
          />
        </Field>
        <ErrorText text={error} />
        <DialogFoot busy={busy} disabled={loading} submit={busy ? '提交中…' : '提交'} onClose={onClose} />
      </Dialog>
    )
  }

  // ---------- 工时 ----------

  let rowKey = 0
  const blankRow = () => ({ key: ++rowKey, date: todayKey(), work: '', consumed: '', left: '' })

  export function WorkhourDialog(props: { item: ZentaoItem; onClose: () => void; onChanged: () => void }) {
    const { item, onClose, onChanged } = props
    const [data, setData] = React.useState<ZentaoWorkhours | null>(null)
    const [rows, setRows] = React.useState(() => [blankRow()])
    const [confirmId, setConfirmId] = React.useState(0)
    const [loading, setLoading] = React.useState(true)
    const [busy, setBusy] = React.useState(false)
    const [error, setError] = React.useState('')

    const change = (key: number, patch: object) =>
      setRows(list => list.map(entry => (entry.key === key ? { ...entry, ...patch } : entry)))

    const load = async () => {
      setLoading(true)
      try {
        setData(await request<ZentaoWorkhours>('workhours', { id: item.id }))
      } catch (err) {
        setError(messageOf(err))
      }
      setLoading(false)
    }
    useLoad(load)

    const run = async (job: () => Promise<void>) => {
      if (busy) return
      setBusy(true)
      setError('')
      try {
        await job()
        onChanged()
      } catch (err) {
        setError(messageOf(err))
      }
      setBusy(false)
    }
    // 每行的合法性由宿主整批校验，错误里带行号
    const submit = () =>
      run(async () => {
        await request('workhoursAdd', {
          id: item.id,
          rows: rows.map(({ date, work, consumed, left }) => ({ date, work, consumed, left }))
        })
        setRows([blankRow()])
        await load()
      })
    const remove = (effortId: number) =>
      run(async () => {
        setData(await request<ZentaoWorkhours>('workhoursDelete', { id: item.id, effortId }))
        setConfirmId(0)
      })

    return (
      <Dialog
        wide
        title={`任务 #${item.id} 工时`}
        subtitle={item.title}
        busy={busy}
        onClose={onClose}
        onSubmit={submit}
      >
        {data && (
          <p className="mz-note">
            {`预计 ${data.estimate} 小时，已消耗 ${data.consumed} 小时，剩余 ${data.left} 小时`}
          </p>
        )}
        {loading && !data && <p className="mz-note">正在读取工时记录…</p>}
        {data && !data.efforts.length && <p className="mz-note">还没有工时记录</p>}
        {data && data.efforts.length > 0 && (
          <table className="mz-efforts">
            <thead>
              <tr>
                <th>日期</th>
                <th>登记人</th>
                <th>工作内容</th>
                <th>耗时</th>
                <th>剩余</th>
                <th aria-label="操作" />
              </tr>
            </thead>
            <tbody>
              {data.efforts.map(effort => (
                <tr key={effort.id}>
                  <td>{effort.date}</td>
                  <td>{effort.accountName}</td>
                  <td className="mz-effort-work">{effort.work}</td>
                  <td>{effort.consumed}</td>
                  <td>{effort.left}</td>
                  <td>
                    {confirmId === effort.id ? (
                      <span className="mz-actions">
                        <button
                          type="button"
                          className="mz-link danger"
                          disabled={busy}
                          onClick={() => void remove(effort.id)}
                        >
                          确认删除
                        </button>
                        <button type="button" className="mz-link" disabled={busy} onClick={() => setConfirmId(0)}>
                          取消
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="mz-link"
                        title="删除"
                        aria-label={`删除 ${effort.date} 的工时`}
                        disabled={busy}
                        onClick={() => setConfirmId(effort.id)}
                      >
                        <Icon name="trash" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="mz-rows">
          <div className="mz-row mz-note" aria-hidden="true">
            <span>日期</span>
            <span>工作内容</span>
            <span>耗时（小时）</span>
            <span>剩余（小时）</span>
          </div>
          {rows.map((row, index) => {
            const control = (name: 'date' | 'work' | 'consumed' | 'left', label: string) => ({
              className: 'mz-input',
              'aria-label': `第 ${index + 1} 行${label}`,
              value: row[name],
              onChange: (event: any) => change(row.key, { [name]: event.target.value })
            })
            return (
              <div key={row.key} className="mz-row">
                <input type="date" {...control('date', '日期')} />
                <textarea rows={1} {...control('work', '工作内容')} />
                <input inputMode="decimal" {...control('consumed', '耗时')} />
                <input inputMode="decimal" {...control('left', '剩余')} />
                <button
                  type="button"
                  className="mz-link"
                  title="移除"
                  aria-label={`移除第 ${index + 1} 行`}
                  disabled={rows.length === 1}
                  onClick={() => setRows(list => list.filter(entry => entry.key !== row.key))}
                >
                  <Icon name="trash" />
                </button>
              </div>
            )
          })}
          <button type="button" className="mz-link mz-left" onClick={() => setRows(list => [...list, blankRow()])}>
            <Icon name="plus" size={14} />
            再加一行
          </button>
        </div>
        <Polish
          kind="workhour"
          disabled={busy}
          fields={rows.map((row, index) => ({
            key: String(row.key),
            label: rows.length > 1 ? `第 ${index + 1} 行工作内容` : '工作内容',
            text: row.work
          }))}
          onApply={(key, work) => change(Number(key), { work })}
        />
        <p className="mz-note">剩余填 0 时，禅道可能会把任务改为已完成。</p>
        <ErrorText text={error} />
        <DialogFoot
          busy={busy}
          disabled={loading}
          cancel="关闭"
          submit={busy ? '处理中…' : '保存工时'}
          onClose={onClose}
        />
      </Dialog>
    )
  }
}
