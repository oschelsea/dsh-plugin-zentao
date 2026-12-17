import { homedir } from 'node:os';
import { join } from 'node:path';
/** 生成一个文本内容块。 */
export function textBlock(text) {
    return { type: 'text', text };
}
/** dsh 的数据目录：先看 DSH_HOME（和 dsh 一样支持开头的 ~），没有就用 ~/.dsh。 */
export function dshHomeDir() {
    const configured = process.env.DSH_HOME?.trim();
    if (!configured)
        return join(homedir(), '.dsh');
    return /^~(?=$|[\\/])/.test(configured) ? join(homedir(), configured.slice(1)) : configured;
}
