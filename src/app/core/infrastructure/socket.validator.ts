import type { ConversationNewPayload, ConversationUpdatedPayload, ConversationSupersededPayload, ConversationLeftPayload, ConversationClearedPayload, DeviceNewPayload, MessageNewPayload, MlsCommitPayload, PresenceSnapshotPayload, PresenceStatus, PresenceUpdatePayload, ReceiptDeliveredPayload, ReceiptUpdatePayload, TypingStartPayload, TypingStopPayload, WelcomeNewPayload, MlsRefillKeyPackagesPayload, DeviceRevokedPayload, MbkRotatedPayload, MessageResendRequestPayload, MessageResentPayload } from './socket.types';
import { isObject } from './validation.util';

export function validateMessageNewPayload(data: MessageNewPayload): MessageNewPayload {
  if (!isObject(data)) throw new Error('MessageNewPayload: expected object');
  if (typeof data['id'] !== 'string') throw new Error('MessageNewPayload.id: expected string');
  if (typeof data['conversationId'] !== 'string') throw new Error('MessageNewPayload.conversationId: expected string');
  if (typeof data['senderDeviceId'] !== 'string') throw new Error('MessageNewPayload.senderDeviceId: expected string');
  if (typeof data['senderDid'] !== 'string') throw new Error('MessageNewPayload.senderDid: expected string');
  if (typeof data['ciphertext'] !== 'string') throw new Error('MessageNewPayload.ciphertext: expected string');
  if (typeof data['createdAt'] !== 'number') throw new Error('MessageNewPayload.createdAt: expected number');
  return data;
}

export function validateWelcomeNewPayload(data: WelcomeNewPayload): WelcomeNewPayload {
  if (!isObject(data)) throw new Error('WelcomeNewPayload: expected object');
  if (typeof data['id'] !== 'string') throw new Error('WelcomeNewPayload.id: expected string');
  if (data['conversationId'] !== null && typeof data['conversationId'] !== 'string') {
    throw new Error('WelcomeNewPayload.conversationId: expected string or null');
  }
  if (typeof data['welcome'] !== 'string') throw new Error('WelcomeNewPayload.welcome: expected string');
  if (typeof data['createdAt'] !== 'number') throw new Error('WelcomeNewPayload.createdAt: expected number');
  return data;
}

export function validateDeviceNewPayload(data: DeviceNewPayload): DeviceNewPayload {
  if (!isObject(data)) throw new Error('DeviceNewPayload: expected object');
  if (typeof data['deviceId'] !== 'string') throw new Error('DeviceNewPayload.deviceId: expected string');
  if (typeof data['deviceName'] !== 'string') throw new Error('DeviceNewPayload.deviceName: expected string');
  if (typeof data['platform'] !== 'string') throw new Error('DeviceNewPayload.platform: expected string');
  if (data['reason'] !== undefined && data['reason'] !== 'new' && data['reason'] !== 'lost_state') {
    throw new Error("DeviceNewPayload.reason: expected 'new' | 'lost_state' | undefined");
  }
  if (data['conversationId'] !== undefined && typeof data['conversationId'] !== 'string') {
    throw new Error('DeviceNewPayload.conversationId: expected string or undefined');
  }
  return data;
}

export function validateMlsCommitPayload(data: MlsCommitPayload): MlsCommitPayload {
  if (!isObject(data)) throw new Error('MlsCommitPayload: expected object');
  if (typeof data['conversationId'] !== 'string') throw new Error('MlsCommitPayload.conversationId: expected string');
  if (typeof data['commit'] !== 'string') throw new Error('MlsCommitPayload.commit: expected string');
  if (typeof data['epoch'] !== 'number') throw new Error('MlsCommitPayload.epoch: expected number');
  return data;
}

function isPresenceStatus(value: unknown): value is PresenceStatus {
  return value === 'online' || value === 'offline';
}

export function validatePresenceSnapshotPayload(data: PresenceSnapshotPayload): PresenceSnapshotPayload {
  if (!isObject(data)) throw new Error('PresenceSnapshotPayload: expected object');
  if (!Array.isArray(data['statuses'])) throw new Error('PresenceSnapshotPayload.statuses: expected array');
  for (const item of data['statuses']) {
    if (!isObject(item)) throw new Error('PresenceSnapshotPayload.statuses[]: expected object');
    if (typeof item['did'] !== 'string') throw new Error('PresenceSnapshotPayload.statuses[].did: expected string');
    if (!isPresenceStatus(item['status'])) throw new Error('PresenceSnapshotPayload.statuses[].status: expected PresenceStatus');
  }
  return data;
}

export function validatePresenceUpdatePayload(data: PresenceUpdatePayload): PresenceUpdatePayload {
  if (!isObject(data)) throw new Error('PresenceUpdatePayload: expected object');
  if (typeof data['did'] !== 'string') throw new Error('PresenceUpdatePayload.did: expected string');
  if (!isPresenceStatus(data['status'])) throw new Error('PresenceUpdatePayload.status: expected PresenceStatus');
  return data;
}

export function validateTypingStartPayload(data: TypingStartPayload): TypingStartPayload {
  if (!isObject(data)) throw new Error('TypingStartPayload: expected object');
  if (typeof data['conversationId'] !== 'string') throw new Error('TypingStartPayload.conversationId: expected string');
  if (typeof data['senderDid'] !== 'string') throw new Error('TypingStartPayload.senderDid: expected string');
  return data;
}

export function validateTypingStopPayload(data: TypingStopPayload): TypingStopPayload {
  if (!isObject(data)) throw new Error('TypingStopPayload: expected object');
  if (typeof data['conversationId'] !== 'string') throw new Error('TypingStopPayload.conversationId: expected string');
  if (typeof data['senderDid'] !== 'string') throw new Error('TypingStopPayload.senderDid: expected string');
  return data;
}

