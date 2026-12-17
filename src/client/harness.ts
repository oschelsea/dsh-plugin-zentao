/** 与 dsh 对接：读工作区和模型，把条目带进一个新对话。 */
namespace MycoZentao {
  export interface ClientContext {
    get?(name: string, strict?: boolean): any
    slots: {
      inject(name: string, callback: () => unknown): void
      register(options: object, component: unknown): unknown
    }
  }

  let context: ClientContext | undefined
  export function useContext(ctx: ClientContext): void {
    context = ctx
  }

  /** 这些服务只有新建对话用得到，所以不声明为依赖，用到时再取。 */
  function service(name: string): any {
    try {
      return context?.get?.(name, false)
    } catch {
      return undefined
    }
  }

  export interface ChatModel {
    key: string
    provider: string
    providerName: string
    model: string
    name: string
    efforts: Array<{ id: string; name: string }>
    defaultEffort: string
  }

  export interface ChatContext {
    workspaces: Array<{ id: string; title: string; path: string }>
    /** 默认选中的工作区和模型，没有时为空 */
    workspaceId: string
    modelKey: string
    effort: string
    models: ChatModel[]
    /** 模型列表读不到的原因 */
    modelError: string
  }

  const modelKey = (provider: unknown, model: unknown) => (provider && model ? `${provider}\n${model}` : '')

  /** 当前正在看的会话。 */
  function currentSession(): string {
    const list = service('sessions')?.list?.getSnapshot?.()
    const rows = Object.entries<any>(list?.byId ?? {})
    return rows.find(([, row]) => row?.retainedBy?.mainView > 0)?.[0] ?? ''
  }

  /** remote.* 的结果是 { ok, value | error }。 */
  async function remoteValue(call: Promise<any> | undefined): Promise<any> {
    const result = await call
    if (result?.ok) return result.value
    throw new Error(String(result?.error?.message || result?.error?.code || '当前 dsh 没有提供这个功能'))
  }

  export async function readChatContext(): Promise<ChatContext> {
    const session = currentSession()
    const items: any[] = service('workspaces')?.list?.getSnapshot?.()?.items ?? []
    const workspaces = items.map(item => ({
      id: String(item.workspaceId),
      title: String(item.title || item.path || item.workspaceId),
      path: String(item.path ?? '')
    }))
    const own = items.find(item => session && item.sessionIds?.includes(session))

    let modelError = ''
    const [catalog, current] = await Promise.all([
      remoteValue(service('remote.models')?.catalog?.()).catch(err => {
        modelError = messageOf(err)
      }),
      // 默认沿用当前会话的模型；读不到就用全局默认
      Promise.resolve(session && service('modelDirectories')?.directoryFor?.(session)?.load?.())
        .then((state: any) => state?.current)
        .catch(() => undefined)
    ])
    const models = ((catalog?.groups ?? []) as any[]).flatMap((group): ChatModel[] =>
      (group.models ?? []).map((model: any) => ({
        key: modelKey(group.id, model.id),
        provider: String(group.id),
        providerName: String(group.name || group.id),
        model: String(model.id),
        name: String(model.name || model.id),
        efforts: (model.reasoning?.efforts ?? []).map((item: any) => ({
          id: String(item.id),
          name: String(item.name || item.id)
        })),
        defaultEffort: String(model.reasoning?.defaultEffort ?? '')
      }))
    )
    const keyOf = (choice: any) => modelKey(choice?.provider, choice?.model)
    const model =
      models.find(item => item.key === keyOf(current)) ??
      models.find(item => item.key === keyOf(catalog?.default)) ??
      models[0]
    const effort = model && model.key === keyOf(current) ? current.reasoningEffort : ''
    return {
      workspaces,
      workspaceId: String(own?.workspaceId ?? workspaces[0]?.id ?? ''),
      modelKey: model?.key ?? '',
      effort: effort || model?.defaultEffort || '',
      models,
      modelError
    }
  }

  /** 润色和写周报用的模型。provider 为空时由宿主用 dsh 的默认模型。 */
  export interface AiModel {
    provider: string
    model: string
    label: string
  }

  /** 跟随当前会话的模型，没有打开会话时用 dsh 的默认模型。 */
  export async function readAiModel(): Promise<AiModel> {
    const { models, modelKey: key } = await readChatContext()
    const found = models.find(item => item.key === key)
    if (!found) return { provider: '', model: '', label: 'dsh 的默认模型' }
    return { provider: found.provider, model: found.model, label: `${found.name}（${found.providerName}）` }
  }

  export interface ChatStart {
    workspaceId: string
    model?: ChatModel
    effort: string
    plan: boolean
    text: string
    files: File[]
  }

  /**
   * 打开一个新对话并填好草稿，不发送。返回没能做到的事，逐条告诉用户：
   * 对话已经打开，这些失败不该让人以为整个操作没成功，也不能悄悄略过。
   */
  export async function startChat(input: ChatStart): Promise<string[]> {
    const navigation = service('uiWorkspace')
    const sessions = service('sessions')
    const conversation = service('conversation')
    if (!navigation?.openWorkspace || !sessions?.binding || !conversation?.input)
      throw new Error('当前 dsh 版本不支持从这里新建对话')

    let sessionId = ''
    let composer: any
    await navigation.openWorkspace(input.workspaceId, (id: string) => {
      composer = conversation.input.for(sessions.scope(id))
      if (input.text) {
        // 会复用这个工作区里还没发送的空白对话，上次带进来的截图要先去掉
        for (const attachment of composer.state.getSnapshot().attachmentIds) composer.removeAttachment(attachment)
        const result = conversation.input.requestDraftInitialization(sessions.binding(id), {
          prompt: input.text,
          whenDraftExists: 'replace'
        })
        if (result === 'blocked') throw new Error('这个工作区的新对话正在发送内容，请稍后再试')
      }
      sessionId = id
    })
    if (!sessionId) throw new Error('打开期间切换到了别的页面，没有新建对话')

    const problems: string[] = []
    const attempt = async (what: string, job: () => unknown) => {
      try {
        await job()
      } catch (err) {
        problems.push(`${what}：${messageOf(err)}`)
      }
    }
    if (input.model) {
      const { provider, model } = input.model
      const effort = input.effort ? { reasoningEffort: input.effort } : {}
      await attempt('模型没有设置成功', () =>
        remoteValue(service('remote.session')?.selectModel?.({ sessionId, provider, model, ...effort }))
      )
    }
    // 复用的空白对话可能还留着上次的计划模式，没勾选时也要关掉。重复执行没有副作用。
    await attempt(input.plan ? '计划模式没有开启' : '计划模式没有关闭', async () => {
      const value = await remoteValue(
        service('remote.commands')?.execute?.(sessionId, input.plan ? '/plan' : '/plan off', [])
      )
      // 没有这个命令时，本来就不会处在计划模式
      if (!value && input.plan) throw new Error('没有 /plan 命令')
      if (value?.result?.kind === 'error') throw new Error(String(value.result.text || '命令被拒绝'))
    })
    if (input.files.length)
      await attempt('截图没有带上', () => {
        const drafts = conversation.createDrafts(sessionId, input.files, true)
        if (composer.addAttachments(drafts.map((draft: { id: string }) => draft.id))) return
        conversation.releaseDraftAttachments(drafts)
        throw new Error('输入框暂时不能添加附件')
      })
    return problems
  }
}
