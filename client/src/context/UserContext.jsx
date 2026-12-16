import React, { createContext, useState, useContext, useEffect, useRef } from 'react';
import axios from '../utils/api.js';
import { toast } from 'react-toastify';
import { metaPixel } from '../analytics';
import { clearCheckoutAttempt, clearMismatchedCheckoutAttempt } from '../utils/checkoutAttempt';

const UserContext = createContext();
export const useUser = () => useContext(UserContext);

const API_BASE_URL = process.env.REACT_APP_API_BASE_URL;

function applyAccountMarketingConsent(userData) {
  if (userData?.marketingConsent?.status !== 'denied') return;
  const localPref = metaPixel.checkoutPreference();
  const deniedAt = userData.marketingConsent.updatedAt
    ? new Date(userData.marketingConsent.updatedAt).getTime()
    : NaN;
  if (
    localPref?.status === 'granted'
    && typeof localPref.updatedAt === 'number'
    && Number.isFinite(deniedAt)
    && localPref.updatedAt > deniedAt
  ) {
    return;
  }
  if (localPref?.status !== 'denied') {
    metaPixel.consent('denied', { reload: false });
  }
}

export const UserProvider = ({ children }) => {
  const sessionRevision = useRef(0);
  const hadAuthenticatedUserRef = useRef(false);
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    localStorage.removeItem('userInfo'); // Discard legacy bearer credentials.
    const revision = sessionRevision.current;
    axios.get(`${API_BASE_URL}/api/users/me`)
      .then(({ data }) => {
        if (revision === sessionRevision.current) {
          hadAuthenticatedUserRef.current = true;
          if (typeof window !== 'undefined' && data?._id) {
            clearMismatchedCheckoutAttempt(window.sessionStorage, data._id);
          }
          applyAccountMarketingConsent(data);
          setUser(data);
        }
      })
      .catch(() => { if (revision === sessionRevision.current) { hadAuthenticatedUserRef.current = false; setUser(null); } })
      .finally(() => setLoading(false));
  }, []);

  // Set up axios interceptor to handle session expiration (401 Unauthorized)
  useEffect(() => {
    const interceptor = axios.interceptors.response.use(
      (response) => response,
      (error) => {
        // 401 = session expired, invalid token, or not authorized
        if (error.response?.status === 401 && !error.config?.url?.endsWith('/api/users/me')) {
          const hadUser = hadAuthenticatedUserRef.current;
          hadAuthenticatedUserRef.current = false;
          // Clear user data
          localStorage.removeItem('userInfo');
          setUser(null);

          // Only show alert if user was logged in (avoids duplicate toasts on login failure)
          if (hadUser) {
            toast.error('Session expired. Please log in again.', {
              autoClose: 5000,
            });
          }
        }
        return Promise.reject(error);
      }
    );

    return () => axios.interceptors.response.eject(interceptor);
  }, []);

  const login = async (email, password) => {
    try {
      const { data } = await axios.post(
        `${API_BASE_URL}/api/users/login`,
        { email, password },
        { headers: { 'Content-Type': 'application/json' } }
      );
      if (data.requiresVerification) return data;
      localStorage.setItem('userInfo', JSON.stringify(data));
      sessionRevision.current += 1;
      hadAuthenticatedUserRef.current = true;
      if (typeof window !== 'undefined' && data?._id) {
        clearMismatchedCheckoutAttempt(window.sessionStorage, data._id);
      }
      applyAccountMarketingConsent(data);
      setUser(data);
      toast.success('Login successful!');
      return data;
    } catch (error) {
      toast.error(error.response?.data?.message || 'Login failed');
      throw error;
    }
  };

  const register = async (name, email, password) => {
    try {
      const { data } = await axios.post(
        `${API_BASE_URL}/api/users`,
        { name, email, password },
        { headers: { 'Content-Type': 'application/json' } }
      );
      if (data.requiresVerification) return data;
      localStorage.setItem('userInfo', JSON.stringify(data));
      sessionRevision.current += 1;
      hadAuthenticatedUserRef.current = true;
      if (typeof window !== 'undefined' && data?._id) {
        clearMismatchedCheckoutAttempt(window.sessionStorage, data._id);
      }
      applyAccountMarketingConsent(data);
      setUser(data);
      toast.success('Registration successful!');
      return data;
    } catch (error) {
      toast.error(error.response?.data?.message || 'Registration failed');
      throw error;
    }
  };

  const logout = async (silent = false) => {
    try { await axios.post(`${API_BASE_URL}/api/users/logout`); }
    catch { toast.error('Could not log out. Please try again.'); return false; }
    localStorage.removeItem('userInfo');
    if (typeof window !== 'undefined') clearCheckoutAttempt(window.sessionStorage);
    sessionRevision.current += 1;
    hadAuthenticatedUserRef.current = false;
    setUser(null);
    if (!silent) {
    toast.success('Logged out successfully');
    }
  };

  const getAuthToken = () => {
    return user?.token;
  };

  // New function to update user state and localStorage (used for Google login)
  const setUserState = (userData) => {
    localStorage.setItem('userInfo', JSON.stringify(userData));
    sessionRevision.current += 1;
    hadAuthenticatedUserRef.current = Boolean(userData);
    if (typeof window !== 'undefined') {
      if (userData?._id) clearMismatchedCheckoutAttempt(window.sessionStorage, userData._id);
      else clearCheckoutAttempt(window.sessionStorage);
    }
    applyAccountMarketingConsent(userData);
    setUser(userData);
  };

  const verifyEmail = async (email, challengeId, code) => {
    const { data } = await axios.post(`${API_BASE_URL}/api/users/verify-email`, { email, challengeId, code });
    setUserState(data);
    return data;
  };

  return (
    <UserContext.Provider value={{ user, loading, login, register, verifyEmail, logout, getAuthToken, setUser: setUserState }}>
      {children}
    </UserContext.Provider>
  );
};
