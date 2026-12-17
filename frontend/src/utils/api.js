const BASE = (import.meta.env.VITE_API_URL || '') + '/api'
export const UPLOADS_BASE = import.meta.env.VITE_API_URL || ''

export function imgUrl(path) {
  if (!path) return null
  if (path.startsWith('http')) return path
  return UPLOADS_BASE + path
}

export function getAdminToken() {
  try {
    const token = localStorage.getItem('adminToken')
    return token && token !== 'undefined' && token !== 'null' ? token : null
  } catch {
    return null
  }
}

export function clearAdminToken() {
  try { localStorage.removeItem('adminToken') } catch {}
}

async function handleResponse(res, requestToken = null) {
  if (!res.ok) {
    if (res.status === 401 && requestToken && getAdminToken() === requestToken) {
      clearAdminToken()
      window.location.replace('/admin/login')
    }
    const err = await res.json().catch(() => ({ detail: 'Request failed' }))
    const message = typeof err.detail === 'string' ? err.detail : 'Request failed'
    throw new Error(message)
  }
  return res.json()
}

function adminRequest(path, method, data) {
  const token = getAdminToken()
  if (!token) {
    window.location.replace('/admin/login')
    return Promise.reject(new Error('Please sign in again'))
  }
  return fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  }).then(res => handleResponse(res, token))
}

export const api = {
  get: (path) => fetch(BASE + path).then(res => handleResponse(res)),
  post: (path, data) =>
    fetch(BASE + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }).then(res => handleResponse(res)),
  adminGet: (path) => adminRequest(path, 'GET'),
  adminPost: (path, data) => adminRequest(path, 'POST', data),
  adminPut: (path, data) => adminRequest(path, 'PUT', data),
  adminDelete: (path) => adminRequest(path, 'DELETE'),
}
