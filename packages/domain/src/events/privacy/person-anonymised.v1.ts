/**
 * Payload for srs.privacy.person-anonymised v1.0.0 (BL-291): core has
 * anonymised a person under an approved, executed disposal plan, every record
 * class held about them being past its period and nothing holding them. For
 * the SRS's own modules, which anonymise what they hold about the person by
 * their own disposal inventories. Carries no personal data beyond the id.
 */
export interface PrivacyPersonAnonymisedV1Payload {
  personId:       string;
  /** The disposal certificate (record_disposition.certificate_ref). */
  certificateRef: string;
  planId:         string;
  /** ISO 8601. */
  anonymisedAt:   string;
}
