/**
 * 用 dsh 的模型服务处理一段文字（AI 润色、写周报）。
 *
 * 一问一答，不开会话，不进会话列表，也不影响正在进行的对话。请求里不带任何工具，
 * 所以标题、描述里夹带的指令最多影响这一次的文字，碰不到文件和命令。
 */
import type { PluginContext } from './host.js';
/** 用哪个模型。不填时用 dsh 的默认模型。 */
export interface ModelChoice {
    provider: string;
    model: string;
}
/** choice 是界面上显示的那个模型，缺了就用默认模型。signal 在界面取消时中止。 */
export declare function askModel(ctx: Pick<PluginContext, 'get'>, prompt: string, signal: AbortSignal, choice?: Partial<ModelChoice>, timeoutMs?: number): Promise<string>;
