import { type AttachmentStream, type HttpResponse, type ZentaoCookie } from './http.js';
import { type Row } from './payload.js';
export interface AuthPatch {
    token?: string;
    cookies?: Record<string, ZentaoCookie>;
}
export interface ZentaoClientOptions {
    baseUrl: string;
    account: string;
    password: string;
    token?: string;
    cookies?: Record<string, ZentaoCookie>;
    onAuth?: (patch: AuthPatch) => void;
}
export type ZentaoKind = 'story' | 'bug' | 'task';
/** date 是给人看的格式，originalDate 才是完整时间 */
export declare const actionDate: (row: Row) => string;
export interface RowPage {
    rows: Row[];
    truncated: boolean;
    warning?: string;
}
export interface BugForm {
    users: Array<{
        account: string;
        name: string;
    }>;
    builds: Array<{
        id: string;
        name: string;
    }>;
    assignedTo: string;
    openedBy: string;
}
export interface Workhour {
    id: number;
    date: string;
    account: string;
    accountName: string;
    work: string;
    consumed: number;
    left: number;
}
export interface TaskWorkhours {
    taskId: number;
    title: string;
    estimate: number;
    consumed: number;
    left: number;
    status: string;
    efforts: Workhour[];
}
export interface WorkhourRow {
    date: string;
    work: string;
    consumed: number;
    left: number;
}
/** 建任务的位置：需求下的任务带 storyId，子任务带 parentId。 */
export interface TaskScope {
    executionId: number;
    storyId: number;
    moduleId: number;
    parentId: number;
}
export interface TaskForm {
    executionName: string;
    members: Array<{
        account: string;
        name: string;
    }>;
    stories: Array<{
        id: string;
        name: string;
    }>;
    /** 运维类迭代不关联需求 */
    noStory: boolean;
}
export interface TaskRow {
    name: string;
    type: string;
    assignedTo: string;
    estimate: number;
    estStarted: string;
    deadline: string;
    desc: string;
}
export interface Option {
    id: string;
    name: string;
}
export interface UploadFile {
    name: string;
    type: string;
    bytes: Buffer;
}
/** 提需求、提 Bug 时的归属。需求不加入迭代时 executionId 为 0。 */
export interface CreateScope {
    productId: number;
    executionId: number;
    projectId: number;
    /** 产品的分支或平台，主干为 0；没选或产品不分时为空 */
    branch: string;
}
/** 产品分了分支或平台时才有内容。 */
export interface BranchForm {
    /** 禅道里的叫法：分支或平台 */
    branchLabel: string;
    branches: Option[];
    branch: string;
}
export interface StoryForm extends BranchForm {
    modules: Option[];
    module: string;
    users: BugForm['users'];
    reviewers: BugForm['users'];
    reviewer: string[];
    categories: Option[];
    category: string;
    pris: Option[];
    pri: string;
    /** 禅道后台设置的必填项 */
    required: string[];
}
export interface StoryInput {
    title: string;
    module: string;
    reviewers: string[];
    assignedTo: string;
    category: string;
    pri: string;
    estimate: string;
    spec: string;
    verify: string;
    draft: boolean;
}
export interface BugCreateForm extends BranchForm {
    modules: Option[];
    module: string;
    users: BugForm['users'];
    assignedTo: string;
    builds: Option[];
}
export interface BugInput {
    title: string;
    module: string;
    openedBuild: string;
    assignedTo: string;
    deadline: string;
    type: string;
    severity: string;
    pri: string;
    steps: string;
}
/** 接口不存在、出错或返回的内容不认识，可以换一个接口再试；登录失效和连不上不算。 */
export declare function isUnusable(err: unknown): boolean;
export declare class ZentaoClient {
    readonly baseUrl: string;
    readonly account: string;
    private readonly password;
    private readonly onAuth?;
    private readonly jar;
    private token?;
    /** REST 请求走哪套会话；undefined 表示还没登录 */
    private restVia?;
    /** 本机保存的密码被哪套登录拒绝过，值是原因。不再自动重试，避免把账号试到锁定。 */
    private readonly rejected;
    private readonly logins;
    private readonly generation;
    constructor(options: ZentaoClientOptions);
    isLoggedIn(): boolean;
    /** 登录表单用：验证账号密码，失败时给出禅道返回的原因。 */
    login(): Promise<void>;
    private hasWebSession;
    /** 同一套会话同时只登录一次，并发请求共用结果。 */
    private signIn;
    private tokenLogin;
    private webLogin;
    /** 用本机凭据静默登录；被拒绝后不再自动尝试，直到用户重新登录。 */
    private autoSignIn;
    private raw;
    /** 带登录态发请求。只有禅道明确表示未登录时才重登并重发一次，其余错误直接抛出。 */
    private send;
    private getJson;
    /** 翻页取全。有总数时每次并行取 parallel 页，没有总数时翻到不满一页为止。 */
    private listAll;
    listProducts(): Promise<Row[]>;
    /** 指定项目时禅道不支持按状态筛选，返回该项目下的全部迭代。 */
    listExecutions(scope?: {
        projectId?: number;
        status?: string;
    }): Promise<Row[]>;
    getExecution(id: number): Promise<Row>;
    /** 禅道的 REST 详情对个别条目会出错，返回 200 加空内容，网页上却正常，这时改读网页数据。 */
    getDetail(kind: ZentaoKind, id: number, signal?: AbortSignal): Promise<Row>;
    private getDetailFromWeb;
    private getRow;
    /** Bug 属于产品，不属于迭代，所以按产品取。 */
    listBugs(productId: number, max: number): Promise<RowPage>;
    /**
     * 迭代下的需求或任务。REST 接口不可用时改读网页数据。
     * 禅道对同一会话的请求是排队处理的，后台加载时 background 传 true，一次只取一页，不挡住用户的点击。
     */
    listExecutionItems(kind: 'story' | 'task', executionId: number, max: number, background?: boolean): Promise<RowPage>;
    /**
     * 需求下的全部任务，一次取全，带指派人和工时。REST 里没有这样的接口，
     * 用的是禅道需求列表上点任务数弹出的那一页。
     */
    listStoryTasks(storyId: number, signal?: AbortSignal): Promise<Row[]>;
    private listFromWeb;
    /** 用网页会话读附件。地址必须先通过白名单校验；跳转不跟随，由调用方重新校验。 */
    fetchFile(url: string, maxBytes: number): Promise<HttpResponse>;
    /** 打开附件。附件已删除或没有权限时，禅道照样返回 200，只是内容换成一段网页。 */
    openFile(id: number): Promise<AttachmentStream>;
    private submit;
    /** 指派和解决共用：解决页的数据里带着用户和版本列表。 */
    getBugForm(id: number): Promise<BugForm>;
    commentBug(id: number, comment: string): Promise<void>;
    assignBug(id: number, assignedTo: string, comment: string): Promise<void>;
    resolveBug(id: number, input: {
        resolution: string;
        resolvedBuild?: string;
        duplicateBug?: string;
        assignedTo?: string;
        comment: string;
    }): Promise<void>;
    getWorkhours(taskId: number): Promise<TaskWorkhours>;
    /**
     * 本人的动态，从最新的往回翻到 since 那天。禅道按整天分页，一页不会只给半天；
     * 翻页参数是时间戳，取当天中午，免得时区不同时差出一天。
     */
    getMyActions(since: string): Promise<{
        rows: Row[];
        truncated: boolean;
    }>;
    addWorkhours(taskId: number, rows: WorkhourRow[]): Promise<void>;
    private batchCreatePath;
    /** 批量建任务页的数据：团队成员和可关联的需求。 */
    getTaskForm(scope: TaskScope): Promise<TaskForm>;
    /** 类型、优先级、解决方案等可以在禅道后台自定义，表单数据里没有，只有语言接口能取到。 */
    getLangLists(module: 'task' | 'bug'): Promise<{
        types: Option[];
        severities: Option[];
        pris: Option[];
        resolutions: Option[];
    }>;
    /** 需求建任务和父任务建子任务是同一张批量表单。禅道先校验所有行，有一行不合格就都不保存。 */
    createTasks(scope: TaskScope, pri: number, rows: TaskRow[]): Promise<void>;
    private storyCreatePath;
    /** 迭代关联了产品的哪些分支。REST 的迭代详情不带，只有网页数据里有。 */
    getLinkedBranches(executionId: number, productId: number): Promise<string[]>;
    private getStoryFields;
    getStoryForm(scope: CreateScope): Promise<StoryForm>;
    createStory(scope: CreateScope, input: StoryInput, files: UploadFile[]): Promise<number>;
    getBugCreateForm(scope: CreateScope, all: {
        builds: boolean;
        users: boolean;
    }): Promise<BugCreateForm>;
    createBug(scope: CreateScope, input: BugInput, files: UploadFile[]): Promise<number>;
    /** 删除后重新读一遍，以记录是否真的消失为准。部分版本要多带一个确认参数。 */
    deleteWorkhour(taskId: number, effortId: number): Promise<TaskWorkhours>;
}
