// services/chatSync.js
import {
  STORES,
  createOperationId,
  currentSession,
  dispatchSyncUpdated,
  networkUnavailable,
  withStore,
  withStores
} from './careRouteDb';
import { getPatientSyncStatus, syncPendingPatientRecords } from './patientRecords';
import * as api from './api';

let chatSyncInFlight = null;
let chatSyncError = '';

const isChatOperation = (item) => item?.entityType === 'chat_message';

const getPendingChatOperations = async (token) => {
  const session = currentSession(token);
  const all = await withStore(STORES.PENDING_SYNC, 'readonly', store => store.getAll());
  return (all || [])
    .filter(item =>
      isChatOperation(item) &&
      (!session || !item.ownerId || String(item.ownerId) === session.id)
    )
    .sort((a, b) => a.createdAt - b.createdAt);
};

export const getChatSyncStatus = async (token) => {
  const ops = await getPendingChatOperations(token);
  const failed = ops.filter(item => item.status === 'failed' || item.failed);
  const pending = ops.filter(item => item.status !== 'failed' && !item.failed);
  return {
    pendingCount: pending.length,
    failedCount: failed.length,
    isSyncing: Boolean(chatSyncInFlight),
    syncError: chatSyncError || failed[0]?.failed?.error || ''
  };
};

export const getCachedConversations = async () => {
  const all = await withStore(STORES.CONVERSATIONS, 'readonly', store => store.getAll());
  return Array.isArray(all) ? all : [];
};

export const fetchAndCacheConversations = async (token, accessMeta = {}) => {
  try {
    if (!navigator.onLine) throw new TypeError('Offline');
    const res = await api.get('/api/chat/conversations', token);
    if (!res.ok) throw new Error('Failed to load conversations.');
    const data = await res.json();
    const list = Array.isArray(data) ? data : [];
    const ownerId = currentSession(token)?.id || accessMeta.userId || '';
    await withStore(STORES.CONVERSATIONS, 'readwrite', store => {
      list.forEach(conv => store.put({ ...conv, ownerId, updatedAt: Date.now() }));
    });
    return list;
  } catch (err) {
    if (!networkUnavailable(err)) throw err;
    const cached = await getCachedConversations();
    const ownerId = currentSession(token)?.id || accessMeta.userId || '';
    return cached.filter(c => !ownerId || !c.ownerId || String(c.ownerId) === String(ownerId));
  }
};

export const getCachedMessagesForConversation = async (conversationId) => {
  const all = await withStore(STORES.CHAT_MESSAGES, 'readonly', store =>
    store.index('by_conversation').getAll(String(conversationId))
  );
  return (all || []).sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
};

export const getConversationMessages = async (conversationId, token) => {
  const localMessages = await getCachedMessagesForConversation(conversationId);
  const pendingOrFailedLocal = localMessages.filter(
    m => m.deliveryStatus === 'pending' || m.deliveryStatus === 'failed'
  );

  try {
    if (!navigator.onLine) throw new TypeError('Offline');
    const res = await api.get(`/api/chat/history/${conversationId}`, token);
    if (!res.ok) throw new Error('Failed to retrieve chat history.');
    const serverMessages = await res.json();
    const normalizedServer = (Array.isArray(serverMessages) ? serverMessages : []).map(msg => ({
      ...msg,
      id: String(msg._id),
      deliveryStatus: 'delivered'
    }));

    const serverOpIds = new Set(
      normalizedServer.map(m => m.clientOperationId).filter(Boolean)
    );
    const mergedMap = new Map();
    normalizedServer.forEach(m => mergedMap.set(String(m.id), m));
    pendingOrFailedLocal.forEach(localMsg => {
      if (!localMsg.clientOperationId || !serverOpIds.has(localMsg.clientOperationId)) {
        mergedMap.set(String(localMsg.id), localMsg);
      }
    });

    const merged = Array.from(mergedMap.values()).sort(
      (a, b) => new Date(a.createdAt) - new Date(b.createdAt)
    );

    await withStore(STORES.CHAT_MESSAGES, 'readwrite', store => {
      merged.forEach(m => store.put(m));
    });
    return merged;
  } catch (err) {
    if (!networkUnavailable(err)) throw err;
    return localMessages;
  }
};

