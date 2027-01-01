import { presentRun, type Shift } from './crew-run';
import { WorkspaceBrandComponent } from './workspace-brand.component';
import {
  CompanyClock,
  slotOf,
  crewChoices,
  queue,
  suggestToday,
  type Slot,
  type Readiness,
} from './job-plan';
import {
  afterNextRender,
  computed,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import {
  ActivatedRoute,
  NavigationEnd,
  NavigationStart,
  Router,
  RouterLink,
} from '@angular/router';
import { ActionDialogService } from '@shared/ui/action-dialog.service.js';
import {
  catchError,
  combineLatest,
  distinctUntilChanged,
  EMPTY,
  filter,
  finalize,
  forkJoin,
  interval,
  from,
  map,
  type Observable,
  Subject,
  startWith,
  switchMap,
  takeUntil,
  tap,
} from 'rxjs';
import {
  BookingState,
  ClientDetail,
  HubApiService,
  HubCompany,
  WorkspacePage,
} from './hub-api.service';
import { HubAuthService } from './hub-auth.service';
import { WorkspaceJobSaves } from './workspace-job-saves';
import { WorkspaceLeadSaves } from './workspace-lead-saves';

type Section = 'clients' | 'jobs' | 'crew' | 'runs';
const sections: Section[] = ['clients', 'jobs', 'crew', 'runs'];

@Component({
  selector: 'app-company-workspace',
  standalone: true,
  imports: [FormsModule, RouterLink, WorkspaceBrandComponent],
  templateUrl: './company-workspace.component.html',
  styleUrl: './company-workspace.component.scss',

  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CompanyWorkspaceComponent {
  private readonly dialogs = inject(ActionDialogService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(HubApiService);
  private readonly auth = inject(HubAuthService);
  private readonly destroy = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly clientHistoryHeading =
    viewChild<ElementRef<HTMLElement>>('clientHistoryHeading');
  private clientHistoryTrigger: HTMLButtonElement | null = null;
  private readonly jobHeading = viewChild<ElementRef<HTMLElement>>('jobHeading');
  private readonly bookingHeading = viewChild<ElementRef<HTMLElement>>('bookingHeading');
  protected readonly jobId = signal('');
  protected readonly work = signal('');
  protected readonly jobNotice = signal('');
  protected readonly leadSaves = inject(WorkspaceLeadSaves);
  protected readonly leadSave = computed(() => this.leadSaves.current(this.company()?.id ?? ''));
  protected readonly hasCursor = signal(false);
  protected readonly clock = signal(new CompanyClock('UTC'));
  private drift = 0;
  protected readonly now = signal(Date.now());
  protected readonly startedJob = signal('');
  protected readonly search = signal('');
  protected readonly dateFilter = signal('');
  protected readonly missed = signal(false);
  protected readonly isPlan = computed(() => this.work() === 'next' && !this.jobId());
  protected readonly records = computed(() => {
    const rows = this.page()?.records ?? [];
    return this.isPlan()
      ? queue(rows, this.clock(), this.now(), this.search(), this.dateFilter(), this.missed())
      : rows;
  });
  protected readonly missedCount = computed(() =>
    this.isPlan()
      ? queue(this.page()?.records ?? [], this.clock(), this.now(), '', '', true).length
      : 0,
  );
  protected readonly bookingError = signal('');
  protected readonly bookingHint = signal('');
  protected readonly crewHeading = viewChild<ElementRef<HTMLElement>>('crewHeading');
  protected readonly loadingCrew = signal(false);
  protected readonly crewError = signal(false);
  protected readonly early = signal(false);
  private readonly readiness = signal<Readiness[]>([]);
  protected readonly crewOptions = computed(() => {
    const draft = this.runDraft();
    return draft ? crewChoices(this.readiness(), draft, this.now(), this.clock()) : [];
  });
  protected readonly ready = computed(() => {
    const selected = this.selectedCrew();
    const draft = this.runDraft();
    return (
      !!draft &&
      this.allowed(draft) &&
      (this.clock().phase(draft, this.now()) !== 'Later today' || this.early()) &&
      selected.size > 0 &&
      this.crewOptions().filter((m) => !m.reason && selected.has(m.id)).length === selected.size
    );
  });
  protected readonly jobFilters = [
    { value: 'next', label: 'Next up' },
    { value: '', label: 'All jobs' },
    { value: 'open', label: 'Open opportunities' },
    { value: 'schedule', label: 'To schedule' },
    { value: 'closed', label: 'Not proceeding' },
  ];
  protected filters = { q: '', relationship: '', open: false, schedule: false, service: '' };
  private readonly refresh = new Subject<void>();
  private readonly reloadRoute = new Subject<void>();
  private readonly cancel = new Subject<void>();
  private readonly cancelDraftLoad = new Subject<void>();
  private readonly bookingRequests = new Subject<{ id: string; today: boolean }>();
  private readonly clientRequests = new Subject<{ id: string; after?: string }>();
  protected readonly clientDetail = signal<{ id: string; data: ClientDetail } | null>(null);
  protected repeatLead = { address: '', jobType: '', jobValue: '' };
  protected readonly runDraft = signal<{
    id: string;
    label: string;
    address: string;
    start: string;
    end: string;
    movable: boolean;
    revision: string;
  } | null>(null);
  protected readonly selectedCrew = signal<Set<string>>(new Set());
  protected readonly runAction = signal<{
    id: string;
    jobId: string | null;
    label: string;
    people: string;
    address: string;
    remaining: number;
    activeIds: string[];
    action: 'end' | 'clock-out';
  } | null>(null);
  protected readonly runJob = signal('');
  protected readonly uncertainJob = signal('');
  protected readonly warning = viewChild<ElementRef<HTMLElement>>('warning');
  private focusWarning() {
    afterNextRender(() => this.warning()?.nativeElement.focus(), { injector: this.injector });
  }
  protected readonly notice = signal('');
  protected readonly runHeading = viewChild<ElementRef<HTMLElement>>('runHeading');
  protected readonly presentRun = presentRun;
  protected runNote = '';
  private readonly emptyCrew = { firstName: '', lastName: '', phone: '', role: '', hourlyRate: 0 };
  protected newCrew = { ...this.emptyCrew };
  protected readonly booking = signal<{ id: string; state: BookingState } | null>(null);
  private readonly jobSaves = inject(WorkspaceJobSaves);
  private readonly jobUpdates = computed(() => this.jobSaves.current(this.company()?.id ?? ''));
  protected readonly bookingNotices = computed(() => {
    const job = this.jobId() || this.runJob();
    return this.jobUpdates().filter(
      (save) => save.kind === 'booking' && (!job || save.jobId === job),
    );
  });
  protected readonly crewNotices = computed(() => {
    const job = this.jobId() || this.runJob();
    return this.jobUpdates().filter(
      (save) => save.kind !== 'booking' && (!job || save.jobId === job),
    );
  });
  protected readonly bookingForm = { start: '', end: '' };
  protected readonly companies = signal<HubCompany[]>([]);
  protected readonly company = signal<HubCompany | null>(null);
  protected readonly section = signal<Section>('clients');
  protected readonly page = signal<WorkspacePage | null>(null);
  protected readonly error = signal('');
  protected readonly loading = signal(true);
  protected readonly saving = signal(false);
  protected readonly sections = sections;
  protected readonly lead = {
    firstName: '',
    lastName: '',
    address: '',
    phone: '',
    email: '',
    jobType: '',
    jobValue: '',
  };

  constructor() {
    interval(30000)
      .pipe(takeUntilDestroyed(this.destroy))
      .subscribe(() => this.now.set(Date.now() + this.drift));
    this.clientRequests
      .pipe(
        switchMap(({ id, after }) => {
          const company = this.company();
          this.clientDetail.set(null);
          if (!company) return EMPTY;
          return this.api.client(company.id, id, after).pipe(
            takeUntil(this.cancel),
            map((data) => ({ id, data })),
            catchError((error: { status?: number }) => {
              if (error.status === 403) {
                this.retry();
                return EMPTY;
              }
              this.error.set('Client history could not be loaded. Open it again to retry.');
              this.focusWarning();
              return EMPTY;
            }),
          );
        }),
        takeUntilDestroyed(this.destroy),
      )
      .subscribe((value) => {
        this.repeatLead = { address: value.data.address, jobType: '', jobValue: '' };
        this.clientDetail.set(value);
        afterNextRender(() => this.clientHistoryHeading()?.nativeElement.focus(), {
          injector: this.injector,
        });
      });
    this.bookingRequests
      .pipe(
        switchMap(({ id, today }) => {
          const company = this.company();
          this.booking.set(null);
          if (!company) return EMPTY;
          return forkJoin({
            state: this.api.booking(company.id, id),
            plan: this.api.dispatch(company.id, !today),
          }).pipe(
            takeUntil(this.cancelDraftLoad),
            takeUntil(this.cancel),
            catchError(() => {
              this.error.set('Booking could not be loaded. Refresh and try again.');
              return EMPTY;
            }),
            map(({ state, plan }) => ({ id, state, plan, today })),
          );
        }),
        takeUntilDestroyed(this.destroy),
      )
      .subscribe((value) => {
        this.useClock(value.plan);
        this.booking.set(value);
        this.bookingHint.set('');
        this.bookingError.set('');
        this.bookingForm.start = this.localTime(value.state.calendar?.start);
        this.bookingForm.end = this.localTime(value.state.calendar?.end);
        if (value.today && value.state.calendar) {
          const slot = suggestToday(
            this.clock(),
            this.now(),
            value.id,
            value.state.calendar,
            value.plan.records,
          );
          Object.assign(this.bookingForm, slot ?? { start: '', end: '' });
          this.bookingHint.set(
            slot
              ? 'Suggested time avoids other bookings and keeps the same duration. Review before saving.'
              : 'No free window of that length remains today. Choose another time.',
          );
        }
        afterNextRender(() => this.bookingHeading()?.nativeElement.focus(), {
          injector: this.injector,
        });
      });
    combineLatest([
      // Read the company and query together after navigation.
      this.router.events.pipe(
        filter((event) => event instanceof NavigationEnd),
        startWith(null),
        map(() => this.route.snapshot),
        distinctUntilChanged(),
      ),
      this.reloadRoute.pipe(startWith(undefined)),
    ])
      .pipe(
        map(([{ paramMap: params, queryParamMap: query }]) => ({
          id: params.get('companyId') ?? '',
          section: params.get('section') as Section,
          cursor: query.get('after') ?? undefined,
          runJob: params.get('section') === 'runs' ? query.get('job') || '' : '',
          job: params.get('section') === 'jobs' ? query.get('job') || '' : '',
          work: params.get('section') === 'jobs' ? query.get('work') || '' : '',
          filters: {
            q: query.get('q') || '',
            relationship: query.get('relationship') || '',
            open: query.get('open') || '',
            schedule: query.get('schedule') || '',
            service: query.get('service') || '',
          },
        })),
        tap(({ id, section, filters, job, work, cursor, runJob }) => {
          const sameClientBook =
            section === 'clients' && this.section() === section && this.company()?.id === id;
          this.notice.set('');
          this.runJob.set(runJob);
          this.runAction.set(null);
          this.runNote = '';
          this.uncertainJob.set('');
          this.startedJob.set('');
          this.hasCursor.set(!!cursor && work !== 'next');
          if (id !== this.company()?.id || section !== this.section() || section === 'jobs') {
            this.newCrew = { ...this.emptyCrew };
            this.runDraft.set(null);
            this.readiness.set([]);
            this.selectedCrew.set(new Set());
          }
          if (id !== this.company()?.id || work !== this.work()) {
            this.search.set('');
            this.dateFilter.set('');
            this.missed.set(false);
          }
          this.jobId.set(job);
          this.work.set(this.jobFilters.some((filter) => filter.value === work) ? work : '');
          if (!job || id !== this.company()?.id) this.jobNotice.set('');
          if (section === 'clients')
            this.filters = {
              q: filters.q,
              relationship: filters.relationship,
              open: filters.open === '1',
              schedule: filters.schedule === '1',
              service: filters.service,
            };
          this.cancel.next();
          this.page.set(null);
          this.booking.set(null);
          this.clientDetail.set(null);
          this.clientHistoryTrigger = null;
          if (!sameClientBook) {
            this.company.set(null);
            this.companies.set([]);
          }
          this.error.set('');
          this.loading.set(true);
          this.saving.set(false);
          Object.assign(this.lead, {
            firstName: '',
            lastName: '',
            address: '',
            phone: '',
            email: '',
            jobType: '',
            jobValue: '',
          });
          if (sections.includes(section)) this.section.set(section);
        }),
        switchMap(({ id, section, cursor, filters, job, work }) => {
          if (!sections.includes(section)) {
            this.error.set('Unknown workspace section.');
            this.loading.set(false);
            return EMPTY;
          }
          return from(this.auth.initialize()).pipe(
            switchMap(() => {
              if (this.auth.state() !== 'signed-in') {
                void this.router.navigateByUrl('/hub');
                return EMPTY;
              }
              return this.api.companies();
            }),
            switchMap((list) => {
              const company = list.companies.find((c) => c.id === id && c.role === 'owner');
              if (!company) {
                this.company.set(null);
                this.companies.set([]);
                this.error.set('You do not have access to this workspace.');
                this.loading.set(false);
                this.focusWarning();
                return EMPTY;
              }
              this.companies.set(list.companies.filter((c) => c.role === 'owner'));
              this.company.set(company);
              return this.refresh.pipe(
                // Initial load and subsequent successful changes use the same scoped request.
                startWith(undefined),
                switchMap(() => {
                  this.page.set(null);
                  this.loading.set(true);
                  // A refresh after an uncertain write must preserve its warning.
                  if (section === 'runs')
                    return this.api
                      .runs(id, this.runJob(), cursor)
                      .pipe(
                        tap((data) => this.clock.set(new CompanyClock(data.timeZone || 'UTC'))),
                      );
                  if (section === 'jobs') {
                    if (work === 'next' && !job)
                      return this.api.dispatch(id).pipe(tap((plan) => this.useClock(plan)));
                    const query: Record<string, string> = {};
                    if (work === 'open') query['salesStatus'] = 'open';
                    if (work === 'closed') query['salesStatus'] = 'not-proceeding';
                    if (work === 'schedule') query['toSchedule'] = '1';
                    return forkJoin({
                      plan: this.api.dispatch(id, true),
                      data: job
                        ? this.api.job(id, job)
                        : this.api.workspace(id, section, cursor, query),
                    }).pipe(
                      map(({ plan, data }) => {
                        this.useClock(plan);
                        return data;
                      }),
                    );
                  }
                  return this.api.workspace(
                    id,
                    section,
                    cursor,
                    Object.fromEntries(Object.entries(filters).filter(([, v]) => !!v)),
                  );
                }),
              );
            }),
            catchError((error: { status?: number }) => {
              this.page.set(null);
              if (error.status === 403) {
                this.cancel.next();
                this.company.set(null);
                this.companies.set([]);
                this.clientDetail.set(null);
              }
              this.error.set(
                error.status === 403
                  ? 'You do not have access to this workspace.'
                  : error.status === 404 && job
                    ? 'This job is unavailable. Return to the job list to choose a current record.'
                    : 'Workspace data could not be loaded. Check your access and try again.',
              );
              this.loading.set(false);
              this.focusWarning();
              return EMPTY;
            }),
          );
        }),
        takeUntilDestroyed(this.destroy),
      )
      .subscribe((page) => {
        this.page.set(page);
        this.loading.set(false);
        if (this.jobId()) {
          afterNextRender(() => this.jobHeading()?.nativeElement.focus(), {
            injector: this.injector,
          });
        }
      });
  }

  private showJob(id: string, notice: string) {
    this.jobNotice.set(notice);
    if (this.section() === 'clients') {
      void this.router.navigate(['/hub/workspace', this.company()?.id, 'jobs'], {
        queryParams: { job: id },
      });
      return;
    }
    if (this.jobId() === id) {
      this.refresh.next();
      return;
    }
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { job: id },
      queryParamsHandling: 'merge',
    });
  }

  protected jobStatus(record: Record<string, unknown>) {
    const execution = record['execution'] as { status?: string } | undefined;
    if (execution?.status === 'completed') return 'Completed';
    if (execution?.status === 'running') return 'In progress';
    if (record['salesStatus'] === 'open') return 'Open opportunity';
    if (record['salesStatus'] !== 'accepted') return 'Not proceeding';
    return record['calendar'] ? 'Booked' : 'To schedule';
  }

  protected jobAddress(record: Record<string, unknown>) {
    return (record['form'] as { address?: string } | undefined)?.address;
  }
  protected readonly bookedWindow = slotOf;
  private useClock(plan: { timeZone: string; now: string }) {
    this.clock.set(new CompanyClock(plan.timeZone || 'UTC'));
    this.drift = Number.isFinite(Date.parse(plan.now)) ? Date.parse(plan.now) - Date.now() : 0;
    this.now.set(Date.now() + this.drift);
  }
  protected filterPlan(search: string, date: string) {
    this.cancelDraftLoad.next();
    this.runDraft.set(null);
    this.closeBooking();
    this.startedJob.set('');
    this.dateFilter.set(date);
    this.search.set(search);
  }
  protected toggleMissed() {
    this.filterPlan('', '');
    this.missed.update((v) => !v);
  }
  protected allowed(slot: Slot) {
    const phase = this.clock().phase(slot, this.now());
    return phase === 'Due now' || phase === 'Later today';
  }
  protected changeCompany(event: Event) {
    const id = (event.target as HTMLSelectElement).value;
    void this.router.navigate(['/hub/workspace', id, this.section()]);
  }
  protected nextPage() {
    const cursor = this.page()?.nextCursor;
    if (cursor)
      void this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { after: cursor },
        queryParamsHandling: 'merge',
      });
  }
  protected firstPage() {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { after: null },
      queryParamsHandling: 'merge',
    });
  }
  protected applyFilters() {
    const f = this.filters;
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {
        q: f.q.trim() || null,
        relationship: f.relationship || null,
        open: f.open ? '1' : null,
        schedule: f.schedule ? '1' : null,
        service: f.service.trim() || null,
      },
    });
  }
  protected clearFilters() {
    this.filters = { q: '', relationship: '', open: false, schedule: false, service: '' };
    this.applyFilters();
  }
  protected retry() {
    this.reloadRoute.next();
  }
  protected label(record: Record<string, unknown>): string {
    const form = record['form'] as Record<string, unknown> | undefined;
    return String(
      record['displayLabel'] ||
        record['fullName'] ||
        (form
          ? [form['firstName'], form['lastName'], form['jobType']].filter(Boolean).join(' · ')
          : '') ||
        record['id'] ||
        record['clientId'] ||
        'Record',
    );
  }
  protected canStart(record: Record<string, unknown>) {
    const calendar = record['calendar'] as { start?: string; end?: string } | undefined;
    const execution = record['execution'] as { status?: string } | undefined;
    return (
      this.section() === 'jobs' &&
      record['salesStatus'] === 'accepted' &&
      !!calendar?.start &&
      !!calendar.end &&
      !['running', 'completed'].includes(execution?.status ?? '')
    );
  }
  protected openRun(record: Record<string, unknown>) {
    if (this.jobNeedsReview(this.entryId(record))) return;
    const company = this.company();
    const calendar = record['calendar'] as { start: string; end: string } | undefined;
    const form = record['form'] as { address?: string } | undefined;
    const revision = record['calendarRevision'];
    if (!company || !calendar || !this.allowed(calendar)) return;
    if (typeof revision !== 'string') {
      this.error.set('Booking details are missing. Refresh before assigning crew.');
      return;
    }
    this.booking.set(null);
    this.uncertainJob.set('');
    this.runDraft.set({
      id: this.entryId(record),
      label: this.label(record),
      address: form?.address ?? '',
      start: calendar.start,
      end: calendar.end,
      movable: this.canBook(record),
      revision,
    });
    this.selectedCrew.set(new Set());
    this.startedJob.set('');
    this.early.set(false);
    this.error.set('');
    afterNextRender(() => this.crewHeading()?.nativeElement.focus(), { injector: this.injector });
    this.loadCrew(company.id);
  }
  protected retryCrew() {
    const company = this.company();
    const draft = this.runDraft();
    if (!company || !draft || !this.allowed(draft) || this.loadingCrew()) return;
    this.crewHeading()?.nativeElement.focus();
    this.loadCrew(company.id);
  }
  private loadCrew(companyId: string) {
    this.cancelDraftLoad.next();
    this.readiness.set([]);
    this.loadingCrew.set(true);
    this.crewError.set(false);
    this.api
      .readiness(companyId)
      .pipe(
        takeUntil(this.cancelDraftLoad),
        takeUntil(this.cancel),
        takeUntilDestroyed(this.destroy),
      )
      .subscribe({
        next: (rows) => {
          this.loadingCrew.set(false);
          this.readiness.set(rows);
        },
        error: () => {
          this.loadingCrew.set(false);
          this.crewError.set(true);
        },
      });
  }
  protected selectCrew(id: string, event: Event) {
    const next = new Set(this.selectedCrew());
    if ((event.target as HTMLInputElement).checked) next.add(id);
    else next.delete(id);
    this.selectedCrew.set(next);
  }
  protected startRun() {
    const company = this.company();
    const draft = this.runDraft();
    if (!company || !draft || !this.ready() || this.saving()) return;
    const request = this.jobSaves.submit(
      { companyId: company.id, jobId: draft.id, label: draft.label, kind: 'start' },
      this.api.startRun(company.id, {
        jobLabel: draft.label,
        address: draft.address,
        scheduledStart: draft.start,
        scheduledEnd: draft.end,
        employeeIds: [...this.selectedCrew()],
        jobEntryId: draft.id,
        expectedBookingRevision: draft.revision,
        confirmEarlyStart: this.early(),
        startImmediately: true,
      }),
    );
    if (!request) return;
    this.saving.set(true);
    this.error.set('');
    this.watchJobSave(request).subscribe({
      next: () => {
        this.jobSaves.acknowledge(company.id, draft.id);
        this.runDraft.set(null);
        this.jobNotice.set('');
        this.startedJob.set(draft.id);
        this.refresh.next();
      },
      error: (error: { status?: number; error?: { message?: unknown } }) => {
        this.jobSaves.acknowledge(company.id, draft.id);
        this.runDraft.set(null);
        if (error.status !== 409) this.uncertainJob.set(draft.id);
        this.focusWarning();
        const detail = error.error?.message;
        const crewConflict =
          error.status === 409 &&
          typeof detail === 'string' &&
          detail.startsWith('Cannot assign crew due to scheduling conflicts:');
        this.error.set(
          crewConflict
            ? detail + '. Review crew availability before retrying.'
            : error.status === 409
              ? 'Job did not start. Review the latest booking and crew availability before retrying.'
              : 'Start could not be confirmed. Check job history before retrying.',
        );
        this.refresh.next();
      },
    });
  }
  protected openRunAction(record: Record<string, unknown>, worker?: Shift) {
    const run = presentRun(record);
    const target = worker ?? run.active[0];
    if (!target?.active || this.saving() || this.jobNeedsReview(run.jobId)) return;
    this.runNote = '';
    this.notice.set('');
    this.error.set('');
    this.runAction.set({
      id: target.id,
      jobId: run.jobId,
      activeIds: run.active.map((m) => m.id),
      action: worker ? 'clock-out' : 'end',
      people: worker ? worker.name : run.active.map((m) => m.name).join(', '),
      label: run.displayLabel,
      address: run.address,
      remaining: worker ? run.active.length - 1 : 0,
    });
    afterNextRender(() => this.runHeading()?.nativeElement.focus(), { injector: this.injector });
  }
  protected finishRun() {
    const company = this.company();
    const action = this.runAction();
    if (
      !company ||
      !action ||
      this.saving() ||
      (action.action === 'clock-out' && !this.runNote.trim())
    )
      return;
    const command = this.api.finishRun(
      company.id,
      action.id,
      action.action,
      this.runNote.trim(),
      action.activeIds,
    );
    const jobId = action.jobId;
    const request = jobId
      ? this.jobSaves.submit(
          { companyId: company.id, jobId, label: action.label, kind: action.action },
          command,
        )
      : command;
    if (!request) return;
    this.saving.set(true);
    this.error.set('');
    this.watchJobSave(request).subscribe({
      next: () => {
        if (jobId) this.jobSaves.acknowledge(company.id, jobId);
        this.runAction.set(null);
        this.notice.set(
          action.action === 'end'
            ? 'Job finished. Review recorded hours below.'
            : action.people + ' clocked out. ' + action.remaining + ' still working.',
        );
        this.refresh.next();
      },
      error: (error: { status?: number }) => {
        if (jobId) this.jobSaves.acknowledge(company.id, jobId);
        this.runAction.set(null);
        this.focusWarning();
        this.error.set(
          error.status === 409
            ? 'The crew changed. This confirmation was blocked. Review the current clocks, then open a new confirmation.'
            : 'Could not confirm this action. Check the refreshed hours before retrying.',
        );
        this.refresh.next();
      },
    });
  }
  protected addCrew() {
    const company = this.company();
    if (!company || this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    this.notice.set('');
    const profile = { ...this.newCrew };
    const digits = profile.phone.replace(/[ ()-]/g, '');
    profile.phone = digits.replace(/^(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3');
    this.api
      .addCrew(company.id, profile)
      .pipe(takeUntil(this.cancel), takeUntilDestroyed(this.destroy))
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.newCrew = { ...this.emptyCrew };
          this.notice.set(
            profile.firstName +
              ' ' +
              profile.lastName +
              ' added. Available for crew selection and equipment assignment.',
          );
          this.refresh.next();
        },
        error: (error: { status?: number }) => {
          this.saving.set(false);
          this.focusWarning();
          this.error.set(
            error.status === 409
              ? 'A crew member with these details already exists. Check the roster.'
              : error.status === 400
                ? 'Check the name, ten-digit phone, role and positive hourly rate.'
                : 'Profile could not be confirmed. Check the roster before retrying.',
          );
          this.refresh.next();
        },
      });
  }
  private localTime(value?: string) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return this.clock().input(date.getTime());
  }
  protected hasLinkedBooking(record: Record<string, unknown>) {
    const calendar = record['calendar'] as { eventId?: string } | undefined;
    return !!calendar?.eventId;
  }
  protected canBook(record: Record<string, unknown>) {
    const execution = record['execution'] as { status?: string } | undefined;
    return (
      this.section() === 'jobs' &&
      record['salesStatus'] === 'accepted' &&
      !this.hasLinkedBooking(record) &&
      !['running', 'completed'].includes(execution?.status ?? '') &&
      typeof record['id'] === 'string'
    );
  }
  protected openClient(id: string, after?: string, trigger?: HTMLButtonElement) {
    this.error.set('');
    if (trigger) this.clientHistoryTrigger = trigger;
    this.clientRequests.next({ id, after });
  }
  protected closeClient() {
    this.clientDetail.set(null);
    this.clientHistoryTrigger?.focus();
    this.clientHistoryTrigger = null;
  }
  protected openBooking(id: string, today = false) {
    if (this.jobNeedsReview(id)) return;
    this.cancelDraftLoad.next();
    this.runDraft.set(null);
    this.error.set('');
    this.startedJob.set('');
    this.closeBooking();
    this.bookingRequests.next({ id, today });
  }
  protected bookingJob(id: string) {
    return this.page()?.records.find((record) => this.entryId(record) === id);
  }
  protected closeBooking() {
    this.booking.set(null);
  }
  protected jobNeedsReview(id: string | null) {
    return this.jobUpdates().some((save) => save.jobId === id);
  }
  protected reviewBooking(id: string) {
    const company = this.company();
    const saved = this.bookingNotices().find((save) => save.jobId === id);
    if (!company || !saved || saved.status === 'pending' || this.saving()) return;
    this.jobSaves.acknowledge(company.id, id);
    if (this.section() === 'jobs')
      this.showJob(id, saved.status === 'saved' ? 'Booking saved' : '');
    else
      void this.router.navigate(['/hub/workspace', company.id, 'jobs'], {
        queryParams: { job: id },
      });
  }
  protected reviewCrew(id: string) {
    const company = this.company();
    const saved = this.crewNotices().find((save) => save.jobId === id);
    if (!company || !saved || saved.status === 'pending' || this.saving()) return;
    this.jobSaves.acknowledge(company.id, id);
    if (this.section() === 'runs' && this.runJob() === id) this.retry();
    else
      void this.router.navigate(['/hub/workspace', company.id, 'runs'], {
        queryParams: { job: id },
      });
  }
  protected saveBooking() {
    const company = this.company();
    const booking = this.booking();
    const start = new Date(this.clock().parse(this.bookingForm.start));
    const end = new Date(this.clock().parse(this.bookingForm.end));
    if (!company || !booking || this.saving()) return;
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start >= end) {
      this.bookingError.set(
        'Choose a valid time range. Avoid skipped or repeated hours when clocks change.',
      );
      return;
    }
    if (start.getTime() <= Date.now() + this.drift) {
      this.bookingError.set('Choose a future start time.');
      return;
    }
    const job = this.bookingJob(booking.id);
    const request = this.jobSaves.submit(
      {
        companyId: company.id,
        jobId: booking.id,
        label: job ? this.label(job) : 'Selected job',
        kind: 'booking',
      },
      this.api.saveBooking(
        company.id,
        booking.id,
        booking.state,
        start.toISOString(),
        end.toISOString(),
      ),
    );
    if (!request) return;
    this.saving.set(true);
    this.error.set('');
    this.watchJobSave(request).subscribe({
      next: () => {
        this.jobSaves.acknowledge(company.id, booking.id);
        this.booking.set(null);
        if (this.jobId() || this.work() === 'schedule' || this.work() === 'next')
          this.showJob(booking.id, 'Booking saved');
        else this.refresh.next();
      },
      error: () => {
        this.jobSaves.acknowledge(company.id, booking.id);
        this.error.set(
          'Booking could not be confirmed. Review the latest slot and any existing crew assignments before retrying.',
        );
        this.booking.set(null);
        this.refresh.next();
      },
    });
  }
  private watchJobSave<T>(request: Observable<T>) {
    return request.pipe(
      takeUntil(this.router.events.pipe(filter((event) => event instanceof NavigationStart))),
      takeUntil(this.cancel),
      takeUntilDestroyed(this.destroy),
      finalize(() => this.saving.set(false)),
    );
  }
  protected canAccept(record: Record<string, unknown>) {
    return (
      this.section() === 'jobs' &&
      record['salesStatus'] === 'open' &&
      typeof record['id'] === 'string'
    );
  }
  protected canChangeOutcome(record: Record<string, unknown>) {
    return (
      this.section() === 'jobs' &&
      typeof record['id'] === 'string' &&
      !record['execution'] &&
      !record['calendar'] &&
      (record['salesStatus'] === 'open' || record['salesStatus'] === 'not-proceeding')
    );
  }
  protected async changeOutcome(record: Record<string, unknown>) {
    const company = this.company();
    if (!company || this.saving() || !this.canChangeOutcome(record)) return;
    const id = this.entryId(record);
    const close = record['salesStatus'] === 'open';
    const origin = this.route.snapshot;
    if (
      close &&
      !(await this.dialogs.confirm({
        title: 'Mark as not proceeding?',
        message:
          [this.label(record), this.jobAddress(record)].filter(Boolean).join(' · ') +
          '. This opportunity stays in Client Book and can be reopened.',
        confirmLabel: 'Mark not proceeding',
      }))
    )
      return;
    if (this.route.snapshot !== origin || this.company()?.id !== company.id || this.saving())
      return;
    this.saving.set(true);
    this.error.set('');
    this.watchJobSave(
      this.api.changeOpportunityOutcome(company.id, id, close ? 'not-proceeding' : 'open'),
    ).subscribe({
      next: () => this.showJob(id, close ? 'Marked not proceeding' : 'Opportunity reopened'),
      error: () => {
        this.error.set(
          'The change could not be confirmed. Review the current opportunity before trying again.',
        );
        this.focusWarning();
        this.refresh.next();
      },
    });
  }
  protected entryId(record: Record<string, unknown>) {
    return String(record['id'] ?? record['clientId'] ?? '');
  }
  protected createLead(retry = false) {
    const company = this.company();
    if (!company || this.saving()) return;
    const request = retry
      ? this.leadSaves.retry(company.id)
      : this.leadSaves.start(company.id, this.lead);
    this.submitLead(company.id, request);
  }
  protected createRepeatLead() {
    const company = this.company();
    const client = this.clientDetail();
    if (!company || !client || !client.data.firstName || !client.data.lastName || this.saving())
      return;
    const { firstName, lastName, phone, email } = client.data;
    const request = this.leadSaves.start(
      company.id,
      { firstName, lastName, phone, email: email ?? '', ...this.repeatLead },
      client.id,
    );
    this.submitLead(company.id, request);
  }
  private submitLead(companyId: string, request: ReturnType<WorkspaceLeadSaves['start']>) {
    if (!request) return;
    this.saving.set(true);
    this.error.set('');
    request.pipe(takeUntil(this.cancel), takeUntilDestroyed(this.destroy)).subscribe({
      next: (saved) => {
        this.saving.set(false);
        this.leadSaves.dismiss(companyId);
        this.showJob(saved.id, 'Lead saved');
      },
      error: () => this.saving.set(false),
    });
  }
  protected accept(id: string) {
    const company = this.company();
    if (!company || this.saving()) return;
    this.error.set('');
    this.saving.set(true);
    this.api
      .accept(company.id, id)
      .pipe(takeUntil(this.cancel), takeUntilDestroyed(this.destroy))
      .subscribe({
        next: () => {
          this.saving.set(false);
          if (this.jobId() || this.work() === 'open') this.showJob(id, 'Opportunity accepted');
          else this.refresh.next();
        },
        error: () => {
          this.saving.set(false);
          this.error.set('The opportunity could not be accepted. Refresh and try again.');
        },
      });
  }
}
