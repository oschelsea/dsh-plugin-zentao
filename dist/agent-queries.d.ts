/**
 * Agent 工具的数据层：把服务的结果整理成工具对外声明的结构。
 *
 * 工具的输出 schema 不允许多余字段，而面板需要的字段会不断增加，
 * 所以这里逐个挑字段，面板怎么改都不影响模型看到的内容。
 */
import type { ImageRef } from './images.js';
import type { ZentaoService } from './service.js';
import type { ZentaoKind } from './zentao-client.js';
export interface AgentStatus {
    configured: boolean;
    baseUrl: string;
    account: string;
    loggedIn: boolean;
    lastProductId: number;
    lastIterationId: number;
}
export interface AgentProduct {
    id: number;
    name: string;
    code: string;
    status: string;
}
export interface AgentExecution {
    id: number;
    name: string;
    project: number;
    projectName: string;
    status: string;
    begin: string;
    end: string;
    url: string;
}
export interface AgentItem {
    id: number;
    kind: ZentaoKind;
    title: string;
    status: string;
    statusName: string;
    pri: number;
    severity: number;
    assignedTo: string;
    openedBy: string;
    product: number;
    execution: number;
    deadline: string;
    openedDate: string;
    estimate: number;
    left: number;
    consumed: number;
    progress: number;
    url: string;
    descText?: string;
    stepsText?: string;
}
export interface AgentIterationItems {
    product: {
        id: number;
        name: string;
    };
    execution: AgentExecution;
    stories: AgentItem[];
    bugs: AgentItem[];
    tasks: AgentItem[];
    counts: {
        stories: number;
        bugs: number;
        tasks: number;
    };
    warnings: string[];
    truncated: boolean;
}
export interface AgentDetail {
    item: AgentItem;
    descText: string;
    stepsText: string;
    images: ImageRef[];
    stepsImages: ImageRef[];
    fields: Array<{
        label: string;
        value: string;
    }>;
    actions: Array<{
        actor: string;
        date: string;
        desc: string;
        images: ImageRef[];
    }>;
}
export declare class AgentQueries {
    private readonly service;
    constructor(service: ZentaoService);
    status(): Promise<AgentStatus>;
    products(signal?: AbortSignal): Promise<AgentProduct[]>;
    executions(input: {
        projectId?: number;
        status?: string;
    }, signal?: AbortSignal): Promise<AgentExecution[]>;
    items(input: {
        productId: number;
        iterationId: number;
        kinds?: ZentaoKind[];
        status?: string;
        limitPerKind?: number;
        includeDetails?: boolean;
    }, signal?: AbortSignal): Promise<AgentIterationItems>;
    detail(kind: ZentaoKind, id: number, signal?: AbortSignal): Promise<AgentDetail>;
    /** 给前面的条目补上描述和重现步骤；个别读不到的保持原样。 */
    private withTexts;
    private toExecution;
}
