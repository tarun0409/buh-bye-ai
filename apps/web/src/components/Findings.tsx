import type { Category, Finding } from '@signal-remover/core';
import { formatBytes } from '../lib/files';
import { CATEGORY, CATEGORY_ORDER, Chip } from './ui';

/** The category a finding is listed under: its most sensitive one. */
const primary = (f: Finding): Category => CATEGORY_ORDER.find((c) => f.categories.includes(c)) ?? 'technical';

export function CategorySummary({ findings }: { findings: Finding[] }) {
  const counts = new Map<Category, number>();
  for (const f of findings) for (const c of new Set(f.categories)) counts.set(c, (counts.get(c) ?? 0) + 1);
  const present = CATEGORY_ORDER.filter((c) => counts.has(c));
  if (!present.length) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {present.map((c) => (
        <Chip key={c} category={c} />
      ))}
    </div>
  );
}

export function FindingList({ findings }: { findings: Finding[] }) {
  const sorted = [...findings].sort((a, b) => CATEGORY_ORDER.indexOf(primary(a)) - CATEGORY_ORDER.indexOf(primary(b)));
  return (
    <ul className="divide-y divide-slate-100 dark:divide-slate-800">
      {sorted.map((f, i) => (
        <li key={i} className="py-2.5">
          <div className="flex items-center justify-between gap-3">
            <span className="flex min-w-0 items-center gap-2">
              <span className={`size-2 shrink-0 rounded-full ${CATEGORY[primary(f)].dot}`} aria-hidden />
              <span className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">{f.container}</span>
            </span>
            {f.bytes > 0 && <span className="shrink-0 text-xs tabular-nums text-slate-500">{formatBytes(f.bytes)}</span>}
          </div>
          {f.details.length > 0 && (
            <ul className="mt-1 space-y-0.5 pl-4 text-xs text-slate-600 dark:text-slate-400">
              {f.details.map((d, j) => (
                <li key={j} className="break-words">{d}</li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
}
