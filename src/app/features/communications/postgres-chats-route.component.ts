import { Component, inject, ChangeDetectionStrategy } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { map } from 'rxjs';
import { ChatsShellComponent } from './chats-shell.component.js';

@Component({
  standalone: true,
  imports: [ChatsShellComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    @for (companyId of companies(); track companyId) {
      <app-chats-shell [postgresCompanyId]="companyId" />
    }
  `,
})
export class PostgresChatsRouteComponent {
  protected readonly companies = toSignal(
    inject(ActivatedRoute).paramMap.pipe(map((params) => [params.get('companyId') ?? ''])),
    { requireSync: true },
  );
}
