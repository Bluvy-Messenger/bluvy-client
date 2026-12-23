import { isStrongPassphrase } from '../mls/bluvy-crypto';
import { ApiClientService } from '../infrastructure/api-client.service';

/** The i18n key of what is wrong with a new passphrase, or null. */
export function newPassphraseError(passphrase: string, repeated: string): string | null {
  if (!isStrongPassphrase(passphrase)) return 'common.error.pin_format';
  return passphrase === repeated ? null : 'common.error.pin_mismatch';
}

/** The i18n key telling why the backups did not open or change. */
export function backupError(err: unknown, wrongSecret: string, otherwise: string): string {
  console.warn('[Backup]', err);
  if ((err as { status?: number } | null)?.status === 429) return 'pin_unlock.error.too_many';
  const code = ApiClientService.errorCode(err);
  if (code === 'PDS_ACCESS_REQUIRED') return 'common.error.pds_access';
  if (code === 'PDS_UNAVAILABLE')     return 'common.error.pds_unavailable';
  // The passphrase or key opened nothing (AES-GCM).
  if (err instanceof DOMException && err.name === 'OperationError') return wrongSecret;
  if (err instanceof Error && err.message === 'Incorrect PIN') return wrongSecret;
  return otherwise;
}
