import { CanActivateFn } from '@angular/router';
import { ROUTES } from '../routes';
import { openOr } from './auth.guard';

export const rootGuard: CanActivateFn = (_, state) => openOr(ROUTES.welcome, state);
