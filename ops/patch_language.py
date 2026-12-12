# -*- coding: utf-8 -*-
"""挂载语言同步 + 设置页语言三选一（幂等）"""
import io

# 1) App.tsx
p = 'web/src/App.tsx'
s = io.open(p, encoding='utf-8').read()
if 'useLanguageSync' not in s:
    s = s.replace(
        "import { useCompletionNotifier } from './hooks/useCompletionNotifier';",
        "import { useCompletionNotifier } from './hooks/useCompletionNotifier';\nimport { useLanguageSync } from './hooks/useLanguageSync';",
        1,
    )
    s = s.replace("  useCompletionNotifier();", "  useCompletionNotifier();\n  useLanguageSync();", 1)
    io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
    print('App 已挂载')

# 2) GeneralSection
p2 = 'web/src/components/settings/GeneralSection.tsx'
s2 = io.open(p2, encoding='utf-8').read()
old = """        <Row title="界面语言" hint="切换后需重新加载界面（当前仅中文可用）">
          <Segmented
            value="zh"
            onChange={() => pushToast('当前版本仅支持简体中文', 'info')}
            options={[
              { value: 'zh' as const, label: '简体中文' },
              { value: 'en' as const, label: 'English', hint: '未接入', disabled: true },
            ]}
          />
        </Row>"""
new = """        <Row title="界面语言" hint="繁體為字形轉換，不改動畫布內容與提示詞；English 尚未接入">
          <Segmented
            value={prefs.language}
            onChange={(v) => {
              update({ language: v });
              pushToast(v === 'zh-Hant' ? '已切換為繁體中文' : '已切換為简体中文', 'success');
            }}
            options={[
              { value: 'zh-Hans' as const, label: '简体中文' },
              { value: 'zh-Hant' as const, label: '繁體中文' },
              { value: 'en' as const, label: 'English', hint: '未接入', disabled: true },
            ]}
          />
        </Row>"""
if old in s2:
    s2 = s2.replace(old, new, 1)
    io.open(p2, 'w', encoding='utf-8', newline='\n').write(s2)
    print('GeneralSection 已更新')
else:
    print('!! 语言行未匹配，跳过')
