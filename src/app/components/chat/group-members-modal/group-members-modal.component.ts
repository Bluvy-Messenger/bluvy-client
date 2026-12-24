import { Component, computed, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonModal, IonIcon, IonButton } from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import { closeOutline, createOutline, checkmarkOutline } from 'ionicons/icons';
import { TranslatePipe } from '@ngx-translate/core';

import { AvatarComponent } from '../../ui/avatar/avatar.component';
import type { ConversationParticipant } from '../../../core/conversation/conversation.types';

@Component({
  selector: 'app-group-members-modal',
  imports: [
    FormsModule,
    IonModal, IonIcon, IonButton,
    TranslatePipe,
    AvatarComponent,
  ],
  templateUrl: './group-members-modal.component.html',
  styleUrls: ['./group-members-modal.component.scss'],
})
export class GroupMembersModalComponent {
  readonly isOpen = input<boolean>(false);
  readonly members = input<ConversationParticipant[]>([]);
  readonly selfDid = input<string>('');
  readonly groupName = input<string | null>(null);

  readonly ownerDid = input<string | null>(null);
  /** Null until asked for. */
  readonly contacts = input<ConversationParticipant[] | null>(null);
  readonly busy = input<boolean>(false);

  readonly closed = output<void>();
  readonly askContacts = output<void>();
  readonly addMember = output<ConversationParticipant>();
  readonly removeMember = output<ConversationParticipant>();
  readonly leave = output<void>();
  readonly renameGroup = output<string>();

  readonly candidates = computed(() => this.contacts()?.filter(({ did }) => !this.members().some(member => member.did === did)) ?? null);

  readonly isEditing = signal(false);
  editNameValue = '';

  constructor() {
    addIcons({ closeOutline, createOutline, checkmarkOutline });
  }

  startEditing(): void {
    this.editNameValue = this.groupName() || '';
    this.isEditing.set(true);
  }

  saveName(): void {
    this.renameGroup.emit(this.editNameValue);
    this.isEditing.set(false);
  }

  closeModal(): void {
    this.isEditing.set(false);
    this.closed.emit();
  }
}
