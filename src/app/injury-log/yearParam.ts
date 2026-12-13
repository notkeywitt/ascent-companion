/** The ?year= of an injury log page, or this year. */
export async function yearParam(searchParams: Promise<{ year?: string }>): Promise<number> {
  const asked = Number((await searchParams).year);
  return Number.isInteger(asked) && asked > 2000 ? asked : new Date().getFullYear();
}
