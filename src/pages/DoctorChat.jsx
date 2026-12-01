import React, { useState, useEffect, useRef } from 'react';
import { io } from 'socket.io-client';
import { useAuth } from '../context/AuthContext';
import {
  fetchAndCacheConversations,
  getConversationMessages,
  sendDoctorPatientMessage
} from '../services/chatSync';
import {
  MessageSquare,
  Send,
  ShieldAlert,
  Sparkles,
  CheckCheck,
  Clock,
  AlertTriangle,
  WifiOff
} from 'lucide-react';

export default function DoctorChat() {
  const { user, token, isVerifiedDoctor } = useAuth();
  const [conversations, setConversations] = useState([]);
  const [selectedConv, setSelectedConv] = useState(null);
  const [messages, setMessages] = useState([]);
  const [newMessage, setNewMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [chatError, setChatError] = useState('');

  const socketRef = useRef(null);
  const messagesEndRef = useRef(null);

  useEffect(() => {
    const updateOnline = () => setIsOnline(navigator.onLine);
    window.addEventListener('online', updateOnline);
    window.addEventListener('offline', updateOnline);
    return () => {
      window.removeEventListener('online', updateOnline);
      window.removeEventListener('offline', updateOnline);
    };
  }, []);

  // Initialize socket when online
  useEffect(() => {
    if (!isOnline || !token) return undefined;
    socketRef.current = io(window.location.origin, {
      auth: { token }
    });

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
  }, [isOnline, token]);

  // Fetch conversations (with offline IndexedDB cache)
  useEffect(() => {
    const loadConversations = async () => {
      try {
        const data = await fetchAndCacheConversations(token, { userId: user?.id || user?._id });
        setConversations(data);
        if (data.length > 0 && !selectedConv) {
          setSelectedConv(data[0]);
        }
      } catch (err) {
        console.error('Error fetching conversations:', err);
      } finally {
        setLoading(false);
      }
    };

    if (isVerifiedDoctor) loadConversations();
    else setLoading(false);
  }, [token, isVerifiedDoctor]);

  // When selected conversation changes, join socket room & load history
  useEffect(() => {
    if (!selectedConv) return undefined;

    const convId = selectedConv.conversationId;
    if (socketRef.current && isOnline) {
      socketRef.current.emit('join_conversation', convId);
    }

    let active = true;
    const loadMessages = async () => {
      try {
        const list = await getConversationMessages(convId, token);
        if (active) setMessages(list);
      } catch (err) {
        console.error('Error loading history:', err);
      }
    };

    loadMessages();
    window.addEventListener('careroute-sync-updated', loadMessages);

    return () => {
      active = false;
      window.removeEventListener('careroute-sync-updated', loadMessages);
      if (socketRef.current && isOnline) {
        socketRef.current.emit('leave_conversation', convId);
      }
    };
  }, [selectedConv, token, isOnline]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleSendMessage = async (e) => {
    e.preventDefault();
    setChatError('');
    if (!newMessage.trim() || !selectedConv) return;

    setSending(true);
    try {
      const updated = await sendDoctorPatientMessage(
        {
          conversationId: selectedConv.conversationId,
          message: newMessage.trim(),
          recipientId: selectedConv.patientId,
          recipientRole: 'patient'
        },
        token,
        {
          id: user?.id || user?._id,
          role: 'doctor',
          name: user?.name || 'Verified Doctor'
        }
      );
      setMessages(updated);
      setNewMessage('');
    } catch (err) {
      setChatError(err.message || 'Error sending message.');
    } finally {
      setSending(false);
    }
  };

  if (!isVerifiedDoctor) {
    return (
      <div className="min-h-screen bg-slate-50 py-16 px-4">
        <div className="max-w-xl mx-auto bg-white p-8 rounded-3xl shadow-xl border border-rose-200 text-center space-y-4">
          <div className="w-16 h-16 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center mx-auto shadow-md">
            <ShieldAlert className="w-8 h-8" />
          </div>
          <h2 className="text-xl font-extrabold text-slate-900">
            Clinical Messaging Blocked (Anti-Scam Protection)
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            Unverified doctor accounts cannot message patients or access sensitive medical discussions. This measure prevents impersonation and scam medical practitioners under rural safety protocols.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 py-6 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto h-[82vh] bg-white rounded-3xl border border-slate-200 shadow-xl overflow-hidden flex flex-col md:flex-row">
        {/* Left: Patient Conversations Sidebar */}
        <div className="w-full md:w-80 border-r border-slate-200 flex flex-col bg-slate-50/60">
          <div className="p-4 border-b border-slate-200 bg-white">
            <h2 className="text-sm font-extrabold text-slate-800 flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-emerald-600" />
              <span>Patient Consultation Channels</span>
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">Real-time doctor guidance & AI symptom triaging</p>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
            {loading ? (
              <div className="p-6 text-xs text-slate-400">Loading channels...</div>
            ) : conversations.length === 0 ? (
              <div className="p-6 text-xs text-slate-400">No patient conversations cached yet.</div>
            ) : (
              conversations.map((conv) => {
                const active = selectedConv?.conversationId === conv.conversationId;
                return (
                  <button
                    key={conv.conversationId}
                    type="button"
                    onClick={() => setSelectedConv(conv)}
                    className={`w-full p-4 text-left transition-all flex items-start gap-3 ${
                      active ? 'bg-white border-l-4 border-emerald-600 shadow-xs' : 'hover:bg-slate-100/70'
                    }`}
                  >
                    <div className="w-9 h-9 rounded-full bg-teal-100 text-teal-800 font-bold flex items-center justify-center text-xs shrink-0">
                      {conv.patientName ? conv.patientName.charAt(0) : 'P'}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-slate-900 truncate">
                          {conv.patientName}
                        </span>
                        <span className="text-[10px] text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded font-semibold">
                          {conv.village}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 truncate mt-0.5">{conv.lastMessage}</p>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Active Chat & AI Triager Screen */}
        <div className="flex-1 flex flex-col bg-white">
          {selectedConv ? (
            <>
              <div className="p-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/80">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-full bg-emerald-600 text-white font-bold flex items-center justify-center text-xs shadow-xs">
                    {selectedConv.patientName ? selectedConv.patientName.charAt(0) : 'P'}
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-bold text-slate-900">{selectedConv.patientName}</h3>
                      <span className="text-[10px] bg-slate-200 text-slate-700 px-1.5 py-0.5 rounded font-mono">
                        {selectedConv.village} Village
                      </span>
                    </div>
                    <span className="text-[11px] text-emerald-600 font-medium">
                      Live Clinical Consultation Channel • {user?.name} (Verified)
                    </span>
                  </div>
                </div>

                <div className="text-right hidden sm:block">
                  <span className="text-[11px] text-slate-400">Risk Tier: </span>
                  <span className="text-xs font-bold text-rose-600">{selectedConv.riskTier || 'Monitored'}</span>
                </div>
              </div>

              {!isOnline && (
                <div className="px-4 py-2 bg-amber-50 border-b border-amber-200 text-[11px] text-amber-900 flex items-center gap-2 font-medium">
                  <WifiOff className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span>
                    Offline mode: Doctor replies composed offline are saved locally in IndexedDB and synced automatically when online.
                  </span>
                </div>
              )}

              {/* Message Feed */}
              <div className="flex-1 p-5 overflow-y-auto space-y-4 bg-slate-50/30">
                {messages.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-slate-400 text-xs">
                    No clinical messages yet. Patient inquiries and AI symptom summaries will appear here.
                  </div>
                ) : (
                  messages.map((m, idx) => {
                    const isDoctor = m.senderRole === 'doctor';
                    const isAi = m.senderRole === 'ai_assistant';

                    if (isAi) {
                      return (
                        <div key={m.id || m._id || idx} className="max-w-xl mx-auto my-3 p-3.5 rounded-2xl bg-gradient-to-r from-indigo-50 to-emerald-50 border border-indigo-200 text-xs text-slate-800 space-y-1 shadow-xs animate-fadeIn">
                          <div className="flex items-center gap-1.5 font-bold text-indigo-900">
                            <Sparkles className="w-4 h-4 text-indigo-600" />
                            <span>{m.senderName} (Auto-Triage Analysis)</span>
                            {m.healthContext?.urgencyLevel && (
                              <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ml-auto ${
                                m.healthContext.urgencyLevel === 'Emergency' ? 'bg-rose-500 text-white animate-pulse' : 'bg-amber-100 text-amber-900'
                              }`}>
                                {m.healthContext.urgencyLevel}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] leading-relaxed text-slate-700">{m.message}</p>
                        </div>
                      );
                    }

                    const isPending = m.deliveryStatus === 'pending';
                    const isFailed = m.deliveryStatus === 'failed';

                    return (
                      <div
                        key={m.id || m._id || idx}
                        className={`flex flex-col ${isDoctor ? 'items-end' : 'items-start'}`}
                      >
                        <div className="flex items-center gap-1.5 text-[10px] text-slate-400 mb-1">
                          <span className="font-semibold text-slate-600">{m.senderName}</span>
                          <span>• {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                        </div>
                        <div
                          className={`max-w-md p-3.5 rounded-2xl text-xs leading-relaxed shadow-xs ${
                            isDoctor
                              ? isFailed
                                ? 'bg-rose-700 text-white rounded-br-none'
                                : isPending
                                  ? 'bg-amber-700 text-white rounded-br-none'
                                  : 'bg-emerald-600 text-white rounded-br-none'
                              : 'bg-white border border-slate-200 text-slate-800 rounded-bl-none shadow-sm'
                          }`}
                        >
                          {m.message}
                        </div>
                        {isDoctor && (
                          <div className="mt-1 flex items-center gap-1 text-[10px] font-semibold">
                            {isPending ? (
                              <span className="text-amber-700 flex items-center gap-1">
                                <Clock className="w-3 h-3" />
                                Locally Saved · Pending Sync
                              </span>
                            ) : isFailed ? (
                              <span className="text-rose-700 flex items-center gap-1">
                                <AlertTriangle className="w-3 h-3" />
                                Sync Failed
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

              {/* Message Composer */}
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
                        ? 'Type clinical advice, guidance, or treatment suggestion to patient...'
                        : 'Compose advice offline (saved locally & synced when online)...'
                    }
                    className="flex-1 px-4 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-800 focus:bg-white focus:ring-2 focus:ring-emerald-500 transition-all"
                  />
                  <button
                    type="submit"
                    disabled={sending || !newMessage.trim()}
                    className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-md shadow-emerald-600/20 disabled:opacity-50 transition-all"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{isOnline ? 'Send Advice' : 'Save Offline'}</span>
                  </button>
                </div>
              </form>
            </>
          ) : (
            <div className="h-full flex items-center justify-center text-slate-400 text-xs">
              Select a patient from the list on the left to review messages and provide guidance.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
