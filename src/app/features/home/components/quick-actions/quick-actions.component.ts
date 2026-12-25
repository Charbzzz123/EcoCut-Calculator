import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, Output, ChangeDetectionStrategy } from '@angular/core';
import type { QuickAction, QuickActionCommand } from '../../home.models.js';

@Component({
  selector: 'app-quick-actions',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './quick-actions.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './quick-actions.component.scss',
})
export class QuickActionsComponent {
  @Input() actions: QuickAction[] | null = [];
  @Output() actionSelected = new EventEmitter<QuickActionCommand>();

  protected onAction(action: QuickAction): void {
    if (action.command) {
      this.actionSelected.emit(action.command);
    }
  }
}
