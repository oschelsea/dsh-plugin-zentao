/** 新建弹窗：建任务、提需求、提 Bug。 */
namespace MycoZentao {
  // ---------- 建任务 ----------

  type TaskRow = ZentaoNewTask & { key: number; describing: boolean }
  let taskKey = 0

  export function TaskDialog(props: {
    item: ZentaoItem
    executionId: number
    onClose: () => void
    onDone: (count: number) => void
  }) {
    const { item, executionId, onClose, onDone } = props
    const isParent = item.kind === 'task'
    const [options, setOptions] = React.useState<ZentaoTaskOptions | null>(null)
    const [rows, setRows] = React.useState<TaskRow[]>([])
    const [storyId, setStoryId] = React.useState('')
    const [busy, setBusy] = React.useState(false)
    const [error, setError] = React.useState('')
    const target = {
      executionId,
      storyId: isParent ? Number(storyId) : item.id,
      parentId: isParent ? item.id : 0
    }

    const add = (from: ZentaoTaskOptions) =>
      setRows(list => [...list, { ...nextTaskRow(from, list.at(-1)), key: ++taskKey, describing: false }])
    const change = (key: number, patch: Partial<TaskRow>) =>
      setRows(list => list.map(row => (row.key === key ? { ...row, ...patch } : row)))

    useLoad(async alive => {
      try {
        const data = await request<ZentaoTaskOptions>('taskOptions', target)
        if (!alive()) return
        setOptions(data)
        add(data)
      } catch (err) {
        if (alive()) setError(messageOf(err))
      }
    })

    // 每行的合法性由宿主整批校验，错误里带行号
    async function submit() {
      if (busy || !options) return
      setBusy(true)
      setError('')
      try {
        const { count } = await request<{ count: number }>('taskCreate', {
          ...target,
          rows: rows.map(({ key: _key, describing: _describing, ...row }) => row)
        })
        onDone(count)
      } catch (err) {
        setError(messageOf(err))
        setBusy(false)
      }
    }

    return (
      <Dialog
        wide
        title={isParent ? '建子任务' : '建任务'}
        subtitle={`${isParent ? '父任务' : '需求'} #${item.id} ${item.title}`}
        busy={busy}
        onClose={onClose}
        onSubmit={submit}
      >
        {!options && !error && <p className="mz-note">正在读取可选项…</p>}
        {options && (
          <>
            <p className="mz-note">所属迭代：{options.executionName}</p>
            {options.stories.length > 0 && (
              <SelectField
                label="相关需求（父任务没有关联需求）"
                value={storyId}
                options={toOptions(options.stories)}
                onChange={setStoryId}
              />
            )}
            {rows.map((row, index) => (
              <section key={row.key} className="mz-new-task">
                <div className="mz-new-head">
                  <span className="mz-note">{index + 1}</span>
                  <input
                    className="mz-input"
                    maxLength={255}
                    autoFocus
                    placeholder="任务名称"
                    aria-label={`第 ${index + 1} 行任务名称`}
                    value={row.name}
                    onChange={(event: any) => change(row.key, { name: event.target.value })}
                  />
                  {rows.length > 1 && (
                    <button
                      type="button"
                      className="mz-link"
                      title="移除"
                      aria-label={`移除第 ${index + 1} 行`}
                      onClick={() => setRows(list => list.filter(entry => entry.key !== row.key))}
                    >
                      <Icon name="trash" />
                    </button>
                  )}
                </div>
                <div className="mz-new-fields">
                  <SelectField
                    label="类型"
                    value={row.type}
                    options={toOptions(options.types)}
                    onChange={type => change(row.key, { type })}
                  />
                  <SelectField
                    label="指派给"
                    value={row.assignedTo}
                    options={userOptions(options.members)}
                    onChange={assignedTo => change(row.key, { assignedTo })}
                  />
                  <Field label="预计（小时）">
                    <input
                      className="mz-input"
                      inputMode="decimal"
                      value={row.estimate}
                      onChange={(event: any) => change(row.key, { estimate: event.target.value })}
                    />
                  </Field>
                  <Field label="预计开始">
                    <input
                      className="mz-input"
                      type="date"
                      value={row.estStarted}
                      onChange={(event: any) => change(row.key, { estStarted: event.target.value })}
                    />
                  </Field>
                  <Field label="截止日期">
                    <input
                      className="mz-input"
                      type="date"
                      min={row.estStarted}
                      value={row.deadline}
                      onChange={(event: any) => change(row.key, { deadline: event.target.value })}
                    />
                  </Field>
                </div>
                {row.describing ? (
                  <textarea
                    className="mz-input"
                    rows={3}
                    autoFocus
                    placeholder="任务描述"
                    aria-label={`第 ${index + 1} 行任务描述`}
                    value={row.desc}
                    onChange={(event: any) => change(row.key, { desc: event.target.value })}
                  />
                ) : (
                  <button
                    type="button"
                    className="mz-link mz-left"
                    onClick={() => change(row.key, { describing: true })}
                  >
                    <Icon name="comment" size={14} />
                    填写描述
                  </button>
                )}
              </section>
            ))}
            <button type="button" className="mz-link mz-left" onClick={() => add(options)}>
              <Icon name="plus" size={14} />
              再加一个任务
            </button>
          </>
        )}
        <ErrorText text={error} />
        <DialogFoot
          busy={busy}
          disabled={!options}
          submit={busy ? '创建中…' : rows.length > 1 ? `创建 ${rows.length} 个任务` : '创建'}
          onClose={onClose}
        />
      </Dialog>
    )
  }

