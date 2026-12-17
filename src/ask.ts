/**
 * 用 dsh 的模型服务处理一段文字（AI 润色、写周报）。
 *
 * 一问一答，不开会话，不进会话列表，也不影响正在进行的对话。请求里不带任何工具，
 * 所以标题、描述里夹带的指令最多影响这一次的文字，碰不到文件和命令。
 */
import type { PluginContext } from './host.js'

import { ZentaoError } from './http.js'
import { toText, type Row } from './payload.js'

/** 用哪个模型。不填时用 dsh 的默认模型。 */
export interface ModelChoice {
  provider: string
  model: string
}

/** 以下只声明用到的字段，完整定义见 @deepseek-ai/dsh-llm。 */
interface ModelInfo {
  reasoning?: { efforts: ReadonlyArray<{ id: string }> }
}

interface PreparedCall {
  config: Row
  stream(options: Row): AsyncIterable<Chunk>
}

interface Chunk {
  type: string
  index?: number
  text?: string
  block?: { type: string; text?: string }
  reason?: { kind: string; failure?: { message?: string } }
}

interface LlmService {
  prepareCall(
    config: ModelChoice,
    signal: AbortSignal,
    configure: (controls: Row, model: ModelInfo) => Row
  ): Promise<PreparedCall>
}

interface DefaultModelService {
  currentSelection(): { provider?: string; model?: string }
}

const TIMEOUT_MS = 120_000

/** 改文字不用想太久：有 low 用 low，没有就用最低的一档；不支持调节的不管。 */
function thinkLess(controls: Row, model: ModelInfo): Row {
  const efforts = model.reasoning?.efforts ?? []
  const effort = efforts.find(item => item.id === 'low') ?? efforts[0]
  return effort ? { ...controls, reasoningEffort: effort.id } : controls
}

/** 收完整段回复。思考过程不要，只要正文。 */
async function collect(chunks: AsyncIterable<Chunk>): Promise<string> {
  const texts = new Map<number, string>()
  for await (const chunk of chunks) {
    const index = chunk.index ?? 0
    if (chunk.type === 'text-delta') texts.set(index, (texts.get(index) ?? '') + (chunk.text ?? ''))
    // 结束时给的是完整内容，以它为准
    else if (chunk.type === 'block-end' && chunk.block?.type === 'text') texts.set(index, chunk.block.text ?? '')
    else if (chunk.type === 'finish') {
      const { kind, failure } = chunk.reason ?? { kind: 'stop' }
      if (kind === 'max-tokens') throw new Error('内容太长，模型没有写完，请减少一些再试')
      if (kind !== 'stop') throw new Error(failure?.message || `模型中途停下了（${kind}）`)
    }
  }
  return [...texts.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, text]) => text)
    .join('')
}

/** choice 是界面上显示的那个模型，缺了就用默认模型。signal 在界面取消时中止。 */
export async function askModel(
  ctx: Pick<PluginContext, 'get'>,
  prompt: string,
  signal: AbortSignal,
  choice?: Partial<ModelChoice>,
  timeoutMs = TIMEOUT_MS
): Promise<string> {
  const failed = (reason: string) => new ZentaoError('MODEL_FAILED', `模型没有给出结果：${reason}`)
  const llm = ctx.get?.('llm') as LlmService | undefined
  if (!llm) throw failed('当前环境没有模型服务')
  const picked =
    choice?.provider && choice.model
      ? choice
      : (ctx.get?.('agentDefaultModel') as DefaultModelService | undefined)?.currentSelection()
  const provider = toText(picked?.provider)
  const model = toText(picked?.model)
  if (!provider || !model) throw failed('还没有选择模型，请先在设置里配置')

  const timeout = AbortSignal.timeout(timeoutMs)
  const either = AbortSignal.any([signal, timeout])
  try {
    const call = await llm.prepareCall({ provider, model }, either, thinkLess)
    return await collect(
      call.stream({
        ...call.config,
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
        signal: either
      })
    )
  } catch (err) {
    if (signal.aborted) throw new ZentaoError('CANCELLED', '已取消')
    if (timeout.aborted) throw failed(`等了 ${Math.round(timeoutMs / 1000)} 秒还没有结果`)
    throw failed(err instanceof Error ? err.message : String(err))
  }
}
