import { Component, input, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { IonIcon, IonModal, ActionSheetController } from '@ionic/angular/standalone';
import { AvatarComponent } from '../../ui/avatar/avatar.component';
import { BskyQuoteEmbedComponent } from '../bsky-quote-embed/bsky-quote-embed.component';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';


import { BskyPostRepository } from '../../../core/bsky-post/bsky-post.repository';
import { AtprotoRepoService } from '../../../core/auth/atproto-repo.service';
import { parseBskyPostUrl } from '../../../core/bsky-post/bsky-post-url.util';
import type { BskyPostView } from '../../../core/bsky-post/bsky-post.types';

@Component({
  selector: 'app-bsky-post-card',
  imports: [DatePipe, IonIcon, IonModal, AvatarComponent, BskyQuoteEmbedComponent, TranslatePipe],
  templateUrl: './bsky-post-card.component.html',
  styleUrls: ['./bsky-post-card.component.scss'],
  host: { '[class.bsky-post--mine]': 'isMine()' },
})
export class BskyPostCardComponent implements OnInit {
  readonly sourceUrl = input.required<string>();
  readonly isMine = input<boolean>(false);
  readonly compact = input<boolean>(false);

  private postRepo       = inject(BskyPostRepository);
  private atprotoSvc     = inject(AtprotoRepoService);
  private actionSheetCtrl = inject(ActionSheetController);
  private i18n            = inject(TranslateService);

  readonly state = signal<'loading' | 'loaded' | 'error'>('loading');
  readonly post  = signal<BskyPostView | null>(null);

  // Optimistic like/repost toggles
  readonly liked       = signal(false);
  readonly likeCount   = signal(0);
  readonly likeKey     = signal<string | null>(null);
  readonly likePending = signal(false);

  readonly reposted       = signal(false);
  readonly repostCount    = signal(0);
  readonly repostKey      = signal<string | null>(null);
  readonly repostPending  = signal(false);

  readonly composerOpen       = signal(false);
  readonly composerText       = signal('');
  readonly composerSubmitting = signal(false);
  readonly composerError      = signal<string | null>(null);

  readonly quoteCount = computed(() => this.post()?.quoteCount ?? 0);

  async ngOnInit(): Promise<void> {
    const match = parseBskyPostUrl(this.sourceUrl());
    if (!match) {
      this.state.set('error');
      return;
    }

    const post = await this.postRepo.getPost(match);
    if (!post) {
      this.state.set('error');
      return;
    }

    this.post.set(post);
    this.liked.set(!!post.viewerLikeKey);
    this.likeCount.set(post.likeCount);
    this.likeKey.set(post.viewerLikeKey);
    this.reposted.set(!!post.viewerRepostKey);
    this.repostCount.set(post.repostCount);
    this.repostKey.set(post.viewerRepostKey);
    this.state.set('loaded');
  }

  async toggleLike(): Promise<void> {
    const post = this.post();
    if (!post || this.likePending()) return;

    const wasLiked = this.liked();
    const prevKey = this.likeKey();

    this.liked.set(!wasLiked);
    this.likeCount.update(c => c + (wasLiked ? -1 : 1));
    this.likePending.set(true);

    try {
      if (wasLiked && prevKey) {
        await this.atprotoSvc.removeFromPost('like', prevKey);
        this.likeKey.set(null);
      } else if (!wasLiked) {
        const key = await this.atprotoSvc.addToPost('like', post.uri, post.cid);
        this.likeKey.set(key);
      }
    } catch {
      this.liked.set(wasLiked);
      this.likeCount.update(c => c + (wasLiked ? 1 : -1));
      this.likeKey.set(prevKey);
    } finally {
      this.likePending.set(false);
    }
  }

  async toggleRepost(): Promise<void> {
    const post = this.post();
    if (!post || this.repostPending()) return;

    const wasReposted = this.reposted();
    const prevKey = this.repostKey();

    this.reposted.set(!wasReposted);
    this.repostCount.update(c => c + (wasReposted ? -1 : 1));
    this.repostPending.set(true);

    try {
      if (wasReposted && prevKey) {
        await this.atprotoSvc.removeFromPost('repost', prevKey);
        this.repostKey.set(null);
      } else if (!wasReposted) {
        const key = await this.atprotoSvc.addToPost('repost', post.uri, post.cid);
        this.repostKey.set(key);
      }
    } catch {
      this.reposted.set(wasReposted);
      this.repostCount.update(c => c + (wasReposted ? 1 : -1));
      this.repostKey.set(prevKey);
    } finally {
      this.repostPending.set(false);
    }
  }

  async onQuoteButtonTap(): Promise<void> {
    const sheet = await this.actionSheetCtrl.create({
      buttons: [
        {
          text: this.i18n.instant(this.reposted() ? 'bskyPost.action.unrepost' : 'bskyPost.action.repost'),
          icon: this.reposted() ? 'repeat' : 'repeat-outline',
          handler: () => void this.toggleRepost(),
        },
        {
          text: this.i18n.instant('bskyPost.action.quote'),
          icon: 'chatbubble-ellipses-outline',
          handler: () => this.openComposer(),
        },
        {
          text: this.i18n.instant('common.cancel'),
          role: 'cancel',
        },
      ],
    });
    await sheet.present();
  }

  private openComposer(): void {
    this.composerOpen.set(true);
    this.composerError.set(null);
  }

  onComposerInput(event: Event): void {
    this.composerText.set((event.target as HTMLTextAreaElement).value);
  }

  cancelComposer(): void {
    this.composerOpen.set(false);
    this.composerText.set('');
    this.composerError.set(null);
  }

  async submitQuote(): Promise<void> {
    const post = this.post();
    if (!post || this.composerSubmitting()) return;

    this.composerSubmitting.set(true);
    this.composerError.set(null);
    try {
      await this.atprotoSvc.quotePost(this.composerText().trim(), { uri: post.uri, cid: post.cid });
      this.post.update(p => p && { ...p, quoteCount: p.quoteCount + 1 });
      this.composerOpen.set(false);
      this.composerText.set('');
    } catch {
      this.composerError.set('bskyPost.composer.error');
    } finally {
      this.composerSubmitting.set(false);
    }
  }

  openExternal(): void {
    window.open(this.sourceUrl(), '_blank', 'noopener,noreferrer');
  }
}
