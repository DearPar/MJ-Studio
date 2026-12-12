import { useEffect, useState } from 'react';
import { api } from '../services/api';

export interface AgentRoleItem {
  id: string;
  name: string;
  short: string;
  tagline: string;
  desc: string;
  replyLead: string;
  capabilities: string[];
  /** 该角色推荐的技能 id（切换角色时自动套用） */
  recommendedSkills?: string[];
  dot: string;
}

/** 与后端 agents.js 一致的兜底目录：接口不可用时界面仍可用 */
const FALLBACK: AgentRoleItem[] = [
  {
    id: 'director',
    name: '总导演',
    short: '导演',
    tagline: '整体风格 · 叙事节奏 · 镜头方案',
    desc: '站在全片视角：定基调、控节奏、给完整可执行的镜头方案，默认角色。',
    replyLead: '【总导演】',
    capabilities: ['一句话到整片方案', '风格与光影基调', '分镜节奏把控'],
    recommendedSkills: ['cinematic_film_director', 'libtv-preset-4', 'libtv-preset-1'],
    dot: '#38bdf8',
  },
  {
    id: 'screenwriter',
    name: '编剧',
    short: '编剧',
    tagline: '人物弧光 · 冲突结构 · 台词',
    desc: '把创意变成有冲突和人物动机的故事，台词口语化、可演。',
    replyLead: '【编剧】',
    capabilities: ['故事骨架与反转', '可演台词', '人物动机梳理'],
    recommendedSkills: ['libtv-preset-17', 'libtv-preset-10', 'libtv-preset-1'],
    dot: '#a78bfa',
  },
  {
    id: 'storyboard',
    name: '分镜师',
    short: '分镜',
    tagline: '景别 · 机位 · 剪辑点',
    desc: '严格按 MiniMax H3 三段式输出：Shot 1 / 硬切 Shot 2 / 音景。',
    replyLead: '【分镜师】',
    capabilities: ['H3 三段式', '硬切与景别对比', '32kHz 音景描述'],
    recommendedSkills: ['漫剧提示词体系', 'libtv-preset-12', 'libtv-preset-5', 'libtv-preset-1'],
    dot: '#34d399',
  },
  {
    id: 'promptsmith',
    name: '提示词工程师',
    short: '提示词',
    tagline: '精炼英文 · 规避翻车词',
    desc: '把中文创意压成高密度提示词，只用正向描述。',
    replyLead: '【提示词工程师】',
    capabilities: ['高密度提示词', '正向措辞', '中英一致性'],
    recommendedSkills: ['libtv-preset-3', 'libtv-preset-11', 'libtv-preset-15', 'libtv-preset-1'],
    dot: '#f59e0b',
  },
  {
    id: 'editor',
    name: '剪辑师',
    short: '剪辑',
    tagline: '节奏 · 转场 · 音画同步',
    desc: '从成片角度审节奏：镜头时长、转场方式、音画对位。',
    replyLead: '【剪辑师】',
    capabilities: ['节奏与情绪曲线', '转场设计', '音画对位'],
    recommendedSkills: ['action_impact_frames', 'libtv-preset-9', 'libtv-preset-16'],
    dot: '#fb7185',
  },
  {
    id: 'skillkeeper',
    name: '技能助手',
    short: '技能',
    tagline: '写 Skill · 调规则 · 复用模板',
    desc: '帮你写 / 改 skills 目录下的提示词规则。',
    replyLead: '【技能助手】',
    capabilities: ['Skill 结构说明', '规则冲突检查', '模板复用'],
    recommendedSkills: [],
    dot: '#22d3ee',
  },
];

const ROLE_KEY = 'qiyu-agent-role';
let cache: AgentRoleItem[] | null = null;
let inflight: Promise<AgentRoleItem[]> | null = null;

function loadRoles(): Promise<AgentRoleItem[]> {
  if (cache) return Promise.resolve(cache);
  if (!inflight) {
    inflight = api
      .agentRoles()
      .then((r) => {
        cache = r.roles?.length ? r.roles : FALLBACK;
        return cache;
      })
      .catch(() => {
        cache = FALLBACK;
        return cache;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

export function getSavedAgentId(): string {
  try {
    return localStorage.getItem(ROLE_KEY) || 'director';
  } catch {
    return 'director';
  }
}

export function saveAgentId(id: string) {
  try {
    localStorage.setItem(ROLE_KEY, id);
    window.dispatchEvent(new CustomEvent('qiyu-agent-role-changed', { detail: id }));
  } catch {
    /* 忽略 */
  }
}

/** 角色目录 + 当前选中角色（模块级缓存，多个入口共享） */
export function useAgentRoles() {
  const [roles, setRoles] = useState<AgentRoleItem[]>(cache || FALLBACK);
  const [agentId, setAgentId] = useState<string>(getSavedAgentId());

  useEffect(() => {
    let alive = true;
    loadRoles().then((r) => {
      if (alive) setRoles(r);
    });
    const onRole = (e: Event) => setAgentId((e as CustomEvent<string>).detail || getSavedAgentId());
    window.addEventListener('qiyu-agent-role-changed', onRole);
    return () => {
      alive = false;
      window.removeEventListener('qiyu-agent-role-changed', onRole);
    };
  }, []);

  const role = roles.find((r) => r.id === agentId) || roles[0];

  return {
    roles,
    role,
    agentId: role?.id || 'director',
    setAgentId: (id: string) => {
      saveAgentId(id);
      setAgentId(id);
    },
  };
}
