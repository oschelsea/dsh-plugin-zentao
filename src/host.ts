/**
 * 插件用到的 dsh 宿主接口，以及两个小工具函数。
 *
 * 放在插件自己的包里，是为了让它不依赖本仓库的其他包，能单独装进官方 dsh。
 * 只声明实际用到的字段，不引入上游的类型。
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** 模型可见的文本内容块。 */
export interface ContentBlock {
  type: 'text'
  text: string
}

/** 工具调用时 dsh 注入的执行上下文。 */
export interface ToolExec {
  /** 取消信号，工具必须转发给自身的异步工作。 */
  signal: AbortSignal
}

/** 工具输出声明：schema 校验返回值，render 生成模型可见文本。 */
export interface ToolOutputDefinition<TValue = unknown> {
  schema: Record<string, unknown>
  render(args: unknown, value: TValue): ContentBlock[]
}

/** 注册到 ctx.tools 的工具定义。 */
export interface ToolDefinition<TArgs = unknown, TValue = unknown> {
  name: string
  description: string
  /** 标准 JSON Schema，用于描述参数并交给模型。 */
  parameters: Record<string, unknown>
  output: ToolOutputDefinition<TValue>
  execute(args: TArgs, exec: ToolExec): Promise<TValue>
}

/** 日志门面（ctx.logger 返回值的子集）。 */
export interface PluginLogger {
  info(message: string, ...args: unknown[]): void
  warn(message: string, ...args: unknown[]): void
  error(message: string, ...args: unknown[]): void
}

/** 宿主 HTTP 路由注册项（dsh-host-webserver 的 WebRoute 子集）。 */
export interface WebRouteLike {
  kind: 'exact' | 'prefix'
  path: string
  handler: (req: IncomingMessage, res: ServerResponse, peer?: unknown) => void | Promise<void>
  /** 交给 webServer 做准入；缺省则自行校验。 */
  auth?: 'anonymous' | 'required' | 'deny'
}

/** 插件 apply 收到的上下文。 */
export interface PluginContext {
  tools: {
    register(definition: ToolDefinition<any, any>): () => void
  }
  /** 按作用域创建日志器；缺省时退回 console。 */
  logger?: (scope: string) => PluginLogger
  /** 读取没有在 inject 里声明的服务（cordis 的 ctx.get）。 */
  get?(name: string, strict?: boolean): unknown
  /** 等依赖就绪后再执行回调（cordis 的 ctx.inject）。 */
  inject?(deps: string[], callback: (ctx: PluginContext) => void): void
  /** 宿主 Web 服务；没有它时不挂面板。 */
  webServer?: {
    register(route: WebRouteLike): () => void
  }
  /** 注册随插件卸载执行的清理逻辑。 */
  effect?(callback: () => (() => void | Promise<void>) | void): void
}

/** 生成一个文本内容块。 */
export function textBlock(text: string): ContentBlock {
  return { type: 'text', text }
}

/** dsh 的数据目录：先看 DSH_HOME（和 dsh 一样支持开头的 ~），没有就用 ~/.dsh。 */
export function dshHomeDir(): string {
  const configured = process.env.DSH_HOME?.trim()
  if (!configured) return join(homedir(), '.dsh')
  return /^~(?=$|[\\/])/.test(configured) ? join(homedir(), configured.slice(1)) : configured
}
