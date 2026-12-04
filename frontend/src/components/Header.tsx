import { useEffect, useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import {
  Building2,
  ExternalLink,
  LayoutDashboard,
  Lock,
  LogIn,
  LogOut,
  MapPin,
  Menu,
  Moon,
  ShieldCheck,
  Sun,
  X,
} from 'lucide-react';
import { PUBLIC_EVENT_MODE } from '../config/eventMode';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import {
  getConnectionState,
  subscribeConnectionState,
  type ConnectionState,
} from '../services/api';
import { GoogleSignInButton } from './GoogleSignInButton';
import { ServerSettingsModal } from './ServerSettingsModal';

interface HeaderProps {
  compact?: boolean;
}

const ALL_NAV_ITEMS = [
  { to: '/', label: 'Home', end: true, rvceOnly: false },
  { to: '/map', label: 'Campus Map', end: false, rvceOnly: false },
  { to: '/buildings', label: 'Indoor Floors', end: false, rvceOnly: true },
  { to: '/guide', label: 'Assistant', end: false, rvceOnly: false },
  { to: '/directory', label: 'Faculty', end: false, rvceOnly: true },
  { to: '/facilities', label: 'Facilities', end: false, rvceOnly: false },
];
const NAV_ITEMS = PUBLIC_EVENT_MODE
  ? ALL_NAV_ITEMS.filter((item) => !item.rvceOnly)
  : ALL_NAV_ITEMS;

export function Header({ compact = false }: HeaderProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [googleModalOpen, setGoogleModalOpen] = useState(false);
  const [connState, setConnState] = useState<ConnectionState>(getConnectionState());
  const { user, ssoUser, hasRvceInternalAccess, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();

  useEffect(() => {
    return subscribeConnectionState(setConnState);
  }, []);

  const handleLogout = () => {
    logout();
    setMobileOpen(false);
    navigate('/');
  };

  return (
    <header className="sticky top-0 z-[1000] bg-white border-b border-[#E2E8F0]">
      {/* Official RVCE Institutional Top Utility Bar */}
      {!compact && (
        <div className="bg-[#27447E] text-white text-xs">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-8 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 truncate">
              <span className="font-medium tracking-wide">
                Rashtreeya Sikshana Samithi Trust
              </span>
              <span className="hidden md:inline text-white/50">|</span>
              <span className="hidden md:inline text-white/90 italic">
                Go, change the world®
              </span>
            </div>
            <div className="flex items-center gap-4 shrink-0">
              <span className="hidden sm:inline-flex items-center gap-1 text-white/85">
                <MapPin className="w-3.5 h-3.5" />
                Mysuru Road, Bengaluru – 560059
              </span>
              <a
                href="https://www.rvce.edu.in"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-white hover:underline font-medium"
              >
                rvce.edu.in
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          </div>
        </div>
      )}

      {/* Main Institutional Navigation Header */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className={`flex items-center justify-between gap-3 ${compact ? 'h-16' : 'h-20'}`}>
          {/* Authentic RVCE Emblem & Portal Identity */}
          <Link
            to="/"
            className="flex items-center gap-3 min-w-0 group"
            onClick={() => setMobileOpen(false)}
          >
            <img
              src="/assets/rvce-crest.png"
              alt="RV College of Engineering Official Emblem"
              className={`${compact ? 'h-10 w-10' : 'h-12 w-12'} object-contain shrink-0`}
            />
            <div className="min-w-0">
              <div className="text-base sm:text-lg font-bold text-[#202938] leading-tight tracking-tight group-hover:text-[#27447E] transition-colors truncate">
                RV College of Engineering<sup className="text-xs font-semibold">®</sup>
              </div>
              <div className="text-xs font-medium text-[#64748B] truncate">
                Campus Navigation &amp; Indoor GIS
              </div>
            </div>
          </Link>

          {/* Desktop Navigation Links */}
          <nav className="hidden lg:flex items-center gap-1" aria-label="Primary Navigation">
            {NAV_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `inline-flex items-center gap-1 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-[#EDF2FA] text-[#27447E] font-semibold'
                      : 'text-[#202938] hover:bg-[#F5F7FA] hover:text-[#27447E]'
                  }`
                }
              >
                <span>{item.label}</span>
                {item.rvceOnly && !hasRvceInternalAccess && (
                  <Lock className="w-3 h-3 text-[#64748B]" />
                )}
              </NavLink>
            ))}
          </nav>

          {/* Google SSO / Theme Toggle / Staff Portal Controls */}
          <div className="flex items-center gap-2 shrink-0">
            {/* Light / Dark Theme Toggle */}
            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex items-center justify-center w-9 h-9 rounded-full border border-[var(--rvce-border)] bg-[var(--rvce-surface-subtle)] text-[var(--rvce-text)] hover:border-[var(--rvce-primary)] hover:text-[var(--rvce-primary)] transition-colors cursor-pointer"
              title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              aria-label={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4 text-amber-400" />
              ) : (
                <Moon className="w-4 h-4 text-[var(--rvce-primary)]" />
              )}
            </button>

            {/* Server Connection Badge */}
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className={`hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
                connState === 'ONLINE'
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                  : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
              }`}
              title="Backend connection settings"
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  connState === 'ONLINE' ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
                }`}
              />
              <span>{connState === 'ONLINE' ? 'Live' : 'Offline'}</span>
            </button>

            {!PUBLIC_EVENT_MODE && (
              <div className="hidden lg:flex items-center gap-2">
              {user ? (
                <>
                  <Link
                    to="/portal"
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-semibold bg-[#27447E] text-white hover:bg-[#1E3666] transition-colors"
                  >
                    <LayoutDashboard className="w-3.5 h-3.5" />
                    Staff Portal
                  </Link>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="inline-flex items-center gap-1 px-2.5 py-2 rounded-md text-xs font-medium border border-[#E2E8F0] text-[#202938] hover:bg-[#F5F7FA] cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5 text-[#64748B]" />
                    Sign Out
                  </button>
                </>
              ) : ssoUser ? (
                <div className="flex items-center gap-2">
                  <div
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-semibold border ${
                      ssoUser.is_rvce_member
                        ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                        : 'bg-amber-50 text-amber-900 border-amber-200'
                    }`}
                  >
                    {ssoUser.picture ? (
                      <img
                        src={ssoUser.picture}
                        alt=""
                        className="w-4 h-4 rounded-full object-cover"
                      />
                    ) : (
                      <ShieldCheck className="w-3.5 h-3.5" />
                    )}
                    <span className="max-w-[140px] truncate">{ssoUser.email}</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium border border-[#E2E8F0] text-[#202938] hover:bg-[#F5F7FA] cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5 text-[#64748B]" />
                    Sign Out
                  </button>
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setGoogleModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-semibold bg-[#27447E] text-white hover:bg-[#1E3666] transition-colors cursor-pointer"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    Sign in with Google
                  </button>
                  <Link
                    to="/login"
                    className="inline-flex items-center gap-1 px-2.5 py-2 rounded-md text-xs font-semibold border border-[#CBD5E1] text-[#202938] hover:bg-[#F5F7FA] transition-colors"
                  >
                    Staff
                  </Link>
                </>
              )}
              </div>
            )}

            {/* Mobile Sign-In Quick Pill */}
            {!PUBLIC_EVENT_MODE && !user && !ssoUser && (
              <button
                type="button"
                onClick={() => setGoogleModalOpen(true)}
                className="lg:hidden inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#27447E] text-white text-xs font-semibold cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5" />
                Sign In
              </button>
            )}

            {/* Mobile Menu Toggle */}
            <button
              type="button"
              onClick={() => setMobileOpen((prev) => !prev)}
              className="lg:hidden inline-flex items-center justify-center p-2 rounded-md text-[#202938] hover:bg-[#F5F7FA] border border-[#E2E8F0]"
              aria-expanded={mobileOpen}
              aria-label="Toggle navigation menu"
            >
              {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>
      </div>

      {/* Google SSO Modal */}
      {googleModalOpen && (
        <div className="fixed inset-0 z-[2000] bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-xl border border-[#E2E8F0] shadow-xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[#202938]">
                  Sign in with Google — RVCE Portal
                </h2>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Sign in with your <strong>@rvce.edu.in</strong> email to unlock Indoor Building
                  Floor Plans &amp; Faculty Directory.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setGoogleModalOpen(false)}
                className="p-1 rounded hover:bg-[#F5F7FA] text-[#64748B] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <GoogleSignInButton
              onSuccess={() => {
                setGoogleModalOpen(false);
                setMobileOpen(false);
              }}
            />

            <div className="pt-2 border-t border-[#E2E8F0] text-[11px] text-[#64748B]">
              Non-RVCE accounts or guests can close this dialog and freely use{' '}
              <strong>Outdoor Campus Map &amp; Live GPS Navigation</strong>.
            </div>
          </div>
        </div>
      )}

      {/* Backend Settings Dialog */}
      <ServerSettingsModal
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
      />

      {/* Mobile Collapsible Menu */}
      {mobileOpen && (
        <div className="lg:hidden border-t border-[#E2E8F0] bg-white px-4 pt-2 pb-4 space-y-1 shadow-sm">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={() => setMobileOpen(false)}
              className={({ isActive }) =>
                `flex items-center justify-between px-3 py-2.5 rounded-md text-sm font-medium ${
                  isActive
                    ? 'bg-[#EDF2FA] text-[#27447E] font-semibold'
                    : 'text-[#202938] hover:bg-[#F5F7FA]'
                }`
              }
            >
              <span>{item.label}</span>
              {item.rvceOnly && !hasRvceInternalAccess && (
                <span className="inline-flex items-center gap-1 text-[11px] text-[#64748B]">
                  <Lock className="w-3 h-3" /> @rvce.edu.in
                </span>
              )}
            </NavLink>
          ))}
          {!PUBLIC_EVENT_MODE && (
          <div className="pt-2 mt-2 border-t border-[#E2E8F0] flex flex-col gap-2">
            {user ? (
              <>
                <div className="px-3 py-1.5 text-xs text-[#64748B] flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-[#27447E]" />
                  Signed in as <strong className="text-[#202938]">{user.username}</strong>
                </div>
                <Link
                  to="/portal"
                  onClick={() => setMobileOpen(false)}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-md text-sm font-semibold bg-[#27447E] text-white"
                >
                  <Building2 className="w-4 h-4" />
                  Open Staff Portal
                </Link>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-md text-sm font-medium border border-[#E2E8F0] text-[#202938]"
                >
                  <LogOut className="w-4 h-4" />
                  Sign Out
                </button>
              </>
            ) : ssoUser ? (
              <>
                <div className="px-3 py-1.5 text-xs text-[#64748B] flex items-center justify-between">
                  <span className="truncate font-medium text-[#202938]">{ssoUser.email}</span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      ssoUser.is_rvce_member
                        ? 'bg-emerald-50 text-emerald-800'
                        : 'bg-amber-50 text-amber-800'
                    }`}
                  >
                    {ssoUser.is_rvce_member ? 'RVCE Full' : 'Public Nav'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-md text-sm font-medium border border-[#E2E8F0] text-[#202938]"
                >
                  <LogOut className="w-4 h-4" />
                  Sign Out
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setMobileOpen(false);
                    setGoogleModalOpen(true);
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-md text-sm font-semibold bg-[#27447E] text-white"
                >
                  <LogIn className="w-4 h-4" />
                  Sign in with Google (@rvce.edu.in)
                </button>
                <Link
                  to="/login"
                  onClick={() => setMobileOpen(false)}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-md text-sm font-semibold border border-[#CBD5E1] text-[#202938]"
                >
                  Staff Portal Login (2FA)
                </Link>
              </>
            )}
          </div>
          )}
        </div>
      )}
    </header>
  );
}
