import { Injectable, inject } from '@angular/core';
import type { AppBskyFeedDefs } from '@atproto/api';
import { AtprotoRepoService } from '../auth/atproto-repo.service';
import { AtprotoRepository } from '../auth/atproto.repository';
import { ApiClientService } from '../infrastructure/api-client.service';
import { toBskyPostView } from './bsky-post.mapper';
import type { BskyPostUrlMatch } from './bsky-post-url.util';
import type { BskyPostView } from './bsky-post.types';

@Injectable({ providedIn: 'root' })
export class BskyPostRepository {
  private atprotoRepoSvc  = inject(AtprotoRepoService);
  private atprotoRepo     = inject(AtprotoRepository);
  private apiClient       = inject(ApiClientService);

  // Session-lifetime dedup cache, mirroring LinkPreviewService's pattern --
  // the same post link can appear across multiple messages/re-renders.
  private cache = new Map<string, Promise<BskyPostView | null>>();

  getPost(match: BskyPostUrlMatch): Promise<BskyPostView | null> {
    const key = `${match.handleOrDid}/${match.rkey}`;
    let cached = this.cache.get(key);
    if (!cached) {
      cached = this.fetchPost(match);
      this.cache.set(key, cached);
    }
    return cached;
  }

  private async fetchPost(match: BskyPostUrlMatch): Promise<BskyPostView | null> {
    // Always resolve to a DID before building the AT-URI -- a handle-authority
    // AT-URI relies on the receiving service resolving it on the fly, which
    // isn't reliable across every PDS/AppView combination (confirmed by a
    // real 401/failure using a handle-authority URI against a third-party PDS).
    let did = match.handleOrDid;
    if (!did.startsWith('did:')) {
      try {
        did = await this.atprotoRepo.resolveHandleToDid(match.handleOrDid);
      } catch {
        return null;
      }
    }
    const atUri = `at://${did}/app.bsky.feed.post/${match.rkey}`;

    const [post, mine] = await Promise.all([
      this.fetchViaPublicAppView(atUri),
      this.atprotoRepoSvc.getMine(atUri).catch(() => ({ like: null, repost: null })),
    ]);
    return post && { ...post, viewerLikeKey: mine.like, viewerRepostKey: mine.repost };
  }

  private async fetchViaPublicAppView(atUri: string): Promise<BskyPostView | null> {
    try {
      const url = `https://public.api.bsky.app/xrpc/app.bsky.feed.getPosts?uris=${encodeURIComponent(atUri)}`;
      const data = await this.apiClient.get<{ posts: AppBskyFeedDefs.PostView[] }>(url, { skipAuth: true });
      const raw = data.posts[0];
      return raw ? toBskyPostView(raw) : null;
    } catch {
      return null;
    }
  }

  clear(): void {
    this.cache.clear();
  }
}
