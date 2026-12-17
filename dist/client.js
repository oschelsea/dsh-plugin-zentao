"use strict";
/** 禅道面板的类型和纯函数，不碰 DOM。类型与宿主 src/service.ts 的返回一致。 */
var MycoZentao;
(function (MycoZentao) {
    /** 这一条现在能做哪些事，按显示的先后排列。列表位置有限，不常用的备注和解决只放在详情里。 */
    function itemActions(item, inList = false) {
        const { kind, status } = item;
        const actions = [
            { name: 'chat', label: '新建对话', show: true },
            { name: 'task', label: kind === 'story' ? '建任务' : '建子任务', show: item.canAddTask },
            { name: 'comment', label: '备注', show: !inList && kind === 'bug' },
            { name: 'assign', label: '指派', show: kind === 'bug' && status !== 'closed' },
            {
                name: 'resolve',
                label: '解决',
                show: !inList && kind === 'bug' && ['active', 'confirmed'].includes(status)
            },
            // 父任务只是汇总，工时记在子任务上
            { name: 'workhours', label: '工时', show: kind === 'task' && !item.isParent }
        ];
        return actions.filter(action => action.show);
    }
    MycoZentao.itemActions = itemActions;
    MycoZentao.ZENTAO_KINDS = ['story', 'bug', 'task'];
    MycoZentao.KIND_NAMES = { story: '需求', bug: 'Bug', task: '任务' };
    /** 状态选项按条目类型不同；all、unclosed 三种通用（未关闭只排除已关闭的，和禅道一致），Bug 的筛选在宿主做，取值一致。 */
    MycoZentao.STATUS_OPTIONS = {
        story: [
            { value: 'all', label: '全部状态' },
            { value: 'unclosed', label: '未关闭' },
            { value: 'draft', label: '草稿' },
            { value: 'reviewing', label: '评审中' },
            { value: 'active', label: '激活' },
            { value: 'changing', label: '变更中' },
            { value: 'closed', label: '已关闭' }
        ],
        bug: [
            { value: 'all', label: '全部状态' },
            { value: 'unclosed', label: '未关闭' },
            { value: 'active', label: '激活' },
            { value: 'resolved', label: '已解决' },
            { value: 'closed', label: '已关闭' }
        ],
        task: [
            { value: 'all', label: '全部状态' },
            { value: 'unclosed', label: '未关闭' },
            { value: 'undone', label: '未完成' },
            { value: 'wait', label: '未开始' },
            { value: 'doing', label: '进行中' },
            { value: 'pause', label: '已暂停' },
            { value: 'overdue', label: '已逾期' },
            { value: 'today', label: '今天到期' },
            { value: 'done', label: '已完成' }
        ]
    };
    MycoZentao.RANGE_OPTIONS = [
        { value: 'all', label: '创建时间不限' },
        { value: '7d', label: '近 7 天创建' },
        { value: '30d', label: '近 30 天创建' },
        { value: '90d', label: '近 90 天创建' },
        { value: 'year', label: '今年创建' }
    ];
    MycoZentao.DEFAULT_FILTERS = {
        story: { keyword: '', status: 'unclosed', range: 'all', mine: false },
        bug: { keyword: '', status: 'unclosed', range: 'all', mine: false },
        task: { keyword: '', status: 'unclosed', range: 'all', mine: true }
    };
    /** 列表每页显示多少条，每个标签各选各的 */
    MycoZentao.PAGE_SIZES = [10, 20, 50, 100];
    MycoZentao.DEFAULT_PAGE_SIZE = 20;
    /** 当前标签、三个标签的筛选和每页条数，存在 localStorage；与账号无关，退出禅道登录也保留。 */
    MycoZentao.VIEW_KEY = 'myco-zentao.view.v1';
    /** 要存的内容。搜索框里填的只管当次，免得下次打开时列表莫名是空的。 */
    function viewToJson(view) {
        return JSON.stringify(view, (key, value) => (['keyword', 'keywordField'].includes(key) ? undefined : value));
    }
    MycoZentao.viewToJson = viewToJson;
    /** 读回上次的标签、筛选和每页条数。存的内容损坏或选项已不存在时，逐项退回默认值。 */
    function readView(storage) {
        let saved = {};
        try {
            const value = JSON.parse(storage.getItem(MycoZentao.VIEW_KEY) ?? 'null');
            if (value && typeof value === 'object')
                saved = value;
        }
        catch {
            /* 损坏时用默认值 */
        }
        const stored = (saved.filters && typeof saved.filters === 'object' ? saved.filters : {});
        const filters = {};
        for (const kind of MycoZentao.ZENTAO_KINDS) {
            const value = (stored[kind] && typeof stored[kind] === 'object' ? stored[kind] : {});
            const fallback = MycoZentao.DEFAULT_FILTERS[kind];
            filters[kind] = {
                keyword: '',
                status: MycoZentao.STATUS_OPTIONS[kind].some(option => option.value === value.status)
                    ? String(value.status)
                    : fallback.status,
                range: MycoZentao.RANGE_OPTIONS.some(option => option.value === value.range) ? String(value.range) : fallback.range,
                mine: typeof value.mine === 'boolean' ? value.mine : fallback.mine
            };
        }
        const sizes = (saved.pageSizes ?? {});
        const sizeOf = (kind) => MycoZentao.PAGE_SIZES.find(size => size === sizes[kind]) ?? MycoZentao.DEFAULT_PAGE_SIZE;
        const pageSizes = { story: sizeOf('story'), bug: sizeOf('bug'), task: sizeOf('task') };
        const tab = MycoZentao.ZENTAO_KINDS.find(kind => kind === saved.tab) ?? 'story';
        return { tab, summary: saved.summary === true, filters, pageSizes };
    }
    MycoZentao.readView = readView;
    /** 打开详情后列表占的宽度，存百分比，窗口变宽变窄时两边一起变。 */
    MycoZentao.SPLIT_KEY = 'myco-zentao.split.v1';
    const DEFAULT_SPLIT = 40;
    /** 再窄筛选行和详情就挤得没法看了 */
    const LIST_MIN = 340;
    const DETAIL_MIN = 360;
    function readSplit(storage) {
        const value = Number(storage.getItem(MycoZentao.SPLIT_KEY));
        return value > 0 && value < 100 ? value : DEFAULT_SPLIT;
    }
    MycoZentao.readSplit = readSplit;
    /** 分隔栏拖到离左边 x 像素的地方时，列表占的百分比。 */
    function splitAt(x, width) {
        const px = Math.max(LIST_MIN, Math.min(x, width - DETAIL_MIN));
        return Math.round((px / width) * 1000) / 10;
    }
    MycoZentao.splitAt = splitAt;
    /** 窗口比拖动时窄的话，两边仍然不小于最小宽度。 */
    function splitWidth(split) {
        return `clamp(${LIST_MIN}px, ${split}%, calc(100% - ${DETAIL_MIN}px))`;
    }
    MycoZentao.splitWidth = splitWidth;
    MycoZentao.MAX_IMAGES = 20;
    MycoZentao.MAX_PRESETS = 12;
    MycoZentao.PRESETS_KEY = 'myco-zentao.instr-presets.v1';
    MycoZentao.DEFAULT_PRESETS = [
        '先定位原因，给出修改方案，等我确认后再动手。',
        '只做分析，不要改代码。',
        '修改后补上对应的测试并跑通。'
    ];
    const FINISHED = ['done', 'closed', 'cancel', 'resolved'];
    /** 已过截止日期的天数；没有截止日期、没到期或已经处理完的都是 0。today 为本地日期 YYYY-MM-DD。 */
    function overdueDays(item, today) {
        if (!item.deadline || FINISHED.includes(item.status) || item.deadline >= today)
            return 0;
        return Math.round((Date.parse(today) - Date.parse(item.deadline)) / 86_400_000);
    }
    MycoZentao.overdueDays = overdueDays;
    const STATUS_TONES = {
        active: 'going',
        doing: 'going',
        confirmed: 'going',
        reviewing: 'hold',
        changing: 'hold',
        changed: 'hold',
        pause: 'hold',
        resolved: 'done',
        done: 'done'
    };
    /** 状态圆点的颜色：进行中、要留意、做完了；没开始、已关闭和不认识的状态为空，用灰色。 */
    function statusTone(status) {
        return STATUS_TONES[status] ?? '';
    }
    MycoZentao.statusTone = statusTone;
    /** 只突出没做完的 P1、P2，其余保持低调。 */
    function priTone(item) {
        if (FINISHED.includes(item.status))
            return '';
        return item.pri === 1 ? 'p1' : item.pri === 2 ? 'p2' : '';
    }
    MycoZentao.priTone = priTone;
    /** 已消耗超出预计的小时数；没填预计的不算超。 */
    function overBudget(item) {
        return item.estimate > 0 ? Math.max(Math.round((item.consumed - item.estimate) * 100) / 100, 0) : 0;
    }
    MycoZentao.overBudget = overBudget;
    /** 新的一行沿用上一行的类型、指派人和日期，代替禅道批量表单里的「同上」。 */
    function nextTaskRow(options, last) {
        const type = options.types.find(item => item.id === 'devel') ?? options.types[0];
        const { assignedTo, estStarted, deadline } = last ?? options;
        return { name: '', type: last?.type ?? type?.id ?? '', assignedTo, estimate: '', estStarted, deadline, desc: '' };
    }
    MycoZentao.nextTaskRow = nextTaskRow;
    /** 换了产品后可选项会变：原来的选择还在就保留，不在就用新的默认值。 */
    function keepChoice(value, options, fallback = '') {
        return [value, fallback].find(id => options.some(option => option.id === id)) ?? '';
    }
    MycoZentao.keepChoice = keepChoice;
    const UPLOAD_MAX = 10;
    const UPLOAD_MAX_BYTES = 20 * 1024 * 1024;
    /** 放不下的不加，并说明原因；上限与宿主一致。 */
    function addUploads(files, added) {
        const next = [...files];
        let total = files.reduce((sum, file) => sum + file.size, 0);
        let error = '';
        for (const file of added) {
            if (!file.size)
                error = `「${file.name}」是空文件，没有添加`;
            else if (next.length >= UPLOAD_MAX)
                error = `附件最多 ${UPLOAD_MAX} 个，「${file.name}」没有添加`;
            else if (total + file.size > UPLOAD_MAX_BYTES)
                error = `附件加起来不能超过 20 MB，「${file.name}」没有添加`;
            else {
                next.push(file);
                total += file.size;
            }
        }
        return { files: next, error };
    }
    MycoZentao.addUploads = addUploads;
    /** 空格隔开的每个词都要对上：标题里包含，或者是编号的开头（带不带 # 都行）。不分大小写。 */
    function matchKeyword(item, keyword) {
        const title = item.title.toLowerCase();
        const words = keyword.toLowerCase().split(/\s+/);
        return words.every(word => title.includes(word) || String(item.id).startsWith(word.replace('#', '')));
    }
    MycoZentao.matchKeyword = matchKeyword;
    function matchStatus(item, status, today) {
        if (status === 'all')
            return true;
        if (status === 'unclosed')
            return item.status !== 'closed';
        if (status === 'undone')
            return !['done', 'closed', 'cancel'].includes(item.status);
        if (status === 'done')
            return item.status === 'done' || item.status === 'closed';
        if (status === 'overdue')
            return overdueDays(item, today) > 0;
        if (status === 'today')
            return item.deadline === today && !FINISHED.includes(item.status);
        return item.status === status;
    }
    MycoZentao.matchStatus = matchStatus;
    /** 需求和任务在本机筛选；Bug 由宿主按同样的规则筛选后分页。 */
    function matchItem(item, filter, today) {
        const after = openedAfter(filter.range, today);
        return ((!filter.mine || item.mine) &&
            matchKeyword(item, filter.keyword) &&
            matchStatus(item, filter.status, today) &&
            (!after || item.openedDate.slice(0, 10) >= after));
    }
    MycoZentao.matchItem = matchItem;
    function flatRows(items) {
        return items.map(item => ({ ...item, depth: 0, parentTitle: '', childCount: 0 }));
    }
    MycoZentao.flatRows = flatRows;
    /**
     * 按父子关系排列任务：顶层保持原来的顺序，子任务按编号跟在父任务后面。
     * 父任务被筛掉时，子任务留在顶层，并带上父任务标题。all 是迭代里的全部任务，用来查标题和数子任务。
     */
    function nestTasks(items, all) {
        const shown = new Set(items.map(item => item.id));
        const titles = new Map(all.map(item => [item.id, item.title]));
        const counts = new Map();
        for (const item of all)
            if (item.parentId)
                counts.set(item.parentId, (counts.get(item.parentId) ?? 0) + 1);
        const children = new Map();
        for (const item of items) {
            if (!item.parentId || !shown.has(item.parentId))
                continue;
            children.set(item.parentId, [...(children.get(item.parentId) ?? []), item]);
        }
        const rows = [];
        const placed = new Set();
        const place = (item, depth) => {
            if (placed.has(item.id))
                return;
            placed.add(item.id);
            const parentTitle = item.parentId && !depth ? (titles.get(item.parentId) ?? '') : '';
            rows.push({ ...item, depth, parentTitle, childCount: counts.get(item.id) ?? 0 });
            const own = [...(children.get(item.id) ?? [])].sort((a, b) => a.id - b.id);
            for (const child of own)
                place(child, depth + 1);
        };
        for (const item of items)
            if (!item.parentId || !shown.has(item.parentId))
                place(item, 0);
        // 数据成环时挂不上去的也要显示
        for (const item of items)
            place(item, 0);
        return rows;
    }
    MycoZentao.nestTasks = nestTasks;
    /** 创建时间筛选的起始日期，空串表示不限。 */
    function openedAfter(range, today) {
        if (range === 'year')
            return today.slice(0, 4) + '-01-01';
        const days = parseInt(range, 10);
        return days ? new Date(Date.parse(today) - (days - 1) * 86_400_000).toISOString().slice(0, 10) : '';
    }
    MycoZentao.openedAfter = openedAfter;
    /** 详情里的全部截图，去重后最多 20 张。 */
    function collectImages(detail) {
        const inParts = (parts) => parts.flatMap(part => part.images);
        const recent = detail.actions.flatMap(action => inParts(action.content));
        const all = [...inParts(detail.desc), ...inParts(detail.steps), ...detail.images, ...recent];
        return [...new Map(all.map(image => [image.url, image])).values()].slice(0, MycoZentao.MAX_IMAGES);
    }
    MycoZentao.collectImages = collectImages;
    /** 任务的指派人和工时没有取到，这时不能显示成「未指派」和 0 小时。不给任务编号时看的是全部任务。 */
    function hoursUnread(detail, taskId = 0) {
        return detail.taskHours === 'pending' || detail.taskHours === 'failed' || Boolean(detail.unread?.includes(taskId));
    }
    MycoZentao.hoursUnread = hoursUnread;
    /** 把取到的任务补进需求详情。任务保持原来的顺序，免得补上时跳动。 */
    function withStoryTasks(detail, read) {
        const found = new Set(read.tasks.map(task => task.id));
        const unread = [...read.unread, ...detail.tasks.map(task => task.id).filter(id => !found.has(id))];
        return {
            ...detail,
            item: { ...detail.item, consumed: read.consumed, left: read.left },
            tasks: [...new Map([...detail.tasks, ...read.tasks].map(task => [task.id, task])).values()],
            taskHours: unread.length ? 'partial' : 'ready',
            unread
        };
    }
    MycoZentao.withStoryTasks = withStoryTasks;
    /**
     * 父任务的子任务都挂在别的需求下时，禅道的需求任务页里看不出它是父任务，工时会多算一份。
     * 迭代的任务里有完整的父子关系，取到后改过来。
     */
    function fixParents(detail, mismatches) {
        if (detail.item.kind !== 'story')
            return detail;
        const missed = detail.tasks.filter(task => !task.isParent && mismatches[task.id]?.isParent);
        if (!missed.length)
            return detail;
        const without = (key) => Math.round(missed.reduce((total, task) => total - task[key], detail.item[key]) * 100) / 100;
        return {
            ...detail,
            item: hoursUnread(detail) ? detail.item : { ...detail.item, consumed: without('consumed'), left: without('left') },
            tasks: detail.tasks.map(task => (missed.includes(task) ? { ...task, isParent: true } : task))
        };
    }
    MycoZentao.fixParents = fixParents;
    function hoursText(detail) {
        const { estimate, consumed, left } = detail.item;
        if (hoursUnread(detail)) {
            const rest = detail.taskHours === 'pending' ? '消耗和剩余正在读取…' : '消耗和剩余没有读到';
            return estimate ? `预计 ${estimate} / ${rest}` : rest;
        }
        const note = detail.taskHours === 'partial' ? `（有 ${detail.unread?.length} 个任务没有读到，消耗和剩余偏少）` : '';
        return note || estimate || consumed || left ? `预计 ${estimate} / 消耗 ${consumed} / 剩余 ${left}${note}` : '';
    }
    function detailFields(detail) {
        const { item, links, fields } = detail;
        return [
            { label: '状态', value: item.statusName },
            { label: '优先级', value: item.pri ? String(item.pri) : '' },
            { label: '严重程度', value: item.severity ? String(item.severity) : '' },
            { label: '指派给', value: item.assignedTo },
            { label: '创建者', value: item.openedBy },
            { label: '创建时间', value: item.openedDate },
            { label: '截止日期', value: item.deadline },
            { label: '工时', value: hoursText(detail) },
            { label: '关联需求', value: links.storyId ? `#${links.storyId} ${links.storyTitle}`.trim() : '' },
            { label: '父任务', value: links.parentId ? `#${links.parentId} ${links.parentTitle}`.trim() : '' },
            ...fields
        ].filter(field => field.value);
    }
    MycoZentao.detailFields = detailFields;
    /** 条目背景，填进新对话的输入框。 */
    function itemToMarkdown(detail, instruction = '') {
        const { item } = detail;
        const section = (title, body) => (body.trim() ? `## ${title}\n\n${body.trim()}` : '');
        // 截图作为附件带过去，文件名以序号开头，正文里在原来的位置注明是哪一张
        const images = collectImages(detail).map(image => image.url);
        const label = (image) => `[截图${images.includes(image.url) ? ` ${images.indexOf(image.url) + 1}` : ''}]`;
        const rich = (parts) => parts
            .flatMap(part => [part.text, part.images.map(label).join(' ')])
            .filter(Boolean)
            .join('\n');
        const actions = detail.actions
            .map(action => ({ ...action, text: rich(action.content) }))
            .filter(action => action.text)
            .map(action => `- ${[action.date, action.actor].filter(Boolean).join(' ')}：${action.text.replace(/\n/g, '\n  ')}`);
        const tasks = detail.tasks.map(task => {
            const extra = [task.statusName, task.assignedTo].filter(Boolean).join('，');
            return `- #${task.id} ${task.title}${extra ? `（${extra}）` : ''}`;
        });
        const fields = [...detailFields(detail), { label: '链接', value: item.url }];
        return [
            `# 禅道${item.kind === 'bug' ? ' Bug' : MycoZentao.KIND_NAMES[item.kind]} #${item.id} ${item.title}`,
            fields.map(field => `- ${field.label}：${field.value}`).join('\n'),
            section('描述', rich(detail.desc)),
            section('重现步骤', rich(detail.steps)),
            section(item.kind === 'story' ? '需求下的任务' : '子任务', tasks.join('\n')),
            section('最近动态', actions.length && detail.actionsOmitted
                ? [`（按时间先后，更早的 ${detail.actionsOmitted} 条省略）`, ...actions].join('\n')
                : actions.join('\n')),
            section('处理要求', instruction),
            '请先阅读以上背景（含截图附件），等我确认后再开始处理。'
        ]
            .filter(Boolean)
            .join('\n\n');
    }
    MycoZentao.itemToMarkdown = itemToMarkdown;
    function readPresets(storage) {
        const saved = readList(storage, MycoZentao.PRESETS_KEY);
        if (!saved)
            return [...MycoZentao.DEFAULT_PRESETS];
        // 0.2 版存的是 { id, text, at }，并且新的排在最后
        const old = saved.some(item => item && typeof item === 'object');
        return textsOf(old ? saved.map(item => item?.text).reverse() : saved, MycoZentao.MAX_PRESETS);
    }
    MycoZentao.readPresets = readPresets;
    MycoZentao.addPreset = (list, text) => addText(list, text, MycoZentao.MAX_PRESETS);
    /** 搜索历史分开存：三个标签的标题搜索各一份，Bug 的「搜索关键词」一份 */
    MycoZentao.SEARCH_KEYS = {
        story: 'myco-zentao.search.story.v1',
        bug: 'myco-zentao.search.bug.v1',
        task: 'myco-zentao.search.task.v1',
        keywords: 'myco-zentao.search.keywords.v1'
    };
    MycoZentao.MAX_SEARCHES = 10;
    MycoZentao.readSearches = (storage, key) => textsOf(readList(storage, key) ?? [], MycoZentao.MAX_SEARCHES);
    /** 搜索不分大小写，只差大小写的留最近一条 */
    function addSearch(list, text) {
        const same = text.trim().toLowerCase();
        return addText(same ? list.filter(item => item.toLowerCase() !== same) : list, text, MycoZentao.MAX_SEARCHES);
    }
    MycoZentao.addSearch = addSearch;
    /** text 里有没有 query 的每个词，不分大小写 */
    function hasWords(text, query) {
        const value = text.toLowerCase();
        return query
            .trim()
            .toLowerCase()
            .split(/\s+/)
            .every(word => value.includes(word));
    }
    MycoZentao.hasWords = hasWords;
    /** 输入时列出对得上的历史，规则和列表的搜索一样：不分大小写，每个词都要有。和输入的一模一样的不用列。 */
    function matchSearches(list, text) {
        const same = text.trim().toLowerCase();
        return list.filter(item => item.toLowerCase() !== same && hasWords(item, text));
    }
    MycoZentao.matchSearches = matchSearches;
    /** 没存过或内容损坏时为空 */
    function readList(storage, key) {
        try {
            const saved = JSON.parse(storage.getItem(key) ?? 'null');
            return Array.isArray(saved) ? saved : undefined;
        }
        catch {
            return undefined;
        }
    }
    const textsOf = (list, max) => list.filter(item => typeof item === 'string').slice(0, max);
    /** 新的排在最前，重复的不再添加，超出上限去掉最旧的。 */
    function addText(list, text, max) {
        const value = text.trim();
        return value ? [value, ...list.filter(item => item !== value)].slice(0, max) : list;
    }
})(MycoZentao || (MycoZentao = {}));
var MycoZentao;
(function (MycoZentao) {
    /** 面板的图标，24×24 的线条图，每项是几段 path。操作的图标和 ZentaoAction 同名。 */
    MycoZentao.ZENTAO_ICONS = {
        chat: ['M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z', 'M12 7v6M9 10h6'],
        task: ['M9 3h6v4H9z', 'M9 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h6', 'M15 5h3a2 2 0 0 1 2 2v5', 'M18 15v6M15 18h6'],
        comment: ['M12 20h9', 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z'],
        assign: ['M15 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', 'M8.5 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z', 'M15 11h7M19 8l3 3-3 3'],
        resolve: ['M21 11.1v.9a9 9 0 1 1-5.3-8.2', 'M21 5 12 14l-3-3'],
        workhours: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 7v5l3 2'],
        external: ['M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6', 'M15 3h6v6', 'M10 14 21 3'],
        refresh: ['M21 4v6h-6', 'M20.5 15a9 9 0 1 1-2-9.4L21 8'],
        close: ['M6 6l12 12M18 6 6 18'],
        logout: ['M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4', 'M16 17l5-5-5-5', 'M21 12H9'],
        plus: ['M12 5v14M5 12h14'],
        down: ['m6 9 6 6 6-6'],
        copy: [
            'M10 8h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2z',
            'M5 16a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2'
        ],
        download: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'm7 10 5 5 5-5', 'M12 15V3'],
        sparkle: ['M11 3l2 5.5L18.5 10.5 13 12.5 11 18l-2-5.5L3.5 10.5 9 8.5z', 'M19 15v6M16 18h6'],
        trash: ['M4 6h16', 'M18 6l-1 13a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2L6 6', 'M9 6V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1'],
        attach: [
            'm21 11.5-8.8 8.8a5.7 5.7 0 0 1-8.1-8.1L13 3.3a3.8 3.8 0 0 1 5.4 5.4l-8.9 8.9a1.9 1.9 0 0 1-2.7-2.7l8.2-8.2'
        ],
        loading: ['M21 12a9 9 0 1 1-6.2-8.6']
    };
})(MycoZentao || (MycoZentao = {}));
/** 比较改写前后的文字，标出删掉和新增的部分。 */
var MycoZentao;
(function (MycoZentao) {
    /** 比较的格子数上限，再多会卡住界面 */
    const CELL_MAX = 4_000_000;
    /** 中文逐字比，英文单词和数字整个比，免得「10.5」和「10.6」只标出半个。 */
    const toWords = (text) => text.match(/[A-Za-z0-9_]+(?:\.[0-9]+)*|[^]/gu) ?? [];
    const toLines = (text) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
    function push(parts, type, text = '') {
        if (!text)
            return;
        const last = parts[parts.length - 1];
        if (last?.type === type)
            last.text += text;
        else
            parts.push({ type, text });
    }
    /** 按最长公共部分比较两串片段，超过上限时返回 null。 */
    function compare(a, b) {
        let head = 0;
        while (head < a.length && head < b.length && a[head] === b[head])
            head += 1;
        let tail = 0;
        while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail])
            tail += 1;
        const rows = a.length - head - tail;
        const cols = b.length - head - tail;
        if ((rows + 1) * (cols + 1) > CELL_MAX)
            return null;
        // lengths[i][j]：a 从 i、b 从 j 开始的最长公共部分
        const width = cols + 1;
        const lengths = new Uint32Array((rows + 1) * width);
        const at = (i, j) => lengths[i * width + j] ?? 0;
        for (let i = rows - 1; i >= 0; i -= 1)
            for (let j = cols - 1; j >= 0; j -= 1)
                lengths[i * width + j] = a[head + i] === b[head + j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
        const parts = [];
        push(parts, 'same', a.slice(0, head).join(''));
        let i = 0;
        let j = 0;
        while (i < rows || j < cols) {
            if (i < rows && j < cols && a[head + i] === b[head + j]) {
                push(parts, 'same', a[head + i]);
                i += 1;
                j += 1;
            }
            else if (j >= cols || (i < rows && at(i + 1, j) >= at(i, j + 1)))
                push(parts, 'del', a[head + i++]);
            else
                push(parts, 'add', b[head + j++]);
        }
        push(parts, 'same', a.slice(a.length - tail).join(''));
        return parts;
    }
    /** 改写前后的差异。太长时先按行比，再逐字比变了的几行；还是太长就整段标成删除和新增，不会漏标。 */
    function diffText(before, after) {
        const whole = compare(toWords(before), toWords(after));
        if (whole)
            return whole;
        const parts = [];
        let del = '';
        let add = '';
        const flush = () => {
            const words = compare(toWords(del), toWords(add));
            if (words)
                for (const part of words)
                    push(parts, part.type, part.text);
            else {
                push(parts, 'del', del);
                push(parts, 'add', add);
            }
            del = '';
            add = '';
        };
        const lines = compare(toLines(before), toLines(after)) ?? [
            { type: 'del', text: before },
            { type: 'add', text: after }
        ];
        for (const { type, text } of lines) {
            if (type === 'del')
                del += text;
            else if (type === 'add')
                add += text;
            else {
                flush();
                push(parts, 'same', text);
            }
        }
        flush();
        return parts;
    }
    MycoZentao.diffText = diffText;
})(MycoZentao || (MycoZentao = {}));
/** 周报的依据、草稿和周期。草稿按账号存在浏览器里，不写回禅道。 */
var MycoZentao;
(function (MycoZentao) {
    MycoZentao.WEEKLY_KEY = 'myco-zentao.weekly.v1';
    /** 每个账号留最近几份 */
    const DRAFT_MAX = 8;
    const DAY = 86_400_000;
    /** today 所在的周，从周一到周日；offset 为 -1 是上一周。 */
    function weekRange(today, offset = 0) {
        // 只有日期，统一按 UTC 算，不受夏令时影响
        const time = Date.parse(today + 'T00:00:00Z');
        const monday = time - ((new Date(time).getUTCDay() + 6) % 7) * DAY + offset * 7 * DAY;
        const key = (value) => new Date(value).toISOString().slice(0, 10);
        return { from: key(monday), to: key(monday + 6 * DAY) };
    }
    MycoZentao.weekRange = weekRange;
    function readAll(storage) {
        try {
            const value = JSON.parse(storage.getItem(MycoZentao.WEEKLY_KEY) ?? 'null');
            return value && typeof value === 'object' ? value : {};
        }
        catch {
            return {};
        }
    }
    function readDraft(storage, owner, period) {
        const draft = readAll(storage)[owner]?.[period];
        return draft && typeof draft.text === 'string' && Array.isArray(draft.facts?.tasks) ? draft : null;
    }
    MycoZentao.readDraft = readDraft;
    /** 返回有没有存下来。 */
    function saveDraft(storage, owner, period, draft) {
        const all = readAll(storage);
        const others = Object.entries(all[owner] ?? {}).filter(([key]) => key !== period);
        all[owner] = Object.fromEntries([...others, [period, draft]].slice(-DRAFT_MAX));
        try {
            storage.setItem(MycoZentao.WEEKLY_KEY, JSON.stringify(all));
            return true;
        }
        catch {
            return false;
        }
    }
    MycoZentao.saveDraft = saveDraft;
    /** 周报是根据什么写的，一句话说清。 */
    function basisText({ tasks, bugs, hours, logCount, missing }) {
        return [
            `${tasks.length} 个任务，${logCount} 条日报，${hours} 小时`,
            bugs.length && `解决 ${bugs.length} 个 Bug`,
            missing.length && `${missing.map(day => day.slice(5)).join('、')} 没有日报`
        ]
            .filter(Boolean)
            .join('；');
    }
    MycoZentao.basisText = basisText;
})(MycoZentao || (MycoZentao = {}));
/** 面板的公共底座：React 由 dsh 的模块加载器给出，请求走宿主的 /myco-zentao。 */
var MycoZentao;
(function (MycoZentao) {
    MycoZentao.h = (type, props, ...children) => MycoZentao.React.createElement(type, props, ...children);
    function useReact(api) {
        MycoZentao.React = api;
        MycoZentao.Fragment = api.Fragment;
    }
    MycoZentao.useReact = useReact;
    // ---------- 请求 ----------
    const CHANNEL = '/myco-zentao';
    class RequestError extends Error {
        code;
        constructor(message, code = '') {
            super(message);
            this.code = code;
        }
    }
    MycoZentao.RequestError = RequestError;
    /** 错误码要保留，用来区分会话失效和普通失败。upload 用于带附件的提交；signal 中止后宿主也会停下。 */
    async function request(method, payload = {}, { upload = false, signal } = {}) {
        let res;
        try {
            res = await fetch(CHANNEL + (upload ? '/rpc/upload' : '/rpc'), {
                method: 'POST',
                signal,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ method: 'zentao.' + method, payload })
            });
        }
        catch {
            throw new RequestError('禅道面板服务没有响应，请稍后重试');
        }
        const data = await res.json().catch(() => undefined);
        if (data?.ok === true)
            return data.value;
        throw new RequestError(String(data?.error?.message || `请求失败（HTTP ${res.status}）`), String(data?.error?.code || ''));
    }
    MycoZentao.request = request;
    MycoZentao.messageOf = (err) => (err instanceof Error ? err.message : String(err));
    MycoZentao.imageSrc = (image) => `${CHANNEL}/image?url=${encodeURIComponent(image.url)}`;
    /** 只认最后一次请求，先发后到的旧结果丢弃。 */
    function latestOnly() {
        let seq = 0;
        return () => {
            const mine = ++seq;
            return () => mine === seq;
        };
    }
    MycoZentao.latestOnly = latestOnly;
    // ---------- 小工具 ----------
    /** 本地日期 YYYY-MM-DD。 */
    function todayKey() {
        const now = new Date();
        const pad = (value) => String(value).padStart(2, '0');
        return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    }
    MycoZentao.todayKey = todayKey;
    function formatSize(bytes) {
        if (!bytes)
            return '';
        if (bytes < 1024)
            return `${bytes} B`;
        const kb = bytes / 1024;
        return kb < 1024 ? `${kb.toFixed(kb < 10 ? 1 : 0)} KB` : `${(kb / 1024).toFixed(1)} MB`;
    }
    MycoZentao.formatSize = formatSize;
    function readBase64(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
            reader.onerror = () => reject(new Error(`「${file.name}」读取失败`));
            reader.readAsDataURL(file);
        });
    }
    MycoZentao.readBase64 = readBase64;
    function readText(key) {
        try {
            return window.localStorage.getItem(key) ?? '';
        }
        catch {
            return '';
        }
    }
    MycoZentao.readText = readText;
    function saveText(key, value) {
        try {
            window.localStorage.setItem(key, value);
        }
        catch {
            /* 存不下时只在本次有效 */
        }
    }
    MycoZentao.saveText = saveText;
    async function copyText(text) {
        try {
            await navigator.clipboard.writeText(text);
            return true;
        }
        catch {
            return false;
        }
    }
    MycoZentao.copyText = copyText;
    let toastTimer = 0;
    /** 直接挂在 body 上：新建对话后面板已经不在了，提示还要能看到。 */
    function toast(text) {
        document.getElementById('mz-toast')?.remove();
        const box = document.createElement('div');
        box.id = 'mz-toast';
        box.className = 'mz-theme mz-toast';
        box.setAttribute('role', 'status');
        // 放进顶层，不会被弹窗挡住
        box.setAttribute('popover', 'manual');
        box.textContent = text;
        document.body.append(box);
        box.showPopover();
        window.clearTimeout(toastTimer);
        toastTimer = window.setTimeout(() => box.remove(), 5000);
    }
    MycoZentao.toast = toast;
})(MycoZentao || (MycoZentao = {}));
/** 一个搜索框的历史，只存在本机。输入框由组件画，什么时候记、列哪几条在这里定。 */
var MycoZentao;
(function (MycoZentao) {
    /** 停下输入这么久，就当作看过结果了 */
    const LOOKED_MS = 1000;
    class SearchHistory {
        key;
        text;
        open = false;
        /** 用方向键选到第几条，-1 表示还在输入框里 */
        active = -1;
        list;
        /** 正在输入，只列对得上的；点开的列出全部 */
        filtering = false;
        /** 框里的内容是输入的，还没记下 */
        typed = false;
        /** 上一次改内容的时间 */
        typedAt = 0;
        /** key 决定存在哪一份，text 是框里的内容。 */
        constructor(key, text) {
            this.key = key;
            this.text = text;
            this.list = MycoZentao.readSearches({ getItem: MycoZentao.readText }, key);
        }
        get shown() {
            if (!this.open)
                return [];
            return this.filtering ? MycoZentao.matchSearches(this.list, this.text) : this.list;
        }
        save(list) {
            this.list = list;
            MycoZentao.saveText(this.key, JSON.stringify(list));
        }
        show(open) {
            this.open = open;
            this.active = -1;
        }
        /** 要换成 next 了：看过结果的原内容也算用过。接着往下补的、拿半截词找历史的不算，免得留下一堆残词。 */
        leave(next) {
            const looked = this.typed && Date.now() - this.typedAt >= LOOKED_MS;
            if (looked && !MycoZentao.hasWords(next, this.text))
                this.save(MycoZentao.addSearch(this.list, this.text));
        }
        /** 点开或按方向键时列出全部；刚输入完、正列着对得上的就不换 */
        expand() {
            if (this.shown.length && Date.now() - this.typedAt < LOOKED_MS)
                return;
            this.filtering = false;
            this.show(true);
        }
        collapse() {
            this.show(false);
        }
        input(now) {
            this.leave(now);
            this.typed = true;
            this.typedAt = Date.now();
            this.filtering = true;
            this.show(true);
            this.text = now;
        }
        /** 按了回车或离开输入框。没输入过就不记，免得刚删掉的又回来。 */
        commit() {
            this.show(false);
            if (this.typed)
                this.save(MycoZentao.addSearch(this.list, this.text));
            this.typed = false;
        }
        pick(value) {
            this.leave(value);
            this.typed = false;
            this.show(false);
            this.save(MycoZentao.addSearch(this.list, value));
            this.text = value;
        }
        remove(value) {
            this.save(this.list.filter(item => item !== value));
            this.active = -1;
        }
        /** 上下移动，移出两头回到输入框 */
        move(step) {
            const { length } = this.shown;
            if (!length)
                return this.expand();
            const size = length + 1;
            this.active = ((this.active + 1 + step + size) % size) - 1;
        }
    }
    MycoZentao.SearchHistory = SearchHistory;
})(MycoZentao || (MycoZentao = {}));
/** 面板样式。颜色只用 dsh 的主题变量，跟着深浅色一起变。 */
var MycoZentao;
(function (MycoZentao) {
    const CSS = `
.mz-theme {
  --mz-text: var(--dsw-alias-label-primary);
  --mz-text-2: var(--dsw-alias-label-secondary);
  --mz-text-3: var(--dsw-alias-label-tertiary);
  --mz-text-off: var(--dsw-alias-label-dimmed, var(--dsw-alias-label-tertiary));
  --mz-accent: var(--dsw-alias-state-business-primary);
  /* 和 dsh 的发送按钮同色，深色主题下白字才看得清 */
  --mz-button: var(--dsw-alias-brand-primary-new-colorprimary-new-color, var(--mz-accent));
  --mz-accent-bg: color-mix(in srgb, var(--mz-accent) 8%, transparent);
  --mz-error: var(--dsw-alias-state-error-primary);
  --mz-warn: var(--dsw-alias-state-warn-primary);
  --mz-ok: var(--dsw-alias-state-success-primary);
  --mz-bg: var(--dsw-alias-bg-base);
  --mz-raised: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-base));
  --mz-hover: var(--dsw-alias-interactive-bg-hover);
  --mz-line: var(--dsw-alias-border-l3);
  --mz-line-2: var(--dsw-alias-border-l2);
  color: var(--mz-text);
  font-size: 13px;
  line-height: 1.5;
}
.mz-theme *, .mz-theme *::before { box-sizing: border-box; }
.mz-theme button, .mz-theme input, .mz-theme textarea { font-family: inherit; letter-spacing: inherit; }
.mz-theme :is(button, a, [tabindex]):focus-visible { outline: 2px solid var(--mz-accent); outline-offset: 1px; }
.mz-theme p, .mz-theme h2, .mz-theme h3 { margin: 0; }

.mz-page { display: flex; flex-direction: column; height: 100%; min-height: 0; overflow: auto; background: var(--mz-bg); }
.mz-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 12px 20px 0; }
/* 头部固定一行：迭代和产品的名称再长也只占这么宽，窗口窄时先缩它们，全名在悬停提示和下拉里看 */
.mz-top { flex-wrap: nowrap; }
.mz-top > * { flex: none; }
.mz-title { margin-right: 4px; font-size: 16px; font-weight: 600; }
.mz-top .mz-execution { flex: 0 1 auto; min-width: 120px; max-width: 360px; }
.mz-top .mz-products { flex: 0 1 auto; min-width: 110px; max-width: 240px; }
.mz-account { margin-left: auto; max-width: 140px; overflow: hidden; color: var(--mz-text-3); text-overflow: ellipsis; white-space: nowrap; }

.mz-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 5px; min-height: 28px; padding: 0 10px;
  border: 1px solid var(--mz-line); border-radius: 6px; background: none; color: var(--mz-text-2);
  font-size: 13px; text-decoration: none; white-space: nowrap; cursor: pointer;
}
.mz-btn:hover:not(:disabled) { background: var(--mz-hover); }
.mz-btn:disabled { opacity: .5; cursor: default; }
.mz-btn.accent { border-color: var(--mz-accent); color: var(--mz-accent); }
.mz-btn.primary { border-color: transparent; background: var(--mz-button); color: #fff; }
.mz-btn.primary:hover:not(:disabled) { background: color-mix(in srgb, var(--mz-button) 88%, #000); }
.mz-btn.push { margin-left: auto; }
.mz-btn.icon { width: 30px; padding: 0; }
.mz-icon-btn {
  display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 24px; padding: 0; border: 0;
  border-radius: 6px; background: none; color: var(--mz-text-3); cursor: pointer;
}
.mz-icon-btn:hover:not(:disabled) { background: var(--mz-hover); color: var(--mz-accent); }
.mz-icon-btn:disabled { color: var(--mz-accent); cursor: default; }
.mz-link {
  display: inline-flex; align-items: center; justify-content: center; gap: 4px; padding: 2px 0; border: 0;
  background: none; color: var(--mz-accent); font-size: 13px; cursor: pointer;
}
/* 按钮按文字基线对齐时，图标仍然居中 */
.mz-icon { display: block; flex: none; align-self: center; }
.mz-icon.spin { animation: mz-spin .9s linear infinite; }
@keyframes mz-spin { to { transform: rotate(360deg); } }
.mz-link:disabled { color: var(--mz-text-off); cursor: default; }
.mz-link.danger { color: var(--mz-error); }

.mz-input {
  width: 100%; min-width: 0; min-height: 32px; padding: 4px 9px; border: 1px solid var(--mz-line); border-radius: 6px;
  outline: none; background: var(--mz-bg); color: var(--mz-text); font-size: 13px;
}
.mz-input:focus { border-color: var(--mz-accent); }
.mz-input::placeholder { color: var(--mz-text-3); }
textarea.mz-input { padding: 7px 9px; line-height: 1.6; resize: vertical; }
.mz-search { position: relative; flex: 1 1 150px; max-width: 200px; }
.mz-search .mz-input { min-height: 28px; height: 28px; }
/* 可以比输入框宽，长的关键字也能看全；盖在列表和分隔线上面 */
.mz-search-menu {
  position: absolute; z-index: 10; top: calc(100% + 4px); left: 0; width: max-content; min-width: 100%; max-width: 260px;
  padding: 3px; border: 1px solid var(--mz-line-2); border-radius: 8px; background: var(--mz-raised);
  box-shadow: 0 8px 28px rgb(0 0 0 / .18); font-size: 12px;
}
.mz-search-option { display: flex; align-items: center; gap: 4px; height: 24px; padding: 0 2px 0 6px; border-radius: 5px; cursor: pointer; }
.mz-search-option:is(:hover, .active) { background: var(--mz-hover); }
.mz-search-option span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: pre; }
.mz-search-option button {
  display: inline-flex; flex: none; padding: 3px; border: 0; border-radius: 4px; background: none; color: var(--mz-text-3);
  cursor: pointer;
}
.mz-search-option button:hover { color: var(--mz-error); }
.mz-check { display: inline-flex; align-items: center; gap: 6px; color: var(--mz-text-2); cursor: pointer; }
.mz-theme input[type=checkbox] { flex: none; width: 14px; height: 14px; margin: 0; accent-color: var(--mz-accent); cursor: pointer; }

.mz-note { color: var(--mz-text-3); font-size: 12px; }
.mz-warn { color: var(--mz-warn); font-size: 12px; }
.mz-error { color: var(--mz-error); }
.mz-page > .mz-error, .mz-head > .mz-error, .mz-scroll > :is(.mz-note, .mz-empty, .mz-more) { margin: 12px 20px 0; }
.mz-page > .mz-error { display: flex; align-items: center; gap: 12px; }
.mz-empty { color: var(--mz-text-3); }
.mz-page > .mz-empty { margin: 20px; }

.mz-body {
  display: grid; grid-template-columns: minmax(0, 1fr); flex: 1; min-height: 0; margin-top: 12px;
  border-top: 1px solid var(--mz-line-2);
}
.mz-body.split { grid-template-columns: var(--mz-list-width) 1px minmax(0, 1fr); }
.mz-list { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
/* 标签和筛选行不跟着列表滚动 */
.mz-head { flex: none; padding-bottom: 12px; border-bottom: 1px solid var(--mz-line-2); }
.mz-scroll { flex: 1; min-height: 0; padding-bottom: 24px; overflow: auto; }
.mz-resizer { position: relative; z-index: 3; background: var(--mz-line-2); cursor: col-resize; touch-action: none; user-select: none; }
/* 线只有 1px，往详情一侧加宽可拖的范围，不压住列表的滚动条 */
.mz-resizer::before { content: ''; position: absolute; inset: 0 -6px 0 -1px; }
.mz-resizer:is(:hover, :active) { background: var(--mz-accent); box-shadow: 1px 0 0 var(--mz-accent); }
.mz-side { display: grid; min-width: 0; min-height: 0; }
.mz-side[hidden] { display: none; }
.mz-tabs { display: inline-flex; margin-right: 8px; }
.mz-tabs button {
  padding: 4px 12px; border: 0; border-bottom: 2px solid transparent; background: none; color: var(--mz-text-2);
  font-size: 14px; cursor: pointer;
}
.mz-tabs button[aria-selected=true] { border-bottom-color: var(--mz-accent); color: var(--mz-text); font-weight: 600; }
.mz-more { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; color: var(--mz-text-3); }

/* 上面是标题和状态，下面是指派人、截止日期和操作 */
.mz-cards { display: grid; gap: 8px; margin: 12px 20px 0; container-type: inline-size; }
.mz-item {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 6px 16px; align-items: start; padding: 10px 12px;
  border: 1px solid var(--mz-line); border-radius: 8px; background: none; color: var(--mz-text); cursor: pointer;
  user-select: none;
}
.mz-item:hover, .mz-item.on { border-color: var(--mz-accent); }
/* 选中的卡片边框本来就是主色，键盘焦点要另外画一圈 */
.mz-item:has(.mz-item-title:focus-visible) { outline: 2px solid var(--mz-accent); outline-offset: 1px; }
.mz-item.on { background: var(--mz-accent-bg); }
/* 子任务按层级缩进，左边一条竖线表示挂在上面的父任务下 */
.mz-item.child { position: relative; margin-left: calc(var(--mz-depth) * 20px); }
.mz-item.child::before {
  content: ''; position: absolute; top: -9px; bottom: -1px; left: -12px; width: 2px; background: var(--mz-line);
}
.mz-item .mz-item-title {
  grid-column: 1; padding: 0; border: 0; background: none; color: inherit; font-size: 14px; line-height: inherit;
  text-align: left; overflow-wrap: anywhere; cursor: inherit;
}
.mz-item .mz-item-title:focus-visible { outline: none; }
.mz-item-id { margin-right: 6px; color: var(--mz-accent); font-size: 13px; }
.mz-item-foot {
  grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 6px 12px;
}
/* 图标四周有留白，往外挪一点，和上面的文字对齐，也不把卡片撑高 */
.mz-item-tools { margin: -3px -6px -4px 0; }
.mz-item-actions { display: flex; gap: 2px; }
.mz-item-state, .mz-item-due {
  display: flex; gap: 10px; justify-content: flex-end; font-size: 12px; white-space: nowrap;
}
.mz-item-state { color: var(--mz-text-2); line-height: 21px; }
.mz-item-due { color: var(--mz-text-3); }
/* 放不下时日期和操作换到下一行，不把人名挤断 */
.mz-item-meta {
  display: flex; flex: 1 1 130px; flex-wrap: wrap; gap: 2px 12px; min-width: 0; color: var(--mz-text-3); font-size: 12px;
}
/* 打开详情后列表变窄：标题占满整行，状态和截止日期在第二行，指派人和操作在第三行 */
@container (max-width: 420px) {
  /* 三列让两行各分各的宽度，截止日期再长也不挤指派人 */
  .mz-item { grid-template-columns: auto minmax(0, 1fr) auto; }
  .mz-item .mz-item-title { grid-column: 1 / -1; }
  .mz-item-foot { display: contents; }
  .mz-item-state { grid-area: 2 / 1; justify-content: flex-start; }
  .mz-item-due { grid-area: 2 / 2 / auto / span 2; line-height: 21px; }
  .mz-item-meta { grid-area: 3 / 1 / auto / span 2; }
  .mz-item-tools { grid-area: 3 / 3; align-self: end; justify-self: end; }
}
.mz-status::before {
  content: ''; display: inline-block; width: 7px; height: 7px; margin-right: 6px; border-radius: 50%;
  background: var(--mz-text-off); vertical-align: 1px;
}
.mz-status.going::before { background: var(--mz-accent); }
.mz-status.hold::before { background: var(--mz-warn); }
.mz-status.done::before { background: var(--mz-ok); }
.mz-pri { color: var(--mz-text-3); }
.mz-pri.p1 { color: var(--mz-error); font-weight: 600; }
.mz-pri.p2 { color: var(--mz-warn); font-weight: 600; }
.mz-tag {
  display: inline-block; margin-right: 6px; padding: 0 6px; border: 1px solid var(--mz-line); border-radius: 4px;
  color: var(--mz-text-3); font-size: 12px; font-weight: 400; line-height: 18px; vertical-align: 1px;
}
.mz-tag.parent { border-color: var(--mz-accent); color: var(--mz-accent); }
.mz-tag.mismatch { border-color: var(--mz-warn); color: var(--mz-warn); font-weight: 600; }
.mz-tag.over { border-color: var(--mz-error); background: var(--mz-error); color: #fff; font-weight: 600; }
.mz-overdue { color: var(--mz-error); }

.mz-detail { min-width: 0; padding: 16px 24px 32px; overflow: auto; }
.mz-detail-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.mz-detail h2 { margin: 2px 0 14px; font-size: 18px; font-weight: 600; line-height: 1.45; overflow-wrap: anywhere; }
.mz-detail h3 { margin: 24px 0 8px; font-size: 14px; font-weight: 600; }
.mz-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.mz-actions ~ :is(.mz-note, .mz-warn) { margin-top: 8px; }
.mz-note > .mz-link { margin-left: 8px; font-size: 12px; }
.mz-link.push { margin-left: auto; }
.mz-fields {
  display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 8px 16px; margin: 18px 0 8px;
}
.mz-fields dt { color: var(--mz-text-3); }
.mz-fields dd { margin: 0; overflow-wrap: anywhere; }
.mz-rich { display: grid; gap: 8px; }
.mz-text { line-height: 1.7; white-space: pre-wrap; overflow-wrap: anywhere; }
.mz-task {
  display: flex; gap: 12px; width: 100%; padding: 8px 10px; border: 0; border-radius: 8px; background: none;
  color: var(--mz-text-2); font-size: 13px; text-align: left; cursor: pointer;
}
.mz-task:hover { background: var(--mz-hover); }
.mz-task > span { flex: none; }
.mz-task > .mz-task-title { flex: 1; min-width: 0; color: var(--mz-text); overflow-wrap: anywhere; }
.mz-action { margin-bottom: 14px; }
.mz-images { display: flex; flex-wrap: wrap; gap: 8px; }
.mz-attachments + .mz-images { margin-top: 8px; }
.mz-image {
  display: grid; place-items: center; width: 160px; height: 100px; padding: 0; overflow: hidden;
  border: 1px solid var(--mz-line); border-radius: 8px; background: var(--mz-hover); color: var(--mz-text-3);
  font-size: 12px; cursor: zoom-in;
}
.mz-image:disabled { cursor: default; }
.mz-image img { width: 100%; height: 100%; object-fit: cover; }
.mz-preview { max-width: none; max-height: none; padding: 0; border: 0; background: none; outline: none; cursor: zoom-out; }
.mz-preview img { display: block; max-width: 92vw; max-height: 90vh; border-radius: 8px; background: var(--mz-bg); }
.mz-attachments { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.mz-attachments li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 12px; }
.mz-attachments li > span:first-child { min-width: 0; overflow-wrap: anywhere; }
.mz-attachments p { flex-basis: 100%; }

.mz-login { display: grid; gap: 14px; width: min(380px, calc(100% - 32px)); margin: 12vh auto 0; }
.mz-login h2 { font-size: 20px; font-weight: 600; }

/* 弹窗用原生 dialog，由浏览器管焦点和遮罩 */
dialog.mz-theme::backdrop { background: var(--dsw-alias-bg-mask-1, rgb(0 0 0 / .45)); }
.mz-dialog {
  width: min(520px, calc(100vw - 32px)); max-height: calc(100vh - 48px); padding: 20px 24px; overflow: auto;
  border: 1px solid var(--mz-line-2); border-radius: 12px; background: var(--mz-raised);
  box-shadow: 0 12px 40px rgb(0 0 0 / .2);
}
.mz-dialog.wide { width: min(820px, calc(100vw - 32px)); }
.mz-dialog form { display: grid; gap: 14px; min-width: 0; }
.mz-dialog h2 { font-size: 16px; font-weight: 600; }
.mz-dialog-sub { color: var(--mz-text-2); overflow-wrap: anywhere; }
.mz-dialog-foot { display: flex; justify-content: flex-end; gap: 8px; margin-top: 4px; }
.mz-dialog-foot .mz-btn { min-width: 72px; min-height: 32px; }
.mz-field { display: grid; align-content: start; gap: 6px; min-width: 0; color: var(--mz-text-2); }
.mz-field-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.mz-required::after { content: ' *'; color: var(--mz-error); }
.mz-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 12px; }

.mz-select { min-width: 0; }
.mz-select-trigger {
  display: flex; align-items: center; gap: 8px; width: 100%; min-height: 32px; padding: 4px 9px;
  border: 1px solid var(--mz-line); border-radius: 6px; background: var(--mz-bg); color: var(--mz-text);
  font-size: 13px; text-align: left; cursor: pointer;
}
.mz-select.small .mz-select-trigger, .mz-bar .mz-select-trigger { min-height: 28px; padding-block: 2px; }
.mz-select-trigger:hover:enabled, .mz-select-trigger[aria-expanded=true] { border-color: var(--mz-accent); }
.mz-select-trigger:disabled { opacity: .5; cursor: default; }
.mz-select-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mz-select-label.empty, .mz-select-suffix { color: var(--mz-text-3); }
.mz-select-suffix { flex: none; max-width: 45%; overflow: hidden; font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.mz-select-caret { flex: none; width: 7px; height: 7px; margin: -3px 2px 0; border: solid var(--mz-text-3); border-width: 0 1.5px 1.5px 0; transform: rotate(45deg); }
.mz-menu {
  position: fixed; inset: auto; margin: 0; padding: 4px; overflow: auto; border: 1px solid var(--mz-line-2);
  border-radius: 8px; background: var(--mz-raised); box-shadow: 0 8px 28px rgb(0 0 0 / .18);
}
.mz-menu .mz-input { margin-bottom: 4px; }
.mz-option {
  display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 6px; cursor: pointer; user-select: none;
}
.mz-option.active, label.mz-option:hover { background: var(--mz-hover); }
.mz-option[aria-selected=true] { color: var(--mz-accent); }
.mz-menu .mz-note { padding: 6px 8px; }
.mz-menu-actions { display: flex; gap: 12px; margin-bottom: 2px; padding: 0 8px 4px; border-bottom: 1px solid var(--mz-line-2); }

.mz-new-task { display: grid; gap: 10px; min-width: 0; padding: 12px; border: 1px solid var(--mz-line-2); border-radius: 8px; }
.mz-new-head { display: flex; align-items: center; gap: 8px; }
.mz-new-head > .mz-input { flex: 1; }
.mz-new-fields { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.3fr) 96px 140px 140px; gap: 8px; }
.mz-left { justify-self: start; }
.mz-efforts { width: 100%; border-collapse: collapse; }
.mz-efforts :is(th, td) { padding: 6px 8px; border-bottom: 1px solid var(--mz-line-2); text-align: left; white-space: nowrap; }
.mz-efforts th { color: var(--mz-text-3); font-weight: 500; }
.mz-efforts .mz-effort-work { width: 100%; white-space: pre-line; overflow-wrap: anywhere; }
.mz-row { display: grid; grid-template-columns: 150px minmax(0, 1fr) 100px 100px 40px; gap: 8px; align-items: start; }
.mz-row .mz-link { min-height: 32px; }
/* 日报常有好几点，随内容增高 */
.mz-row textarea.mz-input { max-height: 240px; padding-block: 4px; field-sizing: content; line-height: 22px; }
.mz-rows { display: grid; gap: 8px; }
.mz-files { display: grid; gap: 4px; min-width: 0; margin: 0; padding: 0; list-style: none; }
.mz-files > * { display: flex; align-items: center; gap: 8px; min-width: 0; }
.mz-files li > span:first-child { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mz-presets { display: flex; flex-wrap: wrap; gap: 6px; }
.mz-presets button { min-width: 0; padding: 4px 8px; border: 0; background: none; color: var(--mz-text-2); font-size: 12px; cursor: pointer; }
.mz-preset { display: inline-flex; max-width: 100%; border-radius: 6px; background: var(--mz-hover); }
.mz-preset button:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mz-presets > button { color: var(--mz-accent); }

.mz-polish { display: grid; gap: 8px; min-width: 0; color: var(--mz-text-2); }
.mz-polish-row { display: grid; gap: 6px; min-width: 0; padding: 8px 10px; border: 1px solid var(--mz-line-2); border-radius: 6px; }
.mz-polish-text { max-height: 220px; overflow: auto; color: var(--mz-text); line-height: 1.7; white-space: pre-wrap; overflow-wrap: anywhere; }
.mz-polish-text.old { opacity: .5; }
/* 底色让增减的空格也看得见 */
.mz-polish-text del { background: color-mix(in srgb, var(--mz-error) 12%, transparent); color: var(--mz-error); }
.mz-polish-text ins { background: color-mix(in srgb, var(--mz-ok) 16%, transparent); color: var(--mz-ok); font-weight: 600; text-decoration: none; }
.mz-polish-asked { margin: 4px 0 0; padding-left: 18px; }

.mz-summary { display: grid; gap: 10px; max-width: 960px; margin: 12px 20px 0; }
.mz-date { width: auto; min-height: 28px; height: 28px; }
.mz-summary-text { min-height: 220px; padding: 12px 14px; field-sizing: content; font-size: 14px; line-height: 1.8; }
.mz-summary-text:read-only { opacity: .6; }
.mz-basis summary { color: var(--mz-text-2); cursor: pointer; }
.mz-basis-task { margin-top: 10px; overflow-wrap: anywhere; }
.mz-basis-log { display: grid; grid-template-columns: 110px minmax(0, 1fr); gap: 8px; margin-top: 4px; color: var(--mz-text-2); white-space: pre-line; }

.mz-toast {
  position: fixed; inset: 88px auto auto 50%; max-width: min(560px, 90vw); margin: 0; padding: 10px 16px;
  border: 1px solid var(--mz-line-2); border-radius: 8px; background: var(--mz-raised);
  box-shadow: 0 8px 28px rgb(0 0 0 / .2); overflow-wrap: anywhere; transform: translateX(-50%);
}

/* 窄窗口改为上下排列，整页滚动 */
@media (max-width: 1080px) {
  .mz-body.split { grid-template-columns: minmax(0, 1fr); flex: none; }
  .mz-body.split .mz-list { max-height: 45vh; }
  .mz-resizer { display: none; }
  .mz-side { border-top: 1px solid var(--mz-line-2); }
}
@media (max-width: 760px) {
  /* 一行放不下两个选择框，把它们放到第二行平分 */
  .mz-top { flex-wrap: wrap; row-gap: 4px; }
  .mz-top::after { content: ''; order: 1; flex-basis: 100%; }
  .mz-top :is(.mz-execution, .mz-products) { order: 2; flex: 1 1 0; max-width: none; }
  .mz-new-fields { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
`;
    function installStyles() {
        const id = 'myco-zentao-css';
        const style = document.getElementById(id) ?? document.createElement('style');
        style.id = id;
        style.textContent = CSS;
        document.head.append(style);
    }
    MycoZentao.installStyles = installStyles;
})(MycoZentao || (MycoZentao = {}));
/** 与 dsh 对接：读工作区和模型，把条目带进一个新对话。 */
var MycoZentao;
(function (MycoZentao) {
    let context;
    function useContext(ctx) {
        context = ctx;
    }
    MycoZentao.useContext = useContext;
    /** 这些服务只有新建对话用得到，所以不声明为依赖，用到时再取。 */
    function service(name) {
        try {
            return context?.get?.(name, false);
        }
        catch {
            return undefined;
        }
    }
    const modelKey = (provider, model) => (provider && model ? `${provider}\n${model}` : '');
    /** 当前正在看的会话。 */
    function currentSession() {
        const list = service('sessions')?.list?.getSnapshot?.();
        const rows = Object.entries(list?.byId ?? {});
        return rows.find(([, row]) => row?.retainedBy?.mainView > 0)?.[0] ?? '';
    }
    /** remote.* 的结果是 { ok, value | error }。 */
    async function remoteValue(call) {
        const result = await call;
        if (result?.ok)
            return result.value;
        throw new Error(String(result?.error?.message || result?.error?.code || '当前 dsh 没有提供这个功能'));
    }
    async function readChatContext() {
        const session = currentSession();
        const items = service('workspaces')?.list?.getSnapshot?.()?.items ?? [];
        const workspaces = items.map(item => ({
            id: String(item.workspaceId),
            title: String(item.title || item.path || item.workspaceId),
            path: String(item.path ?? '')
        }));
        const own = items.find(item => session && item.sessionIds?.includes(session));
        let modelError = '';
        const [catalog, current] = await Promise.all([
            remoteValue(service('remote.models')?.catalog?.()).catch(err => {
                modelError = MycoZentao.messageOf(err);
            }),
            // 默认沿用当前会话的模型；读不到就用全局默认
            Promise.resolve(session && service('modelDirectories')?.directoryFor?.(session)?.load?.())
                .then((state) => state?.current)
                .catch(() => undefined)
        ]);
        const models = (catalog?.groups ?? []).flatMap((group) => (group.models ?? []).map((model) => ({
            key: modelKey(group.id, model.id),
            provider: String(group.id),
            providerName: String(group.name || group.id),
            model: String(model.id),
            name: String(model.name || model.id),
            efforts: (model.reasoning?.efforts ?? []).map((item) => ({
                id: String(item.id),
                name: String(item.name || item.id)
            })),
            defaultEffort: String(model.reasoning?.defaultEffort ?? '')
        })));
        const keyOf = (choice) => modelKey(choice?.provider, choice?.model);
        const model = models.find(item => item.key === keyOf(current)) ??
            models.find(item => item.key === keyOf(catalog?.default)) ??
            models[0];
        const effort = model && model.key === keyOf(current) ? current.reasoningEffort : '';
        return {
            workspaces,
            workspaceId: String(own?.workspaceId ?? workspaces[0]?.id ?? ''),
            modelKey: model?.key ?? '',
            effort: effort || model?.defaultEffort || '',
            models,
            modelError
        };
    }
    MycoZentao.readChatContext = readChatContext;
    /** 跟随当前会话的模型，没有打开会话时用 dsh 的默认模型。 */
    async function readAiModel() {
        const { models, modelKey: key } = await readChatContext();
        const found = models.find(item => item.key === key);
        if (!found)
            return { provider: '', model: '', label: 'dsh 的默认模型' };
        return { provider: found.provider, model: found.model, label: `${found.name}（${found.providerName}）` };
    }
    MycoZentao.readAiModel = readAiModel;
    /**
     * 打开一个新对话并填好草稿，不发送。返回没能做到的事，逐条告诉用户：
     * 对话已经打开，这些失败不该让人以为整个操作没成功，也不能悄悄略过。
     */
    async function startChat(input) {
        const navigation = service('uiWorkspace');
        const sessions = service('sessions');
        const conversation = service('conversation');
        if (!navigation?.openWorkspace || !sessions?.binding || !conversation?.input)
            throw new Error('当前 dsh 版本不支持从这里新建对话');
        let sessionId = '';
        let composer;
        await navigation.openWorkspace(input.workspaceId, (id) => {
            composer = conversation.input.for(sessions.scope(id));
            if (input.text) {
                // 会复用这个工作区里还没发送的空白对话，上次带进来的截图要先去掉
                for (const attachment of composer.state.getSnapshot().attachmentIds)
                    composer.removeAttachment(attachment);
                const result = conversation.input.requestDraftInitialization(sessions.binding(id), {
                    prompt: input.text,
                    whenDraftExists: 'replace'
                });
                if (result === 'blocked')
                    throw new Error('这个工作区的新对话正在发送内容，请稍后再试');
            }
            sessionId = id;
        });
        if (!sessionId)
            throw new Error('打开期间切换到了别的页面，没有新建对话');
        const problems = [];
        const attempt = async (what, job) => {
            try {
                await job();
            }
            catch (err) {
                problems.push(`${what}：${MycoZentao.messageOf(err)}`);
            }
        };
        if (input.model) {
            const { provider, model } = input.model;
            const effort = input.effort ? { reasoningEffort: input.effort } : {};
            await attempt('模型没有设置成功', () => remoteValue(service('remote.session')?.selectModel?.({ sessionId, provider, model, ...effort })));
        }
        // 复用的空白对话可能还留着上次的计划模式，没勾选时也要关掉。重复执行没有副作用。
        await attempt(input.plan ? '计划模式没有开启' : '计划模式没有关闭', async () => {
            const value = await remoteValue(service('remote.commands')?.execute?.(sessionId, input.plan ? '/plan' : '/plan off', []));
            // 没有这个命令时，本来就不会处在计划模式
            if (!value && input.plan)
                throw new Error('没有 /plan 命令');
            if (value?.result?.kind === 'error')
                throw new Error(String(value.result.text || '命令被拒绝'));
        });
        if (input.files.length)
            await attempt('截图没有带上', () => {
                const drafts = conversation.createDrafts(sessionId, input.files, true);
                if (composer.addAttachments(drafts.map((draft) => draft.id)))
                    return;
                conversation.releaseDraftAttachments(drafts);
                throw new Error('输入框暂时不能添加附件');
            });
        return problems;
    }
    MycoZentao.startChat = startChat;
})(MycoZentao || (MycoZentao = {}));
/**
 * 「总结」：先读日报，再让模型归纳成周报。放在组件外面，切到对话里也不打断正在生成的。
 * 结果按账号和周期存在浏览器里，只在这里修改，不写回禅道。
 */
