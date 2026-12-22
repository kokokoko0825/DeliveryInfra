import type { ReactNode } from 'react';

export function SwitcherWorkspace({ controls, sidebar }: { controls: ReactNode; sidebar: ReactNode }) {
  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0 space-y-4">{controls}</div>
      <aside className="space-y-4">{sidebar}</aside>
    </div>
  );
}