  // ---------- 提需求、提 Bug 共用 ----------

  interface CreateProps {
    products: Product[]
    product: number
    executionId: number
    onClose: () => void
    onDone: (created: ZentaoCreated) => void
  }

  /** 按产品读可选项，收附件，提交。失败时保留已填内容，也不自动重试。 */
  function useCreate<T>(name: 'story' | 'bug', onDone: CreateProps['onDone']) {
    const [options, setOptions] = React.useState<T | null>(null)
    const [loading, setLoading] = React.useState(false)
    const [busy, setBusy] = React.useState(false)
    const [error, setError] = React.useState('')
    const [uploads, setUploads] = React.useState<{ files: File[]; error: string }>({ files: [], error: '' })
    const next = React.useRef(latestOnly())
    const pasted = React.useRef(0)

    async function load(query: object, loaded: (options: T) => void) {
      const current = next.current()
      setLoading(true)
      setError('')
      try {
        const data = await request<T>(`${name}CreateOptions`, query)
        if (!current()) return
        setOptions(data)
        loaded(data)
      } catch (err) {
        if (!current()) return
        // 不能让别的产品的选项留在这个产品下面
        setOptions(null)
        setError(messageOf(err))
      }
      setLoading(false)
    }

    const addFiles = (added: File[]) => setUploads(last => addUploads(last.files, added))
    const removeFile = (index: number) =>
      setUploads(last => ({ files: last.files.filter((_, at) => at !== index), error: '' }))
    /** 截图直接粘贴成附件。从文档里复制的文字也会带一张图，那时按文字处理。 */
    function onPaste(event: any) {
      const data: DataTransfer = event.clipboardData
      const images = [...data.files].filter(file => file.type.startsWith('image/'))
      if (!images.length || data.getData('text/plain')) return
      event.preventDefault()
      // 粘贴来的都叫 image.png，不改名没法区分
      addFiles(
        images.map(
          file => new File([file], `截图${++pasted.current}.${file.type.split('/')[1] || 'png'}`, { type: file.type })
        )
      )
    }

    async function submit(body: object) {
      if (busy || loading || !options) return
      setBusy(true)
      setError('')
      try {
        const files = await Promise.all(
          uploads.files.map(async file => ({ name: file.name, type: file.type, data: await readBase64(file) }))
        )
        onDone(await request<ZentaoCreated>(`${name}Create`, { ...body, files }, { upload: true }))
      } catch (err) {
        setError(messageOf(err))
        setBusy(false)
      }
    }

    const blocked = busy || loading || !options
    const picker = (
      <FilePicker files={uploads.files} error={uploads.error} onAdd={addFiles} onRemove={removeFile} />
    )
    return { options, loading, busy, blocked, error, setError, load, onPaste, submit, picker }
  }

