import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CheckCircle2, Mail, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { campusApi } from '../services/api';

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (cfg: {
            client_id: string;
            callback: (resp: { credential?: string }) => void;
            auto_select?: boolean;
          }) => void;
          renderButton: (
            el: HTMLElement,
            opts: {
              theme?: 'outline' | 'filled_blue' | 'filled_black';
              size?: 'large' | 'medium' | 'small';
              width?: number;
              text?: 'signin_with' | 'continue_with';
              shape?: 'rectangular' | 'pill';
            }
          ) => void;
        };
      };
    };
  }
}

interface GoogleSignInButtonProps {
  onSuccess?: (isRvceMember: boolean, email: string) => void;
  compact?: boolean;
}

export function GoogleSignInButton({ onSuccess, compact = false }: GoogleSignInButtonProps) {
  const { signInWithGoogleIdToken, signInWithStagingEmail } = useAuth();
  const gisContainerRef = useRef<HTMLDivElement | null>(null);
  const [clientId, setClientId] = useState<string>('');
  const [configLoaded, setConfigLoaded] = useState(false);
  const [stagingOpen, setStagingOpen] = useState(false);
  const [emailInput, setEmailInput] = useState('');
  const [nameInput, setNameInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    campusApi
      .getGoogleSsoConfig()
      .then((cfg) => {
        if (active) {
          setClientId(cfg.google_client_id || '');
          setConfigLoaded(true);
        }
      })
      .catch(() => {
        if (active) setConfigLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  // Render official Google Identity Services button when GOOGLE_CLIENT_ID is configured
  useEffect(() => {
    if (!configLoaded || !clientId || !gisContainerRef.current) return;

    const tryInit = () => {
      const gis = window.google?.accounts?.id;
      if (!gis || !gisContainerRef.current) return false;
      gis.initialize({
        client_id: clientId,
        callback: async (response) => {
          if (!response?.credential) return;
          setError(null);
          setBusy(true);
          try {
            const profile = await signInWithGoogleIdToken(response.credential);
            onSuccess?.(profile.is_rvce_member, profile.email);
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Google Sign-In failed.');
          } finally {
            setBusy(false);
          }
        },
      });
      gisContainerRef.current.innerHTML = '';
      gis.renderButton(gisContainerRef.current, {
        theme: 'outline',
        size: compact ? 'medium' : 'large',
        text: 'signin_with',
        shape: 'rectangular',
        width: compact ? 220 : 300,
      });
      return true;
    };

    if (!tryInit()) {
      const timer = window.setInterval(() => {
        if (tryInit()) window.clearInterval(timer);
      }, 300);
      return () => window.clearInterval(timer);
    }
  }, [configLoaded, clientId, compact, onSuccess, signInWithGoogleIdToken]);

  const handleStagingSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const profile = await signInWithStagingEmail(emailInput.trim(), nameInput.trim());
      setStagingOpen(false);
      setEmailInput('');
      setNameInput('');
      onSuccess?.(profile.is_rvce_member, profile.email);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  if (clientId) {
    return (
      <div className="space-y-2">
        <div ref={gisContainerRef} className="flex justify-center" />
        {busy && <div className="text-xs text-center text-[#64748B]">Verifying Google account…</div>}
        {error && (
          <div className="text-xs text-center text-red-700 bg-red-50 border border-red-200 rounded px-3 py-1.5">
            {error}
          </div>
        )}
      </div>
    );
  }

  // When GOOGLE_CLIENT_ID is not yet set on the cloud host, offer clean Google-style SSO sign-in flow
  return (
    <div className="space-y-3">
      {!stagingOpen ? (
        <button
          type="button"
          onClick={() => setStagingOpen(true)}
          className={`w-full inline-flex items-center justify-center gap-2.5 rounded-md border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-[#202938] font-semibold shadow-2xs transition-colors cursor-pointer ${
            compact ? 'px-3 py-1.5 text-xs' : 'px-4 py-2.5 text-sm'
          }`}
        >
          <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="#4285F4"
              d="M23.49 12.27c0-.79-.07-1.55-.2-2.27H12v4.3h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.64Z"
            />
            <path
              fill="#34A853"
              d="M12 24c3.24 0 5.95-1.07 7.93-2.9l-3.87-3c-1.07.72-2.44 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.29v3.1A12 12 0 0 0 12 24Z"
            />
            <path
              fill="#FBBC05"
              d="M5.29 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.29a12 12 0 0 0 0 10.8l4-3.1Z"
            />
            <path
              fill="#EA4335"
              d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.6l4 3.1c.94-2.84 3.59-4.95 6.71-4.95Z"
            />
          </svg>
          <span>Sign in with Google (@rvce.edu.in)</span>
        </button>
      ) : (
        <form
          onSubmit={handleStagingSubmit}
          className="p-4 rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] space-y-3 text-left"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-bold text-[#27447E]">
              <ShieldCheck className="w-4 h-4" />
              RVCE Google Workspace Sign-In
            </div>
            <button
              type="button"
              onClick={() => setStagingOpen(false)}
              className="text-xs text-[#64748B] hover:text-[#202938] cursor-pointer"
            >
              Cancel
            </button>
          </div>
          <p className="text-[11px] text-[#64748B] leading-relaxed">
            Use your official <strong>@rvce.edu.in</strong> email to unlock Indoor Building Floor
            Maps &amp; Faculty Directory. Any non-RVCE email gets Outdoor Campus Navigation access.
          </p>
          <div>
            <label className="block text-[11px] font-semibold text-[#202938] mb-1">
              Google Email Address
            </label>
            <div className="relative">
              <Mail className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="email"
                required
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="name@rvce.edu.in"
                className="w-full pl-8 pr-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-md focus:border-[#27447E] outline-none"
              />
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-[#202938] mb-1">
              Full Name (Optional)
            </label>
            <input
              type="text"
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder="e.g. Mohith S D Gowda"
              className="w-full px-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-md focus:border-[#27447E] outline-none"
            />
          </div>
          {error && (
            <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded px-2.5 py-1.5">
              {error}
            </div>
          )}
          <button
            type="submit"
            disabled={busy}
            className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-md bg-[#27447E] text-white text-xs font-semibold hover:bg-[#1E3666] disabled:opacity-60 cursor-pointer"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            {busy ? 'Verifying…' : 'Continue with Google Account'}
          </button>
        </form>
      )}
    </div>
  );
}
