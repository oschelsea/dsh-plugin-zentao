/** 右侧的条目详情。 */
namespace MycoZentao {
  export function Detail(props: { panel: PanelStore; onAct: (name: ZentaoAction, item: ZentaoItem) => void }) {
    const { panel, onAct } = props
    const { detail, detailError } = panel
    const item = detail?.item
    const mismatch = item?.kind === 'task' ? panel.mismatches[item.id] : undefined
    const kind = item && (item.isParent ? '父任务' : item.parentId ? '子任务' : KIND_NAMES[item.kind])
    return (
      <section className="mz-detail" aria-label="条目详情">
        <div className="mz-detail-top">
          <p className="mz-note">{item ? `${kind} #${item.id}` : ''}</p>
          <button
            type="button"
            className="mz-btn icon"
            title="关闭详情"
            aria-label="关闭详情"
            onClick={() => panel.clearDetail()}
          >
            <Icon name="close" />
          </button>
        </div>
        {detailError && (
          <div className="mz-actions">
            <ErrorText text={detailError} />
            <button type="button" className="mz-btn" onClick={() => void panel.reloadDetail()}>
              <Icon name="refresh" />
              重试
            </button>
          </div>
        )}
        {panel.loadingDetail && !detail && <p className="mz-empty">正在读取详情…</p>}
        {detail && item && (
          <>
            <header>
              <h2>
                <OverTag item={item} />
                <MismatchTag mismatch={mismatch} />
                {item.title}
              </h2>
              <ItemActions
                item={item}
                waiting={detail.taskHours === 'pending' ? '正在读取任务，读完就可以新建' : ''}
                onAct={name => onAct(name, item)}
              />
              {mismatch && <p className="mz-warn">父子任务应该属于同一个需求，这里不一致：{mismatch.text}。</p>}
              {item.isParent && (
                <p className="mz-note">父任务只是汇总，工时由子任务累加。要登记工时，请打开下面的子任务。</p>
              )}
            </header>
            <DetailBody panel={panel} detail={detail} />
          </>
        )}
      </section>
    )
  }

  /** 需求下任务的指派人和工时读到了没有。 */
  function hoursNote({ taskHours, unread }: ZentaoDetail): string {
    if (taskHours === 'pending') return '正在读取指派人和工时…'
    if (taskHours === 'failed') return '指派人和工时没有读到。'
    return taskHours === 'partial' ? `有 ${unread?.length} 个任务的指派人和工时没有读到。` : ''
  }

  function DetailBody({ panel, detail }: { panel: PanelStore; detail: ZentaoDetail }) {
    const { item, links } = detail
    const note = hoursNote(detail)
    const text = (title: string, parts: ZentaoRichPart[]) =>
      parts.length > 0 && (
        <section>
          <h3>{title}</h3>
          <RichText parts={parts} />
        </section>
      )
    return (
      <>
        <dl className="mz-fields">
          {detailFields(detail).map(field => (
            <React.Fragment key={field.label}>
              <dt>{field.label}</dt>
              <dd>{field.value}</dd>
            </React.Fragment>
          ))}
        </dl>
        {(links.storyId > 0 || links.parentId > 0) && (
          <div className="mz-actions">
            {links.storyId > 0 && (
              <button type="button" className="mz-link" onClick={() => void panel.select('story', links.storyId)}>
                查看关联需求
              </button>
            )}
            {links.parentId > 0 && (
              <button type="button" className="mz-link" onClick={() => void panel.select('task', links.parentId)}>
                查看父任务
              </button>
            )}
          </div>
        )}
        {text('描述', detail.desc)}
        {text('重现步骤', detail.steps)}
        {detail.files.length > 0 && (
          <section>
            <h3>附件（{detail.files.length}）</h3>
            <Attachments files={detail.files} saves={panel.saves} onSave={file => void panel.saveFile(file)} />
            <Images images={detail.images} />
          </section>
        )}
        {detail.tasks.length > 0 && (
          <section>
            <h3>
              {item.kind === 'story' ? '需求下的任务' : '子任务'}（{detail.tasks.length}）
            </h3>
            {note && (
              <p className="mz-note">
                {note}
                {detail.taskHours !== 'pending' && (
                  <button type="button" className="mz-link" onClick={() => void panel.reloadDetail()}>
                    重试
                  </button>
                )}
              </p>
            )}
            {/* 需求下的任务也按父子关系缩进 */}
            {nestTasks(detail.tasks, detail.tasks).map(task => (
              <button
                key={task.id}
                type="button"
                className="mz-task"
                style={task.depth ? { paddingLeft: 10 + task.depth * 20 } : undefined}
                onClick={() => void panel.select('task', task.id)}
              >
                <span className="mz-task-title">
                  <OverTag item={task} />
                  <MismatchTag mismatch={panel.mismatches[task.id]} />
                  {task.isParent && <span className="mz-tag parent">父任务</span>}
                  {`#${task.id} ${task.title}`}
                </span>
                {!hoursUnread(detail, task.id) && <span>{task.assignedTo || '未指派'}</span>}
                <span>{task.statusName}</span>
                {!hoursUnread(detail, task.id) && <span>{`消耗 ${task.consumed} / 剩余 ${task.left}`}</span>}
              </button>
            ))}
          </section>
        )}
        {detail.actions.length > 0 && (
          <section>
            <h3>最近动态</h3>
            {detail.actionsOmitted > 0 && (
              <p className="mz-note">更早的 {detail.actionsOmitted} 条没有显示，可以在禅道里查看。</p>
            )}
            {detail.actions.map((action, index) => (
              <div key={index} className="mz-action">
                <p className="mz-note">{`${action.date} ${action.actor}`}</p>
                <RichText parts={action.content} />
              </div>
            ))}
          </section>
        )}
      </>
    )
  }
}
