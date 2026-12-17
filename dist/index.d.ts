/**
 * 禅道插件宿主入口：注册只读工具，并在 webServer 上挂载面板接口。
 *
 * 客户端半边（左侧栏入口 + 主区域整页）由 package.json 的 dsh.client 声明装载，
 * 源码见 src/client/。
 */
import type { PluginContext } from './host.js';
export declare const name = "myco-zentao";
/**
 * 只依赖 tools；webServer 是可选的：
 * 没有它时面板不可用，但 Agent 工具仍能工作。
 */
export declare const inject: string[];
export declare function apply(ctx: PluginContext): void;
