import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Building2,
  Compass,
  Layers,
  MapPin,
  MessageSquareText,
  Navigation,
  Send,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import { Footer } from '../components/Footer';
import { Header } from '../components/Header';
import { useAuth } from '../context/AuthContext';
import { campusApi } from '../services/api';

interface RagCard {
  kind: 'BUILDING' | 'DEPARTMENT' | 'ROOM' | 'FACULTY' | 'FACILITY';
  id: number;
  title: string;
  subtitle: string;
  badge?: string;
  building_id?: number | null;
  floor_id?: number | null;
  room_id?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  availability?: string | null;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  intent?: string;
  latencyMs?: number;
  cards?: RagCard[];
  suggestions?: string[];
}

const SAMPLE_QUESTIONS = [
  'Where is the CSE department and HOD cabin?',
  'How do I walk from Main Gate to Big Mingos food court?',
  'Which labs are on the 1st floor of EEE block?',
  'Find Dr. Sneha M in Computer Science department',
  'Where is the Central Library and placement cell?',
  'Show ATM, health centre, and canteen locations on campus',
];

export function CampusGuidePage() {
  const { hasRvceInternalAccess } = useAuth();
  const navigate = useNavigate();
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'Welcome to the RVCE Campus Guide Assistant! Ask me about any RVCE building, department, indoor lab/floor blueprint, faculty cabin availability, or walking route across the Mysuru Road campus.',
      suggestions: SAMPLE_QUESTIONS,
    },
  ]);

  const askQuestion = async (rawQuery: string) => {
    const q = rawQuery.trim();
    if (!q || loading) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: q,
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setLoading(true);

    try {
      const history = messages.slice(-4).map((m) => ({
        role: m.role,
        text: m.text,
      }));
      const res = await campusApi.askAssistant(q, history);
      const rawCards = res.cards || [];
      const filteredCards = hasRvceInternalAccess
        ? rawCards
        : rawCards.filter((c) => c.kind !== 'FACULTY' && c.kind !== 'ROOM');
      const restrictedHit = !hasRvceInternalAccess && filteredCards.length < rawCards.length;
      const botMsg: ChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        text: restrictedHit
          ? 'Faculty profiles, cabin numbers, and indoor floor plans are restricted to verified @rvce.edu.in Google accounts. Please sign in with your @rvce.edu.in Google account to view those details, or ask for outdoor building directions!'
          : res.answer,
        intent: res.intent,
        latencyMs: res.latency_ms,
        cards: filteredCards,
        suggestions: res.follow_up_suggestions || [],
      };
      setMessages((prev) => [...prev, botMsg]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          text: 'I can only help with RV College of Engineering (RVCE) campus navigation, buildings, departments, indoor rooms/labs, faculty directory, and campus facilities. Please try asking about an RVCE location.',
          suggestions: SAMPLE_QUESTIONS.slice(0, 3),
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void askQuestion(input);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F5F7FA] pb-16 lg:pb-0">
      <Header />

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 flex flex-col gap-5">
        {/* Header Card */}
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-10 h-10 rounded-lg bg-[#27447E] text-white flex items-center justify-center shrink-0 mt-0.5">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg sm:text-xl font-bold text-[#202938]">
                  RVCE Campus Guide Assistant
                </h1>
                <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[11px] font-semibold text-emerald-800">
                  Grounded Campus RAG
                </span>
              </div>
              <p className="text-xs sm:text-sm text-[#64748B] mt-0.5">
                Answers strictly from verified RVCE buildings (28), departments (20), faculty (339),
                indoor rooms, and facilities. Safely declines off-topic queries.
              </p>
            </div>
          </div>
          <Link
            to="/map"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#EDF2FA] text-[#27447E] text-xs font-semibold hover:bg-[#27447E] hover:text-white transition-colors shrink-0 self-start sm:self-center"
          >
            <Compass className="w-4 h-4" />
            Open Live GPS Map
          </Link>
        </div>

        {/* Chat Conversation Window */}
        <div className="flex-1 bg-white border border-[#E2E8F0] rounded-lg flex flex-col overflow-hidden min-h-[460px]">
          <div className="flex-1 p-4 sm:p-6 space-y-5 overflow-y-auto">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-3xl rounded-xl px-4 py-3 text-sm leading-relaxed ${
                    m.role === 'user'
                      ? 'bg-[#27447E] text-white font-medium'
                      : 'bg-[#F8FAFC] border border-[#E2E8F0] text-[#202938]'
                  }`}
                >
                  <div className="whitespace-pre-line">{m.text}</div>

                  {m.role === 'assistant' && m.intent && (
                    <div className="mt-2 pt-2 border-t border-[#E2E8F0] flex items-center gap-3 text-[11px] text-[#64748B]">
                      <span className="font-semibold text-[#27447E]">
                        Intent: {m.intent.replace(/_/g, ' ')}
                      </span>
                      {m.latencyMs !== undefined && <span>• {Math.round(m.latencyMs)} ms</span>}
                    </div>
                  )}
                </div>

                {/* Actionable Entity Cards */}
                {m.cards && m.cards.length > 0 && (
                  <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full max-w-3xl">
                    {m.cards.map((c) => (
                      <div
                        key={`${c.kind}-${c.id}-${c.title}`}
                        className="bg-white border border-[#CBD5E1] rounded-lg p-3.5 flex flex-col justify-between gap-2.5 shadow-2xs"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="px-2 py-0.5 rounded bg-[#EDF2FA] text-[#27447E] text-[10px] font-bold uppercase tracking-wider">
                              {c.badge || c.kind}
                            </span>
                            {c.availability && c.availability !== 'UNKNOWN' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 text-[10px] font-semibold">
                                <UserCheck className="w-3 h-3" />
                                {c.availability}
                              </span>
                            )}
                          </div>
                          <div className="text-sm font-bold text-[#202938] mt-1.5">{c.title}</div>
                          <div className="text-xs text-[#64748B] mt-0.5">{c.subtitle}</div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#F1F5F9]">
                          {c.building_id && (
                            <button
                              type="button"
                              onClick={() => navigate(`/map?building=${c.building_id}`)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#27447E] text-white text-xs font-semibold hover:bg-[#1E3666] cursor-pointer"
                            >
                              <Navigation className="w-3 h-3" />
                              Navigate on Map
                            </button>
                          )}
                          {c.building_id && hasRvceInternalAccess && (
                            <button
                              type="button"
                              onClick={() =>
                                navigate(
                                  `/buildings/${c.building_id}${
                                    c.floor_id ? `?floor=${c.floor_id}` : ''
                                  }${c.room_id ? `&room=${c.room_id}` : ''}`
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-[#27447E] text-[#27447E] text-xs font-semibold hover:bg-[#EDF2FA] cursor-pointer"
                            >
                              <Layers className="w-3 h-3" />
                              Indoor Floors
                            </button>
                          )}
                          {!c.building_id && c.kind === 'FACILITY' && (
                            <button
                              type="button"
                              onClick={() => navigate(`/map?facility=${c.id}`)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#27447E] text-white text-xs font-semibold hover:bg-[#1E3666] cursor-pointer"
                            >
                              <MapPin className="w-3 h-3" />
                              Locate Facility
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Follow-Up Suggestion Chips */}
                {m.suggestions && m.suggestions.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-1.5 max-w-3xl">
                    {m.suggestions.map((sug) => (
                      <button
                        key={sug}
                        type="button"
                        onClick={() => void askQuestion(sug)}
                        className="px-3 py-1.5 rounded-full bg-[#EDF2FA] hover:bg-[#27447E] text-[#27447E] hover:text-white text-xs font-medium transition-colors cursor-pointer text-left"
                      >
                        {sug}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}

            {loading && (
              <div className="flex items-center gap-2 text-xs text-[#64748B] px-2">
                <MessageSquareText className="w-4 h-4 text-[#27447E] animate-pulse" />
                Searching verified RVCE spatial &amp; academic database…
              </div>
            )}
          </div>

          {/* Input Form */}
          <form
            onSubmit={handleSubmit}
            className="p-3 sm:p-4 bg-[#F8FAFC] border-t border-[#E2E8F0] flex items-center gap-2"
          >
            <Building2 className="w-4 h-4 text-[#64748B] hidden sm:block ml-1" />
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about any RVCE building, dept, lab floor, faculty cabin, or route..."
              className="flex-1 px-3.5 py-2.5 text-sm bg-white border border-[#CBD5E1] rounded-md focus:border-[#27447E] outline-none"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-md bg-[#27447E] text-white text-xs sm:text-sm font-semibold hover:bg-[#1E3666] disabled:opacity-50 transition-colors cursor-pointer shrink-0"
            >
              <Send className="w-4 h-4" />
              Ask Guide
            </button>
          </form>
        </div>
      </main>

      <Footer />
    </div>
  );
}
