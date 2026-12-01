// services/patientRecords.js
import {
  STORES,
  createHexId,
  createOperationId,
  currentSession,
  dispatchSyncUpdated,
  networkUnavailable,
  openDatabase,
  withStore,
  withStores
} from './careRouteDb';
import * as api from './api';

const SYNC_REQUEST_TIMEOUT_MS = 20000;
let syncInFlight = null;
let syncRetryTimer = null;
let syncRetryAttempt = 0;
let syncState = 'idle';
let syncError = '';

const isPatientOperation = (item) =>
  !item?.entityType || item.entityType === 'patient';

const isOwnedBy = (mutation, session) => {
  if (!session) return false;
  if (mutation.ownerId) return String(mutation.ownerId) === session.id;
  return mutation.type === 'observation' || session.role === 'doctor';
};

const getAllPendingSync = () =>
  withStore(STORES.PENDING_SYNC, 'readonly', store => store.getAll());

const getAllPatientSyncItems = async () =>
  (await getAllPendingSync()).filter(isPatientOperation);

const getMyMutations = async (token) => {
  const session = currentSession(token);
  return (await getAllPatientSyncItems()).filter(mutation => isOwnedBy(mutation, session));
};

const withPatientState = async (id, apply) => {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction([STORES.PATIENTS, STORES.PENDING_SYNC], 'readwrite');
    const patients = transaction.objectStore(STORES.PATIENTS);
    const mutations = transaction.objectStore(STORES.PENDING_SYNC);
    const requests = [
      patients.get(String(id)),
      mutations.get(`create-${id}`),
      mutations.get(`update-${id}`),
      mutations.getAll()
    ];
    const values = [];
    let remaining = requests.length;
    let result;
    let failure;

    requests.forEach((request, index) => {
      request.onsuccess = () => {
        values[index] = request.result;
        remaining -= 1;
        if (remaining !== 0) return;
        try {
          result = apply({
            record: values[0],
            createMutation: values[1],
            updateMutation: values[2],
            allMutations: (values[3] || []).filter(isPatientOperation),
            patients,
            mutations
          });
        } catch (error) {
          failure = error;
          transaction.abort();
        }
      };
    });

    transaction.oncomplete = () => {
      database.close();
      resolve(result);
    };
    transaction.onerror = () => {
      database.close();
      reject(failure || transaction.error || new Error('Offline patient record operation failed.'));
    };
    transaction.onabort = () => {
      database.close();
      reject(failure || transaction.error || new Error('Offline patient record operation was cancelled.'));
    };
  });
};

const getRecord = (id) => withStore(STORES.PATIENTS, 'readonly', store => store.get(String(id)));
const getAllRecords = () => withStore(STORES.PATIENTS, 'readonly', store => store.getAll());
const putRecord = (record) => withStore(STORES.PATIENTS, 'readwrite', store => store.put(record));

const mergeObservations = (serverObservations = [], localObservations = []) => {
  const merged = new Map();
  for (const observation of serverObservations) {
    merged.set(String(observation._id), observation);
  }
  for (const observation of localObservations) {
    merged.set(String(observation._id), observation);
  }
  return Array.from(merged.values()).sort(
    (left, right) => new Date(left.recordedAt) - new Date(right.recordedAt)
  );
};

const mergeVisits = (serverVisits = [], localVisits = []) => {
  const merged = new Map();
  for (const visit of serverVisits) {
    merged.set(String(visit._id), visit);
  }
  for (const visit of localVisits) {
    merged.set(String(visit._id), visit);
  }
  return Array.from(merged.values()).sort(
    (left, right) => new Date(right.date) - new Date(left.date)
  );
};

export const getPatientSyncStatus = async () => {
  const mutations = await getMyMutations();
  const records = await getAllRecords();
  const conflictedPatientIds = new Set(
    records.filter(record => record.syncConflict).map(record => record.id)
  );
  const failed = mutations.filter(mutation => mutation.failed || mutation.status === 'failed');
  const waiting = mutations.filter(mutation => !mutation.failed && mutation.status !== 'failed');
  const conflictCount = waiting.filter(mutation =>
    conflictedPatientIds.has(mutation.patientId)
  ).length;
  const pendingCount = waiting.length - conflictCount;
  const failureMessage = failed[0]?.failed?.error || '';
  return {
    pendingCount,
    conflictCount,
    failedCount: failed.length,
    isSyncing: syncState === 'syncing',
    isRetrying: syncState === 'retrying',
    syncError: syncError || failureMessage,
    syncState
  };
};

const mutationForPatient = async (id, type) => {
  const mutations = await getAllPatientSyncItems();
  return mutations.find(mutation => mutation.patientId === String(id) && mutation.type === type);
};

