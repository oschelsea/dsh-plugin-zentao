import { createHash } from 'node:crypto';
import { CookieJar, httpRequest, ZentaoError } from './http.js';
import { accountOf, asRecord, failureOf, findList, flattenTasks, looksLoggedOut, messageText, parseJson, toArray, toNumber, toRows, toText, unwrapEnvelope, withoutInitial } from './payload.js';
import { fromWebDetail, withPeople } from './web-detail.js';
const ACTIVITY_PAGE_MAX = 20;
/** date 是给人看的格式，originalDate 才是完整时间 */
export const actionDate = (row) => (toText(row.originalDate) || toText(row.date)).slice(0, 10);
// 网页登录会检查请求头，缺了会返回登录页
const BROWSER_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
    Accept: 'application/json, text/javascript, */*; q=0.01',
    'Accept-Language': 'zh-CN,zh;q=0.9'
};
const FORM_TYPE = 'application/x-www-form-urlencoded; charset=UTF-8';
const UPLOAD_TIMEOUT_MS = 120_000;
const PAGE_SIZE = 200;
const PLURALS = { story: 'stories', bug: 'bugs', task: 'tasks' };
const md5 = (value) => createHash('md5').update(value, 'utf8').digest('hex');
function isRedirect(response) {
    return response.status >= 300 && response.status < 400;
}
function isLoggedOut(response) {
    if (response.status === 401)
        return true;
    if (isRedirect(response))
        return (response.headers.get('location') ?? '').includes('user-login');
    if (response.status !== 200 || /^image\//i.test(response.headers.get('content-type') ?? ''))
        return false;
    return looksLoggedOut(response.text);
}
/** 接口不存在、出错或返回的内容不认识，可以换一个接口再试；登录失效和连不上不算。 */
export function isUnusable(err) {
    return err instanceof ZentaoError && ['NOT_FOUND', 'HTTP_ERROR', 'BAD_RESPONSE'].includes(err.code);
}
/** 4xx / 5xx / 意外跳转统一转成错误。 */
function assertReachable(response, path) {
    if (response.status === 404)
        throw new ZentaoError('NOT_FOUND', `禅道里没有找到：${path}`, 404);
    if (isRedirect(response)) {
        const denied = (response.headers.get('location') ?? '').includes('user-deny');
        if (denied)
            throw new ZentaoError('HTTP_ERROR', '当前禅道账号没有这项权限', 403);
        throw new ZentaoError('BAD_RESPONSE', `禅道返回了意外的跳转（${path}）`);
    }
    if (response.status >= 400) {
        const reason = failureOf(parseJson(response.text));
        throw new ZentaoError('HTTP_ERROR', `禅道请求失败（HTTP ${response.status}）${reason ? '：' + reason : ''}`, response.status);
    }
}
/** 判断写操作是否成功。认不出的响应一律按失败报，不能让用户误以为写进去了。成功时给出禅道返回的内容。 */
function assertSaved(response, path) {
    assertReachable(response, path);
    const text = response.text.trim();
    if (!text)
        return {};
    const record = asRecord(parseJson(text));
    if (!record) {
        if (/has no .*method|not found/i.test(text))
            throw new ZentaoError('NOT_FOUND', `禅道没有这个接口：${path}`, 404);
        // 旧版本成功后返回一段刷新页面的脚本
        if (/location\.reload|closeModal/.test(text) && !/alert\(/.test(text))
            return {};
    }
    else {
        const reason = failureOf(record);
        if (reason)
            throw new ZentaoError('ACTION_FAILED', reason);
        if (record.result === 'success' || record.result === true)
            return record;
        // status:success 加 data 字符串是把表单页又返回了一遍，说明没有保存
        if (record.status === 'success' && typeof record.data !== 'string')
            return record;
    }
    throw new ZentaoError('BAD_RESPONSE', '禅道没有明确返回成功，请先到禅道确认结果，再决定是否重试');
}
/** 富文本字段按纯文本提交，尖括号等原样保留。 */
function textHtml(text) {
    const escaped = text.trim().replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    return escaped ? `<p>${escaped.replace(/\r?\n/g, '<br />')}</p>` : '';
}
/** 下拉选项可能是 {值: 名称}，也可能是 [{value, text}]。 */
function parseOptions(value) {
    const entries = Array.isArray(value)
        ? value.map((item, index) => {
            const row = asRecord(item);
            if (row)
                return [toText(row.value ?? row.id), toText(row.text ?? row.name)];
            // PHP 的键恰好从 0 连续时，{值: 名称} 会变成数组，下标就是值
            return [toText(item) && String(index), toText(item)];
        })
        : Object.entries(asRecord(value) ?? {}).map(([id, name]) => [id, toText(name)]);
    return entries.filter(([id]) => id).map(([id = '', name]) => ({ id, name: name || id }));
}
const parseUsers = (value) => parseOptions(value)
    .filter(user => user.id !== 'closed')
    .map(user => ({ account: user.id, name: withoutInitial(user.name) }));
/** 模块名是完整路径，按名称排就能让下级跟在上级后面；JSON 里的数字键已经丢了禅道的顺序。 */
const parseModules = (value) => parseOptions(value).sort((a, b) => Number(a.id !== '0') - Number(b.id !== '0') || a.name.localeCompare(b.name, 'zh-CN'));
/** 主干放最前，其余新的在前，理由同上。 */
const parseBuilds = (value) => parseOptions(value).sort((a, b) => Number(b.id === 'trunk') - Number(a.id === 'trunk') || Number(b.id) - Number(a.id));
/** 优先级、严重程度里的 0 是「未设置」。 */
const parseLevels = (value) => parseOptions(value).filter(item => item.id !== '0');
/** 产品已关闭或没有权限时，禅道会悄悄换成另一个产品，不能把别的产品的选项当成它的。 */
function assertProduct(value, productId) {
    if (toNumber(asRecord(value)?.id) !== productId)
        throw new ZentaoError('INVALID', '这个产品现在不能新建，可能已经关闭或没有权限');
}
function parseBranches(product, options, branch) {
    const type = toText(asRecord(product)?.type);
    const branches = ['', 'normal'].includes(type) ? [] : parseOptions(options);
    if (!branches.length)
        return { branchLabel: '', branches, branch: '' };
    return { branchLabel: type === 'platform' ? '平台' : '分支', branches, branch: branch || '0' };
}
export class ZentaoClient {
    baseUrl;
    account;
    password;
    onAuth;
    jar;
    token;
    /** REST 请求走哪套会话；undefined 表示还没登录 */
    restVia;
    /** 本机保存的密码被哪套登录拒绝过，值是原因。不再自动重试，避免把账号试到锁定。 */
    rejected = new Map();
    logins = new Map();
    generation = { token: 0, web: 0 };
    constructor(options) {
        this.baseUrl = options.baseUrl.replace(/\/+$/, '');
        this.account = options.account;
        this.password = options.password;
        this.onAuth = options.onAuth;
        this.jar = new CookieJar(options.cookies);
        this.token = options.token;
        this.restVia = options.token ? 'token' : this.hasWebSession() ? 'web' : undefined;
    }
    isLoggedIn() {
        return this.restVia !== undefined && !this.rejected.has(this.restVia);
    }
    /** 登录表单用：验证账号密码，失败时给出禅道返回的原因。 */
    async login() {
        await this.signIn('token');
    }
    // ---------- 会话 ----------
    hasWebSession() {
        return this.jar.has('zentaosid') || (this.jar.has('za') && this.jar.has('zp'));
    }
    /** 同一套会话同时只登录一次，并发请求共用结果。 */
    signIn(via) {
        const running = this.logins.get(via);
        if (running)
            return running;
        const job = (via === 'token' ? this.tokenLogin() : this.webLogin()).finally(() => this.logins.delete(via));
        this.logins.set(via, job);
        return job;
    }
    async tokenLogin() {
        const response = await httpRequest(`${this.baseUrl}/api.php/v1/tokens`, {
            method: 'POST',
            headers: { ...BROWSER_HEADERS, 'Content-Type': 'application/json' },
            body: JSON.stringify({ account: this.account, password: this.password })
        });
        const body = asRecord(unwrapEnvelope(parseJson(response.text)));
        if (!body || isRedirect(response) || response.status === 404 || response.status >= 500) {
            // 没有部署 REST v1，改用网页登录
            await this.signIn('web');
            this.token = undefined;
            this.restVia = 'web';
            return;
        }
        const token = toText(body.token) || toText(asRecord(body.data)?.token);
        if (!token)
            throw new ZentaoError('LOGIN_REJECTED', failureOf(body) || '账号或密码不正确');
        this.token = token;
        this.restVia = 'token';
        this.generation.token += 1;
        this.onAuth?.({ token });
    }
    async webLogin() {
        this.jar.clear();
        const page = `${this.baseUrl}/user-login.html`;
        await this.raw('web', '/user-login.html', { referer: `${this.baseUrl}/` });
        const random = await this.raw('web', '/user-refreshRandom.html', { referer: page });
        const verifyRand = random.text.trim();
        if (!/^\d+$/.test(verifyRand))
            throw new ZentaoError('BAD_RESPONSE', '这个地址没有返回禅道登录页，请检查禅道地址是否正确');
        const response = await this.raw('web', '/user-login.html', {
            method: 'POST',
            referer: page,
            headers: { 'Content-Type': FORM_TYPE, Origin: new URL(this.baseUrl).origin },
            body: new URLSearchParams({
                account: this.account,
                password: md5(md5(this.password) + verifyRand),
                passwordStrength: '1',
                referer: '/',
                verifyRand,
                keepLogin: '1',
                captcha: ''
            }).toString()
        });
        const body = asRecord(parseJson(response.text));
        if (body?.result !== 'success') {
            this.jar.clear();
            if (!body)
                throw new ZentaoError('BAD_RESPONSE', `禅道登录没有返回结果（HTTP ${response.status}）`);
            throw new ZentaoError('LOGIN_REJECTED', messageText(body.message) || '账号或密码不正确');
        }
        this.generation.web += 1;
        this.onAuth?.({ cookies: this.jar.toJSON() });
    }
    /** 用本机凭据静默登录；被拒绝后不再自动尝试，直到用户重新登录。 */
    async autoSignIn(via) {
        if (!this.rejected.has(via)) {
            try {
                return await this.signIn(via);
            }
            catch (err) {
                if (!(err instanceof ZentaoError) || err.code !== 'LOGIN_REJECTED')
                    throw err;
                this.rejected.set(via, err.message);
            }
        }
        // 只是网页登录不行（例如禅道开了登录验证码），REST 照常能用，不能因此回到登录页
        if (this.isLoggedIn())
            throw new ZentaoError('HTTP_ERROR', `禅道网页登录没有成功（${this.rejected.get(via)}），要用网页的功能暂时不能用，可以退出登录后重新登录再试`);
        throw new ZentaoError('SESSION_EXPIRED', '禅道会话已失效，自动登录也没有成功，请重新登录');
    }
    async raw(via, path, options = {}) {
        const headers = { ...BROWSER_HEADERS, ...options.headers };
        headers.Referer = options.referer ?? `${this.baseUrl}/my.html`;
        if (via === 'token')
            headers.Token = this.token ?? '';
        else {
            headers['X-Requested-With'] = 'XMLHttpRequest';
            const cookie = [this.jar.header(), options.tab && `tab=${options.tab}`].filter(Boolean).join('; ');
            if (cookie)
                headers.Cookie = cookie;
        }
        const url = /^https?:/i.test(path) ? path : this.baseUrl + path;
        const response = await httpRequest(url, {
            method: options.method,
            headers,
            body: options.body,
            maxBytes: options.maxBytes,
            timeoutMs: options.timeoutMs,
            stream: options.stream,
            signal: options.signal
        });
        if (via === 'web')
            this.jar.absorb(response.headers.getSetCookie());
        return response;
    }
    /** 带登录态发请求。只有禅道明确表示未登录时才重登并重发一次，其余错误直接抛出。 */
    async send(channel, path, options = {}) {
        if (channel === 'rest' && !this.restVia)
            await this.autoSignIn('token');
        const via = channel === 'web' ? 'web' : this.restVia;
        if (via === 'web' && !this.hasWebSession())
            await this.autoSignIn('web');
        const generation = this.generation[via];
        const response = await this.raw(via, path, options);
        if (!isLoggedOut(response))
            return response;
        // 其他请求可能已经重登过，这时直接重发
        if (this.generation[via] === generation)
            await this.autoSignIn(via);
        const retried = await this.raw(channel === 'web' ? 'web' : this.restVia, path, options);
        if (isLoggedOut(retried))
            throw new ZentaoError('SESSION_EXPIRED', '禅道会话已失效，请重新登录');
        return retried;
    }
    // ---------- 读取 ----------
    async getJson(channel, path, { tab, signal } = {}) {
        const response = await this.send(channel, path, { tab, signal });
        const shortPath = path.split('?')[0] ?? path;
        assertReachable(response, shortPath);
        const payload = parseJson(response.text);
        if (payload === undefined)
            throw new ZentaoError('BAD_RESPONSE', `禅道返回的内容无法识别（${shortPath}）`);
        const reason = failureOf(payload);
        if (reason)
            throw new ZentaoError('HTTP_ERROR', `禅道返回失败：${reason}`);
        return payload;
    }
    /** 翻页取全。有总数时每次并行取 parallel 页，没有总数时翻到不满一页为止。 */
    async listAll(path, key, max, query = {}, parallel = 4) {
        const fetchPage = async (page) => {
            const search = new URLSearchParams({ ...query, page: String(page), limit: String(PAGE_SIZE) });
            const payload = await this.getJson('rest', `${path}?${search}`);
            const rows = findList(payload, key);
            if (!rows)
                throw new ZentaoError('BAD_RESPONSE', `禅道返回的列表格式无法识别（${path}）`);
            return { rows, total: toNumber(asRecord(unwrapEnvelope(payload))?.total) };
        };
        const found = new Map();
        const add = (rows) => {
            const before = found.size;
            for (const row of rows)
                if (toNumber(row.id) > 0)
                    found.set(toNumber(row.id), row);
            return found.size > before;
        };
        const first = await fetchPage(1);
        add(first.rows);
        const perPage = first.rows.length;
        let more = false;
        if (first.total > perPage && perPage > 0) {
            const pages = Math.ceil(Math.min(first.total, max) / perPage);
            for (let page = 2; page <= pages; page += parallel) {
                const size = Math.min(parallel, pages - page + 1);
                const batch = Array.from({ length: size }, (_, index) => fetchPage(page + index));
                const added = (await Promise.all(batch)).map(item => add(item.rows));
                if (!added.some(Boolean))
                    break;
            }
        }
        else if (!first.total && perPage >= PAGE_SIZE) {
            more = true;
            for (let page = 2; more && found.size < max; page += 1) {
                const { rows } = await fetchPage(page);
                more = add(rows) && rows.length >= PAGE_SIZE;
            }
        }
        const rows = [...found.values()].slice(0, max);
        return { rows, truncated: more || Math.max(first.total, found.size) > rows.length };
    }
    async listProducts() {
        return (await this.listAll('/api.php/v1/products', 'products', 1000)).rows;
    }
    /** 指定项目时禅道不支持按状态筛选，返回该项目下的全部迭代。 */
    async listExecutions(scope = {}) {
        const page = scope.projectId
            ? await this.listAll(`/api.php/v1/projects/${scope.projectId}/executions`, 'executions', 2000)
            : await this.listAll('/api.php/v1/executions', 'executions', 2000, { status: scope.status || 'all' });
        return page.rows;
    }
    async getExecution(id) {
        return this.getRow(`/api.php/v1/executions/${id}`);
    }
    /** 禅道的 REST 详情对个别条目会出错，返回 200 加空内容，网页上却正常，这时改读网页数据。 */
    async getDetail(kind, id, signal) {
        try {
            return await this.getRow(`/api.php/v1/${PLURALS[kind]}/${id}`, signal);
        }
        catch (err) {
            if (!(err instanceof ZentaoError) || (err.code !== 'BAD_RESPONSE' && !(Number(err.status) >= 500)))
                throw err;
            return this.getDetailFromWeb(kind, id, signal);
        }
    }
    async getDetailFromWeb(kind, id, signal) {
        const path = `/${kind}-view-${id}.json`;
        const [page, lang] = await Promise.all([
            this.getJson('web', path, { signal }),
            // 只影响动态的文案，取不到也照常显示
            this.getJson('rest', `/api.php/v1/langs?modules=action,${kind}`, { signal }).catch(() => undefined)
        ]);
        const row = fromWebDetail(kind, asRecord(unwrapEnvelope(page)) ?? {}, asRecord(unwrapEnvelope(lang)));
        if (toNumber(row.id) !== id)
            throw new ZentaoError('BAD_RESPONSE', `禅道返回的内容无法识别（${path}）`);
        return row;
    }
    async getRow(path, signal) {
        const body = asRecord(unwrapEnvelope(await this.getJson('rest', path, { signal })));
        const row = asRecord(body?.data) ?? body;
        if (!row || !toNumber(row.id))
            throw new ZentaoError('BAD_RESPONSE', `禅道返回的内容无法识别（${path}）`);
        return row;
    }
    /** Bug 属于产品，不属于迭代，所以按产品取。 */
    async listBugs(productId, max) {
        return this.listAll('/api.php/v1/bugs', 'bugs', max, { product: String(productId) });
    }
    /**
     * 迭代下的需求或任务。REST 接口不可用时改读网页数据。
     * 禅道对同一会话的请求是排队处理的，后台加载时 background 传 true，一次只取一页，不挡住用户的点击。
     */
    async listExecutionItems(kind, executionId, max, background = false) {
        let page;
        try {
            const path = `/api.php/v1/executions/${executionId}/${PLURALS[kind]}`;
            page = await this.listAll(path, PLURALS[kind], max, {}, background ? 1 : 4);
        }
        catch (err) {
            if (!isUnusable(err))
                throw err;
            page = await this.listFromWeb(kind, executionId);
        }
        // 子任务摊平后才能按指派人筛选
        return kind === 'story' ? page : { ...page, rows: flattenTasks(page.rows) };
    }
    /**
     * 需求下的全部任务，一次取全，带指派人和工时。REST 里没有这样的接口，
     * 用的是禅道需求列表上点任务数弹出的那一页。
     */
    async listStoryTasks(storyId, signal) {
        const path = `/story-tasks-${storyId}.json`;
        const payload = await this.getJson('web', path, { signal });
        const list = findList(payload, 'tasks');
        const rows = flattenTasks(list);
        // 没有工时的数据不能当成 0 小时
        if (!list || rows.some(row => row.consumed === undefined))
            throw new ZentaoError('BAD_RESPONSE', `禅道返回的任务格式无法识别（${path}）`);
        const users = asRecord(unwrapEnvelope(payload))?.users;
        return rows.map(row => withPeople(row, users));
    }
    async listFromWeb(kind, executionId) {
        const path = `/execution-${kind}-${executionId}.json`;
        const payload = await this.getJson('web', path);
        const rows = findList(payload, PLURALS[kind]);
        if (!rows)
            throw new ZentaoError('BAD_RESPONSE', `禅道返回的列表格式无法识别（${path}）`);
        const pager = asRecord(asRecord(unwrapEnvelope(payload))?.pager);
        const label = kind === 'story' ? '需求' : '任务';
        return {
            rows,
            truncated: toNumber(pager?.recTotal) > rows.length,
            warning: `禅道的迭代${label}接口不可用，已改用网页数据，内容可能不完整`
        };
    }
    /** 用网页会话读附件。地址必须先通过白名单校验；跳转不跟随，由调用方重新校验。 */
    async fetchFile(url, maxBytes) {
        return this.send('web', url, { headers: { Accept: 'image/*,*/*;q=0.8' }, maxBytes });
    }
    /** 打开附件。附件已删除或没有权限时，禅道照样返回 200，只是内容换成一段网页。 */
    async openFile(id) {
        const path = `/file-download-${id}.html`;
        const response = await this.send('web', path, { stream: true });
        if (response.attachment)
            return response.attachment;
        assertReachable(response, path);
        throw new ZentaoError('BAD_RESPONSE', '附件下载失败，可能已被删除或没有权限，可以到禅道查看');
    }
    // ---------- 写入（网页表单） ----------
    async submit(path, referer, fields, { files = [], tab } = {}) {
        let response;
        let form;
        if (fields && files.length) {
            form = new FormData();
            for (const [key, value] of Object.entries(fields))
                form.append(key, value);
            for (const file of files)
                form.append('files[]', new Blob([new Uint8Array(file.bytes)], { type: file.type }), file.name);
        }
        if (!this.hasWebSession())
            await this.autoSignIn('web');
        try {
            response = await this.send('web', path, {
                method: fields ? 'POST' : 'GET',
                referer: this.baseUrl + referer,
                tab,
                ...(fields && {
                    headers: { Origin: new URL(this.baseUrl).origin, ...(!form && { 'Content-Type': FORM_TYPE }) },
                    body: form ?? new URLSearchParams(fields).toString()
                }),
                ...(form && { timeoutMs: UPLOAD_TIMEOUT_MS })
            });
        }
        catch (err) {
            if (!(err instanceof ZentaoError) || err.code !== 'NETWORK')
                throw err;
            throw new ZentaoError('NETWORK', `${err.message}。不确定是否已经提交，请先到禅道确认，再决定是否重试`);
        }
        return assertSaved(response, path);
    }
    /** 指派和解决共用：解决页的数据里带着用户和版本列表。 */
    async getBugForm(id) {
        const path = `/bug-resolve-${id}.json`;
        const body = asRecord(unwrapEnvelope(await this.getJson('web', path)));
        if (!body?.users)
            throw new ZentaoError('BAD_RESPONSE', `读不到 Bug #${id} 的可选人员，可能没有权限`);
        const bug = asRecord(body.bug);
        return {
            users: parseUsers(body.users).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')),
            builds: parseOptions(body.builds),
            assignedTo: accountOf(bug?.assignedTo),
            openedBy: accountOf(bug?.openedBy)
        };
    }
    async commentBug(id, comment) {
        await this.submit(`/action-comment-bug-${id}.json`, `/bug-view-${id}.html`, {
            objectType: 'bug',
            objectID: String(id),
            comment: textHtml(comment)
        });
    }
    async assignBug(id, assignedTo, comment) {
        const fields = { assignedTo, ...(comment.trim() && { comment: textHtml(comment) }) };
        const referer = `/bug-view-${id}.html`;
        try {
            await this.submit(`/bug-assignTo-${id}.json`, referer, fields);
        }
        catch (err) {
            // 接口不存在说明没有执行过，可以放心换旧路径
            if (!(err instanceof ZentaoError) || err.code !== 'NOT_FOUND')
                throw err;
            await this.submit(`/bug-assign-${id}.json`, referer, fields);
        }
    }
    async resolveBug(id, input) {
        const fields = { resolution: input.resolution };
        if (input.resolvedBuild)
            fields.resolvedBuild = input.resolvedBuild;
        if (input.duplicateBug)
            fields.duplicateBug = input.duplicateBug;
        if (input.assignedTo)
            fields.assignedTo = input.assignedTo;
        if (input.comment.trim())
            fields.comment = textHtml(input.comment);
        await this.submit(`/bug-resolve-${id}.json`, `/bug-view-${id}.html`, fields);
    }
    async getWorkhours(taskId) {
        const body = asRecord(unwrapEnvelope(await this.getJson('web', `/task-recordWorkhour-${taskId}.json`)));
        const task = asRecord(body?.task);
        if (!body || !task)
            throw new ZentaoError('BAD_RESPONSE', `读不到任务 #${taskId} 的工时，可能没有权限`);
        const names = new Map(parseOptions(body.users).map(user => [user.id, withoutInitial(user.name)]));
        const efforts = toArray(body.efforts)
            .map(asRecord)
            .filter((row) => row !== undefined && toText(row.deleted) !== '1')
            .map(row => {
            const account = toText(row.account);
            return {
                id: toNumber(row.id),
                date: toText(row.date).slice(0, 10),
                account,
                accountName: names.get(account) ?? account,
                work: toText(row.work),
                consumed: toNumber(row.consumed),
                left: toNumber(row.left)
            };
        })
            .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
        return {
            taskId,
            title: toText(task.name),
            estimate: toNumber(task.estimate),
            consumed: toNumber(task.consumed),
            left: toNumber(task.left),
            status: toText(task.status),
            efforts
        };
    }
    /**
     * 本人的动态，从最新的往回翻到 since 那天。禅道按整天分页，一页不会只给半天；
     * 翻页参数是时间戳，取当天中午，免得时区不同时差出一天。
     */
    async getMyActions(since) {
        const rows = new Map();
        let path = '/my-dynamic-all.json';
        for (let page = 0; page < ACTIVITY_PAGE_MAX; page += 1) {
            const body = asRecord(unwrapEnvelope(await this.getJson('web', path)));
            if (!body || !('dateGroups' in body))
                throw new ZentaoError('BAD_RESPONSE', '读不到禅道里「我的动态」');
            const listed = toArray(body.dateGroups).flatMap(toRows);
            const added = listed.filter(row => !rows.has(toNumber(row.id)));
            // 翻了页却还是同样的内容，说明翻页参数不管用了，不能当作已经读完
            if (listed.length && !added.length)
                break;
            for (const row of added)
                rows.set(toNumber(row.id), row);
            const oldest = added.map(actionDate).filter(Boolean).sort()[0];
            if (!oldest || oldest < since)
                return { rows: [...rows.values()], truncated: false };
            path = `/my-dynamic-all-${toNumber(body.recTotal)}-${Date.parse(oldest + 'T12:00:00Z') / 1000}-next.json`;
        }
        return { rows: [...rows.values()], truncated: true };
    }
    async addWorkhours(taskId, rows) {
        const fields = {};
        rows.forEach((row, index) => {
            const n = index + 1;
            fields[`id[${n}]`] = '';
            fields[`date[${n}]`] = row.date;
            fields[`work[${n}]`] = row.work;
            fields[`consumed[${n}]`] = String(row.consumed);
            fields[`left[${n}]`] = String(row.left);
        });
        await this.submit(`/task-recordWorkhour-${taskId}.json`, `/task-view-${taskId}.html`, fields);
    }
    batchCreatePath(scope) {
        return `/task-batchCreate-${scope.executionId}-${scope.storyId}-${scope.moduleId}-${scope.parentId}`;
    }
    /** 批量建任务页的数据：团队成员和可关联的需求。 */
    async getTaskForm(scope) {
        const body = asRecord(unwrapEnvelope(await this.getJson('web', this.batchCreatePath(scope) + '.json')));
        if (!body?.members) {
            // 受限成员不能建任务时，禅道只返回一句提示
            const reason = messageText(asRecord(body?.load)?.alert);
            throw new ZentaoError('HTTP_ERROR', reason || '读不到建任务的可选项，可能没有权限', 403);
        }
        return {
            executionName: toText(asRecord(body.execution)?.name),
            members: parseUsers(body.members),
            stories: parseOptions(body.stories),
            noStory: body.hideStory === true
        };
    }
    /** 类型、优先级、解决方案等可以在禅道后台自定义，表单数据里没有，只有语言接口能取到。 */
    async getLangLists(module) {
        const body = asRecord(unwrapEnvelope(await this.getJson('rest', `/api.php/v1/langs?modules=${module}`)));
        const lang = asRecord(body?.[module]);
        return {
            types: parseOptions(lang?.typeList),
            severities: parseLevels(lang?.severityList),
            pris: parseLevels(lang?.priList),
            resolutions: parseOptions(lang?.resolutionList)
        };
    }
    /** 需求建任务和父任务建子任务是同一张批量表单。禅道先校验所有行，有一行不合格就都不保存。 */
    async createTasks(scope, pri, rows) {
        const fields = {};
        rows.forEach((row, index) => {
            const values = {
                ...row,
                level: 0,
                module: scope.moduleId,
                story: scope.storyId,
                pri
            };
            for (const [key, value] of Object.entries(values))
                fields[`${key}[${index + 1}]`] = String(value);
        });
        const path = this.batchCreatePath(scope);
        await this.submit(path + '.json', path + '.html', fields);
    }
    storyCreatePath(scope) {
        return `/story-create-${scope.productId}-${scope.branch || '0'}-0-0-${scope.executionId}`;
    }
    /** 迭代关联了产品的哪些分支。REST 的迭代详情不带，只有网页数据里有。 */
    async getLinkedBranches(executionId, productId) {
        const body = asRecord(unwrapEnvelope(await this.getJson('web', `/execution-view-${executionId}.json`)));
        const product = toRows(body?.products).find(row => toNumber(row.id) === productId);
        return toArray(product?.branches).map(toText);
    }
    async getStoryFields(scope) {
        const tab = scope.executionId ? 'execution' : undefined;
        const body = asRecord(unwrapEnvelope(await this.getJson('web', this.storyCreatePath(scope) + '.json', { tab })));
        const fields = asRecord(body?.fields);
        if (!fields)
            throw new ZentaoError('HTTP_ERROR', '读不到提需求的可选项，可能没有权限', 403);
        assertProduct(body?.product, scope.productId);
        return { product: body?.product, fields };
    }
    async getStoryForm(scope) {
        const { product, fields } = await this.getStoryFields(scope);
        const field = (name) => asRecord(fields[name]) ?? {};
        // 带着迭代时禅道只给主干的模块，其他分支的要不带迭代再读一次
        const module = scope.executionId && Number(scope.branch)
            ? asRecord((await this.getStoryFields({ ...scope, executionId: 0 })).fields.module)
            : field('module');
        return {
            ...parseBranches(product, field('branch').options, scope.branch),
            modules: parseModules(module?.options),
            module: toText(module?.default),
            users: parseUsers(field('assignedTo').options),
            reviewers: parseUsers(field('reviewer').options),
            reviewer: toText(field('reviewer').default).split(',').filter(Boolean),
            categories: parseOptions(field('category').options),
            category: toText(field('category').default),
            pris: parseLevels(field('pri').options),
            pri: toText(field('pri').default),
            required: Object.keys(fields).filter(name => field(name).required === true)
        };
    }
    async createStory(scope, input, files) {
        const tab = scope.executionId ? 'execution' : undefined;
        // 禅道除了关联迭代，还会关联会话里的「当前项目」，它只在打开迭代页时更新。
        // 先打开一次，否则需求可能挂到上次看的项目下
        if (tab)
            await this.getJson('web', `/execution-story-${scope.executionId}.json`, { tab });
        // needNotReview 会跳过评审，只有禅道不要求评审时才能带，所以以此刻的表单为准
        const review = asRecord((await this.getStoryFields(scope)).fields.reviewer)?.required === true;
        const { reviewers, draft, spec, verify, ...rest } = input;
        const path = this.storyCreatePath(scope);
        const saved = await this.submit(path + '.json', path + '.html', {
            ...rest,
            product: String(scope.productId),
            ...(scope.branch && { branch: scope.branch }),
            type: 'story',
            spec: textHtml(spec),
            verify: textHtml(verify),
            // 与禅道网页的两个按钮一致：存为草稿，或提交；要评审的提交后进入评审
            status: draft ? 'draft' : review ? 'reviewing' : 'active',
            needNotReview: review ? '0' : '1',
            ...(review && Object.fromEntries(reviewers.map((account, index) => [`reviewer[${index}]`, account])))
        }, { files, tab });
        return toNumber(saved.id);
    }
    async getBugCreateForm(scope, all) {
        const extras = [`projectID=${scope.projectId}`, `executionID=${scope.executionId}`];
        if (all.builds)
            extras.push('allBuilds=1');
        if (all.users)
            extras.push('allUsers=1');
        const path = `/bug-create-${scope.productId}-${scope.branch || '0'}-${extras.join(',')}.json`;
        const body = asRecord(unwrapEnvelope(await this.getJson('web', path)));
        if (!body?.productMembers)
            throw new ZentaoError('HTTP_ERROR', '读不到提 Bug 的可选项，可能没有权限', 403);
        assertProduct(body.product, scope.productId);
        const bug = asRecord(body.bug);
        return {
            ...parseBranches(body.product, body.branches, scope.branch),
            modules: parseModules(body.moduleOptionMenu),
            module: toText(bug?.moduleID),
            users: parseUsers(body.productMembers),
            assignedTo: toText(bug?.assignedTo),
            builds: parseBuilds(body.builds)
        };
    }
    async createBug(scope, input, files) {
        const { openedBuild, steps, ...rest } = input;
        const extras = `projectID=${scope.projectId},executionID=${scope.executionId}`;
        const path = `/bug-create-${scope.productId}-${scope.branch || '0'}-${extras}`;
        const saved = await this.submit(path + '.json', path + '.html', {
            ...rest,
            product: String(scope.productId),
            ...(scope.branch && { branch: scope.branch }),
            project: String(scope.projectId),
            execution: String(scope.executionId),
            'openedBuild[0]': openedBuild,
            steps: textHtml(steps)
        }, { files });
        return toNumber(saved.id);
    }
    /** 删除后重新读一遍，以记录是否真的消失为准。部分版本要多带一个确认参数。 */
    async deleteWorkhour(taskId, effortId) {
        const exists = (data) => data.efforts.some(item => item.id === effortId);
        if (!exists(await this.getWorkhours(taskId)))
            throw new ZentaoError('NOT_FOUND', '这条工时记录已经不存在', 404);
        let failure;
        for (const suffix of ['', '-yes']) {
            try {
                await this.submit(`/task-deleteWorkhour-${effortId}${suffix}.json`, `/task-recordWorkhour-${taskId}.html`);
            }
            catch (err) {
                if (!(err instanceof ZentaoError) || !['ACTION_FAILED', 'BAD_RESPONSE', 'NOT_FOUND'].includes(err.code))
                    throw err;
                failure = err;
            }
            const data = await this.getWorkhours(taskId);
            if (!exists(data))
                return data;
        }
        throw failure ?? new ZentaoError('ACTION_FAILED', '禅道没有删除这条工时记录，可能没有权限');
    }
}
