import { Injectable, inject, signal } from '@angular/core';
import { Preferences } from '@capacitor/preferences';
import { AccountIdentity, TransientMlsError, safetyNumber } from '../mls/bluvy-crypto';
import { MlsCryptoContextService } from '../mls/mls-crypto-context.service';
import { ApiClientService } from '../infrastructure/api-client.service';
import type { ConversationListItem } from '../conversation/conversation.types';

/**
 * The key that proves which devices and messages belong to the signed-in
 * account, and what this device remembers of its contacts' keys. The secret
 * key comes from SyncService, which keeps it sealed with the backup key.
 */
@Injectable({ providedIn: 'root' })
export class AccountIdentityService {
  private readonly ctx       = inject(MlsCryptoContextService);
  private readonly apiClient = inject(ApiClientService);

  private did: string | null = null;

  /** Null until the passphrase was chosen or entered on this device. */
  readonly current = signal<AccountIdentity | null>(null);
  /** By DID, the key a contact now shows when it is not the one remembered. */
  readonly keyChanges = signal<Readonly<Record<string, string>>>({});
  /** By conversation id, the accounts the user has not accepted there. */
  readonly unapproved = signal<Readonly<Record<string, string[]>>>({});

  /** To call for each account opened, before its keys are read. */
  prepare(did: string | null): void {
    this.did = did;
    this.current.set(null);
    this.keyChanges.set({});
    this.unapproved.set({});
    this.ctx.useAccountIdentity(null);
  }

  open(secretKey: Uint8Array): void {
    const did = this.did;
    if (!did) throw new Error('No account is open');
    if (this.current()) return; // the backup key changed, not the account's
    const identity = new AccountIdentity(
      did,
      secretKey,
      this.values(did, 'contact-key'),
      async contact => (await this.apiClient.get<{ accountKey: string | null }>(`/v1/account-keys/${contact}`)).accountKey,
      this.approvedMembers(did),
    );
    identity.keyMismatch$.subscribe(({ did: contact, receivedKey }) => {
      if (this.current() === identity) this.keyChanges.update(all => ({ ...all, [contact]: receivedKey }));
    });
    identity.unexpectedMembers$.subscribe(({ conversationId, dids }) => {
      if (this.current() === identity) this.unapproved.update(all => ({ ...all, [conversationId]: dids }));
    });
    this.ctx.useAccountIdentity(identity);
    this.current.set(identity);
  }

  /** Contacts refuse this account's devices until they can read its key. */
  async publish(): Promise<void> {
    const identity = this.require();
    const published = this.values<string>(identity.did, 'published');
    const sending = this.apiClient.put('/v1/account-key', { accountKey: identity.accountKey })
      .then(() => published.set('key', identity.accountKey));
    // Already there: sent again in case the PDS lost it, without waiting.
    if (await published.get('key') === identity.accountKey) sending.catch(err => console.warn('[AccountIdentity] publish failed:', err));
    else await sending;
  }

  require(): AccountIdentity {
    const identity = this.current();
    if (!identity) throw new Error('The passphrase is needed first');
    return identity;
  }

  /** After the user checked with this contact. */
  async acceptKey(did: string): Promise<void> {
    await this.require().acceptAccountKey(did, this.keyChanges()[did]!);
    this.keyChanges.update(({ [did]: _, ...others }) => others);
  }

  async approveMembers(conversationId: string): Promise<void> {
    await this.require().approveMembers(conversationId, this.unapproved()[conversationId] ?? []);
    this.unapproved.update(({ [conversationId]: _, ...others }) => others);
  }

  /** A conversation stays with the same person: the server cannot put someone else in it later. */
  async checkPeer(conversationId: string, peer: string): Promise<void> {
    const peers = this.values<string>(this.require().did, 'peer');
    const known = await peers.get(conversationId);
    if (known === null) await peers.set(conversationId, peer);
    else if (known !== peer) throw new Error(`Conversation ${conversationId} is no longer with the same person`);
  }

  /** Null until this device has met the contact's key. */
  async safetyNumber(did: string): Promise<string | null> {
    const identity = this.current();
    const accountKey = await identity?.trustedKeyOf(did);
    return identity && accountKey ? safetyNumber({ did: identity.did, accountKey: identity.accountKey }, { did, accountKey }) : null;
  }

  async clear(did: string): Promise<void> {
    const { keys } = await Preferences.keys();
    await Promise.all(keys.filter(key => key.startsWith(prefix(did))).map(key => Preferences.remove({ key })));
  }

  /**
   * Asked before any group is joined. A conversation between two people never
   * holds anyone else, whoever the first group received contains.
   */
  private approvedMembers(did: string) {
    const kept = this.values<string[]>(did, 'members');
    return {
      set: kept.set,
      get: async (conversationId: string): Promise<string[] | null> => {
        const approved = await kept.get(conversationId);
        if (approved) return approved;
        const { type, participant } = await this.apiClient.get<ConversationListItem>(`/v1/conversations/${conversationId}`)
          .catch(err => { throw new TransientMlsError('IdentityUnavailable', `Members unknown: ${String(err)}`, conversationId); });
        const isDirect = type === 'dm';
        await this.checkPeer(conversationId, isDirect ? participant.did : 'group');
        if (!isDirect) return null;
        await kept.set(conversationId, [did, participant.did]);
        return [did, participant.did];
      },
    };
  }

  private values<T>(did: string, name: string): { get(key: string): Promise<T | null>; set(key: string, value: T): Promise<void> } {
    const path = `${prefix(did)}${name}.`;
    return {
      get: async key => {
        const { value } = await Preferences.get({ key: path + key });
        return value === null ? null : JSON.parse(value) as T;
      },
      set: (key, value) => Preferences.set({ key: path + key, value: JSON.stringify(value) }),
    };
  }
}

function prefix(did: string): string {
  return `identity.${did}.`;
}
