/** 禅道返回数据的通用取值。同一字段在不同接口里可能是字符串、数字、对象或按 id 索引的字典。 */
export type Row = Record<string, unknown>;
export declare function asRecord(value: unknown): Row | undefined;
export declare function toArray(value: unknown): unknown[];
export declare function toRows(value: unknown): Row[];
export declare function toNumber(value: unknown): number;
export declare function toText(value: unknown): string;
/** 任务可能先按迭代分组，子任务又嵌在父任务的 children 里（新版禅道能多层），摊平并按编号去重。 */
export declare function flattenTasks(value: unknown): Row[];
/** 账号字段可能是 "zhangsan"，也可能是 {account, realname}。 */
export declare function accountOf(value: unknown): string;
export declare function personName(value: unknown): string;
/** 旧版本的姓名带首字母前缀，如 "Z:张三"。 */
export declare const withoutInitial: (name: string) => string;
export declare function parseJson(text: string): unknown;
/** 网页 JSON 外面还有一层：{status:'success', data:'<json 字符串>'}。 */
export declare function unwrapEnvelope(value: unknown): unknown;
/** 取 {stories: [...]} 或 {stories: {12: {...}}} 这类列表，兼容多包一层 data。 */
export declare function findList(payload: unknown, key: string): Row[] | undefined;
/**
 * 把禅道的失败信息拼成一句话。字段校验失败时 message 是 {字段: [原因]}；
 * 批量表单的字段带行号，如 estimate[2]，要写明是第几行。
 */
export declare function messageText(value: unknown): string;
/** 响应表示失败时返回原因，否则返回 undefined。 */
export declare function failureOf(payload: unknown): string | undefined;
/**
 * 没带登录态时禅道不一定返回 401：可能是 200 加「登录已超时」，也可能直接给登录页。
 * 只认明确的登录提示。描述里恰好写了 user-login 的正常数据不能算，否则会反复重登。
 */
export declare function looksLoggedOut(text: string): boolean;
