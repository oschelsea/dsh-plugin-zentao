export class ZentaoError extends Error {
    code;
    status;
    constructor(code, message, status) {
        super(message);
        this.code = code;
        this.status = status;
        this.name = 'ZentaoError';
    }
}
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
export class CookieJar {
    items;
    constructor(initial = {}) {
        this.items = new Map(Object.entries(initial));
    }
    header() {
        return Object.entries(this.toJSON())
            .map(([name, cookie]) => `${name}=${cookie.value}`)
            .join('; ');
    }
    has(name) {
        return name in this.toJSON();
    }
    clear() {
        this.items.clear();
    }
    absorb(values) {
        for (const raw of values) {
            const [pair = '', ...attrs] = raw.split(';');
            const eq = pair.indexOf('=');
            if (eq <= 0)
                continue;
            const name = pair.slice(0, eq).trim();
            const value = pair.slice(eq + 1).trim();
            if (value === 'deleted') {
                this.items.delete(name);
                continue;
            }
            const cookie = { value };
            for (const attr of attrs) {
                const time = Date.parse(/^\s*expires\s*=\s*(.+)$/i.exec(attr)?.[1] ?? '');
                if (Number.isFinite(time))
                    cookie.expires = time;
            }
            this.items.set(name, cookie);
        }
    }
    toJSON() {
        const now = Date.now();
        return Object.fromEntries([...this.items].filter(([, cookie]) => !cookie.expires || cookie.expires > now));
    }
}
async function readCapped(response, maxBytes) {
    const tooLarge = () => new ZentaoError('TOO_LARGE', `禅道返回的内容超过 ${Math.round(maxBytes / 1024 / 1024)} MB，已中止`);
    if (Number(response.headers.get('content-length') ?? 0) > maxBytes) {
        await response.body?.cancel().catch(() => undefined);
        throw tooLarge();
    }
    const reader = response.body?.getReader();
    if (!reader)
        return Buffer.alloc(0);
    const chunks = [];
    let received = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done)
            break;
        received += value.byteLength;
        if (received > maxBytes) {
            await reader.cancel().catch(() => undefined);
            throw tooLarge();
        }
        chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
}
/** 发一次请求，不跟随跳转。错误信息只带路径，不带请求头和请求体。 */
export async function httpRequest(url, options = {}) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(new DOMException('timeout', 'TimeoutError')), options.timeoutMs ?? REQUEST_TIMEOUT_MS);
    let streaming = false;
    try {
        const response = await fetch(url, {
            method: options.method ?? 'GET',
            headers: options.headers,
            body: options.body,
            redirect: 'manual',
            signal: options.signal ? AbortSignal.any([abort.signal, options.signal]) : abort.signal
        });
        const { status, headers, body } = response;
        if (options.stream && status === 200 && body && /^attachment\b/i.test(headers.get('content-disposition') ?? '')) {
            streaming = true;
            const read = async function* () {
                try {
                    for await (const chunk of body) {
                        // 附件可能有几百 MB，只要还有数据来就不算超时
                        timer.refresh();
                        yield chunk;
                    }
                }
                finally {
                    clearTimeout(timer);
                }
            };
            const attachment = {
                // 压缩过的响应，长度是压缩后的，不能当成文件大小
                size: headers.has('content-encoding') ? 0 : Number(headers.get('content-length')) || 0,
                chunks: read(),
                cancel: () => {
                    clearTimeout(timer);
                    abort.abort();
                }
            };
            return { status, headers, text: '', bytes: Buffer.alloc(0), attachment };
        }
        const bytes = await readCapped(response, options.maxBytes ?? MAX_RESPONSE_BYTES);
        return { status, headers, text: bytes.toString('utf8'), bytes };
    }
    catch (err) {
        if (err instanceof ZentaoError)
            throw err;
        // 调用方自己取消的，不能报成连不上禅道
        options.signal?.throwIfAborted();
        const error = err;
        const timedOut = error.name === 'TimeoutError' || error.name === 'AbortError';
        const reason = timedOut ? '请求超时' : error.cause?.code || error.message;
        throw new ZentaoError('NETWORK', `连不上禅道（${new URL(url).pathname}）：${reason}`);
    }
    finally {
        if (!streaming)
            clearTimeout(timer);
    }
}
