import { ActionDialogService } from '@shared/ui/action-dialog.service.js';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { catchError, EMPTY, forkJoin, of, Subject, switchMap, takeUntil } from 'rxjs';
import { HubApiService, HubAdministration, HubList, HubMember, HubRequest } from './hub-api.service';
import { HubAuthService } from './hub-auth.service';

@Component({
  selector: 'app-company-hub',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './company-hub.component.html',
  styleUrl: './company-hub.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CompanyHubComponent implements OnInit {
  private readonly dialogs = inject(ActionDialogService);
  protected readonly auth = inject(HubAuthService);
  private readonly api = inject(HubApiService);
  private readonly destroy = inject(DestroyRef);
  private readonly refresh = new Subject<void>();
  private readonly reset = new Subject<void>();
  protected readonly list = signal<HubList | null>(null);
  protected readonly administration = signal<HubAdministration | null>(null);
  protected readonly error = signal('');
  protected readonly busy = signal(false);

  async ngOnInit() {
    this.refresh
      .pipe(
        switchMap(() => {
          if (this.auth.state() !== 'signed-in') return EMPTY;
          return this.api.companies().pipe(
            switchMap((list) =>
              forkJoin({
                list: of(list),
                admin: list.canManage ? this.api.administration() : of(null),
              }),
            ),
            catchError(() => {
              this.error.set('Company access could not be loaded. Try again.');
              return EMPTY;
            }),
          );
        }),
        takeUntilDestroyed(this.destroy),
      )
      .subscribe(({ list, admin }) => {
        this.list.set(list);
        this.administration.set(admin);
      });
    await this.auth.initialize();
    this.reload();
  }

  protected reload() {
    this.error.set('');
    this.list.set(null);
    this.administration.set(null);
    this.refresh.next();
  }
  protected async signIn() {
    await this.auth.signIn();
    if (this.auth.state() === 'signed-in') this.reload();
  }
  protected async signOut() {
    this.reset.next();
    const signingOut = this.auth.signOut();
    this.reload();
    await signingOut;
  }
  protected request(id: string) {
    this.perform(this.api.request(id));
  }
  protected async review(request: HubRequest, approve: boolean) {
    if (
      await this.dialogs.confirm({
        title: approve ? 'Grant owner access?' : 'Deny access request?',
        message: approve
          ? `Grant owner access to ${request.companyName} for ${request.subject}?`
          : `Deny the request for ${request.subject} to access ${request.companyName}?`,
        confirmLabel: approve ? 'Grant access' : 'Deny request',
        destructive: !approve,
      })
    )
      this.perform(this.api.review(request.id, approve));
  }

  protected async revoke(member: HubMember) {
    if (
      await this.dialogs.confirm({
        title: 'Revoke membership?',
        message: `Remove access to ${member.companyName} for ${member.subject}?`,
        confirmLabel: 'Revoke access',
        destructive: true,
      })
    )
      this.perform(this.api.revoke(member.companyId, member.userId));
  }

  private perform(operation: ReturnType<HubApiService['request']>) {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    operation.pipe(takeUntil(this.reset), takeUntilDestroyed(this.destroy)).subscribe({
      next: () => {
        this.busy.set(false);
        this.reload();
      },
      error: () => {
        this.busy.set(false);
        this.error.set('The access change could not be saved. Refresh and try again.');
      },
      complete: () => this.busy.set(false),
    });
  }
}
