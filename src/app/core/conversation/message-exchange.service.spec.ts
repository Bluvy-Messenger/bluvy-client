import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { AccountIdentityService } from '../identity/account-identity.service';
import { MlsCoordinatorBase } from '../mls/coordinator/mls-coordinator.base';
import { PeerMessageRecoveryService } from '../mls/recovery/peer-message-recovery.service';
import { SyncService } from '../sync/sync.service';
import { ConversationsService } from './conversations.service';
import type { CachedMessage, ConversationListItem, MessageItem } from './conversation.types';
import { MessageCacheService } from './message-cache.service';
import { MessageExchangeService } from './message-exchange.service';
import { OutboxRepository, type OutboxEntry } from './outbox.repository';

const ME = 'did:plc:me', PEER = 'did:plc:peer';
const conversation = { id: 'conv', type: 'direct', participant: { did: PEER } } as ConversationListItem;
const written = { id: 'message', plaintext: 'hello', createdAt: 1 };
const received = (over: Partial<MessageItem> = {}) =>
  ({ id: 'message', conversationId: 'conv', senderDid: PEER, senderDeviceId: 'theirs', createdAt: 2, ciphertext: 'sealed', ...over }) as MessageItem;

describe('MessageExchangeService', () => {
  let exchange: MessageExchangeService;
  let cached: Map<string, CachedMessage>;
  let waiting: Map<string, OutboxEntry>;
  const coordinator = jasmine.createSpyObj('MlsCoordinatorBase', ['ensureGroupReady', 'syncMembers', 'encryptMessage', 'decryptMessage']);
  const convSvc     = jasmine.createSpyObj('ConversationsService', ['sendMessage', 'getConversationById']);
  const recovery    = jasmine.createSpyObj('PeerMessageRecoveryService', ['requestResend']);
  const identity    = jasmine.createSpyObj('AccountIdentityService', ['checkPeer', 'require']);
  const syncSvc     = jasmine.createSpyObj('SyncService', ['enqueue']);

  beforeEach(() => {
    cached  = new Map();
    waiting = new Map();
    for (const spies of [coordinator, convSvc, recovery, identity, syncSvc]) {
      for (const spy of Object.values(spies) as jasmine.Spy[]) spy.calls.reset();
    }
    identity.checkPeer.and.resolveTo();
    identity.require.and.returnValue({ approveMembers: () => Promise.resolve() });
    coordinator.ensureGroupReady.and.resolveTo();
    coordinator.encryptMessage.and.resolveTo('sealed');
    coordinator.decryptMessage.and.resolveTo({ state: 'plaintext', plaintext: 'hi', authorSignature: 'signed' });
    convSvc.sendMessage.and.returnValue(of({ createdAt: 5 }));
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { currentUser: () => ({ did: ME }), currentDevice: () => ({ id: 'mine' }) } },
        { provide: AccountIdentityService, useValue: identity },
        { provide: MlsCoordinatorBase, useValue: coordinator },
        { provide: PeerMessageRecoveryService, useValue: recovery },
        { provide: SyncService, useValue: syncSvc },
        { provide: ConversationsService, useValue: convSvc },
        { provide: MessageCacheService, useValue: {
          initialize: () => Promise.resolve(),
          getById: (id: string) => Promise.resolve(cached.get(id) ?? null),
          store: (message: CachedMessage) => Promise.resolve(void cached.set(message.id, message)),
        } },
        { provide: OutboxRepository, useValue: {
          initialize: () => Promise.resolve(),
          add: (entry: OutboxEntry) => Promise.resolve(void waiting.set(entry.localId, entry)),
          remove: (id: string) => Promise.resolve(void waiting.delete(id)),
          getByConversation: () => Promise.resolve([...waiting.values()]),
        } },
      ],
    });
    exchange = TestBed.inject(MessageExchangeService);
  });

  it('keeps a message until the server has it, then sends it with the same id', async () => {
    convSvc.sendMessage.and.returnValue(throwError(() => new Error('offline')));
    await expectAsync(exchange.send(conversation, written)).toBeRejected();
    expect([...waiting.keys()]).toEqual(['message']);

    convSvc.sendMessage.and.returnValue(of({ createdAt: 5 }));
    const sent = await exchange.send(conversation, written);
    expect(convSvc.sendMessage.calls.allArgs().map((args: unknown[]) => args[1])).toEqual(['message', 'message']);
    expect(sent).toEqual(jasmine.objectContaining({ plaintext: 'hello', isMine: true, createdAt: 5 }));
    expect(waiting.size).toBe(0);
  });

  it('sends nothing to a contact whose key is not accepted', async () => {
    identity.checkPeer.and.rejectWith(new Error('key changed'));
    await expectAsync(exchange.send(conversation, written)).toBeRejected();
    expect(coordinator.encryptMessage).not.toHaveBeenCalled();
    expect(convSvc.sendMessage).not.toHaveBeenCalled();
  });

  it('sends nothing to a group that someone who left may still read', async () => {
    coordinator.syncMembers.and.rejectWith(new Error('commit refused'));
    await expectAsync(exchange.send({ ...conversation, type: 'group', members: [{ did: ME }] } as ConversationListItem, written)).toBeRejected();
    expect(coordinator.encryptMessage).not.toHaveBeenCalled();
    expect([...waiting.keys()]).toEqual(['message']);
  });

  it('refuses a known message presented in another conversation', async () => {
    await exchange.receive(received());
    expect(await exchange.receive(received({ conversationId: 'other' }))).toBeNull();
    expect(coordinator.decryptMessage).toHaveBeenCalledTimes(1);
    expect(cached.get('message')?.conversationId).toBe('conv');
  });

  it('decrypts a message once, however many ask for it', async () => {
    const both = await Promise.all([exchange.receive(received()), exchange.receive(received())]);
    expect(coordinator.decryptMessage).toHaveBeenCalledTimes(1);
    expect(both.map(message => message?.plaintext)).toEqual(['hi', 'hi']);
    expect(syncSvc.enqueue).toHaveBeenCalledOnceWith(jasmine.objectContaining({ authorSignature: 'signed' }));
  });

  it('finds its own message again when the answer to the sending was lost', async () => {
    waiting.set('message', { localId: 'message', conversationId: 'conv', plaintext: 'hello', createdAt: 1 } as OutboxEntry);
    const message = await exchange.receive(received({ senderDid: ME, senderDeviceId: 'mine' }));
    expect(message?.plaintext).toBe('hello');
    expect(coordinator.decryptMessage).not.toHaveBeenCalled();
    expect(waiting.size).toBe(0);
  });

  it('asks for a message it cannot read, and keeps nothing while the group is not ready', async () => {
    coordinator.decryptMessage.and.resolveTo({ state: 'pending_decrypt' });
    expect(await exchange.receive(received())).toBeNull();
    expect(cached.size).toBe(0);

    coordinator.decryptMessage.and.resolveTo({ state: 'undecryptable' });
    expect((await exchange.receive(received()))?.undecryptable).toBeTrue();
    expect(recovery.requestResend).toHaveBeenCalledOnceWith('conv', 'message');
  });
});
