import { type Row } from './payload.js';
/** 网页数据里人员只给账号，换成和 REST 一样带姓名的。users 是同一份数据里的账号姓名表。 */
export declare function withPeople(source: Row, users: unknown): Row;
/**
 * 把网页的详情数据整理成和 REST 详情一样的形状。网页数据里人员只给账号，影响版本只给编号，
 * 动态只给类型和参数。lang 是语言接口的内容，动态的文案模板在里面，拼出来和禅道页面上的一样。
 */
export declare function fromWebDetail(kind: string, body: Row, lang?: Row): Row;
