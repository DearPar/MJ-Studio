/**
 * LLM 模型目录（对齐 LibTV 的模型注册表格式）。
 * 每个条目选择后直接写入 llmConfig（baseUrl / model / protocol / providerName），
 * API Key 沿用已保存的配置（服务端为字段合并）。
 */
export interface LlmModelEntry {
  id: string;
  name: string;
  description: string;
  badge?: 'free' | 'new' | 'pro';
  providerName: string;
  protocol: 'openai' | 'anthropic';
  baseUrl: string;
  model: string;
  /** chip / 列表里的家族色点 */
  dot: string;
}

export const LLM_MODEL_CATALOG: LlmModelEntry[] = [
  {
    id: 'deepseek-v3',
    name: 'DeepSeek-V3',
    description: '通用创作与对话，中文语感稳，性价比高',
    badge: 'free',
    providerName: 'DeepSeek / OpenAI 兼容 API',
    protocol: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    dot: '#4f8ef7',
  },
  {
    id: 'deepseek-r1',
    name: 'DeepSeek-R1',
    description: '深度推理，擅长复杂拆解与剧情逻辑',
    badge: 'new',
    providerName: 'DeepSeek / OpenAI 兼容 API',
    protocol: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-reasoner',
    dot: '#4f8ef7',
  },
  {
    id: 'qwen3-max',
    name: '通义千问 Qwen3-Max',
    description: '阿里旗舰，长文与中文创作',
    providerName: '通义千问（DashScope 兼容）',
    protocol: 'openai',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen3-max',
    dot: '#a78bfa',
  },
  {
    id: 'glm-4-plus',
    name: '智谱 GLM-4-Plus',
    description: '中文语感好，适合剧本台词',
    providerName: '智谱 BigModel',
    protocol: 'openai',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'glm-4-plus',
    dot: '#f59e0b',
  },
  {
    id: 'minimax-text',
    name: 'MiniMax-Text-01',
    description: '超长上下文，长剧本不怕截断',
    providerName: 'MiniMax',
    protocol: 'openai',
    baseUrl: 'https://api.minimax.chat/v1',
    model: 'MiniMax-Text-01',
    dot: '#fb7185',
  },
  {
    id: 'claude-sonnet',
    name: 'Claude Sonnet 4',
    description: '复杂创作与长文结构，Anthropic 旗舰',
    badge: 'pro',
    providerName: 'Anthropic Claude',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    model: 'claude-sonnet-4-20250514',
    dot: '#f97316',
  },
  {
    id: 'gpt-4o',
    name: 'GPT-4o',
    description: 'OpenAI 多模态旗舰',
    badge: 'pro',
    providerName: 'OpenAI',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o',
    dot: '#10b981',
  },
  {
    id: 'ollama-qwen',
    name: '本地 Ollama · Qwen3',
    description: '完全本地推理，数据不出机器',
    providerName: '本地 Ollama',
    protocol: 'openai',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen3',
    dot: '#71717a',
  },
];

export const BADGE_LABEL: Record<string, string> = {
  free: '免费',
  new: '新品',
  pro: '旗舰',
};
