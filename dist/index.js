import { AgentQueries } from './agent-queries.js';
import { installRpc } from './rpc.js';
import { ZentaoService } from './service.js';
import { createTools } from './tools.js';
export const name = 'myco-zentao';
/**
 * 只依赖 tools；webServer 是可选的：
 * 没有它时面板不可用，但 Agent 工具仍能工作。
 */
export const inject = ['tools'];
/** 没有 ctx.logger 时的兜底日志器。 */
const FALLBACK_LOGGER = {
    info: (message, ...args) => console.info(message, ...args),
    warn: (message, ...args) => console.warn(message, ...args),
    error: (message, ...args) => console.error(message, ...args),
};
export function apply(ctx) {
    const log = ctx.logger?.('myco-zentao') ?? FALLBACK_LOGGER;
    const service = new ZentaoService(log);
    void service.ready().catch((error) => {
        log.error(`禅道配置恢复失败：${error instanceof Error ? error.message : String(error)}`);
    });
    for (const tool of createTools(new AgentQueries(service)))
        ctx.tools.register(tool);
    // webServer 作为可选依赖：先注册工具；等 webServer 就绪后再挂面板接口。
    if (typeof ctx.inject === 'function') {
        ctx.inject(['webServer'], (webCtx) => {
            const disposeRpc = installRpc(webCtx, { service, log });
            webCtx.effect?.(() => disposeRpc);
        });
        return;
    }
    const disposeRpc = installRpc(ctx, { service, log });
    ctx.effect?.(() => disposeRpc);
}