  /** 产品、分支、模块三个下拉，两个弹窗一样。 */
  function ScopeFields(props: {
    products: Product[]
    scope: { productId: string; branch: string }
    options: BranchOptions | null
    modules: Option[]
    module: string
    moduleRequired?: boolean
    onScope: (change: { productId?: string; branch: string }) => void
    onModule: (id: string) => void
  }) {
    const { products, scope, options, onScope } = props
    return (
      <div className="mz-grid">
        <SelectField
          label="所属产品"
          required
          value={scope.productId}
          options={toOptions(products)}
          // 分支是各产品自己的，换产品后由宿主重新给默认值
          onChange={productId => onScope({ productId, branch: '' })}
        />
        {options && options.branches.length > 0 && (
          <SelectField
            label={`所属${options.branchLabel}`}
            required
            value={scope.branch}
            options={toOptions(options.branches)}
            onChange={branch => onScope({ branch })}
          />
        )}
        {options && (
          <SelectField
            label="所属模块"
            required={props.moduleRequired}
            value={props.module}
            options={toOptions(props.modules)}
            onChange={props.onModule}
          />
        )}
      </div>
    )
  }

  // ---------- 提需求 ----------

  export function StoryDialog(props: CreateProps & { executionName: string }) {
    const { products, executionId, executionName, onClose } = props
    const [scope, setScope] = React.useState({ productId: String(props.product), branch: '' })
    const [join, setJoin] = React.useState(true)
    const [form, patch] = useForm({
      module: '',
      title: '',
      reviewers: [] as string[],
      assignedTo: '',
      category: '',
      pri: '',
      estimate: '',
      spec: '',
      verify: ''
    })
    const create = useCreate<ZentaoStoryOptions>('story', props.onDone)
    const { options, busy } = create

    const load = (change: Partial<typeof scope> = {}) => {
      const next = { ...scope, ...change }
      setScope(next)
      return create.load({ executionId, ...next, productId: Number(next.productId) }, data => {
        setScope(last => ({ ...last, branch: data.branch }))
        patch(last => {
          const reviewers = last.reviewers.filter(account => data.reviewers.some(user => user.account === account))
          return {
            module: keepChoice(last.module, data.modules, data.module || '0'),
            category: keepChoice(last.category, data.categories, data.category),
            pri: keepChoice(last.pri, data.pris, data.pri),
            reviewers: reviewers.length ? reviewers : data.reviewer
          }
        })
      })
    }
    useLoad(() => load())

    /** 必填项跟随禅道后台的设置。 */
    const need = (name: string) => options?.required.includes(name) ?? false

    function submit(draft: boolean) {
      const checks: Array<[label: string, required: boolean, filled: boolean]> = [
        // 根模块「/」的编号是 0，禅道也当作没选
        ['所属模块', need('module'), Number(form.module) > 0],
        ['需求名称', true, Boolean(form.title.trim())],
        ['评审人', need('reviewer'), form.reviewers.length > 0],
        ['指派给', need('assignedTo'), Boolean(form.assignedTo)],
        ['类别', need('category'), Boolean(form.category)],
        ['优先级', need('pri'), Boolean(form.pri)],
        ['预计', need('estimate'), Number(form.estimate) > 0],
        ['描述', need('spec'), Boolean(form.spec.trim())],
        ['验收标准', need('verify'), Boolean(form.verify.trim())]
      ]
      const empty = checks.filter(([, required, filled]) => required && !filled).map(([label]) => label)
      if (empty.length) return create.setError(`还没有填写：${empty.join('、')}`)
      const { productId, branch } = scope
      void create.submit({ executionId, productId: Number(productId), branch, join, story: { ...form, draft } })
    }

    return (
      <Dialog
        wide
        title="提需求"
        busy={busy}
        onClose={onClose}
        onSubmit={() => submit(false)}
        onPaste={create.onPaste}
      >
        <ScopeFields
          products={products}
          scope={scope}
          options={options}
          modules={options?.modules ?? []}
          module={form.module}
          moduleRequired={need('module')}
          onScope={change => void load(change)}
          onModule={module => patch({ module })}
        />
        {create.loading && !options && <p className="mz-note">正在读取可选项…</p>}
        {options && (
          <>
            <Field label="需求名称" required>
              <input
                className="mz-input"
                maxLength={255}
                value={form.title}
                onChange={(event: any) => patch({ title: event.target.value })}
              />
            </Field>
            <div className="mz-grid">
              {need('reviewer') && (
                <Field plain label="评审人" required>
                  <MultiSelect
                    noun="评审人"
                    options={options.reviewers.map(user => ({ id: user.account, name: user.name }))}
                    value={form.reviewers}
                    onChange={reviewers => patch({ reviewers })}
                  />
                </Field>
              )}
              <SelectField
                label="指派给"
                required={need('assignedTo')}
                value={form.assignedTo}
                options={userOptions(options.users)}
                onChange={assignedTo => patch({ assignedTo })}
              />
              <SelectField
                label="类别"
                required={need('category')}
                value={form.category}
                options={toOptions(options.categories)}
                onChange={category => patch({ category })}
              />
              <SelectField
                label="优先级"
                required={need('pri')}
                value={form.pri}
                options={toOptions(options.pris)}
                onChange={pri => patch({ pri })}
              />
              <Field label="预计（小时）" required={need('estimate')}>
                <input
                  className="mz-input"
                  inputMode="decimal"
                  value={form.estimate}
                  onChange={(event: any) => patch({ estimate: event.target.value })}
                />
              </Field>
            </div>
            <Field label="描述" required={need('spec')}>
              <textarea
                className="mz-input"
                rows={5}
                placeholder="作为一名<某种类型的用户>，我希望<达成某些目的>，这样可以<开发的价值>。"
                value={form.spec}
                onChange={(event: any) => patch({ spec: event.target.value })}
              />
            </Field>
            <Field label="验收标准" required={need('verify')}>
              <textarea
                className="mz-input"
                rows={3}
                value={form.verify}
                onChange={(event: any) => patch({ verify: event.target.value })}
              />
            </Field>
            <Polish
              kind="story"
              disabled={busy}
              fields={[
                { key: 'title', label: '需求名称', text: form.title },
                { key: 'spec', label: '描述', text: form.spec },
                { key: 'verify', label: '验收标准', text: form.verify }
              ]}
              onApply={(key, text) => patch({ [key]: text })}
            />
            {create.picker}
            <Check checked={join} onChange={setJoin}>
              同时加入迭代「{executionName}」
            </Check>
          </>
        )}
        <ErrorText text={create.error} />
        <DialogFoot busy={busy} disabled={create.blocked} submit={busy ? '提交中…' : '提交'} onClose={onClose}>
          <button type="button" className="mz-btn" disabled={create.blocked} onClick={() => submit(true)}>
            存为草稿
          </button>
        </DialogFoot>
      </Dialog>
    )
  }