var MycoZentao;
(function (MycoZentao) {
    class WeeklyStore {
        host;
        period = 'this';
        custom = MycoZentao.weekRange(MycoZentao.todayKey());
        draft = null;
        /** 正在做哪一步 */
        step = '';
        error = '';
        /** 浏览器存不下，切走就没了 */
        unsaved = false;
        /** 归纳用的模型，读到之前为空 */
        model = null;
        today = MycoZentao.todayKey();
        /** draft 是哪个账号、哪段时间的 */
        shown = '';
        controller;
        constructor(host) {
            this.host = host;
        }
        get range() {
            return this.period === 'custom' ? this.custom : MycoZentao.weekRange(this.today, this.period === 'last' ? -1 : 0);
        }
        get key() {
            return `${this.range.from}~${this.range.to}`;
        }
        /** 页面会开着过夜甚至过周末，每次回来都重新看今天是哪天，再换成对应的草稿。 */
        sync() {
            if (!this.step)
                this.today = MycoZentao.todayKey();
            const shown = `${this.host.owner()} ${this.key}`;
            if (shown !== this.shown) {
                this.shown = shown;
                this.draft = MycoZentao.readDraft({ getItem: MycoZentao.readText }, this.host.owner(), this.key);
                this.error = '';
                this.unsaved = false;
            }
            this.host.changed();
        }
        async readModel() {
            const model = await MycoZentao.readAiModel();
            // 正在归纳的仍然用原来那个
            if (this.step)
                return;
            this.model = model;
            this.host.changed();
        }
        setPeriod(period) {
            this.period = period;
            this.sync();
        }
        setCustom(patch) {
            this.custom = { ...this.custom, ...patch };
            this.sync();
        }
        setText(text) {
            if (this.draft)
                this.keep({ ...this.draft, text });
            this.host.changed();
        }
        keep(next) {
            this.draft = next;
            const storage = {
                getItem: MycoZentao.readText,
                // 存不下时要能知道，不能用吞掉错误的 saveText
                setItem: (key, value) => window.localStorage.setItem(key, value)
            };
            this.unsaved = !MycoZentao.saveDraft(storage, this.host.owner(), this.key, next);
        }
        async generate() {
            if (this.step)
                return;
            const current = new AbortController();
            const { signal } = current;
            this.controller = current;
            const { from, to } = this.range;
            const { provider = '', model = '' } = this.model ?? {};
            this.step = 'read';
            this.error = '';
            this.host.changed();
            try {
                const facts = await MycoZentao.request('weekly', { from, to }, { signal });
                if (signal.aborted)
                    return;
                if (!facts.tasks.length && !facts.bugs.length) {
                    this.error = ['这段时间没有你的日报，也没有解决 Bug', ...facts.warnings].join('。');
                    return;
                }
                this.step = 'write';
                this.host.changed();
                const payload = { from, to, provider, model };
                const result = await MycoZentao.request('weeklyWrite', payload, { signal });
                if (signal.aborted)
                    return;
                // 用户同意换成新归纳的，不是退回日报原文；改好的内容不能这样丢掉
                if (!result.written && this.draft?.written && this.draft.text.trim())
                    this.error = ['没有重新生成，保留了原来的内容', ...result.warnings].join('。');
                else
                    this.keep({ facts, ...result });
            }
            catch (err) {
                if (!signal.aborted)
                    this.error = this.host.fail(err);
            }
            finally {
                if (this.controller === current) {
                    this.step = '';
                    this.host.changed();
                }
            }
        }
        cancel() {
            this.controller?.abort();
            this.controller = undefined;
            this.step = '';
            this.host.changed();
        }
        /** 退出或换了账号：内存里的草稿也不能留。 */
        reset() {
            this.draft = null;
            this.shown = '';
            this.error = '';
            this.unsaved = false;
            this.cancel();
        }
    }
    MycoZentao.WeeklyStore = WeeklyStore;
})(MycoZentao || (MycoZentao = {}));
/**
 * 面板的状态和动作。放在组件外面：切到对话再回来时，页面组件会重新创建，
 * 而选中的条目、列表和正在下载的附件都要还在。
 */