export const sendDoctorPatientMessage = async (
  { conversationId, message, recipientId, recipientRole },
  token,
  sender
) => {
  const trimmed = String(message || '').trim();
  if (!trimmed) throw new Error('Message cannot be empty.');

  const clientOperationId = createOperationId('op_msg');
  const clientCreatedAt = new Date().toISOString();
  const localMsg = {
    id: clientOperationId,
    _id: clientOperationId,
    clientOperationId,
    conversationId,
    senderId: sender?.id || currentSession(token)?.id,
    senderRole: sender?.role || currentSession(token)?.role || 'patient',
    senderName: sender?.name || 'CareRoute User',
    recipientId: recipientId || null,
    recipientRole: recipientRole || 'doctor',
    message: trimmed,
    healthContext: { symptoms: [], urgencyLevel: 'Normal' },
    isAiGenerated: false,
    deliveryStatus: 'pending',
    createdAt: clientCreatedAt
  };

  const pendingItem = {
    id: clientOperationId,
    operationId: clientOperationId,
    entityType: 'chat_message',
    type: 'chat_message',
    conversationId,
    ownerId: currentSession(token)?.id || sender?.id,
    payload: {
      conversationId,
      message: trimmed,
      recipientId: recipientId || undefined,
      recipientRole,
      clientOperationId,
      clientCreatedAt
    },
    status: 'pending',
    retryCount: 0,
    createdAt: Date.now()
  };

  await withStores([STORES.CHAT_MESSAGES, STORES.PENDING_SYNC], stores => {
    stores[STORES.CHAT_MESSAGES].put(localMsg);
    stores[STORES.PENDING_SYNC].put(pendingItem);
  });

  dispatchSyncUpdated();

  if (navigator.onLine && token) {
    await syncPendingChatMessages(token).catch(() => {});
  }

  return getCachedMessagesForConversation(conversationId);
};

export const syncPendingChatMessages = async (token) => {
  if (!token || !navigator.onLine) return;
  if (chatSyncInFlight) return chatSyncInFlight;

  chatSyncError = '';
  chatSyncInFlight = (async () => {
    const ops = (await getPendingChatOperations(token)).filter(
      op => op.status !== 'failed' && !op.failed
    );

    for (const op of ops) {
      try {
        const res = await api.post('/api/chat/send', op.payload, token);

        if (res.status === 408 || res.status === 429 || res.status >= 500 || res.status === 401) {
          chatSyncError = 'Temporary server delay while syncing messages.';
          break;
        }

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          await withStores([STORES.PENDING_SYNC, STORES.CHAT_MESSAGES], stores => {
            stores[STORES.PENDING_SYNC].put({
              ...op,
              status: 'failed',
              retryCount: (op.retryCount || 0) + 1,
              failed: {
                status: res.status,
                error: data.error || 'Message could not be delivered.',
                at: Date.now()
              }
            });
            stores[STORES.CHAT_MESSAGES].put({
              id: op.id,
              _id: op.id,
              clientOperationId: op.operationId,
              conversationId: op.conversationId,
              senderId: op.ownerId,
              senderRole: currentSession(token)?.role || 'patient',
              senderName: 'You',
              message: op.payload.message,
              deliveryStatus: 'failed',
              syncError: data.error || 'Message rejected by server.',
              createdAt: op.payload.clientCreatedAt
            });
          });
          continue;
        }

        const confirmed = Array.isArray(data.sentMessages) ? data.sentMessages : [];
        await withStores([STORES.PENDING_SYNC, STORES.CHAT_MESSAGES], stores => {
          stores[STORES.PENDING_SYNC].delete(op.id);
          stores[STORES.CHAT_MESSAGES].delete(op.id);
          confirmed.forEach(msg => {
            stores[STORES.CHAT_MESSAGES].put({
              ...msg,
              id: String(msg._id),
              deliveryStatus: 'delivered'
            });
          });
        });
      } catch (err) {
        if (networkUnavailable(err)) {
          break;
        }
        chatSyncError = err.message || 'Chat synchronization failed.';
      }
    }
  })();

  try {
    await chatSyncInFlight;
  } finally {
    chatSyncInFlight = null;
    dispatchSyncUpdated();
  }
};

export const getCombinedSyncStatus = async (token) => {
  const [patientStatus, chatStatus] = await Promise.all([
    getPatientSyncStatus(),
    getChatSyncStatus(token)
  ]);
  const pendingCount = (patientStatus.pendingCount || 0) + (chatStatus.pendingCount || 0);
  const failedCount = (patientStatus.failedCount || 0) + (chatStatus.failedCount || 0);
  const conflictCount = patientStatus.conflictCount || 0;
  const isSyncing = Boolean(patientStatus.isSyncing || chatStatus.isSyncing);
  const isRetrying = Boolean(patientStatus.isRetrying);
  const syncError = patientStatus.syncError || chatStatus.syncError || '';

  return {
    pendingCount,
    failedCount,
    conflictCount,
    isSyncing,
    isRetrying,
    syncError
  };
};

export const syncAllPending = async (token) => {
  if (!token || !navigator.onLine) return;
  await Promise.allSettled([
    syncPendingPatientRecords(token),
    syncPendingChatMessages(token)
  ]);
  dispatchSyncUpdated();
};

export const retryFailedSyncItems = async (token) => {
  const all = await withStore(STORES.PENDING_SYNC, 'readonly', store => store.getAll());
  const failed = (all || []).filter(item => item.status === 'failed' || item.failed);
  if (failed.length > 0) {
    await withStore(STORES.PENDING_SYNC, 'readwrite', store => {
      failed.forEach(item => {
        store.put({
          ...item,
          status: 'pending',
          failed: undefined
        });
      });
    });
  }
  await syncAllPending(token);
};