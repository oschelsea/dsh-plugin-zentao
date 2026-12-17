import { asRecord, toNumber, toText } from './payload.js';
const KINDS = ['story', 'bug', 'task'];
/** 每类最多给多少条补描述，避免一次拉太多详情。 */
const ENRICH_LIMIT = 20;
const ENRICH_BATCH = 5;
/** 工具给模型的是纯文字，图片另外列出来。 */
const textOf = (parts) => parts.map(part => part.text).filter(Boolean).join('\n');
const imagesOf = (parts) => [
    ...new Map(parts.flatMap(part => part.images).map(image => [image.url, image])).values()
];
const dateOnly = (value) => toText(value).slice(0, 10).replace('0000-00-00', '');
function pickItem(item) {
    return {
        id: item.id,
        kind: item.kind,
        title: item.title,
        status: item.status,
        statusName: item.statusName,
        pri: item.pri,
        severity: item.severity,
        assignedTo: item.assignedTo,
        openedBy: item.openedBy,
        product: item.product,
        execution: item.execution,
        deadline: item.deadline,
        openedDate: item.openedDate,
        estimate: item.estimate,
        left: item.left,
        consumed: item.consumed,
        progress: item.progress,
        url: item.url
    };
}
/**
 * 工具被取消时立刻返回。列表请求由面板和其他调用共用，不能因为一方取消就中止，
 * 留着它跑完还能给下次当缓存。
 */
function unlessAborted(work, signal) {
    if (!signal)
        return work;
    return new Promise((resolve, reject) => {
        const abort = () => reject(signal.reason);
        if (signal.aborted)
            abort();
        else
            signal.addEventListener('abort', abort, { once: true });
        work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
    });
}
export class AgentQueries {
    service;
    constructor(service) {
        this.service = service;
    }
    async status() {
        await this.service.ready();
        const { configured, baseUrl, account, loggedIn } = this.service.status();
        const { executionId, productIds } = this.service.lastChoice();
        return {
            configured,
            // 没有配置时，面板会显示默认地址，对模型来说那不是已配置的地址
            baseUrl: configured ? baseUrl : '',
            account,
            loggedIn,
            lastProductId: productIds[0] ?? 0,
            lastIterationId: executionId
        };
    }
    async products(signal) {
        await this.service.ready();
        const rows = await unlessAborted(this.service.productRows(), signal);
        return rows.map(row => ({
            id: toNumber(row.id),
            name: toText(row.name),
            code: toText(row.code),
            status: toText(row.status)
        }));
    }
    async executions(input, signal) {
        await this.service.ready();
        const status = input.status?.trim();
        const rows = await unlessAborted(this.service.executionRows({ projectId: input.projectId, status: status === 'all' ? undefined : status }), signal);
        return rows.map(row => this.toExecution(row));
    }
    async items(input, signal) {
        await this.service.ready();
        const { productId, iterationId, status } = input;
        const kinds = input.kinds?.length ? input.kinds : KINDS;
        const limit = Math.min(Math.max(input.limitPerKind ?? 200, 1), 500);
        const load = (kind) => kinds.includes(kind) ? this.service.kindItems(kind, iterationId, productId) : undefined;
        const [products, execution, ...pages] = await unlessAborted(Promise.all([
            this.service.productRows(),
            // 迭代信息只用来显示，读不到不影响条目
            this.service.executionDetail(iterationId).catch(() => undefined),
            load('story'),
            load('bug'),
            load('task')
        ]), signal);
        let truncated = pages.some(page => page?.truncated);
        const picked = [];
        for (const page of pages) {
            const matched = (page?.items ?? []).filter(item => !status || item.status === status);
            if (matched.length > limit)
                truncated = true;
            const items = matched.slice(0, limit).map(pickItem);
            picked.push(input.includeDetails ? await this.withTexts(items, signal) : items);
        }
        const [stories = [], bugs = [], tasks = []] = picked;
        const name = toText(products.find(row => toNumber(row.id) === productId)?.name);
        return {
            product: { id: productId, name: name || `产品 #${productId}` },
            execution: this.toExecution(execution ?? { id: iterationId, name: `迭代 #${iterationId}` }),
            stories,
            bugs,
            tasks,
            counts: { stories: stories.length, bugs: bugs.length, tasks: tasks.length },
            warnings: pages.flatMap(page => page?.warning ?? []),
            truncated
        };
    }
    async detail(kind, id, signal) {
        await this.service.ready();
        const detail = await this.service.detail(kind, id, signal);
        const item = pickItem(detail.item);
        const fields = [...detail.fields];
        if (detail.taskHours === 'pending') {
            // 需求自己不记工时，要从任务里合计；读不到时明说，免得模型把 0 当成没有投入
            const hours = await this.service.storyTasks(id, signal).catch(() => undefined);
            signal?.throwIfAborted();
            if (hours)
                Object.assign(item, { consumed: hours.consumed, left: hours.left });
            if (!hours || hours.unread.length) {
                const unread = hours ? `有 ${hours.unread.length} 个任务没读到，消耗和剩余偏小` : '没有读到任务，消耗和剩余不可用';
                fields.push({ label: '工时说明', value: unread });
            }
        }
        return {
            item,
            descText: textOf(detail.desc),
            stepsText: textOf(detail.steps),
            images: [...imagesOf(detail.desc), ...detail.images],
            stepsImages: imagesOf(detail.steps),
            fields,
            actions: detail.actions.map(({ actor, date, content }) => ({
                actor,
                date,
                desc: textOf(content),
                images: imagesOf(content)
            }))
        };
    }
    /** 给前面的条目补上描述和重现步骤；个别读不到的保持原样。 */
    async withTexts(items, signal) {
        for (let start = 0; start < Math.min(items.length, ENRICH_LIMIT); start += ENRICH_BATCH) {
            signal?.throwIfAborted();
            await Promise.all(items.slice(start, start + ENRICH_BATCH).map(async (item) => {
                const body = await this.service.itemTexts(item.kind, item.id, signal).catch(() => undefined);
                if (body)
                    Object.assign(item, { descText: textOf(body.desc), stepsText: textOf(body.steps) });
            }));
        }
        signal?.throwIfAborted();
        return items;
    }
    toExecution(raw) {
        const id = toNumber(raw.id);
        const project = asRecord(raw.project);
        return {
            id,
            name: toText(raw.name),
            project: toNumber(project ? project.id : raw.project),
            projectName: toText(project?.name) || toText(raw.projectName),
            status: toText(raw.status),
            begin: dateOnly(raw.begin),
            end: dateOnly(raw.end),
            url: `${this.service.status().baseUrl}/execution-view-${id}.html`
        };
    }
}
