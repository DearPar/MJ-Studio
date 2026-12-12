import React from 'react';

/** 设置页通用卡片 */
export const Card: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className = '' }) => (
  <div className={`rounded-2xl border border-white/[0.07] bg-white/[0.025] p-3.5 ${className}`}>{children}</div>
);

/** 卡片小标题 */
export const CardTitle: React.FC<{ icon?: React.ReactNode; title: string; hint?: string; right?: React.ReactNode }> = ({
  icon,
  title,
  hint,
  right,
}) => (
  <div className="mb-2.5 flex items-start justify-between gap-3">
    <div className="min-w-0">
      <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-zinc-100">
        {icon}
        <span className="truncate">{title}</span>
      </div>
      {hint && <div className="mt-0.5 text-[10.5px] leading-relaxed text-zinc-500">{hint}</div>}
    </div>
    {right && <div className="shrink-0">{right}</div>}
  </div>
);

/** 一行设置项：左标题/说明，右控件 */
export const Row: React.FC<{ title: string; hint?: string; children: React.ReactNode }> = ({ title, hint, children }) => (
  <div className="flex items-center justify-between gap-4 border-b border-white/[0.05] py-2.5 last:border-b-0 last:pb-0 first:pt-0">
    <div className="min-w-0">
      <div className="text-[12px] text-zinc-200">{title}</div>
      {hint && <div className="mt-0.5 text-[10.5px] leading-relaxed text-zinc-500">{hint}</div>}
    </div>
    <div className="shrink-0">{children}</div>
  </div>
);

/** 开关 */
export const Toggle: React.FC<{ checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }> = ({
  checked,
  onChange,
  disabled,
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    disabled={disabled}
    onClick={() => onChange(!checked)}
    className={`relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors ${
      checked ? 'bg-emerald-500/80' : 'bg-white/[0.12]'
    } ${disabled ? 'cursor-not-allowed opacity-45' : ''}`}
  >
    <span
      className={`absolute top-[3px] h-4 w-4 rounded-full bg-white transition-all ${checked ? 'left-[19px]' : 'left-[3px]'}`}
    />
  </button>
);

/** 分段选择 */
export const Segmented = <T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: Array<{ value: T; label: string; hint?: string; disabled?: boolean }>;
  onChange: (v: T) => void;
}) => (
  <div className="flex gap-1 rounded-xl border border-white/[0.08] bg-white/[0.03] p-0.5">
    {options.map((o) => (
      <button
        key={o.value}
        type="button"
        disabled={o.disabled}
        onClick={() => onChange(o.value)}
        title={o.hint}
        className={`rounded-lg px-2.5 py-1 text-[11px] transition-colors ${
          value === o.value
            ? 'bg-sky-500/25 text-sky-100'
            : o.disabled
              ? 'cursor-not-allowed text-zinc-600'
              : 'text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100'
        }`}
      >
        {o.label}
      </button>
    ))}
  </div>
);

/** 只读键值展示 */
export const KV: React.FC<{ k: string; v: React.ReactNode; mono?: boolean }> = ({ k, v, mono }) => (
  <div className="flex items-start justify-between gap-3 py-1.5 text-[11.5px]">
    <span className="shrink-0 text-zinc-500">{k}</span>
    <span className={`min-w-0 break-all text-right text-zinc-200 ${mono ? 'font-mono text-[11px]' : ''}`}>{v}</span>
  </div>
);
