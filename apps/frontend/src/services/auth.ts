import { apiService } from './api';

export interface AuthUser {
  id: string;
  email: string;
  displayName: string | null;
  avatar: string;
  preferredMode: string;
  accessibilityNeeds: boolean;
  notificationsEnabled: boolean;
  role: string;
}

export interface AuthResponse {
  user: AuthUser;
}

// ─── OWASP A07: JWT now stored in httpOnly cookie (no localStorage) ───
// Token is sent automatically by the browser with credentials: 'include'
// We keep a lightweight flag in sessionStorage to know if user is "logged in"
const AUTH_FLAG = 'urbanflow_authenticated';

export function isAuthenticated(): boolean {
  if (typeof window === 'undefined') return false;
  return sessionStorage.getItem(AUTH_FLAG) === 'true';
}

function setAuthFlag(): void {
  sessionStorage.setItem(AUTH_FLAG, 'true');
}

function clearAuthFlag(): void {
  sessionStorage.removeItem(AUTH_FLAG);
}

/**
 * Message à montrer. Seuls les refus métier sont écrits pour l'utilisateur ;
 * le reste (limite de débit, panne, validation) arrive en anglais technique.
 */
async function failure(res: Response, fallback: string): Promise<Error> {
  if (res.status === 429) return new Error('Trop d\'essais. Patientez une minute, puis réessayez.');
  if (res.status !== 401 && res.status !== 409) return new Error(fallback);
  const data = await res.json().catch(() => ({}));
  return new Error(typeof data.message === 'string' ? data.message : fallback);
}

// ─── Auth API calls (credentials: 'include' for cookie-based auth) ───

export async function register(email: string, password: string, displayName?: string): Promise<AuthResponse> {
  const res = await fetch(`${apiService.getBaseUrl()}/api/auth/register`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, displayName }),
  });

  if (!res.ok) {
    throw await failure(res, 'L\'inscription a échoué. Réessayez.');
  }

  const data: AuthResponse = await res.json();
  setAuthFlag();
  return data;
}

export async function login(email: string, password: string): Promise<AuthResponse> {
  const res = await fetch(`${apiService.getBaseUrl()}/api/auth/login`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });

  if (!res.ok) {
    throw await failure(res, 'La connexion a échoué. Réessayez.');
  }

  const data: AuthResponse = await res.json();
  setAuthFlag();
  return data;
}

export async function getProfile(): Promise<AuthUser> {
  const res = await fetch(`${apiService.getBaseUrl()}/api/auth/me`, {
    credentials: 'include',
  });

  if (!res.ok) {
    clearAuthFlag();
    throw new Error('Session expirée');
  }

  return res.json();
}

export async function updateProfile(updates: {
  displayName?: string;
  avatar?: string;
  preferredMode?: string;
  accessibilityNeeds?: boolean;
}): Promise<AuthUser> {
  const res = await fetch(`${apiService.getBaseUrl()}/api/auth/me`, {
    method: 'PUT',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(updates),
  });

  if (!res.ok) {
    throw new Error('Erreur lors de la mise à jour du profil');
  }

  return res.json();
}

export async function logout(): Promise<void> {
  // Call backend to clear httpOnly cookie
  await fetch(`${apiService.getBaseUrl()}/api/auth/logout`, {
    method: 'POST',
    credentials: 'include',
  }).catch(() => {});
  clearAuthFlag();
}

export async function changePassword(
  currentPassword: string,
  newPassword: string,
  confirmPassword: string,
): Promise<{ message: string }> {
  const res = await fetch(`${apiService.getBaseUrl()}/api/auth/password`, {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
  });

  if (!res.ok) throw await failure(res, 'Le changement a échoué. Réessayez.');
  return res.json();
}

export async function forgotPassword(email: string): Promise<{ message: string }> {
  const res = await fetch(`${apiService.getBaseUrl()}/api/auth/forgot-password`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });

  if (!res.ok) throw await failure(res, 'L\'envoi a échoué. Réessayez.');
  return res.json();
}

export async function resetPassword(
  token: string,
  newPassword: string,
  confirmPassword: string,
): Promise<{ message: string }> {
  const res = await fetch(`${apiService.getBaseUrl()}/api/auth/reset-password`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, newPassword, confirmPassword }),
  });

  if (!res.ok) throw await failure(res, 'Le changement a échoué. Réessayez.');
  return res.json();
}

/** Alertes sur les lignes suivies, réglées sur le compte. */
export async function setNotificationsPreference(enabled: boolean): Promise<void> {
  const res = await fetch(`${apiService.getBaseUrl()}/api/auth/notifications-preference`, {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }),
  });
  if (!res.ok) throw new Error('Le réglage n\'a pas été enregistré');
}

/** Copie de toutes les données du compte (droit à la portabilité). */
export async function exportMyData(): Promise<Blob> {
  const res = await fetch(`${apiService.getBaseUrl()}/api/auth/me/export`, {
    credentials: 'include',
  });
  if (!res.ok) throw new Error('Le téléchargement a échoué');
  return new Blob([JSON.stringify(await res.json(), null, 2)], { type: 'application/json' });
}

export async function deleteAccount(): Promise<void> {
  const res = await fetch(`${apiService.getBaseUrl()}/api/auth/me`, {
    method: 'DELETE',
    credentials: 'include',
  });
  if (!res.ok) throw new Error('La suppression a échoué');
}