  // ---------- 提 Bug ----------

  const STEPS = '[步骤]\n\n[结果]\n\n[期望]\n'

  export function BugCreateDialog(props: CreateProps) {
    const { products, executionId, onClose } = props
    const [scope, setScope] = React.useState({
      productId: String(props.product),
      branch: '',
      allBuilds: false,
      allUsers: false
    })
    // 类型、严重程度、优先级的初始值和步骤模板都与禅道一致
    const [form, patch] = useForm({
      module: '',
      title: '',
      openedBuild: '',
      assignedTo: '',
      deadline: '',
      type: 'codeerror',
      severity: '3',
      pri: '3',
      steps: STEPS
    })
    const create = useCreate<ZentaoBugCreateOptions>('bug', props.onDone)
    const { options, busy } = create

    const load = (change: Partial<typeof scope> = {}) => {
      const next = { ...scope, ...change }
      setScope(next)
      return create.load({ executionId, ...next, productId: Number(next.productId) }, data => {
        setScope(last => ({ ...last, branch: data.branch }))
        const users = data.users.map(user => ({ id: user.account }))
        patch(last => ({
          module: keepChoice(last.module, data.modules, data.module || '0'),
          openedBuild: keepChoice(last.openedBuild, data.builds, data.builds.length === 1 ? data.builds[0].id : ''),
          assignedTo: keepChoice(last.assignedTo, users, data.assignedTo),
          type: keepChoice(last.type, data.types, data.types[0]?.id),
          severity: keepChoice(last.severity, data.severities, data.severities[0]?.id),
          pri: keepChoice(last.pri, data.pris, data.pris[0]?.id)
        }))
      })
    }
    useLoad(() => load())

    function submit() {
      const empty = [
        !form.title.trim() && 'Bug 标题',
        !form.openedBuild && '影响版本',
        !form.deadline && '截止日期'
      ].filter(Boolean)
      if (empty.length) return create.setError(`还没有填写：${empty.join('、')}`)
      const { productId, branch } = scope
      void create.submit({ executionId, productId: Number(productId), branch, bug: form })
    }

    return (
      <Dialog wide title="提 Bug" busy={busy} onClose={onClose} onSubmit={submit} onPaste={create.onPaste}>
        <ScopeFields
          products={products}
          scope={scope}
          options={options}
          modules={options?.modules ?? []}
          module={form.module}
          onScope={change => void load(change)}
          onModule={module => patch({ module })}
        />
        {create.loading && !options && <p className="mz-note">正在读取可选项…</p>}
        {options && (
          <>
            <p className="mz-note">
              {`所属项目：${options.projectName || '无'}　所属迭代：${options.executionName}`}
            </p>
            <Field label="Bug 标题" required>
              <input
                className="mz-input"
                maxLength={255}
                value={form.title}
                onChange={(event: any) => patch({ title: event.target.value })}
              />
            </Field>
            <div className="mz-grid">
              <SelectField
                label="影响版本"
                required
                extra={
                  <Check
                    title="不限于当前迭代的版本"
                    checked={scope.allBuilds}
                    onChange={allBuilds => void load({ allBuilds })}
                  >
                    所有
                  </Check>
                }
                value={form.openedBuild}
                options={toOptions(options.builds)}
                onChange={openedBuild => patch({ openedBuild })}
              />
              <SelectField
                label="指派给"
                extra={
                  <Check
                    title="不限于当前迭代的成员"
                    checked={scope.allUsers}
                    onChange={allUsers => void load({ allUsers })}
                  >
                    所有
                  </Check>
                }
                value={form.assignedTo}
                options={userOptions(options.users)}
                onChange={assignedTo => patch({ assignedTo })}
              />
              <Field label="截止日期" required>
                <input
                  className="mz-input"
                  type="date"
                  value={form.deadline}
                  onChange={(event: any) => patch({ deadline: event.target.value })}
                />
              </Field>
            </div>
            <div className="mz-grid">
              <SelectField
                label="Bug 类型"
                value={form.type}
                options={toOptions(options.types)}
                onChange={type => patch({ type })}
              />
              <SelectField
                label="严重程度"
                value={form.severity}
                options={toOptions(options.severities)}
                onChange={severity => patch({ severity })}
              />
              <SelectField
                label="优先级"
                value={form.pri}
                options={toOptions(options.pris)}
                onChange={pri => patch({ pri })}
              />
            </div>
            <Field label="重现步骤">
              <textarea
                className="mz-input"
                rows={9}
                value={form.steps}
                onChange={(event: any) => patch({ steps: event.target.value })}
              />
            </Field>
            <Polish
              kind="bug"
              disabled={busy}
              fields={[
                { key: 'title', label: 'Bug 标题', text: form.title },
                // 没动过的模板没有可润色的内容
                { key: 'steps', label: '重现步骤', text: form.steps.trim() === STEPS.trim() ? '' : form.steps }
              ]}
              onApply={(key, text) => patch({ [key]: text })}
            />
            {create.picker}
          </>
        )}
        <ErrorText text={create.error} />
        <DialogFoot busy={busy} disabled={create.blocked} submit={busy ? '提交中…' : '提交'} onClose={onClose} />
      </Dialog>
    )
  }
}