const hasPendingMutation = async (id) =>
  (await getAllPatientSyncItems()).some(
    mutation => mutation.patientId === String(id) && !mutation.failed && mutation.status !== 'failed'
  );

const persistServerPatient = async (patient) => {
  const id = String(patient._id);
  const existing = await getRecord(id);

  if (existing && (await hasPendingMutation(id) || existing.syncConflict)) {
    return existing;
  }

  const record = {
    ...(existing || {}),
    id,
    patient,
    visits: existing?.visits || [],
    observations: existing?.observations || [],
    followups: existing?.followups || [],
    trends: existing?.trends || null,
    syncStatus: 'synced',
    syncConflict: null,
    updatedAt: Date.now()
  };
  await putRecord(record);
  return record;
};

const fetchForSync = async (endpoint, options, token) => {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), SYNC_REQUEST_TIMEOUT_MS);
  try {
    return await api.request(endpoint, { ...options, signal: controller.signal }, token);
  } catch (error) {
    if (controller.signal.aborted) {
      const timeoutError = new Error('Patient record synchronization timed out.');
      timeoutError.name = 'TimeoutError';
      throw timeoutError;
    }
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
};

export const createLocalPatientId = () => createHexId();

export const createPatientRecord = async (patient, token, credentials) => {
  const id = String(patient._id || createLocalPatientId());
  const operationId = createOperationId('op_pat_create');
  const completePatient = {
    ...patient,
    _id: id,
    assignedDoctorId: patient.assignedDoctorId || '',
    patientId: patient.patientId || `PT-${String(patient.district || 'RNC').slice(0, 3).toUpperCase()}-${id.toUpperCase()}`,
    version: 1
  };
  const record = {
    id,
    patient: completePatient,
    visits: [],
    observations: [],
    followups: [],
    trends: null,
    syncStatus: 'pending',
    syncConflict: null,
    updatedAt: Date.now()
  };

  await withStores([STORES.PATIENTS, STORES.PENDING_SYNC], stores => {
    stores[STORES.PATIENTS].put(record);
    stores[STORES.PENDING_SYNC].put({
      id: `create-${id}`,
      operationId,
      entityType: 'patient',
      type: 'create',
      patientId: id,
      ownerId: currentSession(token)?.id,
      payload: { ...completePatient, clientOperationId: operationId },
      ...(credentials ? { credentials } : {}),
      status: 'pending',
      retryCount: 0,
      createdAt: Date.now()
    });
  });
  dispatchSyncUpdated();
  await syncPendingPatientRecords(token);
  return (await getRecord(id)) || record;
};

export const getCreateFailure = async (id) => {
  const mutation = (await getAllPatientSyncItems()).find(item => item.id === `create-${id}`);
  return mutation?.failed?.error || '';
};

export const updatePatientRecord = async (id, changes, token) => {
  const key = String(id);
  const operationId = createOperationId('op_pat_upd');
  await withPatientState(key, ({ record, createMutation, updateMutation, patients, mutations }) => {
    if (!record) throw new Error('Patient record is not available on this device.');
    if (record.syncConflict) {
      throw new Error('This patient record has an unresolved sync conflict. Review both versions before editing again.');
    }

    const patient = { ...record.patient, ...changes };
    if (createMutation) {
      mutations.put({
        ...createMutation,
        payload: { ...patient, clientOperationId: createMutation.operationId },
        revision: (createMutation.revision || 0) + 1
      });
    } else {
      mutations.put({
        id: `update-${key}`,
        operationId,
        entityType: 'patient',
        type: 'update',
        patientId: key,
        ownerId: currentSession(token)?.id,
        baseVersion: updateMutation?.baseVersion ?? record.patient.version ?? 1,
        changes: { ...(updateMutation?.changes || {}), ...changes },
        status: 'pending',
        retryCount: 0,
        failed: undefined,
        createdAt: updateMutation?.createdAt || Date.now(),
        revision: (updateMutation?.revision || 0) + 1
      });
    }

    const updatedRecord = {
      ...record,
      patient,
      syncStatus: 'pending',
      updatedAt: Date.now()
    };
    patients.put(updatedRecord);
    return updatedRecord;
  });

  dispatchSyncUpdated();
  await syncPendingPatientRecords(token);
  return getRecord(key);
};

