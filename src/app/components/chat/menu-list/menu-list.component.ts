import { Component, OnInit, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter, map } from 'rxjs';
import { IonIcon } from '@ionic/angular/standalone';
import { TranslatePipe } from '@ngx-translate/core';
import { AvatarComponent } from '../../ui/avatar/avatar.component';
import { AuthService, StoredAccount } from '../../../core/auth/auth.service';
import { AccountBadgeService } from '../../../core/notification/account-badge.service';
import { ROUTES } from '../../../core/routes';
import { environment } from '../../../../environments/environment';

/** Accounts and settings: the menu page on a phone, the list column on a tablet. */
@Component({
  selector: 'app-menu-list',
  templateUrl: './menu-list.component.html',
  styleUrls: ['./menu-list.component.scss'],
  standalone: true,
  imports: [IonIcon, AvatarComponent, TranslatePipe],
})
export class MenuListComponent implements OnInit {
  readonly auth     = inject(AuthService);
  readonly badgeSvc = inject(AccountBadgeService);
  private readonly router = inject(Router);
  protected readonly environment = environment;

  readonly items = [
    { path: ROUTES.profile,               icon: 'person-outline',             label: 'menu.profile' },
    { path: ROUTES.settingsSync,          icon: 'key-outline',                label: 'security.sync' },
    { path: ROUTES.devices,               icon: 'phone-portrait-outline',     label: 'security.section.devices' },
    { path: ROUTES.settingsLock,          icon: 'lock-closed-outline',        label: 'settings.lock' },
    { path: ROUTES.settingsPrivacy,       icon: 'eye-outline',                label: 'settings.privacy' },
    { path: ROUTES.settingsNotifications, icon: 'notifications-outline',      label: 'settings.notifications' },
    { path: ROUTES.settingsAppearance,    icon: 'color-palette-outline',      label: 'settings.dark_mode' },
    { path: ROUTES.settingsLanguage,      icon: 'globe-outline',              label: 'settings.language' },
    { path: ROUTES.about,                 icon: 'information-circle-outline', label: 'menu.about' },
  ];

  accounts: StoredAccount[] = [];
  switching = false;
  confirmingDelete = false;

  private readonly currentUrl = toSignal(
    this.router.events.pipe(filter(e => e instanceof NavigationEnd), map(e => e.urlAfterRedirects)),
    { initialValue: this.router.url },
  );

  async ngOnInit(): Promise<void> {
    await this.loadAccounts();
  }

  isCurrent(path: string): boolean {
    return this.currentUrl() === path || this.currentUrl().startsWith(path + '/');
  }

  open(path: string): void {
    void this.router.navigate([path]);
  }

  async switchAccount(did: string): Promise<void> {
    if (this.switching) return;
    this.switching = true;
    try {
      await this.auth.switchAccount(did);
    } finally {
      this.switching = false;
      await this.loadAccounts();
    }
  }

  async addAccount(): Promise<void> {
    await this.auth.prepareForAddAccount();
  }

  private async loadAccounts(): Promise<void> {
    this.accounts = await this.auth.getStoredAccounts();
  }
}
