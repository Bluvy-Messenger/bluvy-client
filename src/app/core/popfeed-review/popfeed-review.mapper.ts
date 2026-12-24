import type { PopfeedReview, PopfeedReviewView } from './popfeed-review.types';

interface RawProfile {
  did: string;
  handle: string;
  displayName?: string;
  avatar?: string;
}

// at://<did>/app.bsky.feed.post/<rkey> as a bsky.app web URL, for BskyPostCardComponent.
function toCrossPostUrl(post: string | null): string | null {
  const [, did, rkey] = /^at:\/\/([^/]+)\/app\.bsky\.feed\.post\/([^/]+)$/.exec(post ?? '') ?? [];
  return did ? `https://bsky.app/profile/${did}/post/${rkey}` : null;
}

export function toPopfeedReviewView(review: PopfeedReview, author: RawProfile, posterUrl: string | null): PopfeedReviewView {
  return {
    author: { did: author.did, handle: author.handle, displayName: author.displayName ?? null, avatarUrl: author.avatar ?? null },
    title: review.title ?? '',
    text: review.text ?? '',
    rating: review.rating,
    genres: review.genres,
    posterUrl,
    containsSpoilers: review.hasSpoilers,
    isRevisit: review.isRevisit,
    crossPostUrl: toCrossPostUrl(review.post),
  };
}