export const resolvePatientConflict = async (id, resolution, token) => {
  const key = String(id);
  await withPatientState(key, ({ record, updateMutation, allMutations, patients, mutations }) => {
    if (!record?.syncConflict || !updateMutation) {
      throw new Error('There is no pending patient update conflict to resolve.');
    }

    const serverPatient = record.syncConflict.server;
    if (resolution === 'server') {
      mutations.delete(updateMutation.id);
      const hasPendingMutations = allMutations.some(item =>
        item.patientId === key && item.id !== updateMutation.id && !item.failed && item.status !== 'failed'
      );
      const localTime = record.patient.latestVitals?.recordedAt
        ? new Date(record.patient.latestVitals.recordedAt)
        : null;
      const serverTime = serverPatient.latestVitals?.recordedAt
        ? new Date(serverPatient.latestVitals.recordedAt)
        : null;
      const resolvedPatient = localTime && (!serverTime || localTime > serverTime)
        ? { ...serverPatient, latestVitals: record.patient.latestVitals }
        : serverPatient;
      patients.put({
        ...record,
        patient: resolvedPatient,
        syncStatus: hasPendingMutations ? 'pending' : 'synced',
        syncConflict: null,
        updatedAt: Date.now()
      });
    } else if (resolution === 'merge-local-changes') {
      mutations.put({
        ...updateMutation,
        operationId: createOperationId('op_pat_merge'),
        baseVersion: serverPatient.version,
        status: 'pending',
        createdAt: Date.now(),
        revision: (updateMutation.revision || 0) + 1
      });
      patients.put({
        ...record,
        patient: { ...serverPatient, ...updateMutation.changes },
        syncStatus: 'pending',
        syncConflict: null,
        updatedAt: Date.now()
      });
    } else {
      throw new Error('Choose either the server version or apply the saved local changes.');
    }
  });

  if (resolution === 'merge-local-changes') {
    await syncPendingPatientRecords(token);
  } else if (resolution !== 'server') {
    throw new Error('Choose either the server version or apply the saved local changes.');
  }

  dispatchSyncUpdated();
  return getRecord(key);
};

