import { Link, useLocation } from 'react-router-dom';

const TABS = [
  {
    to: '/',
    label: 'Главная',
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
        <path d="M9 22V12h6v10" />
      </svg>
    ),
  },
  {
    to: '/history',
    label: 'История',
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
        <path d="M3 3v5h5" />
        <path d="M12 7v5l4 2" />
      </svg>
    ),
  },
  {
    to: '/profile',
    label: 'Профиль',
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
        <circle cx="12" cy="7" r="4" />
      </svg>
    ),
  },
];

function TabBar() {
  const { pathname } = useLocation();
  if (pathname.startsWith('/join/') || pathname.startsWith('/screen/')) return null;

  return (
    <nav className="tab-bar fixed inset-x-0 bottom-0 z-10 flex border-t border-gray-200 bg-white">
      {TABS.map((t) => {
        const active = t.to === '/' ? pathname === '/' : pathname.startsWith(t.to);
        return (
          <Link
            key={t.to}
            to={t.to}
            className={
              'flex min-h-[44px] flex-1 flex-col items-center justify-center gap-1 py-2 ' +
              (active ? 'text-blue-600' : 'text-gray-500')
            }
          >
            {t.icon}
            <span className="text-xs">{t.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

export default TabBar;
