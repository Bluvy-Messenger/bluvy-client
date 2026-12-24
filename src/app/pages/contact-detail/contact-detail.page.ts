import { Component, inject } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom, type Observable } from 'rxjs';
import { IonContent, IonIcon, IonModal, ToastController } from '@ionic/angular/standalone';
import { AvatarComponent } from '../../components/ui/avatar/avatar.component';
import { ContactsService } from '../../core/contact/contacts.service';
import type { Contact, BlueskyProfile } from '../../core/contact/contact.types';
import { ConversationsService } from '../../core/conversation/conversations.service';
import type { ConversationListItem } from '../../core/conversation/conversation.types';
import { AuthService } from '../../core/auth/auth.service';
import { AccountIdentityService } from '../../core/identity/account-identity.service';
import { MlsCoordinatorBase } from '../../core/mls/coordinator/mls-coordinator.base';
import { MessageCacheService } from '../../core/conversation/message-cache.service';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';


import { ROUTES } from '../../core/routes';
import { environment } from '../../../environments/environment';
import { Capacitor } from '@capacitor/core';
import { Share } from '@capacitor/share';
import { Browser } from '@capacitor/browser';
import { addIcons } from 'ionicons';
import {
  close, chatbubbleEllipsesOutline, linkOutline, shareSocialOutline,
  volumeMuteOutline, volumeHighOutline, trashOutline, banOutline, documentTextOutline,
  paperPlaneOutline, chatbubbleOutline, shieldCheckmarkOutline, fingerPrintOutline
} from 'ionicons/icons';

@Component({
  selector: 'app-contact-detail',
  templateUrl: './contact-detail.page.html',
  styleUrls: ['./contact-detail.page.scss'],
  imports: [IonContent, IonIcon, IonModal, AvatarComponent, TranslatePipe],
})
export class ContactDetailPage {
  private route           = inject(ActivatedRoute);
  private router          = inject(Router);
  private contactsSvc     = inject(ContactsService);
  private convSvc         = inject(ConversationsService);
  private authSvc         = inject(AuthService);
  private identitySvc     = inject(AccountIdentityService);
  private coordinator     = inject(MlsCoordinatorBase);
  private messageCacheSvc = inject(MessageCacheService);
  private toastCtrl       = inject(ToastController);
  private i18n            = inject(TranslateService);

  protected readonly environment = environment;

  did: string = '';
  contact: Contact | null = null;
  blueskyProfile: BlueskyProfile | null = null;
  loading = false;
  openingConv = false;
  inviting = false;
  error = '';

  bio = '';
  /** Null until this device has met the contact's key. */
  safetyNumber: string | null = null;
  conversation: ConversationListItem | null = null;
  sharedLinks: string[] = [];

  isInviteModalOpen = false;
  directInviteUrl = '';
  personalInviteUrl = '';
  qrCodeUrl = '';

  constructor() {
    addIcons({
      close, chatbubbleEllipsesOutline, linkOutline, shareSocialOutline,
      volumeMuteOutline, volumeHighOutline, trashOutline, banOutline, documentTextOutline,
      paperPlaneOutline, chatbubbleOutline, shieldCheckmarkOutline, fingerPrintOutline
    });
  }

  async ionViewWillEnter(): Promise<void> {
    const routeParams = this.route.snapshot.paramMap;
    this.did = routeParams.get('did') || '';
    if (this.did) {
      this.safetyNumber = await this.identitySvc.safetyNumber(this.did);
      await this.loadContact();
    }
  }

  async loadContact(): Promise<void> {
    const userDid = this.authSvc.currentUser()?.did;
    if (!userDid) return;

    this.loading = true;
    this.error = '';

    try {
      const result = await this.contactsSvc.sync(userDid);
      this.contact = result.bluvyContacts.find(c => c.did === this.did) || null;
      if (!this.contact) {
        this.blueskyProfile = result.blueskyContacts.find(c => c.did === this.did) || null;
      }
      await this.loadAdditionalData();
    } catch {
      this.error = this.i18n.instant('contact_detail.error_load');
    } finally {
      this.loading = false;
    }
  }

  goBack(): void {
    void this.router.navigate([ROUTES.contacts]);
  }

  async openMessage(): Promise<void> {
    if (!this.contact) return;
    this.openingConv = true;
    this.error = '';
    try {
      const conv = await firstValueFrom(this.convSvc.createOrGetDm(this.contact.did));
      const user = this.authSvc.currentUser();
      const device = this.authSvc.currentDevice();
      if (user && device) {
        void this.coordinator.prepareConversation(user, device, this.contact.did)
          .catch(err => console.warn('[ContactDetail] prepareConversation (pre-warm) failed:', err));
      }
      void this.router.navigate([ROUTES.conversation(conv.id)]);
    } catch {
      this.error = this.i18n.instant('contact_detail.error_start_conversation');
    } finally {
      this.openingConv = false;
    }
  }

  async invite(): Promise<void> {
    if (!this.blueskyProfile) return;
    
    const userDid = this.authSvc.currentUser()?.did || '';

    // Always messenger.bluvy.app, even in dev: these links are shared/scanned by other
    // people's devices and clients, which have no notion of "this dev server".

    // Direct invite containing only the inviter's DID (so others can start a conversation)
    this.directInviteUrl = `https://messenger.bluvy.app/message#${userDid}`;

    // Personal invite linking both user DIDs together
    this.personalInviteUrl = `https://messenger.bluvy.app/message#${userDid}+${this.did}`;

    this.qrCodeUrl = `https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=${encodeURIComponent(this.directInviteUrl)}`;
    
    this.isInviteModalOpen = true;
  }

