import { Component, inject } from '@angular/core';
import { IonContent, IonHeader, IonTitle, IonToolbar } from '@ionic/angular/standalone';
import { TranslatePipe } from '@ngx-translate/core';
import { MenuListComponent } from '../../components/chat/menu-list/menu-list.component';
import { WelcomeComponent } from '../../components/ui/welcome/welcome.component';
import { BreakpointService } from '../../core/layout/breakpoint.service';
import { AccountBadgeService } from '../../core/notification/account-badge.service';

@Component({
  selector: 'app-menu',
  templateUrl: './menu.page.html',
  styleUrls: ['./menu.page.scss'],
  standalone: true,
  imports: [IonContent, IonHeader, IonTitle, IonToolbar, MenuListComponent, WelcomeComponent, TranslatePipe],
})
export class MenuPage {
  readonly bpSvc = inject(BreakpointService);
  private readonly badgeSvc = inject(AccountBadgeService);

  ionViewWillEnter(): void {
    // Refresh unread badges for inactive accounts every time the menu is opened
    void this.badgeSvc.refresh();
  }
}
