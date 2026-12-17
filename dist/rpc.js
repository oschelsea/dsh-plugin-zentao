import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { askModel } from './ask.js';
import { contentDisposition, Downloads } from './downloads.js';
import { ZentaoError } from './http.js';
import { asRecord } from './payload.js';
/** 路由前缀。 */
export const CHANNEL = '/myco-zentao';
const BODY_LIMIT = 1024 * 1024;
/** 附件最多 20 MB，转成 base64 再加上其他字段。 */
const UPLOAD_BODY_LIMIT = 28 * 1024 * 1024;
/** 只有这些方法可以走大请求体。 */
const WITH_FILES = new Set(['zentao.storyCreate', 'zentao.bugCreate']);
/** 请求本身不合格，与禅道无关。 */
class RequestError extends Error {
    status;
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}
/**
 * 只放行面板自己的请求。路由对 webServer 声明为匿名（面板的 fetch 不带 Connection 凭证），
 * 而这里带着禅道登录态，还能写数据，所以必须自己把住来源。
 */
export function isSameOrigin(headers) {
    const host = String(headers.host ?? '');
    if (!/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(host))
        return false;
    if (headers.origin !== undefined && headers.origin !== `http://${host}` && headers.origin !== `https://${host}`)
        return false;
    // 图片这类跨站 GET 不带 Origin，要靠浏览器自动加的这个头识别
    const site = headers['sec-fetch-site'];
    return site === undefined || site === 'same-origin';
}
function sendJson(res, status, value) {
    res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
    });
    res.end(JSON.stringify(value));
}
function readBody(req, limit) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let received = 0;
        req.on('data', (chunk) => {
            received += chunk.length;
            // 超限后继续读完但不保留，否则连接被掐断，面板只会看到「网络错误」
            if (received <= limit)
                chunks.push(chunk);
            else
                chunks.length = 0;
        });
        req.on('end', () => {
            if (received > limit)
                reject(new RequestError(413, '提交的内容太大'));
            else
                resolve(Buffer.concat(chunks));
        });
        req.on('error', reject);
    });
}
const text = (value) => (typeof value === 'string' ? value : '');
function kindOf(value) {
    if (value === 'story' || value === 'bug' || value === 'task')
        return value;
    throw new RequestError(400, '条目类型不正确');
}
function idsOf(value) {
    const ids = (Array.isArray(value) ? value : []).map(Number);
    if (ids.some((id) => !Number.isInteger(id) || id <= 0))
        throw new RequestError(400, '产品编号不正确');
    return [...new Set(ids)];
}
/** 可以不填的编号，没有时为 0。 */
function optionalId(value) {
    const id = Number(value || 0);
    if (!Number.isInteger(id) || id < 0)
        throw new RequestError(400, '编号不正确');
    return id;
}
/** 面板提前断开时中止，还没做完的也停下。 */
function closedEarly(res) {
    const controller = new AbortController();
    res.once('close', () => {
        if (!res.writableEnded)
            controller.abort();
    });
    return controller.signal;
}
/** 要问模型的。只返回文字，不写禅道。 */
function createAssists(service) {
    return {
        'zentao.polish': (body, ask) => service.polish({ kind: body.kind, fields: body.fields }, ask),
        'zentao.weeklyWrite': (body, ask) => service.writeWeekly(text(body.from), text(body.to), ask),
    };
}
function createMethods(service, downloads) {
    const done = async (work) => {
        await work;
        return { ok: true };
    };
    return {
        'zentao.status': async () => service.status(),
        'zentao.login': (body) => service.login({ baseUrl: text(body.baseUrl), account: text(body.account), password: text(body.password) }),
        'zentao.logout': () => {
            downloads.clear();
            return service.logout();
        },
        'zentao.executions': async (body) => ({ executions: await service.executions(body.refresh === true) }),
        'zentao.execution': (body) => service.execution(Number(body.id), body.refresh === true),
        // 记住当前迭代和所选产品
        'zentao.choose': (body) => done(service.choose(Number(body.executionId), idsOf(body.productIds))),
        'zentao.items': async (body) => {
            const kind = kindOf(body.kind);
            if (kind === 'bug')
                throw new RequestError(400, '条目类型不正确');
            return service.items({
                kind,
                executionId: Number(body.executionId),
                productIds: idsOf(body.productIds),
                refresh: body.refresh === true,
                background: body.background === true,
            });
        },
        'zentao.bugs': (body) => service.bugs({
            productIds: idsOf(body.productIds),
            keyword: text(body.keyword),
            keywordField: text(body.keywordField),
            status: text(body.status) || 'unclosed',
            openedAfter: text(body.openedAfter),
            mine: body.mine === true,
            offset: Math.max(Number(body.offset) || 0, 0),
            // 不设上限：写操作后面板会按已经展开的条数重新取，这里只是从缓存里截一段
            limit: Math.max(Number(body.limit) || 20, 1),
            refresh: body.refresh === true,
        }),
        'zentao.detail': (body) => service.detail(kindOf(body.kind), Number(body.id)),
        'zentao.storyTasks': (body, signal) => service.storyTasks(Number(body.id), signal),
        'zentao.weekly': (body) => service.weekly(text(body.from), text(body.to)),
        // 前面的还没下载完时 path 为空，面板过一会儿再问
        'zentao.fileOpen': async (body) => {
            const ticket = await downloads.open(text(body.name) || String(body.id), () => service.openFile(Number(body.id)));
            return { path: ticket && `${CHANNEL}/file/${ticket}` };
        },
        'zentao.bugOptions': (body) => service.bugForm(Number(body.id)),
        'zentao.bugComment': (body) => done(service.commentBug(Number(body.id), text(body.comment))),
        'zentao.bugAssign': (body) => done(service.assignBug(Number(body.id), text(body.assignedTo), text(body.comment))),
        'zentao.bugResolve': (body) => done(service.resolveBug(Number(body.id), {
            resolution: text(body.resolution),
            resolvedBuild: text(body.resolvedBuild),
            duplicateBug: text(body.duplicateBug),
            assignedTo: text(body.assignedTo),
            comment: text(body.comment),
        })),
        'zentao.workhours': (body) => service.workhours(Number(body.id)),
        'zentao.workhoursAdd': (body) => done(service.addWorkhours(Number(body.id), body.rows)),
        'zentao.workhoursDelete': (body) => service.deleteWorkhour(Number(body.id), Number(body.effortId)),
        'zentao.taskOptions': (body) => service.taskOptions({
            executionId: optionalId(body.executionId),
            storyId: optionalId(body.storyId),
            parentId: optionalId(body.parentId),
        }),
        'zentao.taskCreate': (body) => service.createTasks({
            executionId: optionalId(body.executionId),
            storyId: optionalId(body.storyId),
            parentId: optionalId(body.parentId),
        }, body.rows),
        'zentao.storyCreateOptions': (body) => service.storyOptions({
            executionId: Number(body.executionId),
            productId: Number(body.productId),
            branch: text(body.branch),
        }),
        'zentao.storyCreate': (body) => service.createStory({
            executionId: Number(body.executionId),
            productId: Number(body.productId),
            branch: text(body.branch),
            join: body.join === true,
        }, body.story, body.files),
        'zentao.bugCreateOptions': (body) => service.bugCreateOptions({
            executionId: Number(body.executionId),
            productId: Number(body.productId),
            branch: text(body.branch),
            allBuilds: body.allBuilds === true,
            allUsers: body.allUsers === true,
        }),
        'zentao.bugCreate': (body) => service.createBug({
            executionId: Number(body.executionId),
            productId: Number(body.productId),
            branch: text(body.branch),
        }, body.bug, body.files),
    };
}
/**
 * 注册面板接口；返回清理函数。
 * 没有 webServer 时返回空清理函数（工具仍可用）。
 */