  async shareViaBlueskyDm(): Promise<void> {
    const text = this.i18n.instant('contact_detail.invite_message', { url: this.personalInviteUrl });

    try {
      await navigator.clipboard.writeText(text);
      const toast = await this.toastCtrl.create({
        message: this.i18n.instant('contact_detail.invite_copied'),
        duration: 3000,
        position: 'bottom',
        color: 'success'
      });
      await toast.present();
    } catch {
      // Ignored
    }

    const bskyUrl = 'https://bsky.app/messages';
    if (Capacitor.isNativePlatform()) {
      await Browser.open({ url: bskyUrl, presentationStyle: 'popover' });
    } else {
      window.open(bskyUrl, '_blank', 'noopener,noreferrer');
    }
    this.isInviteModalOpen = false;
  }

  async copyDirectLink(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.directInviteUrl);
      const toast = await this.toastCtrl.create({
        message: this.i18n.instant('contact_detail.link_copied'),
        duration: 3000,
        position: 'bottom',
        color: 'success'
      });
      await toast.present();
    } catch {
      // Ignored
    }
    this.isInviteModalOpen = false;
  }

  async shareQrCode(): Promise<void> {
    try {
      if (Capacitor.isNativePlatform()) {
        await Share.share({
          title: this.i18n.instant('contact_detail.qr_title'),
          text: this.i18n.instant('contact_detail.qr_text'),
          url: this.directInviteUrl,
          dialogTitle: this.i18n.instant('contact_detail.qr_share_dialog')
        });
      } else if (typeof navigator.share === 'function') {
        await navigator.share({
          title: this.i18n.instant('contact_detail.qr_title'),
          text: this.i18n.instant('contact_detail.qr_text'),
          url: this.directInviteUrl
        });
      } else {
        window.open(this.qrCodeUrl, '_blank', 'noopener,noreferrer');
      }
    } catch {
      // Ignored
    }
  }

  async loadAdditionalData(): Promise<void> {
    this.bio = '';
    this.sharedLinks = [];
    this.conversation = null;

    try {
      const res = await fetch(`https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(this.did)}`);
      if (res.ok) {
        const data = await res.json();
        this.bio = data.description || '';
      }
    } catch (e) {
      console.warn('Failed to fetch profile description:', e);
    }

    if (!this.contact) {
      return;
    }

    try {
      const page = await firstValueFrom(this.convSvc.getConversations(undefined, 100));
      const existing = page.data.find(c => c.type === 'dm' && c.participant.did === this.did);
      if (existing) {
        this.conversation = existing;
        const user = this.authSvc.currentUser();
        const device = this.authSvc.currentDevice();
        if (user && device) {
          await this.messageCacheSvc.initialize(user.did, device.id);
          const cacheResult = await this.messageCacheSvc.getMessages(existing.id, 500, true);
          const linkRegex = /https?:\/\/[^\s$.?#].[^\s]*/gi;
          const links: string[] = [];
          for (const msg of cacheResult.messages) {
            const matches = msg.plaintext.match(linkRegex);
            if (matches) {
              links.push(...matches);
            }
          }
          this.sharedLinks = [...new Set(links)];
        }
      }
    } catch (e) {
      console.warn('Failed to load conversation details on profile:', e);
    }
  }

  getMlsActive(): boolean {
    return !!this.conversation && this.coordinator.isConversationReady(this.conversation.id);
  }

  isMuted(): boolean {
    return this.conversation?.muted ?? false;
  }

  async toggleMute(): Promise<void> {
    if (!this.conversation) return;
    const muted = !this.isMuted();
    await this.change({ muted }, this.convSvc.muteConversation(this.conversation.id, muted));
  }

  async clearLocalHistoryPrompt(): Promise<void> {
    if (!this.conversation) return;
    const confirmClear = confirm(this.i18n.instant('contact_detail.confirm_clear_history') || this.i18n.instant('conversation.confirm_clear_history'));
    if (!confirmClear) return;

    const user = this.authSvc.currentUser();
    const device = this.authSvc.currentDevice();
    if (!user || !device) return;

    await this.messageCacheSvc.clearConversation(this.conversation.id);
    this.sharedLinks = [];
    const toast = await this.toastCtrl.create({
      message: 'Historique local effacé avec succès.',
      duration: 3000,
      color: 'success',
      position: 'bottom'
    });
    await toast.present();
  }

  isBlocked(): boolean {
    return this.conversation?.blocked ?? false;
  }

  async blockContact(): Promise<void> {
    const blocked = !this.isBlocked();
    if (blocked && !confirm(this.i18n.instant('contact_detail.confirm_block', { name: this.contact?.displayName || this.contact?.handle }))) return;
    await this.change({ blocked }, this.convSvc.blockContact(this.did, blocked));
  }

  private async change(changed: Partial<ConversationListItem>, request: Observable<void>): Promise<void> {
    try {
      await firstValueFrom(request);
      if (this.conversation) this.conversation = { ...this.conversation, ...changed };
    } catch (err) {
      console.error('[ContactDetail] change refused:', err);
      const toast = await this.toastCtrl.create({ message: this.i18n.instant('conversation.change_failed'), duration: 4000, position: 'bottom', color: 'danger' });
      await toast.present();
    }
  }
}
