import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { BackChipComponent } from '@shared/ui/back-chip/back-chip.component.js';
import { BrandBannerComponent } from '@shared/ui/brand-banner/brand-banner.component.js';
import { expenseState, type DemoCompany } from '../expenses/expense-ledger.js';
import { formatCad, parseCad, todayInToronto } from '../finance-money.js';
import {
  allowedStatuses,
  currentStatus,
  EquipmentPreviewStore,
  SERVICE_TYPES,
  STATUSES,
  type EquipmentStatus,
} from './equipment-preview.store.js';

@Component({
  selector: 'app-equipment-preview',
  imports: [BackChipComponent, BrandBannerComponent, ReactiveFormsModule, RouterLink],
  templateUrl: './equipment-preview.component.html',
  styleUrls: ['../finances-shell.component.scss', '../finance-preview.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EquipmentPreviewComponent {
  private readonly store = inject(EquipmentPreviewStore);
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly company = signal<DemoCompany>('ecocut');
  protected readonly filter = signal('working');
  protected readonly search = signal('');
  protected readonly selected = signal('');
  protected readonly message = signal('');
  protected readonly errors = signal<
    Partial<Record<'register' | 'service' | 'status' | 'payment', string>>
  >({});
  protected readonly statuses = STATUSES;
  protected readonly serviceTypes = SERVICE_TYPES;
  protected readonly money = formatCad;
  protected readonly register = this.fb.group({
    tag: '',
    name: '',
    model: '',
    location: '',
    acquiredOn: todayInToronto(),
  });
  protected readonly maintenance = this.fb.group({
    on: todayInToronto(),
    type: this.fb.control<(typeof SERVICE_TYPES)[number]>('Repair'),
    work: '',
    provider: '',
    expenseId: '',
  });
  protected readonly statusForm = this.fb.group({
    status: this.fb.control<EquipmentStatus | ''>(''),
    on: todayInToronto(),
    reason: '',
    price: '',
  });
  protected readonly payment = this.fb.group({ on: todayInToronto(), reference: '', amount: '' });

  protected readonly assets = computed(() =>
    this.store.list(this.company()).map((asset) => {
      const history = asset.history.map((service) => {
        const expense = this.store.linkedExpense(asset.company, service.expenseId);
        return { ...service, expense, cost: expense ? expenseState(expense).netCents : 0 };
      });
      const status = currentStatus(asset);
      const proceeds = asset.payments.reduce((sum, item) => sum + item.cents, 0);
      return {
        ...asset,
        history,
        status,
        proceeds,
        nextStatuses: allowedStatuses(asset),
        maintenanceCost: history.reduce((sum, item) => sum + item.cost, 0),
        balance: status === 'Sold' ? (asset.statusHistory.at(-1)?.saleCents ?? 0) - proceeds : 0,
      };
    }),
  );
  protected readonly rows = computed(() => {
    const search = this.search().trim().toLowerCase();
    return this.assets().filter(
      (asset) =>
        [asset.tag, asset.name, asset.model, asset.location].some((value) =>
          value.toLowerCase().includes(search),
        ) &&
        (this.filter() === 'all' ||
          this.filter() === asset.status ||
          (this.filter() === 'working' &&
            (asset.status === 'Active' || asset.status === 'Out of service'))),
    );
  });
  protected readonly availableExpenses = computed(() =>
    this.store.maintenanceExpenses(this.company()),
  );

  protected switchCompany(value: string): void {
    this.company.set(value === 'ecoair' ? 'ecoair' : 'ecocut');
    this.search.set('');
    this.filter.set('working');
    this.register.reset({ acquiredOn: todayInToronto() });
    this.select('');
  }

  protected select(id: string): void {
    this.selected.set(id);
    this.errors.set({});
    this.message.set('');
    this.maintenance.reset({ on: todayInToronto() });
    this.statusForm.reset({ on: todayInToronto() });
    this.payment.reset({ on: todayInToronto() });
  }

  protected saveAsset(): void {
    this.submit('register', 'Sample equipment registered.', () => {
      this.store.create({ ...this.register.getRawValue(), company: this.company() });
      this.register.reset({ acquiredOn: todayInToronto() });
      this.search.set('');
      this.filter.set('working');
    });
  }

  protected saveService(id: string): void {
    this.submit('service', 'Maintenance recorded.', () => {
      this.store.service(this.company(), id, this.maintenance.getRawValue());
      this.maintenance.reset({ on: todayInToronto() });
    });
  }

  protected saveStatus(id: string): void {
    this.submit('status', 'Equipment status updated.', () => {
      const { status, on, reason, price } = this.statusForm.getRawValue();
      if (!status) throw new Error('Choose a status.');
      this.store.changeStatus(this.company(), id, {
        status,
        on,
        reason,
        saleCents: status === 'Sold' ? parseCad(price) : 0,
      });
      this.statusForm.reset({ on: todayInToronto() });
      this.filter.set('all');
    });
  }

  protected saveProceeds(id: string): void {
    this.submit('payment', 'Sale payment recorded.', () => {
      const { on, amount, reference } = this.payment.getRawValue();
      this.store.recordProceeds(this.company(), id, {
        on,
        cents: parseCad(amount),
        reference: reference.trim(),
      });
      this.payment.reset({ on: todayInToronto() });
    });
  }

  private submit(
    form: 'register' | 'service' | 'status' | 'payment',
    message: string,
    save: () => void,
  ): void {
    this.errors.set({});
    this.message.set('');
    try {
      save();
      this.message.set(message);
    } catch (error) {
      this.errors.set({
        [form]: error instanceof Error ? error.message : 'Could not save this change.',
      });
    }
  }
}