const syncPendingPatientRecordsImpl = async (token) => {
  if (!token || !navigator.onLine) return 'retry';

  const mutations = (await getMyMutations(token))
    .filter(mutation => !mutation.failed && mutation.status !== 'failed')
    .sort((a, b) => a.createdAt - b.createdAt);

  for (const mutation of mutations) {
    try {
      const currentRecord = await getRecord(mutation.patientId);
      if (mutation.type === 'update' && currentRecord?.syncConflict) continue;

      const creating = mutation.type === 'create';
      const observing = mutation.type === 'observation';
      const visiting = mutation.type === 'visit';
      const opId = mutation.operationId || mutation.id;

      const endpoint = creating
        ? '/api/auth/register/patient'
        : observing
          ? `/api/patients/${mutation.patientId}/observations`
          : visiting
            ? `/api/patients/${mutation.patientId}/visits`
            : `/api/patients/${mutation.patientId}`;

      const bodyPayload = creating
        ? { ...mutation.payload, clientOperationId: opId, ...(mutation.credentials || {}) }
        : observing || visiting
          ? { ...mutation.payload, clientOperationId: opId }
          : { expectedVersion: mutation.baseVersion, changes: mutation.changes, clientOperationId: opId };

      const response = await fetchForSync(endpoint, {
        method: creating || observing || visiting ? 'POST' : 'PATCH',
        body: JSON.stringify(bodyPayload)
      }, token);

      if (response.status === 408 || response.status === 429 || response.status >= 500) {
        return 'retry';
      }
      if (response.status === 401) return 'retry';
      const result = await response.json().catch(() => ({}));

      if (response.status === 409 && !creating && !observing && !visiting) {
        await withPatientState(mutation.patientId, ({ record, patients }) => {
          if (!record) return;
          patients.put({
            ...record,
            syncStatus: 'conflict',
            syncConflict: { local: record.patient, server: result.patient },
            updatedAt: Date.now()
          });
        });
        dispatchSyncUpdated();
        continue;
      }

      if (!response.ok) {
        await withStore(STORES.PENDING_SYNC, 'readwrite', store => store.put({
          ...mutation,
          credentials: undefined,
          status: 'failed',
          retryCount: (mutation.retryCount || 0) + 1,
          failed: {
            status: response.status,
            error: result.error || 'The server rejected this saved change.',
            at: Date.now()
          }
        }));
        dispatchSyncUpdated();
        continue;
      }

      let hasConflict = false;
      await withPatientState(
        mutation.patientId,
        ({ record, createMutation, updateMutation, allMutations, patients, mutations: mutationStore }) => {
          const currentMutation = creating ? createMutation : (observing || visiting) ? null : updateMutation;
          let observations = record?.observations || [];
          let visits = record?.visits || [];

          if (observing && record && result.observation) {
            const savedObservation = result.observation;
            const existingIndex = observations.findIndex(item =>
              String(item._id) === String(savedObservation._id)
            );
            observations = existingIndex < 0
              ? [...observations, savedObservation]
              : observations.map((item, index) => index === existingIndex ? savedObservation : item);
          }

          if (visiting && record && result.visit) {
            visits = mergeVisits([result.visit], visits);
            if (Array.isArray(result.observations)) {
              observations = mergeObservations(result.observations, observations);
            }
          }

          let nextUpdate = null;
          let nextPatient = null;
          if (creating && currentMutation &&
            JSON.stringify(currentMutation.payload) !== JSON.stringify(mutation.payload)) {
            const editableFields = new Set([
              'name', 'age', 'sex', 'contactPhone', 'district', 'village', 'villageCode', 'conditions', 'allergies'
            ]);
            const changes = Object.fromEntries(
              Object.entries(currentMutation.payload).filter(([field, value]) =>
                editableFields.has(field) &&
                JSON.stringify(value) !== JSON.stringify(mutation.payload[field])
              )
            );
            if (Object.keys(changes).length > 0) {
              nextUpdate = {
                id: `update-${mutation.patientId}`,
                operationId: createOperationId('op_pat_upd'),
                entityType: 'patient',
                type: 'update',
                patientId: mutation.patientId,
                ownerId: mutation.ownerId,
                baseVersion: result.patientProfile.version || 1,
                changes,
                status: 'pending',
                createdAt: Date.now(),
                revision: 1
              };
              nextPatient = { ...result.patientProfile, ...changes };
            }
          } else if (!creating && !observing && !visiting && currentMutation &&
            (currentMutation.revision || 0) !== (mutation.revision || 0)) {
            const changes = Object.fromEntries(
              Object.entries(currentMutation.changes || {}).filter(([field, value]) =>
                JSON.stringify(value) !== JSON.stringify((mutation.changes || {})[field])
              )
            );
            if (Object.keys(changes).length > 0) {
              nextUpdate = {
                ...currentMutation,
                operationId: createOperationId('op_pat_upd'),
                baseVersion: result.patient.version,
                changes,
                status: 'pending',
                createdAt: Date.now()
              };
              nextPatient = { ...result.patient, ...changes };
            }
          }

          if (currentMutation || observing || visiting) mutationStore.delete(mutation.id);
          if (nextUpdate) mutationStore.put(nextUpdate);
          const remainingMutations = allMutations.filter(item => item.id !== mutation.id);
          if (nextUpdate) {
            const existingIndex = remainingMutations.findIndex(item => item.id === nextUpdate.id);
            if (existingIndex < 0) remainingMutations.push(nextUpdate);
            else remainingMutations[existingIndex] = nextUpdate;
          }
          const hasPendingMutations = remainingMutations.some(item =>
            item.patientId === mutation.patientId && !item.failed && item.status !== 'failed'
          );
          const syncedPatient = creating
            ? nextPatient || result.patientProfile
            : observing
              ? {
                ...record?.patient,
                latestVitals: result.patient?.latestVitals || record?.patient?.latestVitals
              }
              : visiting
                ? {
                  ...record?.patient,
                  latestVitals: result.visit?.vitals
                    ? { ...result.visit.vitals, recordedAt: result.visit.date }
                    : record?.patient?.latestVitals
                }
                : nextPatient || result.patient;
          const localLatestAt = record?.patient?.latestVitals?.recordedAt
            ? new Date(record.patient.latestVitals.recordedAt)
            : null;
          const serverLatestAt = syncedPatient?.latestVitals?.recordedAt
            ? new Date(syncedPatient.latestVitals.recordedAt)
            : null;
          if (record?.patient && localLatestAt && (!serverLatestAt || localLatestAt > serverLatestAt)) {
            syncedPatient.latestVitals = record.patient.latestVitals;
          }
          hasConflict = Boolean(record?.syncConflict);
          patients.put({
            ...(record || {}),
            id: mutation.patientId,
            patient: { ...syncedPatient, syncStatus: hasPendingMutations ? 'pending' : 'synced' },
            visits,
            observations,
            followups: record?.followups || [],
            syncStatus: hasConflict
              ? 'conflict'
              : hasPendingMutations ? 'pending' : 'synced',
            syncConflict: record?.syncConflict || null,
            updatedAt: Date.now()
          });
        }
      );
      dispatchSyncUpdated();
      if (hasConflict) continue;
    } catch (error) {
      if (networkUnavailable(error)) return 'retry';
      throw error;
    }
  }

  return 'complete';
};

