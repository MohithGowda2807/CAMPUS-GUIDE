import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { Lock, ShieldCheck } from 'lucide-react';
import { Footer } from '../components/Footer';
import { Header } from '../components/Header';
import { useAuth } from '../context/AuthContext';

export function StaffLoginPage() {
  const { user, mfaChallenge, login, verifyMfa, cancelMfa } = useAuth();
  const navigate = useNavigate();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (user) {
    return <Navigate to="/portal" replace />;
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const profile = await login(username.trim(), password);
      if (profile) {
        navigate('/portal', { replace: true });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleMfaSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await verifyMfa(totpCode.trim());
      navigate('/portal', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid 6-digit Authenticator code.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F5F7FA]">
      <Header />

      <main className="flex-1 flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-lg p-6 sm:p-8 space-y-6">
          <div className="flex items-center gap-3.5 pb-4 border-b border-[#E2E8F0]">
            <img
              src="/assets/rvce-crest.png"
              alt="RVCE Official Emblem"
              className="h-12 w-12 object-contain"
            />
            <div>
              <h1 className="text-lg font-bold text-[#202938]">Staff &amp; Administrator Sign In</h1>
              <p className="text-xs text-[#64748B]">
                Authorised RVCE Reception, Faculty &amp; Estate Portal
              </p>
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-md bg-red-50 border border-red-200 text-xs text-red-800 font-medium">
              {error}
            </div>
          )}

          {!mfaChallenge ? (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#202938] mb-1.5">
                  Official RVCE Email (@rvce.edu.in)
                </label>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="name@rvce.edu.in"
                  className="w-full px-3 py-2 text-sm bg-[#F5F7FA] border border-[#E2E8F0] rounded-md focus:bg-white focus:border-[#27447E] outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#202938] mb-1.5">
                  Password
                </label>
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your account password"
                  className="w-full px-3 py-2 text-sm bg-[#F5F7FA] border border-[#E2E8F0] rounded-md focus:bg-white focus:border-[#27447E] outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-md bg-[#27447E] text-white text-sm font-semibold hover:bg-[#1E3666] disabled:opacity-60 transition-colors cursor-pointer"
              >
                <Lock className="w-4 h-4" />
                {submitting ? 'Signing In…' : 'Sign In to Staff Portal'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleMfaSubmit} className="space-y-4">
              <div className="p-3 rounded-md bg-[#EDF2FA] border border-[#CBD5E1] text-xs text-[#202938] space-y-2">
                <div className="font-bold text-[#27447E]">
                  {mfaChallenge.challenge_name === 'MFA_SETUP'
                    ? 'Step 2: First-Time Authenticator App (TOTP) Setup'
                    : 'Step 2: Enter 6-Digit Authenticator Code'}
                </div>
                <p className="text-[#475569] leading-relaxed">
                  {mfaChallenge.challenge_name === 'MFA_SETUP'
                    ? 'Add the key below in Google Authenticator or Microsoft Authenticator, then enter the 6-digit code:'
                    : `Enter the 6-digit code from your Authenticator app for ${mfaChallenge.email}:`}
                </p>
                {mfaChallenge.secret_code && (
                  <div className="p-2 bg-white border border-[#CBD5E1] rounded font-mono text-xs font-bold text-[#1D3563] break-all select-all">
                    Setup Key: {mfaChallenge.secret_code}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#202938] mb-1.5">
                  6-Digit Authenticator Code
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))}
                  placeholder="123456"
                  className="w-full px-3 py-2 text-center tracking-[0.3em] font-mono text-base bg-[#F5F7FA] border border-[#E2E8F0] rounded-md focus:bg-white focus:border-[#27447E] outline-none"
                />
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    cancelMfa();
                    setTotpCode('');
                    setError(null);
                  }}
                  className="px-3.5 py-2.5 rounded-md border border-[#CBD5E1] text-xs font-semibold text-[#475569] hover:bg-[#F5F7FA] cursor-pointer"
                >
                  Back
                </button>
                <button
                  type="submit"
                  disabled={submitting || totpCode.length !== 6}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-md bg-[#27447E] text-white text-sm font-semibold hover:bg-[#1E3666] disabled:opacity-60 transition-colors cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4" />
                  {submitting ? 'Verifying…' : 'Verify & Open Staff Portal'}
                </button>
              </div>
            </form>
          )}

          <div className="pt-3 border-t border-[#E2E8F0] flex items-start gap-2 text-xs text-[#64748B]">
            <ShieldCheck className="w-4 h-4 text-[#27447E] shrink-0 mt-0.5" />
            <span>
              All administrative actions and visitor log accesses are role-restricted and recorded
              in the institutional audit log.
            </span>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
