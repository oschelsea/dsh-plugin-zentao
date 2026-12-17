import { ZentaoError } from './http.js';
export const MAX_IMAGES = 20;
/** 转文字时占住图片的位置，用的是私有区字符，正文里不会有 */
const MARK = '\uE000';
const ENTITIES = {
    nbsp: ' ',
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    ldquo: '“',
    rdquo: '”',
    lsquo: '‘',
    rsquo: '’',
    mdash: '—',
    ndash: '–',
    hellip: '…',
    middot: '·'
};
export function decodeEntities(text) {
    return text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (whole, dec, hex, name) => {
        if (name)
            return ENTITIES[name.toLowerCase()] ?? whole;
        const code = dec ? Number(dec) : parseInt(hex, 16);
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    });
}
function imgSrc(tag) {
    const matched = /\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    return decodeEntities(matched?.[1] ?? matched?.[2] ?? matched?.[3] ?? '').trim();
}
/** 从地址里取一个给人看的文件名，如 file-read-35861.png → 35861.png。 */
export function imageName(src) {
    const file = src
        .replace(/[{}]/g, '')
        .split(/[?#]/)[0]
        ?.split('/')
        .pop()
        ?.replace(/^file-read-/i, '') ?? '';
    return /^[\w.-]{1,120}$/.test(file) ? file : 'image';
}
/** 把描述里的图片地址转成绝对地址。站点根之外的相对路径按站点根补全，外站地址原样保留，由下载时拒绝。 */
export function resolveImageUrl(src, baseUrl) {
    const base = new URL(baseUrl + '/');
    // 禅道正文里的占位写法：{35861.png}
    const placeholder = /^\{(\d+\.\w+)\}$/.exec(src);
    let path = placeholder ? `file-read-${placeholder[1]}` : src;
    if (!path || /^data:/i.test(path))
        return undefined;
    if (path.startsWith('/') && !path.startsWith('//') && !path.startsWith(base.pathname))
        path = path.slice(1);
    try {
        const url = new URL(path, base);
        return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined;
    }
    catch {
        return undefined;
    }
}
/** 富文本转成文字和图片，先后次序与原文一致。 */
export function richParts(value, baseUrl) {
    if (typeof value !== 'string')
        return [];
    const images = [];
    const marked = value.replaceAll(MARK, '').replace(/<img\b[^>]*>/gi, tag => {
        const src = imgSrc(tag);
        const url = images.length < MAX_IMAGES ? resolveImageUrl(src, baseUrl) : undefined;
        return url ? MARK + (images.push({ url, name: imageName(src) }) - 1) + MARK : '';
    });
    const parts = [{ text: '', images: [] }];
    // 整段转完文字再拆开，奇数项是图片的序号
    for (const [index, piece] of htmlToText(marked)
        .split(new RegExp(`${MARK}(\\d+)${MARK}`))
        .entries()) {
        const image = index % 2 ? images[Number(piece)] : undefined;
        if (image)
            parts.at(-1).images.push(image);
        else if (piece.trim() && index % 2 === 0)
            parts.push({ text: piece.trim(), images: [] });
    }
    return parts.filter(part => part.text || part.images.length);
}
/** 把几段正文接起来。前一段不是以图片结尾时，文字用 gap 接在一起。 */
export function joinParts(gap, ...groups) {
    const parts = [];
    for (const part of groups.flat()) {
        const last = parts.at(-1);
        if (!last || last.images.length)
            parts.push(part);
        else
            parts[parts.length - 1] = { text: [last.text, part.text].filter(Boolean).join(gap), images: part.images };
    }
    return parts;
}
/**
 * 校验并重写截图地址，只放行三种附件读取形式。
 * 禅道有些写操作是 GET 请求（如删除工时），描述内容又能被别人编辑，
 * 所以不能让任意站内地址带着当前登录态发出去；查询参数也只保留认识的几个。
 */
export function safeImageUrl(value, baseUrl) {
    const reject = () => new ZentaoError('INVALID', '只能读取禅道附件里的图片');
    const base = new URL(baseUrl + '/');
    let url;
    try {
        url = new URL(value);
    }
    catch {
        throw reject();
    }
    if (url.origin !== base.origin || url.username || url.password)
        throw reject();
    if (!url.pathname.startsWith(base.pathname))
        throw reject();
    const path = url.pathname.slice(base.pathname.length);
    // 编码过的斜杠可能在服务器端被还原成上级目录
    if (/%2f|%5c|%00|%25/i.test(path))
        throw reject();
    if (/^file-read-\d+[\w-]*(?:\.\w+)?$/.test(path) || /^data\/upload\/[^?#]+$/.test(path)) {
        if (/\.(?:php|phtml|phar)(?:\/|$)/i.test(path))
            throw reject();
        return base.origin + base.pathname + path;
    }
    if (path === 'index.php') {
        const only = (name) => (url.searchParams.getAll(name).length === 1 ? url.searchParams.get(name) : '') ?? '';
        const type = only('t');
        const fileId = only('fileID');
        if (only('m') === 'file' && only('f') === 'read' && /^\d+$/.test(fileId) && /^\w*$/.test(type))
            return `${base.origin}${base.pathname}index.php?m=file&f=read&t=${type}&fileID=${fileId}`;
    }
    throw reject();
}
/** 按文件头识别图片类型，不信任响应头和扩展名。SVG 可以带脚本，不支持。 */
export function imageTypeOf(bytes) {
    const head = bytes.toString('latin1', 0, 12);
    if (head.startsWith('\x89PNG\r\n\x1a\n'))
        return 'image/png';
    if (head.startsWith('\xff\xd8\xff'))
        return 'image/jpeg';
    if (head.startsWith('GIF8'))
        return 'image/gif';
    if (head.startsWith('RIFF') && head.endsWith('WEBP'))
        return 'image/webp';
    return undefined;
}
/** 富文本转纯文本，图片直接去掉。要保留图片的用 richParts。 */
export function htmlToText(value) {
    if (typeof value !== 'string')
        return '';
    const text = value
        .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
        .replace(/\r?\n/g, /<(?:p|div|br|li)\b/i.test(value) ? ' ' : '\n')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<li\b[^>]*>/gi, '- ')
        .replace(/<\/(?:p|div|li|ol|ul|tr|h[1-6]|pre|blockquote)>/gi, '\n')
        .replace(/<\/t[dh]>/gi, ' ')
        .replace(/<\/?[a-z!][^>]*>/gi, '');
    return decodeEntities(text)
        .replace(/ /g, ' ')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n[ \t]+/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}