export function installRpc(ctx, deps) {
    const { service, log } = deps;
    // 该函数会在 ctx.inject(['webServer']) 的作用域里调用，因此可直接访问 ctx.webServer。
    const webServer = ctx.webServer;
    if (webServer === undefined || typeof webServer.register !== 'function') {
        log.warn('禅道：当前宿主没有 webServer 服务，面板不可用（工具仍可用）');
        return () => undefined;
    }
    const downloads = new Downloads();
    const methods = createMethods(service, downloads);
    const assists = createAssists(service);
    const call = async (req, res, upload) => {
        if (!/^application\/json\b/i.test(String(req.headers['content-type'] ?? ''))) {
            throw new RequestError(415, '请求格式不正确');
        }
        const raw = await readBody(req, upload ? UPLOAD_BODY_LIMIT : BODY_LIMIT);
        let body;
        try {
            body = asRecord(JSON.parse(raw.toString('utf8')));
        }
        catch {
            // 解析错误里会带上请求片段，可能包含密码，不能往外抛
        }
        const method = text(body?.method);
        if (!body || !method)
            throw new RequestError(400, '请求格式不正确');
        const run = Object.hasOwn(methods, method) && (!upload || WITH_FILES.has(method)) ? methods[method] : undefined;
        const assist = Object.hasOwn(assists, method) && !upload ? assists[method] : undefined;
        if (!run && !assist)
            throw new RequestError(404, '没有这个禅道接口');
        const payload = asRecord(body.payload) ?? {};
        const signal = closedEarly(res);
        await service.ready();
        if (run) {
            sendJson(res, 200, { ok: true, value: await run(payload, signal) });
            return;
        }
        const choice = { provider: text(payload.provider), model: text(payload.model) };
        try {
            sendJson(res, 200, { ok: true, value: await assist(payload, (prompt) => askModel(ctx, prompt, signal, choice)) });
        }
        catch (error) {
            if (!(error instanceof ZentaoError))
                throw error;
            if (signal.aborted)
                return;
            // 原因里可能有模型的回复，带着用户写的内容，只给面板看，不进日志
            log.warn(`禅道：AI 没有给出可用的结果（${error.code}）`);
            sendJson(res, 200, { ok: false, error: { code: error.code, message: error.message } });
        }
    };
    const image = async (res, url) => {
        await service.ready();
        const { type, bytes } = await service.image(url.searchParams.get('url') ?? '');
        res.writeHead(200, {
            'content-type': type,
            'content-length': bytes.length,
            'cache-control': 'private, max-age=600',
            'x-content-type-options': 'nosniff',
        });
        res.end(bytes);
    };
    const file = async (res, ticket) => {
        const download = downloads.take(ticket);
        if (!download)
            throw new RequestError(404, '下载链接已失效，请在面板里重新点下载');
        const { name, file: source } = download;
        res.writeHead(200, {
            'content-type': 'application/octet-stream',
            'content-disposition': contentDisposition(name),
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
            ...(source.size > 0 && { 'content-length': source.size }),
        });
        try {
            await pipeline(Readable.from(source.chunks), res);
        }
        catch (error) {
            // 响应头已经发出，只能断开连接，让浏览器把这次下载标记为失败
            log.warn(`禅道：附件下载中断：${error instanceof Error ? error.message : String(error)}`);
        }
        finally {
            source.cancel();
        }
    };
    const route = async (req, res) => {
        if (!isSameOrigin(req.headers))
            throw new RequestError(403, '禅道接口只能在面板里使用');
        const url = new URL(req.url ?? '/', 'http://localhost');
        const name = url.pathname.slice(CHANNEL.length + 1);
        if (req.method === 'POST' && (name === 'rpc' || name === 'rpc/upload'))
            return call(req, res, name !== 'rpc');
        if (req.method === 'GET' && name === 'image')
            return image(res, url);
        if (req.method === 'GET' && name.startsWith('file/'))
            return file(res, name.slice('file/'.length));
        throw new RequestError(404, '没有这个禅道接口');
    };
    const dispose = webServer.register({
        kind: 'prefix',
        path: CHANNEL,
        auth: 'anonymous',
        handler: async (req, res) => {
            try {
                await route(req, res);
            }
            catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                // 面板已经断开，没有人在等结果
                if (res.destroyed)
                    return;
                if (res.headersSent) {
                    res.destroy();
                    return;
                }
                if (error instanceof RequestError) {
                    sendJson(res, error.status, { ok: false, error: { code: 'BAD_REQUEST', message } });
                    return;
                }
                const code = error instanceof ZentaoError ? error.code : 'INTERNAL';
                log.warn(`禅道接口失败（${code}）：${message}`);
                // RPC 的业务失败用 200 加 ok:false 表示；截图是给 <img> 用的，要靠状态码触发加载失败
                sendJson(res, req.method === 'GET' ? 502 : 200, { ok: false, error: { code, message } });
            }
        },
    });
    log.info(`禅道：面板接口已挂载到 ${CHANNEL}`);
    return () => {
        downloads.clear();
        if (typeof dispose === 'function')
            dispose();
    };
}
