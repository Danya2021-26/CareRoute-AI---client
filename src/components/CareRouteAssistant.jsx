import React, { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { STORES, withStore } from '../services/careRouteDb';
import { getOfflineAssistantReply } from '../services/offlineAiFaq';
import {
  Sparkles,
  Send,
  WifiOff,
  AlertTriangle,
  Bot,
  X,
  Trash2,
  MessageSquare,
  RefreshCw,
  ShieldCheck
} from 'lucide-react';

const QUICK_PROMPTS = [
  'How does offline vitals sync work in CareRoute?',
  'How do doctors verify their medical license?',
  'What general precautions help manage high BP while waiting for my doctor?',
  'How do I check in my vitals offline?'
];

export default function CareRouteAssistant({ floating = false }) {
  const { user, token } = useAuth();
  const [isOpen, setIsOpen] = useState(!floating);
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [validationError, setValidationError] = useState('');
  const [apiError, setApiError] = useState('');
  const endRef = useRef(null);

  const historyKey = `ai_history_${user?.id || user?._id || 'guest'}`;

  useEffect(() => {
    const updateOnline = () => setIsOnline(navigator.onLine);
    window.addEventListener('online', updateOnline);
    window.addEventListener('offline', updateOnline);
    return () => {
      window.removeEventListener('online', updateOnline);
      window.removeEventListener('offline', updateOnline);
    };
  }, []);

  useEffect(() => {
    withStore(STORES.AI_CHAT_HISTORY, 'readonly', store => store.get(historyKey))
      .then(saved => {
        if (saved?.messages && Array.isArray(saved.messages)) {
          setMessages(saved.messages);
        } else {
          setMessages([]);
        }
      })
      .catch(() => setMessages([]));
  }, [historyKey]);

  useEffect(() => {
    if (isOpen) {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isOpen]);

  const persistHistory = async (nextMessages) => {
    setMessages(nextMessages);
    await withStore(STORES.AI_CHAT_HISTORY, 'readwrite', store =>
      store.put({
        id: historyKey,
        messages: nextMessages.slice(-40),
        updatedAt: Date.now()
      })
    ).catch(() => {});
  };

  const handleClear = async () => {
    setApiError('');
    setValidationError('');
    await persistHistory([]);
  };

  const handleSend = async (e, overrideText = null) => {
    if (e) e.preventDefault();
    setValidationError('');
    setApiError('');

    const text = (overrideText !== null ? overrideText : input).trim();
    if (!text) {
      setValidationError('Please enter a CareRoute or health-related question before sending.');
      return;
    }

    const userMsg = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: text,
      createdAt: new Date().toISOString()
    };

    const nextWithUser = [...messages, userMsg];
    await persistHistory(nextWithUser);
    if (overrideText === null) setInput('');

    // Offline Mode: NEVER call cloud Gemini API; use local CareRoute FAQ fallback
    if (!navigator.onLine) {
      const offlineResult = getOfflineAssistantReply(text);
      const offlineReplyMsg = {
        id: `a_${Date.now() + 1}`,
        role: 'assistant',
        content: offlineResult.reply,
        offlineMode: true,
        refused: Boolean(offlineResult.refused),
        emergencyAlert: Boolean(offlineResult.emergencyAlert),
        urgencyLevel: offlineResult.urgencyLevel || 'Normal',
        createdAt: new Date().toISOString()
      };
      await persistHistory([...nextWithUser, offlineReplyMsg]);
      return;
    }

    // Online Mode: Call backend Google Gemini endpoint with multi-turn history
    setSending(true);
    try {
      const historyPayload = nextWithUser.slice(-11, -1).map(m => ({
        role: m.role,
        content: m.content
      }));

      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          message: text,
          history: historyPayload
        })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setApiError(data.error || 'CareRoute AI Assistant is currently unavailable.');
        if (data.emergencyAlert && data.emergencyGuidance) {
          await persistHistory([
            ...nextWithUser,
            {
              id: `e_${Date.now() + 1}`,
              role: 'assistant',
              content: data.emergencyGuidance,
              emergencyAlert: true,
              urgencyLevel: 'Emergency',
              createdAt: new Date().toISOString()
            }
          ]);
        }
        return;
      }

      const aiMsg = {
        id: `a_${Date.now() + 1}`,
        role: 'assistant',
        content: data.reply,
        provider: data.provider || 'gemini',
        modelUsed: data.modelUsed,
        refused: Boolean(data.refused),
        emergencyAlert: Boolean(data.emergencyAlert),
        urgencyLevel: data.urgencyLevel || 'Normal',
        createdAt: new Date().toISOString()
      };
      await persistHistory([...nextWithUser, aiMsg]);
    } catch (err) {
      setApiError('Network error reaching CareRoute AI server. Please check your connection and try again.');
    } finally {
      setSending(false);
    }
  };

  if (floating && !isOpen) {
    return (
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className="fixed bottom-5 right-5 z-40 flex items-center gap-2 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-3 text-xs font-bold shadow-xl shadow-emerald-700/25 transition-all"
        aria-label="Open CareRoute AI Assistant"
      >
        <Sparkles className="w-4 h-4" />
        <span>CareRoute AI Assistant</span>
        {!isOnline && (
          <span className="px-1.5 py-0.5 text-[10px] rounded-full bg-amber-400 text-slate-900 font-bold">
            Offline
          </span>
        )}
      </button>
    );
  }

  const content = (
    <div
      className={`flex flex-col bg-white ${
        floating
          ? 'fixed bottom-5 right-5 z-50 w-[92vw] sm:w-[420px] h-[75vh] max-h-[600px] rounded-3xl border border-slate-200 shadow-2xl overflow-hidden'
          : 'flex-1 h-full overflow-hidden'
      }`}
    >
      {/* Header */}
      <div className="p-4 border-b border-slate-200 bg-gradient-to-r from-emerald-50 to-teal-50 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-sm">
            <Bot className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <h3 className="text-sm font-extrabold text-slate-900 truncate">CareRoute AI Assistant</h3>
              {isOnline ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                  <ShieldCheck className="w-3 h-3" />
                  Gemini Cloud
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
                  <WifiOff className="w-3 h-3" />
                  Offline AI Assistant
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500 truncate">
              {isOnline
                ? 'CareRoute workflows & safe general health guidance'
                : 'Local CareRoute FAQ mode (Gemini unavailable offline)'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {messages.length > 0 && (
            <button
              type="button"
              onClick={handleClear}
              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
              title="Clear conversation"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
          {floating && (
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-white/80 transition-colors"
              aria-label="Close CareRoute AI Assistant"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Offline AI Assistant Banner */}
      {!isOnline && (
        <div className="px-4 py-2.5 bg-amber-50 border-b border-amber-200 text-[11px] text-amber-900 flex items-start gap-2">
          <WifiOff className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <strong>Offline AI Assistant:</strong> Advanced Google Gemini AI is unavailable offline. Answers come from CareRoute&apos;s verified offline FAQ only.
            {user?.role === 'patient' && (
              <>
                {' '}You can still compose a message to your doctor in{' '}
                <Link to="/patient/chat" className="underline font-bold">Doctor Consultation</Link> (saved locally and synced when online).
              </>
            )}
          </div>
        </div>
      )}

      {/* Quick Prompts */}
      <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex gap-1.5 overflow-x-auto">
        {QUICK_PROMPTS.map((q, idx) => (
          <button
            key={idx}
            type="button"
            onClick={() => handleSend(null, q)}
            disabled={sending}
            className="shrink-0 px-2.5 py-1 bg-white hover:bg-emerald-50 text-slate-700 hover:text-emerald-800 rounded-lg border border-slate-200 text-[11px] font-medium transition-colors"
          >
            {q}
          </button>
        ))}
      </div>

      {/* Message Feed */}
      <div className="flex-1 p-4 overflow-y-auto space-y-3 bg-slate-50/40">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4 space-y-2 text-slate-500">
            <Sparkles className="w-8 h-8 text-emerald-500" />
            <p className="text-xs font-bold text-slate-700">Ask CareRoute AI Assistant</p>
            <p className="text-[11px] leading-relaxed max-w-sm">
              Ask about CareRoute dashboards, offline IndexedDB sync, doctor verification, vitals check-ins, or general health support. CareRoute AI does not diagnose or prescribe.
            </p>
          </div>
        ) : (
          messages.map((m) => {
            const isUser = m.role === 'user';
            return (
              <div key={m.id} className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}>
                <div className="flex items-center gap-1.5 text-[10px] text-slate-400 mb-1">
                  <span className="font-semibold text-slate-600">
                    {isUser ? (user?.name || 'You') : m.offlineMode ? 'CareRoute Offline FAQ' : 'CareRoute AI Assistant'}
                  </span>
                  {m.emergencyAlert && (
                    <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white font-bold text-[9px]">
                      EMERGENCY
                    </span>
                  )}
                </div>
                <div
                  className={`max-w-[88%] p-3 rounded-2xl text-xs leading-relaxed whitespace-pre-line shadow-xs ${
                    isUser
                      ? 'bg-teal-700 text-white rounded-br-none'
                      : m.emergencyAlert
                        ? 'bg-rose-50 border border-rose-300 text-rose-950 rounded-bl-none'
                        : m.refused
                          ? 'bg-slate-100 border border-slate-300 text-slate-700 rounded-bl-none'
                          : 'bg-white border border-slate-200 text-slate-800 rounded-bl-none'
                  }`}
                >
                  {m.content}
                </div>
              </div>
            );
          })
        )}

        {sending && (
          <div className="flex items-center gap-2 text-xs text-emerald-700 font-semibold px-2">
            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            <span>CareRoute AI is thinking...</span>
          </div>
        )}

        {apiError && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span>{apiError}</span>
          </div>
        )}

        <div ref={endRef} />
      </div>

      {/* Input Form */}
      <form onSubmit={(e) => handleSend(e)} className="p-3 border-t border-slate-200 bg-white space-y-1.5">
        {validationError && (
          <p className="text-[11px] font-semibold text-rose-600 px-1">{validationError}</p>
        )}
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              if (validationError) setValidationError('');
            }}
            placeholder={
              isOnline
                ? 'Ask about CareRoute features, vitals, offline sync...'
                : 'Ask CareRoute Offline FAQ...'
            }
            className="flex-1 px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-800 focus:bg-white focus:ring-2 focus:ring-emerald-500 transition-all"
          />
          <button
            type="submit"
            disabled={sending}
            className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-sm disabled:opacity-50 transition-all"
          >
            <Send className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Ask</span>
          </button>
        </div>
      </form>
    </div>
  );

  return content;
}
