import { Injectable, inject, signal } from '@angular/core';
import { AtprotoRepoService } from '../auth/atproto-repo.service';
import { BadgeVisibilityCacheRepository } from './badge-visibility-cache.repository';
import {
  BADGE_VISIBILITY_OPTIONS,
  DEFAULT_BADGE_VISIBILITY,
  type BadgeVisibility,
} from './badge-visibility.types';

function normalize(value: string | undefined): BadgeVisibility {
  return (BADGE_VISIBILITY_OPTIONS as string[]).includes(value ?? '')
    ? (value as BadgeVisibility)
    : DEFAULT_BADGE_VISIBILITY;
}

@Injectable({ providedIn: 'root' })
export class BadgeVisibilityService {
  private repo  = inject(AtprotoRepoService);
  private cache = inject(BadgeVisibilityCacheRepository);

  readonly showButtonTo = signal<BadgeVisibility>(DEFAULT_BADGE_VISIBILITY);
  readonly saving = signal(false);

  /** Fast, local-only load -- must never block on network. */
  async bootstrap(did: string): Promise<void> {
    const cached = await this.cache.getCached(did);
    if (cached) this.showButtonTo.set(cached);
  }

  /** Background refresh from the user's PDS -- fire-and-forget from callers. */
  async refreshFromPds(did: string): Promise<void> {
    const settings = await this.repo.getSettings().catch(() => null);
    if (!settings) return; // PDS unreachable -- keep local value

    const value = normalize(settings.showButtonTo);
    this.showButtonTo.set(value);
    await this.cache.setCached(did, value);
  }

  async setShowButtonTo(value: BadgeVisibility, did: string): Promise<void> {
    const previous = this.showButtonTo();
    this.showButtonTo.set(value); // instant UI feedback
    this.saving.set(true);
    try {
      await this.repo.changeSettings({ showButtonTo: value });
      await this.cache.setCached(did, value);
    } catch {
      this.showButtonTo.set(previous);
    } finally {
      this.saving.set(false);
    }
  }
}
