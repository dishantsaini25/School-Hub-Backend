# Day 16 guardian authorization and payment claims

Staff authorize either an existing Parent or a new-family placement on the application. Both decisions expire after 24 hours and advance the same association version. The public application and tracking endpoints keep their existing shape.

The private `guardianNewAuthorization` records `verifiedBy`, `verifiedAt`, and `validUntil`. The reason is recorded in the staff audit. The private `guardianLegacyPaymentId` records the exact previously captured Payment that staff reviewed on a legacy application. An unpaid legacy order stays available for signed reconciliation, while order reuse and enrollment are blocked until the necessary evidence is established. The completed application records `guardianParentId`.

The `IdentityClaim` collection stores a private normalized email as a durable serialization record. Existing-Parent reservations are also unique by Parent identity. Identity writers acquire the same email fence. A confirmed email change away from a held address and account recovery or revocation remain available under their existing authorization rules. A conflicting change into a reserved address cannot consume the email-change proof.

An admission Payment stores private `admissionClaimId` and `admissionAssociationVersion` fields. The reservation commits before provider dispatch. Dispatch commits before the exterior request, and finalization records the provider order before validating whether its checkout details can still be shown. Signed capture and webhook processing remain authoritative even after the guardian verification expires.

A reservation invalidated before dispatch can be released in the same transaction that removes that provably unsubmitted Payment. Successful enrollment releases its claim and leaves the idle email fence. After an ambiguous dispatch, the claim stays held. No TTL or automated replacement order is used. Existing provider orders and captured records must remain intact during staff reconciliation. There is no manual release API.

Before deployment, provision the IdentityClaim collection and its unique indexes through the approved database index process. Drain old order workers before enabling the new eligibility rules. Invitation-mode enrollment depends on the existing account invitation and encrypted outbox configuration. The password-based compatibility path remains available only for a staff-verified new family in legacy provisioning mode.
