/**
 * Customer-facing evidence claims, shared by the model status panel and
 * published documentation so the wording cannot drift between surfaces.
 * The blind-cohort numbers are computed from the single audited record
 * (`src/evidence/records/collegiate-b15-b27.v1.json`); never edit them here.
 */
import { accuracyClaim } from '../evidence/blindRecord';
export { BLIND_VALIDATED_MACH_MAX, DEV_EMPIRICAL_MACH_MAX } from '../evidence/validationScope';

/** The 1.0 accuracy and scope statement shown in Model & evidence status. */
export const ACCURACY_CLAIM = accuracyClaim();
