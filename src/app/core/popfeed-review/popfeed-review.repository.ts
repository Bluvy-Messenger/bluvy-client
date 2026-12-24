import { Injectable, inject } from '@angular/core';
import { ApiClientService } from '../infrastructure/api-client.service';
import { LinkPreviewService } from '../link-preview/link-preview.service';
import { toPopfeedReviewView } from './popfeed-review.mapper';
import type { PopfeedReviewUrlMatch } from './popfeed-review-url.util';
import type { PopfeedReview, PopfeedReviewView } from './popfeed-review.types';

const REVIEW_COLLECTION = 'social.popfeed.feed.review';

interface RawProfile {
  did: string;
  handle: string;
  displayName?: string;
  avatar?: string;
}

@Injectable({ providedIn: 'root' })
export class PopfeedReviewRepository {
  private apiClient = inject(ApiClientService);
  private previews  = inject(LinkPreviewService);

  // Session-lifetime dedup cache, mirroring BskyPostRepository/LinkPreviewService.
  private cache = new Map<string, Promise<PopfeedReviewView | null>>();

  getReview(match: PopfeedReviewUrlMatch): Promise<PopfeedReviewView | null> {
    const key = `${match.did}/${match.rkey}`;
    let cached = this.cache.get(key);
    if (!cached) {
      cached = this.fetchReview(match);
      this.cache.set(key, cached);
    }
    return cached;
  }

  private async fetchReview(match: PopfeedReviewUrlMatch): Promise<PopfeedReviewView | null> {
    try {
      const uri = `at://${match.did}/${REVIEW_COLLECTION}/${match.rkey}`;
      const { review } = await this.apiClient.post<{ review: PopfeedReview | null }>('/v1/reviews', { uri });
      if (!review) return null;

      const profileUrl = `https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(match.did)}`;
      const [profile, poster] = await Promise.all([
        this.apiClient.get<RawProfile>(profileUrl, { skipAuth: true }).catch(() => ({ did: match.did, handle: match.did })),
        review.imageUrl ? this.previews.getImageObjectUrl(review.imageUrl) : null,
      ]);

      return toPopfeedReviewView(review, profile, poster);
    } catch {
      return null;
    }
  }
}