var MycoZentao;
(function (MycoZentao) {
    /** 搜索框停下输入这么久才去查 Bug，免得每敲一个字就请求一次 */
    const TYPING_MS = 1000;
    /** 附件排队时，隔这么久问一次轮到没有 */
    const QUEUE_MS = 1000;
    /** 0.2 版把每个迭代选的产品存在浏览器里，现在由宿主保存 */
    const OLD_PRODUCTS_KEY = 'myco-zentao.products.v1';
    const emptyItems = () => ({ items: [], storyHours: {}, mismatches: {}, warnings: [], truncated: false });
    const emptyBugs = () => ({ items: [], total: 0, hasMore: false, truncated: false });
    /**
     * stale 表示内容还没取或已经过时，显示到这个标签时再取；
     * refresh 表示那时不用宿主的缓存，重新读禅道
     */
    const newList = () => ({ loading: false, error: '', stale: true, refresh: false });
    /** 取出 0.2 版为这个迭代存的产品选择，取过就删。没有或已经不适用时为 undefined。 */
    function takeOldProducts(executionId, products) {
        try {
            const saved = JSON.parse(MycoZentao.readText(OLD_PRODUCTS_KEY) || '{}');
            const ids = saved[executionId];
            if (!Array.isArray(ids))
                return undefined;
            delete saved[executionId];
            MycoZentao.saveText(OLD_PRODUCTS_KEY, JSON.stringify(saved));
            const known = products.map(item => item.id).filter(id => ids.includes(id));
            return known.length ? known : undefined;
        }
        catch {
            return undefined;
        }
    }
    MycoZentao.takeOldProducts = takeOldProducts;
    class PanelStore {
        ready = false;
        status = null;
        /** 会话失效的原因，有内容时显示登录表单 */
        loginHint = '';
        executionId = 0;
        products = [];
        productIds = [];
        loadingScope = false;
        /** 迭代和产品都取到了，可以取列表 */
        scopeReady = false;
        tab;
        /** 「总结」跨迭代和产品，和三个列表分开 */
        summary;
        /** 每个标签各自记住筛选，切换标签不丢 */
        filters;
        /** 每页条数，每个标签各选各的 */
        pageSizes;
        selected = null;
        detailError = '';
        loadingDetail = false;
        /** 在列表上点了「新建对话」、还在读内容的条目 */
        preparing = null;
        /** 附件的下载进展，按附件编号 */
        saves = new Map();
        weekly;
        listed = [];
        /** 正在看的迭代，信息在取到列表之前就有 */
        opened = null;
        startError = '';
        /** 只是下拉里的选项没读到，不影响正在看的迭代 */
        listedError = '';
        lists = { story: newList(), bug: newList(), task: newList() };
        items = { story: emptyItems(), task: emptyItems() };
        bugs = emptyBugs();
        found = null;
        shown;
        started = false;
        typing = 0;
        listener;
        nextScope = MycoZentao.latestOnly();
        nextList = { story: MycoZentao.latestOnly(), bug: MycoZentao.latestOnly(), task: MycoZentao.latestOnly() };
        nextDetail = MycoZentao.latestOnly();
        reading = new AbortController();
        /** 最近一次打开详情，读完或被取消时结束，不会抛错 */
        opening = Promise.resolve();
        preparation = new AbortController();
        constructor() {
            const view = MycoZentao.readView({ getItem: MycoZentao.readText });
            this.tab = view.tab;
            this.summary = view.summary;
            this.filters = view.filters;
            this.pageSizes = view.pageSizes;
            this.shown = this.firstPage();
            this.weekly = new MycoZentao.WeeklyStore({
                owner: () => `${this.status?.baseUrl}|${this.status?.account}`,
                fail: err => this.fail(err),
                changed: () => this.changed()
            });
        }
        /** 页面打开。第一次读取登录状态；再次打开时保留原有内容，后台重新读取。 */
        open(listener) {
            this.listener = listener;
            if (!this.started) {
                this.started = true;
                void this.init();
            }
            else if (this.ready && !this.needLogin) {
                void this.reloadDetail();
                if (this.startError)
                    void this.retryScope();
                else {
                    this.expire(MycoZentao.ZENTAO_KINDS);
                    void this.show(true);
                }
            }
            return () => {
                if (this.listener !== listener)
                    return;
                this.listener = undefined;
                // 弹窗不能出现在别的界面上
                this.cancelPrepare();
            };
        }
        changed() {
            this.listener?.();
        }
        set(patch) {
            Object.assign(this, patch);
            this.changed();
        }
        get needLogin() {
            return !this.status?.configured || Boolean(this.loginHint);
        }
        get executions() {
            const now = this.opened;
            if (!now || this.listed.some(item => item.id === now.id))
                return this.listed;
            // 列表里没有它，多半是刚在禅道关闭了。接着看不打断，但不能再标「进行中」
            return this.listed.length ? [{ ...now, status: '' }, ...this.listed] : [now];
        }
        get scopeError() {
            return this.startError || this.listedError;
        }
        /** 父子任务不在同一个需求下的，取到迭代的任务后才有 */
        get mismatches() {
            return this.items.task.mismatches;
        }
        get detail() {
            return this.found && this.complete(this.found);
        }
        complete(detail) {
            return MycoZentao.fixParents(detail, this.mismatches);
        }
        /** 当前标签的列表，三种条目用同一套展示。 */
        get list() {
            const { tab } = this;
            const { loading, error, stale } = this.lists[tab];
            const state = { loading, error, ready: !stale };
            if (tab === 'bug') {
                const { items, total, hasMore, truncated } = this.bugs;
                return { rows: MycoZentao.flatRows(items), total, hasMore, truncated, warnings: [], ...state };
            }
            const today = MycoZentao.todayKey();
            const matches = (item) => MycoZentao.matchItem(item, this.filters[tab], today);
            const { task, story } = this.items;
            const all = tab === 'story'
                ? // 需求接口不带消耗，任务取到后才有，用来标「超预算」
                    MycoZentao.flatRows(story.items.filter(matches).map(item => ({ ...item, ...task.storyHours[item.id] })))
                : // 子任务跟在父任务后面；父任务被筛掉时子任务照常显示
                    MycoZentao.nestTasks(task.items.filter(matches), task.items);
            const rows = all.slice(0, this.shown[tab]);
            const { truncated } = this.items[tab];
            const warnings = [...this.items[tab].warnings];
            if (tab === 'story' && task.truncated)
                warnings.push('迭代的任务没有取全，「超预算」可能有漏标');
            return { rows, total: all.length, hasMore: rows.length < all.length, truncated, warnings, ...state };
        }
        /** 会话失效时回到登录表单，其余错误交给调用处显示。 */
        fail(err) {
            const message = MycoZentao.messageOf(err);
            const code = err instanceof MycoZentao.RequestError ? err.code : '';
            if (code === 'SESSION_EXPIRED' || code === 'NOT_CONFIGURED')
                this.loginHint = message;
            return message;
        }
        reset() {
            this.nextScope();
            this.weekly.reset();
            this.listed = [];
            this.opened = null;
            this.startError = '';
            this.listedError = '';
            this.clearScope();
            this.clearDetail();
            this.set({ executionId: 0, loadingScope: false });
        }
        clearScope() {
            window.clearTimeout(this.typing);
            this.typing = 0;
            this.cancelPrepare();
            this.scopeReady = false;
            this.products = [];
            this.productIds = [];
            this.items = { story: emptyItems(), task: emptyItems() };
            this.bugs = emptyBugs();
            for (const kind of MycoZentao.ZENTAO_KINDS) {
                // 旧的请求回来后不能再写进来
                this.nextList[kind]();
                this.lists[kind] = newList();
            }
        }
        clearDetail() {
            this.nextDetail();
            this.reading.abort();
            this.found = null;
            this.set({ selected: null, detailError: '', loadingDetail: false });
        }
        async init() {
            try {
                this.status = await MycoZentao.request('status');
            }
            catch (err) {
                this.startError = MycoZentao.messageOf(err);
                // 服务没响应时留给用户重试，不能当成没登录
                this.started = false;
            }
            this.set({ ready: true });
            await this.show();
        }
        retryInit() {
            this.started = true;
            this.startError = '';
            this.set({ ready: false });
            void this.init();
        }
        async login(input) {
            const before = this.status;
            const status = await MycoZentao.request('login', input);
            this.reset();
            // 同一个账号重新登录时，下载还在继续
            if (status.account !== before?.account || status.baseUrl !== before.baseUrl)
                this.saves.clear();
            this.set({ status, loginHint: '' });
            void this.show();
        }
        async logout() {
            this.cancelPrepare();
            const status = await MycoZentao.request('logout');
            this.reset();
            this.saves.clear();
            window.localStorage.removeItem(MycoZentao.WEEKLY_KEY);
            this.set({ status, loginHint: '' });
        }
        /**
         * 取正在看的标签缺的内容，别的标签等切过去再取。
         * 禅道对同一个会话的请求是排队处理的，多取一样，用户等的那一样就晚一点。
         * keep 保持 Bug 已经展开的条数。
         */
        async show(keep = false) {
            if (this.summary || this.needLogin || this.loadingScope)
                return;
            if (!this.scopeReady)
                return this.startError ? undefined : this.start();
            const kind = this.tab;
            if (this.lists[kind].stale && !(await (kind === 'bug' ? this.loadBugs({ keep }) : this.loadItems(kind))))
                return;
            // 任务只用来给需求标「超预算」，等需求显示出来再补
            if (kind !== 'story' || this.tab !== 'story' || this.summary || !this.lists.task.stale)
                return;
            await this.loadItems('task', true);
        }
        /** 先进上次的迭代，下拉里的其他迭代随后再补；没有上次的就选列表里的第一个。 */
        async start() {
            const last = this.status?.lastExecutionId;
            if (!last)
                return this.selectFirst();
            await this.selectExecution(last, true);
            if (this.scopeReady && !this.listed.length)
                await this.updateExecutions();
        }
        async selectFirst() {
            const current = this.nextScope();
            this.startError = '';
            this.set({ executionId: 0, loadingScope: true });
            try {
                const rows = await this.fetchExecutions();
                if (!current())
                    return;
                this.loadingScope = false;
                const first = rows[0];
                if (first)
                    await this.selectExecution(first.id);
                // 一个能选的都没有
                else
                    this.reset();
            }
            catch (err) {
                if (!current())
                    return;
                this.startError = this.fail(err);
                this.set({ loadingScope: false });
            }
        }
        async fetchExecutions() {
            const session = this.status;
            const { executions } = await MycoZentao.request('executions');
            // 期间退出了登录或换了账号的不能用
            if (this.status === session) {
                this.listed = executions;
                this.listedError = '';
                this.changed();
            }
            return executions;
        }
        /** 打开迭代下拉时更新选项，宿主缓存 5 分钟。已经有选项时，没更新成不用提示。 */
        async updateExecutions() {
            const session = this.status;
            try {
                await this.fetchExecutions();
            }
            catch (err) {
                // 期间重新登录过的，旧会话的错误不能把新会话带回登录页
                if (this.status !== session)
                    return;
                const message = this.fail(err);
                if (!this.listed.length)
                    this.listedError = `迭代列表没有读到：${message}`;
                this.changed();
            }
        }
        /** remembered 表示不是刚从下拉里选的，它可能已经关闭或读不到了，这时改选第一个。 */
        async selectExecution(id, remembered = false) {
            const current = this.nextScope();
            if (this.executionId !== id) {
                // 旧迭代的内容不能留在新迭代下面
                this.clearScope();
                this.clearDetail();
            }
            this.startError = '';
            this.set({ executionId: id, loadingScope: true });
            try {
                const data = await MycoZentao.request('execution', { id });
                if (!current())
                    return;
                if (remembered && data.execution.status === 'closed')
                    return this.selectFirst();
                this.opened = data.execution;
                this.set({
                    products: data.products,
                    productIds: takeOldProducts(id, data.products) ?? data.selected,
                    loadingScope: false,
                    scopeReady: true
                });
                this.remember();
                await this.reloadLists();
            }
            catch (err) {
                if (!current())
                    return;
                if (remembered && (await this.isGone(id, err)))
                    return current() ? this.selectFirst() : undefined;
                if (!current())
                    return;
                this.startError = this.fail(err);
                this.set({ loadingScope: false });
            }
        }
        /**
         * 读不到的迭代是不是已经删掉或没有权限。禅道临时出错时错误码和没有权限一样，
         * 要看列表里还有没有它，不能因为一次出错就把用户换到别的迭代。
         */
        async isGone(id, err) {
            const code = err instanceof MycoZentao.RequestError ? err.code : '';
            if (code === 'NOT_FOUND')
                return true;
            if (code !== 'HTTP_ERROR' && code !== 'BAD_RESPONSE')
                return false;
            const rows = await this.fetchExecutions().catch(() => undefined);
            return Boolean(rows && !rows.some(item => item.id === id));
        }
        retryScope() {
            this.listedError = '';
            if (!this.startError)
                return this.updateExecutions();
            return this.executionId ? this.selectExecution(this.executionId, !this.scopeReady) : this.start();
        }
        /** 让宿主记住这次的迭代和产品。没记住只影响下次打开，不提示。 */
        remember() {
            const { executionId, productIds } = this;
            void MycoZentao.request('choose', { executionId, productIds }).catch(() => undefined);
        }
        expire(kinds, refresh = false) {
            for (const kind of kinds) {
                this.lists[kind].stale = true;
                if (refresh)
                    this.lists[kind].refresh = true;
            }
        }
        firstPage() {
            return { story: this.pageSizes.story, task: this.pageSizes.task };
        }
        /** 迭代或产品变了，三个列表都要重新取。 */
        reloadLists() {
            this.shown = this.firstPage();
            this.expire(MycoZentao.ZENTAO_KINDS);
            return this.show();
        }
        setProducts(ids) {
            this.set({ productIds: ids });
            this.remember();
            void this.reloadLists();
        }
        /** 「刷新」：重新读当前标签和打开的详情，不动别的标签。 */
        refreshList() {
            const kind = this.tab;
            if (kind !== 'bug')
                this.shown[kind] = this.pageSizes[kind];
            this.expire(kind === 'story' ? ['story', 'task'] : [kind], true);
            void this.reloadDetail();
            void this.show();
        }
        /** 取到并且还用得上时返回 true。 */
        async loadItems(kind, background = false) {
            const current = this.nextList[kind]();
            const state = this.lists[kind];
            const { refresh } = state;
            Object.assign(state, { loading: true, error: '', stale: false, refresh: false });
            this.changed();
            let done = false;
            try {
                const { executionId, productIds } = this;
                const data = await MycoZentao.request('items', { kind, executionId, productIds, refresh, background });
                if (!current())
                    return false;
                this.items[kind] = data;
                done = true;
            }
            catch (err) {
                if (!current())
                    return false;
                Object.assign(state, { error: this.fail(err), stale: true });
            }
            state.loading = false;
            this.changed();
            return done;
        }
        /** append 接着往下取；keep 保持已经展开的条数，写操作之后重新读取时用。 */
        async loadBugs({ append = false, keep = false } = {}) {
            window.clearTimeout(this.typing);
            this.typing = 0;
            const current = this.nextList.bug();
            const state = this.lists.bug;
            if (!this.productIds.length) {
                this.bugs = emptyBugs();
                Object.assign(state, { loading: false, error: '', stale: false });
                this.changed();
                return true;
            }
            const { refresh } = state;
            Object.assign(state, { loading: true, error: '', stale: false, refresh: false });
            this.changed();
            const { keyword, keywordField = '', status, range, mine } = this.filters.bug;
            const count = this.bugs.items.length;
            let done = false;
            try {
                const data = await MycoZentao.request('bugs', {
                    productIds: this.productIds,
                    keyword: keyword.trim(),
                    keywordField: keywordField.trim(),
                    status,
                    openedAfter: MycoZentao.openedAfter(range, MycoZentao.todayKey()),
                    mine,
                    offset: append ? count : 0,
                    limit: keep ? Math.max(count, this.pageSizes.bug) : this.pageSizes.bug,
                    refresh
                });
                if (!current())
                    return false;
                this.bugs = append ? { ...data, items: [...this.bugs.items, ...data.items] } : data;
                done = true;
            }
            catch (err) {
                if (!current())
                    return false;
                Object.assign(state, { error: this.fail(err), stale: true });
            }
            state.loading = false;
            this.changed();
            return done;
        }
        saveView() {
            const { tab, summary, filters, pageSizes } = this;
            MycoZentao.saveText(MycoZentao.VIEW_KEY, MycoZentao.viewToJson({ tab, summary, filters, pageSizes }));
        }
        setTab(tab) {
            this.cancelPrepare();
            this.set({ tab, summary: false });
            this.saveView();
            void this.show();
        }
        showSummary() {
            this.cancelPrepare();
            this.set({ summary: true });
            this.saveView();
        }
        /** Bug 要重新向宿主取；需求和任务在本机筛选，回到第一页即可。 */
        setFilter(kind, patch) {
            this.filters[kind] = { ...this.filters[kind], ...patch };
            this.saveView();
            if (kind !== 'bug') {
                this.shown[kind] = this.pageSizes[kind];
                this.changed();
                return;
            }
            if (patch.keyword === undefined && patch.keywordField === undefined) {
                void this.loadBugs();
                return;
            }
            // 等输入停下来再查；这期间算加载中，旧结果不能再接着「加载更多」
            this.nextList.bug();
            this.lists.bug.loading = true;
            this.changed();
            window.clearTimeout(this.typing);
            this.typing = window.setTimeout(() => void this.loadBugs(), TYPING_MS);
        }
        /** 内容已经定了（按了回车或选了历史），不用等输入停下来 */
        searchNow() {
            if (this.typing)
                void this.loadBugs();
        }
        loadMore() {
            if (this.tab === 'bug') {
                void this.loadBugs({ append: true });
                return;
            }
            this.shown[this.tab] += this.pageSizes[this.tab];
            this.changed();
        }
        /** 换了每页条数，从第一页重新显示 */
        setPageSize(size) {
            const kind = this.tab;
            this.pageSizes[kind] = size;
            this.saveView();
            if (kind === 'bug') {
                void this.loadBugs();
                return;
            }
            this.shown[kind] = size;
            this.changed();
        }
        select(kind, id) {
            return (this.opening = this.readDetail(kind, id));
        }
        async readDetail(kind, id) {
            const same = this.selected?.kind === kind && this.selected.id === id;
            if (!same)
                this.found = null;
            else if (this.found?.taskHours === 'failed')
                this.found = { ...this.found, taskHours: 'pending' };
            const current = this.nextDetail();
            // 上一条没读完的不用再读
            this.reading.abort();
            this.reading = new AbortController();
            const { signal } = this.reading;
            this.set({ selected: { kind, id }, detailError: '', loadingDetail: true });
            try {
                const data = await MycoZentao.request('detail', { kind, id }, { signal });
                if (!current())
                    return;
                // 先显示需求本身；重新读同一条时旧内容还在，等工时也到了再一起换，免得闪一下
                if (!this.found || MycoZentao.hoursUnread(this.found)) {
                    this.found = data;
                    this.changed();
                }
                const full = data.taskHours === 'pending' ? await this.readTasks(data, signal) : data;
                if (!current())
                    return;
                this.found = full;
            }
            catch (err) {
                if (!current())
                    return;
                this.detailError = this.fail(err);
                // 上一次的工时请求已经取消，不会再到了
                if (this.found?.taskHours === 'pending')
                    this.found = { ...this.found, taskHours: 'failed' };
            }
            this.set({ loadingDetail: false });
        }
        /** 需求下任务的指派人和工时。没取到时需求照常显示，只说明缺了什么。 */
        async readTasks(story, signal) {
            try {
                const read = await MycoZentao.request('storyTasks', { id: story.item.id }, { signal });
                return MycoZentao.withStoryTasks(story, read);
            }
            catch (err) {
                if (!signal.aborted)
                    this.fail(err);
                return { ...story, taskHours: 'failed' };
            }
        }
        cancelPrepare() {
            this.preparation.abort();
            if (this.preparing)
                this.set({ preparing: null });
        }
        /**
         * 读一条的完整内容，给「新建对话」用，不打开详情；详情里已经有的直接用。
         * 等的时候又点了别的操作、换了标签、离开禅道或退出登录，就返回 null。
         */
        async prepare(kind, id) {
            this.cancelPrepare();
            const opened = () => {
                const { detail } = this;
                const same = detail?.item.kind === kind && detail.item.id === id;
                return same && detail.taskHours !== 'pending' ? detail : null;
            };
            const shown = opened();
            if (shown)
                return shown;
            const { signal } = (this.preparation = new AbortController());
            const dropped = () => signal.aborted || this.needLogin;
            this.set({ preparing: { kind, id } });
            try {
                // 详情正在读同一条时等它读完，不重复读
                if (this.selected?.kind === kind && this.selected.id === id)
                    await this.opening;
                if (dropped())
                    return null;
                const read = opened();
                if (read)
                    return read;
                const data = await MycoZentao.request('detail', { kind, id }, { signal });
                const full = data.taskHours === 'pending' ? await this.readTasks(data, signal) : data;
                return dropped() ? null : this.complete(full);
            }
            catch (err) {
                if (signal.aborted)
                    return null;
                this.fail(err);
                throw err;
            }
            finally {
                if (!signal.aborted)
                    this.set({ preparing: null });
            }
        }
        async reloadDetail() {
            if (this.selected)
                await this.select(this.selected.kind, this.selected.id);
        }
        /**
         * 宿主先确认附件能下载，再交给浏览器保存，失败时能说明原因。
         * 同时下载的有上限（见宿主的 downloads.ts），超出的在这里排队。
         */
        async saveFile(file) {
            const session = this.status;
            let shown;
            const report = (save) => {
                shown = save;
                this.saves.set(file.id, save);
                this.changed();
            };
            // 排队或读取时退出了登录、换了账号，就不再继续
            const dropped = () => this.saves.get(file.id) !== shown;
            report({ busy: true, failed: false, text: '' });
            try {
                let path = '';
                while (!path) {
                    path = (await MycoZentao.request('fileOpen', { id: file.id, name: file.name })).path;
                    if (dropped())
                        return;
                    if (path)
                        break;
                    report({ busy: true, failed: false, text: '前面的附件下载完就开始' });
                    await new Promise(resolve => window.setTimeout(resolve, QUEUE_MS));
                    if (dropped())
                        return;
                }
                const link = document.createElement('a');
                link.href = path;
                link.download = file.name;
                document.body.append(link);
                link.click();
                link.remove();
                report({ busy: false, failed: false, text: '已开始下载' });
            }
            catch (err) {
                if (dropped())
                    return;
                // 期间重新登录过的，旧会话失效不能把新会话带回登录页
                const text = this.status === session ? this.fail(err) : MycoZentao.messageOf(err);
                report({ busy: false, failed: true, text });
            }
        }
        /** 写过之后过时的列表：任务变了，需求的工时和状态也会变。 */
        reloadAfter(kind) {
            this.expire(kind === 'bug' ? ['bug'] : ['story', 'task']);
            void this.show(true);
        }
        /** 写入成功后刷新详情和所在列表。 */
        afterWrite(kind) {
            void this.reloadDetail();
            this.reloadAfter(kind);
        }
        /** 新建成功后刷新列表并打开新条目，它可能被当前筛选挡住。禅道没给编号时只刷新列表。 */
        afterCreate(kind, id) {
            if (id)
                void this.select(kind, id);
            this.reloadAfter(kind);
        }
    }
    MycoZentao.PanelStore = PanelStore;
})(MycoZentao || (MycoZentao = {}));
/** 面板和弹窗共用的小控件。 */
var MycoZentao;
(function (MycoZentao) {
    MycoZentao.toOptions = (list) => list.map(item => ({ value: String(item.id), label: item.name }));
    MycoZentao.userOptions = (users) => [
        { value: '', label: '暂不指派' },
        ...users.map(user => ({ value: user.account, label: user.name, suffix: user.account }))
    ];
    /** 打开组件时取一次数据；组件关掉后结果作废。 */
    function useLoad(job) {
        MycoZentao.React.useEffect(() => {
            let alive = true;
            void job(() => alive);
            return () => {
                alive = false;
            };
        }, []);
    }
    MycoZentao.useLoad = useLoad;
    /** 线条图标，跟着文字的颜色。 */
    MycoZentao.Icon = ({ name, size = 15 }) => (MycoZentao.h("svg", { className: `mz-icon ${name === 'loading' ? 'spin' : ''}`, width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" }, MycoZentao.ZENTAO_ICONS[name].map(d => (MycoZentao.h("path", { key: d, d: d })))));
    // ---------- 下拉 ----------
    /**
     * 下拉菜单的开合与定位。菜单用 popover 放进顶层，不会被弹窗或滚动区域裁掉。
     * 菜单挂在触发按钮旁边，所以下拉不能放进 label：点菜单会被当成点按钮。
     */
    function useMenu(minWidth) {
        const [open, setOpen] = MycoZentao.React.useState(false);
        const root = MycoZentao.React.useRef(null);
        const trigger = MycoZentao.React.useRef(null);
        const menu = MycoZentao.React.useRef(null);
        MycoZentao.React.useLayoutEffect(() => {
            if (!open)
                return;
            const place = () => {
                const box = menu.current;
                const rect = trigger.current?.getBoundingClientRect();
                if (!box || !rect)
                    return;
                const width = Math.min(Math.max(rect.width, minWidth), window.innerWidth - 16);
                const below = window.innerHeight - rect.bottom - 14;
                const up = below < 200 && rect.top > below;
                Object.assign(box.style, {
                    width: `${width}px`,
                    left: `${Math.min(Math.max(8, rect.left), window.innerWidth - width - 8)}px`,
                    top: up ? 'auto' : `${rect.bottom + 4}px`,
                    bottom: up ? `${window.innerHeight - rect.top + 4}px` : 'auto',
                    maxHeight: `${Math.min(360, Math.max(140, up ? rect.top - 14 : below))}px`
                });
            };
            const onPointer = (event) => {
                if (!root.current?.contains(event.target))
                    setOpen(false);
            };
            const onScroll = (event) => {
                if (event.target !== menu.current)
                    place();
            };
            menu.current?.showPopover();
            place();
            // 自动聚焦在显示之前发生，那时还聚焦不上
            menu.current?.querySelector('input')?.focus();
            document.addEventListener('pointerdown', onPointer, true);
            window.addEventListener('resize', place);
            window.addEventListener('scroll', onScroll, true);
            return () => {
                document.removeEventListener('pointerdown', onPointer, true);
                window.removeEventListener('resize', place);
                window.removeEventListener('scroll', onScroll, true);
            };
        }, [open]);
        const close = () => {
            setOpen(false);
            trigger.current?.focus();
        };
        /** Esc 只关菜单，不能连外面的弹窗一起关掉 */
        const onKeyDown = (event) => {
            if (!open || event.key !== 'Escape')
                return;
            event.preventDefault();
            event.stopPropagation();
            close();
        };
        /** 用 Tab 离开时收起 */
        const onBlur = (event) => {
            if (event.relatedTarget && !root.current?.contains(event.relatedTarget))
                setOpen(false);
        };
        return { open, setOpen, close, trigger, menu, rootProps: { ref: root, onKeyDown, onBlur } };
    }
    /** 选项多时只画前面这些，其余靠搜索 */
    const OPTION_MAX = 200;
    /** 选项超过这么多才显示搜索框 */
    const SEARCH_FROM = 10;
    function Select(props) {
        const { label, value, options, onChange, placeholder = '请选择', className = '' } = props;
        const { open, setOpen, close, trigger, menu, rootProps } = useMenu(props.minWidth ?? 180);
        const [search, setSearch] = MycoZentao.React.useState('');
        const [active, setActive] = MycoZentao.React.useState(0);
        const words = search.toLowerCase().split(/\s+/).filter(Boolean);
        const matched = options.filter(option => {
            const text = `${option.label} ${option.suffix ?? ''}`.toLowerCase();
            return words.every(word => text.includes(word));
        });
        const visible = matched.slice(0, OPTION_MAX);
        const current = options.find(option => option.value === value);
        MycoZentao.React.useEffect(() => {
            menu.current?.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
        }, [open, active, search]);
        const toggle = () => {
            setSearch('');
            setActive(Math.max(options.findIndex(option => option.value === value), 0));
            setOpen(!open);
            if (!open)
                props.onOpen?.();
        };
        const choose = (option) => {
            if (!option)
                return;
            close();
            if (option.value !== value)
                onChange(option.value);
        };
        const onKeyDown = (event) => {
            rootProps.onKeyDown(event);
            // 输入法选词时的回车不是选中
            if (event.nativeEvent.isComposing)
                return;
            const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
            if (step) {
                event.preventDefault();
                if (!open)
                    toggle();
                else
                    setActive((active + step + visible.length) % Math.max(visible.length, 1));
            }
            else if (open && event.key === 'Enter') {
                event.preventDefault();
                choose(visible[active]);
            }
        };
        return (MycoZentao.h("div", { className: `mz-select ${className}`, ...rootProps, onKeyDown: onKeyDown },
            MycoZentao.h("button", { ref: trigger, type: "button", className: "mz-select-trigger", "aria-haspopup": "listbox", "aria-expanded": open, "aria-label": `${label}：${current?.label ?? placeholder}`, title: current?.label, disabled: props.disabled, onClick: toggle },
                MycoZentao.h("span", { className: `mz-select-label ${current ? '' : 'empty'}` }, current?.label ?? placeholder),
                current?.suffix && MycoZentao.h("span", { className: "mz-select-suffix" }, current.suffix),
                MycoZentao.h("span", { className: "mz-select-caret" })),
            open && (MycoZentao.h("div", { ref: menu, popover: "manual", className: "mz-menu", role: "listbox", "aria-label": label },
                options.length > SEARCH_FROM && (MycoZentao.h("input", { className: "mz-input", type: "search", placeholder: "\u641C\u7D22", "aria-label": `搜索${label}`, value: search, onInput: (event) => event.stopPropagation(), onChange: (event) => {
                        setSearch(event.target.value);
                        setActive(0);
                    } })),
                visible.map((option, index) => (MycoZentao.h("div", { key: option.value, className: `mz-option ${index === active ? 'active' : ''}`, role: "option", "aria-selected": option.value === value, title: option.label, onPointerMove: () => index !== active && setActive(index), onClick: () => choose(option) },
                    MycoZentao.h("span", { className: "mz-select-label" }, option.label),
                    option.suffix && MycoZentao.h("span", { className: "mz-select-suffix" }, option.suffix)))),
                !visible.length && MycoZentao.h("p", { className: "mz-note" }, "\u6CA1\u6709\u5339\u914D"),
                matched.length > visible.length && (MycoZentao.h("p", { className: "mz-note" },
                    "\u8FD8\u6709 ",
                    matched.length - visible.length,
                    " \u4E2A\uFF0C\u8F93\u5165\u5173\u952E\u5B57\u7F29\u5C0F\u8303\u56F4"))))));
    }
    MycoZentao.Select = Select;
    function MultiSelect(props) {
        const { noun, options, value, onChange, bulk, className = '' } = props;
        const { open, setOpen, trigger, menu, rootProps } = useMenu(240);
        const [search, setSearch] = MycoZentao.React.useState('');
        const visible = options.filter(option => option.name.toLowerCase().includes(search.trim().toLowerCase()));
        const names = options.filter(option => value.includes(option.id)).map(option => option.name);
        const many = bulk && options.length > 1;
        const label = !names.length
            ? `未选择${noun}`
            : many && names.length === options.length
                ? `全部${noun}`
                : names.join('、');
        /** 按选项的顺序给出，保存下来的选择才稳定 */
        const update = (ids) => onChange(options.map(option => option.id).filter(id => ids.includes(id)));
        return (MycoZentao.h("div", { className: `mz-select ${className}`, ...rootProps },
            MycoZentao.h("button", { ref: trigger, type: "button", className: "mz-select-trigger", "aria-haspopup": "true", "aria-expanded": open, "aria-label": `选择${noun}：${label}`, title: label, onClick: () => {
                    setSearch('');
                    setOpen(!open);
                } },
                MycoZentao.h("span", { className: `mz-select-label ${names.length ? '' : 'empty'}` }, label),
                many && MycoZentao.h("span", { className: "mz-select-suffix" }, `${names.length}/${options.length}`),
                MycoZentao.h("span", { className: "mz-select-caret" })),
            open && (MycoZentao.h("div", { ref: menu, popover: "manual", className: "mz-menu", role: "group", "aria-label": `选择${noun}` },
                options.length > SEARCH_FROM && (MycoZentao.h("input", { className: "mz-input", type: "search", placeholder: `搜索${noun}`, "aria-label": `搜索${noun}`, value: search, onChange: (event) => setSearch(event.target.value) })),
                many && (MycoZentao.h("div", { className: "mz-menu-actions" },
                    MycoZentao.h("button", { type: "button", className: "mz-link", disabled: names.length === options.length, onClick: () => update(options.map(option => option.id)) }, "\u5168\u9009"),
                    MycoZentao.h("button", { type: "button", className: "mz-link", disabled: !names.length, onClick: () => update([]) }, "\u6E05\u7A7A"))),
                visible.map(option => (MycoZentao.h("label", { key: option.id, className: "mz-option" },
                    MycoZentao.h("input", { type: "checkbox", checked: value.includes(option.id), onChange: (event) => update(event.target.checked ? [...value, option.id] : value.filter(id => id !== option.id)) }),
                    MycoZentao.h("span", { className: "mz-select-label" }, option.name)))),
                !visible.length && MycoZentao.h("p", { className: "mz-note" }, "\u6CA1\u6709\u5339\u914D")))));
    }
    MycoZentao.MultiSelect = MultiSelect;
    // ---------- 表单 ----------
    /** 原生控件用 label 包住；自己画的下拉用 div（plain），原因见 useMenu。 */
    function Field(props) {
        const Tag = props.plain ? 'div' : 'label';
        const title = MycoZentao.h("span", { className: props.required ? 'mz-required' : undefined }, props.label);
        return (MycoZentao.h(Tag, { className: "mz-field" },
            props.extra ? (MycoZentao.h("div", { className: "mz-field-head" },
                title,
                props.extra)) : (title),
            props.children));
    }
    MycoZentao.Field = Field;
    function SelectField(props) {
        const { label, required, extra, value, options, onChange } = props;
        return (MycoZentao.h(Field, { plain: true, label: label, required: required, extra: extra },
            MycoZentao.h(Select, { label: label, value: value, options: options, onChange: onChange })));
    }
    MycoZentao.SelectField = SelectField;
    function Check(props) {
        return (MycoZentao.h("label", { className: "mz-check", title: props.title },
            MycoZentao.h("input", { type: "checkbox", checked: props.checked, onChange: (event) => props.onChange(event.target.checked) }),
            MycoZentao.h("span", null, props.children)));
    }
    MycoZentao.Check = Check;
    /** 带历史记录的搜索框。输入法选词期间不触发搜索，否则列表会按拼音筛一遍。 */
    function SearchBox(props) {
        const id = MycoZentao.React.useId();
        const [history] = MycoZentao.React.useState(() => new MycoZentao.SearchHistory(props.historyKey, props.value));
        const [draft, setDraft] = MycoZentao.React.useState(null);
        const [, render] = MycoZentao.React.useState(0);
        // 内容也可能在别处改掉，以外面的为准
        history.text = props.value;
        const { shown, active } = history;
        const run = (job) => {
            const before = history.text;
            job();
            if (history.text !== before)
                props.onChange(history.text);
            render(count => count + 1);
        };
        const choose = (text) => {
            run(() => history.pick(text));
            props.onSearch();
        };
        const onKeyDown = (event) => {
            // 输入法选字时的回车和方向键不算
            if (event.nativeEvent.isComposing || event.keyCode === 229)
                return;
            const current = shown[active];
            if (event.key === 'Enter') {
                if (current)
                    return choose(current);
                run(() => history.commit());
                props.onSearch();
            }
            else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                run(() => history.move(event.key === 'ArrowDown' ? 1 : -1));
            }
            else if (event.key === 'Escape' && shown.length) {
                // 先收起下拉，再按一次才清空输入框
                event.preventDefault();
                event.stopPropagation();
                run(() => history.collapse());
            }
            else if (event.key === 'Delete' && event.shiftKey && current) {
                event.preventDefault();
                run(() => history.remove(current));
            }
        };
        return (MycoZentao.h("div", { className: "mz-search" },
            MycoZentao.h("input", { className: "mz-input", type: "search", maxLength: 100, autoComplete: "off", role: "combobox", "aria-autocomplete": "list", "aria-expanded": shown.length > 0, "aria-controls": shown.length ? id : undefined, "aria-activedescendant": active < 0 ? undefined : `${id}-${active}`, placeholder: props.placeholder, "aria-label": props.label, title: props.title, value: draft ?? props.value, onChange: (event) => {
                    if (event.nativeEvent.isComposing)
                        setDraft(event.target.value);
                    else
                        run(() => history.input(event.target.value));
                }, onCompositionEnd: (event) => {
                    setDraft(null);
                    run(() => history.input(event.target.value));
                }, onClick: () => run(() => history.expand()), 
                // 只是切到别的窗口时焦点还在这里，内容可能才打到一半
                onBlur: (event) => run(() => (document.activeElement === event.target ? history.collapse() : history.commit())), onKeyDown: onKeyDown }),
            shown.length > 0 && (
            // 按下时不让输入框失去焦点，删完一条还能接着选
            MycoZentao.h("div", { id: id, className: "mz-search-menu", role: "listbox", "aria-label": "\u641C\u7D22\u5386\u53F2", onMouseDown: (event) => event.preventDefault() }, shown.map((text, index) => (MycoZentao.h("div", { key: text, id: `${id}-${index}`, className: `mz-search-option ${index === active ? 'active' : ''}`, role: "option", "aria-selected": index === active, onClick: () => choose(text) },
                MycoZentao.h("span", { title: text }, text),
                MycoZentao.h("button", { type: "button", tabIndex: -1, title: "\u5220\u9664\u8FD9\u6761\u8BB0\u5F55\uFF08Shift+Delete\uFF09", "aria-label": `删除搜索记录 ${text}`, onClick: (event) => {
                        event.stopPropagation();
                        run(() => history.remove(text));
                    } },
                    MycoZentao.h(MycoZentao.Icon, { name: "close", size: 11 })))))))));
    }
    MycoZentao.SearchBox = SearchBox;
    function Dialog(props) {
        const box = MycoZentao.React.useRef(null);
        const edited = MycoZentao.React.useRef(false);
        MycoZentao.React.useEffect(() => {
            box.current?.showModal();
        }, []);
        /** 已经填了内容时 Esc 不关，免得误按丢掉 */
        const keep = () => props.busy || edited.current;
        const onEscape = () => {
            if (!keep())
                props.onClose();
        };
        return (MycoZentao.h("dialog", { ref: box, className: `mz-theme mz-dialog ${props.wide ? 'wide' : ''}`, "aria-label": props.title, onCancel: (event) => {
                // 里面的文件选择框取消时也会冒泡上来
                if (event.target !== box.current)
                    return;
                event.preventDefault();
                onEscape();
            }, 
            // 浏览器不许连续拦截 cancel，第二次 Esc 会直接关掉，这时再打开
            onClose: (event) => {
                if (event.target !== box.current)
                    return;
                if (keep())
                    box.current?.showModal();
                else
                    props.onClose();
            }, onKeyDown: (event) => {
                // 弹窗里的按键不该触发 dsh 的快捷键
                event.stopPropagation();
                if (event.key !== 'Escape' || event.nativeEvent.isComposing)
                    return;
                event.preventDefault();
                onEscape();
            } },
            MycoZentao.h("form", { noValidate: true, onInput: () => {
                    edited.current = true;
                }, onPaste: props.onPaste, onSubmit: (event) => {
                    event.preventDefault();
                    props.onSubmit();
                } },
                MycoZentao.h("h2", null, props.title),
                props.subtitle && MycoZentao.h("p", { className: "mz-dialog-sub" }, props.subtitle),
                props.children)));
    }
    MycoZentao.Dialog = Dialog;
    function DialogFoot(props) {
        return (MycoZentao.h("div", { className: "mz-dialog-foot" },
            MycoZentao.h("button", { type: "button", className: "mz-btn", disabled: props.busy, onClick: props.onClose }, props.cancel ?? '取消'),
            props.children,
            MycoZentao.h("button", { type: "submit", className: "mz-btn primary", disabled: props.busy || props.disabled }, props.submit)));
    }
    MycoZentao.DialogFoot = DialogFoot;
    MycoZentao.ErrorText = (props) => props.text ? (MycoZentao.h("p", { className: "mz-error", role: "alert" }, props.text)) : null;
    /** 待上传的附件。 */
    function FilePicker(props) {
        const input = MycoZentao.React.useRef(null);
        return (MycoZentao.h("div", null,
            MycoZentao.h("ul", { className: "mz-files" },
                MycoZentao.h("li", null,
                    MycoZentao.h("button", { type: "button", className: "mz-link", onClick: () => input.current?.click() },
                        MycoZentao.h(MycoZentao.Icon, { name: "attach", size: 14 }),
                        "\u6DFB\u52A0\u9644\u4EF6"),
                    MycoZentao.h("span", { className: "mz-note" }, "\u622A\u56FE\u53EF\u4EE5\u76F4\u63A5\u7C98\u8D34\uFF0C\u6700\u591A 10 \u4E2A\uFF0C\u5171 20 MB")),
                props.files.map((file, index) => (MycoZentao.h("li", { key: `${index}${file.name}` },
                    MycoZentao.h("span", null, file.name),
                    MycoZentao.h("span", { className: "mz-note" }, MycoZentao.formatSize(file.size)),
                    MycoZentao.h("button", { type: "button", className: "mz-link", title: "\u79FB\u9664", "aria-label": `移除附件 ${file.name}`, onClick: () => props.onRemove(index) },
                        MycoZentao.h(MycoZentao.Icon, { name: "trash" })))))),
            MycoZentao.h("input", { ref: input, type: "file", multiple: true, hidden: true, onChange: (event) => {
                    props.onAdd([...event.target.files]);
                    // 清空后才能再次选同一个文件
                    event.target.value = '';
                } }),
            MycoZentao.h(MycoZentao.ErrorText, { text: props.error })));
    }
    MycoZentao.FilePicker = FilePicker;
    // ---------- 条目 ----------
    /** 条目上的操作。详情里带文字；列表里（compact）只有图标，也只放常用的。 */
    function ItemActions(props) {
        const { item, compact, waiting, onAct } = props;
        const style = compact ? 'mz-icon-btn' : 'mz-btn';
        const hint = (label) => (compact ? { title: label, 'aria-label': `${label} #${item.id}` } : {});
        return (MycoZentao.h("div", { className: compact ? 'mz-item-actions' : 'mz-actions' },
            MycoZentao.itemActions(item, compact).map(({ name, label }) => {
                const wait = name === 'chat' ? waiting : '';
                return (MycoZentao.h("button", { key: name, type: "button", className: name === 'chat' && !compact ? `${style} primary` : style, disabled: Boolean(wait), ...hint(label), ...(wait ? { title: wait } : {}), onClick: () => onAct(name) },
                    MycoZentao.h(MycoZentao.Icon, { name: wait ? 'loading' : name }),
                    !compact && label));
            }),
            MycoZentao.h("a", { className: style, href: item.url, target: "_blank", rel: "noopener noreferrer", ...hint('在禅道打开') },
                MycoZentao.h(MycoZentao.Icon, { name: "external" }),
                !compact && '在禅道打开')));
    }
    MycoZentao.ItemActions = ItemActions;
    function OverTag({ item }) {
        const over = MycoZentao.overBudget(item);
        if (!over)
            return null;
        return (MycoZentao.h("span", { className: "mz-tag over", title: `预计 ${item.estimate} 小时，已消耗 ${item.consumed} 小时` }, `超预算 ${over}h`));
    }
    MycoZentao.OverTag = OverTag;
    /** 父子任务不在同一个需求下。 */
    MycoZentao.MismatchTag = ({ mismatch }) => mismatch ? (MycoZentao.h("span", { className: "mz-tag mismatch", title: mismatch.text }, "\u9700\u6C42\u4E0D\u4E00\u81F4")) : null;
    /** 文字和图片按禅道里的次序显示。 */
    MycoZentao.RichText = ({ parts }) => (MycoZentao.h("div", { className: "mz-rich" }, parts.map((part, index) => (MycoZentao.h(MycoZentao.React.Fragment, { key: index },
        part.text && MycoZentao.h("p", { className: "mz-text" }, part.text),
        MycoZentao.h(Images, { images: part.images }))))));
    function Images({ images }) {
        const [failed, setFailed] = MycoZentao.React.useState([]);
        const [preview, setPreview] = MycoZentao.React.useState(null);
        if (!images.length)
            return null;
        return (MycoZentao.h("div", { className: "mz-images" },
            images.map((image, index) => {
                const broken = failed.includes(image.url);
                return (MycoZentao.h("button", { 
                    // 同一张图在正文里可能出现两次
                    key: index, type: "button", className: "mz-image", title: broken ? '图片加载失败，可以到禅道查看' : image.name, disabled: broken, onClick: () => setPreview(image) }, broken ? (MycoZentao.h("span", null, "\u56FE\u7247\u52A0\u8F7D\u5931\u8D25")) : (MycoZentao.h("img", { src: MycoZentao.imageSrc(image), alt: image.name, loading: "lazy", onError: () => setFailed(list => [...list, image.url]) }))));
            }),
            preview && MycoZentao.h(Preview, { image: preview, onClose: () => setPreview(null) })));
    }
    MycoZentao.Images = Images;
    function Preview({ image, onClose }) {
        const box = MycoZentao.React.useRef(null);
        MycoZentao.React.useEffect(() => {
            box.current?.showModal();
        }, []);
        return (MycoZentao.h("dialog", { ref: box, className: "mz-theme mz-preview", "aria-label": image.name, onClick: onClose, onClose: onClose },
            MycoZentao.h("img", { src: MycoZentao.imageSrc(image), alt: image.name })));
    }
    /** 已上传的附件，包括图片。 */
    function Attachments(props) {
        return (MycoZentao.h("ul", { className: "mz-attachments" }, props.files.map(file => {
            const save = props.saves.get(file.id);
            return (MycoZentao.h("li", { key: file.id },
                MycoZentao.h("span", null, file.name),
                MycoZentao.h("span", { className: "mz-note" }, MycoZentao.formatSize(file.size)),
                MycoZentao.h("button", { type: "button", className: "mz-link", disabled: save?.busy, "aria-label": `下载附件 ${file.name}`, onClick: () => props.onSave(file) },
                    MycoZentao.h(MycoZentao.Icon, { name: save?.busy ? 'loading' : 'download', size: 14 }),
                    !save?.busy ? '下载' : save.text ? '排队中…' : '正在读取…'),
                save?.text && (MycoZentao.h("p", { className: save.failed ? 'mz-error' : 'mz-note', role: save.failed ? 'alert' : 'status' }, save.text))));
        })));
    }
    MycoZentao.Attachments = Attachments;
})(MycoZentao || (MycoZentao = {}));
/** 表单里的「AI 润色」。AI 只给建议，改动要用户点了采用才写进表单。 */
var MycoZentao;
(function (MycoZentao) {
    /**
     * 工时可以移除整行，对应的建议跟着消失。
     * 原文在这期间又改过的（changed）不能采用，否则会盖掉新写的内容。
     */
    function rowsOf(fields, suggestions) {
        return fields.flatMap(({ key, label, text }) => {
            const item = suggestions.find(suggestion => suggestion.key === key);
            return item ? [{ ...item, label, changed: text !== (item.adopted ? item.after : item.before) }] : [];
        });
    }
    /** 增减的换行本身看不见，用符号标出来 */
    const showBreaks = (text) => text.replace(/\n/g, '↵\n');
    function Polish(props) {
        const { kind, fields, onApply } = props;
        const [model, setModel] = MycoZentao.React.useState(null);
        const [busy, setBusy] = MycoZentao.React.useState(false);
        const [error, setError] = MycoZentao.React.useState('');
        const [result, setResult] = MycoZentao.React.useState({
            sent: [],
            questions: [],
            suggestions: [],
            unchanged: false
        });
        const controller = MycoZentao.React.useRef(undefined);
        /** 等结果时表单还能改，回来后要按最新的内容判断 */
        const latest = MycoZentao.React.useRef(fields);
        latest.current = fields;
        MycoZentao.useLoad(async (alive) => {
            const found = await MycoZentao.readAiModel();
            if (alive())
                setModel(found);
        });
        MycoZentao.React.useEffect(() => () => controller.current?.abort(), []);
        const filled = fields.filter(field => field.text.trim());
        const locked = busy || props.disabled;
        const rows = rowsOf(fields, result.suggestions);
        const ready = rows.filter(item => !item.adopted && !item.changed);
        const asked = result.sent.some(field => fields.some(item => item.key === field.key)) ? result.questions : [];
        /** 现在填的都看过了，没有需要改的 */
        const clean = result.unchanged &&
            filled.length > 0 &&
            filled.every(field => result.sent.find(item => item.key === field.key)?.text === field.text);
        async function run() {
            if (locked || !filled.length || !model)
                return;
            const sent = filled.map(({ key, label, text }) => ({ key, label, text }));
            const current = new AbortController();
            const { signal } = current;
            controller.current = current;
            setBusy(true);
            setError('');
            try {
                const payload = { kind, fields: sent, provider: model.provider, model: model.model };
                const data = await MycoZentao.request('polish', payload, { signal });
                if (signal.aborted)
                    return;
                const fresh = sent.flatMap(({ key, text }) => {
                    const next = data.fields.find(item => item.key === key);
                    if (!next || next.text === text.trim())
                        return [];
                    const parts = MycoZentao.diffText(text.trim(), next.text);
                    return [{ key, before: text, after: next.text, parts, warnings: next.warnings, adopted: false }];
                });
                setResult(last => {
                    // 拿到新结果才换掉旧的；采用过又没有新建议的留着，还能撤销
                    const kept = rowsOf(latest.current, last.suggestions)
                        .filter(item => item.adopted && !item.changed && !fresh.some(next => next.key === item.key))
                        .map(item => item.key);
                    return {
                        sent,
                        questions: data.questions,
                        suggestions: [...last.suggestions.filter(item => kept.includes(item.key)), ...fresh],
                        unchanged: !fresh.length
                    };
                });
            }
            catch (err) {
                if (!signal.aborted)
                    setError(MycoZentao.messageOf(err));
            }
            if (controller.current === current && !signal.aborted)
                setBusy(false);
        }
        function cancel() {
            controller.current?.abort();
            controller.current = undefined;
            setBusy(false);
        }
        function adopt(key, adopted = true) {
            const row = rows.find(item => item.key === key);
            if (!row || locked || row.changed)
                return;
            onApply(key, adopted ? row.after : row.before);
            setResult(last => ({
                ...last,
                suggestions: last.suggestions.map(item => (item.key === key ? { ...item, adopted } : item))
            }));
        }
        const drop = (key) => setResult(last => ({ ...last, suggestions: last.suggestions.filter(item => item.key !== key) }));
        return (MycoZentao.h("section", { className: "mz-polish", "aria-label": "AI \u6DA6\u8272" },
            MycoZentao.h("div", { className: "mz-actions" },
                MycoZentao.h("button", { type: "button", className: "mz-btn accent", disabled: locked || !filled.length || !model, onClick: () => void run() },
                    MycoZentao.h(MycoZentao.Icon, { name: busy ? 'loading' : 'sparkle' }),
                    "AI \u6DA6\u8272"),
                busy ? (MycoZentao.h(MycoZentao.Fragment, null,
                    MycoZentao.h("span", { className: "mz-note", role: "status" },
                        model?.label,
                        " \u6B63\u5728\u6DA6\u8272\uFF0C\u53EF\u4EE5\u63A5\u7740\u586B\u522B\u7684\u2026"),
                    MycoZentao.h("button", { type: "button", className: "mz-link", onClick: cancel }, "\u53D6\u6D88"))) : clean ? (MycoZentao.h("span", { className: "mz-note", role: "status" }, "\u6CA1\u6709\u9700\u8981\u6539\u7684")) : (MycoZentao.h("span", { className: "mz-note" },
                    "\u6539\u9519\u522B\u5B57\u548C\u8BED\u75C5\uFF0C\u770B\u8FC7\u518D\u51B3\u5B9A\u7528\u4E0D\u7528\u3002\u5185\u5BB9\u4F1A\u53D1\u7ED9\u6A21\u578B ",
                    model?.label ?? '…',
                    "\u3002")),
                ready.length > 1 && (MycoZentao.h("button", { type: "button", className: "mz-link push", disabled: locked, onClick: () => ready.forEach(item => adopt(item.key)) }, "\u5168\u90E8\u91C7\u7528"))),
            MycoZentao.h(MycoZentao.ErrorText, { text: error }),
            rows.map(row => (MycoZentao.h("div", { key: row.key, className: "mz-polish-row" },
                MycoZentao.h("div", { className: "mz-field-head" },
                    MycoZentao.h("span", null, row.label),
                    row.adopted ? (MycoZentao.h("span", { className: "mz-actions" },
                        "\u5DF2\u91C7\u7528",
                        !row.changed && (MycoZentao.h("button", { type: "button", className: "mz-link", disabled: locked, onClick: () => adopt(row.key, false) }, "\u64A4\u9500")))) : (MycoZentao.h("span", { className: "mz-actions" },
                        MycoZentao.h("button", { type: "button", className: "mz-link", disabled: locked || row.changed, onClick: () => adopt(row.key) }, "\u91C7\u7528"),
                        MycoZentao.h("button", { type: "button", className: "mz-link", onClick: () => drop(row.key) }, "\u653E\u5F03")))),
                !row.adopted && (MycoZentao.h(MycoZentao.Fragment, null,
                    row.changed && MycoZentao.h("p", { className: "mz-warn" }, "\u8FD9\u4E00\u680F\u53C8\u6539\u8FC7\u4E86\uFF0C\u8BF7\u91CD\u65B0\u6DA6\u8272"),
                    MycoZentao.h("div", { className: `mz-polish-text ${row.changed ? 'old' : ''}` }, row.parts.map((part, index) => part.type === 'del' ? (MycoZentao.h("del", { key: index }, showBreaks(part.text))) : part.type === 'add' ? (MycoZentao.h("ins", { key: index }, showBreaks(part.text))) : (MycoZentao.h("span", { key: index }, part.text)))),
                    row.warnings.map(warning => (MycoZentao.h("p", { key: warning, className: "mz-warn" }, warning)))))))),
            asked.length > 0 && (MycoZentao.h("div", { className: "mz-note" },
                "\u5EFA\u8BAE\u8865\u5145\uFF1A",
                MycoZentao.h("ul", { className: "mz-polish-asked" }, asked.map(question => (MycoZentao.h("li", { key: question }, question))))))));
    }
    MycoZentao.Polish = Polish;
})(MycoZentao || (MycoZentao = {}));
/** 针对已有条目的弹窗：新建对话、Bug 操作、工时。 */
var MycoZentao;
(function (MycoZentao) {
    /** 表单状态。给对象是改几个字段，给函数时能拿到最新内容。 */
    function useForm(initial) {
        const [form, setForm] = MycoZentao.React.useState(initial);
        const patch = (change) => setForm(last => ({ ...last, ...(typeof change === 'function' ? change(last) : change) }));
        return [form, patch];
    }
    MycoZentao.useForm = useForm;
    // ---------- 新建对话 ----------
    const CARRY_KEY = 'myco-zentao.carry.v1';
    const PLAN_KEY = 'myco-zentao.plan.v1';
    const INSTRUCTION_KEY = 'myco-zentao.instr.v1';
    async function fetchImage(image, index) {
        try {
            const res = await fetch(MycoZentao.imageSrc(image));
            if (!res.ok)
                return null;
            const blob = await res.blob();
            const base = image.name.replace(/\.\w+$/, '').replace(/[\\/:*?"<>|]/g, '_');
            // 加序号避免重名
            return new File([blob], `${index + 1}-${base}.${blob.type.split('/')[1]}`, { type: blob.type });
        }
        catch {
            return null;
        }
    }
    function ChatDialog({ detail, onClose }) {
        const [context, setContext] = MycoZentao.React.useState(null);
        const [form, patch] = useForm({
            workspaceId: '',
            modelKey: '',
            effort: '',
            carry: MycoZentao.readText(CARRY_KEY) !== '0',
            plan: MycoZentao.readText(PLAN_KEY) === '1',
            instruction: MycoZentao.readText(INSTRUCTION_KEY)
        });
        const [presets, setPresets] = MycoZentao.React.useState(() => MycoZentao.readPresets({ getItem: key => MycoZentao.readText(key) || null }));
        const [busy, setBusy] = MycoZentao.React.useState(false);
        const [error, setError] = MycoZentao.React.useState('');
        const images = MycoZentao.collectImages(detail);
        const model = context?.models.find(item => item.key === form.modelKey);
        MycoZentao.useLoad(async (alive) => {
            const data = await MycoZentao.readChatContext();
            if (!alive())
                return;
            setContext(data);
            patch({ workspaceId: data.workspaceId, modelKey: data.modelKey, effort: data.effort });
        });
        const savePresets = (list) => {
            setPresets(list);
            MycoZentao.saveText(MycoZentao.PRESETS_KEY, JSON.stringify(list));
        };
        async function submit() {
            if (busy || !context)
                return;
            if (!form.workspaceId)
                return setError('请先在左侧的工作区列表里添加一个工作区');
            setBusy(true);
            setError('');
            MycoZentao.saveText(CARRY_KEY, form.carry ? '1' : '0');
            MycoZentao.saveText(PLAN_KEY, form.plan ? '1' : '0');
            MycoZentao.saveText(INSTRUCTION_KEY, form.instruction);
            try {
                const fetched = form.carry ? await Promise.all(images.map(fetchImage)) : [];
                const files = fetched.filter(file => file !== null);
                const problems = await MycoZentao.startChat({
                    workspaceId: form.workspaceId,
                    model,
                    effort: form.effort,
                    plan: form.plan,
                    text: form.carry ? MycoZentao.itemToMarkdown(detail, form.instruction) : '',
                    files
                });
                const missing = fetched.length - files.length;
                if (missing)
                    problems.push(`有 ${missing} 张截图没有取到`);
                onClose();
                const opened = form.carry ? '已打开新对话，内容填在输入框里，还没有发送' : '已打开新对话';
                MycoZentao.toast([opened, ...problems].join('。'));
            }
            catch (err) {
                setError(MycoZentao.messageOf(err));
                setBusy(false);
            }
        }
        const { item } = detail;
        const instruction = form.instruction.trim();
        return (MycoZentao.h(MycoZentao.Dialog, { title: "\u65B0\u5EFA\u5BF9\u8BDD", subtitle: `${MycoZentao.KIND_NAMES[item.kind]} #${item.id} ${item.title}`, busy: busy, onClose: onClose, onSubmit: submit },
            !context ? (MycoZentao.h("p", { className: "mz-note" }, "\u6B63\u5728\u8BFB\u53D6\u5DE5\u4F5C\u533A\u548C\u6A21\u578B\u2026")) : (MycoZentao.h(MycoZentao.Fragment, null,
                MycoZentao.h(MycoZentao.SelectField, { label: "\u5DE5\u4F5C\u533A", value: form.workspaceId, options: context.workspaces.map(({ id, title }) => ({ value: id, label: title })), onChange: workspaceId => patch({ workspaceId }) }),
                context.models.length > 0 && (MycoZentao.h("div", { className: "mz-grid" },
                    MycoZentao.h(MycoZentao.SelectField, { label: "\u6A21\u578B", value: form.modelKey, options: context.models.map(({ key, name, providerName }) => ({
                            value: key,
                            label: name,
                            suffix: providerName
                        })), onChange: key => patch({
                            modelKey: key,
                            effort: context.models.find(entry => entry.key === key)?.defaultEffort ?? ''
                        }) }),
                    model && model.efforts.length > 0 && (MycoZentao.h(MycoZentao.SelectField, { label: "\u601D\u8003\u5F3A\u5EA6", value: form.effort, options: [
                            ...(model.defaultEffort ? [] : [{ value: '', label: '跟随模型默认' }]),
                            ...MycoZentao.toOptions(model.efforts)
                        ], onChange: effort => patch({ effort }) })))),
                context.modelError && (MycoZentao.h("p", { className: "mz-note" },
                    "\u8BFB\u4E0D\u5230\u6A21\u578B\u5217\u8868\uFF08",
                    context.modelError,
                    "\uFF09\uFF0C\u65B0\u5BF9\u8BDD\u4F1A\u7528\u9ED8\u8BA4\u6A21\u578B\u3002")))),
            MycoZentao.h(MycoZentao.Check, { checked: form.plan, onChange: plan => patch({ plan }) }, "\u8BA1\u5212\u6A21\u5F0F\uFF1A\u5148\u51FA\u65B9\u6848\uFF0C\u6279\u51C6\u540E\u518D\u52A8\u624B"),
            MycoZentao.h(MycoZentao.Check, { checked: form.carry, onChange: carry => patch({ carry }) },
                "\u81EA\u52A8\u5E26\u5165\u4EFB\u52A1\u80CC\u666F",
                images.length ? `和 ${images.length} 张截图` : ''),
            form.carry && (MycoZentao.h(MycoZentao.Fragment, null,
                MycoZentao.h(MycoZentao.Field, { label: "\u9644\u52A0\u6307\u4EE4\uFF08\u53EF\u4E0D\u586B\uFF09" },
                    MycoZentao.h("textarea", { className: "mz-input", rows: 3, value: form.instruction, onChange: (event) => patch({ instruction: event.target.value }) })),
                MycoZentao.h("div", { className: "mz-presets" },
                    presets.map(preset => (MycoZentao.h("span", { key: preset, className: "mz-preset" },
                        MycoZentao.h("button", { type: "button", title: preset, onClick: () => patch({ instruction: preset }) }, preset),
                        MycoZentao.h("button", { type: "button", title: "\u5220\u9664\u8FD9\u6761\u9884\u8BBE", "aria-label": `删除预设：${preset}`, onClick: () => savePresets(presets.filter(entry => entry !== preset)) }, "\u00D7")))),
                    instruction && !presets.includes(instruction) && (MycoZentao.h("button", { type: "button", onClick: () => savePresets(MycoZentao.addPreset(presets, instruction)) }, "\u5B58\u4E3A\u9884\u8BBE"))),
                MycoZentao.h("p", { className: "mz-note" }, "\u5185\u5BB9\u53EA\u4F1A\u586B\u8FDB\u8F93\u5165\u6846\uFF0C\u4E0D\u4F1A\u81EA\u52A8\u53D1\u9001\u3002\u8FD9\u4E2A\u5DE5\u4F5C\u533A\u7684\u65B0\u5BF9\u8BDD\u91CC\u5982\u679C\u6709\u6CA1\u53D1\u9001\u7684\u5185\u5BB9\uFF0C\u4F1A\u88AB\u66FF\u6362\u3002"))),
            MycoZentao.h(MycoZentao.ErrorText, { text: error }),
            MycoZentao.h(MycoZentao.DialogFoot, { busy: busy, disabled: !context, submit: busy ? '正在准备…' : '打开新对话', onClose: onClose })));
    }
    MycoZentao.ChatDialog = ChatDialog;
    const ACTION_NAMES = { comment: '备注', assign: '指派', resolve: '解决' };
    const NO_RESOLUTIONS = '读不到禅道的解决方案，请稍后重试，或者到禅道里解决';
    function BugDialog(props) {
        const { item, action, onClose, onDone } = props;
        const [options, setOptions] = MycoZentao.React.useState(null);
        const [form, patch] = useForm({ resolution: '', resolvedBuild: '', duplicateBug: '', assignedTo: '', comment: '' });
        const [loading, setLoading] = MycoZentao.React.useState(action !== 'comment');
        const [busy, setBusy] = MycoZentao.React.useState(false);
        const [error, setError] = MycoZentao.React.useState('');
        MycoZentao.useLoad(async (alive) => {
            if (action === 'comment')
                return;
            try {
                const data = await MycoZentao.request('bugOptions', { id: item.id });
                if (!alive())
                    return;
                setOptions(data);
                const fixed = action === 'resolve' && data.resolutions.some(entry => entry.id === 'fixed');
                patch({
                    // 解决后通常交回创建者验证，和禅道网页的默认值一致
                    assignedTo: action === 'resolve' ? data.openedBy : data.assignedTo,
                    resolution: fixed ? 'fixed' : ''
                });
                if (action === 'resolve' && !data.resolutions.length)
                    setError(NO_RESOLUTIONS);
            }
            catch (err) {
                if (alive())
                    setError(MycoZentao.messageOf(err));
            }
            if (alive())
                setLoading(false);
        });
        function invalid() {
            if (action === 'comment')
                return form.comment.trim() ? '' : '请填写备注';
            if (action === 'assign')
                return form.assignedTo ? '' : '请选择指派给谁';
            if (!options?.resolutions.length)
                return NO_RESOLUTIONS;
            if (!form.resolution)
                return '请选择解决方案';
            if (form.resolution === 'fixed' && !form.resolvedBuild)
                return '请选择解决版本';
            if (form.resolution === 'duplicate' && !/^#?[1-9]\d*$/.test(form.duplicateBug.trim()))
                return '请填写重复的 Bug 编号';
            return '';
        }
        async function submit() {
            if (busy || loading)
                return;
            const reason = invalid();
            setError(reason);
            if (reason)
                return;
            setBusy(true);
            try {
                await MycoZentao.request(`bug${action[0].toUpperCase()}${action.slice(1)}`, { id: item.id, ...form });
                onDone();
            }
            catch (err) {
                setError(MycoZentao.messageOf(err));
                setBusy(false);
            }
        }
        return (MycoZentao.h(MycoZentao.Dialog, { title: `${ACTION_NAMES[action]} Bug #${item.id}`, subtitle: item.title, busy: busy, onClose: onClose, onSubmit: submit },
            loading && MycoZentao.h("p", { className: "mz-note" }, "\u6B63\u5728\u8BFB\u53D6\u53EF\u9009\u9879\u2026"),
            action === 'resolve' && options && (MycoZentao.h(MycoZentao.Fragment, null,
                MycoZentao.h(MycoZentao.SelectField, { label: "\u89E3\u51B3\u65B9\u6848", value: form.resolution, options: MycoZentao.toOptions(options.resolutions), onChange: resolution => {
                        // 上一个方案的提示（例如缺少 Bug 编号）不再适用
                        setError('');
                        patch({ resolution });
                    } }),
                form.resolution === 'fixed' && (MycoZentao.h(MycoZentao.SelectField, { label: "\u89E3\u51B3\u7248\u672C", value: form.resolvedBuild, options: MycoZentao.toOptions(options.builds), onChange: resolvedBuild => patch({ resolvedBuild }) })),
                form.resolution === 'duplicate' && (MycoZentao.h(MycoZentao.Field, { label: "\u91CD\u590D\u7684 Bug \u7F16\u53F7" },
                    MycoZentao.h("input", { className: "mz-input", inputMode: "numeric", placeholder: "\u4F8B\u5982 1024", value: form.duplicateBug, onChange: (event) => patch({ duplicateBug: event.target.value }) }))))),
            action !== 'comment' && options && (MycoZentao.h(MycoZentao.SelectField, { label: "\u6307\u6D3E\u7ED9", value: form.assignedTo, 
                // 这里必须选人，不给「暂不指派」
                options: MycoZentao.userOptions(options.users).slice(1), onChange: assignedTo => patch({ assignedTo }) })),
            MycoZentao.h(MycoZentao.Field, { label: action === 'comment' ? '备注' : '备注（可不填）' },
                MycoZentao.h("textarea", { className: "mz-input", rows: 5, value: form.comment, onChange: (event) => patch({ comment: event.target.value }) })),
            MycoZentao.h(MycoZentao.ErrorText, { text: error }),
            MycoZentao.h(MycoZentao.DialogFoot, { busy: busy, disabled: loading, submit: busy ? '提交中…' : '提交', onClose: onClose })));
    }
    MycoZentao.BugDialog = BugDialog;
    // ---------- 工时 ----------
    let rowKey = 0;
    const blankRow = () => ({ key: ++rowKey, date: MycoZentao.todayKey(), work: '', consumed: '', left: '' });
    function WorkhourDialog(props) {
        const { item, onClose, onChanged } = props;
        const [data, setData] = MycoZentao.React.useState(null);
        const [rows, setRows] = MycoZentao.React.useState(() => [blankRow()]);
        const [confirmId, setConfirmId] = MycoZentao.React.useState(0);
        const [loading, setLoading] = MycoZentao.React.useState(true);
        const [busy, setBusy] = MycoZentao.React.useState(false);
        const [error, setError] = MycoZentao.React.useState('');
        const change = (key, patch) => setRows(list => list.map(entry => (entry.key === key ? { ...entry, ...patch } : entry)));
        const load = async () => {
            setLoading(true);
            try {
                setData(await MycoZentao.request('workhours', { id: item.id }));
            }
            catch (err) {
                setError(MycoZentao.messageOf(err));
            }
            setLoading(false);
        };
        MycoZentao.useLoad(load);
        const run = async (job) => {
            if (busy)
                return;
            setBusy(true);
            setError('');
            try {
                await job();
                onChanged();
            }
            catch (err) {
                setError(MycoZentao.messageOf(err));
            }
            setBusy(false);
        };
        // 每行的合法性由宿主整批校验，错误里带行号
        const submit = () => run(async () => {
            await MycoZentao.request('workhoursAdd', {
                id: item.id,
                rows: rows.map(({ date, work, consumed, left }) => ({ date, work, consumed, left }))
            });
            setRows([blankRow()]);
            await load();
        });
        const remove = (effortId) => run(async () => {
            setData(await MycoZentao.request('workhoursDelete', { id: item.id, effortId }));
            setConfirmId(0);
        });
        return (MycoZentao.h(MycoZentao.Dialog, { wide: true, title: `任务 #${item.id} 工时`, subtitle: item.title, busy: busy, onClose: onClose, onSubmit: submit },
            data && (MycoZentao.h("p", { className: "mz-note" }, `预计 ${data.estimate} 小时，已消耗 ${data.consumed} 小时，剩余 ${data.left} 小时`)),
            loading && !data && MycoZentao.h("p", { className: "mz-note" }, "\u6B63\u5728\u8BFB\u53D6\u5DE5\u65F6\u8BB0\u5F55\u2026"),
            data && !data.efforts.length && MycoZentao.h("p", { className: "mz-note" }, "\u8FD8\u6CA1\u6709\u5DE5\u65F6\u8BB0\u5F55"),
            data && data.efforts.length > 0 && (MycoZentao.h("table", { className: "mz-efforts" },
                MycoZentao.h("thead", null,
                    MycoZentao.h("tr", null,
                        MycoZentao.h("th", null, "\u65E5\u671F"),
                        MycoZentao.h("th", null, "\u767B\u8BB0\u4EBA"),
                        MycoZentao.h("th", null, "\u5DE5\u4F5C\u5185\u5BB9"),
                        MycoZentao.h("th", null, "\u8017\u65F6"),
                        MycoZentao.h("th", null, "\u5269\u4F59"),
                        MycoZentao.h("th", { "aria-label": "\u64CD\u4F5C" }))),
                MycoZentao.h("tbody", null, data.efforts.map(effort => (MycoZentao.h("tr", { key: effort.id },
                    MycoZentao.h("td", null, effort.date),
                    MycoZentao.h("td", null, effort.accountName),
                    MycoZentao.h("td", { className: "mz-effort-work" }, effort.work),
                    MycoZentao.h("td", null, effort.consumed),
                    MycoZentao.h("td", null, effort.left),
                    MycoZentao.h("td", null, confirmId === effort.id ? (MycoZentao.h("span", { className: "mz-actions" },
                        MycoZentao.h("button", { type: "button", className: "mz-link danger", disabled: busy, onClick: () => void remove(effort.id) }, "\u786E\u8BA4\u5220\u9664"),
                        MycoZentao.h("button", { type: "button", className: "mz-link", disabled: busy, onClick: () => setConfirmId(0) }, "\u53D6\u6D88"))) : (MycoZentao.h("button", { type: "button", className: "mz-link", title: "\u5220\u9664", "aria-label": `删除 ${effort.date} 的工时`, disabled: busy, onClick: () => setConfirmId(effort.id) },
                        MycoZentao.h(MycoZentao.Icon, { name: "trash" })))))))))),
            MycoZentao.h("div", { className: "mz-rows" },
                MycoZentao.h("div", { className: "mz-row mz-note", "aria-hidden": "true" },
                    MycoZentao.h("span", null, "\u65E5\u671F"),
                    MycoZentao.h("span", null, "\u5DE5\u4F5C\u5185\u5BB9"),
                    MycoZentao.h("span", null, "\u8017\u65F6\uFF08\u5C0F\u65F6\uFF09"),
                    MycoZentao.h("span", null, "\u5269\u4F59\uFF08\u5C0F\u65F6\uFF09")),
                rows.map((row, index) => {
                    const control = (name, label) => ({
                        className: 'mz-input',
                        'aria-label': `第 ${index + 1} 行${label}`,
                        value: row[name],
                        onChange: (event) => change(row.key, { [name]: event.target.value })
                    });
                    return (MycoZentao.h("div", { key: row.key, className: "mz-row" },
                        MycoZentao.h("input", { type: "date", ...control('date', '日期') }),
                        MycoZentao.h("textarea", { rows: 1, ...control('work', '工作内容') }),
                        MycoZentao.h("input", { inputMode: "decimal", ...control('consumed', '耗时') }),
                        MycoZentao.h("input", { inputMode: "decimal", ...control('left', '剩余') }),
                        MycoZentao.h("button", { type: "button", className: "mz-link", title: "\u79FB\u9664", "aria-label": `移除第 ${index + 1} 行`, disabled: rows.length === 1, onClick: () => setRows(list => list.filter(entry => entry.key !== row.key)) },
                            MycoZentao.h(MycoZentao.Icon, { name: "trash" }))));
                }),
                MycoZentao.h("button", { type: "button", className: "mz-link mz-left", onClick: () => setRows(list => [...list, blankRow()]) },
                    MycoZentao.h(MycoZentao.Icon, { name: "plus", size: 14 }),
                    "\u518D\u52A0\u4E00\u884C")),
            MycoZentao.h(MycoZentao.Polish, { kind: "workhour", disabled: busy, fields: rows.map((row, index) => ({
                    key: String(row.key),
                    label: rows.length > 1 ? `第 ${index + 1} 行工作内容` : '工作内容',
                    text: row.work
                })), onApply: (key, work) => change(Number(key), { work }) }),
            MycoZentao.h("p", { className: "mz-note" }, "\u5269\u4F59\u586B 0 \u65F6\uFF0C\u7985\u9053\u53EF\u80FD\u4F1A\u628A\u4EFB\u52A1\u6539\u4E3A\u5DF2\u5B8C\u6210\u3002"),
            MycoZentao.h(MycoZentao.ErrorText, { text: error }),
            MycoZentao.h(MycoZentao.DialogFoot, { busy: busy, disabled: loading, cancel: "\u5173\u95ED", submit: busy ? '处理中…' : '保存工时', onClose: onClose })));
    }
    MycoZentao.WorkhourDialog = WorkhourDialog;
})(MycoZentao || (MycoZentao = {}));
/** 新建弹窗：建任务、提需求、提 Bug。 */
var MycoZentao;
(function (MycoZentao) {
    // ---------- 建任务 ----------
    let taskKey = 0;
    function TaskDialog(props) {
        const { item, executionId, onClose, onDone } = props;
        const isParent = item.kind === 'task';
        const [options, setOptions] = MycoZentao.React.useState(null);
        const [rows, setRows] = MycoZentao.React.useState([]);
        const [storyId, setStoryId] = MycoZentao.React.useState('');
        const [busy, setBusy] = MycoZentao.React.useState(false);
        const [error, setError] = MycoZentao.React.useState('');
        const target = {
            executionId,
            storyId: isParent ? Number(storyId) : item.id,
            parentId: isParent ? item.id : 0
        };
        const add = (from) => setRows(list => [...list, { ...MycoZentao.nextTaskRow(from, list.at(-1)), key: ++taskKey, describing: false }]);
        const change = (key, patch) => setRows(list => list.map(row => (row.key === key ? { ...row, ...patch } : row)));
        MycoZentao.useLoad(async (alive) => {
            try {
                const data = await MycoZentao.request('taskOptions', target);
                if (!alive())
                    return;
                setOptions(data);
                add(data);
            }
            catch (err) {
                if (alive())
                    setError(MycoZentao.messageOf(err));
            }
        });
        // 每行的合法性由宿主整批校验，错误里带行号
        async function submit() {
            if (busy || !options)
                return;
            setBusy(true);
            setError('');
            try {
                const { count } = await MycoZentao.request('taskCreate', {
                    ...target,
                    rows: rows.map(({ key: _key, describing: _describing, ...row }) => row)
                });
                onDone(count);
            }
            catch (err) {
                setError(MycoZentao.messageOf(err));
                setBusy(false);
            }
        }
        return (MycoZentao.h(MycoZentao.Dialog, { wide: true, title: isParent ? '建子任务' : '建任务', subtitle: `${isParent ? '父任务' : '需求'} #${item.id} ${item.title}`, busy: busy, onClose: onClose, onSubmit: submit },
            !options && !error && MycoZentao.h("p", { className: "mz-note" }, "\u6B63\u5728\u8BFB\u53D6\u53EF\u9009\u9879\u2026"),
            options && (MycoZentao.h(MycoZentao.Fragment, null,
                MycoZentao.h("p", { className: "mz-note" },
                    "\u6240\u5C5E\u8FED\u4EE3\uFF1A",
                    options.executionName),
                options.stories.length > 0 && (MycoZentao.h(MycoZentao.SelectField, { label: "\u76F8\u5173\u9700\u6C42\uFF08\u7236\u4EFB\u52A1\u6CA1\u6709\u5173\u8054\u9700\u6C42\uFF09", value: storyId, options: MycoZentao.toOptions(options.stories), onChange: setStoryId })),
                rows.map((row, index) => (MycoZentao.h("section", { key: row.key, className: "mz-new-task" },
                    MycoZentao.h("div", { className: "mz-new-head" },
                        MycoZentao.h("span", { className: "mz-note" }, index + 1),
                        MycoZentao.h("input", { className: "mz-input", maxLength: 255, autoFocus: true, placeholder: "\u4EFB\u52A1\u540D\u79F0", "aria-label": `第 ${index + 1} 行任务名称`, value: row.name, onChange: (event) => change(row.key, { name: event.target.value }) }),
                        rows.length > 1 && (MycoZentao.h("button", { type: "button", className: "mz-link", title: "\u79FB\u9664", "aria-label": `移除第 ${index + 1} 行`, onClick: () => setRows(list => list.filter(entry => entry.key !== row.key)) },
                            MycoZentao.h(MycoZentao.Icon, { name: "trash" })))),
                    MycoZentao.h("div", { className: "mz-new-fields" },
                        MycoZentao.h(MycoZentao.SelectField, { label: "\u7C7B\u578B", value: row.type, options: MycoZentao.toOptions(options.types), onChange: type => change(row.key, { type }) }),
                        MycoZentao.h(MycoZentao.SelectField, { label: "\u6307\u6D3E\u7ED9", value: row.assignedTo, options: MycoZentao.userOptions(options.members), onChange: assignedTo => change(row.key, { assignedTo }) }),
                        MycoZentao.h(MycoZentao.Field, { label: "\u9884\u8BA1\uFF08\u5C0F\u65F6\uFF09" },
                            MycoZentao.h("input", { className: "mz-input", inputMode: "decimal", value: row.estimate, onChange: (event) => change(row.key, { estimate: event.target.value }) })),
                        MycoZentao.h(MycoZentao.Field, { label: "\u9884\u8BA1\u5F00\u59CB" },
                            MycoZentao.h("input", { className: "mz-input", type: "date", value: row.estStarted, onChange: (event) => change(row.key, { estStarted: event.target.value }) })),
                        MycoZentao.h(MycoZentao.Field, { label: "\u622A\u6B62\u65E5\u671F" },
                            MycoZentao.h("input", { className: "mz-input", type: "date", min: row.estStarted, value: row.deadline, onChange: (event) => change(row.key, { deadline: event.target.value }) }))),
                    row.describing ? (MycoZentao.h("textarea", { className: "mz-input", rows: 3, autoFocus: true, placeholder: "\u4EFB\u52A1\u63CF\u8FF0", "aria-label": `第 ${index + 1} 行任务描述`, value: row.desc, onChange: (event) => change(row.key, { desc: event.target.value }) })) : (MycoZentao.h("button", { type: "button", className: "mz-link mz-left", onClick: () => change(row.key, { describing: true }) },
                        MycoZentao.h(MycoZentao.Icon, { name: "comment", size: 14 }),
                        "\u586B\u5199\u63CF\u8FF0"))))),
                MycoZentao.h("button", { type: "button", className: "mz-link mz-left", onClick: () => add(options) },
                    MycoZentao.h(MycoZentao.Icon, { name: "plus", size: 14 }),
                    "\u518D\u52A0\u4E00\u4E2A\u4EFB\u52A1"))),
            MycoZentao.h(MycoZentao.ErrorText, { text: error }),
            MycoZentao.h(MycoZentao.DialogFoot, { busy: busy, disabled: !options, submit: busy ? '创建中…' : rows.length > 1 ? `创建 ${rows.length} 个任务` : '创建', onClose: onClose })));
    }
    MycoZentao.TaskDialog = TaskDialog;
    /** 按产品读可选项，收附件，提交。失败时保留已填内容，也不自动重试。 */
    function useCreate(name, onDone) {
        const [options, setOptions] = MycoZentao.React.useState(null);
        const [loading, setLoading] = MycoZentao.React.useState(false);
        const [busy, setBusy] = MycoZentao.React.useState(false);
        const [error, setError] = MycoZentao.React.useState('');
        const [uploads, setUploads] = MycoZentao.React.useState({ files: [], error: '' });
        const next = MycoZentao.React.useRef(MycoZentao.latestOnly());
        const pasted = MycoZentao.React.useRef(0);
        async function load(query, loaded) {
            const current = next.current();
            setLoading(true);
            setError('');
            try {
                const data = await MycoZentao.request(`${name}CreateOptions`, query);
                if (!current())
                    return;
                setOptions(data);
                loaded(data);
            }
            catch (err) {
                if (!current())
                    return;
                // 不能让别的产品的选项留在这个产品下面
                setOptions(null);
                setError(MycoZentao.messageOf(err));
            }
            setLoading(false);
        }
        const addFiles = (added) => setUploads(last => MycoZentao.addUploads(last.files, added));
        const removeFile = (index) => setUploads(last => ({ files: last.files.filter((_, at) => at !== index), error: '' }));
        /** 截图直接粘贴成附件。从文档里复制的文字也会带一张图，那时按文字处理。 */
        function onPaste(event) {
            const data = event.clipboardData;
            const images = [...data.files].filter(file => file.type.startsWith('image/'));
            if (!images.length || data.getData('text/plain'))
                return;
            event.preventDefault();
            // 粘贴来的都叫 image.png，不改名没法区分
            addFiles(images.map(file => new File([file], `截图${++pasted.current}.${file.type.split('/')[1] || 'png'}`, { type: file.type })));
        }
        async function submit(body) {
            if (busy || loading || !options)
                return;
            setBusy(true);
            setError('');
            try {
                const files = await Promise.all(uploads.files.map(async (file) => ({ name: file.name, type: file.type, data: await MycoZentao.readBase64(file) })));
                onDone(await MycoZentao.request(`${name}Create`, { ...body, files }, { upload: true }));
            }
            catch (err) {
                setError(MycoZentao.messageOf(err));
                setBusy(false);
            }
        }
        const blocked = busy || loading || !options;
        const picker = (MycoZentao.h(MycoZentao.FilePicker, { files: uploads.files, error: uploads.error, onAdd: addFiles, onRemove: removeFile }));
        return { options, loading, busy, blocked, error, setError, load, onPaste, submit, picker };
    }
    /** 产品、分支、模块三个下拉，两个弹窗一样。 */
    function ScopeFields(props) {
        const { products, scope, options, onScope } = props;
        return (MycoZentao.h("div", { className: "mz-grid" },
            MycoZentao.h(MycoZentao.SelectField, { label: "\u6240\u5C5E\u4EA7\u54C1", required: true, value: scope.productId, options: MycoZentao.toOptions(products), 
                // 分支是各产品自己的，换产品后由宿主重新给默认值
                onChange: productId => onScope({ productId, branch: '' }) }),
            options && options.branches.length > 0 && (MycoZentao.h(MycoZentao.SelectField, { label: `所属${options.branchLabel}`, required: true, value: scope.branch, options: MycoZentao.toOptions(options.branches), onChange: branch => onScope({ branch }) })),
            options && (MycoZentao.h(MycoZentao.SelectField, { label: "\u6240\u5C5E\u6A21\u5757", required: props.moduleRequired, value: props.module, options: MycoZentao.toOptions(props.modules), onChange: props.onModule }))));
    }
    // ---------- 提需求 ----------
    function StoryDialog(props) {
        const { products, executionId, executionName, onClose } = props;
        const [scope, setScope] = MycoZentao.React.useState({ productId: String(props.product), branch: '' });
        const [join, setJoin] = MycoZentao.React.useState(true);
        const [form, patch] = MycoZentao.useForm({
            module: '',
            title: '',
            reviewers: [],
            assignedTo: '',
            category: '',
            pri: '',
            estimate: '',
            spec: '',
            verify: ''
        });
        const create = useCreate('story', props.onDone);
        const { options, busy } = create;
        const load = (change = {}) => {
            const next = { ...scope, ...change };
            setScope(next);
            return create.load({ executionId, ...next, productId: Number(next.productId) }, data => {
                setScope(last => ({ ...last, branch: data.branch }));
                patch(last => {
                    const reviewers = last.reviewers.filter(account => data.reviewers.some(user => user.account === account));
                    return {
                        module: MycoZentao.keepChoice(last.module, data.modules, data.module || '0'),
                        category: MycoZentao.keepChoice(last.category, data.categories, data.category),
                        pri: MycoZentao.keepChoice(last.pri, data.pris, data.pri),
                        reviewers: reviewers.length ? reviewers : data.reviewer
                    };
                });
            });
        };
        MycoZentao.useLoad(() => load());
        /** 必填项跟随禅道后台的设置。 */
        const need = (name) => options?.required.includes(name) ?? false;
        function submit(draft) {
            const checks = [
                // 根模块「/」的编号是 0，禅道也当作没选
                ['所属模块', need('module'), Number(form.module) > 0],
                ['需求名称', true, Boolean(form.title.trim())],
                ['评审人', need('reviewer'), form.reviewers.length > 0],
                ['指派给', need('assignedTo'), Boolean(form.assignedTo)],
                ['类别', need('category'), Boolean(form.category)],
                ['优先级', need('pri'), Boolean(form.pri)],
                ['预计', need('estimate'), Number(form.estimate) > 0],
                ['描述', need('spec'), Boolean(form.spec.trim())],
                ['验收标准', need('verify'), Boolean(form.verify.trim())]
            ];
            const empty = checks.filter(([, required, filled]) => required && !filled).map(([label]) => label);
            if (empty.length)
                return create.setError(`还没有填写：${empty.join('、')}`);
            const { productId, branch } = scope;
            void create.submit({ executionId, productId: Number(productId), branch, join, story: { ...form, draft } });
        }
        return (MycoZentao.h(MycoZentao.Dialog, { wide: true, title: "\u63D0\u9700\u6C42", busy: busy, onClose: onClose, onSubmit: () => submit(false), onPaste: create.onPaste },
            MycoZentao.h(ScopeFields, { products: products, scope: scope, options: options, modules: options?.modules ?? [], module: form.module, moduleRequired: need('module'), onScope: change => void load(change), onModule: module => patch({ module }) }),
            create.loading && !options && MycoZentao.h("p", { className: "mz-note" }, "\u6B63\u5728\u8BFB\u53D6\u53EF\u9009\u9879\u2026"),
            options && (MycoZentao.h(MycoZentao.Fragment, null,
                MycoZentao.h(MycoZentao.Field, { label: "\u9700\u6C42\u540D\u79F0", required: true },
                    MycoZentao.h("input", { className: "mz-input", maxLength: 255, value: form.title, onChange: (event) => patch({ title: event.target.value }) })),
                MycoZentao.h("div", { className: "mz-grid" },
                    need('reviewer') && (MycoZentao.h(MycoZentao.Field, { plain: true, label: "\u8BC4\u5BA1\u4EBA", required: true },
                        MycoZentao.h(MycoZentao.MultiSelect, { noun: "\u8BC4\u5BA1\u4EBA", options: options.reviewers.map(user => ({ id: user.account, name: user.name })), value: form.reviewers, onChange: reviewers => patch({ reviewers }) }))),
                    MycoZentao.h(MycoZentao.SelectField, { label: "\u6307\u6D3E\u7ED9", required: need('assignedTo'), value: form.assignedTo, options: MycoZentao.userOptions(options.users), onChange: assignedTo => patch({ assignedTo }) }),
                    MycoZentao.h(MycoZentao.SelectField, { label: "\u7C7B\u522B", required: need('category'), value: form.category, options: MycoZentao.toOptions(options.categories), onChange: category => patch({ category }) }),
                    MycoZentao.h(MycoZentao.SelectField, { label: "\u4F18\u5148\u7EA7", required: need('pri'), value: form.pri, options: MycoZentao.toOptions(options.pris), onChange: pri => patch({ pri }) }),
                    MycoZentao.h(MycoZentao.Field, { label: "\u9884\u8BA1\uFF08\u5C0F\u65F6\uFF09", required: need('estimate') },
                        MycoZentao.h("input", { className: "mz-input", inputMode: "decimal", value: form.estimate, onChange: (event) => patch({ estimate: event.target.value }) }))),
                MycoZentao.h(MycoZentao.Field, { label: "\u63CF\u8FF0", required: need('spec') },
                    MycoZentao.h("textarea", { className: "mz-input", rows: 5, placeholder: "\u4F5C\u4E3A\u4E00\u540D<\u67D0\u79CD\u7C7B\u578B\u7684\u7528\u6237>\uFF0C\u6211\u5E0C\u671B<\u8FBE\u6210\u67D0\u4E9B\u76EE\u7684>\uFF0C\u8FD9\u6837\u53EF\u4EE5<\u5F00\u53D1\u7684\u4EF7\u503C>\u3002", value: form.spec, onChange: (event) => patch({ spec: event.target.value }) })),
                MycoZentao.h(MycoZentao.Field, { label: "\u9A8C\u6536\u6807\u51C6", required: need('verify') },
                    MycoZentao.h("textarea", { className: "mz-input", rows: 3, value: form.verify, onChange: (event) => patch({ verify: event.target.value }) })),
                MycoZentao.h(MycoZentao.Polish, { kind: "story", disabled: busy, fields: [
                        { key: 'title', label: '需求名称', text: form.title },
                        { key: 'spec', label: '描述', text: form.spec },
                        { key: 'verify', label: '验收标准', text: form.verify }
                    ], onApply: (key, text) => patch({ [key]: text }) }),
                create.picker,
                MycoZentao.h(MycoZentao.Check, { checked: join, onChange: setJoin },
                    "\u540C\u65F6\u52A0\u5165\u8FED\u4EE3\u300C",
                    executionName,
                    "\u300D"))),
            MycoZentao.h(MycoZentao.ErrorText, { text: create.error }),
            MycoZentao.h(MycoZentao.DialogFoot, { busy: busy, disabled: create.blocked, submit: busy ? '提交中…' : '提交', onClose: onClose },
                MycoZentao.h("button", { type: "button", className: "mz-btn", disabled: create.blocked, onClick: () => submit(true) }, "\u5B58\u4E3A\u8349\u7A3F"))));
    }
    MycoZentao.StoryDialog = StoryDialog;
    // ---------- 提 Bug ----------
    const STEPS = '[步骤]\n\n[结果]\n\n[期望]\n';
    function BugCreateDialog(props) {
        const { products, executionId, onClose } = props;
        const [scope, setScope] = MycoZentao.React.useState({
            productId: String(props.product),
            branch: '',
            allBuilds: false,
            allUsers: false
        });
        // 类型、严重程度、优先级的初始值和步骤模板都与禅道一致
        const [form, patch] = MycoZentao.useForm({
            module: '',
            title: '',
            openedBuild: '',
            assignedTo: '',
            deadline: '',
            type: 'codeerror',
            severity: '3',
            pri: '3',
            steps: STEPS
        });
        const create = useCreate('bug', props.onDone);
        const { options, busy } = create;
        const load = (change = {}) => {
            const next = { ...scope, ...change };
            setScope(next);
            return create.load({ executionId, ...next, productId: Number(next.productId) }, data => {
                setScope(last => ({ ...last, branch: data.branch }));
                const users = data.users.map(user => ({ id: user.account }));
                patch(last => ({
                    module: MycoZentao.keepChoice(last.module, data.modules, data.module || '0'),
                    openedBuild: MycoZentao.keepChoice(last.openedBuild, data.builds, data.builds.length === 1 ? data.builds[0].id : ''),
                    assignedTo: MycoZentao.keepChoice(last.assignedTo, users, data.assignedTo),
                    type: MycoZentao.keepChoice(last.type, data.types, data.types[0]?.id),
                    severity: MycoZentao.keepChoice(last.severity, data.severities, data.severities[0]?.id),
                    pri: MycoZentao.keepChoice(last.pri, data.pris, data.pris[0]?.id)
                }));
            });
        };
        MycoZentao.useLoad(() => load());
        function submit() {
            const empty = [
                !form.title.trim() && 'Bug 标题',
                !form.openedBuild && '影响版本',
                !form.deadline && '截止日期'
            ].filter(Boolean);
            if (empty.length)
                return create.setError(`还没有填写：${empty.join('、')}`);
            const { productId, branch } = scope;
            void create.submit({ executionId, productId: Number(productId), branch, bug: form });
        }
        return (MycoZentao.h(MycoZentao.Dialog, { wide: true, title: "\u63D0 Bug", busy: busy, onClose: onClose, onSubmit: submit, onPaste: create.onPaste },
            MycoZentao.h(ScopeFields, { products: products, scope: scope, options: options, modules: options?.modules ?? [], module: form.module, onScope: change => void load(change), onModule: module => patch({ module }) }),
            create.loading && !options && MycoZentao.h("p", { className: "mz-note" }, "\u6B63\u5728\u8BFB\u53D6\u53EF\u9009\u9879\u2026"),
            options && (MycoZentao.h(MycoZentao.Fragment, null,
                MycoZentao.h("p", { className: "mz-note" }, `所属项目：${options.projectName || '无'}　所属迭代：${options.executionName}`),
                MycoZentao.h(MycoZentao.Field, { label: "Bug \u6807\u9898", required: true },
                    MycoZentao.h("input", { className: "mz-input", maxLength: 255, value: form.title, onChange: (event) => patch({ title: event.target.value }) })),
                MycoZentao.h("div", { className: "mz-grid" },
                    MycoZentao.h(MycoZentao.SelectField, { label: "\u5F71\u54CD\u7248\u672C", required: true, extra: MycoZentao.h(MycoZentao.Check, { title: "\u4E0D\u9650\u4E8E\u5F53\u524D\u8FED\u4EE3\u7684\u7248\u672C", checked: scope.allBuilds, onChange: allBuilds => void load({ allBuilds }) }, "\u6240\u6709"), value: form.openedBuild, options: MycoZentao.toOptions(options.builds), onChange: openedBuild => patch({ openedBuild }) }),
                    MycoZentao.h(MycoZentao.SelectField, { label: "\u6307\u6D3E\u7ED9", extra: MycoZentao.h(MycoZentao.Check, { title: "\u4E0D\u9650\u4E8E\u5F53\u524D\u8FED\u4EE3\u7684\u6210\u5458", checked: scope.allUsers, onChange: allUsers => void load({ allUsers }) }, "\u6240\u6709"), value: form.assignedTo, options: MycoZentao.userOptions(options.users), onChange: assignedTo => patch({ assignedTo }) }),
                    MycoZentao.h(MycoZentao.Field, { label: "\u622A\u6B62\u65E5\u671F", required: true },
                        MycoZentao.h("input", { className: "mz-input", type: "date", value: form.deadline, onChange: (event) => patch({ deadline: event.target.value }) }))),
                MycoZentao.h("div", { className: "mz-grid" },
                    MycoZentao.h(MycoZentao.SelectField, { label: "Bug \u7C7B\u578B", value: form.type, options: MycoZentao.toOptions(options.types), onChange: type => patch({ type }) }),
                    MycoZentao.h(MycoZentao.SelectField, { label: "\u4E25\u91CD\u7A0B\u5EA6", value: form.severity, options: MycoZentao.toOptions(options.severities), onChange: severity => patch({ severity }) }),
                    MycoZentao.h(MycoZentao.SelectField, { label: "\u4F18\u5148\u7EA7", value: form.pri, options: MycoZentao.toOptions(options.pris), onChange: pri => patch({ pri }) })),
                MycoZentao.h(MycoZentao.Field, { label: "\u91CD\u73B0\u6B65\u9AA4" },
                    MycoZentao.h("textarea", { className: "mz-input", rows: 9, value: form.steps, onChange: (event) => patch({ steps: event.target.value }) })),
                MycoZentao.h(MycoZentao.Polish, { kind: "bug", disabled: busy, fields: [
                        { key: 'title', label: 'Bug 标题', text: form.title },
                        // 没动过的模板没有可润色的内容
                        { key: 'steps', label: '重现步骤', text: form.steps.trim() === STEPS.trim() ? '' : form.steps }
                    ], onApply: (key, text) => patch({ [key]: text }) }),
                create.picker)),
            MycoZentao.h(MycoZentao.ErrorText, { text: create.error }),
            MycoZentao.h(MycoZentao.DialogFoot, { busy: busy, disabled: create.blocked, submit: busy ? '提交中…' : '提交', onClose: onClose })));
    }
    MycoZentao.BugCreateDialog = BugCreateDialog;
})(MycoZentao || (MycoZentao = {}));
/** 右侧的条目详情。 */
var MycoZentao;
(function (MycoZentao) {
    function Detail(props) {
        const { panel, onAct } = props;
        const { detail, detailError } = panel;
        const item = detail?.item;
        const mismatch = item?.kind === 'task' ? panel.mismatches[item.id] : undefined;
        const kind = item && (item.isParent ? '父任务' : item.parentId ? '子任务' : MycoZentao.KIND_NAMES[item.kind]);
        return (MycoZentao.h("section", { className: "mz-detail", "aria-label": "\u6761\u76EE\u8BE6\u60C5" },
            MycoZentao.h("div", { className: "mz-detail-top" },
                MycoZentao.h("p", { className: "mz-note" }, item ? `${kind} #${item.id}` : ''),
                MycoZentao.h("button", { type: "button", className: "mz-btn icon", title: "\u5173\u95ED\u8BE6\u60C5", "aria-label": "\u5173\u95ED\u8BE6\u60C5", onClick: () => panel.clearDetail() },
                    MycoZentao.h(MycoZentao.Icon, { name: "close" }))),
            detailError && (MycoZentao.h("div", { className: "mz-actions" },
                MycoZentao.h(MycoZentao.ErrorText, { text: detailError }),
                MycoZentao.h("button", { type: "button", className: "mz-btn", onClick: () => void panel.reloadDetail() },
                    MycoZentao.h(MycoZentao.Icon, { name: "refresh" }),
                    "\u91CD\u8BD5"))),
            panel.loadingDetail && !detail && MycoZentao.h("p", { className: "mz-empty" }, "\u6B63\u5728\u8BFB\u53D6\u8BE6\u60C5\u2026"),
            detail && item && (MycoZentao.h(MycoZentao.Fragment, null,
                MycoZentao.h("header", null,
                    MycoZentao.h("h2", null,
                        MycoZentao.h(MycoZentao.OverTag, { item: item }),
                        MycoZentao.h(MycoZentao.MismatchTag, { mismatch: mismatch }),
                        item.title),
                    MycoZentao.h(MycoZentao.ItemActions, { item: item, waiting: detail.taskHours === 'pending' ? '正在读取任务，读完就可以新建' : '', onAct: name => onAct(name, item) }),
                    mismatch && MycoZentao.h("p", { className: "mz-warn" },
                        "\u7236\u5B50\u4EFB\u52A1\u5E94\u8BE5\u5C5E\u4E8E\u540C\u4E00\u4E2A\u9700\u6C42\uFF0C\u8FD9\u91CC\u4E0D\u4E00\u81F4\uFF1A",
                        mismatch.text,
                        "\u3002"),
                    item.isParent && (MycoZentao.h("p", { className: "mz-note" }, "\u7236\u4EFB\u52A1\u53EA\u662F\u6C47\u603B\uFF0C\u5DE5\u65F6\u7531\u5B50\u4EFB\u52A1\u7D2F\u52A0\u3002\u8981\u767B\u8BB0\u5DE5\u65F6\uFF0C\u8BF7\u6253\u5F00\u4E0B\u9762\u7684\u5B50\u4EFB\u52A1\u3002"))),
                MycoZentao.h(DetailBody, { panel: panel, detail: detail })))));
    }
    MycoZentao.Detail = Detail;
    /** 需求下任务的指派人和工时读到了没有。 */
    function hoursNote({ taskHours, unread }) {
        if (taskHours === 'pending')
            return '正在读取指派人和工时…';
        if (taskHours === 'failed')
            return '指派人和工时没有读到。';
        return taskHours === 'partial' ? `有 ${unread?.length} 个任务的指派人和工时没有读到。` : '';
    }
    function DetailBody({ panel, detail }) {
        const { item, links } = detail;
        const note = hoursNote(detail);
        const text = (title, parts) => parts.length > 0 && (MycoZentao.h("section", null,
            MycoZentao.h("h3", null, title),
            MycoZentao.h(MycoZentao.RichText, { parts: parts })));
        return (MycoZentao.h(MycoZentao.Fragment, null,
            MycoZentao.h("dl", { className: "mz-fields" }, MycoZentao.detailFields(detail).map(field => (MycoZentao.h(MycoZentao.React.Fragment, { key: field.label },
                MycoZentao.h("dt", null, field.label),
                MycoZentao.h("dd", null, field.value))))),
            (links.storyId > 0 || links.parentId > 0) && (MycoZentao.h("div", { className: "mz-actions" },
                links.storyId > 0 && (MycoZentao.h("button", { type: "button", className: "mz-link", onClick: () => void panel.select('story', links.storyId) }, "\u67E5\u770B\u5173\u8054\u9700\u6C42")),
                links.parentId > 0 && (MycoZentao.h("button", { type: "button", className: "mz-link", onClick: () => void panel.select('task', links.parentId) }, "\u67E5\u770B\u7236\u4EFB\u52A1")))),
            text('描述', detail.desc),
            text('重现步骤', detail.steps),
            detail.files.length > 0 && (MycoZentao.h("section", null,
                MycoZentao.h("h3", null,
                    "\u9644\u4EF6\uFF08",
                    detail.files.length,
                    "\uFF09"),
                MycoZentao.h(MycoZentao.Attachments, { files: detail.files, saves: panel.saves, onSave: file => void panel.saveFile(file) }),
                MycoZentao.h(MycoZentao.Images, { images: detail.images }))),
            detail.tasks.length > 0 && (MycoZentao.h("section", null,
                MycoZentao.h("h3", null,
                    item.kind === 'story' ? '需求下的任务' : '子任务',
                    "\uFF08",
                    detail.tasks.length,
                    "\uFF09"),
                note && (MycoZentao.h("p", { className: "mz-note" },
                    note,
                    detail.taskHours !== 'pending' && (MycoZentao.h("button", { type: "button", className: "mz-link", onClick: () => void panel.reloadDetail() }, "\u91CD\u8BD5")))),
                MycoZentao.nestTasks(detail.tasks, detail.tasks).map(task => (MycoZentao.h("button", { key: task.id, type: "button", className: "mz-task", style: task.depth ? { paddingLeft: 10 + task.depth * 20 } : undefined, onClick: () => void panel.select('task', task.id) },
                    MycoZentao.h("span", { className: "mz-task-title" },
                        MycoZentao.h(MycoZentao.OverTag, { item: task }),
                        MycoZentao.h(MycoZentao.MismatchTag, { mismatch: panel.mismatches[task.id] }),
                        task.isParent && MycoZentao.h("span", { className: "mz-tag parent" }, "\u7236\u4EFB\u52A1"),
                        `#${task.id} ${task.title}`),
                    !MycoZentao.hoursUnread(detail, task.id) && MycoZentao.h("span", null, task.assignedTo || '未指派'),
                    MycoZentao.h("span", null, task.statusName),
                    !MycoZentao.hoursUnread(detail, task.id) && MycoZentao.h("span", null, `消耗 ${task.consumed} / 剩余 ${task.left}`)))))),
            detail.actions.length > 0 && (MycoZentao.h("section", null,
                MycoZentao.h("h3", null, "\u6700\u8FD1\u52A8\u6001"),
                detail.actionsOmitted > 0 && (MycoZentao.h("p", { className: "mz-note" },
                    "\u66F4\u65E9\u7684 ",
                    detail.actionsOmitted,
                    " \u6761\u6CA1\u6709\u663E\u793A\uFF0C\u53EF\u4EE5\u5728\u7985\u9053\u91CC\u67E5\u770B\u3002")),
                detail.actions.map((action, index) => (MycoZentao.h("div", { key: index, className: "mz-action" },
                    MycoZentao.h("p", { className: "mz-note" }, `${action.date} ${action.actor}`),
                    MycoZentao.h(MycoZentao.RichText, { parts: action.content }))))))));
    }
})(MycoZentao || (MycoZentao = {}));
/** 「总结」标签：选一段时间，把自己的日报归纳成周报。 */
var MycoZentao;
(function (MycoZentao) {
    const PERIODS = [
        { value: 'this', label: '本周' },
        { value: 'last', label: '上周' },
        { value: 'custom', label: '自定义' }
    ];
    function Summary({ weekly }) {
        const { period, range, draft, step, error, model } = weekly;
        const [confirming, setConfirming] = MycoZentao.React.useState(false);
        const busy = Boolean(step);
        const text = draft?.text ?? '';
        const label = model?.label ?? '…';
        MycoZentao.React.useEffect(() => {
            const sync = () => weekly.sync();
            sync();
            void weekly.readModel();
            window.addEventListener('focus', sync);
            document.addEventListener('visibilitychange', sync);
            return () => {
                window.removeEventListener('focus', sync);
                document.removeEventListener('visibilitychange', sync);
            };
        }, []);
        MycoZentao.React.useEffect(() => setConfirming(false), [range.from, range.to]);
        const start = () => {
            setConfirming(false);
            void weekly.generate();
        };
        const copy = async () => MycoZentao.toast((await MycoZentao.copyText(text)) ? '已复制周报' : '没有复制成功，请选中内容后手动复制');
        const date = (name, title) => (MycoZentao.h("input", { type: "date", className: "mz-input mz-date", "aria-label": title, disabled: busy, value: weekly.custom[name], onChange: (event) => weekly.setCustom({ [name]: event.target.value }) }));
        return (MycoZentao.h("div", { className: "mz-summary" },
            MycoZentao.h("div", { className: "mz-actions" },
                MycoZentao.h(MycoZentao.Select, { label: "\u5468\u671F", className: "small", disabled: busy, value: period, options: PERIODS, onChange: value => weekly.setPeriod(value) }),
                period === 'custom' ? (MycoZentao.h(MycoZentao.Fragment, null,
                    date('from', '开始日期'),
                    MycoZentao.h("span", null, "\u81F3"),
                    date('to', '结束日期'))) : (MycoZentao.h("span", { className: "mz-note" }, `${range.from} 至 ${range.to}`)),
                step ? (MycoZentao.h(MycoZentao.Fragment, null,
                    MycoZentao.h("span", { className: "mz-note", role: "status" }, step === 'read' ? '正在读取禅道里的日报…' : `${label} 正在归纳…`),
                    MycoZentao.h("button", { type: "button", className: "mz-btn", onClick: () => weekly.cancel() },
                        MycoZentao.h(MycoZentao.Icon, { name: "close" }),
                        "\u53D6\u6D88"))) : confirming ? (MycoZentao.h(MycoZentao.Fragment, null,
                    MycoZentao.h("span", null, "\u91CD\u65B0\u751F\u6210\u4F1A\u8986\u76D6\u4E0B\u9762\u7684\u5185\u5BB9"),
                    MycoZentao.h("button", { type: "button", className: "mz-btn accent", onClick: start }, "\u8986\u76D6"),
                    MycoZentao.h("button", { type: "button", className: "mz-btn", onClick: () => setConfirming(false) }, "\u4E0D\u8986\u76D6"))) : (MycoZentao.h("button", { type: "button", className: "mz-btn accent", disabled: !model, onClick: () => (text.trim() ? setConfirming(true) : start()) },
                    MycoZentao.h(MycoZentao.Icon, { name: text.trim() ? 'refresh' : 'sparkle' }),
                    text.trim() ? '重新生成' : '生成周报'))),
            MycoZentao.h("p", { className: "mz-note" },
                "\u6839\u636E\u4F60\u5728\u7985\u9053\u91CC\u586B\u7684\u65E5\u62A5\u5F52\u7EB3\uFF0C\u65E5\u62A5\u5185\u5BB9\u4F1A\u53D1\u7ED9\u6A21\u578B ",
                label,
                "\u3002"),
            MycoZentao.h(MycoZentao.ErrorText, { text: error }),
            draft && (MycoZentao.h(MycoZentao.Fragment, null,
                !draft.written && MycoZentao.h("p", { className: "mz-warn" }, "\u6CA1\u6709\u7ECF\u8FC7 AI \u5F52\u7EB3\uFF0C\u4E0B\u9762\u6309\u5468\u62A5\u7684\u683C\u5F0F\u5217\u51FA\u65E5\u62A5\u539F\u6587\u3002"),
                [...draft.facts.warnings, ...draft.warnings].map(warning => (MycoZentao.h("p", { key: warning, className: "mz-warn" }, warning))),
                MycoZentao.h("textarea", { className: "mz-input mz-summary-text", "aria-label": "\u5468\u62A5\u5185\u5BB9", spellCheck: false, readOnly: busy, value: text, onChange: (event) => weekly.setText(event.target.value) }),
                weekly.unsaved && MycoZentao.h(MycoZentao.ErrorText, { text: "\u672C\u673A\u5B58\u4E0D\u4E0B\u4E86\uFF0C\u8FD9\u4EFD\u5468\u62A5\u5207\u8D70\u5C31\u4F1A\u4E22\uFF0C\u8BF7\u5148\u590D\u5236" }),
                MycoZentao.h("div", { className: "mz-actions" },
                    MycoZentao.h("button", { type: "button", className: "mz-btn", disabled: !text.trim(), onClick: () => void copy() },
                        MycoZentao.h(MycoZentao.Icon, { name: "copy" }),
                        "\u590D\u5236"),
                    MycoZentao.h("span", { className: "mz-note" }, "\u53EF\u4EE5\u76F4\u63A5\u4FEE\u6539\u3002\u53EA\u5B58\u5728\u672C\u673A\uFF0C\u4E0D\u4F1A\u5199\u5230\u7985\u9053\uFF0C\u9000\u51FA\u7985\u9053\u767B\u5F55\u65F6\u4F1A\u5220\u9664")),
                MycoZentao.h(Basis, { facts: draft.facts })))));
    }
    MycoZentao.Summary = Summary;
    /** 周报是根据哪些日报写的，供核对。 */
    function Basis({ facts }) {
        return (MycoZentao.h("details", { className: "mz-basis" },
            MycoZentao.h("summary", null,
                "\u4F9D\u636E\uFF1A",
                MycoZentao.basisText(facts)),
            facts.tasks.map(task => (MycoZentao.h("div", { key: task.id, className: "mz-basis-task" },
                MycoZentao.h("div", null,
                    `任务 #${task.id} ${task.name} `,
                    task.bugId > 0 ? (MycoZentao.h("span", { className: "mz-note" }, `来自 Bug #${task.bugId}`)) : (task.storyId > 0 && MycoZentao.h("span", { className: "mz-note" }, `需求 #${task.storyId} ${task.storyTitle}`))),
                task.logs.map((log, index) => (MycoZentao.h("div", { key: index, className: "mz-basis-log" },
                    MycoZentao.h("span", { className: "mz-note" }, `${log.date.slice(5)}，${log.hours} 小时`),
                    MycoZentao.h("span", null, log.work))))))),
            facts.bugs.map(bug => (MycoZentao.h("div", { key: `bug${bug.id}`, className: "mz-basis-task" }, `解决 Bug #${bug.id} ${bug.title}${bug.resolution && `（${bug.resolution}）`}`)))));
    }
})(MycoZentao || (MycoZentao = {}));
/** 禅道整页：登录表单，或者迭代、列表和详情。 */
var MycoZentao;
(function (MycoZentao) {
    let store;
    function ZentaoPage() {
        const panel = (store ??= new MycoZentao.PanelStore());
        const [, render] = MycoZentao.React.useState(0);
        MycoZentao.React.useEffect(() => panel.open(() => render(count => count + 1)), []);
        return (MycoZentao.h("div", { className: "mz-theme mz-page" }, !panel.ready ? (MycoZentao.h("p", { className: "mz-empty" }, "\u6B63\u5728\u52A0\u8F7D\u2026")) : !panel.status ? (MycoZentao.h(ScopeError, { text: panel.scopeError, onRetry: () => panel.retryInit() })) : panel.needLogin ? (MycoZentao.h(Login, { panel: panel })) : (MycoZentao.h(Workbench, { panel: panel }))));
    }
    MycoZentao.ZentaoPage = ZentaoPage;
    function ScopeError({ text, onRetry }) {
        return (MycoZentao.h("p", { className: "mz-error", role: "alert" },
            text,
            MycoZentao.h("button", { type: "button", className: "mz-btn", onClick: onRetry },
                MycoZentao.h(MycoZentao.Icon, { name: "refresh" }),
                "\u91CD\u8BD5")));
    }
    function Login({ panel }) {
        const [form, patch] = MycoZentao.useForm({
            baseUrl: panel.status?.baseUrl ?? '',
            account: panel.status?.account ?? '',
            password: ''
        });
        const [busy, setBusy] = MycoZentao.React.useState(false);
        const [error, setError] = MycoZentao.React.useState('');
        async function submit(event) {
            event.preventDefault();
            if (busy)
                return;
            const reason = !form.account.trim() ? '请填写账号' : !form.password ? '请填写密码' : '';
            setError(reason);
            if (reason)
                return;
            setBusy(true);
            try {
                await panel.login(form);
            }
            catch (err) {
                setError(MycoZentao.messageOf(err));
                setBusy(false);
            }
        }
        const input = (name, extra) => (MycoZentao.h("input", { className: "mz-input", autoComplete: "off", value: form[name], onChange: (event) => patch({ [name]: event.target.value }), ...extra }));
        return (MycoZentao.h("form", { className: "mz-login", onSubmit: submit },
            MycoZentao.h("h2", null, "\u767B\u5F55\u7985\u9053"),
            MycoZentao.h("p", { className: "mz-note" }, "\u8D26\u53F7\u5BC6\u7801\u53EA\u4FDD\u5B58\u5728\u672C\u673A\uFF0C\u7528\u4E8E\u4F1A\u8BDD\u5931\u6548\u540E\u81EA\u52A8\u91CD\u65B0\u767B\u5F55\u3002"),
            MycoZentao.h(MycoZentao.ErrorText, { text: panel.loginHint }),
            MycoZentao.h(MycoZentao.Field, { label: "\u7985\u9053\u5730\u5740" }, input('baseUrl', { placeholder: 'http://主机:端口/zentao' })),
            MycoZentao.h(MycoZentao.Field, { label: "\u8D26\u53F7" }, input('account', {})),
            MycoZentao.h(MycoZentao.Field, { label: "\u5BC6\u7801" }, input('password', { type: 'password' })),
            MycoZentao.h(MycoZentao.ErrorText, { text: error }),
            MycoZentao.h("button", { type: "submit", className: "mz-btn primary", disabled: busy }, busy ? '登录中…' : '登录')));
    }
    function Workbench({ panel }) {
        // 弹窗打开期间固定住对象：提交后列表和详情会重新加载，中途不能变。detail 只有新建对话用
        const [dialog, setDialog] = MycoZentao.React.useState(null);
        const [creating, setCreating] = MycoZentao.React.useState('');
        const { executions, executionId, products, productIds, selected, summary } = panel;
        const split = useSplit();
        const execution = executions.find(item => item.id === executionId);
        const close = () => setDialog(null);
        /** 详情和列表上的操作。新建对话要用完整内容，列表上点的要先读一下。 */
        const act = async (action, item) => {
            if (action !== 'chat') {
                panel.cancelPrepare();
                setDialog({ action, item });
                return;
            }
            try {
                const detail = await panel.prepare(item.kind, item.id);
                if (detail)
                    setDialog({ action, item, detail });
            }
            catch (err) {
                MycoZentao.toast(MycoZentao.messageOf(err));
            }
        };
        const onCreated = (kind, { id, missingFiles }) => {
            setCreating('');
            const name = (kind === 'bug' ? ' Bug' : '需求') + (id ? ` #${id}` : '');
            MycoZentao.toast(`已创建${name}` + (missingFiles ? `，但有 ${missingFiles} 个附件没有保存，请到禅道补传` : ''));
            panel.afterCreate(kind, id);
        };
        const create = {
            products,
            product: productIds[0] ?? products[0]?.id ?? 0,
            executionId,
            onClose: () => setCreating('')
        };
        return (MycoZentao.h(MycoZentao.Fragment, null,
            MycoZentao.h("div", { className: "mz-bar mz-top" },
                MycoZentao.h("h2", { className: "mz-title" }, "\u7985\u9053"),
                !summary && (MycoZentao.h(MycoZentao.Select, { className: "mz-execution", label: "\u8FED\u4EE3", placeholder: "\u9009\u62E9\u8FED\u4EE3", minWidth: 480, value: executionId ? String(executionId) : '', options: executions.map(item => ({
                        value: String(item.id),
                        label: item.projectName ? `${item.projectName} / ${item.name}` : item.name,
                        suffix: item.status === 'doing' ? '进行中' : ''
                    })), onOpen: () => void panel.updateExecutions(), onChange: id => void panel.selectExecution(Number(id)) })),
                !summary && products.length > 0 && (MycoZentao.h(MycoZentao.MultiSelect, { bulk: true, className: "mz-products", noun: "\u4EA7\u54C1", options: products.map(item => ({ id: String(item.id), name: item.name })), value: productIds.map(String), onChange: ids => panel.setProducts(ids.map(Number)) })),
                MycoZentao.h("span", { className: "mz-account", title: panel.status?.baseUrl }, panel.status?.account),
                MycoZentao.h("button", { type: "button", className: "mz-btn", onClick: () => void panel.logout().catch(err => MycoZentao.toast(MycoZentao.messageOf(err))) },
                    MycoZentao.h(MycoZentao.Icon, { name: "logout" }),
                    "\u9000\u51FA\u767B\u5F55")),
            panel.scopeError && !summary && (MycoZentao.h(ScopeError, { text: panel.scopeError, onRetry: () => void panel.retryScope() })),
            MycoZentao.h("div", { className: `mz-body ${selected && !summary ? 'split' : ''}`, style: { '--mz-list-width': split.listWidth } },
                MycoZentao.h(ItemList, { panel: panel, onAct: act, onCreate: kind => {
                        // 还在读的「新建对话」作罢，免得两个弹窗叠在一起
                        panel.cancelPrepare();
                        setCreating(kind);
                    } }),
                selected && !summary && (MycoZentao.h("div", { className: "mz-resizer", role: "separator", "aria-orientation": "vertical", title: "\u62D6\u52A8\u8C03\u6574\u5217\u8868\u548C\u8BE6\u60C5\u7684\u5BBD\u5EA6", ...split.handlers })),
                selected && (MycoZentao.h("div", { className: "mz-side", hidden: summary },
                    MycoZentao.h(MycoZentao.Detail, { key: `${selected.kind}${selected.id}`, panel: panel, onAct: act })))),
            dialog?.detail && MycoZentao.h(MycoZentao.ChatDialog, { detail: dialog.detail, onClose: close }),
            dialog?.action === 'workhours' && (MycoZentao.h(MycoZentao.WorkhourDialog, { item: dialog.item, onClose: close, onChanged: () => panel.afterWrite('task') })),
            dialog?.action === 'task' && (MycoZentao.h(MycoZentao.TaskDialog, { item: dialog.item, executionId: executionId, onClose: close, onDone: count => {
                    close();
                    MycoZentao.toast(`已在禅道创建 ${count} 个任务`);
                    panel.afterWrite('task');
                } })),
            (dialog?.action === 'comment' || dialog?.action === 'assign' || dialog?.action === 'resolve') && (MycoZentao.h(MycoZentao.BugDialog, { item: dialog.item, action: dialog.action, onClose: close, onDone: () => {
                    close();
                    MycoZentao.toast('已提交到禅道');
                    panel.afterWrite('bug');
                } })),
            creating === 'story' && (MycoZentao.h(MycoZentao.StoryDialog, { ...create, executionName: execution?.name ?? '', onDone: created => onCreated('story', created) })),
            creating === 'bug' && MycoZentao.h(MycoZentao.BugCreateDialog, { ...create, onDone: created => onCreated('bug', created) })));
    }
    /** 拖动列表和详情之间的分隔栏。拖动期间由分隔栏捕获指针，移出去也跟得上。 */
    function useSplit() {
        const [split, setSplit] = MycoZentao.React.useState(() => MycoZentao.readSplit({ getItem: MycoZentao.readText }));
        const handlers = {
            onPointerDown: (event) => {
                if (event.button === 0)
                    event.currentTarget.setPointerCapture(event.pointerId);
            },
            onPointerMove: (event) => {
                const bar = event.currentTarget;
                const box = bar.parentElement?.getBoundingClientRect();
                if (box && bar.hasPointerCapture(event.pointerId))
                    setSplit(MycoZentao.splitAt(event.clientX - box.left, box.width));
            },
            onLostPointerCapture: () => MycoZentao.saveText(MycoZentao.SPLIT_KEY, String(split))
        };
        return { listWidth: MycoZentao.splitWidth(split), handlers };
    }
    const PAGE_SIZE_OPTIONS = MycoZentao.PAGE_SIZES.map(size => ({ value: String(size), label: `每页 ${size} 条` }));
    function ItemList(props) {
        const { panel, onAct, onCreate } = props;
        const { tab, summary, list, selected, preparing } = panel;
        const filter = panel.filters[tab];
        // 标签和筛选行是固定的，滚到一半也能换，换完从头看
        const scroller = MycoZentao.React.useRef(null);
        MycoZentao.React.useEffect(() => {
            scroller.current?.scrollTo({ top: 0 });
        }, [tab, summary, panel.executionId, panel.productIds, filter]);
        const today = MycoZentao.todayKey();
        const keywordField = tab === 'bug' ? (filter.keywordField ?? '') : '';
        /** 正在搜什么，没有搜索时为空 */
        const searching = [
            filter.keyword.trim() && `「${filter.keyword.trim()}」`,
            keywordField.trim() && `关键词「${keywordField.trim()}」`
        ]
            .filter(Boolean)
            .join('、');
        function emptyText() {
            if (!panel.executions.length)
                return '没有可以查看的迭代';
            if (panel.products.length && !panel.productIds.length)
                return '请先选择产品';
            if (!searching)
                return `没有符合条件的${MycoZentao.KIND_NAMES[tab]}`;
            const narrowed = filter.status !== 'all' || filter.range !== 'all' || filter.mine;
            return `没有找到${searching}` + (narrowed ? '，可以放宽状态、创建时间或「指派给我」再试' : '');
        }
        const rows = () => (MycoZentao.h(MycoZentao.Fragment, null,
            list.warnings.map(warning => (MycoZentao.h("p", { key: warning, className: "mz-note" }, warning))),
            list.truncated && (MycoZentao.h("p", { className: "mz-note" },
                "\u6570\u636E\u91CF\u8D85\u8FC7\u5355\u6B21\u8BFB\u53D6\u4E0A\u9650\uFF0C",
                searching ? '只在读到的这部分里搜索' : '这里只是其中一部分',
                "\u3002")),
            list.rows.length > 0 && (MycoZentao.h("div", { className: "mz-cards" }, list.rows.map(item => (MycoZentao.h(ItemCard, { key: `${item.kind}${item.id}`, item: item, mismatch: item.kind === 'task' ? panel.mismatches[item.id] : undefined, today: today, on: selected?.kind === item.kind && selected.id === item.id, waiting: preparing?.kind === item.kind && preparing.id === item.id ? '正在读取内容…' : '', onOpen: () => void panel.select(item.kind, item.id), onAct: name => onAct(name, item) }))))),
            panel.loadingScope || list.loading ? (MycoZentao.h("p", { className: "mz-empty" }, "\u6B63\u5728\u52A0\u8F7D\u2026")) : (!list.rows.length &&
                (panel.scopeReady ? list.ready : !panel.scopeError) && MycoZentao.h("p", { className: "mz-empty" }, emptyText())),
            list.rows.length > 0 && (MycoZentao.h("div", { className: "mz-more" },
                MycoZentao.h("span", null, `已显示 ${list.rows.length} / ${list.total}`),
                MycoZentao.h(MycoZentao.Select, { label: "\u6BCF\u9875\u6761\u6570", className: "small", minWidth: 120, value: String(panel.pageSizes[tab]), options: PAGE_SIZE_OPTIONS, onChange: size => panel.setPageSize(Number(size)) }),
                list.hasMore && (MycoZentao.h("button", { type: "button", className: "mz-btn", disabled: list.loading, onClick: () => panel.loadMore() },
                    MycoZentao.h(MycoZentao.Icon, { name: "down" }),
                    "\u52A0\u8F7D\u66F4\u591A"))))));
        return (MycoZentao.h("section", { className: "mz-list" },
            MycoZentao.h("header", { className: "mz-head" },
                MycoZentao.h("div", { className: "mz-bar" },
                    MycoZentao.h("div", { className: "mz-tabs", role: "tablist" },
                        MycoZentao.ZENTAO_KINDS.map(kind => (MycoZentao.h("button", { key: kind, type: "button", role: "tab", "aria-selected": !summary && tab === kind, onClick: () => panel.setTab(kind) }, MycoZentao.KIND_NAMES[kind]))),
                        MycoZentao.h("button", { type: "button", role: "tab", "aria-selected": summary, onClick: () => panel.showSummary() }, "\u603B\u7ED3")),
                    !summary && tab !== 'task' && panel.products.length > 0 && (MycoZentao.h("button", { type: "button", className: "mz-btn accent push", onClick: () => onCreate(tab === 'bug' ? 'bug' : 'story') },
                        MycoZentao.h(MycoZentao.Icon, { name: "plus" }),
                        tab === 'bug' ? '提 Bug' : '提需求'))),
                !summary && (MycoZentao.h("div", { className: "mz-bar" },
                    MycoZentao.h(MycoZentao.SearchBox, { key: tab, historyKey: MycoZentao.SEARCH_KEYS[tab], value: filter.keyword, placeholder: "\u641C\u7D22\u6807\u9898\u6216\u7F16\u53F7", label: `按标题或编号搜索${MycoZentao.KIND_NAMES[tab]}`, onChange: keyword => panel.setFilter(tab, { keyword }), onSearch: () => panel.searchNow() }),
                    tab === 'bug' && (MycoZentao.h(MycoZentao.SearchBox, { historyKey: MycoZentao.SEARCH_KEYS.keywords, value: keywordField, placeholder: "\u641C\u7D22\u5173\u952E\u8BCD", label: "\u6309\u7985\u9053\u7684\u5173\u952E\u8BCD\u5B57\u6BB5\u641C\u7D22 Bug", title: "\u53EA\u641C\u7985\u9053\u91CC Bug \u7684\u300C\u5173\u952E\u8BCD\u300D\u5B57\u6BB5", onChange: text => panel.setFilter('bug', { keywordField: text }), onSearch: () => panel.searchNow() })),
                    MycoZentao.h(MycoZentao.Select, { label: "\u72B6\u6001", value: filter.status, options: MycoZentao.STATUS_OPTIONS[tab], onChange: status => panel.setFilter(tab, { status }) }),
                    MycoZentao.h(MycoZentao.Select, { label: "\u521B\u5EFA\u65F6\u95F4", value: filter.range, options: MycoZentao.RANGE_OPTIONS, onChange: range => panel.setFilter(tab, { range }) }),
                    MycoZentao.h(MycoZentao.Check, { checked: filter.mine, onChange: mine => panel.setFilter(tab, { mine }) }, "\u6307\u6D3E\u7ED9\u6211"),
                    MycoZentao.h("button", { type: "button", className: "mz-btn icon", title: `刷新：重新读取${MycoZentao.KIND_NAMES[tab]}列表和打开的详情`, "aria-label": "\u5237\u65B0", disabled: panel.loadingScope || !panel.scopeReady || list.loading, onClick: () => panel.refreshList() },
                        MycoZentao.h(MycoZentao.Icon, { name: panel.loadingScope || list.loading ? 'loading' : 'refresh' })))),
                !summary && MycoZentao.h(MycoZentao.ErrorText, { text: list.error })),
            MycoZentao.h("div", { ref: scroller, className: "mz-scroll" }, summary ? MycoZentao.h(MycoZentao.Summary, { weekly: panel.weekly }) : rows())));
    }
    function ItemCard(props) {
        const { item, today, on, waiting, onOpen, onAct } = props;
        const overdue = MycoZentao.overdueDays(item, today);
        return (
        // 点卡片哪里都能打开详情；键盘操作落在标题按钮上，点击会冒泡到卡片
        MycoZentao.h("div", { className: `mz-item ${on ? 'on' : ''} ${item.depth ? 'child' : ''}`, style: item.depth ? { '--mz-depth': item.depth } : undefined, onClick: onOpen },
            MycoZentao.h("button", { type: "button", className: "mz-item-title", "aria-current": on || undefined },
                MycoZentao.h("span", { className: "mz-item-id" },
                    "#",
                    item.id),
                item.kind !== 'bug' && MycoZentao.h(MycoZentao.OverTag, { item: item }),
                MycoZentao.h(MycoZentao.MismatchTag, { mismatch: props.mismatch }),
                item.isParent ? (MycoZentao.h("span", { className: "mz-tag parent" }, "\u7236\u4EFB\u52A1")) : (item.parentId > 0 && MycoZentao.h("span", { className: "mz-tag" }, "\u5B50\u4EFB\u52A1")),
                item.title),
            MycoZentao.h("span", { className: "mz-item-state" },
                MycoZentao.h("span", { className: `mz-status ${MycoZentao.statusTone(item.status)}` }, item.statusName),
                item.pri > 0 && MycoZentao.h("span", { className: `mz-pri ${MycoZentao.priTone(item)}` },
                    "P",
                    item.pri)),
            MycoZentao.h("div", { className: "mz-item-foot" },
                MycoZentao.h("span", { className: "mz-item-meta" },
                    MycoZentao.h("span", null, item.assignedTo ? `指派给 ${item.assignedTo}` : '未指派'),
                    item.severity > 0 && MycoZentao.h("span", null,
                        "\u4E25\u91CD ",
                        item.severity),
                    item.isParent && item.childCount > 0 && MycoZentao.h("span", null,
                        item.childCount,
                        " \u4E2A\u5B50\u4EFB\u52A1"),
                    item.parentId > 0 && !item.depth && MycoZentao.h("span", null, `属于 #${item.parentId} ${item.parentTitle}`)),
                item.deadline && (MycoZentao.h("span", { className: "mz-item-due" },
                    overdue > 0 && MycoZentao.h("span", { className: "mz-overdue" },
                        "\u903E\u671F ",
                        overdue,
                        " \u5929"),
                    MycoZentao.h("span", null,
                        "\u622A\u6B62 ",
                        item.deadline))),
                MycoZentao.h("div", { className: "mz-item-tools", onClick: (event) => event.stopPropagation() },
                    MycoZentao.h(MycoZentao.ItemActions, { compact: true, item: item, waiting: waiting, onAct: onAct })))));
    }
})(MycoZentao || (MycoZentao = {}));
/** 入口：登记左侧的「禅道」图标和整页面板。必须排在编译顺序的最后。 */
var MycoZentao;
(function (MycoZentao) {
    function ZentaoIcon(props) {
        const size = Number(props?.size ?? 20);
        return (MycoZentao.h("svg", { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" },
            MycoZentao.h("rect", { x: 4, y: 3, width: 16, height: 18, rx: 2 }),
            MycoZentao.h("path", { d: "M8 8h8M8 12h8M8 16h5" })));
    }
    ;
    window.__ModuleLoader__.load({
        id: 'dsh-plugin-zentao',
        factory: (requireModule) => {
            MycoZentao.useReact(requireModule('react'));
            MycoZentao.installStyles();
            return {
                inject: ['slots'],
                apply(ctx) {
                    MycoZentao.useContext(ctx);
                    ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'myco-zentao', order: 20 }, MycoZentao.ZentaoPage));
                    ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: 'myco-zentao', order: 20, label: () => '禅道' }, ZentaoIcon));
                }
            };
        }
    });
})(MycoZentao || (MycoZentao = {}));
