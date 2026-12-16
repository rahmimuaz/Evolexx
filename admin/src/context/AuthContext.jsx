import React, { createContext, useState, useEffect, useContext, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';

const AuthContext = createContext(null);

const DEFAULT_CAPABILITIES = Object.freeze({
  requireVerifiedBankTransferPayment: false,
  extendedFulfillmentEnabled: false,
  partialRefundsSupported: false,
});

const normalizeCapabilities = (raw) => ({
  requireVerifiedBankTransferPayment: Boolean(raw?.requireVerifiedBankTransferPayment),
  extendedFulfillmentEnabled: Boolean(raw?.extendedFulfillmentEnabled),
  partialRefundsSupported: Boolean(raw?.partialRefundsSupported),
});

export const AuthProvider = ({ children }) => {
  const [adminUser, setAdminUser] = useState(null);
  const [token, setToken] = useState(null);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [fulfillmentCapabilities, setFulfillmentCapabilities] = useState(DEFAULT_CAPABILITIES);
  const navigate = useNavigate();

  // Define the API base URL from environment variables
  const API_BASE_URL = process.env.REACT_APP_API_BASE_URL;

  const refreshFulfillmentCapabilities = useCallback(async (sessionToken = token || 'admin-session') => {
    if (!sessionToken) return DEFAULT_CAPABILITIES;
    try {
      const response = await fetch(`${API_BASE_URL}/api/admin/fulfillment-config`, {
        credentials: 'include',
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${sessionToken}`,
          'Content-Type': 'application/json',
        },
      });
      if (!response.ok) return DEFAULT_CAPABILITIES;
      const caps = normalizeCapabilities(await response.json());
      setFulfillmentCapabilities(caps);
      return caps;
    } catch {
      return DEFAULT_CAPABILITIES;
    }
  }, [API_BASE_URL, token]);

  // Check if token exists and is valid on app startup
  useEffect(() => {
    const checkAuthStatus = async () => {
      localStorage.removeItem('authToken');
      const storedToken = 'admin-session';

      if (storedToken) {
        try {
          // Verify token with backend using the environment variable
          const response = await fetch(`${API_BASE_URL}/api/admin/verify-token`, {
            credentials: 'include',
            method: 'GET',
            headers: {
              'Authorization': `Bearer ${storedToken}`,
              'Content-Type': 'application/json',
            },
          });

          if (response.ok) {
            const data = await response.json();
            setAdminUser(data.user);
            setFulfillmentCapabilities(normalizeCapabilities(data.fulfillmentCapabilities));
            setToken(storedToken);
            setIsAuthenticated(true);
          } else {
            // Token is invalid, remove it
            localStorage.removeItem('authToken');
            setFulfillmentCapabilities(DEFAULT_CAPABILITIES);
            setToken(null);
            setIsAuthenticated(false);
          }
        } catch (error) {
          localStorage.removeItem('authToken');
          setFulfillmentCapabilities(DEFAULT_CAPABILITIES);
          setToken(null);
          setIsAuthenticated(false);
        }
      } else {
        setIsAuthenticated(false);
      }

      setIsLoading(false);
    };

    checkAuthStatus();
  }, [API_BASE_URL]); // Add API_BASE_URL to the dependency array

  useEffect(() => {
    setIsAuthenticated(!!token);
    if (token) {
      localStorage.setItem('authToken', token);
    } else {
      localStorage.removeItem('authToken');
    }
  }, [token]);

  const login = (newToken, user) => {
    setAdminUser(user);
    setToken(newToken);
    refreshFulfillmentCapabilities(newToken);
  };

  const logout = async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/admin/logout`, { method: 'POST', credentials: 'include' });
      if (!response.ok) throw new Error('Logout failed.');
    } catch { alert('Could not log out. Please try again.'); return; }
    setAdminUser(null);
    setFulfillmentCapabilities(DEFAULT_CAPABILITIES);
    setToken(null);
    navigate('/login');
  };

  const contextValue = {
    adminUser,
    token,
    isAuthenticated,
    isLoading,
    fulfillmentCapabilities,
    refreshFulfillmentCapabilities,
    login,
    logout,
  };

  if (isLoading) {
    return (
      <div className="loading-container" style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div className="loading-spinner"></div>
        <p className="loading-text" style={{ marginLeft: '1rem' }}>Loading...</p>
      </div>
    );
  }

  return (
    <AuthContext.Provider value={contextValue}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  return useContext(AuthContext);
};