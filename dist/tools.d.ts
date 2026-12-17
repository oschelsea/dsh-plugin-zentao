/**
 * 禅道 Agent 工具：让模型直接按产品 + 迭代查询需求/Bug/任务。
 *
 * 全部只读；参数与输出都用 JSON Schema 声明，render 生成适合模型阅读的中文摘要。
 */
import { type ToolDefinition } from './host.js';
import type { AgentQueries } from './agent-queries.js';
/** 创建全部工具。 */
export declare function createTools(queries: AgentQueries): Array<ToolDefinition<any, any>>;
