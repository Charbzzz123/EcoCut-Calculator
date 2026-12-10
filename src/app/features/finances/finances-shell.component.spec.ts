import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';
import type { AddressUsageSnapshot } from '@shared/domain/address/address-lookup.service.js';
import { AddressLookupService } from '@shared/domain/address/address-lookup.service.js';
import { FinancesShellComponent } from './finances-shell.component.js';

describe('FinancesShellComponent', () => {
  let fixture: ComponentFixture<FinancesShellComponent>;
  let getUsage: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    getUsage = vi.fn().mockResolvedValue(mockUsage());
    await TestBed.configureTestingModule({
      imports: [FinancesShellComponent],
      providers: [{ provide: AddressLookupService, useValue: { getUsage } }, provideRouter([])],
    }).compileComponents();

    fixture = TestBed.createComponent(FinancesShellComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  it('shows monthly counts, cap status, estimate, and the always-on pause rule', () => {
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('h1')?.textContent).toContain('Finance');
    expect(element.textContent).toMatch(/750\s*of 1,000 attempts/);
    expect(element.textContent).toMatch(/250\s*of 1,000 attempts/);
    expect(element.textContent).toContain('Usage is approaching a monthly cap');
    expect(element.textContent).toContain('$0.00');
    expect(element.textContent).toContain('$3.37');
    expect(element.textContent).toContain('This protection is always on.');
    expect(getUsage).toHaveBeenCalledTimes(1);
  });

  it('preserves the last snapshot and reports a failed refresh', async () => {
    getUsage.mockRejectedValueOnce(new Error('offline'));

    await fixture.componentInstance.refreshUsage();
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain(
      'Could not refresh usage. Showing the last saved snapshot.',
    );
    expect(element.textContent).toMatch(/750\s*of 1,000 attempts/);
  });

  it('shows a retry action when the first usage request fails', async () => {
    fixture.destroy();
    getUsage
      .mockReset()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(mockUsage());
    fixture = TestBed.createComponent(FinancesShellComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Could not load address usage');
    await fixture.componentInstance.refreshUsage();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Usage is approaching a monthly cap');
  });
});

function mockUsage(): AddressUsageSnapshot {
  return {
    monthKey: '2026-12',
    caps: {
      autocompleteRequests: 1000,
      placeDetailsRequests: 1000,
    },
    counts: {
      autocompleteRequests: 750,
      placeDetailsRequests: 250,
    },
    thresholds: {
      warn75Reached: true,
      warn90Reached: false,
      hardStopReached: false,
    },
  };
}
