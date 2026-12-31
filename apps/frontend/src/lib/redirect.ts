/**
 * Page à retrouver après la connexion. Uniquement un chemin interne :
 * « //site » ou « /\site » mèneraient hors de l'application.
 */
export function safeRedirect(target: string | null): string {
  return target && /^\/(?![/\\])/.test(target) ? target : "/";
}
