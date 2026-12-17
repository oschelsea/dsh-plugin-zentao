/**
 * 面板接口：客户端（浏览器侧）→ 宿主（Node 侧），挂在 dsh 的 webServer 上。
 *
 *   POST /myco-zentao/rpc          { method, payload } → { ok, value | error: { code, message } }
 *   POST /myco-zentao/rpc/upload   同上，只用于带附件的提需求、提 Bug
 *   GET  /myco-zentao/image?url=   截图
 *   GET  /myco-zentao/file/<票据>  附件下载，票据由 zentao.fileOpen 给出
 */
import type { IncomingHttpHeaders } from 'node:http';
import type { PluginContext, PluginLogger } from './host.js';
import type { ZentaoService } from './service.js';
/** 路由前缀。 */
export declare const CHANNEL = "/myco-zentao";
/**
 * 只放行面板自己的请求。路由对 webServer 声明为匿名（面板的 fetch 不带 Connection 凭证），
 * 而这里带着禅道登录态，还能写数据，所以必须自己把住来源。
 */
export declare function isSameOrigin(headers: IncomingHttpHeaders): boolean;
/**
 * 注册面板接口；返回清理函数。
 * 没有 webServer 时返回空清理函数（工具仍可用）。
 */
export declare function installRpc(ctx: PluginContext, deps: {
    service: ZentaoService;
    log: PluginLogger;
}): () => void;
