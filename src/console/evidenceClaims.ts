/**
 * Customer-facing evidence claims, shared by the beta banner and the model
 * status panel so the wording cannot drift between surfaces. These restate
 * established documented facts only; never extend them without evidence.
 *
 * The default-model results are development data; the blind test is pending.
 * The historical blind-test result applies to the legacy model.
 */

/**
 * The banner's one-line summary. It keeps the qualification and the accuracy
 * headline in the reading path; the full claim stays one toggle away and is
 * never truncated out of the DOM.
 */
export const BETA_BANNER_SHORT =
  'Beta · not flight approval · apogee error averaged 5.6–5.9% on 20 published rockets (development data)';

/** The exact beta accuracy claim shown in the product banner and model status. */
export const BETA_ACCURACY_CLAIM =
  'Default model: apogee error averaged 5.6% across 20 published rockets (18 of 20 within 10%) with site temperature set and the nozzle exit set where the design has one, 5.9% (16 of 20) with them blank. Development data: the model was chosen on these flights. Public blind test (B1–B6): 6 collegiate vehicles across 3 sources, 9 scored flights; 1 of 6 vehicles within 10% (B1 +4.1%; B2–B6 ran +26% to +755% high from unmeasured archive inputs and off-nominal flights), 2 of 9 inside the 90% interval (1.0 blind gate open). Shapes it cannot model use legacy drag, which has no blind test on those shapes; on one small rocket with freeform fins it predicted about 26% low (10 flights, development comparison). Not flight approval.';
