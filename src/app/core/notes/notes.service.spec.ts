import { TestBed } from '@angular/core/testing';
import { NotesService } from './notes.service';
import { NotesRepository } from './notes.repository';
import { NotesLocalStoreService } from './notes-local-store.service';
import { SecureLocalStorageService } from '../secure-local-storage/secure-local-storage.service';
import { derivePersonalNotesKey, encryptNotePayload } from './notes.crypto';
import type { NoteItem } from './notes.types';

describe('NotesService', () => {
  let service: NotesService;
  let repoSpy: jasmine.SpyObj<NotesRepository>;
  let localStoreSpy: jasmine.SpyObj<NotesLocalStoreService>;
  let secureStorageSpy: jasmine.SpyObj<SecureLocalStorageService>;

  const mockMbkBytes = new Uint8Array(32).fill(7);

  beforeEach(() => {
    repoSpy = jasmine.createSpyObj('NotesRepository', [
      'createRecord',
      'putRecord',
      'deleteRecord',
      'getRecord',
      'listRecords',
    ]);
    localStoreSpy = jasmine.createSpyObj('NotesLocalStoreService', [
      'initialize',
      'close',
      'getAllNotes',
      'getNote',
      'saveNote',
      'saveMany',
      'deleteNote',
      'clearAll',
    ]);
    secureStorageSpy = jasmine.createSpyObj('SecureLocalStorageService', [
      'loadMbk',
      'storeMbk',
      'hasMbk',
      'clearMbk',
    ]);

    localStoreSpy.initialize.and.resolveTo();
    localStoreSpy.getAllNotes.and.resolveTo([]);
    localStoreSpy.saveNote.and.resolveTo();
    localStoreSpy.saveMany.and.resolveTo();
    localStoreSpy.deleteNote.and.resolveTo();
    localStoreSpy.clearAll.and.resolveTo();

    repoSpy.putRecord.and.resolveTo({ cid: 'bafytest' });
    repoSpy.deleteRecord.and.resolveTo();
    repoSpy.listRecords.and.resolveTo({ data: [], cursor: null });

    secureStorageSpy.loadMbk.and.resolveTo({
      bytes: new Uint8Array(mockMbkBytes),
      keyGeneration: 1,
    });

    TestBed.configureTestingModule({
      providers: [
        NotesService,
        { provide: NotesRepository, useValue: repoSpy },
        { provide: NotesLocalStoreService, useValue: localStoreSpy },
        { provide: SecureLocalStorageService, useValue: secureStorageSpy },
      ],
    });

    service = TestBed.inject(NotesService);
  });

  it('should initialize and load cached notes', async () => {
    const existing: NoteItem[] = [
      {
        id: 'note-1',
        text: 'Hello world',
        tags: [],
        pinned: false,
        keyGeneration: 1,
        createdAt: 1000,
        updatedAt: 1000,
        syncStatus: 'synced',
      },
    ];
    localStoreSpy.getAllNotes.and.resolveTo(existing);

    await service.initialize('did:plc:user123');

    expect(service.notes().length).toBe(1);
    expect(service.notes()[0]?.text).toBe('Hello world');
    expect(service.latestNote()?.id).toBe('note-1');
  });

  it('should send a new note and update reactive signals', async () => {
    await service.initialize('did:plc:user123');

    const sent = await service.sendNote('New memo for testing');

    expect(sent.text).toBe('New memo for testing');
    expect(service.notes().length).toBe(1);
    expect(localStoreSpy.saveNote).toHaveBeenCalled();
  });

  it('should reject empty note text', async () => {
    await service.initialize('did:plc:user123');

    await expectAsync(service.sendNote('   ')).toBeRejectedWithError('Note text cannot be empty');
  });

  it('should edit an existing note', async () => {
    await service.initialize('did:plc:user123');
    const sent = await service.sendNote('Initial note text');

    await service.editNote(sent.id, 'Updated note content');

    const updated = service.notes().find(n => n.id === sent.id);
    expect(updated?.text).toBe('Updated note content');
  });

  it('should delete a note and invoke PDS deletion', async () => {
    await service.initialize('did:plc:user123');
    const sent = await service.sendNote('To be deleted');

    await service.deleteNote(sent.id);
    await service.syncWithPds();

    expect(service.notes().find(n => n.id === sent.id)).toBeUndefined();
    expect(localStoreSpy.deleteNote).toHaveBeenCalledWith(sent.id);
    expect(repoSpy.deleteRecord).toHaveBeenCalledWith(sent.id);
  });

  it('should toggle pin status of a note', async () => {
    await service.initialize('did:plc:user123');
    const sent = await service.sendNote('Pinnable note');

    expect(sent.pinned).toBe(false);

    await service.togglePin(sent.id);
    expect(service.notes().find(n => n.id === sent.id)?.pinned).toBe(true);

    await service.togglePin(sent.id);
    expect(service.notes().find(n => n.id === sent.id)?.pinned).toBe(false);
  });

  // ── Synchronization ────────────────────────────────────────────────────────

  const DID = 'did:plc:user123';
  const kept = (over: Partial<NoteItem>): NoteItem =>
    ({ id: 'note', cid: 'v1', text: 'kept here', tags: [], pinned: false, keyGeneration: 1, createdAt: 1000, updatedAt: 1000, syncStatus: 'synced', ...over });
  /** The server holds this note, encrypted with the key made of bytes of this value. */
  const onServer = async (text: string, cid: string, updatedAt: number, keyByte = 7) => {
    const envelope = await encryptNotePayload(await derivePersonalNotesKey(new Uint8Array(32).fill(keyByte)), { text }, 1, new Date(1000).toISOString(), new Date(updatedAt).toISOString());
    repoSpy.listRecords.and.resolveTo({ data: [{ id: 'note', cid, value: { $type: 'app.bluvy.note', ...envelope } }], cursor: null });
  };
  const start = async (local: NoteItem[]) => {
    secureStorageSpy.loadMbk.and.callFake(() => Promise.resolve({ bytes: new Uint8Array(mockMbkBytes), keyGeneration: 1 }));
    localStoreSpy.getAllNotes.and.resolveTo(local);
    await service.initialize(DID);
    return service.syncWithPds();
  };

  it('sends again a note that could not be sent', async () => {
    repoSpy.putRecord.and.rejectWith(new Error('offline'));
    expect(await start([])).toBeTrue();
    const { id } = await service.sendNote('written offline');
    expect(await service.syncWithPds()).toBeFalse();
    expect(service.notes()[0]).toEqual(jasmine.objectContaining({ id, text: 'written offline', syncStatus: 'error' }));

    repoSpy.putRecord.and.resolveTo({ cid: 'v1' });
    expect(await service.syncWithPds()).toBeTrue();
    expect(service.notes()[0]).toEqual(jasmine.objectContaining({ id, cid: 'v1', syncStatus: 'synced' }));
  });

  it('encrypts again with the current key a note this device still has', async () => {
    await onServer('kept here', 'v1', 1000, 9);
    await start([kept({})]);
    expect(repoSpy.putRecord).toHaveBeenCalledOnceWith('note', jasmine.objectContaining({ updatedAt: new Date(1000).toISOString() }), 'v1');
    expect(service.notes()[0]).toEqual(jasmine.objectContaining({ text: 'kept here', syncStatus: 'synced' }));
  });

  it('does not overwrite an unreadable note changed on another device', async () => {
    await onServer('newer', 'v2', 5000, 9);
    await start([kept({})]);
    expect(repoSpy.putRecord).not.toHaveBeenCalled();
    expect(service.notes()[0]?.text).toBe('kept here');
  });

  it('keeps the latest of two changes, sent over the version the server has', async () => {
    await onServer('elsewhere', 'v2', 2000);
    await start([kept({ text: 'here', updatedAt: 3000, syncStatus: 'error' })]);
    expect(repoSpy.putRecord).toHaveBeenCalledOnceWith('note', jasmine.anything(), 'v2');

    await onServer('elsewhere', 'v3', 9000);
    await service.syncWithPds();
    expect(service.notes()[0]).toEqual(jasmine.objectContaining({ text: 'elsewhere', cid: 'v3' }));
  });

  it('forgets a note deleted elsewhere, and hides one until its deletion is received', async () => {
    await start([kept({})]);
    expect(service.notes()).toEqual([]);

    await onServer('to delete', 'v1', 1000);
    await service.syncWithPds();
    repoSpy.deleteRecord.and.rejectWith(new Error('offline'));
    await service.deleteNote('note');
    expect(await service.syncWithPds()).toBeFalse();
    expect(service.notes()).toEqual([]);
    repoSpy.deleteRecord.and.resolveTo();
    expect(await service.syncWithPds()).toBeTrue();
  });
});
