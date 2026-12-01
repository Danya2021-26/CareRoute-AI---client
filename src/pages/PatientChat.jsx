import React, { useState, useEffect, useRef } from 'react';
import { io } from 'socket.io-client';
import { useAuth } from '../context/AuthContext';
import CareRouteAssistant from '../components/CareRouteAssistant';
import {
  getConversationMessages,
  sendDoctorPatientMessage
} from '../services/chatSync';
import {
  MessageSquare,
  Send,
  Sparkles,
  ShieldCheck,
  Stethoscope,
  WifiOff,
  Clock,
  CheckCheck,
  AlertTriangle,
  Bot
} from 'lucide-react';

export default function PatientChat() {
  const { user, profile, token } = useAuth();
  const [activeTab, setActiveTab] = useState('doctor'); // 'doctor' | 'assistant'
  const [messages, setMessages] = useState([]);
  const [newMessage, setNewMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [chatError, setChatError] = useState('');

  const socketRef = useRef(null);
  const messagesEndRef = useRef(null);

  const patientId = profile?._id || user?.id;
  const conversationId = `conv_${patientId}_${profile?.assignedDoctorId || 'doc'}`;

  useEffect(() => {
    const updateOnline = () => setIsOnline(navigator.onLine);
    window.addEventListener('online', updateOnline);
    window.addEventListener('offline', updateOnline);
    return () => {
      window.removeEventListener('online', updateOnline);
      window.removeEventListener('offline', updateOnline);
    };
  }, []);

  // Socket setup (only connects when online)
  useEffect(() => {
    if (!isOnline || !token) return undefined;
    socketRef.current = io(window.location.origin, {
      auth: { token }
    });
    socketRef.current.emit('join_conversation', conversationId);

    socketRef.current.on('new_message', (msg) => {
      setMessages((prev) => {
        if (prev.some(m => String(m._id) === String(msg._id))) return prev;
        return [...prev, { ...msg, id: String(msg._id), deliveryStatus: 'delivered' }];
      });
    });

    return () => {
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
    };
  }, [conversationId, isOnline, token]);

  // Load chat history (online + offline IndexedDB merge)
  useEffect(() => {
    let active = true;
    const loadHistory = async () => {
      try {
        const list = await getConversationMessages(conversationId, token);
        if (active) setMessages(list);
      } catch (err) {
        console.error('Error fetching chat history:', err);
      } finally {
        if (active) setLoading(false);
      }
    };

    loadHistory();
    const refreshFromSync = () => loadHistory();
    window.addEventListener('careroute-sync-updated', refreshFromSync);
    return () => {
      active = false;
      window.removeEventListener('careroute-sync-updated', refreshFromSync);
    };
  }, [conversationId, token]);

  // Auto scroll
  useEffect(() => {
    if (activeTab === 'doctor') {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, activeTab]);

  const handleSendMessage = async (e) => {
    e.preventDefault();
    setChatError('');
    if (!newMessage.trim()) {
      setChatError('Please enter a message before sending.');
      return;
    }

    setSending(true);
    try {
      const updated = await sendDoctorPatientMessage(
        {
          conversationId,
          message: newMessage.trim(),
          recipientRole: 'doctor'
        },
        token,
        {
          id: user?.id || user?._id,
          role: user?.role || 'patient',
          name: user?.name || profile?.name || 'Patient'
        }
      );
      setMessages(updated);
      setNewMessage('');
    } catch (err) {
      setChatError(err.message || 'Error saving message.');
    } finally {
      setSending(false);
    }
  };

  const sendQuickSymptom = (text) => {
    setNewMessage(text);
  };

  return (
    <div className="min-h-screen bg-slate-50 py-6 px-4 sm:px-6 lg:px-8">
      <div className="max-w-4xl mx-auto h-[84vh] bg-white rounded-3xl border border-slate-200 shadow-xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-slate-200 bg-gradient-to-r from-teal-50 to-emerald-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-teal-600 text-white flex items-center justify-center shadow-md shadow-teal-600/20 shrink-0">
              {activeTab === 'doctor' ? <Stethoscope className="w-5 h-5" /> : <Bot className="w-5 h-5" />}
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-extrabold text-slate-900">
                  {activeTab === 'doctor' ? 'Dr. Ravi Kumar (MBBS, MD)' : 'CareRoute AI Assistant'}
                </h2>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                  <ShieldCheck className="w-3 h-3 text-emerald-600" />
                  <span>{activeTab === 'doctor' ? 'Verified Field Doctor' : 'Healthcare Scope Guarded'}</span>
                </span>
              </div>
              <p className="text-xs text-slate-500">
                {activeTab === 'doctor'
                  ? 'AI Clinical Guard + Traveling Doctor Communication Channel'
                  : 'Ask CareRoute AI about workflows, vitals, sync & general health support'}
              </p>
            </div>
          </div>

          {/* Mode Tabs */}
          <div className="flex items-center gap-1.5 bg-white/80 p-1 rounded-xl border border-slate-200 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setActiveTab('doctor')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all ${
                activeTab === 'doctor'
                  ? 'bg-teal-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>Doctor Chat</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('assistant')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all ${
                activeTab === 'assistant'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>CareRoute AI Assistant</span>
            </button>
          </div>
        </div>

        {activeTab === 'assistant' ? (
          <CareRouteAssistant />
        ) : (
          <>
            {!isOnline && (
              <div className="px-4 py-2 bg-amber-50 border-b border-amber-200 text-[11px] text-amber-900 flex items-center gap-2 font-medium">
                <WifiOff className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>
                  Offline mode: Messages you compose are saved locally in IndexedDB (&quot;CareRoute&quot;) as Pending Sync and will be delivered automatically when connectivity returns.
                </span>
              </div>
            )}

            {/* Quick Symptom Helpers */}
            <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-2 text-xs">
              <span className="text-[11px] font-bold text-slate-400">Quick Symptoms:</span>
              <button
                type="button"
                onClick={() => sendQuickSymptom('Namaste Doctor Sahab, I have had a severe headache and dizziness since morning.')}
                className="px-2.5 py-1 bg-white hover:bg-teal-50 text-slate-700 hover:text-teal-800 rounded-lg border border-slate-200 text-[11px] transition-colors"
              >
                &quot;Headache &amp; Dizziness&quot;
              </button>
              <button
                type="button"
                onClick={() => sendQuickSymptom('Doctor, I missed taking my sugar tablets for 2 days. What should I do?')}
                className="px-2.5 py-1 bg-white hover:bg-teal-50 text-slate-700 hover:text-teal-800 rounded-lg border border-slate-200 text-[11px] transition-colors"
              >
                &quot;Missed Medication&quot;
              </button>
              <button
                type="button"
                onClick={() => sendQuickSymptom('My feet feel swollen and I feel tired after walking a few steps.')}
                className="px-2.5 py-1 bg-white hover:bg-teal-50 text-slate-700 hover:text-teal-800 rounded-lg border border-slate-200 text-[11px] transition-colors"
              >
                &quot;Swelling &amp; Fatigue&quot;
              </button>
            </div>

            {/* Message Feed */}
            <div className="flex-1 p-5 overflow-y-auto space-y-4 bg-slate-50/40">
              {loading ? (
                <div className="h-full flex items-center justify-center text-slate-400 text-xs">
                  Loading clinical messages...
                </div>
              ) : messages.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-slate-400 text-xs space-y-2 text-center">
                  <Sparkles className="w-8 h-8 text-teal-500 animate-pulse" />
                  <span>Describe your symptoms or ask a question to Dr. Ravi and the CareRoute AI Clinical Guard.</span>
                </div>
              ) : (
                messages.map((m, idx) => {
                  const isMe = m.senderRole === 'patient';
                  const isAi = m.senderRole === 'ai_assistant';

                  if (isAi) {
                    return (
                      <div key={m.id || m._id || idx} className="max-w-xl mx-auto my-3 p-4 rounded-2xl bg-gradient-to-r from-teal-50 via-emerald-50 to-teal-50 border border-teal-200 text-xs text-slate-800 space-y-1.5 shadow-xs animate-fadeIn">
                        <div className="flex items-center gap-1.5 font-bold text-teal-950">
                          <Sparkles className="w-4 h-4 text-teal-600" />
                          <span>CareRoute AI Clinical Guard</span>
                          {m.healthContext?.urgencyLevel && (
                            <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ml-auto ${
                              m.healthContext.urgencyLevel === 'Emergency' ? 'bg-rose-500 text-white animate-pulse' : 'bg-amber-100 text-amber-800'
                            }`}>
                              {m.healthContext.urgencyLevel}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] leading-relaxed text-slate-700">{m.message}</p>
                        <div className="text-[10px] text-teal-700/80 pt-1">
                          *Initial triage guidance. Your verified doctor Dr. Ravi has also received this notification.
                        </div>
                      </div>
                    );
                  }

                  const isPending = m.deliveryStatus === 'pending';
                  const isFailed = m.deliveryStatus === 'failed';

                  return (
                    <div
                      key={m.id || m._id || idx}
                      className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}
                    >
                      <div className="flex items-center gap-1.5 text-[10px] text-slate-400 mb-1">
                        <span className="font-semibold text-slate-600">{m.senderName}</span>
                        <span>• {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                      </div>
                      <div
                        className={`max-w-md p-3.5 rounded-2xl text-xs leading-relaxed shadow-xs ${
                          isMe
                            ? isFailed
                              ? 'bg-rose-700 text-white rounded-br-none'
                              : isPending
                                ? 'bg-amber-700 text-white rounded-br-none'
                                : 'bg-teal-700 text-white rounded-br-none'
                            : 'bg-white border border-slate-200 text-slate-800 rounded-bl-none shadow-sm'
                        }`}
                      >
                        {m.message}
                      </div>
                      {isMe && (
                        <div className="mt-1 flex items-center gap-1 text-[10px] font-semibold">
                          {isPending ? (
                            <span className="text-amber-700 flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              Locally Saved · Pending Sync
                            </span>
                          ) : isFailed ? (
                            <span className="text-rose-700 flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3" />
                              Sync Failed ({m.syncError || 'Server error'})
                            </span>
                          ) : (
                            <span className="text-emerald-700 flex items-center gap-1">
                              <CheckCheck className="w-3 h-3" />
                              Delivered
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Message Input Form */}
            <form onSubmit={handleSendMessage} className="p-4 border-t border-slate-200 bg-white space-y-2">
              {chatError && (
                <p className="text-[11px] font-semibold text-rose-600">{chatError}</p>
              )}
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={newMessage}
                  onChange={(e) => {
                    setNewMessage(e.target.value);
                    if (chatError) setChatError('');
                  }}
                  placeholder={
                    isOnline
                      ? 'Describe your health problem, symptom, or question to Dr. Ravi...'
                      : 'Compose message offline (saved locally & synced automatically when online)...'
                  }
                  className="flex-1 px-4 py-3 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-800 focus:bg-white focus:ring-2 focus:ring-teal-500 transition-all"
                />
                <button
                  type="submit"
                  disabled={sending || !newMessage.trim()}
                  className="px-5 py-3 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-md shadow-teal-600/20 disabled:opacity-50 transition-all"
                >
                  <Send className="w-4 h-4" />
                  <span>{isOnline ? 'Send' : 'Save Offline'}</span>
                </button>
              </div>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
