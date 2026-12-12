/**
 * Payload for srs.privacy.restriction-changed v1.0.0 (ADR-040 decision 1.6,
 * BL-597): a person's processing restriction was applied or lifted, or a
 * flow was released from it or the release withdrawn. For the SRS's own
 * modules (audience internal), which keep a projection of it and check it at
 * their automated-outcome sites. Carries no reason.
 */
export interface PrivacyRestrictionChangedV1Payload {
  personId:            string;
  restrictionId:       string;
  /** processing-restriction-type-code: no-marketing | no-automated-decision | processing-paused */
  restrictionTypeCode: string;
  state:               'applied' | 'lifted';
  /** The flows the DPO has released from this restriction, as now (for example rules:engagement). */
  releasedFlowCodes:   string[];
}
