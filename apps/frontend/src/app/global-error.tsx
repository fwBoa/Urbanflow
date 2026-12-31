"use client";

/**
 * Dernier rempart, quand la mise en page elle-même échoue : ni feuille de
 * style ni composant de l'app, seulement de quoi repartir.
 */
export default function GlobalError() {
  return (
    <html lang="fr">
      <body
        style={{
          minHeight: "100dvh",
          margin: 0,
          padding: "72px 20px",
          boxSizing: "border-box",
          background: "Canvas",
          color: "CanvasText",
          colorScheme: "light dark",
          fontFamily: "system-ui, sans-serif",
        }}
      >
        <main style={{ maxWidth: 480, margin: "0 auto" }}>
          <h1 style={{ fontSize: 27, lineHeight: 1.2, letterSpacing: "-0.02em", margin: "0 0 8px" }}>
            UrbanFlow s&apos;est interrompu
          </h1>
          <p style={{ margin: "0 0 28px", opacity: 0.75, lineHeight: 1.5 }}>
            Le problème vient de l&apos;application, pas de vous.
          </p>
          <button
            type="button"
            onClick={() => window.location.assign("/")}
            style={{
              width: "100%",
              minHeight: 54,
              border: 0,
              borderRadius: 15,
              background: "#1A5A73",
              color: "#FFFFFF",
              font: "600 16px system-ui, sans-serif",
            }}
          >
            Relancer l&apos;application
          </button>
        </main>
      </body>
    </html>
  );
}
