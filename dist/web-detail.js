import { asRecord, toRows, toText, withoutInitial } from './payload.js';
const PEOPLE = ['assignedTo', 'openedBy', 'resolvedBy', 'closedBy'];
const nameIn = (users, account) => withoutInitial(toText(asRecord(users)?.[account])) || account;
/** 网页数据里人员只给账号，换成和 REST 一样带姓名的。users 是同一份数据里的账号姓名表。 */
export function withPeople(source, users) {
    const row = { ...source };
    for (const key of PEOPLE) {
        const account = toText(row[key]);
        // 关闭后的指派人是占位的 closed，不是真人
        if (account)
            row[key] = account === 'closed' ? '' : { account, realname: nameIn(users, account) };
    }
    return row;
}
/**
 * 把网页的详情数据整理成和 REST 详情一样的形状。网页数据里人员只给账号，影响版本只给编号，
 * 动态只给类型和参数。lang 是语言接口的内容，动态的文案模板在里面，拼出来和禅道页面上的一样。
 */
export function fromWebDetail(kind, body, lang = {}) {
    const builds = asRecord(body.builds) ?? {};
    const own = asRecord(lang[kind]) ?? {};
    const common = asRecord(asRecord(lang.action)?.desc) ?? {};
    const nameOf = (account) => nameIn(body.users, account);
    const describe = (action) => {
        const type = toText(action.action);
        const extra = toText(action.extra);
        const special = asRecord(asRecord(own.action)?.[type]);
        const template = toText(special?.main) || toText(common[type]) || toText(extra ? common.extra : common.common) || '$action';
        // 解决方案这类参数给的是代码，如 duplicate:123，名称在模板指定的选项表里
        const options = asRecord(own[toText(special?.extra)]);
        const option = toText(options?.[extra.toLowerCase().split(':')[0] ?? '']);
        const values = {
            ...action,
            actor: nameOf(toText(action.actor)),
            extra: option || (['assigned', 'toassigned'].includes(type) ? nameOf(extra) : extra)
        };
        return template.replace(/\$(\w+)/g, (_, key) => toText(values[key]));
    };
    const row = withPeople(asRecord(body[kind]) ?? {}, body.users);
    if (row.openedBuild)
        row.openedBuild = toText(row.openedBuild)
            .split(',')
            .map(id => ({ id, title: toText(builds[id]) || id }));
    row.actions = toRows(body.actions).map(action => ({
        ...action,
        actor: nameOf(toText(action.actor)),
        desc: describe(action)
    }));
    return row;
}
