/**
 * 简 → 繁 界面转换（opencc-js，台湾正体）。
 * 只转换带 data-i18n 的界面容器，跳过 input/textarea/pre/code/.select-text，
 * 因此画布节点、提示词、聊天内容等用户文本不会被改动。
 */
import * as OpenCC from 'opencc-js';

const toTW = OpenCC.Converter({ from: 'cn', to: 'tw' });

export function toTraditional(text: string): string {
  if (!text) return text;
  try {
    return toTW(text);
  } catch {
    return text;
  }
}

const orig = new WeakMap<Node, string>();
const SKIP_TAGS = new Set(['INPUT', 'TEXTAREA', 'PRE', 'CODE', 'SCRIPT', 'STYLE', 'OPTION']);

function convertTextNode(node: Node, on: boolean) {
  const raw = node.nodeValue || '';
  if (!raw.trim()) return;
  if (on) {
    if (!orig.has(node)) orig.set(node, raw);
    const from = orig.get(node) || raw;
    const next = toTraditional(from);
    if (next !== raw) node.nodeValue = next;
  } else {
    const from = orig.get(node);
    if (from !== undefined && from !== raw) node.nodeValue = from;
    orig.delete(node);
  }
}

function walk(root: Element, on: boolean) {
  if (SKIP_TAGS.has(root.tagName) || root.hasAttribute('data-i18n-skip')) return;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => {
      const p = (n as Text).parentElement;
      if (!p) return NodeFilter.FILTER_REJECT;
      if (SKIP_TAGS.has(p.tagName)) return NodeFilter.FILTER_REJECT;
      if (p.closest('[data-i18n-skip]') || p.closest('.select-text')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  let n: Node | null = w.nextNode();
  while (n) {
    convertTextNode(n, on);
    n = w.nextNode();
  }
}

/** 对带 data-i18n 的容器执行（或撤销）转换 */
export function applyLanguage(on: boolean) {
  document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => walk(el, on));
}

let observer: MutationObserver | null = null;

/** 监听界面变化，把新渲染的界面文本也转换过去（仅繁体模式） */
export function watchLanguage(on: boolean) {
  observer?.disconnect();
  observer = null;
  if (!on) return;
  observer = new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === 'characterData') {
        convertTextNode(m.target, true);
        continue;
      }
      m.addedNodes.forEach((node) => {
        if (node.nodeType === Node.TEXT_NODE) convertTextNode(node, true);
        else if (node.nodeType === Node.ELEMENT_NODE) {
          const el = node as Element;
          if (el.hasAttribute('data-i18n')) walk(el, true);
          else if (el.closest('[data-i18n]')) walk(el, true);
        }
      });
    }
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
}
