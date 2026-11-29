/**
 * Maps SRS student enrolment status codes to VLE access states.
 *
 * SRS statuses come from the enrolment status in each F-SIS-VLE-01 registration
 * snapshot (ADR-040, BL-595).
 * VLE access states drive what the student can see/do in the learning platform.
 */
export type VleAccessState = 'active' | 'suspended' | 'withdrawn' | 'completed';

const STATUS_MAP: Record<string, VleAccessState> = {
  // The SRS enrolment status codes (value set enrolment-status-code).
  enrolled:           'active',
  'pre-registration': 'suspended',
  intermitting:       'suspended',
  suspended:          'suspended',
  withdrawn:          'withdrawn',
  graduated:          'completed',
  // Earlier names, kept for events already in the stream.
  active:             'active',
  interrupted:        'suspended',
  completed:          'completed',
};

/**
 * Converts an SRS student status to the VLE access state.
 * Unknown statuses default to 'suspended' (safe — denies access without data loss).
 */
export function toVleAccessState(srsStatus: string | undefined): VleAccessState {
  if (!srsStatus) return 'suspended';
  return STATUS_MAP[srsStatus.toLowerCase()] ?? 'suspended';
}
