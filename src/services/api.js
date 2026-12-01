
// services/api.js
export const API_BASE_URL = import.meta.env.VITE_API_URL || 'https://careroute-ai-backend.onrender.com'; // Adjust based on your environment

/**
 * Centralized fetch wrapper
 * @param {string} endpoint - The API endpoint (e.g., '/patients')
 * @param {object} options - Fetch options
 * @param {string} token - Auth token
 */
export const request = async (endpoint, options = {}, token = null) => {
  const headers = {
    ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...options.headers,
  };

  const config = {
    ...options,
    headers,
  };

  // Prefix with base URL if it's an internal API call (starts with /)
  const url = endpoint.startsWith('http') ? endpoint : `${API_BASE_URL}${endpoint}`;

  const response = await fetch(url, config);
  
  // Handle 401 Unauthorized globally
  if (response.status === 401) {
    // Optional: Dispatch an event or redirect to login
    // window.dispatchEvent(new Event('auth-unauthorized'));
  }

  return response;
};

// Convenience methods for standard HTTP verbs
export const get = (endpoint, token, options = {}) => request(endpoint, { ...options, method: 'GET' }, token);
export const post = (endpoint, data, token, options = {}) => request(endpoint, { ...options, method: 'POST', body: JSON.stringify(data) }, token);
export const patch = (endpoint, data, token, options = {}) => request(endpoint, { ...options, method: 'PATCH', body: JSON.stringify(data) }, token);
export const del = (endpoint, token, options = {}) => request(endpoint, { ...options, method: 'DELETE' }, token);