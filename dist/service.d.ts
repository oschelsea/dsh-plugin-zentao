import type { PluginLogger } from './host.js';
import { type PolishResult, type WeeklyFacts } from './assist.js';
import { type BugCreateForm, type BugForm, type BugInput, type Option, type StoryForm, type StoryInput, type TaskForm, type TaskRow, type TaskWorkhours, type UploadFile, type WorkhourRow, type ZentaoKind } from './zentao-client.js';
import { type AttachmentStream } from './http.js';
import { type ImageRef, type RichPart } from './images.js';
import { type Row } from './payload.js';
export interface ZentaoStatus {
    configured: boolean;
    loggedIn: boolean;
    baseUrl: string;
    account: string;
    lastExecutionId: number;
}
export interface ZentaoExecution {
    id: number;
    name: string;
    projectName: string;
    status: string;
    begin: string;
    end: string;
}
export interface ZentaoItem {
    id: number;
    kind: ZentaoKind;
    title: string;
    status: string;
    statusName: string;
    pri: number;
    severity: number;
    assignedTo: string;
    /** 是否指派给当前登录账号 */
    mine: boolean;
    openedBy: string;
    product: number;
    execution: number;
    deadline: string;
    openedDate: string;
    estimate: number;
    consumed: number;
    left: number;
    /** 禅道给的进度百分比，没有为 0 */
    progress: number;
    /** 任务的父任务编号，没有为 0 */
    parentId: number;
    /** 任务下面还有子任务；父任务只是包装，工时记在子任务上 */
    isParent: boolean;
    /** 能不能在下面建任务，规则与禅道的按钮一致 */
    canAddTask: boolean;
    url: string;
}
export interface ZentaoFile {
    id: number;
    name: string;
    size: number;
}
export interface ZentaoDetail {
    item: ZentaoItem;
    /** 正文里的文字和图片按禅道的次序排列 */
    desc: RichPart[];
    steps: RichPart[];
    /** 附件里的图片，正文里已经有的不重复 */
    images: ImageRef[];
    /** 上传的附件，包括图片 */
    files: ZentaoFile[];
    fields: Array<{
        label: string;
        value: string;
    }>;
    /** 按时间升序，与禅道一致；太多时只留最近的几条 */
    actions: Array<{
        actor: string;
        date: string;
        content: RichPart[];
    }>;
    /** 更早、没有带上的动态条数 */
    actionsOmitted: number;
    /** 需求下的任务，或父任务下的子任务 */
    tasks: ZentaoItem[];
    /** pending：需求下的任务现在只有名称和状态，指派人和工时要再用 storyTasks 取 */
    taskHours: 'ready' | 'pending';
    /** 任务关联的需求与父任务 */
    links: {
        storyId: number;
        storyTitle: string;
        parentId: number;
        parentTitle: string;
    };
}
export interface ZentaoTaskOptions {
    executionName: string;
    members: TaskForm['members'];
    types: Array<{
        id: string;
        name: string;
    }>;
    /** 父任务没有关联需求时才给，用来补选 */
    stories: TaskForm['stories'];
    assignedTo: string;
    estStarted: string;
    deadline: string;
}
export interface ZentaoBugCreateOptions extends BugCreateForm {
    projectName: string;
    executionName: string;
    types: Option[];
    severities: Option[];
    pris: Option[];
}
export interface ZentaoCreated {
    /** 禅道没有返回编号时为 0 */
    id: number;
    /** 没有保存下来的附件个数 */
    missingFiles: number;
}
interface Hours {
    consumed: number;
    left: number;
}
/** 需求下的任务，以及叶子任务的工时合计。 */
export interface ZentaoStoryTasks extends Hours {
    tasks: ZentaoItem[];
    /** 没读到的任务，只有名称和状态，合计里也没有它们 */
    unread: number[];
}
/** 父子任务应该属于同一个需求，不一致时给出说明。 */
export interface ZentaoMismatch {
    text: string;
    isParent: boolean;
}
export interface ZentaoItems {
    items: ZentaoItem[];
    /** 取任务时才有：各需求的工时。需求接口不带消耗，由叶子任务累加，不受产品筛选影响 */
    storyHours: Record<number, Hours>;
    /** 取任务时才有：父子任务不在同一个需求下的，按任务编号列出 */
    mismatches: Record<number, ZentaoMismatch>;
    warnings: string[];
    truncated: boolean;
}
export interface ZentaoBugPage {
    items: ZentaoItem[];
    total: number;
    hasMore: boolean;
    truncated: boolean;
}
export interface ZentaoImage {
    type: string;
    bytes: Buffer;
}
/** 问一次模型。具体用哪个、怎么问由宿主决定，见 ask.ts。 */
export type Ask = (prompt: string) => Promise<string>;
/** 校验整批新任务。必填项与禅道一致，有一行不合格就整批拒绝。 */
export declare function checkTasks(rows: unknown): TaskRow[];
/** 必填项可以在禅道后台改，这里只查一定要有的，其余由界面按禅道的设置提示、由禅道把关。 */
export declare function checkStory(value: unknown): StoryInput;
export declare function checkBug(value: unknown): BugInput;
/** 附件以 base64 传来。 */
export declare function checkUploads(value: unknown): UploadFile[];
/** 校验整批工时。有一行不合格就整批拒绝，不能只保存一部分。 */
export declare function checkWorkhours(rows: unknown): WorkhourRow[];
export declare class ZentaoService {
    private readonly logger;
    private config?;
    private client?;
    private starting?;
    /** 只认最后一次选择 */
    private choosing;
    private readonly cache;
    private readonly images;
    constructor(logger?: Pick<PluginLogger, 'warn'>);
    /** 首次用到时从本机恢复登录态；本机没有保存过时，用环境变量预置的账号。 */
    ready(): Promise<void>;
    private restore;
    status(): ZentaoStatus;
    /** 验证成功后才替换已有配置。 */
    login(input: {
        baseUrl: string;
        account: string;
        password: string;
    }): Promise<ZentaoStatus>;
    logout(): Promise<ZentaoStatus>;
    /** 可以选的迭代，进行中的排前面；已关闭的不列。 */
    executions(refresh?: boolean): Promise<ZentaoExecution[]>;
    /** 迭代信息、可选产品，以及上次在这个迭代里选了哪些产品。 */
    execution(id: number, refresh?: boolean): Promise<{
        execution: ZentaoExecution;
        products: Array<{
            id: number;
            name: string;
        }>;
        selected: number[];
    }>;
    /** 记住当前的迭代和所选产品，下次打开时恢复。 */
    choose(executionId: number, productIds: number[]): Promise<void>;
    /** 迭代里的需求或任务，一次取全。background 表示界面现在不等它，见 listExecutionItems。 */
    items(input: {
        kind: 'story' | 'task';
        executionId: number;
        productIds: number[];
        refresh?: boolean;
        background?: boolean;
    }): Promise<ZentaoItems>;
    /** Bug 按产品取，在本机筛选后分页；禅道接口自带的状态筛选不可靠。 */
    bugs(input: {
        productIds: number[];
        keyword?: string;
        /** 只匹配禅道的「关键词」字段 */
        keywordField?: string;
        status: string;
        openedAfter: string;
        mine: boolean;
        offset: number;
        limit: number;
        refresh?: boolean;
    }): Promise<ZentaoBugPage>;
    detail(kind: ZentaoKind, id: number, signal?: AbortSignal): Promise<ZentaoDetail>;
    /** 需求下的任务，带指派人和工时。父任务的工时是子任务之和，合计只算叶子任务。 */
    storyTasks(id: number, signal?: AbortSignal): Promise<ZentaoStoryTasks>;
    image(value: string): Promise<ZentaoImage>;
    /** 打开一个附件。内容边收边给，用完或不用时都要读完或 cancel。 */
    openFile(id: number): Promise<AttachmentStream>;
    /**
     * 解决方案的名称和代码的对应关系各团队不同（同一个名称可能是另一个代码），所以没有内置的备用列表：
     * 读不到就返回空，不让用户解决。「转为需求」只能从禅道的转需求流程产生，网页的解决表单里也没有。
     */
    private resolutions;
    bugForm(id: number): Promise<BugForm & {
        resolutions: Option[];
    }>;
    commentBug(id: number, comment: string): Promise<void>;
    assignBug(id: number, assignedTo: string, comment: string): Promise<void>;
    resolveBug(id: number, input: {
        resolution: string;
        resolvedBuild: string;
        duplicateBug: string;
        assignedTo: string;
        comment: string;
    }): Promise<void>;
    taskOptions(input: {
        executionId: number;
        storyId: number;
        parentId: number;
    }): Promise<ZentaoTaskOptions>;
    /** 在需求或父任务下建一批任务。优先级不单独填：子任务沿用父任务的，其余用禅道默认的 3。 */
    createTasks(input: {
        executionId: number;
        storyId: number;
        parentId: number;
    }, rows: unknown): Promise<{
        count: number;
    }>;
    storyOptions(input: {
        executionId: number;
        productId: number;
        branch?: string;
    }): Promise<StoryForm>;
    /** join 表示同时加入迭代；不加入时只挂在产品下。 */
    createStory(input: {
        executionId: number;
        productId: number;
        branch?: string;
        join: boolean;
    }, story: unknown, uploads: unknown): Promise<ZentaoCreated>;
    bugCreateOptions(input: {
        executionId: number;
        productId: number;
        branch?: string;
        allBuilds: boolean;
        allUsers: boolean;
    }): Promise<ZentaoBugCreateOptions>;
    createBug(input: {
        executionId: number;
        productId: number;
        branch?: string;
    }, bug: unknown, uploads: unknown): Promise<ZentaoCreated>;
    workhours(taskId: number): Promise<TaskWorkhours>;
    addWorkhours(taskId: number, rows: unknown): Promise<void>;
    deleteWorkhour(taskId: number, effortId: number): Promise<TaskWorkhours>;
    productRows(): Promise<Row[]>;
    executionRows(scope: {
        projectId?: number;
        status?: string;
    }): Promise<Row[]>;
    /** 不记住迭代和产品：那是用户在面板里的选择，不能被 Agent 的查询改掉。 */
    kindItems(kind: ZentaoKind, executionId: number, productId: number): Promise<{
        items: ZentaoItem[];
        truncated: boolean;
        warning?: string;
    }>;
    executionDetail(id: number): Promise<Row>;
    /** 列表里补描述用：只读这一条，不读它的子任务和工时。 */
    itemTexts(kind: ZentaoKind, id: number, signal?: AbortSignal): Promise<{
        desc: RichPart[];
        steps: RichPart[];
    }>;
    lastChoice(): {
        executionId: number;
        productIds: number[];
    };
    /** 只返回改好的文字，由用户决定用不用。 */
    polish(input: {
        kind: unknown;
        fields: unknown;
    }, ask: Ask): Promise<PolishResult>;
    /** 周报的依据：本人在这段时间里的日报和解决的 Bug。每次都重新读，成文时接着用这一份。 */
    weekly(from: string, to: string): Promise<WeeklyFacts>;
    /** 模型出错时，按同样的格式列出日报原文。 */
    writeWeekly(from: string, to: string, ask: Ask): Promise<{
        text: string;
        written: boolean;
        warnings: string[];
    }>;
    private loadWeekly;
    private use;
    private reset;
    private need;
    /** 会话和选择的保存失败只影响下次启动，不打断当前操作。 */
    private save;
    private remember;
    /** 以禅道当前的数据为准确定建在哪里：子任务的迭代、需求和模块都跟父任务走。 */
    private taskScope;
    private createScope;
    /**
     * 产品分了分支时，只列迭代关联的分支和主干，没选过就用迭代关联的那个。
     * 禅道总是默认主干，迭代只关联了某个分支时容易建错地方。
     */
    private withBranch;
    /** 禅道跳过不合要求的附件时仍然报告成功，要读回来数一遍。读不到就当作都在，创建本身已经成功了。 */
    private missingFiles;
    private langLists;
    private executionRow;
    /** 缓存的是进行中的请求，同时打开多处也只请求一次；失败的不留缓存。 */
    private cached;
    /** 写入后相关列表要重新取；结果不确定时也一样。 */
    private write;
    private keepImage;
    /** 需求详情里带的任务，只有编号、名称和状态。 */
    private taskSummaries;
    /** 逐条读任务详情补全，返回没读到的编号。界面切走后 signal 中止，剩下的不再读。 */
    private readEach;
    /** 父任务的直接子任务。详情里带了 children 就用它，没带就从迭代的任务列表里找。 */
    private childTasks;
    private toItem;
}
export {};
