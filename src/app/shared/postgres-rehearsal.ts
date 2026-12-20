import { HttpClient, HttpParams } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
interface Page<T> {
  records: T[];
  nextCursor: string | null;
}

export function rehearsalCompany(document: Document): string {
  const id = document.querySelector('meta[name="ecogrand-company"]')?.getAttribute('content');
  if (!id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    throw new Error('A valid PostgreSQL company is required.');
  }
  return id;
}

export async function rehearsalPages<T>(http: HttpClient, url: string): Promise<T[]> {
  const records: T[] = [];
  let cursor: string | null = null;
  const seen = new Set<string>();
  do {
    const params = cursor ? new HttpParams().set('after', cursor) : new HttpParams();
    const page: Page<T> = await firstValueFrom(http.get<Page<T>>(url, { params }));
    records.push(...page.records);
    cursor = page.nextCursor;
    if (cursor && seen.has(cursor)) throw new Error('Repeated page cursor.');
    if (cursor) seen.add(cursor);
  } while (cursor);
  return records;
}
