import { expect, test } from '@playwright/test';
import { backendUrl, uniqueClient } from './support';

function localDateTime(daysAhead: number, hour: number): string {
  const date = new Date();
  date.setDate(date.getDate() + daysAhead);
  date.setHours(hour, 0, 0, 0);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(hour)}:00`;
}

test('manual job assignment can be scheduled, edited, reassigned, and cancelled from history', async ({
  page,
  request,
}) => {
  const suffix = Math.floor(1000 + Math.random() * 9000).toString();
  const employeeName = `Playwright Jobber${suffix}`;
  const label = `Playwright route ${suffix}`;
  const create = await request.post(`${backendUrl}/employees/roster`, {
    data: {
      firstName: 'Playwright',
      lastName: `Jobber${suffix}`,
      phone: `(514) 555-${suffix}`,
      email: `jobber.${suffix}@example.test`,
      role: 'Crew',
      hourlyRate: 25,
    },
  });
  expect(create.ok()).toBe(true);
  const replacementName = `Playwright Relief${suffix}`;
  const replacement = await request.post(`${backendUrl}/employees/roster`, {
    data: {
      firstName: 'Playwright',
      lastName: `Relief${suffix}`,
      phone: `(438) 555-${suffix}`,
      email: `relief.${suffix}@example.test`,
      role: 'Crew',
      hourlyRate: 25,
    },
  });
  expect(replacement.ok()).toBe(true);
  const { id: replacementId } = await replacement.json();

  await page.goto('/jobs/start');
  await expect(page.getByRole('heading', { name: 'Step 1 - Job details' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Step 2 - Crew' })).toBeDisabled();
  await page.getByRole('button', { name: 'Schedule later' }).click();
  await page
    .getByLabel('Linked client job mode *')
    .selectOption({ label: 'No specific client job (manual)' });
  await page.getByLabel('Job label *').fill(label);
  await page
    .locator('#start-next-draft app-address-autocomplete-field input')
    .fill(`${suffix} Route St`);
  const manualAddressButton = page.getByRole('button', {
    name: 'Use this address as entered without Google verification',
  });
  await expect(manualAddressButton).toBeVisible();
  await manualAddressButton.click();
  await expect(page.getByText('Address entered manually. Not verified by Google.')).toBeVisible();
  await page.getByLabel('Scheduled start *').fill(localDateTime(3, 10));
  await page.getByLabel('Scheduled end *').fill(localDateTime(3, 12));
  await page.getByRole('button', { name: 'Continue to Step 2' }).click();

  await expect(page.getByRole('heading', { name: 'Step 2 - Crew pool' })).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search crew' }).fill(employeeName);
  const crew = page.locator('.crew-card').filter({ hasText: employeeName });
  await expect(crew).toBeVisible();
  await crew.getByRole('button', { name: 'Select', exact: true }).click();
  await page.getByRole('button', { name: 'Continue to Step 3' }).click();
  await expect(page.getByText('No conflicts detected. Assignment is ready to save.')).toBeVisible();
  await page.getByRole('button', { name: 'Save assignment' }).click();
  await expect(page.getByRole('status')).toContainText('Assignment saved');

  const history = await request.get(`${backendUrl}/employees/history`);
  expect(history.ok()).toBe(true);
  const records = (await history.json()) as {
    id: string;
    siteLabel: string;
    status: string;
    linkedHoursEntryId?: string | null;
  }[];
  const saved = records.find((record) => record.siteLabel === label);
  expect(saved?.status).toBe('scheduled');
  const initialHours = await request.get(`${backendUrl}/employees/hours`);
  expect(initialHours.ok()).toBe(true);
  const plannedHours = (await initialHours.json()).find(
    (row: { historyEntryId: string }) => row.historyEntryId === saved?.id,
  );
  expect(plannedHours?.id).toBeTruthy();

  await page.getByRole('button', { name: 'Step 1 - Job' }).click();
  await page
    .getByLabel('Linked client job mode *')
    .selectOption({ label: 'No specific client job (manual)' });
  await page.getByRole('button', { name: 'Continue to Step 2' }).click();
  await page.getByRole('searchbox', { name: 'Search crew' }).fill(employeeName);
  await page
    .locator('.crew-card')
    .filter({ hasText: employeeName })
    .getByRole('button', { name: 'Select', exact: true })
    .click();
  await page.getByRole('button', { name: 'Scheduled history' }).click();
  const historyCard = page.locator('.history-card').filter({ hasText: label });
  await expect(historyCard).toBeVisible();
  await historyCard.getByRole('button', { name: 'Edit schedule' }).click();
  const revisedEnd = localDateTime(3, 13);
  await page.getByLabel('Scheduled end *').fill(revisedEnd);
  await page.getByRole('button', { name: 'Continue to Step 2' }).click();
  await page.getByRole('button', { name: 'Continue to Step 3' }).click();
  await page.getByRole('button', { name: 'Save schedule update' }).click();
  await expect(page.getByRole('status')).toContainText('Schedule updated.');
  const revisedHistory = await request.get(`${backendUrl}/employees/history`);
  expect(revisedHistory.ok()).toBe(true);
  expect(
    (await revisedHistory.json()).find((record: { id: string }) => record.id === saved?.id),
  ).toMatchObject({ scheduledEnd: new Date(revisedEnd).toISOString(), hoursWorked: 3 });
  await historyCard.getByLabel('Replacement crew member').selectOption({ label: replacementName });
  await historyCard.getByRole('button', { name: 'Reassign', exact: true }).click();
  await expect(page.getByRole('status')).toContainText(
    `Scheduled assignment moved to ${replacementName}.`,
  );
  const reassignedHours = await request.get(`${backendUrl}/employees/hours`);
  expect(reassignedHours.ok()).toBe(true);
  expect(await reassignedHours.json()).toContainEqual(
    expect.objectContaining({ id: plannedHours.id, employeeId: replacementId }),
  );
  await page.getByRole('button', { name: 'Step 2 - Crew' }).click();
  const crewSearch = page.getByRole('searchbox', { name: 'Search crew' });
  await crewSearch.fill(replacementName);
  await page
    .locator('.crew-card')
    .filter({ hasText: replacementName })
    .getByRole('button', { name: 'Select', exact: true })
    .click();
  await page.getByRole('button', { name: 'Scheduled history' }).click();
  await historyCard.getByRole('button', { name: 'Cancel assignment' }).click();
  await expect
    .poll(async () => {
      const response = await request.get(`${backendUrl}/employees/history`);
      const items = (await response.json()) as typeof records;
      return items.find((item) => item.id === saved?.id);
    })
    .toMatchObject({ status: 'cancelled', linkedHoursEntryId: null });
  const remainingHours = await request.get(`${backendUrl}/employees/hours`);
  expect(remainingHours.ok()).toBe(true);
  expect(await remainingHours.json()).not.toContainEqual(
    expect.objectContaining({ id: plannedHours.id }),
  );

  const offlineLabel = `${label} follow-up`;
  const offline = await request.post(`${backendUrl}/employees/assignments/start-next-job`, {
    data: {
      jobLabel: offlineLabel,
      address: `${suffix} Route St`,
      scheduledStart: new Date(localDateTime(4, 10)).toISOString(),
      scheduledEnd: new Date(localDateTime(4, 11)).toISOString(),
      employeeIds: [replacementId],
    },
  });
  expect(offline.ok()).toBe(true);
  const {
    createdHistory: [offlineHistory],
  } = await offline.json();
  await page.reload();
  await page
    .getByLabel('Linked client job mode *')
    .selectOption({ label: 'No specific client job (manual)' });
  await page.getByRole('button', { name: 'Continue to Step 2' }).click();
  await crewSearch.fill(replacementName);
  await page
    .locator('.crew-card')
    .filter({ hasText: replacementName })
    .getByRole('button', { name: 'Select', exact: true })
    .click();
  await page.getByRole('button', { name: 'Scheduled history' }).click();
  const offlineCard = page.locator('.history-card').filter({ hasText: offlineLabel });
  await offlineCard.getByRole('button', { name: 'Select', exact: true }).click();
  await page.getByRole('button', { name: 'Complete selected' }).click();
  await expect(offlineCard).toContainText('completed');
  await expect
    .poll(async () => {
      const response = await request.get(`${backendUrl}/employees/history`);
      return (await response.json()).find(
        (record: { id: string }) => record.id === offlineHistory.id,
      );
    })
    .toMatchObject({ status: 'completed', runStartedAt: null, hoursWorked: 1 });
  const lifecycle = await request.get(`${backendUrl}/employees/reporting/lifecycle`, {
    params: {
      employeeIds: replacementId,
      from: offlineHistory.scheduledStart,
      to: offlineHistory.scheduledStart,
    },
  });
  expect(lifecycle.ok()).toBe(true);
  expect(await lifecycle.json()).toMatchObject({
    totals: { completedOnTime: 1, completedLate: 0, totalTracked: 1 },
    perEmployee: [{ employeeId: replacementId, fullName: replacementName, totalTracked: 1 }],
  });
});

test('an active run supports an early crew exit before the remaining crew ends it', async ({
  page,
  request,
}) => {
  const suffix = Math.floor(1000 + Math.random() * 9000).toString();
  const employeeName = `Playwright Runner${suffix}`;
  const secondEmployeeName = `Playwright Helper${suffix}`;
  const label = `Playwright lifecycle ${suffix}`;
  const create = await request.post(`${backendUrl}/employees/roster`, {
    data: {
      firstName: 'Playwright',
      lastName: `Runner${suffix}`,
      phone: `(514) 555-${suffix}`,
      role: 'Crew',
      hourlyRate: 25,
    },
  });
  expect(create.ok()).toBe(true);
  const employeeId = ((await create.json()) as { id: string }).id;
  const createSecond = await request.post(`${backendUrl}/employees/roster`, {
    data: {
      firstName: 'Playwright',
      lastName: `Helper${suffix}`,
      phone: `(438) 555-${suffix}`,
      role: 'Crew',
      hourlyRate: 24,
    },
  });
  expect(createSecond.ok()).toBe(true);
  const secondEmployeeId = ((await createSecond.json()) as { id: string }).id;

  await page.goto('/jobs/start');
  await page.getByRole('button', { name: 'Schedule later' }).click();
  await page
    .getByLabel('Linked client job mode *')
    .selectOption({ label: 'No specific client job (manual)' });
  await page.getByLabel('Job label *').fill(label);
  await page.locator('#start-next-draft app-address-autocomplete-field input').fill('100 Run St');
  await page.getByLabel('Scheduled start *').fill(localDateTime(5, 10));
  await page.getByLabel('Scheduled end *').fill(localDateTime(5, 12));
  await page.getByRole('button', { name: 'Continue to Step 2' }).click();
  await page.getByRole('searchbox', { name: 'Search crew' }).fill(employeeName);
  await page
    .locator('.crew-card')
    .filter({ hasText: employeeName })
    .getByRole('button', { name: 'Select', exact: true })
    .click();
  await page.getByRole('searchbox', { name: 'Search crew' }).fill(secondEmployeeName);
  await page
    .locator('.crew-card')
    .filter({ hasText: secondEmployeeName })
    .getByRole('button', { name: 'Select', exact: true })
    .click();
  await page.getByRole('button', { name: 'Continue to Step 3' }).click();
  await page.getByRole('button', { name: 'Save assignment' }).click();
  await expect(page.getByRole('status')).toContainText('Assignment saved');

  await page.getByRole('button', { name: 'Step 1 - Job' }).click();
  await page
    .getByLabel('Linked client job mode *')
    .selectOption({ label: 'No specific client job (manual)' });
  await page.getByRole('button', { name: 'Continue to Step 2' }).click();
  await page.getByRole('searchbox', { name: 'Search crew' }).fill(employeeName);
  await page
    .locator('.crew-card')
    .filter({ hasText: employeeName })
    .getByRole('button', { name: 'Select', exact: true })
    .click();
  await page.getByRole('searchbox', { name: 'Search crew' }).fill(secondEmployeeName);
  await page
    .locator('.crew-card')
    .filter({ hasText: secondEmployeeName })
    .getByRole('button', { name: 'Select', exact: true })
    .click();
  await page.getByRole('button', { name: 'Scheduled history' }).click();
  const historyCardFor = (name: string) =>
    page.locator('.history-card').filter({
      has: page.locator('.history-card__employee').filter({ hasText: name }),
    });
  const historyCard = historyCardFor(employeeName);
  const secondHistoryCard = historyCardFor(secondEmployeeName);
  await expect(historyCard.getByRole('button', { name: 'Start job' })).toBeVisible();
  await historyCard.getByRole('button', { name: 'Start job' }).click();
  await expect(historyCard).toContainText('Run active since');
  await expect(secondHistoryCard).toContainText('Run active since');
  await expect(historyCard.getByRole('button', { name: 'End job' })).toBeVisible();

  await secondHistoryCard.getByRole('button', { name: 'Clock out member' }).click();
  const clockOut = page.getByRole('dialog', { name: 'Clock out crew member' });
  await clockOut.getByLabel('Clock-out note (optional)').fill('Left early through Playwright');
  await clockOut.getByRole('button', { name: 'Clock out', exact: true }).click();
  await expect(secondHistoryCard).toContainText('completed');
  await expect(secondHistoryCard).toContainText('Left early through Playwright');
  await expect(historyCard).toContainText('Run active since');

  await historyCard.getByRole('button', { name: 'End job' }).click();
  const end = page.getByRole('dialog', { name: 'End job?' });
  await end.getByLabel('Completion note (optional)').fill('Finished through Playwright');
  await end.getByRole('button', { name: 'End job' }).click();
  await expect(historyCard).toContainText('completed');
  await expect(historyCard).toContainText('Clock-out note: Finished through Playwright');
  const history = await request.get(`${backendUrl}/employees/history`);
  expect(history.ok()).toBe(true);
  const records = (await history.json()) as {
    employeeId: string;
    siteLabel: string;
    status: string;
    runStartedAt: string | null;
    runEndedAt: string | null;
  }[];
  const saved = records.find(
    (record) => record.siteLabel === label && record.employeeId === employeeId,
  );
  const earlyExit = records.find(
    (record) => record.siteLabel === label && record.employeeId === secondEmployeeId,
  );
  expect(saved).toMatchObject({ status: 'completed' });
  expect(saved?.runStartedAt).toBeTruthy();
  expect(saved?.runEndedAt).toBeTruthy();
  expect(earlyExit).toMatchObject({ status: 'completed' });
  expect(earlyExit?.runEndedAt).toBeTruthy();
});

test('linked client history follows a job from in progress to finished', async ({
  page,
  request,
}) => {
  const client = uniqueClient();
  const suffix = Math.floor(1000 + Math.random() * 9000).toString();
  const employeeName = `Playwright Linked${suffix}`;
  const scheduledStart = new Date(localDateTime(5, 10)).toISOString();
  const scheduledEnd = new Date(localDateTime(5, 12)).toISOString();
  const entryResponse = await request.post(`${backendUrl}/entries`, {
    data: {
      variant: 'customer',
      form: {
        firstName: client.firstName,
        lastName: client.lastName,
        address: client.address,
        phone: client.phone,
        email: client.email,
        jobType: 'Hedge Trimming',
        jobValue: '450',
      },
      hedges: {},
      calendar: { start: scheduledStart, end: scheduledEnd, timeZone: 'America/Toronto' },
    },
  });
  expect(entryResponse.ok()).toBe(true);
  const entryId = ((await entryResponse.json()) as { id: string }).id;
  const employeeResponse = await request.post(`${backendUrl}/employees/roster`, {
    data: {
      firstName: 'Playwright',
      lastName: `Linked${suffix}`,
      phone: `(514) 555-${suffix}`,
      role: 'Crew',
      hourlyRate: 25,
    },
  });
  expect(employeeResponse.ok()).toBe(true);

  await page.goto('/jobs/start');
  await page.getByRole('button', { name: 'Schedule later' }).click();
  const jobMode = page.getByLabel('Linked client job mode *');
  await expect(jobMode.locator(`option[value="${entryId}"]`)).toBeAttached();
  await jobMode.selectOption(entryId);
  await page.getByRole('button', { name: 'Continue to Step 2' }).click();
  await page.getByRole('searchbox', { name: 'Search crew' }).fill(employeeName);
  await page
    .locator('.crew-card')
    .filter({ hasText: employeeName })
    .getByRole('button', { name: 'Select', exact: true })
    .click();
  await page.getByRole('button', { name: 'Continue to Step 3' }).click();
  await page.getByRole('button', { name: 'Save assignment' }).click();
  await expect(page.getByRole('status')).toContainText('Assignment saved');

  await page.getByRole('button', { name: 'Step 1 - Job' }).click();
  await page.getByRole('button', { name: 'Schedule later' }).click();
  await page
    .getByLabel('Linked client job mode *')
    .selectOption({ label: 'No specific client job (manual)' });
  await page.getByRole('button', { name: 'Continue to Step 2' }).click();
  await page.getByRole('searchbox', { name: 'Search crew' }).fill(employeeName);
  await page
    .locator('.crew-card')
    .filter({ hasText: employeeName })
    .getByRole('button', { name: 'Select', exact: true })
    .click();
  await page.getByRole('button', { name: 'Step 2 - Crew' }).click();
  await page.getByRole('button', { name: 'Scheduled history' }).click();
  const historyCard = page.locator('.history-card').filter({ hasText: client.fullName });
  await historyCard.getByRole('button', { name: 'Start job' }).click();
  await expect(historyCard).toContainText('Run active since');

  const readEntry = async () => {
    const response = await request.get(`${backendUrl}/entries`);
    expect(response.ok()).toBe(true);
    const entries = (await response.json()) as {
      id: string;
      execution?: {
        status: string;
        startedAt: string | null;
        endedAt: string | null;
        totalHours: number;
      };
    }[];
    return entries.find((entry) => entry.id === entryId);
  };
  await expect.poll(async () => (await readEntry())?.execution?.status).toBe('running');
  expect((await readEntry())?.execution).toMatchObject({
    status: 'running',
    startedAt: expect.any(String),
    endedAt: null,
    totalHours: 0,
  });

  const clientPage = await page.context().newPage();
  await clientPage.goto('/clients');
  await clientPage.getByRole('searchbox', { name: 'Search clients' }).fill(client.lastName);
  await clientPage.getByRole('button', { name: new RegExp(client.fullName) }).click();
  const drawer = clientPage.getByRole('dialog', { name: client.fullName });
  await expect(drawer.getByText('In progress', { exact: true })).toBeVisible();
  await expect(drawer).toContainText('Started');
  await clientPage.close();

  const activeHistoryCard = page.locator('.history-card').filter({ hasText: client.fullName });
  await activeHistoryCard.getByRole('button', { name: 'End job' }).click();
  const end = page.getByRole('dialog', { name: 'End job?' });
  await end.getByLabel('Completion note (optional)').fill('Finished through Playwright');
  await end.getByRole('button', { name: 'End job' }).click();
  await expect(activeHistoryCard).toContainText('completed');

  await expect.poll(async () => (await readEntry())?.execution?.status).toBe('completed');
  expect((await readEntry())?.execution).toMatchObject({
    status: 'completed',
    startedAt: expect.any(String),
    endedAt: expect.any(String),
  });
  const finishedClientPage = await page.context().newPage();
  await finishedClientPage.goto('/clients');
  await finishedClientPage.getByRole('searchbox', { name: 'Search clients' }).fill(client.lastName);
  await finishedClientPage.getByRole('button', { name: new RegExp(client.fullName) }).click();
  const finishedDrawer = finishedClientPage.getByRole('dialog', { name: client.fullName });
  await expect(finishedDrawer.getByText('Finished', { exact: true })).toBeVisible();
  await expect(finishedDrawer).toContainText('Started');
  await expect(finishedDrawer).toContainText('Ended');
  await finishedClientPage.close();

  await request.delete(`${backendUrl}/entries/${entryId}`);
});
