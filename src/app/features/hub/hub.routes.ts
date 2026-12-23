import type { Routes } from '@angular/router';

export const hubRoutes: Routes = [
  {
    path: 'hub/workspace/:companyId/callbacks',
    loadComponent: () =>
      import('./callback-rounds.component').then((m) => m.CallbackRoundsComponent),
  },
  {
    path: 'hub/workspace/:companyId/retention/:clientId',
    loadComponent: () => import('./retention.component').then((m) => m.RetentionComponent),
  },
  {
    path: 'hub/workspace/:companyId/retention',
    loadComponent: () => import('./retention.component').then((m) => m.RetentionComponent),
  },
  { path: '', pathMatch: 'full', redirectTo: 'hub' },
  {
    path: 'hub',
    loadComponent: () => import('./company-hub.component').then((m) => m.CompanyHubComponent),
    title: 'EcoGrand CRM | Company hub',
  },
  {
    path: 'hub/callback',
    loadComponent: () => import('./company-hub.component').then((m) => m.CompanyHubComponent),
    title: 'EcoGrand CRM | Sign in',
  },
  {
    path: 'hub/workspace/:companyId/relationships/:clientId',
    loadComponent: () =>
      import('./customer-relationships.component').then((m) => m.CustomerRelationshipsComponent),
    title: 'EcoGrand CRM | Customer relationships',
  },
  {
    path: 'hub/workspace/:companyId/follow-ups',
    loadComponent: () => import('./follow-ups.component').then((m) => m.FollowUpsComponent),
    title: 'EcoGrand CRM | Follow-ups',
  },
  {
    path: 'hub/workspace/:companyId/home',
    loadComponent: () =>
      import('./company-dashboard.component').then((m) => m.CompanyDashboardComponent),
    title: 'EcoGrand CRM | Company dashboard',
  },
  {
    path: 'hub/workspace/:companyId/retention-report',
    loadComponent: () =>
      import('./retention-metrics.component').then((m) => m.RetentionMetricsComponent),
    title: 'EcoGrand CRM | Returning customer report',
  },
  {
    path: 'hub/workspace/:companyId/equipment',
    loadComponent: () =>
      import('./equipment-lifecycle.component').then((m) => m.EquipmentLifecycleComponent),
  },
  {
    path: 'hub/workspace/:companyId/equipment/:itemId',
    loadComponent: () =>
      import('./equipment-lifecycle.component').then((m) => m.EquipmentLifecycleComponent),
  },
  {
    path: 'hub/workspace/:companyId/stock',
    loadComponent: () =>
      import('./stock-workspace.component').then((m) => m.StockWorkspaceComponent),
    title: 'EcoGrand CRM | Stock',
  },
  {
    path: 'hub/workspace/:companyId/inventory',
    loadComponent: () =>
      import('./inventory-workspace.component').then((m) => m.InventoryWorkspaceComponent),
    title: 'EcoGrand CRM | Inventory',
  },
  {
    path: 'hub/workspace/:companyId/expenses',
    loadComponent: () =>
      import('./expenses-workspace.component').then((m) => m.ExpensesWorkspaceComponent),
    title: 'EcoGrand CRM | Supplier expenses',
  },
  {
    path: 'hub/workspace/:companyId/cash',
    loadComponent: () => import('./cash-workspace.component').then((m) => m.CashWorkspaceComponent),
    title: 'EcoGrand CRM | Daily cash',
  },
  {
    path: 'hub/workspace/:companyId/finance',
    loadComponent: () =>
      import('./finance-workspace.component').then((m) => m.FinanceWorkspaceComponent),
    title: 'EcoGrand CRM | Finance',
  },
  {
    path: 'hub/workspace/:companyId/:section',
    loadComponent: () =>
      import('./company-workspace.component').then((m) => m.CompanyWorkspaceComponent),
    title: 'EcoGrand CRM | Workspace',
  },
  { path: '**', redirectTo: 'hub' },
];
