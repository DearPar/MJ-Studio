# -*- coding: utf-8 -*-
"""给界面容器打 data-i18n 标记 + 语言偏好（幂等）"""
import io
import os

ROOT = 'web/src'


def patch(rel, pairs):
    p = os.path.join(ROOT, rel)
    s = io.open(p, encoding='utf-8').read()
    changed = 0
    for old, new in pairs:
        if new in s:
            continue
        if old not in s:
            print('  ! 未匹配:', rel, old[:40])
            continue
        s = s.replace(old, new, 1)
        changed += 1
    if changed:
        io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
        print('  +', rel, changed)


# 1) 设置弹窗整块
patch('components/HardwareWorkflowModal.tsx', [
    ('      <div\n        className="flex h-[86vh] w-full max-w-[1060px]',
     '      <div\n        data-i18n="true"\n        className="flex h-[86vh] w-full max-w-[1060px]'),
])

# 2) 左侧栏：顶栏 / 图标栏 / 展开面板 / 快捷键浮层
patch('components/LeftSidebar.tsx', [
    ('        className="fixed left-0 right-0 top-0 z-[48] flex h-12',
     '        data-i18n="true"\n        className="fixed left-0 right-0 top-0 z-[48] flex h-12'),
    ('      <aside\n        data-sidebar-rail="true"',
     '      <aside\n        data-i18n="true"\n        data-sidebar-rail="true"'),
    ('          className={`fixed bottom-4 left-[66px] top-[56px] z-[45]',
     '          data-i18n="true"\n          className={`fixed bottom-4 left-[66px] top-[56px] z-[45]'),
])

# 3) 底栏（外层 fixed 容器）
patch('components/BottomToolbar.tsx', [
    ('  return (\n    <>',
     '  return (\n    <div data-i18n="true">'),
    ('    </>\n  );\n};',
     '    </div>\n  );\n};'),
])

# 4) 空画布引导
patch('components/EmptyCanvasGuide.tsx', [
    ('  return (\n    <div',
     '  return (\n    <div\n      data-i18n="true"'),
])

# 5) 流水线预览：只标记头部与底部按钮区（跳过镜头内容）
patch('components/PipelinePreviewModal.tsx', [
    ('        <div className="flex items-start justify-between gap-3 border-b border-white/[0.08] px-5 py-3.5">',
     '        <div data-i18n="true" className="flex items-start justify-between gap-3 border-b border-white/[0.08] px-5 py-3.5">'),
    ('        <div className="flex items-center justify-between gap-3 border-t border-white/[0.07] px-5 py-3">',
     '        <div data-i18n="true" className="flex items-center justify-between gap-3 border-t border-white/[0.07] px-5 py-3">'),
])

# 6) 创作 Agent 抽屉：头部 / 角色条 / 三分页标签 / 输入栏（不碰消息内容）
patch('components/AgentDrawer.tsx', [
    ('      <div className="flex items-center justify-between border-b border-white/[0.07] px-4 py-3">',
     '      <div data-i18n="true" className="flex items-center justify-between border-b border-white/[0.07] px-4 py-3">'),
    ('      <div className="flex items-center gap-1 overflow-x-auto border-b border-white/[0.05] px-2.5 py-1.5">',
     '      <div data-i18n="true" className="flex items-center gap-1 overflow-x-auto border-b border-white/[0.05] px-2.5 py-1.5">'),
    ('      <div className="flex items-center gap-1.5 border-b border-white/[0.07] px-3 py-2">',
     '      <div data-i18n="true" className="flex items-center gap-1.5 border-b border-white/[0.07] px-3 py-2">'),
    ('          <form',
     '          <form\n            data-i18n="true"'),
])

print('标记完成')
