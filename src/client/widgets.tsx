/** 面板和弹窗共用的小控件。 */
namespace MycoZentao {
  export interface SelectOption {
    value: string
    label: string
    suffix?: string
  }

  export const toOptions = (list: Array<{ id: string | number; name: string }>): SelectOption[] =>
    list.map(item => ({ value: String(item.id), label: item.name }))
  export const userOptions = (users: Array<{ account: string; name: string }>): SelectOption[] => [
    { value: '', label: '暂不指派' },
    ...users.map(user => ({ value: user.account, label: user.name, suffix: user.account }))
  ]

  /** 打开组件时取一次数据；组件关掉后结果作废。 */
  export function useLoad(job: (alive: () => boolean) => Promise<void>): void {
    React.useEffect(() => {
      let alive = true
      void job(() => alive)
      return () => {
        alive = false
      }
    }, [])
  }

  /** 线条图标，跟着文字的颜色。 */
  export const Icon = ({ name, size = 15 }: { name: ZentaoIconName; size?: number }) => (
    <svg
      className={`mz-icon ${name === 'loading' ? 'spin' : ''}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {ZENTAO_ICONS[name].map(d => (
        <path key={d} d={d} />
      ))}
    </svg>
  )

  // ---------- 下拉 ----------

  /**
   * 下拉菜单的开合与定位。菜单用 popover 放进顶层，不会被弹窗或滚动区域裁掉。
   * 菜单挂在触发按钮旁边，所以下拉不能放进 label：点菜单会被当成点按钮。
   */
  function useMenu(minWidth: number) {
    const [open, setOpen] = React.useState(false)
    const root = React.useRef<HTMLElement | null>(null)
    const trigger = React.useRef<HTMLElement | null>(null)
    const menu = React.useRef<HTMLElement | null>(null)

    React.useLayoutEffect(() => {
      if (!open) return
      const place = () => {
        const box = menu.current
        const rect = trigger.current?.getBoundingClientRect()
        if (!box || !rect) return
        const width = Math.min(Math.max(rect.width, minWidth), window.innerWidth - 16)
        const below = window.innerHeight - rect.bottom - 14
        const up = below < 200 && rect.top > below
        Object.assign(box.style, {
          width: `${width}px`,
          left: `${Math.min(Math.max(8, rect.left), window.innerWidth - width - 8)}px`,
          top: up ? 'auto' : `${rect.bottom + 4}px`,
          bottom: up ? `${window.innerHeight - rect.top + 4}px` : 'auto',
          maxHeight: `${Math.min(360, Math.max(140, up ? rect.top - 14 : below))}px`
        })
      }
      const onPointer = (event: Event) => {
        if (!root.current?.contains(event.target as Node)) setOpen(false)
      }
      const onScroll = (event: Event) => {
        if (event.target !== menu.current) place()
      }
      menu.current?.showPopover()
      place()
      // 自动聚焦在显示之前发生，那时还聚焦不上
      menu.current?.querySelector('input')?.focus()
      document.addEventListener('pointerdown', onPointer, true)
      window.addEventListener('resize', place)
      window.addEventListener('scroll', onScroll, true)
      return () => {
        document.removeEventListener('pointerdown', onPointer, true)
        window.removeEventListener('resize', place)
        window.removeEventListener('scroll', onScroll, true)
      }
    }, [open])

    const close = () => {
      setOpen(false)
      trigger.current?.focus()
    }
    /** Esc 只关菜单，不能连外面的弹窗一起关掉 */
    const onKeyDown = (event: KeyboardEvent) => {
      if (!open || event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      close()
    }
    /** 用 Tab 离开时收起 */
    const onBlur = (event: FocusEvent) => {
      if (event.relatedTarget && !root.current?.contains(event.relatedTarget as Node)) setOpen(false)
    }
    return { open, setOpen, close, trigger, menu, rootProps: { ref: root, onKeyDown, onBlur } }
  }

  /** 选项多时只画前面这些，其余靠搜索 */
  const OPTION_MAX = 200
  /** 选项超过这么多才显示搜索框 */
  const SEARCH_FROM = 10

  export function Select(props: {
    label: string
    value: string
    options: SelectOption[]
    onChange: (value: string) => void
    placeholder?: string
    className?: string
    minWidth?: number
    disabled?: boolean
    /** 打开菜单时调用，用来更新选项 */
    onOpen?: () => void
  }) {
    const { label, value, options, onChange, placeholder = '请选择', className = '' } = props
    const { open, setOpen, close, trigger, menu, rootProps } = useMenu(props.minWidth ?? 180)
    const [search, setSearch] = React.useState('')
    const [active, setActive] = React.useState(0)
    const words = search.toLowerCase().split(/\s+/).filter(Boolean)
    const matched = options.filter(option => {
      const text = `${option.label} ${option.suffix ?? ''}`.toLowerCase()
      return words.every(word => text.includes(word))
    })
    const visible = matched.slice(0, OPTION_MAX)
    const current = options.find(option => option.value === value)

    React.useEffect(() => {
      menu.current?.querySelector('.active')?.scrollIntoView({ block: 'nearest' })
    }, [open, active, search])

    const toggle = () => {
      setSearch('')
      setActive(Math.max(options.findIndex(option => option.value === value), 0))
      setOpen(!open)
      if (!open) props.onOpen?.()
    }
    const choose = (option?: SelectOption) => {
      if (!option) return
      close()
      if (option.value !== value) onChange(option.value)
    }
    const onKeyDown = (event: any) => {
      rootProps.onKeyDown(event)
      // 输入法选词时的回车不是选中
      if (event.nativeEvent.isComposing) return
      const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
      if (step) {
        event.preventDefault()
        if (!open) toggle()
        else setActive((active + step + visible.length) % Math.max(visible.length, 1))
      } else if (open && event.key === 'Enter') {
        event.preventDefault()
        choose(visible[active])
      }
    }
    return (
      <div className={`mz-select ${className}`} {...rootProps} onKeyDown={onKeyDown}>
        <button
          ref={trigger}
          type="button"
          className="mz-select-trigger"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label={`${label}：${current?.label ?? placeholder}`}
          title={current?.label}
          disabled={props.disabled}
          onClick={toggle}
        >
          <span className={`mz-select-label ${current ? '' : 'empty'}`}>{current?.label ?? placeholder}</span>
          {current?.suffix && <span className="mz-select-suffix">{current.suffix}</span>}
          <span className="mz-select-caret" />
        </button>
        {open && (
          <div ref={menu} popover="manual" className="mz-menu" role="listbox" aria-label={label}>
            {options.length > SEARCH_FROM && (
              <input
                className="mz-input"
                type="search"
                placeholder="搜索"
                aria-label={`搜索${label}`}
                value={search}
                onInput={(event: any) => event.stopPropagation()}
                onChange={(event: any) => {
                  setSearch(event.target.value)
                  setActive(0)
                }}
              />
            )}
            {visible.map((option, index) => (
              <div
                key={option.value}
                className={`mz-option ${index === active ? 'active' : ''}`}
                role="option"
                aria-selected={option.value === value}
                title={option.label}
                onPointerMove={() => index !== active && setActive(index)}
                onClick={() => choose(option)}
              >
                <span className="mz-select-label">{option.label}</span>
                {option.suffix && <span className="mz-select-suffix">{option.suffix}</span>}
              </div>
            ))}
            {!visible.length && <p className="mz-note">没有匹配</p>}
            {matched.length > visible.length && (
              <p className="mz-note">还有 {matched.length - visible.length} 个，输入关键字缩小范围</p>
            )}
          </div>
        )}
      </div>
    )
  }

  export function MultiSelect(props: {
    /** 选的是什么，用在提示文字里 */
    noun: string
    options: Array<{ id: string; name: string }>
    value: string[]
    onChange: (ids: string[]) => void
    /** 带全选、清空和计数 */
    bulk?: boolean
    className?: string
  }) {
    const { noun, options, value, onChange, bulk, className = '' } = props
    const { open, setOpen, trigger, menu, rootProps } = useMenu(240)
    const [search, setSearch] = React.useState('')
    const visible = options.filter(option => option.name.toLowerCase().includes(search.trim().toLowerCase()))
    const names = options.filter(option => value.includes(option.id)).map(option => option.name)
    const many = bulk && options.length > 1
    const label = !names.length
      ? `未选择${noun}`
      : many && names.length === options.length
        ? `全部${noun}`
        : names.join('、')
    /** 按选项的顺序给出，保存下来的选择才稳定 */
    const update = (ids: string[]) => onChange(options.map(option => option.id).filter(id => ids.includes(id)))
    return (
      <div className={`mz-select ${className}`} {...rootProps}>
        <button
          ref={trigger}
          type="button"
          className="mz-select-trigger"
          aria-haspopup="true"
          aria-expanded={open}
          aria-label={`选择${noun}：${label}`}
          title={label}
          onClick={() => {
            setSearch('')
            setOpen(!open)
          }}
        >
          <span className={`mz-select-label ${names.length ? '' : 'empty'}`}>{label}</span>
          {many && <span className="mz-select-suffix">{`${names.length}/${options.length}`}</span>}
          <span className="mz-select-caret" />
        </button>
        {open && (
          <div ref={menu} popover="manual" className="mz-menu" role="group" aria-label={`选择${noun}`}>
            {options.length > SEARCH_FROM && (
              <input
                className="mz-input"
                type="search"
                placeholder={`搜索${noun}`}
                aria-label={`搜索${noun}`}
                value={search}
                onChange={(event: any) => setSearch(event.target.value)}
              />
            )}
            {many && (
              <div className="mz-menu-actions">
                <button
                  type="button"
                  className="mz-link"
                  disabled={names.length === options.length}
                  onClick={() => update(options.map(option => option.id))}
                >
                  全选
                </button>
                <button type="button" className="mz-link" disabled={!names.length} onClick={() => update([])}>
                  清空
                </button>
              </div>
            )}
            {visible.map(option => (
              <label key={option.id} className="mz-option">
                <input
                  type="checkbox"
                  checked={value.includes(option.id)}
                  onChange={(event: any) =>
                    update(event.target.checked ? [...value, option.id] : value.filter(id => id !== option.id))
                  }
                />
                <span className="mz-select-label">{option.name}</span>
              </label>
            ))}
            {!visible.length && <p className="mz-note">没有匹配</p>}
          </div>
        )}
      </div>
    )
  }

  // ---------- 表单 ----------

  /** 原生控件用 label 包住；自己画的下拉用 div（plain），原因见 useMenu。 */
  export function Field(props: { label: string; required?: boolean; plain?: boolean; extra?: any; children: any }) {
    const Tag: any = props.plain ? 'div' : 'label'
    const title = <span className={props.required ? 'mz-required' : undefined}>{props.label}</span>
    return (
      <Tag className="mz-field">
        {props.extra ? (
          <div className="mz-field-head">
            {title}
            {props.extra}
          </div>
        ) : (
          title
        )}
        {props.children}
      </Tag>
    )
  }

  export function SelectField(props: {
    label: string
    required?: boolean
    extra?: any
    value: string
    options: SelectOption[]
    onChange: (value: string) => void
  }) {
    const { label, required, extra, value, options, onChange } = props
    return (
      <Field plain label={label} required={required} extra={extra}>
        <Select label={label} value={value} options={options} onChange={onChange} />
      </Field>
    )
  }

  export function Check(props: { checked: boolean; onChange: (on: boolean) => void; title?: string; children: any }) {
    return (
      <label className="mz-check" title={props.title}>
        <input
          type="checkbox"
          checked={props.checked}
          onChange={(event: any) => props.onChange(event.target.checked)}
        />
        <span>{props.children}</span>
      </label>
    )
  }

  /** 带历史记录的搜索框。输入法选词期间不触发搜索，否则列表会按拼音筛一遍。 */
  export function SearchBox(props: {
    value: string
    /** 历史存在哪一份 */
    historyKey: string
    onChange: (text: string) => void
    /** 内容已经定了（按了回车或选了历史），不用再等输入停下来 */
    onSearch: () => void
    placeholder: string
    label: string
    title?: string
  }) {
    const id = React.useId()
    const [history] = React.useState(() => new SearchHistory(props.historyKey, props.value))
    const [draft, setDraft] = React.useState<string | null>(null)
    const [, render] = React.useState(0)
    // 内容也可能在别处改掉，以外面的为准
    history.text = props.value
    const { shown, active } = history

    const run = (job: () => void) => {
      const before = history.text
      job()
      if (history.text !== before) props.onChange(history.text)
      render(count => count + 1)
    }
    const choose = (text: string) => {
      run(() => history.pick(text))
      props.onSearch()
    }
    const onKeyDown = (event: any) => {
      // 输入法选字时的回车和方向键不算
      if (event.nativeEvent.isComposing || event.keyCode === 229) return
      const current = shown[active]
      if (event.key === 'Enter') {
        if (current) return choose(current)
        run(() => history.commit())
        props.onSearch()
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        run(() => history.move(event.key === 'ArrowDown' ? 1 : -1))
      } else if (event.key === 'Escape' && shown.length) {
        // 先收起下拉，再按一次才清空输入框
        event.preventDefault()
        event.stopPropagation()
        run(() => history.collapse())
      } else if (event.key === 'Delete' && event.shiftKey && current) {
        event.preventDefault()
        run(() => history.remove(current))
      }
    }
    return (
      <div className="mz-search">
        <input
          className="mz-input"
          type="search"
          maxLength={100}
          autoComplete="off"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={shown.length > 0}
          aria-controls={shown.length ? id : undefined}
          aria-activedescendant={active < 0 ? undefined : `${id}-${active}`}
          placeholder={props.placeholder}
          aria-label={props.label}
          title={props.title}
          value={draft ?? props.value}
          onChange={(event: any) => {
            if (event.nativeEvent.isComposing) setDraft(event.target.value)
            else run(() => history.input(event.target.value))
          }}
          onCompositionEnd={(event: any) => {
            setDraft(null)
            run(() => history.input(event.target.value))
          }}
          onClick={() => run(() => history.expand())}
          // 只是切到别的窗口时焦点还在这里，内容可能才打到一半
          onBlur={(event: any) =>
            run(() => (document.activeElement === event.target ? history.collapse() : history.commit()))
          }
          onKeyDown={onKeyDown}
        />
        {shown.length > 0 && (
          // 按下时不让输入框失去焦点，删完一条还能接着选
          <div
            id={id}
            className="mz-search-menu"
            role="listbox"
            aria-label="搜索历史"
            onMouseDown={(event: any) => event.preventDefault()}
          >
            {shown.map((text, index) => (
              <div
                key={text}
                id={`${id}-${index}`}
                className={`mz-search-option ${index === active ? 'active' : ''}`}
                role="option"
                aria-selected={index === active}
                onClick={() => choose(text)}
              >
                <span title={text}>{text}</span>
                <button
                  type="button"
                  tabIndex={-1}
                  title="删除这条记录（Shift+Delete）"
                  aria-label={`删除搜索记录 ${text}`}
                  onClick={(event: any) => {
                    event.stopPropagation()
                    run(() => history.remove(text))
                  }}
                >
                  <Icon name="close" size={11} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    )
  }

  export function Dialog(props: {
    title: string
    subtitle?: string
    wide?: boolean
    busy: boolean
    onClose: () => void
    onSubmit: () => void
    onPaste?: (event: any) => void
    children: any
  }) {
    const box = React.useRef<HTMLDialogElement | null>(null)
    const edited = React.useRef(false)
    React.useEffect(() => {
      box.current?.showModal()
    }, [])
    /** 已经填了内容时 Esc 不关，免得误按丢掉 */
    const keep = () => props.busy || edited.current
    const onEscape = () => {
      if (!keep()) props.onClose()
    }
    return (
      <dialog
        ref={box}
        className={`mz-theme mz-dialog ${props.wide ? 'wide' : ''}`}
        aria-label={props.title}
        onCancel={(event: any) => {
          // 里面的文件选择框取消时也会冒泡上来
          if (event.target !== box.current) return
          event.preventDefault()
          onEscape()
        }}
        // 浏览器不许连续拦截 cancel，第二次 Esc 会直接关掉，这时再打开
        onClose={(event: any) => {
          if (event.target !== box.current) return
          if (keep()) box.current?.showModal()
          else props.onClose()
        }}
        onKeyDown={(event: any) => {
          // 弹窗里的按键不该触发 dsh 的快捷键
          event.stopPropagation()
          if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
          event.preventDefault()
          onEscape()
        }}
      >
        <form
          noValidate
          onInput={() => {
            edited.current = true
          }}
          onPaste={props.onPaste}
          onSubmit={(event: any) => {
            event.preventDefault()
            props.onSubmit()
          }}
        >
          <h2>{props.title}</h2>
          {props.subtitle && <p className="mz-dialog-sub">{props.subtitle}</p>}
          {props.children}
        </form>
      </dialog>
    )
  }

  export function DialogFoot(props: {
    busy: boolean
    disabled?: boolean
    submit: string
    cancel?: string
    onClose: () => void
    children?: any
  }) {
    return (
      <div className="mz-dialog-foot">
        <button type="button" className="mz-btn" disabled={props.busy} onClick={props.onClose}>
          {props.cancel ?? '取消'}
        </button>
        {props.children}
        <button type="submit" className="mz-btn primary" disabled={props.busy || props.disabled}>
          {props.submit}
        </button>
      </div>
    )
  }

  export const ErrorText = (props: { text: string }) =>
    props.text ? (
      <p className="mz-error" role="alert">
        {props.text}
      </p>
    ) : null

  /** 待上传的附件。 */
  export function FilePicker(props: {
    files: File[]
    error: string
    onAdd: (files: File[]) => void
    onRemove: (index: number) => void
  }) {
    const input = React.useRef<HTMLInputElement | null>(null)
    return (
      <div>
        <ul className="mz-files">
          <li>
            <button type="button" className="mz-link" onClick={() => input.current?.click()}>
              <Icon name="attach" size={14} />
              添加附件
            </button>
            <span className="mz-note">截图可以直接粘贴，最多 10 个，共 20 MB</span>
          </li>
          {props.files.map((file, index) => (
            <li key={`${index}${file.name}`}>
              <span>{file.name}</span>
              <span className="mz-note">{formatSize(file.size)}</span>
              <button
                type="button"
                className="mz-link"
                title="移除"
                aria-label={`移除附件 ${file.name}`}
                onClick={() => props.onRemove(index)}
              >
                <Icon name="trash" />
              </button>
            </li>
          ))}
        </ul>
        <input
          ref={input}
          type="file"
          multiple
          hidden
          onChange={(event: any) => {
            props.onAdd([...event.target.files])
            // 清空后才能再次选同一个文件
            event.target.value = ''
          }}
        />
        <ErrorText text={props.error} />
      </div>
    )
  }

  // ---------- 条目 ----------

  /** 条目上的操作。详情里带文字；列表里（compact）只有图标，也只放常用的。 */
  export function ItemActions(props: {
    item: ZentaoItem
    compact?: boolean
    /** 现在为什么还不能新建对话，可以时为空 */
    waiting: string
    onAct: (name: ZentaoAction) => void
  }) {
    const { item, compact, waiting, onAct } = props
    const style = compact ? 'mz-icon-btn' : 'mz-btn'
    const hint = (label: string) => (compact ? { title: label, 'aria-label': `${label} #${item.id}` } : {})
    return (
      <div className={compact ? 'mz-item-actions' : 'mz-actions'}>
        {itemActions(item, compact).map(({ name, label }) => {
          const wait = name === 'chat' ? waiting : ''
          return (
            <button
              key={name}
              type="button"
              className={name === 'chat' && !compact ? `${style} primary` : style}
              disabled={Boolean(wait)}
              {...hint(label)}
              {...(wait ? { title: wait } : {})}
              onClick={() => onAct(name)}
            >
              <Icon name={wait ? 'loading' : name} />
              {!compact && label}
            </button>
          )
        })}
        <a className={style} href={item.url} target="_blank" rel="noopener noreferrer" {...hint('在禅道打开')}>
          <Icon name="external" />
          {!compact && '在禅道打开'}
        </a>
      </div>
    )
  }

  export function OverTag({ item }: { item: ZentaoItem }) {
    const over = overBudget(item)
    if (!over) return null
    return (
      <span className="mz-tag over" title={`预计 ${item.estimate} 小时，已消耗 ${item.consumed} 小时`}>
        {`超预算 ${over}h`}
      </span>
    )
  }

  /** 父子任务不在同一个需求下。 */
  export const MismatchTag = ({ mismatch }: { mismatch?: ZentaoMismatch }) =>
    mismatch ? (
      <span className="mz-tag mismatch" title={mismatch.text}>
        需求不一致
      </span>
    ) : null

  /** 文字和图片按禅道里的次序显示。 */
  export const RichText = ({ parts }: { parts: ZentaoRichPart[] }) => (
    <div className="mz-rich">
      {parts.map((part, index) => (
        <React.Fragment key={index}>
          {part.text && <p className="mz-text">{part.text}</p>}
          <Images images={part.images} />
        </React.Fragment>
      ))}
    </div>
  )

  export function Images({ images }: { images: ZentaoImageRef[] }) {
    const [failed, setFailed] = React.useState<string[]>([])
    const [preview, setPreview] = React.useState<ZentaoImageRef | null>(null)
    if (!images.length) return null
    return (
      <div className="mz-images">
        {images.map((image, index) => {
          const broken = failed.includes(image.url)
          return (
            <button
              // 同一张图在正文里可能出现两次
              key={index}
              type="button"
              className="mz-image"
              title={broken ? '图片加载失败，可以到禅道查看' : image.name}
              disabled={broken}
              onClick={() => setPreview(image)}
            >
              {broken ? (
                <span>图片加载失败</span>
              ) : (
                <img
                  src={imageSrc(image)}
                  alt={image.name}
                  loading="lazy"
                  onError={() => setFailed(list => [...list, image.url])}
                />
              )}
            </button>
          )
        })}
        {preview && <Preview image={preview} onClose={() => setPreview(null)} />}
      </div>
    )
  }

  function Preview({ image, onClose }: { image: ZentaoImageRef; onClose: () => void }) {
    const box = React.useRef<HTMLDialogElement | null>(null)
    React.useEffect(() => {
      box.current?.showModal()
    }, [])
    return (
      <dialog ref={box} className="mz-theme mz-preview" aria-label={image.name} onClick={onClose} onClose={onClose}>
        <img src={imageSrc(image)} alt={image.name} />
      </dialog>
    )
  }

  /** 已上传的附件，包括图片。 */
  export function Attachments(props: {
    files: ZentaoFile[]
    saves: Map<number, ZentaoSave>
    onSave: (file: ZentaoFile) => void
  }) {
    return (
      <ul className="mz-attachments">
        {props.files.map(file => {
          const save = props.saves.get(file.id)
          return (
            <li key={file.id}>
              <span>{file.name}</span>
              <span className="mz-note">{formatSize(file.size)}</span>
              <button
                type="button"
                className="mz-link"
                disabled={save?.busy}
                aria-label={`下载附件 ${file.name}`}
                onClick={() => props.onSave(file)}
              >
                <Icon name={save?.busy ? 'loading' : 'download'} size={14} />
                {!save?.busy ? '下载' : save.text ? '排队中…' : '正在读取…'}
              </button>
              {save?.text && (
                <p className={save.failed ? 'mz-error' : 'mz-note'} role={save.failed ? 'alert' : 'status'}>
                  {save.text}
                </p>
              )}
            </li>
          )
        })}
      </ul>
    )
  }
}
