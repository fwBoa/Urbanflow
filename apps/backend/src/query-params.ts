import { BadRequestException } from '@nestjs/common';

/**
 * Lecture des paramètres d'adresse. Une valeur illisible répond 400 : sans
 * cela, « lat=abc » devenait NaN et donnait une liste vide ou une erreur 500.
 */
export function numberParam(
  name: string,
  value: string | undefined,
  min: number,
  max: number,
): number {
  const number = Number(value);
  if (!value?.trim() || !(number >= min && number <= max)) {
    throw new BadRequestException(
      `"${name}" doit être compris entre ${min} et ${max}`,
    );
  }
  return number;
}

export const latitude = (name: string, value?: string): number =>
  numberParam(name, value, -90, 90);

export const longitude = (name: string, value?: string): number =>
  numberParam(name, value, -180, 180);

/** Nombre entier de résultats demandé, `max` au plus. */
export function limitParam(
  value: string | undefined,
  fallback: number,
  max = 100,
): number {
  if (!value) return fallback;
  return Math.min(max, Math.floor(numberParam('limit', value, 1, 1e6)));
}
