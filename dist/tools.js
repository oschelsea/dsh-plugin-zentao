/**
 * 禅道 Agent 工具：让模型直接按产品 + 迭代查询需求/Bug/任务。
 *
 * 全部只读；参数与输出都用 JSON Schema 声明，render 生成适合模型阅读的中文摘要。
 */
import { textBlock } from './host.js';
/** 单类列表在文本摘要中最多展示的条数，避免上下文过大。 */
const RENDER_LIMIT = 100;
const ITEM_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    required: [
        'id', 'kind', 'title', 'status', 'statusName', 'pri', 'severity', 'assignedTo',
        'openedBy', 'product', 'execution', 'deadline', 'openedDate', 'estimate', 'left',
        'consumed', 'progress', 'url',
    ],
    properties: {
        id: { type: 'integer' },
        kind: { type: 'string', enum: ['story', 'bug', 'task'] },
        title: { type: 'string' },
        status: { type: 'string' },
        statusName: { type: 'string' },
        pri: { type: 'integer' },
        severity: { type: 'integer' },
        assignedTo: { type: 'string' },
        openedBy: { type: 'string' },
        product: { type: 'integer' },
        execution: { type: 'integer' },
        deadline: { type: 'string' },
        openedDate: { type: 'string' },
        estimate: { type: 'number' },
        left: { type: 'number' },
        consumed: { type: 'number' },
        progress: { type: 'number' },
        url: { type: 'string' },
        descText: { type: 'string' },
        stepsText: { type: 'string' },
    },
};
const PRODUCT_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    required: ['id', 'name', 'code', 'status'],
    properties: {
        id: { type: 'integer' },
        name: { type: 'string' },
        code: { type: 'string' },
        status: { type: 'string' },
    },
};
const EXECUTION_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    required: ['id', 'name', 'project', 'projectName', 'status', 'begin', 'end', 'url'],
    properties: {
        id: { type: 'integer' },
        name: { type: 'string' },
        project: { type: 'integer' },
        projectName: { type: 'string' },
        status: { type: 'string' },
        begin: { type: 'string' },
        end: { type: 'string' },
        url: { type: 'string' },
    },
};
/** 单条条目的文本行。 */
function renderItem(item) {
    const extra = [`指派给 ${item.assignedTo || '未指派'}`];
    if (item.kind === 'bug')
        extra.push(`严重程度 ${item.severity}`);
    if (item.deadline !== '')
        extra.push(`截止 ${item.deadline}`);
    if (item.kind === 'task' && item.consumed > 0)
        extra.push(`已耗 ${item.consumed}h`);
    return `- #${item.id} [${item.statusName || item.status}] ${item.title}（${extra.join('，')}）${item.url}`;
}
function renderItemSection(title, items) {
    if (items.length === 0)
        return [`${title}：无`];
    const shown = items.slice(0, RENDER_LIMIT);
    const lines = [`${title}（${items.length} 条）：`];
    for (const item of shown)
        lines.push(renderItem(item));
    if (items.length > shown.length)
        lines.push(`…另有 ${items.length - shown.length} 条未展示，可缩小状态/类型范围后重试。`);
    return lines;
}
function renderItems(value) {
    const lines = [
        `产品：${value.product.name}（id=${value.product.id}）`,
        `迭代：${value.execution.name}（id=${value.execution.id}，${value.execution.status || '状态未知'}，${value.execution.begin || '?'} ~ ${value.execution.end || '?'}）`,
        '',
        ...renderItemSection('需求', value.stories),
        '',
        ...renderItemSection('Bug', value.bugs),
        '',
        ...renderItemSection('任务', value.tasks),
    ];
    if (value.truncated)
        lines.push('', '提示：数据量超过分页上限，结果已截断，请用状态或类型收窄。');
    if (value.warnings.length > 0)
        lines.push('', `警告：${value.warnings.join('；')}`);
    return lines.join('\n');
}
function renderDetail(value) {
    const item = value.item;
    const lines = [
        `#${item.id} ${item.title}`,
        `类型：${item.kind}；状态：${item.statusName || item.status}；优先级：${item.pri}`,
        `指派给：${item.assignedTo || '未指派'}；创建人：${item.openedBy || '未知'}；截止：${item.deadline || '无'}`,
        `地址：${item.url}`,
    ];
    if (item.estimate > 0 || item.consumed > 0 || item.left > 0) {
        lines.push(`工时：预计 ${item.estimate}h，已耗 ${item.consumed}h，剩余 ${item.left}h`);
    }
    if (item.severity > 0)
        lines.push(`严重程度：S${item.severity}`);
    for (const field of value.fields) {
        lines.push(`${field.label}：${field.value}`);
    }
    if (value.descText !== '')
        lines.push('', '描述：', value.descText);
    if (value.stepsText !== '')
        lines.push('', '重现步骤：', value.stepsText);
    const imageCount = value.images.length + value.stepsImages.length
        + value.actions.reduce((sum, action) => sum + action.images.length, 0);
    if (imageCount > 0)
        lines.push('', `截图：${imageCount} 张（面板可预览；此处仅保留 [图片：文件名] 标记）`);
    if (value.actions.length > 0) {
        lines.push('', '最近动态：');
        for (const action of value.actions) {
            lines.push(`- ${action.date} ${action.actor}：${action.desc || '（无描述）'}`);
        }
    }
    return lines.join('\n');
}
/** 创建全部工具。 */
export function createTools(queries) {
    const status = {
        name: 'myco_zentao_status',
        description: '查看禅道插件配置与登录状态。查询禅道数据前可先用它确认是否已登录。只读操作。',
        parameters: {
            type: 'object',
            additionalProperties: false,
            properties: {},
            required: [],
        },
        output: {
            schema: {
                type: 'object',
                additionalProperties: false,
                required: ['configured', 'baseUrl', 'account', 'loggedIn', 'lastProductId', 'lastIterationId'],
                properties: {
                    configured: { type: 'boolean' },
                    baseUrl: { type: 'string' },
                    account: { type: 'string' },
                    loggedIn: { type: 'boolean' },
                    lastProductId: { type: 'integer' },
                    lastIterationId: { type: 'integer' },
                },
            },
            render: (_args, value) => [textBlock(value.configured
                    ? `禅道已配置：${value.account} @ ${value.baseUrl}；${value.loggedIn ? '已登录' : '尚未登录/凭据待刷新'}。`
                    : '尚未配置禅道，请在侧边栏「禅道」面板登录后再试。')],
        },
        async execute() {
            return queries.status();
        },
    };
    const products = {
        name: 'myco_zentao_products',
        description: '列出禅道产品（可按名称/代号关键字过滤），用于确定后续查询所需的产品 ID。只读操作。',
        parameters: {
            type: 'object',
            additionalProperties: false,
            properties: {
                search: { type: 'string', description: '产品名称或代号关键字，可选。' },
                limit: { type: 'integer', description: '返回条数上限，默认 50，最大 200。' },
            },
            required: [],
        },
        output: {
            schema: {
                type: 'object',
                additionalProperties: false,
                required: ['products'],
                properties: {
                    products: { type: 'array', items: PRODUCT_SCHEMA },
                },
            },
            render: (_args, value) => {
                if (value.products.length === 0)
                    return [textBlock('未找到匹配的产品。')];
                return [textBlock([
                        `共 ${value.products.length} 个产品：`,
                        ...value.products.map((product) => `- ${product.name}（id=${product.id}，代号 ${product.code || '无'}，状态 ${product.status || '未知'}）`),
                    ].join('\n'))];
            },
        },
        async execute(args, exec) {
            const limit = Math.min(Math.max(args.limit ?? 50, 1), 200);
            const keyword = args.search?.trim().toLowerCase() ?? '';
            const rows = await queries.products(exec.signal);
            const filtered = keyword === ''
                ? rows
                : rows.filter((product) => `${product.name} ${product.code}`.toLowerCase().includes(keyword));
            return { products: filtered.slice(0, limit) };
        },
    };
    const executions = {
        name: 'myco_zentao_executions',
        description: '列出禅道迭代（execution），可按项目过滤。用于确定后续查询所需的迭代 ID（iterationId）。只读操作。',
        parameters: {
            type: 'object',
            additionalProperties: false,
            properties: {
                projectId: { type: 'integer', description: '项目 ID，可选；提供时只返回该项目下的迭代。' },
                status: { type: 'string', description: '迭代状态过滤，如 all / undone / done / closed，可选，默认 all。' },
                limit: { type: 'integer', description: '返回条数上限，默认 50，最大 500。' },
            },
            required: [],
        },
        output: {
            schema: {
                type: 'object',
                additionalProperties: false,
                required: ['executions'],
                properties: {
                    executions: { type: 'array', items: EXECUTION_SCHEMA },
                },
            },
            render: (_args, value) => {
                if (value.executions.length === 0)
                    return [textBlock('未找到匹配的迭代。')];
                return [textBlock([
                        `共 ${value.executions.length} 个迭代：`,
                        ...value.executions.map((execution) => `- ${execution.name}（id=${execution.id}，项目 ${execution.projectName || execution.project || '未知'}，${execution.status || '状态未知'}，${execution.begin || '?'} ~ ${execution.end || '?'}）`),
                    ].join('\n'))];
            },
        },
        async execute(args, exec) {
            const limit = Math.min(Math.max(args.limit ?? 50, 1), 500);
            if (args.projectId !== undefined && (!Number.isInteger(args.projectId) || args.projectId <= 0)) {
                throw new Error('projectId 必须是正整数');
            }
            const rows = await queries.executions({ projectId: args.projectId, status: args.status }, exec.signal);
            return { executions: rows.slice(0, limit) };
        },
    };
    const iterationItems = {
        name: 'myco_zentao_iteration_items',
        description: '获取指定产品在指定迭代（execution）下的需求、Bug、任务。'
            + 'productId 与 iterationId 必填；可只取部分类型或按状态过滤。只读操作。',
        parameters: {
            type: 'object',
            additionalProperties: false,
            properties: {
                productId: { type: 'integer', description: '产品 ID。' },
                iterationId: { type: 'integer', description: '迭代（execution）ID。' },
                kinds: {
                    type: 'array',
                    description: '要获取的类型，默认全部。',
                    items: { type: 'string', enum: ['story', 'bug', 'task'] },
                },
                status: { type: 'string', description: '按禅道状态过滤（如 active / closed / doing），可选。' },
                limitPerKind: { type: 'integer', description: '每类最多返回条数，默认 200，最大 500。' },
                includeDetails: { type: 'boolean', description: '是否补充前 20 条条目的描述/重现步骤，默认 false。' },
            },
            required: ['productId', 'iterationId'],
        },
        output: {
            schema: {
                type: 'object',
                additionalProperties: false,
                required: ['product', 'execution', 'stories', 'bugs', 'tasks', 'counts', 'warnings', 'truncated'],
                properties: {
                    product: {
                        type: 'object',
                        additionalProperties: false,
                        required: ['id', 'name'],
                        properties: { id: { type: 'integer' }, name: { type: 'string' } },
                    },
                    execution: EXECUTION_SCHEMA,
                    stories: { type: 'array', items: ITEM_SCHEMA },
                    bugs: { type: 'array', items: ITEM_SCHEMA },
                    tasks: { type: 'array', items: ITEM_SCHEMA },
                    counts: {
                        type: 'object',
                        additionalProperties: false,
                        required: ['stories', 'bugs', 'tasks'],
                        properties: {
                            stories: { type: 'integer' },
                            bugs: { type: 'integer' },
                            tasks: { type: 'integer' },
                        },
                    },
                    warnings: { type: 'array', items: { type: 'string' } },
                    truncated: { type: 'boolean' },
                },
            },
            render: (_args, value) => [textBlock(renderItems(value))],
        },
        async execute(args, exec) {
            return queries.items(args, exec.signal);
        },
    };
    const itemDetail = {
        name: 'myco_zentao_item_detail',
        description: '读取单条禅道需求/Bug/任务的详情（描述、重现步骤、补充字段与最近动态）。图片以 [图片：文件名] 出现在文本中。只读操作。',
        parameters: {
            type: 'object',
            additionalProperties: false,
            properties: {
                kind: { type: 'string', enum: ['story', 'bug', 'task'], description: '条目类型。' },
                id: { type: 'integer', description: '条目 ID。' },
            },
            required: ['kind', 'id'],
        },
        output: {
            schema: {
                type: 'object',
                additionalProperties: false,
                required: ['item', 'descText', 'stepsText', 'images', 'stepsImages', 'fields', 'actions'],
                properties: {
                    item: ITEM_SCHEMA,
                    descText: { type: 'string' },
                    stepsText: { type: 'string' },
                    images: {
                        type: 'array',
                        items: {
                            type: 'object',
                            additionalProperties: false,
                            required: ['url', 'name'],
                            properties: { url: { type: 'string' }, name: { type: 'string' } },
                        },
                    },
                    stepsImages: {
                        type: 'array',
                        items: {
                            type: 'object',
                            additionalProperties: false,
                            required: ['url', 'name'],
                            properties: { url: { type: 'string' }, name: { type: 'string' } },
                        },
                    },
                    fields: {
                        type: 'array',
                        items: {
                            type: 'object',
                            additionalProperties: false,
                            required: ['label', 'value'],
                            properties: { label: { type: 'string' }, value: { type: 'string' } },
                        },
                    },
                    actions: {
                        type: 'array',
                        items: {
                            type: 'object',
                            additionalProperties: false,
                            required: ['actor', 'date', 'desc', 'images'],
                            properties: {
                                actor: { type: 'string' },
                                date: { type: 'string' },
                                desc: { type: 'string' },
                                images: {
                                    type: 'array',
                                    items: {
                                        type: 'object',
                                        additionalProperties: false,
                                        required: ['url', 'name'],
                                        properties: { url: { type: 'string' }, name: { type: 'string' } },
                                    },
                                },
                            },
                        },
                    },
                },
            },
            render: (_args, value) => [textBlock(renderDetail(value))],
        },
        async execute(args, exec) {
            return queries.detail(args.kind, args.id, exec.signal);
        },
    };
    return [status, products, executions, iterationItems, itemDetail];
}
