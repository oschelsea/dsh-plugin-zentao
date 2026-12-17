import { type ZentaoCookie } from './http.js';
/** 禅道插件配置，保存在 $DSH_HOME/myco-zentao/config.json。含明文密码，只用于会话失效后静默重登，不能写日志或返回给界面。 */
export interface ZentaoConfig {
    version: 1;
    /** 站点根地址，保留 /zentao 这类子路径，不带尾部斜杠 */
    baseUrl: string;
    account: string;
    password: string;
    token?: string;
    cookies?: Record<string, ZentaoCookie>;
    lastExecutionId?: number;
    /** 各迭代上次选中的产品 */
    productsByExecution?: Record<string, number[]>;
}
/** 刻意使用独立目录，避免与参考插件 dsh-zentao-panel 的 zentao-panel/config.json 冲突。 */
export declare function zentaoConfigPath(): string;
export declare function normalizeBaseUrl(value: string): string;
export declare function defaultBaseUrl(): string;
/** 首次安装时可用环境变量预置账号；已有配置文件时不生效，之后以面板登录写入的为准。 */
export declare function seedConfigFromEnv(): ZentaoConfig | undefined;
/** 不存在或损坏都当作未配置。先等排队中的写入完成，读到的总是最新内容。 */
export declare function readConfig(): Promise<ZentaoConfig | undefined>;
export declare function writeConfig(config: ZentaoConfig): Promise<void>;
export declare function clearConfig(): Promise<void>;
