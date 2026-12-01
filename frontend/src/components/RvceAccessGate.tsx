import { Link } from 'react-router-dom';
import { Compass, Lock, LogOut, ShieldAlert } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { Footer } from './Footer';
import { GoogleSignInButton } from './GoogleSignInButton';
import { Header } from './Header';

interface RvceAccessGateProps {
  featureTitle: string;
  featureDescription: string;
}

export function RvceAccessGate({ featureTitle, featureDescription }: RvceAccessGateProps) {
  const { ssoUser, logoutGoogleSso } = useAuth();
  const isNonRvceSignedIn = Boolean(ssoUser && !ssoUser.is_rvce_member);

  return (
    <div className="min-h-screen flex flex-col bg-[#F5F7FA] pb-16 lg:pb-0">
      <Header />

      <main className="flex-1 flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-xl p-6 sm:p-8 shadow-xs space-y-5 text-center">
          <div className="w-14 h-14 rounded-2xl bg-[#EDF2FA] text-[#27447E] flex items-center justify-center mx-auto">
            {isNonRvceSignedIn ? (
              <ShieldAlert className="w-7 h-7 text-amber-600" />
            ) : (
              <Lock className="w-7 h-7" />
            )}
          </div>

          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#EDF2FA] text-[#27447E] text-[11px] font-bold uppercase tracking-wider">
              RVCE Institutional Access Only
            </div>
            <h1 className="text-xl font-bold text-[#202938]">{featureTitle}</h1>
            <p className="text-xs sm:text-sm text-[#64748B] leading-relaxed">
              {featureDescription}
            </p>
          </div>

          {isNonRvceSignedIn && ssoUser ? (
            <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-left space-y-2">
              <div className="text-xs font-bold text-amber-900">
                Public Visitor Account ({ssoUser.email})
              </div>
              <p className="text-xs text-amber-800 leading-relaxed">
                Non-RVCE email accounts can use <strong>Outdoor Campus Map &amp; Live GPS Navigation</strong>,
                but indoor building floor maps and the faculty directory require an official{' '}
                <strong>@rvce.edu.in</strong> Google account.
              </p>
              <button
                type="button"
                onClick={logoutGoogleSso}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white border border-amber-300 text-xs font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Switch to @rvce.edu.in Account
              </button>
            </div>
          ) : (
            <div className="pt-1">
              <GoogleSignInButton />
            </div>
          )}

          <div className="pt-4 border-t border-[#E2E8F0] space-y-2.5">
            <p className="text-xs text-[#64748B]">
              Visiting RVCE or don&apos;t have an <code>@rvce.edu.in</code> email?
            </p>
            <Link
              to="/map"
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-md bg-[#27447E] text-white text-xs sm:text-sm font-semibold hover:bg-[#1E3666] transition-colors"
            >
              <Compass className="w-4 h-4" />
              Continue to Public Outdoor Campus Map
            </Link>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
