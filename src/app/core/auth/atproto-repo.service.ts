import { Injectable, inject } from '@angular/core';
import { ApiClientService } from '../infrastructure/api-client.service';
import { AtprotoRepository } from './atproto.repository';
import type { EmbedProviderId } from '../embed/embed-provider.types';
import type { BadgeVisibility } from '../badge/badge-visibility.types';

export interface AccountSettings {
  theme: {
    mode?:       string;
    palette?:    string;
    darkStyle?:  string;
    accent?:     string;
    fontFamily?: string;
    fontSize?:   string;
  };
  locale:       string | null;
  embeds:       Record<EmbedProviderId, boolean>;
  showButtonTo: BadgeVisibility;
}

/** What the account keeps on its own PDS, and its actions on Bluesky. The server does them: the app has no access of its own. */
@Injectable({ providedIn: 'root' })
export class AtprotoRepoService {
  private readonly api        = inject(ApiClientService);
  private readonly identities = inject(AtprotoRepository);

  async getSettings(): Promise<AccountSettings> {
    return this.api.get<AccountSettings>('/v1/settings');
  }

  /** Only what is given changes. */
  async changeSettings(settings: Partial<Omit<AccountSettings, 'embeds'>> & { embeds?: Partial<AccountSettings['embeds']> }): Promise<void> {
    await this.api.patch('/v1/settings', settings);
  }

  /** The keys of this account's like and repost of a post. */
  async getMine(uri: string): Promise<{ like: string | null; repost: string | null }> {
    return this.api.post('/v1/posts/mine', { uri });
  }

  async addToPost(kind: 'like' | 'repost', uri: string, cid: string): Promise<string> {
    return (await this.api.post<{ key: string }>(`/v1/posts/${kind}`, { uri, cid })).key;
  }

  async removeFromPost(kind: 'like' | 'repost', key: string): Promise<void> {
    await this.api.delete(`/v1/posts/${kind}/${encodeURIComponent(key)}`);
  }

  async quotePost(text: string, quoted: { uri: string; cid: string }): Promise<void> {
    // Only now: this package is heavy, and nothing else uses it while the app runs.
    const { RichText } = await import('@atproto/api');
    const richText = new RichText({ text });
    richText.detectFacetsWithoutResolution();
    const facets = [];
    for (const { index, features } of richText.facets ?? []) {
      const known = [];
      for (const feature of features as Array<{ $type: string; did?: string }>) {
        if (feature.$type !== 'app.bsky.richtext.facet#mention') {
          known.push(feature);
          continue;
        }
        // Still a username here. One that nobody has stays plain text.
        const did = await this.identities.resolveHandleToDid(feature.did!).catch(() => null);
        if (did) known.push({ ...feature, did });
      }
      if (known.length > 0) facets.push({ index: { byteStart: index.byteStart, byteEnd: index.byteEnd }, features: known });
    }
    await this.api.post('/v1/posts/quote', { uri: quoted.uri, cid: quoted.cid, text: richText.text, facets });
  }
}
