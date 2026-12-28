import { Component, inject, computed } from '@angular/core';
import { Router, NavigationEnd } from '@angular/router';
import { AsyncPipe } from '@angular/common';
import { filter, map, startWith } from 'rxjs';
import { toSignal } from '@angular/core/rxjs-interop';
import { IonTabs, IonTabBar, IonTabButton, IonIcon } from '@ionic/angular/standalone';
import { ReceiptsService } from '../core/receipts/receipts.service';
import { UnreadBadgeComponent } from '../components/chat/unread-badge/unread-badge.component';
import { TranslatePipe } from '@ngx-translate/core';

import { BreakpointService } from '../core/layout/breakpoint.service';
import { MenuListComponent } from '../components/chat/menu-list/menu-list.component';
import { SidebarListComponent } from '../components/chat/sidebar-list/sidebar-list.component';
import { AccountBadgeService } from '../core/notification/account-badge.service';
import { ROUTES } from '../core/routes';

@Component({
  selector: 'app-tabs',
  templateUrl: 'tabs.page.html',
  styleUrls: ['tabs.page.scss'],
  standalone: true,
  imports: [
    IonTabs, IonTabBar, IonTabButton, IonIcon,
    AsyncPipe,
    UnreadBadgeComponent,
    MenuListComponent,
    TranslatePipe,
    SidebarListComponent,
  ],
})
export class TabsPage {
  readonly receiptsSvc = inject(ReceiptsService);
  readonly bpSvc       = inject(BreakpointService);
  readonly badgeSvc   = inject(AccountBadgeService);
  private readonly router = inject(Router);

  private readonly currentUrl = toSignal(
    this.router.events.pipe(
      filter(e => e instanceof NavigationEnd),
      map(e => (e as NavigationEnd).urlAfterRedirects),
      startWith(this.router.url),
    ),
    { initialValue: this.router.url },
  );

  readonly isConvRoute = computed(() => {
    const url = this.currentUrl() ?? '';
    return /\/conversations\/.+/.test(url) || url.startsWith('/notes');
  });

  readonly showTabBar = computed(() =>
    !this.bpSvc.isTablet() && !this.isConvRoute());

  /** True if any inactive account has unread messages */
  readonly hasMenuBadge = computed(() =>
    Object.values(this.badgeSvc.badges()).some(v => v === true)
  );

  readonly tabs = [
    { name: 'conversations', path: ROUTES.conversations, icon: 'chatbubble', label: 'tabs.conversations' },
    { name: 'contacts',      path: ROUTES.contacts,      icon: 'people',     label: 'tabs.contacts' },
    { name: 'menu',          path: ROUTES.menu,          icon: 'menu',       label: 'tabs.menu' },
  ] as const;

  /** The tab the page belongs to: settings pages are part of the menu. */
  readonly active = computed(() => {
    const url = this.currentUrl() ?? '';
    if (url.startsWith(ROUTES.contacts)) return 'contacts';
    return url === '/' || url.startsWith(ROUTES.conversations) || url.startsWith(ROUTES.notes) ? 'conversations' : 'menu';
  });

  navigate(path: string): void { void this.router.navigate([path]); }
}
