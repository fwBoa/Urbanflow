/** Une invitation fermée une fois ne revient pas à la visite suivante. */
export function wasDismissed(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

export function rememberDismissed(key: string): void {
  try {
    localStorage.setItem(key, "1");
  } catch {
    // Stockage indisponible : la fermeture vaut pour cette visite.
  }
}