const scheduleSyncRetry = (token) => {
  if (syncRetryTimer || !token) return;
  const delay = Math.min(2000 * (2 ** syncRetryAttempt), 30000);
  syncRetryAttempt = Math.min(syncRetryAttempt + 1, 5);
  syncRetryTimer = window.setTimeout(() => {
    syncRetryTimer = null;
    syncPendingPatientRecords(token).catch(error => {
      console.error('Patient record synchronization failed:', error);
    });
  }, delay);
};

export const syncPendingPatientRecords = async (token) => {
  if (!token || !navigator.onLine) return;
  if (syncInFlight) return syncInFlight;
  if (syncRetryTimer) {
    window.clearTimeout(syncRetryTimer);
    syncRetryTimer = null;
  }
  syncState = 'syncing';
  syncError = '';
  dispatchSyncUpdated();
  syncInFlight = (async () => {
    try {
      await syncPendingPatientRecordsImpl(token);
      const mutations = await getMyMutations(token);
      const records = await getAllRecords();
      const conflicts = new Set(records.filter(record => record.syncConflict).map(record => record.id));
      const retryableMutations = mutations.filter(mutation =>
        !mutation.failed &&
        mutation.status !== 'failed' &&
        !(mutation.type === 'update' && conflicts.has(mutation.patientId))
      );
      if (retryableMutations.length > 0) {
        syncState = 'retrying';
        scheduleSyncRetry(token);
      } else {
        syncState = 'idle';
        syncRetryAttempt = 0;
      }
    } catch (error) {
      syncState = 'error';
      syncError = error.message || 'Patient record synchronization failed.';
      if (networkUnavailable(error)) {
        syncState = 'retrying';
        scheduleSyncRetry(token);
      }
      throw error;
    }
  })();
  try {
    await syncInFlight;
  } finally {
    syncInFlight = null;
    dispatchSyncUpdated();
  }
};

const isRecordAssignedTo = (patient, access) => {
  if (!access) return false;
  if (access.role === 'patient') return String(patient.userId || '') === String(access.userId || '');
  if (access.role === 'doctor') return String(patient.assignedDoctorId || '') === String(access.doctorProfileId || '');
  return false;
};

export const recordPatientObservation = async (id, observation, token, access, options = {}) => {
  const key = String(id);
  let record = await getRecord(key);
  if (!record && navigator.onLine) {
    await getPatientRecord(key, token, access);
    record = await getRecord(key);
  }
  if (!record || !isRecordAssignedTo(record.patient, access)) {
    throw new Error('This patient record is not available on this device or is assigned to another doctor.');
  }

  const obsId = createLocalPatientId();
  const operationId = createOperationId('op_obs');
  const payload = {
    ...observation,
    _id: obsId,
    clientOperationId: operationId,
    patientId: key,
    recordedAt: new Date().toISOString()
  };

  await withPatientState(key, ({ record: currentRecord, patients, mutations }) => {
    if (!currentRecord || !isRecordAssignedTo(currentRecord.patient, access)) {
      throw new Error('This patient record is not available on this device or is assigned to another doctor.');
    }

    const updatedPatient = {
      ...currentRecord.patient,
      latestVitals: { ...(currentRecord.patient.latestVitals || {}) }
    };
    const recordedAt = new Date(payload.recordedAt);
    const latestRecordedAt = updatedPatient.latestVitals.recordedAt
      ? new Date(updatedPatient.latestVitals.recordedAt)
      : null;
    if (!latestRecordedAt || recordedAt >= latestRecordedAt) {
      const latestFields = {
        bp_systolic: 'systolicBP',
        bp_diastolic: 'diastolicBP',
        blood_glucose: 'bloodGlucose',
        heart_rate: 'heartRate',
        weight: 'weightKg'
      };
      const field = latestFields[payload.type];
      if (field) updatedPatient.latestVitals[field] = Number(payload.value);
      updatedPatient.latestVitals.recordedAt = payload.recordedAt;
    }

    mutations.put({
      id: `observation-${payload._id}`,
      operationId,
      entityType: 'patient',
      type: 'observation',
      patientId: key,
      ownerId: currentSession(token)?.id || access?.userId,
      payload,
      status: 'pending',
      retryCount: 0,
      createdAt: Date.now()
    });
    const updatedRecord = {
      ...currentRecord,
      patient: updatedPatient,
      observations: [...(currentRecord.observations || []), payload],
      syncStatus: 'pending',
      updatedAt: Date.now()
    };
    patients.put(updatedRecord);
    return updatedRecord;
  });
  dispatchSyncUpdated();
  if (options.sync !== false) {
    await syncPendingPatientRecords(token).catch(error => {
      console.error('Patient record synchronization failed:', error);
    });
  }
  return getRecord(key);
};

