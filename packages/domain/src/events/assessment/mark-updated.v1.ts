/** Payload for srs.assessment.mark-updated v1.0.0 */
export interface AssessmentMarkUpdatedV1Payload {
  markId:               string;
  moduleRegistrationId: string;
  previousMark:         number;
  newMark:              number;
  /** A mark-change-reason code. The correction's note is never published (BL-489). */
  reasonCode:           string;
  actorId:              string;
}
