/**
 * Couleur de la barre d'état du téléphone.
 *
 * Elle suit le thème choisi dans l'application, qui peut différer de celui du
 * système, ou une couleur imposée par un écran (la ligne empruntée).
 */
export function setStatusBarColor(color?: string): void {
  const dark = document.documentElement.classList.contains("dark");
  const value = color ?? (dark ? "#0D162A" : "#FFFFFF");
  document
    .querySelectorAll('meta[name="theme-color"]')
    .forEach((meta) => meta.setAttribute("content", value));
}
