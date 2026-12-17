/** 改写前后对不上的数字和网址。condensed 是归纳，少了正常，只看有没有多出来的。 */
export declare function factWarnings(before: string, after: string, condensed?: boolean): string[];
export type PolishKind = 'workhour' | 'bug' | 'story';
export interface PolishField {
    key: string;
    label: string;
    text: string;
}
export interface PolishResult {
    fields: Array<{
        key: string;
        text: string;
        warnings: string[];
    }>;
    /** 看不明白、需要用户自己补充的地方 */
    questions: string[];
}
/** 校验界面传来的内容，空白的不处理。 */
export declare function checkPolish(kind: unknown, fields: unknown): {
    kind: PolishKind;
    fields: PolishField[];
};
export declare function polishPrompt(kind: PolishKind, fields: PolishField[]): string;
export declare function parsePolish(reply: string, fields: PolishField[]): PolishResult;
export interface WeeklyTask {
    id: number;
    name: string;
    storyId: number;
    storyTitle: string;
    /** 由哪个 Bug 转来，没有时为 0 */
    bugId: number;
    hours: number;
    logs: Array<{
        date: string;
        work: string;
        hours: number;
    }>;
}
export interface WeeklyFacts {
    from: string;
    to: string;
    tasks: WeeklyTask[];
    /** 本人在这段时间里解决的 Bug；resolution 在方案是「已解决」时为空 */
    bugs: Array<{
        id: number;
        title: string;
        resolution: string;
    }>;
    hours: number;
    logCount: number;
    /** 没有日报的工作日 */
    missing: string[];
    warnings: string[];
}
/** AI 写的内容，按任务编号对应 */
export interface WeeklyWords {
    tasks: Map<number, string>;
    support: Array<{
        taskIds: number[];
        project: string;
        text: string;
    }>;
}
export declare function weeklyPrompt(facts: WeeklyFacts): string;
/** 编号对不上任务的丢掉。 */
export declare function parseWeekly(reply: string, facts: WeeklyFacts): WeeklyWords;
/** AI 写的内容里，来源日报没提到的数字，以及可能漏写的任务。 */
export declare function weeklyWarnings(facts: WeeklyFacts, words: WeeklyWords): string[];
/** 排成周报。不给 words 时全部用日报原文；AI 漏掉的任务也用原文补上。 */
export declare function renderWeekly(facts: WeeklyFacts, words?: WeeklyWords): string;
