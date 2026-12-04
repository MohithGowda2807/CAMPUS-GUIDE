import { NavLink } from 'react-router-dom';
import {
  Compass,
  Home,
  Landmark,
  Layers,
  MessageSquareText,
  Users,
} from 'lucide-react';
import { PUBLIC_EVENT_MODE } from '../config/eventMode';

interface MobileBottomNavProps {
  onOpenSettings?: () => void;
}

export function MobileBottomNav(_props: MobileBottomNavProps) {
  const navItems = PUBLIC_EVENT_MODE
    ? [
        { to: '/', label: 'Home', icon: Home, end: true },
        { to: '/map', label: 'Map', icon: Compass, end: false },
        { to: '/guide', label: 'Assistant', icon: MessageSquareText, end: false },
        { to: '/facilities', label: 'Facilities', icon: Landmark, end: false },
      ]
    : [
        { to: '/', label: 'Home', icon: Home, end: true },
        { to: '/map', label: 'Map', icon: Compass, end: false },
        { to: '/buildings', label: 'Indoors', icon: Layers, end: false },
        { to: '/guide', label: 'Assistant', icon: MessageSquareText, end: false },
        { to: '/directory', label: 'Faculty', icon: Users, end: false },
      ];

  return (
    <nav
      aria-label="Mobile Bottom Navigation"
      className="fixed bottom-0 left-0 right-0 z-[1000] lg:hidden bg-white border-t border-slate-200 shadow-[0_-2px_12px_rgba(0,0,0,0.06)]"
      style={{ paddingBottom: 'env(safe-area-inset-bottom, 6px)' }}
    >
      <div className="flex items-center justify-around h-14 px-1 max-w-lg mx-auto">
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `flex flex-col items-center justify-center flex-1 h-full py-1 text-[11px] font-medium transition-colors select-none ${
                  isActive
                    ? 'text-[#27447E] font-semibold'
                    : 'text-slate-500 hover:text-slate-700 active:scale-95'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <div
                    className={`p-1 rounded-full transition-transform ${
                      isActive ? 'bg-blue-50 scale-105' : ''
                    }`}
                  >
                    <Icon
                      className={`w-5 h-5 ${
                        isActive ? 'text-[#27447E] stroke-[2.2]' : 'text-slate-500'
                      }`}
                    />
                  </div>
                  <span className="leading-tight mt-0.5">{item.label}</span>
                </>
              )}
            </NavLink>
          );
        })}
      </div>
    </nav>
  );
}
