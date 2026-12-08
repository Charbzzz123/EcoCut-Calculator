import type { Routes } from '@angular/router';

export const demoRoutes: Routes = [
  {
    path: 'finances/payroll',
    loadComponent: () =>
      import('../app/features/finances/payroll/payroll-preview.component.js').then(
        (m) => m.PayrollPreviewComponent,
      ),
    title: 'EcoCut | Payroll demo',
  },
  {
    path: 'finances/equipment',
    loadComponent: () =>
      import('../app/features/finances/equipment/equipment-preview.component.js').then(
        (m) => m.EquipmentPreviewComponent,
      ),
    title: 'EcoCut | Equipment demo',
  },
  {
    path: 'finances/expenses',
    loadComponent: () =>
      import('../app/features/finances/expenses/expenses-preview.component.js').then(
        (m) => m.ExpensesPreviewComponent,
      ),
    title: 'EcoCut | Expenses demo',
  },
  {
    path: 'finances/contracts',
    loadComponent: () =>
      import('../app/features/finances/contracts/contracts-preview.component.js').then(
        (m) => m.ContractsPreviewComponent,
      ),
    title: 'EcoCut | Contracts demo',
  },
];
