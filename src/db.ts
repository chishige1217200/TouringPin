import Dexie, { type Table } from 'dexie';
import type { TouringRoute } from './types';

class TouringPinDB extends Dexie {
  routes!: Table<TouringRoute, string>;

  constructor() {
    super('TouringPinDB');
    this.version(1).stores({
      routes: 'id, updatedAt, title',
    });
  }
}

export const db = new TouringPinDB();

export async function listRoutes(): Promise<TouringRoute[]> {
  return db.routes.orderBy('updatedAt').reverse().toArray();
}

export async function saveRoute(route: TouringRoute): Promise<void> {
  await db.routes.put({ ...route, updatedAt: Date.now() });
}

export async function deleteRoute(id: string): Promise<void> {
  await db.routes.delete(id);
}
