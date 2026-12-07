import { Injectable } from '@angular/core';
import { db } from '../database/manga-db';
import { UserTab } from '../models/usertab';

@Injectable({ providedIn: 'root' })
export class UserTabsRepository {
  constructor() { }

  async put(ut: UserTab) {
    return db.userTabs.put(ut);
  }

  async updateByTabId(id: number){
    const existing = await db.userTabs.where('tabId').equals(id).first();
    if (!existing) return null;

    const tab = await db.tabs.get(id);
    if (!tab) return null;

    // keep the open-tab identity and position; only follow the manga name
    const updated = { ...existing, name: tab.name };
    await db.userTabs.put(updated);
    return updated;
  }

  async get(tabId: number) {
    return db.userTabs.where('tabId').equals(tabId).first();
  }

  async getAll() {
    return db.userTabs.toArray();
  }

  async delete(tabId: number) {
    return db.userTabs.where('tabId').equals(tabId).delete();
  }
}