import type { ConversationParticipant } from '../conversation/conversation.types';
export interface MessageNewPayload {
  id:             string;
  conversationId: string;
  senderDeviceId: string;
  senderDid:      string;
  ciphertext:     string;
  createdAt:      number;
}

export interface WelcomeNewPayload {
  id:             string;
  conversationId: string | null;
  welcome:        string;
  createdAt:      number;
}

export interface DeviceNewPayload {
  deviceId:        string;
  deviceName:      string;
  platform:        string;
  // 'new': first-time device pairing (key-packages.routes.ts).
  // 'lost_state': nudge to re-provision a device that consumed a Welcome
  // before but has no local MLS state now (claimInitiatorSlot's lost-state
  // branch, see Phase 8b / AUDIT_02 Root Cause #3). Optional for backward
  // compatibility with an older backend that doesn't send it yet.
  reason?:         'new' | 'lost_state';
  // Only present for reason: 'lost_state'. Informational/logging only — the
  // client still sweeps all conversations, since local state loss is not
  // generally scoped to a single conversation.
  conversationId?: string;
}

export interface MlsCommitPayload {
  conversationId: string;
  commit:         string;
  epoch:          number;
}

export type PresenceStatus = 'online' | 'offline';

export interface PresenceSnapshotPayload {
  statuses: { did: string; status: PresenceStatus }[];
}

export interface PresenceUpdatePayload {
  did:    string;
  status: PresenceStatus;
}

export interface TypingStartPayload { conversationId: string; senderDid: string; }
export interface TypingStopPayload  { conversationId: string; senderDid: string; }

export interface ConversationNewPayload {
  id:                   string;
  type:                 string;
  createdAt:            number;
  lastMessageAt:        number | null;
  lastMessageId:        string | null;
  lastMessageSenderDid: string | null;
  unreadCount:          number;
  name?:                string | null;
  members?:             ConversationParticipant[];
  participant: {
    did:         string;
    handle:      string;
    displayName: string | null;
    avatarUrl:   string | null;
  };
}

export interface ConversationUpdatedPayload {
  id:                   string;
  type:                 string;
  name?:                string | null;
  avatarUrl?:           string | null;
  ownerDid?:            string | null;
  archived?:            boolean;
  muted?:               boolean;
  blocked?:             boolean;
  memberCount?:         number;
  createdAt:            number;
  lastMessageAt:        number | null;
  lastMessageId:        string | null;
  lastMessageSenderDid: string | null;
  unreadCount:          number;
  participant?: {
    did:         string;
    handle:      string;
    displayName: string | null;
    avatarUrl:   string | null;
  };
  members?: Array<{
    did:         string;
    handle:      string;
    displayName: string | null;
    avatarUrl:   string | null;
  }>;
}

/** This account left a group, or was removed from it. */
export interface ConversationLeftPayload { conversationId: string; }

/** By conversation id, until when this account deleted its messages. */
export interface ConversationClearedPayload { cleared: Record<string, number>; }

// Emitted to every member's currently-connected devices when a conversation
// is recreated (Root Cause #3 fallback — see AUDIT_02/04/05, Phase 9).
export interface ConversationSupersededPayload {
  oldConversationId: string;
  newConversationId: string;
}

export interface ReceiptUpdatePayload {
  conversationId:    string;
  lastReadMessageId: string;
  readerDid:         string;
}

export interface ReceiptDeliveredPayload {
  conversationId: string;
  messageId:      string;
  deliveredTo:    string;
}

export interface MlsRefillKeyPackagesPayload {
  count: number;
}

export interface DeviceRevokedPayload {
  deviceId: string;
}

export interface MbkRotatedPayload {
  keyGeneration: number;
}

export interface MessageResendRequestPayload {
  conversationId:      string;
  messageId:          string;
  requestedByDid:      string;
  requestedByDeviceId: string | null;
}

export interface MessageResentPayload {
  conversationId: string;
  messageId:      string;
  ciphertext:     string;
}

