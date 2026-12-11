export type TrendDirection = 'up' | 'down' | 'flat';

export interface HeroMetric {
  id: string;
  label: string;
  value: string;
  deltaLabel?: string;
  trend?: TrendDirection;
}

export type QuickActionCommand =
  | 'manage-employees'
  | 'view-clients'
  | 'view-finances'
  | 'start-next-job'
  | 'broadcast-clients'
  | 'open-chats';

export interface QuickAction {
  id: string;
  label: string;
  description: string;
  icon: string;
  command?: QuickActionCommand;
  planned?: boolean;
}

export interface WeeklyHourSummary {
  id: string;
  employee: string;
  hours: string;
  amount: string;
  role?: string;
}