export function validateReceiptUpdatePayload(data: ReceiptUpdatePayload): ReceiptUpdatePayload {
  if (!isObject(data)) throw new Error('ReceiptUpdatePayload: expected object');
  if (typeof data['conversationId'] !== 'string') throw new Error('ReceiptUpdatePayload.conversationId: expected string');
  if (typeof data['lastReadMessageId'] !== 'string') throw new Error('ReceiptUpdatePayload.lastReadMessageId: expected string');
  if (typeof data['readerDid'] !== 'string') throw new Error('ReceiptUpdatePayload.readerDid: expected string');
  return data;
}

export function validateReceiptDeliveredPayload(data: ReceiptDeliveredPayload): ReceiptDeliveredPayload {
  if (!isObject(data)) throw new Error('ReceiptDeliveredPayload: expected object');
  if (typeof data['conversationId'] !== 'string') throw new Error('ReceiptDeliveredPayload.conversationId: expected string');
  if (typeof data['messageId']      !== 'string') throw new Error('ReceiptDeliveredPayload.messageId: expected string');
  if (typeof data['deliveredTo']    !== 'string') throw new Error('ReceiptDeliveredPayload.deliveredTo: expected string');
  return data;
}

export function validateConversationNewPayload(data: ConversationNewPayload): ConversationNewPayload {
  if (!isObject(data)) throw new Error('ConversationNewPayload: expected object');
  if (typeof data['id'] !== 'string') throw new Error('ConversationNewPayload.id: expected string');
  if (typeof data['type'] !== 'string') throw new Error('ConversationNewPayload.type: expected string');
  if (typeof data['createdAt'] !== 'number') throw new Error('ConversationNewPayload.createdAt: expected number');
  if (!isObject(data['participant'])) throw new Error('ConversationNewPayload.participant: expected object');
  const p = data['participant'];
  if (typeof p['did'] !== 'string') throw new Error('ConversationNewPayload.participant.did: expected string');
  if (typeof p['handle'] !== 'string') throw new Error('ConversationNewPayload.participant.handle: expected string');
  return data;
}

export function validateConversationUpdatedPayload(data: ConversationUpdatedPayload): ConversationUpdatedPayload {
  if (!isObject(data)) throw new Error('ConversationUpdatedPayload: expected object');
  if (typeof data['id'] !== 'string') throw new Error('ConversationUpdatedPayload.id: expected string');
  return data;
}

export function validateConversationSupersededPayload(data: ConversationSupersededPayload): ConversationSupersededPayload {
  if (!isObject(data)) throw new Error('ConversationSupersededPayload: expected object');
  if (typeof data['oldConversationId'] !== 'string') throw new Error('ConversationSupersededPayload.oldConversationId: expected string');
  if (typeof data['newConversationId'] !== 'string') throw new Error('ConversationSupersededPayload.newConversationId: expected string');
  return data;
}

export function validateConversationLeftPayload(data: ConversationLeftPayload): ConversationLeftPayload {
  if (!isObject(data) || typeof data['conversationId'] !== 'string') throw new Error('ConversationLeftPayload.conversationId: expected string');
  return data;
}

export function validateConversationClearedPayload(data: ConversationClearedPayload): ConversationClearedPayload {
  if (!isObject(data) || !isObject(data['cleared'])) throw new Error('ConversationClearedPayload.cleared: expected object');
  if (Object.values(data.cleared).some(upTo => typeof upTo !== 'number')) throw new Error('ConversationClearedPayload.cleared: expected numbers');
  return data;
}

export function validateMlsRefillKeyPackagesPayload(data: MlsRefillKeyPackagesPayload): MlsRefillKeyPackagesPayload {
  if (!isObject(data)) throw new Error('MlsRefillKeyPackagesPayload: expected object');
  if (typeof data['count'] !== 'number') throw new Error('MlsRefillKeyPackagesPayload.count: expected number');
  return data;
}

export function validateDeviceRevokedPayload(data: DeviceRevokedPayload): DeviceRevokedPayload {
  if (!isObject(data)) throw new Error('DeviceRevokedPayload: expected object');
  if (typeof data['deviceId'] !== 'string') throw new Error('DeviceRevokedPayload.deviceId: expected string');
  return data;
}

export function validateMbkRotatedPayload(data: MbkRotatedPayload): MbkRotatedPayload {
  if (!isObject(data)) throw new Error('MbkRotatedPayload: expected object');
  if (typeof data['keyGeneration'] !== 'number') throw new Error('MbkRotatedPayload.keyGeneration: expected number');
  return data;
}

export function validateMessageResendRequestPayload(data: MessageResendRequestPayload): MessageResendRequestPayload {
  if (!isObject(data)) throw new Error('MessageResendRequestPayload: expected object');
  if (typeof data['conversationId'] !== 'string') throw new Error('MessageResendRequestPayload.conversationId: expected string');
  if (typeof data['messageId'] !== 'string') throw new Error('MessageResendRequestPayload.messageId: expected string');
  if (typeof data['requestedByDid'] !== 'string') throw new Error('MessageResendRequestPayload.requestedByDid: expected string');
  return data;
}

export function validateMessageResentPayload(data: MessageResentPayload): MessageResentPayload {
  if (!isObject(data)) throw new Error('MessageResentPayload: expected object');
  if (typeof data['conversationId'] !== 'string') throw new Error('MessageResentPayload.conversationId: expected string');
  if (typeof data['messageId'] !== 'string') throw new Error('MessageResentPayload.messageId: expected string');
  if (typeof data['ciphertext'] !== 'string') throw new Error('MessageResentPayload.ciphertext: expected string');
  return data;
}

