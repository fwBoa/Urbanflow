/**
 * Colonne `decimal` lue comme un nombre. PostgreSQL les renvoie en texte :
 * l'API donnait « "48.829900" » là où l'application attend 48.8299.
 */
export const columnNumber = {
  to: (value?: number | null) => value,
  from: (value: string | null) => (value === null ? null : Number(value)),
};
