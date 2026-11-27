import {
  BarChart3,
  Coins,
  FilePlus2,
  FileSearch,
  FileText,
  Gem,
  Languages,
  LayoutDashboard,
  MessageCircle,
  PackageCheck,
  RefreshCw,
  Settings,
  Users
} from 'lucide-react';
import type { NavTab } from '@shared/types';
import { UI_LABELS, type AppLang } from '../i18n';

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  shopName: string;
  dbOk: boolean;
  platform: string;
  lang: AppLang;
  onToggleLang: () => void;
}

const NAV_ITEMS: Array<{ id: NavTab; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', icon: LayoutDashboard },
  { id: 'new-bill', icon: FilePlus2 },
  { id: 'quotations', icon: FileText },
  { id: 'purchases', icon: PackageCheck },
  { id: 'old-jewellery', icon: RefreshCw },
  { id: 'customers', icon: Users },
  { id: 'whatsapp-history', icon: MessageCircle },
  { id: 'pdf-viewer', icon: FileSearch },
  { id: 'reports', icon: BarChart3 },
  { id: 'rates', icon: Coins },
  { id: 'settings', icon: Settings }
];

export function Sidebar({
  activeTab,
  onSelectTab,
  shopName,
  dbOk,
  platform,
  lang,
  onToggleLang
}: SidebarProps) {
  const t = UI_LABELS[lang];

  return (
    <aside className="flex h-screen w-64 shrink-0 flex-col border-r border-stone-200 bg-stone-900 text-stone-100">
      <div className="flex items-center gap-3 border-b border-stone-800 px-5 py-5">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/20 text-amber-400">
          <Gem className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-white">
            {shopName || 'Jewellery Billing'}
          </p>
          <p className="text-xs text-stone-400">{t.offlineBadge}</p>
        </div>
      </div>

      <nav className="flex-1 space-y-1 px-3 py-4">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium transition-colors ${
                isActive
                  ? 'bg-amber-500 text-stone-950 shadow-sm'
                  : 'text-stone-300 hover:bg-stone-800 hover:text-white'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{t.nav[item.id]}</span>
            </button>
          );
        })}
      </nav>

      <div className="space-y-2 border-t border-stone-800 px-4 py-3 text-xs text-stone-400">
        <button
          type="button"
          onClick={onToggleLang}
          className="flex w-full items-center justify-between rounded-lg border border-stone-700 bg-stone-800/70 px-2.5 py-1.5 text-xs text-stone-200 hover:bg-stone-800"
        >
          <span className="flex items-center gap-1.5">
            <Languages className="h-3.5 w-3.5 text-amber-400" />
            {lang === 'en' ? 'Language: English' : 'भाषा: हिन्दी'}
          </span>
          <span className="font-semibold text-amber-400">
            {lang === 'en' ? 'हिन्दी' : 'EN'}
          </span>
        </button>

        <div className="flex items-center justify-between">
          <span className="flex items-center gap-2">
            <span
              className={`inline-block h-2 w-2 rounded-full ${
                dbOk ? 'bg-emerald-400' : 'bg-rose-400'
              }`}
            />
            {dbOk ? t.sqliteConnected : t.sqliteError}
          </span>
          <span className="rounded bg-stone-800 px-1.5 py-0.5 font-mono text-[11px] uppercase text-stone-300">
            {platform || 'desktop'}
          </span>
        </div>
      </div>
    </aside>
  );
}
