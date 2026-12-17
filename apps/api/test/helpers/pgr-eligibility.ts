/** An eligible supervisor eligibility check (BL-259): the result, the facts checked and how current the HR data was. */
export const ELIGIBLE_CHECK = {
  resultCode: 'eligible',
  facts: [
    { factCode: 'employment-status', met: true },
    { factCode: 'supervisor-register', met: true },
    { factCode: 'supervision-capacity', met: true },
  ],
  hrDataAsAt: '2026-01-05T09:00:00.000Z',
  hrSourceRef: 'hr-extract-2026-01-05',
} as const;
