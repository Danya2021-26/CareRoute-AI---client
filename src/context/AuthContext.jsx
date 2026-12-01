import React, { createContext, useContext, useState, useEffect } from 'react';
import {
  clearSessionProfiles,
  getSessionProfile,
  saveSessionProfile
} from '../services/patientRecords';
import { getCombinedSyncStatus, syncAllPending } from '../services/chatSync';

const AuthContext = createContext(null);

const META_STORAGE_KEY = 'careroute_meta';

// Store only non-sensitive session metadata in localStorage.
// Sensitive medical/clinical profiles are stored exclusively in IndexedDB ("CareRoute").
const saveNonSensitiveMeta = (user) => {
  try {
    // Ensure legacy plain-text medical profile keys are never left in localStorage
    localStorage.removeItem('careroute_profile');
    localStorage.removeItem('careroute_user');
    if (user) {
      localStorage.setItem(
        META_STORAGE_KEY,
        JSON.stringify({
          id: user.id || user._id,
          role: user.role,
          name: user.name,
          doctorId: user.doctorId || undefined
        })
      );
    } else {
      localStorage.removeItem(META_STORAGE_KEY);
    }
  } catch (err) {
    console.error('Failed to update session metadata:', err);
  }
};

const readNonSensitiveMeta = () => {
  try {
    const raw = localStorage.getItem(META_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (err) {
    return null;
  }
};

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [token, setToken] = useState(localStorage.getItem('careroute_token') || null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchMe = async () => {
      if (!token) {
        setLoading(false);
        return;
      }

      const cachedMeta = readNonSensitiveMeta();
      const cachedUserId = cachedMeta?.id;

      try {
        if (!navigator.onLine) {
          throw new TypeError('Offline');
        }
        const res = await fetch('/api/auth/me', {
          headers: {
            Authorization: `Bearer ${token}`
          }
        });
        if (res.ok) {
          const data = await res.json();
          setUser(data.user);
          setProfile(data.profile);
          saveNonSensitiveMeta(data.user);
          await saveSessionProfile(data.user?._id || data.user?.id, data.profile);
        } else if (res.status === 401 || res.status === 403) {
          localStorage.removeItem('careroute_token');
          saveNonSensitiveMeta(null);
          await clearSessionProfiles().catch(() => {});
          setToken(null);
          setUser(null);
          setProfile(null);
        } else {
          throw new Error('Server unavailable');
        }
      } catch (err) {
        // Offline or transient error: restore non-sensitive user meta + IndexedDB profile
        if (cachedMeta) {
          setUser(cachedMeta);
        }
        if (cachedUserId) {
          const cachedProfile = await getSessionProfile(cachedUserId).catch(() => null);
          if (cachedProfile) setProfile(cachedProfile);
        }
      } finally {
        setLoading(false);
      }
    };

    fetchMe();
  }, [token]);

  useEffect(() => {
    if (!token) return undefined;
    const synchronizeAll = async (force = false) => {
      if (!navigator.onLine) return;
      try {
        const status = await getCombinedSyncStatus(token);
        if (status.pendingCount > 0 && (force || !status.isSyncing)) {
          await syncAllPending(token);
        }
      } catch (err) {
        console.error('Synchronization failed:', err);
      }
    };
    const synchronizeWhenVisible = () => {
      if (document.visibilityState === 'visible') synchronizeAll(true);
    };
    const retryInterval = window.setInterval(() => synchronizeAll(false), 15000);
    const synchronizeOnReconnect = () => synchronizeAll(true);

    window.addEventListener('online', synchronizeOnReconnect);
    window.addEventListener('focus', synchronizeOnReconnect);
    document.addEventListener('visibilitychange', synchronizeWhenVisible);
    if (navigator.onLine) synchronizeAll(true);

    return () => {
      window.clearInterval(retryInterval);
      window.removeEventListener('online', synchronizeOnReconnect);
      window.removeEventListener('focus', synchronizeOnReconnect);
      document.removeEventListener('visibilitychange', synchronizeWhenVisible);
    };
  }, [token]);

  const login = async (identifier, password, expectedRole = null) => {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier, password, expectedRole })
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Failed to authenticate.');
    }

    localStorage.setItem('careroute_token', data.token);
    setToken(data.token);
    setUser(data.user);
    setProfile(data.profile);
    saveNonSensitiveMeta(data.user);
    await saveSessionProfile(data.user?.id || data.user?._id, data.profile);
    return data;
  };

  const registerDoctor = async (formData) => {
    const isFormDataObj = formData instanceof FormData;
    const res = await fetch('/api/auth/register/doctor', {
      method: 'POST',
      headers: isFormDataObj ? {} : { 'Content-Type': 'application/json' },
      body: isFormDataObj ? formData : JSON.stringify(formData)
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Doctor registration failed.');
    }

    localStorage.setItem('careroute_token', data.token);
    setToken(data.token);
    setUser(data.user);
    setProfile(data.doctorProfile);
    saveNonSensitiveMeta(data.user);
    await saveSessionProfile(data.user?.id || data.user?._id, data.doctorProfile);
    return data;
  };

  const registerPatientAccount = async (formData) => {
    const res = await fetch('/api/auth/register/patient-account', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(formData)
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Patient registration failed.');
    }

    localStorage.setItem('careroute_token', data.token);
    setToken(data.token);
    setUser(data.user);
    setProfile(data.profile);
    saveNonSensitiveMeta(data.user);
    await saveSessionProfile(data.user?.id || data.user?._id, data.profile);
    return data;
  };

  const logout = () => {
    localStorage.removeItem('careroute_token');
    saveNonSensitiveMeta(null);
    clearSessionProfiles().catch(() => {});
    setToken(null);
    setUser(null);
    setProfile(null);
  };

  const toggleDoctorVerification = async (newStatus) => {
    if (!token) return;
    try {
      const res = await fetch('/api/auth/doctor/verify-toggle', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ status: newStatus })
      });
      if (res.ok) {
        const data = await res.json();
        setProfile(data.doctorProfile);
        await saveSessionProfile(user?.id || user?._id, data.doctorProfile);
      }
    } catch (err) {
      console.error('Failed to toggle verification:', err);
    }
  };

  const isVerifiedDoctor = user?.role === 'doctor' && (profile?.isVerified === true || profile?.verificationStatus === 'verified');

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        token,
        loading,
        login,
        registerDoctor,
        registerPatientAccount,
        logout,
        toggleDoctorVerification,
        isVerifiedDoctor,
        refreshProfile: async () => {
          if (!token || !navigator.onLine) return;
          const res = await fetch('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } });
          if (res.ok) {
            const data = await res.json();
            setUser(data.user);
            setProfile(data.profile);
            saveNonSensitiveMeta(data.user);
            await saveSessionProfile(data.user?._id || data.user?.id, data.profile);
          }
        }
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
