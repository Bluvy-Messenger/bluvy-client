import { TestBed } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { AccountIdentityService } from '../identity/account-identity.service';
import { SocketService } from '../infrastructure/socket.service';
import { MlsCoordinatorBase } from '../mls/coordinator/mls-coordinator.base';
import { ConversationChangesService } from './conversation-changes.service';
import { ConversationRepository } from './conversation.repository';
import type { ConversationListItem } from './conversation.types';
import { MessageExchangeService } from './message-exchange.service';
import { OutboxRepository } from './outbox.repository';

const ME = 'did:plc:me', BOB = 'did:plc:bob', EVE = 'did:plc:eve';
const group = { id: 'group', type: 'group', members: [{ did: ME }, { did: BOB }] } as ConversationListItem;

describe('ConversationChangesService', () => {
  let changes: ConversationChangesService;
  let done: string[];
  let removed: string[];
  let unsent: string[];
  const repo     = jasmine.createSpyObj('ConversationRepository', ['deleteConversation', 'getCleared', 'addMember', 'removeMember']);
  const exchange = jasmine.createSpyObj('MessageExchangeService', ['followMembers', 'forget']);
  const events   = { conversationLeft$: new Subject<any>(), conversationCleared$: new Subject<any>(), connect$: new Subject<void>() };
  const step     = <T>(name: string, result: T) => (...args: unknown[]) => { done.push([name, ...args.filter(arg => typeof arg !== 'object')].join(' ')); return result; };

  beforeEach(() => {
    done = []; removed = []; unsent = ['draft'];
    repo.deleteConversation.and.callFake(step('delete', of({ cleared: { conv: 5, older: 3 } })));
    repo.getCleared.and.returnValue(of({ cleared: { conv: 5 } }));
    repo.addMember.and.callFake(step('add', of({ ...group, members: [...group.members!, { did: EVE }] })));
    repo.removeMember.and.callFake(step('remove', of(undefined)));
    exchange.followMembers.and.callFake(step('follow', Promise.resolve()));
    exchange.forget.and.callFake(step('forget', Promise.resolve(true)));
    TestBed.configureTestingModule({ providers: [
      { provide: ConversationRepository, useValue: repo },
      { provide: MessageExchangeService, useValue: exchange },
      { provide: SocketService, useValue: events },
      { provide: AuthService, useValue: { currentUser: () => ({ did: ME }), currentDevice: () => ({ id: 'mine' }) } },
      { provide: AccountIdentityService, useValue: { require: () => ({ approveMembers: (id: string, dids: string[]) => step('approve', Promise.resolve())(id, ...dids) }) } },
      { provide: MlsCoordinatorBase, useValue: { forgetGroup: (id: string) => step('forgetGroup', Promise.resolve())(id) } },
      { provide: OutboxRepository, useValue: {
        initialize: () => Promise.resolve(),
        getByConversation: () => Promise.resolve(unsent.map(localId => ({ localId }))),
        remove: (id: string) => { unsent = unsent.filter(other => other !== id); return Promise.resolve(); },
      } },
    ] });
    changes = TestBed.inject(ConversationChangesService);
    changes.removed$.subscribe(id => removed.push(id));
  });

  it('deletes nothing here when the server did not', async () => {
    repo.deleteConversation.and.returnValue(throwError(() => new Error('offline')));
    await expectAsync(changes.delete('conv')).toBeRejected();
    expect([done, removed, unsent]).toEqual([[], [], ['draft']]);
  });

  it('deletes the messages of those it was recreated from too, and what was not sent', async () => {
    await changes.delete('conv');
    expect(done).toEqual(['delete conv', 'forget conv 5', 'forget older 3']);
    expect(removed).toEqual(['conv', 'older']);
    expect(unsent).toEqual([]);
  });

  it('approves only the person chosen, once the server has added them', async () => {
    const updated = await changes.addMember(group, EVE);
    expect(done).toEqual(['follow', `add group ${EVE}`, `approve group ${EVE}`, 'follow']);
    expect(updated.members!.length).toBe(3);

    done = [];
    repo.addMember.and.returnValue(throwError(() => new Error('blocked')));
    await expectAsync(changes.addMember(group, EVE)).toBeRejected();
    expect(done).toEqual(['follow']);
  });

  it('keeps a removal the server accepted, even if the encrypted group cannot follow yet', async () => {
    exchange.followMembers.and.rejectWith(new Error('offline'));
    const { members } = await changes.removeMember(group, BOB);
    expect(members!.map(({ did }) => did)).toEqual([ME]);
  });

  it('leaves with its keys and its messages', async () => {
    await changes.leave('group');
    expect(done.slice(0, 2)).toEqual([`remove group ${ME}`, 'forgetGroup group']);
    expect(done[2]).toMatch(/^forget group \d+$/);
    expect(unsent).toEqual([]);
  });

  it('follows what happened elsewhere, also while it was away', async () => {
    changes.start();
    events.conversationLeft$.next({ conversationId: 'group' });
    events.conversationCleared$.next({ cleared: { conv: 5 } });
    expect(removed).toEqual(['group', 'conv']);
    await new Promise(resolve => setTimeout(resolve));
    done = []; removed = [];
    events.connect$.next();
    await new Promise(resolve => setTimeout(resolve));
    expect(done).toEqual(['forget conv 5']);
    expect(removed).toEqual([]); // a newer message may have brought it back
  });
});
