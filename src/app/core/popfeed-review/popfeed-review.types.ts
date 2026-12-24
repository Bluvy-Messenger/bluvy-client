import type { BskyPostAuthor } from '../bsky-post/bsky-post.types';

/** Answer of POST /v1/reviews. */
export interface PopfeedReview {
  title: string | null;
  text: string | null;
  rating: number | null;
  genres: string[];
  hasSpoilers: boolean;
  isRevisit: boolean;
  /** On our server, which asks for the picture itself. */
  imageUrl: string | null;
  /** AT-URI of the same review on Bluesky. */
  post: string | null;
}

export interface PopfeedReviewView {
  author: BskyPostAuthor;
  title: string;
  text: string;
  rating: number | null;
  genres: string[];
  posterUrl: string | null;
  containsSpoilers: boolean;
  isRevisit: boolean;
  /** Reconstructed https://bsky.app/profile/<did>/post/<rkey> from the record's crossPosts.bluesky AT-URI -- null if absent/unrecognized. */
  crossPostUrl: string | null;
}
