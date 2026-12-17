/** 禅道错误。code 供路由映射状态码、界面判断要不要重新登录。 */
export type ZentaoErrorCode = 'INVALID' | 'NOT_CONFIGURED' | 'LOGIN_REJECTED' | 'SESSION_EXPIRED' | 'V1_UNAVAILABLE' | 'NOT_FOUND' | 'HTTP_ERROR' | 'NETWORK' | 'TOO_LARGE' | 'BAD_RESPONSE' | 'ACTION_FAILED' | 'MODEL_FAILED' | 'CANCELLED';
export declare class ZentaoError extends Error {
    readonly code: ZentaoErrorCode;
    readonly status?: number | undefined;
    constructor(code: ZentaoErrorCode, message: string, status?: number | undefined);
}
export interface ZentaoCookie {
    value: string;
    expires?: number;
}
export interface HttpResponse {
    status: number;
    headers: Headers;
    text: string;
    bytes: Buffer;
    /** 附件内容，边收边给；这时 text 和 bytes 为空 */
    attachment?: AttachmentStream;
}
export interface AttachmentStream {
    /** 禅道没有说明大小时为 0 */
    size: number;
    chunks: AsyncIterable<Uint8Array>;
    /** 不再需要时调用，断开与禅道的连接 */
    cancel(): void;
}
export interface HttpRequestOptions {
    method?: 'GET' | 'POST';
    headers?: Record<string, string>;
    /** FormData 用于带附件的表单，请求头由 fetch 自己补 */
    body?: string | FormData;
    timeoutMs?: number;
    maxBytes?: number;
    /** 响应是附件时不读进内存，交给调用方边收边用，不限大小；不是附件（如登录页、错误页）时照常读取 */
    stream?: boolean;
    /** 调用方取消时中止请求 */
    signal?: AbortSignal;
}
export declare class CookieJar {
    private readonly items;
    constructor(initial?: Record<string, ZentaoCookie>);
    header(): string;
    has(name: string): boolean;
    clear(): void;
    absorb(values: readonly string[]): void;
    toJSON(): Record<string, ZentaoCookie>;
}
/** 发一次请求，不跟随跳转。错误信息只带路径，不带请求头和请求体。 */
export declare function httpRequest(url: string, options?: HttpRequestOptions): Promise<HttpResponse>;