export const recordConsultationVisit = async (id, visitPayload, token, access) => {
  const key = String(id);
  let record = await getRecord(key);
  if (!record && navigator.onLine) {
    await getPatientRecord(key, token, access);
    record = await getRecord(key);
  }
  if (!record || !isRecordAssignedTo(record.patient, access)) {
    throw new Error('This patient record is not available on this device or is assigned to another doctor.');
  }

  const visitId = createLocalPatientId();
  const operationId = createOperationId('op_visit');
  const visitDate = new Date().toISOString();

  const localVisit = {
    _id: visitId,
    clientOperationId: operationId,
    patientId: key,
    doctorName: access?.doctorName || 'Assigned Doctor',
    village: visitPayload.village || record.patient.village || 'Angara',
    district: visitPayload.district || record.patient.district || 'ranchi',
    date: visitDate,
    symptoms: typeof visitPayload.symptoms === 'string'
      ? visitPayload.symptoms.split(',').map(s => s.trim()).filter(Boolean)
      : (Array.isArray(visitPayload.symptoms) ? visitPayload.symptoms : []),
    vitals: {
      systolicBP: Number(visitPayload.systolicBP) || 120,
      diastolicBP: Number(visitPayload.diastolicBP) || 80,
      bloodGlucose: Number(visitPayload.bloodGlucose) || 110,
      heartRate: Number(visitPayload.heartRate) || 72,
      weightKg: Number(visitPayload.weightKg) || 60
    },
    doctorNotes: visitPayload.doctorNotes || '',
    voiceNoteTranscript: visitPayload.voiceNoteTranscript || '',
    prescriptions: visitPayload.prescriptions || [],
    clinicalPlan: visitPayload.clinicalPlan || '',
    source: 'doctor_visit',
    isOfflineSynced: false
  };

  const localObservations = [
    {
      _id: createLocalPatientId(),
      patientId: key,
      type: 'bp_systolic',
      value: localVisit.vitals.systolicBP,
      unit: 'mmHg',
      source: 'doctor_visit',
      recordedAt: visitDate
    },
    {
      _id: createLocalPatientId(),
      patientId: key,
      type: 'bp_diastolic',
      value: localVisit.vitals.diastolicBP,
      unit: 'mmHg',
      source: 'doctor_visit',
      recordedAt: visitDate
    }
  ];
  if (localVisit.vitals.bloodGlucose) {
    localObservations.push({
      _id: createLocalPatientId(),
      patientId: key,
      type: 'blood_glucose',
      value: localVisit.vitals.bloodGlucose,
      unit: 'mg/dL',
      source: 'doctor_visit',
      recordedAt: visitDate
    });
  }

  await withPatientState(key, ({ record: currentRecord, patients, mutations }) => {
    if (!currentRecord) throw new Error('Patient record not found locally.');
    const updatedPatient = {
      ...currentRecord.patient,
      latestVitals: { ...localVisit.vitals, recordedAt: visitDate }
    };

    mutations.put({
      id: `visit-${visitId}`,
      operationId,
      entityType: 'patient',
      type: 'visit',
      patientId: key,
      ownerId: currentSession(token)?.id || access?.userId,
      payload: {
        ...visitPayload,
        _id: visitId,
        clientOperationId: operationId,
        date: visitDate
      },
      status: 'pending',
      retryCount: 0,
      createdAt: Date.now()
    });

    patients.put({
      ...currentRecord,
      patient: updatedPatient,
      visits: [localVisit, ...(currentRecord.visits || [])],
      observations: [...(currentRecord.observations || []), ...localObservations],
      syncStatus: 'pending',
      updatedAt: Date.now()
    });
  });

  dispatchSyncUpdated();
  await syncPendingPatientRecords(token).catch(error => {
    console.error('Consultation visit sync deferred:', error);
  });
  return getRecord(key);
};

export const getPatientRecords = async (filters, token, access) => {
  const params = new URLSearchParams();
  Object.entries(filters || {}).forEach(([key, value]) => {
    if (value) params.set(key, value);
  });

  let serverPatients;
  try {
    if (!navigator.onLine) throw new TypeError('Offline');
    const response = await api.get(`/api/patients?${params.toString()}`, token);
    if (!response.ok) throw new Error('Failed to retrieve patient records.');
    serverPatients = await response.json();
  } catch (error) {
    if (!networkUnavailable(error)) throw error;
    return filterPatients((await getAllRecords())
      .filter(record => isRecordAssignedTo(record.patient, access))
      .map(record => ({
        ...record.patient,
        syncStatus: record.syncStatus,
        syncConflict: record.syncConflict
      })), filters);
  }

  const merged = new Map();
  for (const patient of serverPatients) {
    const record = await persistServerPatient(patient);
    merged.set(String(patient._id), {
      ...record.patient,
      syncStatus: record.syncStatus,
      syncConflict: record.syncConflict
    });
  }
  for (const record of await getAllRecords()) {
    if (isRecordAssignedTo(record.patient, access) &&
      (record.syncStatus !== 'synced' || record.syncConflict)) {
      merged.set(record.id, {
        ...record.patient,
        syncStatus: record.syncStatus,
        syncConflict: record.syncConflict
      });
    }
  }
  return filterPatients(Array.from(merged.values()), filters);
};

