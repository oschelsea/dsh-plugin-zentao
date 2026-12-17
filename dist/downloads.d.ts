import type { AttachmentStream } from './http.js';
export interface Download {
    name: string;
    file: AttachmentStream;
}
export declare class Downloads {
    private readonly waiting;
    private running;
    /** 打开附件并返回票据；正在下载的已经够多时返回空串，等一会儿再来。 */
    open(name: string, load: () => Promise<AttachmentStream>): Promise<string>;
    private add;
    /** 票据只能用一次，过期或用过的返回 undefined。 */
    take(ticket: string): Download | undefined;
    clear(): void;
}
/** 中文名放在 filename*，旧写法的 filename 只给一个通用名。 */
export declare function contentDisposition(name: string): string;
