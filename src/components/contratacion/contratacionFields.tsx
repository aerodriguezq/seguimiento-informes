import React from 'react';

export const INPUT = 'w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-blue-600 disabled:bg-slate-50 disabled:text-slate-500';

export const Field: React.FC<{ label: string; wide?: boolean; children: React.ReactNode }> = ({ label, wide, children }) => (
  <label className={`block space-y-1 ${wide ? 'sm:col-span-2' : ''}`}>
    <span className="text-[11px] font-semibold text-slate-600">{label}</span>
    {children}
  </label>
);

export const DateInput: React.FC<{ name?: string; value: string; onChange: (value: string) => void; required?: boolean; autoFocus?: boolean }> = ({ name, value, onChange, required, autoFocus }) => (
  <input type="date" name={name} min="2000-01-01" max="2100-12-31" value={value} required={required} autoFocus={autoFocus} onChange={(e) => onChange(e.target.value)} className={INPUT} />
);