export const preparePatientRecordsForOffline = async (patients, token, access, onProgress) => {
  if (!navigator.onLine) {
    throw new Error('Connect to the internet before preparing records for offline use.');
  }

  let completed = 0;
  let nextIndex = 0;
  const workerCount = Math.min(4, patients.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (nextIndex < patients.length) {
      const patient = patients[nextIndex++];
      await getPatientRecord(patient._id, token, access);
      completed += 1;
      onProgress?.(completed, patients.length);
    }
  });
  const results = await Promise.allSettled(workers);
  const failed = results.find(result => result.status === 'rejected');
  if (failed) throw failed.reason;
  return completed;
};

const filterPatients = (patients, filters = {}) => patients.filter(patient => {
  if (filters.district && filters.district !== 'all' && patient.district?.toLowerCase() !== filters.district.toLowerCase()) return false;
  if (filters.village && filters.village !== 'all' && patient.village?.toLowerCase() !== filters.village.toLowerCase()) return false;
  if (filters.riskTier && filters.riskTier !== 'all' && patient.riskTier !== filters.riskTier) return false;
  if (filters.search) {
    const query = filters.search.toLowerCase();
    if (!patient.name?.toLowerCase().includes(query) && !patient.patientId?.toLowerCase().includes(query)) return false;
  }
  return true;
});

export const getPatientRecord = async (id, token, access) => {
  try {
    if (!navigator.onLine) throw new TypeError('Offline');
    const response = await api.get(`/api/patients/${id}`, token);
    if (!response.ok) {
      const result = await response.json();
      if (response.status === 404 && await mutationForPatient(String(id), 'create')) {
        const pendingRecord = await getRecord(String(id));
        if (pendingRecord && isRecordAssignedTo(pendingRecord.patient, access)) {
          return {
            patient: { ...pendingRecord.patient, syncStatus: pendingRecord.syncStatus },
            visits: pendingRecord.visits || [],
            observations: pendingRecord.observations || [],
            followups: pendingRecord.followups || [],
            trends: pendingRecord.trends || null
          };
        }
      }
      throw new Error(result.error || 'Failed to retrieve patient record.');
    }
    const data = await response.json();
    if (!isRecordAssignedTo(data.patient, access)) {
      throw new Error('You do not have access to this patient record.');
    }
    const record = await persistServerPatient(data.patient);
    const hasPending = await hasPendingMutation(String(id));
    const localRecord = await getRecord(String(id));
    const preserved = {
      ...(hasPending || record.syncConflict ? localRecord : record),
      visits: mergeVisits(data.visits || [], hasPending ? (localRecord?.visits || []) : []),
      observations: mergeObservations(data.observations || [], localRecord?.observations || []),
      followups: data.followups || []
    };
    if (preserved) await putRecord(preserved);
    return {
      patient: {
        ...preserved.patient,
        syncStatus: preserved.syncStatus,
        syncConflict: preserved.syncConflict
      },
      visits: preserved.visits || data.visits || [],
      observations: preserved.observations || data.observations || [],
      followups: preserved.followups || data.followups || [],
      trends: preserved.trends || null
    };
  } catch (error) {
    if (!networkUnavailable(error)) throw error;
    const record = await getRecord(String(id));
    if (!record || !isRecordAssignedTo(record.patient, access)) {
      throw new Error('This patient record has not been downloaded to this device or is assigned to another doctor.');
    }
    return {
      patient: { ...record.patient, syncStatus: record.syncStatus, syncConflict: record.syncConflict },
      visits: record.visits || [],
      observations: record.observations || [],
      followups: record.followups || [],
      trends: record.trends || null
    };
  }
};

export const cachePatientTrends = async (id, trends) => {
  const existing = await getRecord(String(id));
  if (!existing) return;
  await putRecord({ ...existing, trends, updatedAt: Date.now() });
};

