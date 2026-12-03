import axios from 'axios';

const api = axios.create({ withCredentials: true });
api.interceptors.request.use(config => {
  const base = process.env.REACT_APP_API_BASE_URL || window.location.origin;
  const target = new URL(config.url, base);
  if (target.origin === new URL(base).origin && target.pathname.startsWith('/api/')) {
    const token = localStorage.getItem('authToken');
    if (token) config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

export default api;
