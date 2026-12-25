import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Award,
  BarChart3,
  Bell,
  BellOff,
  Bot,
  Calendar,
  CheckCircle2,
  Clock,
  LogIn,
  LogOut,
  MapPin,
  MessageSquare,
  Mic,
  MicOff,
  Radio,
  Send,
  Shield,
  Sparkles,
  Trophy,
  WifiOff,
  X,
  Zap
} from 'lucide-react';
import { useMatchSocket } from './hooks/useMatchSocket.js';

const STORAGE_USER_KEY = 'krikbuzz_auth';
const STORAGE_OFFLINE_SCORE_KEY = 'krikbuzz_offline_match_demo';

const TEAM_STYLES = {
  IND: { bg: 'bg-sky-500/15', text: 'text-sky-300', border: 'border-sky-500/30' },
  AUS: { bg: 'bg-amber-500/15', text: 'text-amber-300', border: 'border-amber-500/30' }
};

function readStoredAuth() {
  try {
    const raw = localStorage.getItem(STORAGE_USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function BallPill({ ball }) {
  if (ball.is_wicket) {
    return (
      <span className="font-mono-num inline-flex h-7 w-7 items-center justify-center rounded-full bg-rose-500/20 border border-rose-500/50 text-[11px] font-bold text-rose-300">
        W
      </span>
    );
  }
  if (ball.extras_type === 'wide') {
    return (
      <span className="font-mono-num inline-flex h-7 px-1.5 items-center justify-center rounded-full bg-amber-500/15 border border-amber-500/35 text-[10px] font-bold text-amber-300">
        WD
      </span>
    );
  }
  if (ball.extras_type === 'noball') {
    return (
      <span className="font-mono-num inline-flex h-7 px-1.5 items-center justify-center rounded-full bg-amber-500/15 border border-amber-500/35 text-[10px] font-bold text-amber-300">
        NB
      </span>
    );
  }
  if (ball.runs_batter === 6) {
    return (
      <span className="font-mono-num inline-flex h-7 w-7 items-center justify-center rounded-full bg-emerald-500 text-[11px] font-extrabold text-slate-950 shadow-sm shadow-emerald-500/30">
        6
      </span>
    );
  }
  if (ball.runs_batter === 4) {
    return (
      <span className="font-mono-num inline-flex h-7 w-7 items-center justify-center rounded-full bg-sky-500/25 border border-sky-400/50 text-[11px] font-bold text-sky-200">
        4
      </span>
    );
  }
  return (
    <span className="font-mono-num inline-flex h-7 w-7 items-center justify-center rounded-full bg-white/[0.05] border border-white/10 text-[11px] font-semibold text-slate-300">
      {ball.total_runs === 0 ? '•' : ball.total_runs}
    </span>
  );
}

export default function App() {
  const [auth, setAuth] = useState(readStoredAuth);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [authMode, setAuthMode] = useState('login');
  const [authForm, setAuthForm] = useState({ email: '', password: '', name: '' });
  const [authError, setAuthError] = useState('');

  const [match, setMatch] = useState(() => {
    try {
      const cached = localStorage.getItem(STORAGE_OFFLINE_SCORE_KEY);
      return cached ? JSON.parse(cached) : null;
    } catch {
      return null;
    }
  });
  const [balls, setBalls] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [activeTab, setActiveTab] = useState('feed');
  const [sideTab, setSideTab] = useState('chat');
  const [pageView, setPageView] = useState('live'); // live | schedule
  const [scheduleFilter, setScheduleFilter] = useState('all'); // all | upcoming | completed | series
  const [allMatches, setAllMatches] = useState([]);
  const [allSeries, setAllSeries] = useState([]);
  const [selectedMatchModal, setSelectedMatchModal] = useState(null);

  const [leaderboard, setLeaderboard] = useState([]);
  const [myPredictions, setMyPredictions] = useState([]);
  const [selectedBucket, setSelectedBucket] = useState('6-10');
  const [predStatus, setPredStatus] = useState({ type: '', text: '' });

  const [chatMessages, setChatMessages] = useState([]);
  const [chatInput, setChatInput] = useState('');
  const [chatError, setChatError] = useState('');

  const [askInput, setAskInput] = useState('');
  const [askHistory, setAskHistory] = useState([]);
  const [asking, setAsking] = useState(false);
  const [listening, setListening] = useState(false);

  const [wicketAlerts, setWicketAlerts] = useState(false);
  const [isOnline, setIsOnline] = useState(navigator.onLine);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const authHeaders = useMemo(
    () => (auth?.token ? { Authorization: `Bearer ${auth.token}` } : {}),
    [auth]
  );

  const loadInitialData = useCallback(async () => {
    try {
      setLoadError('');
      const [matchRes, ballsRes, lbRes, chatRes, allMatchesRes, seriesRes] = await Promise.all([
        fetch('/api/matches/demo'),
        fetch('/api/matches/demo/balls?since=0'),
        fetch('/api/matches/demo/leaderboard'),
        fetch('/api/matches/demo/chat'),
        fetch('/api/matches'),
        fetch('/api/matches/series/all')
      ]);

      if (!matchRes.ok) throw new Error('Failed to fetch match');
      const matchData = await matchRes.json();
      setMatch(matchData.match);
      localStorage.setItem(STORAGE_OFFLINE_SCORE_KEY, JSON.stringify(matchData.match));

      if (ballsRes.ok) {
        const bData = await ballsRes.json();
        setBalls(bData.balls.slice(-45).reverse());
      }
      if (lbRes.ok) {
        const lData = await lbRes.json();
        setLeaderboard(lData.leaderboard || []);
      }
      if (chatRes.ok) {
        const cData = await chatRes.json();
        setChatMessages(cData.messages || []);
      }
      if (allMatchesRes.ok) {
        const amData = await allMatchesRes.json();
        setAllMatches(amData.matches || []);
      }
      if (seriesRes.ok) {
        const sData = await seriesRes.json();
        setAllSeries(sData.series || []);
      }
    } catch (err) {
      setLoadError(
        navigator.onLine
          ? err.message || 'Unable to load match data'
          : 'Offline mode: showing last cached scorecard'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadInitialData();
  }, [loadInitialData]);

  useEffect(() => {
    if (!auth?.token) {
      setMyPredictions([]);
      return;
    }
    fetch('/api/matches/demo/predictions', { headers: authHeaders })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.predictions) setMyPredictions(data.predictions);
      })
      .catch(() => {});
  }, [auth, authHeaders]);

  const { wsStatus, setLastSeq } = useMatchSocket({
    matchId: 'demo',
    onBall: (payload) => {
      const b = payload.ball;
      if (payload.scorecard) {
        setMatch(payload.scorecard);
        localStorage.setItem(STORAGE_OFFLINE_SCORE_KEY, JSON.stringify(payload.scorecard));
      }
      setBalls((prev) => {
        if (prev.some((item) => item.seq === b.seq)) return prev;
        return [b, ...prev].slice(0, 50);
      });
      if (b.is_wicket && wicketAlerts && 'Notification' in window && Notification.permission === 'granted') {
        new Notification(`WICKET! ${b.dismissed_batsman || b.batsman}`, {
          body: `${b.wicket_type || 'Out'} by ${b.bowler} (${b.over_num - 1}.${b.ball_in_over} ov)`
        });
      }
    },
    onCommentary: (payload) => {
      setBalls((prev) =>
        prev.map((b) => (b.seq === payload.seq ? { ...b, commentary: payload.commentary } : b))
      );
    },
    onChat: (msg) => {
      setChatMessages((prev) => {
        if (prev.some((m) => m.id === msg.id)) return prev;
        return [...prev.slice(-49), msg];
      });
    },
    onPredictionScored: (payload) => {
      if (payload.leaderboard) setLeaderboard(payload.leaderboard);
      if (auth?.token) {
        fetch('/api/matches/demo/predictions', { headers: authHeaders })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => d?.predictions && setMyPredictions(d.predictions))
          .catch(() => {});
      }
    },
    onInningsSummary: (payload) => {
      setMatch((prev) => {
        if (!prev) return prev;
        const existing = prev.inningsSummaries || [];
        const filtered = existing.filter((s) => s.innings !== payload.innings);
        return { ...prev, inningsSummaries: [...filtered, payload] };
      });
    }
  });

  useEffect(() => {
    if (match?.lastSeq) setLastSeq(match.lastSeq);
  }, [match?.lastSeq, setLastSeq]);

  async function toggleWicketAlerts() {
    if (!('Notification' in window)) return;
    if (wicketAlerts) {
      setWicketAlerts(false);
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm === 'granted') setWicketAlerts(true);
  }

  async function handleAuthSubmit(e) {
    e.preventDefault();
    setAuthError('');
    const endpoint = authMode === 'signup' ? '/api/auth/signup' : '/api/auth/login';
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(authForm)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Authentication failed');
      localStorage.setItem(STORAGE_USER_KEY, JSON.stringify(data));
      setAuth(data);
      setShowAuthModal(false);
      setAuthForm({ email: '', password: '', name: '' });
    } catch (err) {
      setAuthError(err.message);
    }
  }

  function logout() {
    localStorage.removeItem(STORAGE_USER_KEY);
    setAuth(null);
  }

  async function submitPrediction(e) {
    e.preventDefault();
    if (!auth) {
      setShowAuthModal(true);
      return;
    }
    if (!match?.nextPredictableOver) {
      setPredStatus({ type: 'error', text: 'No upcoming over available in this innings.' });
      return;
    }
    setPredStatus({ type: '', text: '' });
    try {
      const res = await fetch('/api/matches/demo/predictions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          innings: match.currentInnings,
          over: match.nextPredictableOver,
          bucket: selectedBucket
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to place prediction');
      setMyPredictions((prev) => [...prev, data.prediction]);
      setPredStatus({
        type: 'ok',
        text: `Locked ${selectedBucket} runs for Over ${match.nextPredictableOver}`
      });
    } catch (err) {
      setPredStatus({ type: 'error', text: err.message });
    }
  }

  async function sendChat(e) {
    e.preventDefault();
    if (!auth) {
      setShowAuthModal(true);
      return;
    }
    const text = chatInput.trim();
    if (!text) return;
    setChatError('');
    try {
      const res = await fetch('/api/matches/demo/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ text })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to send message');
      setChatInput('');
    } catch (err) {
      setChatError(err.message);
    }
  }

  async function askMatch(questionText) {
    const q = (questionText ?? askInput).trim();
    if (!q) return;
    setAsking(true);
    setAskInput('');
    try {
      const res = await fetch('/api/matches/demo/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: q })
      });
      const data = await res.json();
      setAskHistory((prev) => [
        { q, a: data.answer || data.error || 'No response' },
        ...prev
      ]);
    } catch {
      setAskHistory((prev) => [
        { q, a: 'Network error while querying match data.' },
        ...prev
      ]);
    } finally {
      setAsking(false);
    }
  }

  function startVoiceAsk() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      setAskHistory((prev) => [
        { q: 'Voice input', a: 'Voice recognition is not supported in this browser.' },
        ...prev
      ]);
      return;
    }
    const rec = new SpeechRec();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    setListening(true);
    rec.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript;
      if (transcript) askMatch(transcript);
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    rec.start();
  }

  async function triggerAdminSim(payload = {}) {
    if (!auth?.token) return;
    await fetch('/api/matches/demo/simulate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify(payload)
    });
  }

  const activeInningsData = match
    ? match.currentInnings === 1
      ? match.innings1
      : match.innings2
    : null;

  const latestBall = balls[0] || null;
  const currentOverBalls = useMemo(() => {
    if (!latestBall || !match) return [];
    return balls
      .filter(
        (b) =>
          b.cycle === match.currentCycle &&
          b.innings === match.currentInnings &&
          b.over_num === latestBall.over_num
      )
      .slice()
      .reverse();
  }, [balls, latestBall, match]);

  const notOutBatters = useMemo(
    () => (activeInningsData?.batters || []).filter((b) => !b.out).slice(-2),
    [activeInningsData]
  );

  const currentBowler = useMemo(() => {
    if (!latestBall || !activeInningsData) return null;
    return activeInningsData.bowlers.find((bw) => bw.name === latestBall.bowler) || null;
  }, [latestBall, activeInningsData]);

  const reqRate = useMemo(() => {
    if (!match?.targetRuns || match.currentInnings !== 2) return null;
    const needed = Math.max(0, match.targetRuns - match.score.runs);
    const ballsLeft = Math.max(0, match.oversLimit * 6 - match.score.legalBalls);
    if (ballsLeft === 0) return null;
    return {
      needed,
      ballsLeft,
      rrr: ((needed * 6) / ballsLeft).toFixed(2)
    };
  }, [match]);

  const battingStyle = TEAM_STYLES[match?.battingTeam] || TEAM_STYLES.IND;

  const renderChatPanel = () => (
    <div className="flex flex-col rounded-2xl border border-white/[0.07] bg-[#0e141f] overflow-hidden">
      <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-3">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-emerald-400" />
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-200">Live Fan Chat</h2>
        </div>
        <span className="rounded-full bg-white/[0.05] px-2 py-0.5 text-[10px] font-medium text-slate-400">
          AI Moderated · 5/10s
        </span>
      </div>

      <div className="h-72 lg:h-80 overflow-y-auto space-y-2.5 p-4 bg-[#090d16]/60">
        {chatMessages.length === 0 ? (
          <div className="flex h-full items-center justify-center text-xs text-slate-500">
            No messages yet. Drop the first cheer!
          </div>
        ) : (
          chatMessages.map((m) => (
            <div key={m.id} className="flex items-baseline gap-2 text-xs leading-relaxed">
              <span className="shrink-0 font-semibold text-emerald-400">{m.user_name}</span>
              <span className="text-slate-200 break-words">{m.text}</span>
            </div>
          ))
        )}
      </div>

      {chatError && (
        <div role="alert" className="border-t border-rose-500/30 bg-rose-500/10 px-4 py-2 text-[11px] text-rose-300">
          {chatError}
        </div>
      )}

      <form onSubmit={sendChat} className="flex gap-2 border-t border-white/[0.06] p-3 bg-[#0e141f]">
        <input
          type="text"
          value={chatInput}
          onChange={(e) => setChatInput(e.target.value)}
          placeholder={auth ? 'Send a message...' : 'Sign in to join fan chat'}
          aria-label="Fan chat message"
          className="flex-1 rounded-xl border border-white/10 bg-[#070b12] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-emerald-500/60 focus:outline-none"
        />
        <button
          type="submit"
          aria-label="Send chat message"
          className="inline-flex items-center justify-center rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-bold text-slate-950 transition hover:bg-emerald-400"
        >
          <Send className="h-3.5 w-3.5" />
        </button>
      </form>
    </div>
  );

  const renderAskPanel = () => (
    <div className="flex flex-col rounded-2xl border border-white/[0.07] bg-[#0e141f] overflow-hidden">
      <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-3">
        <div className="flex items-center gap-2">
          <Bot className="h-4 w-4 text-emerald-400" />
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-200">Ask the Match AI</h2>
        </div>
        <span className="rounded-full bg-emerald-500/10 border border-emerald-500/25 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
          Data-Grounded
        </span>
      </div>

      <div className="p-4 space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {['Who is the top scorer?', 'Most wickets?', 'Current run rate?', 'What is the weather?'].map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => askMatch(q)}
              className="rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:border-emerald-500/40 hover:bg-emerald-500/10 hover:text-emerald-200"
            >
              {q}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            askMatch();
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            value={askInput}
            onChange={(e) => setAskInput(e.target.value)}
            placeholder="Ask about batters, bowlers, run rate..."
            aria-label="Ask the match question"
            className="flex-1 rounded-xl border border-white/10 bg-[#070b12] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-emerald-500/60 focus:outline-none"
          />
          <button
            type="button"
            onClick={startVoiceAsk}
            aria-label="Voice Ask the Match"
            title="Voice Ask"
            className={`rounded-xl border px-2.5 py-2 text-xs transition ${
              listening
                ? 'border-rose-500 bg-rose-500/20 text-rose-300'
                : 'border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/[0.08]'
            }`}
          >
            {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </button>
          <button
            type="submit"
            disabled={asking}
            className="rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-bold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
          >
            {asking ? '...' : 'Ask'}
          </button>
        </form>

        <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
          {askHistory.length === 0 ? (
            <p className="text-[11px] leading-relaxed text-slate-500">
              Answers are computed strictly from recorded ball-by-ball SQLite data. Unrecorded topics are refused.
            </p>
          ) : (
            askHistory.map((item, idx) => (
              <div key={idx} className="rounded-xl border border-white/[0.06] bg-[#070b12]/80 p-3 text-xs space-y-1">
                <div className="font-semibold text-emerald-400">{item.q}</div>
                <div className="text-slate-200 leading-relaxed">{item.a}</div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#070b12] text-slate-100 pb-16">
      {/* Top Broadcast Header */}
      <header className="sticky top-0 z-30 border-b border-white/[0.07] bg-[#070b12]/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-emerald-600 font-black text-slate-950 shadow-lg shadow-emerald-500/20">
              K
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm sm:text-base font-extrabold tracking-tight text-white">
                  KRIKBUZZ <span className="text-emerald-400">LIVE</span>
                </h1>
                <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 border border-rose-500/30 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-rose-400">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-rose-500" />
                  Live
                </span>
              </div>
              <div className="flex items-center gap-2 text-[11px] text-slate-400">
                {isOnline ? (
                  <span className="inline-flex items-center gap-1 text-emerald-400/90">
                    <Radio className="h-3 w-3" />
                    {wsStatus === 'connected' ? 'Stream synced' : wsStatus}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-amber-400">
                    <WifiOff className="h-3 w-3" /> Offline scorecard
                  </span>
                )}
                <span className="hidden sm:inline text-slate-600">•</span>
                <span
                  title={match?.dataFeed?.lastError ? `Fallback reason: ${match.dataFeed.lastError}` : ''}
                  className="hidden sm:inline text-slate-400"
                >
                  Connected to{' '}
                  <strong className={match?.dataFeed?.mode === 'live_api' ? 'text-emerald-300' : 'text-sky-300'}>
                    {match?.dataFeed?.provider || 'Simulator (Demo)'}
                  </strong>
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <nav aria-label="Primary sections" className="flex items-center rounded-xl border border-white/10 bg-white/[0.03] p-0.5 mr-1">
              <button
                type="button"
                onClick={() => setPageView('live')}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                  pageView === 'live' ? 'bg-emerald-500 text-slate-950' : 'text-slate-300 hover:text-white'
                }`}
              >
                Live
              </button>
              <button
                type="button"
                onClick={() => setPageView('schedule')}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                  pageView === 'schedule' ? 'bg-emerald-500 text-slate-950' : 'text-slate-300 hover:text-white'
                }`}
              >
                Schedule &amp; Series
              </button>
            </nav>

            <button
              type="button"
              onClick={toggleWicketAlerts}
              aria-label="Toggle wicket push notifications"
              title="Wicket Alerts"
              className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition ${
                wicketAlerts
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.07]'
              }`}
            >
              {wicketAlerts ? <Bell className="h-3.5 w-3.5" /> : <BellOff className="h-3.5 w-3.5" />}
              <span className="hidden md:inline">{wicketAlerts ? 'Alerts On' : 'Alerts'}</span>
            </button>

            {auth ? (
              <div className="flex items-center gap-2">
                <span className="hidden sm:inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-slate-200">
                  {auth.user.role === 'admin' && <Shield className="h-3.5 w-3.5 text-amber-400" />}
                  {auth.user.name}
                </span>
                <button
                  type="button"
                  onClick={logout}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-white/[0.08]"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Logout</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShowAuthModal(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 transition hover:bg-emerald-400 shadow-sm shadow-emerald-500/20"
              >
                <LogIn className="h-3.5 w-3.5" />
                Sign In
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 pt-5 space-y-5">
        {loadError && (
          <div role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
            {loadError}
          </div>
        )}

        {pageView === 'schedule' ? (
          <section className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-extrabold text-white">Matches &amp; Series</h2>
                <p className="text-xs text-slate-400">Live fixtures, upcoming schedule, and completed series results</p>
              </div>
              <div className="flex flex-wrap gap-1 rounded-xl border border-white/[0.07] bg-[#0e141f] p-1">
                {[
                  { id: 'all', label: 'All Matches' },
                  { id: 'upcoming', label: 'Upcoming' },
                  { id: 'completed', label: 'Past Results' },
                  { id: 'series', label: 'Series' }
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setScheduleFilter(f.id)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                      scheduleFilter === f.id
                        ? 'bg-emerald-500 text-slate-950'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {scheduleFilter === 'series' ? (
              <div className="space-y-4">
                {allSeries.map((s) => (
                  <div key={s.id} className="rounded-2xl border border-white/[0.07] bg-[#0e141f] p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-sm font-bold text-white">{s.name}</h3>
                          <span className="rounded-md bg-white/[0.06] px-2 py-0.5 text-[10px] font-bold text-slate-300">{s.format}</span>
                        </div>
                        <p className="mt-0.5 text-[11px] text-slate-400">
                          {s.start_date} to {s.end_date} · Season {s.season}
                        </p>
                      </div>
                      <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                        s.status === 'live'
                          ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                          : s.status === 'upcoming'
                          ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                          : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                      }`}>
                        {s.status}
                      </span>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {s.matches.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => m.id === 'demo' ? setPageView('live') : setSelectedMatchModal(m)}
                          className="text-left rounded-xl border border-white/[0.06] bg-[#070b12]/70 p-3.5 transition hover:border-emerald-500/40"
                        >
                          <div className="flex items-center justify-between text-[11px] text-slate-400">
                            <span className="font-semibold text-slate-200">{m.title}</span>
                            <span className="uppercase text-[10px] font-bold text-emerald-400">{m.status}</span>
                          </div>
                          {m.resultText ? (
                            <p className="mt-1.5 text-xs font-semibold text-emerald-300">{m.resultText}</p>
                          ) : m.scheduledAt ? (
                            <p className="mt-1.5 text-xs text-slate-400">
                              {new Date(m.scheduledAt).toLocaleString()}
                            </p>
                          ) : (
                            <p className="mt-1.5 text-xs text-rose-300">Live now — Open Match Centre →</p>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {allMatches
                  .filter((m) => {
                    if (scheduleFilter === 'upcoming') return m.status === 'upcoming';
                    if (scheduleFilter === 'completed') return m.status === 'completed';
                    return true;
                  })
                  .map((m) => {
                    const isLive = m.id === 'demo' || m.status === 'live' || m.status === 'innings_break';
                    return (
                      <article
                        key={m.id}
                        className="rounded-2xl border border-white/[0.07] bg-[#0e141f] p-4 space-y-3 flex flex-col justify-between"
                      >
                        <div className="space-y-2.5">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="rounded-md bg-white/[0.06] px-2 py-0.5 font-bold text-slate-300">
                              {m.format}
                            </span>
                            <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                              isLive
                                ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                                : m.status === 'upcoming'
                                ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                                : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                            }`}>
                              {isLive ? 'Live' : m.status}
                            </span>
                          </div>

                          <h3 className="text-sm font-bold text-white">{m.title}</h3>

                          {m.venue && (
                            <p className="flex items-center gap-1.5 text-[11px] text-slate-400">
                              <MapPin className="h-3.5 w-3.5 text-slate-500" />
                              {m.venue}
                            </p>
                          )}

                          {m.status === 'completed' ? (
                            <div className="rounded-xl border border-white/[0.06] bg-[#070b12]/70 p-3 space-y-1.5 text-xs">
                              <div className="flex justify-between">
                                <span className="font-bold text-slate-200">{m.teamA}</span>
                                <span className="font-mono-num text-slate-200">{m.teamAScore}</span>
                              </div>
                              <div className="flex justify-between">
                                <span className="font-bold text-slate-200">{m.teamB}</span>
                                <span className="font-mono-num text-slate-200">{m.teamBScore}</span>
                              </div>
                              <div className="pt-1 border-t border-white/[0.06] font-semibold text-emerald-400">
                                {m.resultText}
                              </div>
                            </div>
                          ) : isLive ? (
                            <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/[0.05] p-3 text-xs">
                              <span className="font-mono-num font-bold text-white">
                                {m.battingTeam} {m.score?.runs}/{m.score?.wickets} ({m.score?.overs} ov)
                              </span>
                            </div>
                          ) : (
                            <p className="flex items-center gap-1.5 text-xs text-sky-300">
                              <Calendar className="h-3.5 w-3.5" />
                              {m.scheduledAt ? new Date(m.scheduledAt).toLocaleString() : 'TBD'}
                            </p>
                          )}
                        </div>

                        <div className="pt-1 flex items-center justify-between">
                          {m.potm ? (
                            <span className="flex items-center gap-1 text-[11px] text-amber-300">
                              <Award className="h-3.5 w-3.5" />
                              POTM: {m.potm}
                            </span>
                          ) : (
                            <span />
                          )}
                          <button
                            type="button"
                            onClick={() => (isLive ? setPageView('live') : setSelectedMatchModal(m))}
                            className="rounded-xl bg-white/[0.06] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-500 hover:text-slate-950"
                          >
                            {isLive ? 'Open Live Centre' : 'View Details'}
                          </button>
                        </div>
                      </article>
                    );
                  })}
              </div>
            )}
          </section>
        ) : (
        <>
        {/* Broadcast Hero Scoreboard */}
        {loading && !match ? (
          <div className="h-44 animate-pulse rounded-2xl border border-white/[0.06] bg-[#0e141f]" />
        ) : match ? (
          <section
            aria-live="polite"
            className="relative overflow-hidden rounded-2xl border border-white/[0.08] bg-gradient-to-br from-[#101827] via-[#0d131f] to-[#090e17] p-5 shadow-2xl"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
              <div className="flex items-center gap-2 text-xs">
                <span className="font-bold text-white">{match.title}</span>
                <span className="text-slate-600">•</span>
                <span className="font-mono-num text-[11px] text-slate-400">Cycle #{match.currentCycle}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="rounded-md bg-white/[0.06] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                  Innings {match.currentInnings} · {match.status.replace('_', ' ')}
                </span>
                {auth?.user?.role === 'admin' && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => triggerAdminSim()}
                      className="rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300 hover:bg-amber-500/25"
                    >
                      +Ball
                    </button>
                    <button
                      type="button"
                      onClick={() => triggerAdminSim({ runs_batter: 6 })}
                      className="rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300 hover:bg-emerald-500/25"
                    >
                      +6
                    </button>
                    <button
                      type="button"
                      onClick={() => triggerAdminSim({ is_wicket: true, wicket_type: 'bowled' })}
                      className="rounded-md border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-300 hover:bg-rose-500/25"
                    >
                      +W
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="mt-4 grid gap-5 md:grid-cols-12 md:items-center">
              <div className="md:col-span-5 space-y-2">
                <div className="flex items-center gap-3">
                  <span className={`inline-flex h-10 w-12 items-center justify-center rounded-xl border text-xs font-black tracking-wider ${battingStyle.bg} ${battingStyle.text} ${battingStyle.border}`}>
                    {match.battingTeam}
                  </span>
                  <div>
                    <div className="flex items-baseline gap-2.5">
                      <span className="font-mono-num text-3xl sm:text-4xl font-black tracking-tight text-white">
                        {match.score.runs}/{match.score.wickets}
                      </span>
                      <span className="font-mono-num text-sm font-semibold text-slate-400">
                        ({match.score.overs} / {match.oversLimit} ov)
                      </span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-3 text-xs text-slate-400">
                      <span>
                        CRR <strong className="font-mono-num text-slate-200">{match.score.runRate}</strong>
                      </span>
                      {reqRate && (
                        <>
                          <span className="text-emerald-400 font-semibold">
                            Need <span className="font-mono-num">{reqRate.needed}</span> off{' '}
                            <span className="font-mono-num">{reqRate.ballsLeft}</span>b
                          </span>
                          <span>
                            RRR <strong className="font-mono-num text-amber-300">{reqRate.rrr}</strong>
                          </span>
                        </>
                      )}
                      {match.innings1 && match.currentInnings === 2 && (
                        <span className="text-slate-400">
                          {match.innings1.team}: <span className="font-mono-num">{match.innings1.runs}/{match.innings1.wickets}</span>
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              <div className="md:col-span-4 grid grid-cols-2 gap-2 rounded-xl border border-white/[0.06] bg-[#070b12]/70 p-3 text-xs">
                <div className="space-y-1">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Batters</div>
                  {notOutBatters.length === 0 ? (
                    <div className="text-slate-500">—</div>
                  ) : (
                    notOutBatters.map((bat) => {
                      const onStrike = latestBall?.batsman === bat.name;
                      return (
                        <div key={bat.name} className="flex items-center justify-between gap-1">
                          <span className={`truncate ${onStrike ? 'font-bold text-white' : 'text-slate-300'}`}>
                            {bat.name}{onStrike ? '*' : ''}
                          </span>
                          <span className="font-mono-num text-slate-300">
                            {bat.runs}<span className="text-slate-500">({bat.balls})</span>
                          </span>
                        </div>
                      );
                    })
                  )}
                </div>
                <div className="space-y-1 border-l border-white/[0.06] pl-3">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Bowler</div>
                  {currentBowler ? (
                    <>
                      <div className="font-semibold text-slate-200 truncate">{currentBowler.name}</div>
                      <div className="font-mono-num text-slate-400">
                        {currentBowler.wickets}-{currentBowler.runs} ({currentBowler.overs})
                      </div>
                    </>
                  ) : (
                    <div className="text-slate-500">—</div>
                  )}
                </div>
              </div>

              <div className="md:col-span-3 flex flex-col justify-center rounded-xl border border-white/[0.06] bg-[#070b12]/70 p-3">
                <div className="mb-2 flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  <span>This Over</span>
                  {latestBall && <span className="font-mono-num text-slate-400">Over {latestBall.over_num}</span>}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {currentOverBalls.length === 0 ? (
                    <span className="text-xs text-slate-500">Waiting...</span>
                  ) : (
                    currentOverBalls.map((b) => <BallPill key={b.seq} ball={b} />)
                  )}
                </div>
              </div>
            </div>

            {match.inningsSummaries?.length > 0 && (
              <div className="mt-4 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] p-3.5">
                <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-300">
                  <Sparkles className="h-3.5 w-3.5" />
                  AI Innings {match.inningsSummaries[match.inningsSummaries.length - 1].innings} Summary
                </div>
                <ul className="mt-1.5 grid gap-1 text-xs text-slate-300 sm:grid-cols-3">
                  {match.inningsSummaries[match.inningsSummaries.length - 1].highlights.map((h, i) => (
                    <li key={i} className="flex items-start gap-1.5">
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      <span>{h}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        ) : null}

        {/* Main 2-Column Match Centre Grid */}
        <div className="grid gap-5 lg:grid-cols-12 items-start">
          <div className="lg:col-span-7 space-y-4">
            <nav aria-label="Match views" className="grid grid-cols-5 lg:grid-cols-3 gap-1 rounded-xl border border-white/[0.07] bg-[#0e141f] p-1">
              {[
                { id: 'feed', label: 'Ball Feed', icon: Activity, mobileOnly: false },
                { id: 'scorecard', label: 'Scorecard', icon: BarChart3, mobileOnly: false },
                { id: 'predict', label: 'Predictions', icon: Trophy, mobileOnly: false },
                { id: 'chat', label: 'Chat', icon: MessageSquare, mobileOnly: true },
                { id: 'ask', label: 'Ask AI', icon: Bot, mobileOnly: true }
              ].map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`${tab.mobileOnly ? 'lg:hidden' : ''} flex flex-col sm:flex-row items-center justify-center gap-1.5 rounded-lg py-2 px-2 text-[11px] sm:text-xs font-semibold transition ${
                      active
                        ? 'bg-emerald-500 text-slate-950 shadow-sm'
                        : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </nav>

            {activeTab === 'feed' && (
              <section className="space-y-2.5">
                {balls.length === 0 ? (
                  <div className="rounded-2xl border border-white/[0.07] bg-[#0e141f] p-10 text-center text-xs text-slate-400">
                    Waiting for the opening delivery...
                  </div>
                ) : (
                  balls.map((b) => (
                    <div key={b.seq} className="space-y-2">
                      {b.is_legal === 1 && b.ball_in_over === 6 && (
                        <div className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-1.5 text-[11px] font-semibold text-slate-400">
                          <span>END OF OVER {b.over_num} (Inn {b.innings})</span>
                          <span className="font-mono-num text-emerald-400">#{b.seq}</span>
                        </div>
                      )}
                      <article className="flex items-start gap-3.5 rounded-xl border border-white/[0.07] bg-[#0e141f] p-3.5 transition hover:border-white/[0.12]">
                        <div className="flex flex-col items-center gap-1 pt-0.5">
                          <BallPill ball={b} />
                          <span className="font-mono-num text-[10px] text-slate-500">#{b.seq}</span>
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-mono-num font-bold text-slate-200">
                              {b.over_num - 1}.{b.ball_in_over}
                            </span>
                            <span className="text-[11px] text-slate-400 truncate">
                              {b.bowler} to <strong className="text-slate-200">{b.batsman}</strong>
                            </span>
                          </div>
                          <p className="mt-1 text-xs sm:text-[13px] leading-relaxed text-slate-300">
                            {b.commentary || `${b.bowler} to ${b.batsman}, ${b.total_runs} run(s).`}
                          </p>
                        </div>
                      </article>
                    </div>
                  ))
                )}
              </section>
            )}

            {activeTab === 'scorecard' && activeInningsData && (
              <section className="space-y-4">
                <div className="rounded-2xl border border-white/[0.07] bg-[#0e141f] p-4 overflow-x-auto">
                  <div className="mb-3 flex items-center justify-between">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-slate-200">
                      Batting · {match.battingTeam}
                    </h2>
                    <span className="font-mono-num text-xs font-bold text-emerald-400">
                      {activeInningsData.runs}/{activeInningsData.wickets} ({activeInningsData.overs})
                    </span>
                  </div>
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-white/[0.07] text-[11px] text-slate-400">
                      <tr>
                        <th className="pb-2 font-medium">Batter</th>
                        <th className="pb-2 text-right font-medium">R</th>
                        <th className="pb-2 text-right font-medium">B</th>
                        <th className="pb-2 text-right font-medium">4s</th>
                        <th className="pb-2 text-right font-medium">6s</th>
                        <th className="pb-2 text-right font-medium">SR</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05]">
                      {activeInningsData.batters.map((bat) => (
                        <tr key={bat.name}>
                          <td className="py-2.5 pr-2">
                            <div className="font-semibold text-slate-100">{bat.name}</div>
                            <div className="text-[10px] text-slate-500">{bat.out ? bat.dismissal : 'not out'}</div>
                          </td>
                          <td className="font-mono-num py-2.5 text-right font-bold text-white">{bat.runs}</td>
                          <td className="font-mono-num py-2.5 text-right text-slate-400">{bat.balls}</td>
                          <td className="font-mono-num py-2.5 text-right text-slate-400">{bat.fours}</td>
                          <td className="font-mono-num py-2.5 text-right text-slate-400">{bat.sixes}</td>
                          <td className="font-mono-num py-2.5 text-right text-slate-400">{bat.strikeRate}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="rounded-2xl border border-white/[0.07] bg-[#0e141f] p-4 overflow-x-auto">
                  <h2 className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-200">
                    Bowling · {match.bowlingTeam}
                  </h2>
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-white/[0.07] text-[11px] text-slate-400">
                      <tr>
                        <th className="pb-2 font-medium">Bowler</th>
                        <th className="pb-2 text-right font-medium">O</th>
                        <th className="pb-2 text-right font-medium">R</th>
                        <th className="pb-2 text-right font-medium">W</th>
                        <th className="pb-2 text-right font-medium">ECO</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05]">
                      {activeInningsData.bowlers.map((bw) => (
                        <tr key={bw.name}>
                          <td className="py-2.5 pr-2 font-semibold text-slate-100">{bw.name}</td>
                          <td className="font-mono-num py-2.5 text-right text-slate-400">{bw.overs}</td>
                          <td className="font-mono-num py-2.5 text-right text-slate-400">{bw.runs}</td>
                          <td className="font-mono-num py-2.5 text-right font-bold text-emerald-400">{bw.wickets}</td>
                          <td className="font-mono-num py-2.5 text-right text-slate-400">{bw.economy}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {activeTab === 'predict' && (
              <section className="grid gap-4 sm:grid-cols-2">
                <form onSubmit={submitPrediction} className="rounded-2xl border border-white/[0.07] bg-[#0e141f] p-4 space-y-3.5">
                  <div className="flex items-center justify-between">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-white flex items-center gap-1.5">
                      <Zap className="h-4 w-4 text-amber-400" />
                      Over Predictor
                    </h2>
                    <span className="font-mono-num rounded-md bg-white/[0.05] px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                      {match?.nextPredictableOver
                        ? `Inn ${match.currentInnings} · Ov ${match.nextPredictableOver}`
                        : 'Locked'}
                    </span>
                  </div>
                  <p className="text-[11px] leading-relaxed text-slate-400">
                    Exact bucket = <strong className="text-slate-200">10 pts</strong> · Adjacent = <strong className="text-slate-200">3 pts</strong>. Locks on first ball.
                  </p>

                  <div className="grid grid-cols-3 gap-2">
                    {['0-5', '6-10', '11+'].map((b) => (
                      <button
                        key={b}
                        type="button"
                        onClick={() => setSelectedBucket(b)}
                        className={`font-mono-num rounded-xl border py-2.5 text-xs font-bold transition ${
                          selectedBucket === b
                            ? 'border-emerald-400 bg-emerald-500/20 text-emerald-300'
                            : 'border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.07]'
                        }`}
                      >
                        {b}
                      </button>
                    ))}
                  </div>

                  <button
                    type="submit"
                    disabled={!match?.nextPredictableOver}
                    className="w-full rounded-xl bg-emerald-500 py-2.5 text-xs font-bold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-40"
                  >
                    {auth ? 'Lock Prediction' : 'Sign In to Predict'}
                  </button>

                  {predStatus.text && (
                    <p className={`text-xs ${predStatus.type === 'error' ? 'text-rose-400' : 'text-emerald-400'}`}>
                      {predStatus.text}
                    </p>
                  )}

                  {myPredictions.length > 0 && (
                    <div className="pt-2.5 border-t border-white/[0.06] space-y-1.5">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Your Picks</div>
                      {myPredictions.slice(-4).reverse().map((p) => (
                        <div key={p.id} className="flex justify-between text-xs text-slate-300">
                          <span>Inn {p.innings} · Ov {p.over_num} (<strong className="font-mono-num">{p.bucket}</strong>)</span>
                          <span className={`font-mono-num ${p.scored ? 'text-emerald-400 font-bold' : 'text-slate-500'}`}>
                            {p.scored ? `+${p.points_awarded}` : 'Pending'}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </form>

                <div className="rounded-2xl border border-white/[0.07] bg-[#0e141f] p-4">
                  <h2 className="mb-3 text-xs font-bold uppercase tracking-wider text-white flex items-center gap-1.5">
                    <Trophy className="h-4 w-4 text-amber-400" />
                    Leaderboard
                  </h2>
                  {leaderboard.length === 0 ? (
                    <p className="text-xs text-slate-500">No scored predictions yet.</p>
                  ) : (
                    <div className="space-y-2">
                      {leaderboard.map((row, idx) => (
                        <div
                          key={row.userId}
                          className="flex items-center justify-between rounded-xl border border-white/[0.05] bg-white/[0.02] px-3 py-2 text-xs"
                        >
                          <div className="flex items-center gap-2.5">
                            <span className="font-mono-num font-bold text-amber-400">#{idx + 1}</span>
                            <span className="font-medium text-slate-200">{row.name}</span>
                          </div>
                          <span className="font-mono-num font-bold text-emerald-400">{row.points} pts</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            )}

            {activeTab === 'chat' && <div className="lg:hidden">{renderChatPanel()}</div>}
            {activeTab === 'ask' && <div className="lg:hidden">{renderAskPanel()}</div>}
          </div>

          <aside className="hidden lg:block lg:col-span-5 space-y-4 lg:sticky lg:top-20">
            <div className="grid grid-cols-2 gap-1 rounded-xl border border-white/[0.07] bg-[#0e141f] p-1">
              <button
                type="button"
                onClick={() => setSideTab('chat')}
                className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition ${
                  sideTab === 'chat' ? 'bg-emerald-500 text-slate-950' : 'text-slate-400 hover:text-white'
                }`}
              >
                <MessageSquare className="h-3.5 w-3.5" />
                Fan Chat
              </button>
              <button
                type="button"
                onClick={() => setSideTab('ask')}
                className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition ${
                  sideTab === 'ask' ? 'bg-emerald-500 text-slate-950' : 'text-slate-400 hover:text-white'
                }`}
              >
                <Bot className="h-3.5 w-3.5" />
                Ask AI
              </button>
            </div>
            {sideTab === 'chat' ? renderChatPanel() : renderAskPanel()}
          </aside>
        </div>
        </>
        )}
      </main>

      {selectedMatchModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Match details"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#0e141f] p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="rounded-md bg-white/[0.06] px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-400">
                  {selectedMatchModal.format} · {selectedMatchModal.status}
                </span>
                <h2 className="mt-2 text-base font-bold text-white">{selectedMatchModal.title}</h2>
              </div>
              <button
                type="button"
                onClick={() => setSelectedMatchModal(null)}
                aria-label="Close match details"
                className="rounded-lg p-1 text-slate-400 hover:bg-white/[0.06] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {selectedMatchModal.venue && (
              <p className="flex items-center gap-1.5 text-xs text-slate-400">
                <MapPin className="h-3.5 w-3.5 text-slate-500" />
                {selectedMatchModal.venue}
              </p>
            )}

            {selectedMatchModal.scheduledAt && (
              <p className="flex items-center gap-1.5 text-xs text-slate-300">
                <Clock className="h-3.5 w-3.5 text-sky-400" />
                {new Date(selectedMatchModal.scheduledAt).toLocaleString()}
              </p>
            )}

            {selectedMatchModal.status === 'completed' && (
              <div className="rounded-xl border border-white/[0.07] bg-[#070b12] p-4 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="font-bold text-white">{selectedMatchModal.teamA}</span>
                  <span className="font-mono-num text-slate-200">{selectedMatchModal.teamAScore}</span>
                </div>
                <div className="flex justify-between">
                  <span className="font-bold text-white">{selectedMatchModal.teamB}</span>
                  <span className="font-mono-num text-slate-200">{selectedMatchModal.teamBScore}</span>
                </div>
                <div className="pt-2 border-t border-white/[0.06] font-semibold text-emerald-400">
                  {selectedMatchModal.resultText}
                </div>
                {selectedMatchModal.potm && (
                  <div className="flex items-center gap-1.5 text-amber-300 pt-1">
                    <Award className="h-3.5 w-3.5" />
                    Player of the Match: {selectedMatchModal.potm}
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => setSelectedMatchModal(null)}
              className="w-full rounded-xl bg-white/[0.08] py-2 text-xs font-semibold text-white hover:bg-white/[0.12]"
            >
              Close
            </button>
          </div>
        </div>
      )}

      {showAuthModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Sign in or sign up"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#0e141f] p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-white">
                {authMode === 'login' ? 'Sign In to Krikbuzz' : 'Create Fan Account'}
              </h2>
              <button
                type="button"
                onClick={() => setShowAuthModal(false)}
                className="text-xs text-slate-400 hover:text-white"
              >
                Close
              </button>
            </div>

            <form onSubmit={handleAuthSubmit} className="space-y-3">
              {authMode === 'signup' && (
                <input
                  type="text"
                  required
                  placeholder="Your name"
                  value={authForm.name}
                  onChange={(e) => setAuthForm({ ...authForm, name: e.target.value })}
                  className="w-full rounded-xl border border-white/10 bg-[#070b12] px-3 py-2 text-xs text-white focus:border-emerald-500/60 focus:outline-none"
                />
              )}
              <input
                type="email"
                required
                placeholder="Email"
                value={authForm.email}
                onChange={(e) => setAuthForm({ ...authForm, email: e.target.value })}
                className="w-full rounded-xl border border-white/10 bg-[#070b12] px-3 py-2 text-xs text-white focus:border-emerald-500/60 focus:outline-none"
              />
              <input
                type="password"
                required
                placeholder="Password"
                value={authForm.password}
                onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })}
                className="w-full rounded-xl border border-white/10 bg-[#070b12] px-3 py-2 text-xs text-white focus:border-emerald-500/60 focus:outline-none"
              />
              {authError && <p className="text-xs text-rose-400">{authError}</p>}
              <button
                type="submit"
                className="w-full rounded-xl bg-emerald-500 py-2.5 text-xs font-bold text-slate-950 hover:bg-emerald-400"
              >
                {authMode === 'login' ? 'Sign In' : 'Sign Up'}
              </button>
            </form>

            {authMode === 'login' && (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setAuthForm({ email: 'fan@krikbuzz.live', password: 'fan123', name: '' })}
                  className="flex-1 rounded-lg border border-white/10 bg-white/[0.03] py-1.5 text-[11px] text-slate-300 hover:bg-white/[0.07]"
                >
                  Demo Fan
                </button>
                <button
                  type="button"
                  onClick={() => setAuthForm({ email: 'admin@krikbuzz.live', password: 'admin123', name: '' })}
                  className="flex-1 rounded-lg border border-amber-500/35 bg-amber-500/10 py-1.5 text-[11px] text-amber-300 hover:bg-amber-500/20"
                >
                  Demo Admin
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                setAuthError('');
                setAuthMode(authMode === 'login' ? 'signup' : 'login');
              }}
              className="w-full text-center text-xs text-emerald-400 hover:underline"
            >
              {authMode === 'login' ? 'Need an account? Sign up' : 'Already have an account? Sign in'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
