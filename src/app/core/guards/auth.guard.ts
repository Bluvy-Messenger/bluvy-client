import { inject } from '@angular/core';
import { CanActivateFn, Router, RouterStateSnapshot, UrlTree } from '@angular/router';
import { AuthService } from '../auth/auth.service';
import { ROUTES } from '../routes';

export const authGuard: CanActivateFn = (_, state) => openOr(ROUTES.login, state);

/** Nothing but the passphrase pages while this account's keys are not open here. */
export async function openOr(signedOutPage: string, { url }: RouterStateSnapshot): Promise<boolean | UrlTree> {
  const auth   = inject(AuthService);
  const router = inject(Router);

  if (!auth.isOpen() && !await auth.restoreSession()) return router.parseUrl(signedOutPage);

  const page = auth.passphrasePage();
  const allowed = page === ROUTES.pinUnlock ? [page, ROUTES.recoveryUnlock] : [page];
  return !page || (allowed as string[]).includes(url) ? true : router.parseUrl(page);
}
