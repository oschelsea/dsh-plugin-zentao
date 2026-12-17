export interface ImageRef {
    url: string;
    name: string;
}
/** 正文的一段：先文字，后面跟着紧挨着的图片。没有文字或没有图片时为空。 */
export interface RichPart {
    text: string;
    images: ImageRef[];
}
export declare const MAX_IMAGES = 20;
export declare function decodeEntities(text: string): string;
/** 从地址里取一个给人看的文件名，如 file-read-35861.png → 35861.png。 */
export declare function imageName(src: string): string;
/** 把描述里的图片地址转成绝对地址。站点根之外的相对路径按站点根补全，外站地址原样保留，由下载时拒绝。 */
export declare function resolveImageUrl(src: string, baseUrl: string): string | undefined;
/** 富文本转成文字和图片，先后次序与原文一致。 */
export declare function richParts(value: unknown, baseUrl: string): RichPart[];
/** 把几段正文接起来。前一段不是以图片结尾时，文字用 gap 接在一起。 */
export declare function joinParts(gap: string, ...groups: RichPart[][]): RichPart[];
/**
 * 校验并重写截图地址，只放行三种附件读取形式。
 * 禅道有些写操作是 GET 请求（如删除工时），描述内容又能被别人编辑，
 * 所以不能让任意站内地址带着当前登录态发出去；查询参数也只保留认识的几个。
 */
export declare function safeImageUrl(value: string, baseUrl: string): string;
/** 按文件头识别图片类型，不信任响应头和扩展名。SVG 可以带脚本，不支持。 */
export declare function imageTypeOf(bytes: Buffer): string | undefined;
/** 富文本转纯文本，图片直接去掉。要保留图片的用 richParts。 */
export declare function htmlToText(value: unknown): string;