export const computeLocalOLS = (readings = [], threshold = 160, metricName = 'Systolic BP') => {
  const valid = readings
    .filter(r => Number.isFinite(Number(r.value)) && Number.isFinite(new Date(r.recordedAt).getTime()))
    .sort((a, b) => new Date(a.recordedAt) - new Date(b.recordedAt));

  if (valid.length < 3) {
    return {
      hasSufficientData: false,
      message: 'Insufficient data (at least 3 readings required for trend projection)',
      slopePerWeek: 0,
      trend: 'insufficient_data',
      forecastDays: null,
      forecastWeeksText: 'N/A'
    };
  }

  const t0 = new Date(valid[0].recordedAt).getTime();
  const points = valid.map(r => ({
    x: (new Date(r.recordedAt).getTime() - t0) / 86400000,
    y: Number(r.value)
  }));
  const n = points.length;
  let sumX = 0, sumY = 0, sumXY = 0, sumX2 = 0;
  for (const p of points) {
    sumX += p.x;
    sumY += p.y;
    sumXY += p.x * p.y;
    sumX2 += p.x * p.x;
  }
  const denom = n * sumX2 - sumX * sumX;
  const slope = denom === 0 ? 0 : (n * sumXY - sumX * sumY) / denom;
  const intercept = (sumY - slope * sumX) / n;
  const slopePerMonth = slope * 30;
  const trend = slopePerMonth >= 2.0 ? 'worsening' : slopePerMonth <= -2.0 ? 'improving' : 'stable';
  const latestValue = valid[valid.length - 1].value;
  let forecastDays = null;
  let forecastWeeksText = 'Not projected to breach threshold';
  if (slope > 0 && latestValue < threshold) {
    forecastDays = Math.max(1, Math.round((threshold - intercept) / slope - points[points.length - 1].x));
    const lowerWeeks = Math.max(1, Math.round((forecastDays * 0.8) / 7));
    const upperWeeks = Math.round((forecastDays * 1.25) / 7);
    forecastWeeksText = `roughly ${lowerWeeks} to ${upperWeeks} weeks`;
  } else if (latestValue >= threshold) {
    forecastWeeksText = `Already exceeded threshold (${threshold})`;
  }
  return {
    hasSufficientData: true,
    dataCount: n,
    slopePerMonth: Number(slopePerMonth.toFixed(1)),
    latestValue,
    threshold,
    trend,
    forecastDays,
    forecastWeeksText,
    summaryText: `${metricName} offline projection: ${Math.abs(slopePerMonth).toFixed(1)} ${metricName === 'Blood glucose' ? 'mg/dL' : 'mmHg'}/month (${trend}).`
  };
};

export const saveSessionProfile = async (userId, profile) => {
  if (!userId || !profile) return;
  await withStore(STORES.SESSION_PROFILES, 'readwrite', store =>
    store.put({ id: String(userId), profile, updatedAt: Date.now() })
  );
};

export const getSessionProfile = async (userId) => {
  if (!userId) return null;
  const item = await withStore(STORES.SESSION_PROFILES, 'readonly', store => store.get(String(userId)));
  return item?.profile || null;
};

export const clearSessionProfiles = async () => {
  await withStore(STORES.SESSION_PROFILES, 'readwrite', store => store.clear());
};

export const cacheDoctorDirectory = async (doctors) => {
  await withStore(STORES.APP_CACHE, 'readwrite', store =>
    store.put({ key: 'doctor_directory', value: doctors, updatedAt: Date.now() })
  );
};

export const getCachedDoctorDirectory = async () => {
  const item = await withStore(STORES.APP_CACHE, 'readonly', store => store.get('doctor_directory'));
  return Array.isArray(item?.value) ? item.value : [];
};

export const cacheDoctorDashboardSummary = async (district, village, summary) => {
  await withStore(STORES.APP_CACHE, 'readwrite', store =>
    store.put({ key: `dashboard_${district}_${village}`, value: summary, updatedAt: Date.now() })
  );
};

export const getOfflineDoctorDashboardSummary = async (district, village, doctorProfileId) => {
  const cached = await withStore(STORES.APP_CACHE, 'readonly', store =>
    store.get(`dashboard_${district}_${village}`)
  );
  if (cached?.value) return { ...cached.value, fromOfflineCache: true };

  const allRecords = await getAllRecords();
  const patients = allRecords
    .map(r => r.patient)
    .filter(p =>
      p &&
      (!doctorProfileId || String(p.assignedDoctorId || '') === String(doctorProfileId)) &&
      String(p.village || '').toLowerCase() === String(village || '').toLowerCase()
    );

  return {
    currentVillage: village,
    currentDistrict: district,
    totalPatientsInVillage: patients.length,
    priorityQueue: {
      critical: patients.filter(p => p.riskTier === 'Critical'),
      high: patients.filter(p => p.riskTier === 'High'),
      moderate: patients.filter(p => p.riskTier === 'Moderate'),
      routine: patients.filter(p => p.riskTier === 'Routine')
    },
    overdueFollowups: [],
    fromOfflineCache: true
  };
};