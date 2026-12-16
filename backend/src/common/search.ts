/**
 * Prisma traduce `contains` a LIKE/ILIKE '%valor%' sin escapar los comodines,
 * así que buscar "%" o "_" coincidía con todo. Se escapan con la barra
 * invertida, el carácter de escape por defecto de LIKE en PostgreSQL.
 */
export function likeSafe(term: string): string {
  return term.replace(/[\\%_]/g, (char) => `\\${char}`);
}
